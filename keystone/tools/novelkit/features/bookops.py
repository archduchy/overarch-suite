"""Big operations on a novel (batch H5): split a chapter in two, join two chapters, and undo that.

Every chapter after the cut gets another number, so every file and every app record that holds a chapter number has to
follow. How a change is made, in this order:
  1. `_plan()` works out the whole change in memory (new bytes, moved files, dropped files) and refuses when anything
     can't be read, can't be changed without losing something, or would end in another story state.
  2. A named checkpoint of the novel is saved.
  3. `_swap()` writes every new file to a stage folder, writes down what it is going to do, moves the old files out,
     then moves the new ones in. Any failure puts everything back; after a crash `recover` does that at the next start.
  4. The files it replaced stay in `backups/auto/.bookops/<slug>/last`, for one Undo while nothing else changed.
`APP` names every file of the app that holds chapter numbers and how it follows; `NO_CHAPTERS` the ones that hold none.
A test fails when the app gets a file that is in neither."""
from __future__ import annotations

import copy
import csv
import errno
import hashlib
import io
import json
import os
import re
import shutil
import stat
import threading
import time
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import yaml

from .. import metrics
from ..book import FRONTMATTER, NUM_FILE, BookError, _Loader, as_list, parse_yaml, split_frontmatter
from ..model import READER, Story, is_number
from . import _log, action, canon, editing, history, lore, planning, reading, rm_tree, safety, store
from .editing import _int

HOLD = ".bookops"
_OP = threading.Lock()
STALE = "Something in this novel changed since this list was made. Nothing was moved. Open it again."
# files the app writes by itself while the user only looks around: they never stand in the way of an undo
SOFT = {"app/reading.json", "app/wordlog.json", "app/stats-cache.json", "app/comfort-mix.json", "app/notes-open.md",
        "bible.html"}
# packs and check reports the app makes again at any time: a new or missing one is no change of the novel either
GENERATED = re.compile(r"briefs/(?:(?:brief|ingest|check|read|audit)-\d{4}|rollup-[\w-]+|metrics)\.md")


# ---- how numbers move ------------------------------------------------------------------------------------------------
class Shift:
    """Split: chapter n becomes n and n+1, everything after moves up. Join: n+1 goes into n, everything after moves down.
    `off` is where the second part starts in the text the reader shows (code points in the stripped, LF text)."""

    def __init__(self, op: str, n: int, off: int = 0, size: int = 1, hashes=("", "", "")):
        self.op, self.n, self.off, self.size = op, n, off, max(1, size)
        self.whole, self.first, self.second = hashes      # sha of the whole chapter, the first and the second part
        self.body = ""                                    # split: the whole text, to look quotes up in
        self.crossed: set[str] = set()                    # quotes of notes and marks that lie across the cut
        self.gone: list[str] = []                         # join: what of the plans has no place in one, in words
        self.stamps: dict[tuple[str, int], tuple[str, str]] = {}   # (chapters|facts, old number) -> old, new stamp

    def one(self, ch: int) -> int:
        return ch + 1 if self.op == "split" and ch > self.n else ch - 1 if self.op == "join" and ch > self.n else ch

    def span(self, lo, hi, border: bool = False) -> tuple:
        """A range of chapters. `border`: another range ends at n, so a joined chapter belongs to that one."""
        if self.op == "split":
            return (lo + 1 if lo is not None and lo > self.n else lo), (hi + 1 if hi is not None and hi >= self.n else hi)
        if lo is not None and lo > self.n and not (border and lo == self.n + 1):
            lo -= 1
        return lo, (hi - 1 if hi is not None and hi > self.n else hi)

    def place(self, ch: int, item: dict) -> tuple[int, int, str | None]:
        """(new chapter, what to add to `start`, new hash or None) for something pinned to a quote in chapter ch."""
        old = item.get("hash")
        if self.op == "join":
            if ch == self.n:
                return ch, 0, self.whole if old == self.first else None
            if ch == self.n + 1:
                return self.n, self.off, self.whole if old == self.second else None
            return self.one(ch), 0, None
        if ch != self.n:
            return self.one(ch), 0, None
        try:
            s, e, how = reading.resolve(item, self.body, self.whole)
        except (TypeError, ValueError):
            s, e, how = -1, -1, "changed"
        if how == "changed":
            return ch, 0, None
        if s >= self.off:
            return self.n + 1, -self.off, self.second if old == self.whole else None
        if e > self.off:
            self.crossed.add(str(item.get("quote") or ""))
        return ch, 0, self.first if old == self.whole else None


def _num(v) -> int | None:
    if isinstance(v, bool):
        return None
    if isinstance(v, int):
        return v
    return int(v) if isinstance(v, str) and v.isdigit() else None


def _dict(v) -> dict:
    return v if isinstance(v, dict) else {}


def _rows(v) -> list[dict]:
    return [x for x in v if isinstance(x, dict)] if isinstance(v, list) else []


def _keyed(d, M: Shift, merge=None):
    """{chapter: value} with moved keys. Where two chapters become one, the first one's value stays (or `merge` both)."""
    if not isinstance(d, dict):
        return d
    out = {}
    for k, v in d.items():
        ch = _num(k)
        if ch is None:
            out[k] = v
            continue
        new = str(M.one(ch))
        if new in out:
            a, b = (out[new], v) if ch > M.n else (v, out[new])
            out[new] = merge(a, b) if merge else a
        else:
            out[new] = v
    return out


def _field(row: dict, key: str, M: Shift) -> None:
    ch = _num(row.get(key))
    if ch is not None:
        new = M.one(ch)
        row[key] = str(new) if isinstance(row[key], str) else new


def _pin(row: dict, key: str, M: Shift) -> None:
    """Something pinned to a quote: it goes to the half that holds the quote."""
    ch = _num(row.get(key))
    if ch is None:
        return
    new, add, sha = M.place(ch, row)
    row[key] = str(new) if isinstance(row[key], str) else new
    if add and isinstance(row.get("start"), int) and not isinstance(row["start"], bool):
        row["start"] += add
    if sha:
        row["hash"] = sha


# ---- the app's own files (app/<name>.json) -----------------------------------------------------------------------------
def _at(*path, fn=_keyed):
    def go(d, M, env):
        cur = d
        for k in path[:-1]:
            cur = _dict(cur.get(k))
        if path[-1] in cur:
            cur[path[-1]] = fn(cur[path[-1]], M)
    return go


def _list(name: str, *fields: str, pin: bool = False):
    def go(d, M, env):
        for x in _rows(d.get(name)):
            for f in fields:
                (_pin if pin else _field)(x, f, M)
    return go


def _calendar(d, M, env):
    if "published" in d:
        d["published"] = _keyed(d["published"], M)
    if isinstance(d.get("elsewhere"), list):
        d["elsewhere"] = list(dict.fromkeys(type(c)(M.one(_num(c))) if _num(c) is not None else c for c in d["elsewhere"]))
    for s in _dict(d.get("sites")).values():
        if isinstance(s, dict):
            _field(s, "first", M)
            if "published" in s:
                s["published"] = _keyed(s["published"], M)
    for name in ("releases", "items", "events", "entries", "calendar"):     # what earlier versions wrote
        for x in _rows(d.get(name)):
            _field(x, "chapter", M)
            _field(x, "ch", M)


def _revision(d, M, env):
    for x in _rows(d.get("items")):
        _field(x, "ch", M)
    for r in _rows(d.get("retcons")):
        seen, keep = set(), []
        for c in _rows(r.get("chapters")):
            _field(c, "n", M)
            if c.get("n") not in seen:
                keep.append(c)
            seen.add(c.get("n"))
        if "chapters" in r:
            r["chapters"] = keep


def _edits(d, M, env):
    chs = d.get("chapters")
    if not isinstance(chs, dict):
        return
    for k, e in chs.items():
        ch = _num(k)
        was, now = M.stamps.get(("facts", ch), ("", ""))
        if isinstance(e, dict) and was and e.get("facts_stamp") == was:
            e["facts_stamp"] = now
    d["chapters"] = _keyed(chs, M)


def _replace_record(d, M, env):
    for f in _rows(d.get("files")):
        was, now = M.stamps.get(("chapters", _num(f.get("n"))), ("", ""))
        if was and f.get("stamp") == was:
            f["stamp"] = now
        _field(f, "n", M)


def _comments(d, M, env):
    for x in _rows(d.get("items")):
        _field(x, "chapter", M)
    for v in _dict(d.get("noted")).values():
        if isinstance(v, dict):
            v["ch"] = env["notes"].get(v.get("note"), M.one(v["ch"])) if _num(v.get("ch")) is not None else v.get("ch")


def _story_calendar(d, M, env):
    for v in _dict(d.get("births")).values():
        if isinstance(v, dict):
            _field(v, "ch", M)
    fine = d.get("fine")
    if isinstance(fine, dict):
        out = {}
        for k, v in fine.items():
            if isinstance(v, dict) and _num(v.get("ch")) is not None:
                quote, old = str(v.get("quote") or ""), v["ch"]
                what = next((w for w in env["fine"] if lore._key(w, old, quote) == k), None)
                _pin(v, "ch", M)
                if what is not None:
                    k = lore._key(what, v["ch"], quote)
            out[k] = v
        d["fine"] = out


def _testpacks(d, M, env):
    for p in _dict(d.get("packs")).values():
        if not isinstance(p, dict):
            continue
        if isinstance(p.get("chapters"), list):
            p["chapters"] = list(dict.fromkeys(M.one(c) if isinstance(c, int) else c for c in p["chapters"]))
        for r in _dict(p.get("readers")).values():
            if isinstance(r, dict) and "ratings" in r:
                r["ratings"] = _keyed(r["ratings"], M)


def _branches(d, M, env):
    for b in _rows(d.get("branches")):
        chs = _keyed(b.get("chapters"), M, _merge_plan)
        for e in _dict(chs).values():
            for r in _rows(_dict(e).get("rests_on")):
                _pin(r, "ch", M)
        if "chapters" in b:
            b["chapters"] = chs


def _ending(d, M, env):
    for v in _dict(d.get("items")).values():
        if isinstance(v, dict):
            _field(v, "ch", M)


def _seeds(d, M, env):
    links = d.get("links")
    if not isinstance(links, dict):
        return
    out = {}
    for k, v in links.items():
        m = re.match(r"(\d+):(.*)$", k, re.S)
        if m:
            k = f"{M.one(int(m[1]))}:{m[2]}"
        if isinstance(v, dict):
            _field(v, "ch", M)
            _field(v, "pay_ch", M)
        out.setdefault(k, v)
    d["links"] = out


def _experiments(d, M, env):
    for x in _rows(d.get("items")):
        lo, hi = _num(x.get("start")), _num(x.get("end"))
        new = M.span(lo, hi)
        if lo is not None:
            x["start"] = new[0]
        if hi is not None:
            x["end"] = max(new[1], new[0] or 0)


def _picks(d, M, env):
    picks = d.get("picks")
    if isinstance(picks, dict):
        out = {}
        for k, v in picks.items():
            m = re.match(r"(\d{4})(.*)$", k, re.S)
            if m:
                ch = int(m[1])
                k = f"{M.one(ch):04d}" + ("-joined" if M.op == "join" and ch == M.n + 1 else "") + m[2]
            out.setdefault(k, v)
        d["picks"] = out


def _problems(d, M, env):
    """A put-off problem is known by a hash of its text and chapter: it gets the hash the moved problem will have."""
    keys = {}
    for i in env["issues"]():
        if isinstance(i.ch, int):
            keys[canon.problem_key(i.code, i.ch, i.ref, i.msg)] = canon.problem_key(i.code, M.one(i.ch), i.ref, i.msg)
    out = {}
    for k, v in list(d.items()):
        out.setdefault(keys.get(k, k), v)
        del d[k]
    d.update(out)


def _reading(d, M, env):
    """The reading place is a share of the chapter: it stays at the same words."""
    n, total, off = str(M.n), M.size, M.off
    pos, last = d.get("pos"), _num(d.get("last"))
    share = _dict(pos).get(n)
    share = share if isinstance(share, (int, float)) and not isinstance(share, bool) else None
    rest = max(1, total - off)
    if M.op == "split":
        later = share is not None and share * total >= off
        if isinstance(pos, dict):
            pos = _keyed(pos, M)
            if share is not None:
                pos[n] = 1.0 if later else share * total / max(1, off)
                if later:
                    pos[str(M.n + 1)] = min(1.0, (share * total - off) / rest)
            d["pos"] = pos
        if last is not None:
            d["last"] = M.n + 1 if last == M.n and later else M.one(last)
        return
    if isinstance(pos, dict):
        second = pos.get(str(M.n + 1))
        second = second if isinstance(second, (int, float)) and not isinstance(second, bool) else None
        pos = _keyed(pos, M)
        if second:
            pos[n] = round((off + second * rest) / total, 4)
        elif share is not None:
            pos[n] = round(share * off / total, 4)
        else:
            pos.pop(n, None)
        d["pos"] = pos
    if last is not None:
        d["last"] = M.one(last)


APP = {
    "bookmarks": _list("bookmarks", "ch", pin=True), "brief": _at("chapters"), "branches": _branches, "calendar": _calendar,
    "calendar-story": _story_calendar, "comfort-mix": _at("ch"), "comments": _comments, "edits": _edits,
    "ending": _ending, "experiments": _experiments, "exports": _at("chapters"), "findings": _list("items", "ch", pin=True),
    "notes": _list("notes", "ch", pin=True), "picks": _picks, "problems": _problems, "publish-notes": _at("chapters"),
    "reactions": _at("chapters"), "reading": _reading, "replace": _replace_record, "revision": _revision,
    "scenebank": _list("items", "used"), "seeds": _seeds, "stats-cache": _at("ch"), "tension": _at("values"),
    "testpacks": _testpacks,
}
# These hold numbers too, tied to the exact plan or outline file they were made from. The app already shows them as no
# longer fitting once that file changed, and they never apply by themselves.
APP_STALE = {"arcs": "a kept change of the arcs", "boards": "a kept change of the chapter order"}
NO_CHAPTERS = {"bringin", "clashes", "contracts", "covers", "families", "filters", "focus", "goals", "income", "launch", "map",
               "planplus", "polls", "portraits", "power-plan", "publish", "release", "spelling", "theories", "titlelab",
               "translation", "travel", "wordlog"}
WORDS = {"bookmarks": "bookmarks", "notes": "notes", "findings": "findings", "comments": "reader comments",
         "reactions": "your reactions", "calendar": "publishing marks", "publish-notes": "publishing notes",
         "tension": "tension ratings", "problems": "put-off problems", "revision": "chapters to rework",
         "brief": "brief choices", "branches": "what-if plans", "experiments": "experiments", "picks": "draft picks",
         "testpacks": "test reader ratings", "seeds": "planted details", "ending": "ending choices",
         "scenebank": "scene bank", "calendar-story": "story calendar", "exports": "export marks", "reading": "reading place",
         "edits": "changed-since marks", "replace": "the last find and replace"}


# ---- YAML: change numbers in place ---------------------------------------------------------------------------------------
def _nodes(text: str, name: str):
    try:
        return yaml.compose(text, Loader=_Loader)
    except yaml.YAMLError:
        raise ValueError(f"{name} has a mistake in it and can't be read. Nothing was changed. Fix it first "
                         "(Problems lists the error), press Refresh, then try again.") from None


def _pairs(node):
    return [(k.value, v, k) for k, v in node.value] if isinstance(node, yaml.MappingNode) else []


def _get(node, key):
    return next((v for k, v, _ in _pairs(node) if k == key), None)


def _items(node) -> list:
    return node.value if isinstance(node, yaml.SequenceNode) else []


def _int_of(node) -> int | None:
    if isinstance(node, yaml.ScalarNode) and re.fullmatch(r"\d+", node.value or ""):
        return int(node.value)
    return None


def _put(text: str, edits: list) -> str:
    """`edits`: [(node, new number)]. Only the digits change; quotes, blanks and comments stay."""
    for node, new in sorted(edits, key=lambda x: -x[0].start_mark.index):
        a, b = node.start_mark.index, node.end_mark.index
        old = text[a:b]
        text = text[:a] + re.sub(r"\d+", str(new), old, count=1) + text[b:]
    return text


def _same(text: str, want, name: str) -> str:
    """The text, once it is sure that it reads back as `want`."""
    try:
        got = parse_yaml(text, name)
    except BookError:
        got = None
    if got != want:
        raise ValueError(f"{name} is written in a way the numbers can't be changed in safely. Nothing was changed.")
    return text


def _due(v, M: Shift):
    if isinstance(v, list) and len(v) == 2:
        lo, hi = (x if isinstance(x, int) and not isinstance(x, bool) else None for x in v)
        new = M.span(lo, hi)
        return [v[0] if lo is None else new[0], v[1] if hi is None else new[1]]
    if isinstance(v, int) and not isinstance(v, bool):
        return M.span(None, v)[1]
    return v


def _facts_moved(d, M: Shift):
    d = copy.deepcopy(d)
    if isinstance(d, dict):
        if isinstance(d.get("chapter"), int) and not isinstance(d["chapter"], bool):
            d["chapter"] = M.one(d["chapter"])
        for t in _rows(_dict(d.get("threads")).get("open")):
            if "due" in t:
                t["due"] = _due(t["due"], M)
    return d


def _facts_text(text: str, M: Shift, name: str) -> str:
    """One fact file with its own number and every due window moved."""
    d = parse_yaml(text, name)
    want = _facts_moved(d, M)
    if want == d:
        return text
    root, edits = _nodes(text, name), []

    def num(node, new):
        if _int_of(node) is not None and _int_of(node) != new:
            edits.append((node, new))
    ch = _get(root, "chapter")
    if _int_of(ch) is not None:
        num(ch, M.one(_int_of(ch)))
    for t in _items(_get(_get(root, "threads"), "open")):
        due = _get(t, "due")
        two = _items(due)
        if len(two) == 2:
            new = M.span(_int_of(two[0]), _int_of(two[1]))
            for node, v in zip(two, new):
                if v is not None:
                    num(node, v)
        elif _int_of(due) is not None:
            num(due, M.span(None, _int_of(due))[1])
    return _same(_put(text, edits), want, name)


def _remark(text: str, root, lo: int = 0, hi: int | None = None) -> bool:
    """Whether a remark (after a #) stands in this stretch of a file, outside its values."""
    keep = list(text)

    def go(node):
        if isinstance(node, yaml.ScalarNode):
            a, b = node.start_mark.index, node.end_mark.index
            keep[a:b] = " " * (b - a) if node.style not in ("|", ">") else _blanked(text[a:b])
        for x in getattr(node, "value", []) if isinstance(node, yaml.CollectionNode) else []:
            for y in x if isinstance(x, tuple) else (x,):
                go(y)
    if root is not None:
        go(root)
    return bool(re.search(r"(^|\s)#", "".join(keep)[lo:hi]))


def _blanked(block: str) -> str:
    """A value written over several lines, blank except for a remark behind its | or > and remarks below it."""
    first, nl, rest = block.partition("\n")
    lines = rest.split("\n")
    k = len(lines)
    while k and (not lines[k - 1].strip() or lines[k - 1].startswith("#")):
        k -= 1
    return "\n".join([first, *(" " * len(x) for x in lines[:k]), *lines[k:]]) if nl else block


def _tail(block: str) -> str:
    """The remarks from the edge of the page at the end of a plan's block: they belong to what follows."""
    lines = block.splitlines(keepends=True)
    k = len(lines)
    while k and (not lines[k - 1].strip() or lines[k - 1].startswith("#")):
        k -= 1
    while k < len(lines) and not lines[k].strip():
        k += 1
    return "".join(lines[k:])


PLAN_ONE = {"words": "number of words", "title": "title", "pov": "point of view", "payoff_type": "payoff", "location": "place", "hook_type": "hook"}


def _plan_gone(a, b, both, n: int) -> list[str]:
    """What of two chapter plans is not in the joined one, in words."""
    if not isinstance(a, dict) or not isinstance(b, dict):
        return [f"The plan of chapter {n + 1} goes. It stays in the checkpoint."] if a and b and a != b else []

    def kept(k, v):
        w = both.get(k)
        return v == w or k not in PLAN_ONE and (
            isinstance(w, list) and all(x in w for x in as_list(v)) or isinstance(v, str) and isinstance(w, str) and v.strip() in w)
    out = []
    for ch, d in ((n, a), (n + 1, b)):
        gone = [PLAN_ONE.get(k, str(k).replace("_", " ")) for k, v in d.items() if v not in (None, "", [], {}) and not kept(k, v)]
        if gone:
            out.append(f"One chapter can have only one {_and(gone, 'or')}, so what the plan of chapter {ch} says there goes. "
                       "It stays in the checkpoint.")
    return out


def _and(words: list[str], last: str = "and") -> str:
    return words[0] if len(words) == 1 else f"{', '.join(words[:-1])} {last} {words[-1]}"


def _merge_plan(a, b):
    """Two chapter plans in one: lists after each other, texts after each other, the hook of the second."""
    if not isinstance(a, dict) or not isinstance(b, dict):
        return a if a else b
    out = copy.deepcopy(a)
    for k, v in b.items():
        mine = out.get(k)
        if mine in (None, "", [], {}):
            out[k] = copy.deepcopy(v)
        elif k == "hook_type" and v:
            out[k] = v
        elif isinstance(mine, list) or isinstance(v, list):
            out[k] = [*as_list(mine)]
            out[k] += [copy.deepcopy(x) for x in as_list(v) if x not in out[k]]
        elif isinstance(mine, str) and isinstance(v, str) and v != mine and k not in ("pov", "payoff_type", "title", "location"):
            out[k] = f"{mine.rstrip()} {v.strip()}"
    return out


def _plan_moved(plan: dict, M: Shift) -> dict:
    out = {}
    for k in plan:
        ch = _num(k)
        e = copy.deepcopy(plan[k])
        for r in _rows(_dict(e).get("rests_on")):
            _pin(r, "ch", M)
        new = k if ch is None else M.one(ch) if isinstance(k, int) else str(M.one(ch))
        out[new] = _merge_plan(out[new], e) if new in out else e
    return out


def _plan_text(text: str, M: Shift) -> str:
    name = "The chapter plan"
    d = parse_yaml(text, name)
    if d is None:
        return text
    if not isinstance(d, dict):
        raise ValueError(f"{name} can't be read as a list of chapters. Nothing was changed. Fix it first.")
    first, second = (next((k for k in d if _num(k) == x), None) for x in (M.n, M.n + 1))      # keys read back as text
    if M.op == "join" and first is not None and second is not None:       # both have a plan: one block takes both
        both = _merge_plan(d[first], d[second])
        nl = "\r\n" if "\r\n" in text else "\n"
        root = _nodes(text, name)
        at = {_num(k): key.start_mark.index for k, _, key in _pairs(root)}
        order = sorted(at.values()) + [len(text)]
        a, b = at[M.n], at[M.n + 1]
        a2, b2 = (order[order.index(x) + 1] for x in (a, b))
        a2, b2 = a2 - len(_tail(text[a:a2])), b2 - len(_tail(text[b:b2]))
        if _remark(text, root, a, a2) or _remark(text, root, b, b2):
            M.gone.append(f"Remarks (after a #) in the plans of chapters {M.n} and {M.n + 1} go. They stay in the checkpoint.")
        M.gone += _plan_gone(d[first], d[second], both, M.n)
        fresh = planning._dump_one(M.n, both).replace("\n", nl)
        cuts = sorted([(a, a2, fresh), (b, b2, "")], reverse=True)
        out = text
        for x, y, new in cuts:
            out = out[:x] + new + out[y:]
        joined = {k: v for k, v in d.items() if k != second} | {first: both}
        text, d = _same(out, joined, name), joined
    want = _plan_moved(d, M)
    if want == d:
        return text
    root, edits = _nodes(text, name), []
    for k, v, key in _pairs(root):
        ch = _int_of(key)
        if ch is not None and M.one(ch) != ch:
            edits.append((key, M.one(ch)))
        for node, r in zip(_items(_get(v, "rests_on")), as_list(_dict(d.get(ch if ch in d else k)).get("rests_on"))):
            c = _get(node, "ch")
            if isinstance(r, dict) and _int_of(c) is not None:
                new = M.place(_int_of(c), dict(r))[0]
                if new != _int_of(c):
                    edits.append((c, new))
    return _same(_put(text, edits), want, name)


def _arcs_text(text: str, M: Shift) -> str:
    name = "The list of arcs"
    d = parse_yaml(text, name)
    if not isinstance(d, dict):
        return text
    want, edits, root = copy.deepcopy(d), [], _nodes(text, name)
    for kind, what in (("volumes", "The volume"), ("arcs", "The arc")):
        rows = as_list(d.get(kind))

        def rng(x):
            r = x.get("chapters") if isinstance(x, dict) else None
            return r if isinstance(r, list) and len(r) == 2 and all(type(v) is int for v in r) else None
        border = any(r and r[1] == M.n for r in map(rng, rows))
        for x, y, node in zip(rows, as_list(want.get(kind)), _items(_get(root, kind))):
            r = rng(x)
            if not r:
                continue
            new = list(M.span(*r, border=border))
            if new[0] > new[1] >= r[0] - 1 and r[0] <= r[1]:
                raise ValueError(f"{what} “{x.get('title') or x.get('id') or x.get('n')}” holds only chapter {r[0]}, so joining "
                                 "would leave it empty. Give it more chapters or remove it first (Plan, Arcs).")
            y["chapters"] = new
            edits += [(a, b) for a, b in zip(_items(_get(node, "chapters")), new) if _int_of(a) != b]
    return _same(_put(text, edits), want, name) if edits else text


def _ignore_text(text: str, M: Shift) -> str:
    """book.yaml: ignored problems are written as code:chapter:what."""
    name = "The novel's settings file"
    d = parse_yaml(text, name)
    if not isinstance(d, dict) or not d.get("lint_ignore"):
        return text

    def move(s):
        m = re.match(r"([\w-]+:)(\d+)(?=:|$)", s) if isinstance(s, str) else None
        return s if not m else m[1] + str(M.one(int(m[2]))) + s[m.end():]
    want = copy.deepcopy(d)
    want["lint_ignore"] = [move(x) for x in d["lint_ignore"]] if isinstance(d["lint_ignore"], list) else move(d["lint_ignore"])
    if want == d:
        return text
    node = _get(_nodes(text, name), "lint_ignore")
    edits = []
    for x in _items(node) or [node]:
        if isinstance(x, yaml.ScalarNode) and move(x.value) != x.value:
            edits.append((x.start_mark.index, x.end_mark.index, x.value, move(x.value)))
    for a, b, old, new in sorted(edits, reverse=True):
        text = text[:a] + text[a:b].replace(old, new, 1) + text[b:]
    return _same(text, want, name)


# ---- facts of a chapter: which lines go with the second half, and two files in one ----------------------------------------
LINES = [("changes", "Changes"), ("facts", "Lasting facts"), ("relationships", "Relationships"), ("bonds", "Shared moments"),
         ("timeline", "Events"), ("quotes", "Kept quotes"), ("threads.open", "Questions opened"),
         ("threads.touch", "Questions touched"), ("threads.close", "Questions closed"), ("secrets.new", "New secrets"),
         ("secrets.learn", "Secrets learned"), ("secrets.reveal", "Secrets revealed"), ("secrets.reader", "What readers know"),
         ("present", "People in the chapter"), ("mentioned", "People only named"), ("new", "First seen here")]
CARRY = ("pov", "date", "day", "location", "flashback")


def _peek(d: dict, key: str) -> list:
    a, _, b = key.partition(".")
    v = _dict(d.get(a)).get(b) if b else d.get(a)
    return as_list(v)


def _poke(d: dict, key: str, val: list) -> None:
    a, _, b = key.partition(".")
    if not b:
        if val:
            d[a] = val
        else:
            d.pop(a, None)
        return
    box = dict(_dict(d.get(a)))
    if val:
        box[b] = val
    else:
        box.pop(b, None)
    if box:
        d[a] = box
    else:
        d.pop(a, None)


def _line_words(story, key: str, x) -> str:
    def name(i):
        return story.entities[i]["name"] if isinstance(i, str) and i in story.entities else str(i)
    if not isinstance(x, dict):
        s = str(x)
        if key.startswith("threads"):
            return story.threads[s]["title"] if s in story.threads else s
        return story.secrets[s]["text"] if key.startswith("secrets") and s in story.secrets else name(x)
    if key == "changes":
        val = f"{x['delta']:+}" if isinstance(x.get("delta"), (int, float)) else str(x.get("value"))
        return f"{name(x.get('id'))}: {str(x.get('field') or '').replace('_', ' ')} {val}"
    if key == "facts":
        return f"{name(x.get('id'))}: {x.get('text')}"
    if key in ("relationships", "bonds"):
        return f"{name(x.get('a'))} and {name(x.get('b'))}: {x.get('value') or x.get('text')}"
    if key == "quotes":
        return f"{name(x['who'])}: “{x.get('text')}”" if x.get("who") else f"“{x.get('text')}”"
    if key == "timeline":
        return str(x.get("event"))
    s = str(x.get("id") or "")
    if key.startswith("threads"):
        return str(x.get("title") or (story.threads[s]["title"] if s in story.threads else s))
    text = str(x.get("text") or (story.secrets[s]["text"] if s in story.secrets else s))
    who = ", ".join("the reader" if w == READER else name(w) for w in as_list(x.get("who")))
    return f"{who}: {text}" if who else text


def _dump(d: dict) -> str:
    flat = None if any(isinstance(v, (dict, list)) for v in d.values()) else False
    return yaml.safe_dump(d, sort_keys=False, allow_unicode=True, width=118, default_flow_style=flat)


def _retext(text: str, old: dict, new: dict, name: str) -> tuple[str, bool]:
    """A fact file with some top-level parts changed; the other parts keep their text. -> (text, lost a comment)."""
    nl = "\r\n" if "\r\n" in text else "\n"
    root = _nodes(text, name)
    if not isinstance(root, yaml.MappingNode) or root.flow_style or list(old) != [k for k, *_ in _pairs(root)]:
        return _dump(new).replace("\n", nl), "#" in text
    at = [key.start_mark.index for *_, key in _pairs(root)] + [len(text)]
    out, lost = [text[:at[0]]], False
    for i, k in enumerate(old):
        piece = text[at[i]:at[i + 1]]
        if k not in new or new[k] != old[k]:
            lost = lost or bool(re.search(r"(^|\s)#", piece))
            piece = _dump({k: new[k]}).replace("\n", nl) if k in new else ""
        elif not piece.endswith("\n"):
            piece += nl
        out.append(piece)
    out += [_dump({k: v}).replace("\n", nl) for k, v in new.items() if k not in old]
    res = "".join(out)
    try:
        if parse_yaml(res, name) == new:
            return res, lost
    except BookError:
        pass
    return _same(_dump(new).replace("\n", nl), new, name), "#" in text


def _when(rows) -> tuple:
    """(day, date) at the end of these chapters. The two belong together: a chapter that names only one of them gets the
    other one from before only while the one it names is the same."""
    day = date = None
    for r in rows:
        x, y = r.get("day") if is_number(r.get("day")) else None, r.get("date") or None
        if x is None and y is None:
            continue
        if x is None:
            x = day if y == date else None
        elif y is None:
            y = date if x == day else None
        day, date = x, y
    return day, date


def _moment(st: Story, ch: int | None = None) -> list:
    """The day, the date and the place the story has reached with chapter ch (None: at its end)."""
    rows = [c for n, c in sorted(st.chapters.items()) if (ch is None or n <= ch) and not c["flashback"]]
    return [*_when(rows), next((c["location"] for c in reversed(rows) if c["location"]), None)]


def _split_facts(d: dict, n: int, moves) -> tuple[dict, dict]:
    first, second = copy.deepcopy(d), {"chapter": n + 1}
    second.update({k: copy.deepcopy(d[k]) for k in CARRY if d.get(k) is not None and k != "pov"})
    todo: dict[str, set[int]] = {}
    known = {k for k, _ in LINES}
    for m in as_list(moves):
        k, _, i = str(m).rpartition(":")
        if k not in known or not i.isdigit() or int(i) >= len(_peek(d, k)):
            raise ValueError("One of the lines to move is not in this chapter's facts any more. Open the split again.")
        todo.setdefault(k, set()).add(int(i))
    if todo and d.get("pov") is not None:
        second["pov"] = copy.deepcopy(d["pov"])
    for k, _ in LINES:
        if k in todo:
            rows = _peek(d, k)
            _poke(second, k, [copy.deepcopy(x) for i, x in enumerate(rows) if i in todo[k]])
            _poke(first, k, [copy.deepcopy(x) for i, x in enumerate(rows) if i not in todo[k]])
    return first, second


def _join_facts(a: dict, b: dict) -> dict:
    out = copy.deepcopy(a)
    told = [d for d in (a, b) if not d.get("flashback")] or [a, b]      # a flashback does not say where the story is now
    now = dict(zip(("day", "date"), _when(told)))
    now["location"] = next((d["location"] for d in reversed(told) if d.get("location")), None)
    for k, v in now.items():               # the story goes on from the end of the second chapter
        if v is not None:
            out[k] = copy.deepcopy(v)
        elif k != "day" or is_number(a.get(k)):
            out.pop(k, None)

    def own_time(d):
        """The events of one chapter, with the chapter's own day and date where the joined one has another."""
        was, now = ({"day": x.get("day") if is_number(x.get("day")) else None, "date": x.get("date")} for x in (d, out))
        more = {f: v for f, v in was.items() if v != now[f]}
        return [{**x, **{f: v for f, v in more.items() if f not in x}} if isinstance(x, dict) else x
                for x in as_list(d.get("timeline"))]
    if a.get("timeline"):
        out["timeline"] = own_time(a)
    for k, v in b.items():
        mine = out.get(k)
        if k in ("chapter", "day", "date", "location") or v is None:
            continue
        if k == "timeline":
            v = own_time(b)
        if k in ("title", "pov", "flashback", "payoff_type"):
            if mine in (None, "") and k != "flashback":
                out[k] = copy.deepcopy(v)
        elif k == "hook_type":
            out[k] = v
        elif k in ("present", "mentioned", "new"):
            out[k] = as_list(mine) + [x for x in as_list(v) if x not in as_list(mine)]
        elif isinstance(v, dict) and (mine is None or isinstance(mine, dict)):
            box = dict(_dict(mine))
            for kk, vv in v.items():
                box[kk] = as_list(box.get(kk)) + copy.deepcopy(as_list(vv)) if isinstance(vv, list) or isinstance(box.get(kk), list) \
                    else vv if box.get(kk) is None else box[kk]
            out[k] = box
        elif isinstance(v, list) or isinstance(mine, list):
            out[k] = as_list(mine) + copy.deepcopy(as_list(v))
        elif isinstance(v, str) and isinstance(mine, str) and mine.strip():
            if v.strip() and v.strip() != mine.strip():
                out[k] = f"{mine.strip()} {v.strip()}"
        elif mine in (None, ""):
            out[k] = copy.deepcopy(v)
    if bool(a.get("flashback")) != bool(b.get("flashback")) and "chapter" in b and len(b) > 1:
        out.pop("flashback", None)
    return out


def story_state(st: Story) -> dict:
    """Where the story stands at its end, without chapter numbers: what a split or a join must never change."""
    def bag(rows):
        return Counter(json.dumps(r, sort_keys=True, default=str, ensure_ascii=False) for r in rows)
    ents = {}
    for i, e in st.entities.items():
        ents[i] = {"fields": e["fields"], "engine": e["engine"], "dead": e["died"] is not None, "facts": bag(
            [x["text"], x["pin"]] for x in e["facts"]), "ties": {o: [xs[-1]["a"], xs[-1]["value"], xs[-1]["note"]]
                                                                for o, xs in e["relationships"].items()}}
    return {"people": ents,
            "threads": {i: [t["title"], t["kind"], t["about"], (t["closed"] or {}).get("outcome")] for i, t in st.threads.items()},
            "secrets": {i: [s["text"], sorted(map(str, s["known_by"])), s["public"] is not None, s["reader"]]
                        for i, s in st.secrets.items()},
            "events": bag([t["event"], t["where"], t["who"], t["day"], t["date"]] for t in st.timeline),
            "quotes": bag([q["who"], q["to"], q["text"]] for q in st.quotes),
            "bonds": bag([x["a"], x["b"], x["kind"], x["text"]] for x in st.bonds),
            "errors": Counter((i.code, i.ref) for i in st.issues if i.level == "error"), "now": _moment(st)}


def _replay(book, facts: dict) -> Story:
    b = copy.copy(book)
    b._facts = dict(sorted(facts.items()))
    return Story(b)


MOMENT = "the day or the place the story has reached would end up different"


def _state_gap(a: dict, b: dict, story) -> str:
    """The first difference between two story states, in words ("" = none)."""
    def name(i):
        return story.entities[i]["name"] if i in story.entities else i
    for i, e in a["people"].items():
        o = b["people"].get(i)
        if o != e:
            for k in sorted({*e["fields"], *((o or {}).get("fields") or {})}):
                if not o or e["fields"].get(k) != o["fields"].get(k):
                    return f"{name(i)}'s {str(k).replace('_', ' ')} would end up different"
            return f"what is recorded about {name(i)} would end up different"
    for key, what in (("threads", "the open question"), ("secrets", "the secret")):
        for i, v in a[key].items():
            if b[key].get(i) != v:
                return f"{what} “{str(v[0])[:80]}” would end up different"
    for key, what in (("events", "the timeline"), ("quotes", "the kept quotes"), ("bonds", "the shared moments")):
        if a[key] != b[key]:
            return f"{what} would end up different"
    if b["errors"] - a["errors"]:
        return "the story check would find a new mistake"
    if a["now"] != b["now"]:
        return MOMENT
    return "" if a["people"].keys() == b["people"].keys() else "a new name would turn up"


# ---- the change, worked out in memory -------------------------------------------------------------------------------------
class Change:
    """What a split or join does to files: `put` {path: (bytes, mtime or None, created or None)}, `move` {new: old},
    `drop` {old}. Paths may be folders in `move` and `drop` (version history)."""

    def __init__(self, op: str, n: int):
        self.op, self.n = op, n
        self.put: dict[Path, tuple] = {}
        self.move: dict[Path, Path] = {}
        self.drop: set[Path] = set()
        self.touch: dict[Path, int] = {}                  # moved file -> the time it gets
        self.index: dict[Path, tuple[str, str]] = {}      # moved version folder -> the file it was for, and is for
        self.rows: list[tuple[str, int, str]] = []        # what, how many, in words
        self.warn: list[str] = []
        self.left: list[str] = []
        self.M: Shift | None = None
        self.stats: dict[Path, os.stat_result | None] = {}

    def stat(self, p: Path) -> os.stat_result | None:
        """What was there when this change was worked out (each file is asked once)."""
        if p not in self.stats:
            try:
                self.stats[p] = os.stat(p)
            except (FileNotFoundError, NotADirectoryError):
                self.stats[p] = None
        return self.stats[p]

    def times(self, p: Path) -> tuple[int, int, int]:
        """(changed, size, created) of a file that is there."""
        st = self.stat(p)
        return st.st_mtime_ns, st.st_size, st.st_ctime_ns

    def row(self, what: str, count: int, text: str = "") -> None:
        if count:
            self.rows.append((what, count, text))

    def olds(self) -> list[Path]:
        return sorted({p for p in self.put if self.stat(p)} | set(self.move.values()) | self.drop, key=str)


def _read(p: Path, name: str) -> tuple[bytes, str]:
    try:
        raw = p.read_bytes()
    except OSError as exc:
        raise ValueError(f"{name} could not be opened ({exc.strerror or exc}). Another program may be using it. "
                         "Nothing was changed.") from None
    return raw, editing._decode(raw, name)[1]


def _bytes(raw: bytes, text: str) -> bytes:
    return (b"\xef\xbb\xbf" if raw.startswith(b"\xef\xbb\xbf") else b"") + text.encode("utf-8")


def _named(digits: str, new: int, width: int) -> str:
    """The number written as wide as the file names here are."""
    return f"{new:0{len(digits) if digits.startswith('0') else width}d}"


def _numbered(folder: Path, exts: tuple, what: str) -> dict[int, Path]:
    out: dict[int, Path] = {}
    if folder.is_dir():
        with os.scandir(folder) as it:
            names = sorted(e.name for e in it if e.is_file())
        for name in names:
            m = re.match(r"^(\d+)\.([a-z]+)$", name, re.I)
            if m and m[2].lower() in exts:
                if int(m[1]) in out:
                    raise ValueError(f"Chapter {int(m[1])} has two {what}. Remove or rename one of them first.")
                out[int(m[1])] = folder / name
    return dict(sorted(out.items()))


def _renames(files: dict[int, Path], M: Shift) -> dict[int, Path]:
    """{old number: new path} for the files that get another number."""
    width = min((len(p.stem) for p in files.values()), default=4)
    return {k: p.with_name(_named(p.stem, M.one(k), width) + p.suffix) for k, p in files.items() if M.one(k) != k}


def _marked(book) -> dict[int, str]:
    """Every chapter that counts as published anywhere in the app: {chapter: date}."""
    from . import workflow
    out = dict(workflow._published(book, Path(book.path)))
    d = store.read(store.book_file(book, "calendar"), {})
    for s in _dict(_dict(d).get("sites")).values():
        for k, v in _dict(_dict(s).get("published")).items():
            if _num(k) is not None:
                out.setdefault(_num(k), str(v)[:10])
    for k in _numbered(Path(book.path) / "app" / "published", ("json",), "kept texts"):
        out.setdefault(k, "")
    return out


def _lf_body(text: str) -> str:
    return split_frontmatter(editing._lf(text), "The chapter")[1].strip()


def _sha(text: str) -> str:
    return hashlib.sha1(editing._lf(text).encode("utf-8")).hexdigest()[:16]


def _head(text: str) -> str:
    m = FRONTMATTER.match(text)
    return text[:m.end()] if m else ""


def _head_more(first: str, second: str) -> list[str]:
    """What stands above the second chapter's text besides its title, and not above the first one's."""
    m = FRONTMATTER.match(second)
    if not m or not m[1].strip():
        return []
    try:
        a, b = (_dict(split_frontmatter(x, "The chapter")[0]) for x in (first, second))
        more = [str(k).replace("_", " ") for k, v in b.items() if k != "title" and v not in (None, "") and a.get(k) != v]
        root = yaml.compose(m[1], Loader=_Loader)
    except (BookError, yaml.YAMLError):
        return ["lines that can't be read"]
    return more + (["remarks (after a #)"] if _remark(m[1], root) else [])


def _cuts(text: str) -> list[tuple[int, int, str]]:
    """Where the chapter can be cut: (line in the text the reader shows, position in the file, the line's words)."""
    pos = len(_head(text))
    out, line, seen = [], -1, False
    for words, end in editing._lines(text[pos:]):
        if words.strip() or seen:
            line += 1
        if words.strip():
            if seen and not words.startswith("---"):      # a file that starts with --- would read as front matter
                out.append((line, pos, words.strip()))
            seen = True
        pos += len(words) + len(end)
    return out


def _split_text(C: Change, text: str, at: int, title: str) -> tuple[str, str]:
    cut = next((pos for line, pos, _ in _cuts(text) if line == at), None)
    if cut is None:
        raise ValueError("The chapter can't be split at that line. Pick another one.")
    nl = editing._main_ending(editing._lines(text))
    front = f"---{nl}title: {json.dumps(title, ensure_ascii=False)}{nl}---{nl}" if title else ""
    first, second = text[:cut], front + text[cut:]
    whole, a, b = (_lf_body(x) for x in (text, first, second))
    off = len(whole) - len(b)
    if not a or not b or whole[off:] != b or not whole.startswith(a) or whole[len(a):off].strip():
        raise ValueError("The chapter can't be split at that line. Pick another one.")
    C.M = Shift("split", C.n, off, len(whole), (_sha(text), _sha(first), _sha(second)))
    C.M.body = whole
    return first, second


def _join_text(C: Change, a: str, b: str) -> str:
    tail = b[len(_head(b)):]
    lines = editing._lines(a)
    nl = editing._main_ending(lines or editing._lines(b))
    gap = ""
    if lines and lines[-1][0].strip():                     # the text ends without a blank line after it
        gap = nl if lines[-1][1] else nl * 2
    both = a + gap + tail
    whole, x, y = (_lf_body(t) for t in (both, a, b))
    off = len(whole) - len(y)
    if not whole.startswith(x) or whole[off:] != y or whole[len(x):off].strip() or (x and y and "\n" not in whole[len(x):off]):
        raise ValueError("These two chapters can't be joined without changing their text. Nothing was changed.")
    C.M = Shift("join", C.n, off, len(whole), (_sha(both), _sha(a), _sha(b)))
    return both


_BRIEF = re.compile(r"^((?:[A-Za-z]+-)*[A-Za-z]+-)(\d{4})(?!-\d)(?=[-.])")
_BRIEF_CH = re.compile(r"^((?:[A-Za-z]+-)*chapter-)(\d{1,5})(?=[-.])", re.I)
_ROLL = re.compile(r"^(rollup-ch-)(\d+)-(\d+)(?=[-.])")


def _brief_names(folder: Path, M: Shift, last: int, only=None, back=()) -> dict[Path, Path]:
    """{file: new path} for the briefs, drafts and reports whose name holds a chapter number. What belonged to the second of
    two joined chapters is called "-joined", so it never lands on the first one's. `only`: just these files, and none of
    them may keep or get a name in `back`."""
    if not folder.is_dir():
        return {}
    names = sorted(p for p in folder.iterdir() if p.is_file())
    todo, back = [], {p.name.lower() for p in back}
    for p in names if only is None else sorted(only):
        if m := _ROLL.match(p.name):
            lo, hi = M.span(int(m[2]), int(m[3]))
            new = f"{m[1]}{lo:0{len(m[2])}d}-{hi:0{len(m[3])}d}{p.name[m.end():]}"
        elif m := _BRIEF_CH.match(p.name) or _BRIEF.match(p.name):
            ch = int(m[2])
            if ch > last + 100 and p.name.lower() not in back:       # a year, not a chapter
                continue
            wide = len(m[2]) if m[2].startswith("0") or not _BRIEF_CH.match(p.name) else 1
            new = f"{m[1]}{M.one(ch):0{wide}d}" + ("-joined" if M.op == "join" and ch == M.n + 1 else "") + p.name[m.end():]
        elif p.name.lower() in back:
            new = p.name
        else:
            continue
        if new != p.name or new.lower() in back:
            todo.append((p, new))
    taken = {p.name.lower() for p in names} - {p.name.lower() for p, _ in todo} | back
    out: dict[Path, Path] = {}
    for p, new in todo:
        i, base = 2, new
        while new.lower() in taken:
            stem, dot, ext = base.rpartition(".")
            new, i = f"{stem}-{i}{dot}{ext}", i + 1
        taken.add(new.lower())
        out[p] = p.with_name(new)
    return out


def _metrics_text(text: str, M: Shift, C: Change) -> tuple[str, int]:
    """The table of reader numbers with moved chapters; every other cell keeps its bytes. On a join the second chapter's row
    goes. -> (text, rows changed)."""
    try:
        rows = list(csv.reader(io.StringIO(text, newline=""), strict=True))
        col = next(i for i, c in enumerate(rows[0]) if metrics._key(c) == "chapter")
    except (csv.Error, StopIteration, IndexError):
        raise ValueError("The table of reader numbers can't be read. Nothing was changed. Fix it first (Stats).") from None
    lines, out, at, count = text.splitlines(keepends=True), [], 0, 0
    nums = {_num(r[col].strip()) for r in rows[1:] if len(r) > col}
    for i, row in enumerate(rows):
        n = 1
        while at + n < len(lines):                         # a cell may hold line breaks
            try:
                if list(csv.reader(io.StringIO("".join(lines[at:at + n]), newline=""), strict=True)) == [row]:
                    break
            except csv.Error:
                pass
            n += 1
        raw = "".join(lines[at:at + n])
        at += n
        ch = _num(row[col].strip()) if i and len(row) > col else None
        if ch is None or M.one(ch) == ch:
            out.append(raw)
            continue
        count += 1
        if M.op == "join" and ch == M.n + 1 and M.n in nums:
            C.warn.append(f"The reader numbers of chapter {ch} are taken out of Stats. They stay in the checkpoint.")
        elif col:
            buf = io.StringIO()
            csv.writer(buf, lineterminator=raw[len(raw.rstrip("\r\n")):]).writerow(
                [str(M.one(ch)) if j == col else c for j, c in enumerate(row)])
            out.append(buf.getvalue())
        else:
            out.append(re.sub(r"\d+", str(M.one(ch)), raw, count=1))
    return "".join(out) + "".join(lines[at:]), count


def _listing(folder: Path) -> dict[str, str]:
    """{file inside the novel: its stamp}, without what the app rewrites by itself."""
    out = {}

    def go(d: str, rel: str):
        with os.scandir(d) as it:
            for e in it:
                r = rel + e.name
                if e.is_dir(follow_symlinks=False):
                    if e.name != ".cache":
                        go(e.path, r + "/")
                elif not history.is_temp(e.name) and r not in SOFT:
                    st = e.stat()
                    out[r] = f"{st.st_mtime_ns}:{st.st_size}"
    go(str(folder), "")
    return out


def _digest(listing: dict) -> str:
    return hashlib.sha1(json.dumps(sorted(listing.items())).encode()).hexdigest()[:20]


def _app_data(p: Path, name: str):
    """The value of one of the app's files, None when it is not there. Damaged: refuse, or its numbers would stay behind."""
    try:
        return json.loads(p.read_bytes().decode("utf-8"))
    except FileNotFoundError:
        return None
    except OSError as exc:
        raise ValueError(f"The app's list of {WORDS.get(name, name)} could not be opened ({exc.strerror or exc}). "
                         "Nothing was changed.") from None
    except ValueError:
        raise ValueError(f"The app's list of {WORDS.get(name, name)} for this novel is damaged. Nothing was changed. Fix or "
                         "delete that file first (Settings, Backups has older copies).") from None


def _blob(d) -> bytes:
    return json.dumps(d, ensure_ascii=False, indent=1, default=str).encode("utf-8")


def _app_files(C: Change, book, issues) -> dict[str, int]:
    """Put every app file whose numbers move. -> {name: how many entries changed}."""
    M, counts = C.M, {}
    env = {"notes": {}, "fine": ("age", "date", "span"), "issues": issues}
    for name in ("notes", *(k for k in APP if k != "notes")):
        p = store.book_file(book, name)
        d = _app_data(p, name)
        if not isinstance(d, dict):
            continue
        new = copy.deepcopy(d)
        try:
            APP[name](new, M, env)
        except (TypeError, KeyError, AttributeError, OverflowError, ValueError) as exc:
            _log()
            raise ValueError(f"The app's list of {WORDS.get(name, name)} holds something unexpected. Nothing was changed.") from exc
        if name == "notes":
            env["notes"] = {x.get("id"): x.get("ch") for x in _rows(new.get("notes"))}
        if new != d:
            C.put[p] = (_blob(new), None, None)
            counts[name] = _changed(d, new)
    kept = _numbered(Path(book.path) / "app" / "published", ("json",), "kept published texts")
    names = _renames(kept, M)
    for k, to in names.items():
        p = kept[k]
        if M.op == "join" and k == M.n + 1 and M.n in kept:
            C.drop.add(p)
            C.warn.append(f"The kept published text of chapter {k} goes. It stays in the checkpoint.")
            continue
        d = _app_data(p, "publish")
        if isinstance(d, dict) and _num(d.get("n")) == k:
            C.put[to] = (_blob({**d, "n": M.one(k)}), C.times(p)[0], None)
            C.drop.add(p)
        else:
            C.move[to] = p
    C.row("Kept published texts", len(names))
    return counts


def _changed(a, b) -> int:
    """How many entries differ, for the list on the first screen."""
    if isinstance(a, dict) and isinstance(b, dict):
        inner = [k for k in a if isinstance(a[k], (dict, list)) and k in b and a[k] != b[k]]
        same = len(a) == len(b) and a.keys() == b.keys()
        if inner and same:
            return sum(_changed(a[k], b[k]) if len(a) < 4 else 1 for k in inner)
        return max(1, sum(1 for k in a if k not in b or a[k] != b[k]))
    if isinstance(a, list) and isinstance(b, list):
        return max(1, sum(1 for x, y in zip(a, b) if x != y) + abs(len(a) - len(b)))
    return 1


def _prepare(ctx, path: str, op: str, n: int, at: int = -1, title: str = "", moves=None) -> Change:
    book = _whole(ctx, path)
    root = Path(book.path)
    n = _int(n, "The chapter")
    C = Change(op, n)
    chapters = _numbered(root / "chapters", ("md",), "text files")
    facts = _numbered(root / "facts", ("yaml", "yml"), "fact files")
    if n not in chapters:
        raise ValueError(f"Chapter {n} has no text yet.")
    if op == "join" and n + 1 not in chapters:
        raise ValueError(f"There is no text for chapter {n + 1}, so there is nothing to join with.")
    title = " ".join(str(title or "").split())[:200]
    second = {n + 1} if op == "join" else set()            # the chapter that goes into n

    # the text itself
    raw, text = _read(chapters[n], f"Chapter {n}")
    t, _, made = C.times(chapters[n])
    if op == "split":
        a, b = _split_text(C, text, _int(at, "The line"), title)
        width = min(len(p.stem) for p in chapters.values())
        C.put[chapters[n].with_name(_named(chapters[n].stem, n + 1, width) + chapters[n].suffix)] = (b.encode("utf-8"), t, made)
    else:
        text2 = _read(chapters[n + 1], f"Chapter {n + 1}")[1]
        a = _join_text(C, text, text2)
        C.drop.add(chapters[n + 1])
        old = editing._title(_head(text2)).strip()
        if old:
            C.warn.append(f"The title of chapter {n + 1}, “{old}”, is taken out. " + (
                f"Chapter {n} keeps its own title." if editing._title(_head(text)).strip() else
                f"Chapter {n} has no title. You can give it this one afterwards."))
        more = _head_more(_head(text), _head(text2))
        if more:
            C.warn.append(f"Above the text of chapter {n + 1} there is more than a title: {_and(more)}. That is taken out too. "
                          "It stays in the checkpoint.")
    C.put[chapters[n]] = (_bytes(raw, a), t, made)
    M = C.M
    names = _renames(chapters, M)
    C.move.update({to: chapters[k] for k, to in names.items() if k not in second})
    C.row("Chapters", len(names.keys() - second), "get another number")

    # fact files
    names = _renames(facts, M)
    for k in facts:
        if k == n or k in second:
            continue
        what = f"The fact file of chapter {k}"
        fraw, ftext = _read(facts[k], what)
        try:
            new = _facts_text(ftext, M, what)
        except BookError:
            raise ValueError(f"{what} has a mistake in it and can't be read. Nothing was changed. Fix it first (Problems "
                             "lists it).") from None
        to = names.get(k, facts[k])
        if new != ftext:
            C.put[to] = (_bytes(fraw, new), C.times(facts[k])[0], None)
            if to != facts[k]:
                C.drop.add(facts[k])
        elif to != facts[k]:
            C.move[to] = facts[k]
    C.row("Fact files", len(names.keys() - second), "get another number. The deadlines of open questions move along")
    _own_facts(C, ctx, path, book, facts, as_list(moves))

    # plan, arcs, settings
    for rel, fn, what in (("outline/plan.yaml", _plan_text, "Chapter plan"), ("outline/arcs.yaml", _arcs_text, "Arcs and volumes"),
                          ("book.yaml", _ignore_text, "Ignored problems")):
        p = root / rel
        if p.is_file():
            praw, ptext = _read(p, what)
            try:
                new = fn(ptext, M)
            except BookError:
                raise ValueError(f"{what}: the file has a mistake in it and can't be read. Nothing was changed. Fix it first "
                                 "(Problems lists it).") from None
            C.warn += M.gone
            M.gone = []
            if new != ptext:
                C.put[p] = (_bytes(praw, new), C.times(p)[0], None)
                C.row(what, max(1, sum(1 for x, y in zip(ptext.splitlines(), new.splitlines()) if x != y)), "changed lines")

    # summaries of stretches of chapters
    d = root / "summaries" / "chunks"
    chunks = [(p, m) for p in sorted(d.glob("*.md")) if (m := re.fullmatch(r"(\d+)-(\d+)", p.stem))] if d.is_dir() else []
    border, moved = any(int(m[2]) == n for _, m in chunks), 0
    for p, m in chunks:
        lo, hi = M.span(int(m[1]), int(m[2]), border=border)
        if lo > hi:
            raise ValueError(f"There is a summary for chapter {int(m[1])} alone. Joining would leave it without a chapter. "
                             "Move or delete that summary first.")
        if (lo, hi) != (int(m[1]), int(m[2])):
            C.move[p.with_name(f"{lo:0{len(m[1])}d}-{hi:0{len(m[2])}d}.md")] = p
            moved += 1
    C.row("Summaries", moved)

    # reader diaries, briefs and reports, reader numbers
    diaries = _numbered(root / "reader", ("yaml", "yml"), "reader diaries")
    briefs = _brief_names(root / "briefs", M, max([*chapters, *(k for k in book.plan() if isinstance(k, int))]))
    names = _renames(diaries, M)
    if second & diaries.keys() and n in diaries:
        old, i = root / "briefs" / f"reader-{n:04d}-old.yaml", 2
        while old.exists() or old in briefs.values():
            old, i = old.with_name(f"reader-{n:04d}-old-{i}.yaml"), i + 1
        C.move[old] = diaries[n]
        C.warn.append(f"The test reader's diary after chapter {n + 1} becomes the one of chapter {n}. The old one of chapter "
                      f"{n} is kept with the briefs.")
    for k, to in names.items():
        what = f"The reader diary of chapter {k}"
        draw, dtext = _read(diaries[k], what)
        try:
            dd = parse_yaml(dtext, what)
        except BookError:
            dd = None                                      # shown as damaged in the app; it moves as it is
        if isinstance(dd, dict) and dd.get("chapter") == k:
            new = _same(_put(dtext, [(_get(_nodes(dtext, what), "chapter"), M.one(k))]), {**dd, "chapter": M.one(k)}, what)
            C.put[to] = (_bytes(draw, new), C.times(diaries[k])[0], None)
            C.drop.add(diaries[k])
        else:
            C.move[to] = diaries[k]
    C.row("Reader diaries", len(names))
    C.move.update({to: p for p, to in briefs.items()})
    C.row("Briefs, drafts and check reports", len(briefs))
    p = metrics.path(book)
    if p.is_file():
        mraw, mtext = _read(p, "The table of reader numbers")
        new, count = _metrics_text(mtext, M, C)
        if new != mtext:
            C.put[p] = (_bytes(mraw, new), C.times(p)[0], None)
            C.row("Rows of reader numbers", count)

    _final_stamps(C, chapters, facts)
    for name, count in _app_files(C, book, lambda: ctx.issues(path)).items():
        if name not in ("comfort-mix", "stats-cache"):
            C.row(WORDS[name][:1].upper() + WORDS[name][1:], count)
    _say(C, book)
    _fits(C)
    return C


def _own_facts(C: Change, ctx, path, book, facts, moves: list) -> None:
    """The fact files of the split or joined chapter itself, and the check that the story still ends the same."""
    n, op, M = C.n, C.op, C.M
    parsed, texts = {}, {}
    for k in facts.keys() & ({n, n + 1} if op == "join" else {n}):
        name = f"The fact file of chapter {k}"
        raw, text = _read(facts[k], name)
        try:
            d = parse_yaml(text, name)
        except BookError:
            raise ValueError(f"{name} has a mistake in it and can't be read. Nothing was changed. Fix it first (Problems lists "
                             "it).") from None
        if d is not None and not isinstance(d, dict):
            raise ValueError(f"{name} can't be read as facts. Nothing was changed. Fix it first.")
        parsed[k], texts[k] = d or {}, (raw, text)
    if n not in parsed:
        if moves:
            raise ValueError(f"Chapter {n} has no facts yet, so no line can move.")
        if parsed:                     # only the second one was taken in: its facts would claim to cover both
            raise ValueError(f"Chapter {n + 1} is ingested but chapter {n} isn't. Ingest chapter {n} first.")
        return
    raw, text = texts[n]
    mtime, name, lost = C.times(facts[n])[0], f"The fact file of chapter {n}", False
    if op == "split":
        first, second = _split_facts(parsed[n], n, moves)
        if first != parsed[n]:
            text, lost = _retext(text, parsed[n], first, name)
        width = min(len(p.stem) for p in facts.values())
        to = facts[n].with_name(_named(facts[n].stem, n + 1, width) + facts[n].suffix)
        rest = _facts_moved({k: v for k, v in second.items() if k != "chapter"}, M)
        C.put[to] = (_dump({"chapter": n + 1, **rest}).encode("utf-8"), mtime, None)
        C.row("Lines of facts for the second half", len(moves))
        new = {n: first, n + 1: second}
    else:
        joined = parsed[n]
        if n + 1 in parsed:
            C.drop.add(facts[n + 1])
            if len(parsed[n + 1].keys() - {"chapter"}):
                joined = _join_facts(parsed[n], parsed[n + 1])
                got = [w for w, ks in (("day", ("day", "date")), ("place", ("location",)))
                       if any(joined.get(k) != parsed[n].get(k) for k in ks)]
                if got:
                    C.warn.append(f"Chapter {n} gets the {' and the '.join(got)} of chapter {n + 1}, because the story is there "
                                  "at the end." + (f" The events of chapter {n} keep their own day."
                                                   if "day" in got and parsed[n].get("timeline") else ""))
        else:
            C.warn.append(f"Chapter {n + 1} isn't ingested yet. Afterwards chapter {n} counts as ingested, although its second "
                          "half is not: ingest it again.")
        if joined != parsed[n]:
            before = {k: v for k, v in book.facts().items() if k < n}
            was = _replay(book, {**before, n: parsed[n], n + 1: parsed[n + 1]}).secrets
            now = _replay(book, {**before, n: joined}).secrets
            for s in _touched(joined):       # what readers know must not change because two chapters are one now
                if s in now and s in was and now[s]["reader"] != was[s]["reader"] and was[s]["reader"] is not None:
                    box = joined.setdefault("secrets", {})
                    box["reader"] = [*as_list(box.get("reader")), {"id": s, "state": was[s]["reader"]}]
            text, lost = _retext(text, parsed[n], joined, name)
            C.row("Facts of both chapters in one file", 1)
        new = {n: joined}
    text = _facts_text(text, M, name)
    if text != texts[n][1]:
        C.put[facts[n]] = (_bytes(raw, text), mtime, None)
    if lost:
        C.warn.append(f"Remarks (after a #) in the fact file of chapter {n} go. They stay in the checkpoint.")
    if moves or (op == "join" and n + 1 in parsed):
        old = book.facts()
        rest = {M.one(k): v for k, v in old.items() if k != n and not (op == "join" and k == n + 1)}
        was, now = _replay(book, old), _replay(book, {**rest, **new})
        gap = _state_gap(story_state(was), story_state(now), ctx.story(path))
        if not gap and _moment(was, n if op == "split" else n + 1) != _moment(now, max(new)):
            gap = MOMENT
        if gap and op == "split":
            raise ValueError(f"With these lines moved, {gap}. Nothing was changed. Move other lines, or none.")
        if gap:
            raise ValueError(f"With both chapters in one, {gap}: one chapter can't hold both. Nothing was changed. Change the "
                             "facts of these two chapters first.")


def _touched(d: dict) -> list[str]:
    out = []
    for v in _dict(d.get("secrets")).values():
        out += [str(x.get("id") if isinstance(x, dict) else x) for x in as_list(v)]
    return list(dict.fromkeys(out))


def _final_stamps(C: Change, chapters: dict, facts: dict) -> None:
    """A file must never look the same as the one that had its name before (caches go by time and size), so such a file
    gets a time a hair later. Then: which stamp each chapter's text and facts had, and which they get."""
    was = {p: C.times(p)[:2] for p in {*C.put, *C.move} if C.stat(p) and stat.S_ISREG(C.stat(p).st_mode)}
    for p, (data, t, made) in list(C.put.items()):
        while t is not None and was.get(p) == (t, len(data)):
            t += 1000
        C.put[p] = (data, t, made)
    for p, old in C.move.items():
        t, size, _ = C.times(old)
        while was.get(p) == (t, size):
            t += 1000
        C.touch[p] = t
    for kind, files in (("chapters", chapters), ("facts", facts)):
        names = _renames(files, C.M)
        for k, p in files.items():
            old, to = "%d:%d" % C.times(p)[:2], names.get(k, p)
            if to in C.put:
                if kind == "chapters":
                    continue                               # another text: a record of the old one must not fit it
                now = f"{C.put[to][1]}:{len(C.put[to][0])}"
            elif to in C.move:
                now = f"{C.touch[to]}:{old.split(':')[1]}"
            else:
                now = "%d:%d" % C.times(to)[:2]
            C.M.stamps[(kind, k)] = (old, now)


_SAID = re.compile(r"\b(?:ch|chs|chapter|chapters)\.?\s*#?(\d{1,5})\b", re.I)


def _say(C: Change, book) -> None:
    """What the user has to know: words that hold numbers, things that stay behind."""
    n, op, root = C.n, C.op, Path(book.path)
    if C.M.crossed:
        k = len(C.M.crossed)
        C.warn.append(f"{k} {'note or mark lies' if k == 1 else 'notes or marks lie'} across the place you cut. "
                      f"{'It stays' if k == 1 else 'They stay'} with chapter {n} and may no longer find the words.")
    hits, where = 0, []
    for folder, what in (("canon", "story cards"), ("outline", "outline notes"), ("summaries", "summaries")):
        got = 0
        for p in (root / folder).rglob("*") if (root / folder).is_dir() else ():
            if p.suffix.lower() in (".md", ".txt") or p.name in ("arcs.yaml", "plan.yaml"):
                try:
                    text = p.read_text(encoding="utf-8", errors="replace")
                except OSError as exc:
                    _log(f"chapter references in {p.name}: {exc}")
                    continue
                got += sum(1 for m in _SAID.finditer(text) if int(m[1]) > n)
        if got:
            hits += got
            where.append(what)
    if hits:
        places = where[0] if len(where) == 1 else f"{', '.join(where[:-1])} and {where[-1]}"
        C.left.append(f"{hits} chapter {'number' if hits == 1 else 'numbers'} written in words (like “chapter {n + 3}”) in your "
                      f"{places} {'stays as it is' if hits == 1 else 'stay as they are'}.")
    C.left.append("Files you exported or sent before, text files outside the chapters, and older copies in backups keep their "
                  "old numbers. Answers from test readers to a file you sent earlier use the old numbers too.")
    if op == "split":
        C.left.append(f"The recorded title, summary and facts of chapter {n} still describe both halves, except for lines you "
                      f"move. Ingest chapters {n} and {n + 1} again if you want them exact.")
    if planning.find_generator(book):
        C.warn.append("A script in this novel makes its chapter plan. It does not know the new numbers: change it there too, "
                      "or it will write the old numbers back.")
    for name, what in APP_STALE.items():
        d = _dict(_app_data(store.book_file(book, name), name))
        if d.get("proposal") or d.get("proposals"):
            C.left.append(f"{what[:1].upper()}{what[1:]} was made for the old numbers and will not fit any more.")


def _checked(paths) -> dict[Path, Path]:
    """{path: the real one}, refused when it lies outside the folders the app may write in. Each folder is looked up once."""
    real = {d: store.check(d) for d in {p.parent for p in paths}}
    return {p: real[p.parent] / p.name for p in paths}


def _fits(C: Change) -> None:
    """Nothing may be in the way, and every file that has to move or change can be written."""
    olds = set(C.olds())
    _checked([*C.put, *C.move, *olds])
    for p in (*C.put, *C.move):
        if p not in olds and C.stat(p):
            raise ValueError(f"A file called {p.name} is in the way. Move or rename it first. Nothing was changed.")
    if len({os.path.normcase(str(p)) for p in (*C.put, *C.move)}) != len(C.put) + len(C.move):
        raise ValueError("Two files would get the same name. Nothing was changed.")
    for p in olds:
        if not C.stat(p):
            raise ValueError(STALE)
        if stat.S_ISREG(C.stat(p).st_mode) and not C.stat(p).st_mode & stat.S_IWRITE:
            raise ValueError(f"The file {p.name} is read-only, so it can't be changed. Turn that off in its properties first. "
                             "Nothing was changed.")


def _history(C: Change, root: Path) -> None:
    """The kept versions of every file that gets another number go along with it."""
    M, n = C.M, C.n
    top = history._dir(root / "chapters" / "x.md").parent.parent
    for sub, ext in (("chapters", ("md",)), ("facts", ("yaml", "yml")), ("reader", ("yaml", "yml"))):
        if not (top / sub).is_dir():
            continue
        dirs = {}
        for p in sorted((top / sub).iterdir()):
            m = NUM_FILE.match(p.name)
            if m and m[2].lower() in ext and p.is_dir():
                dirs.setdefault(int(m[1]), p)
        for k, to in _renames(dirs, M).items():
            if C.op == "join" and k == n + 1 and to.exists():
                _merge_versions(C, dirs[k], to, k, root / sub / to.name)
                C.drop.add(dirs[k])
            else:
                C.move[to] = dirs[k]
                C.index[to] = (str(root / sub / dirs[k].name), str(root / sub / to.name))


def _merge_versions(C: Change, old: Path, to: Path, k: int, path: Path) -> None:
    mine, more = history._index(to), history._index(old)
    rows = [v for v in mine.get("versions", []) if isinstance(v, dict)]
    have = {v.get("id") for v in rows}
    for v in more.get("versions", []):
        f = old / f"{v.get('id')}.v" if isinstance(v, dict) and history._VID.match(str(v.get("id"))) else None
        if f is None or not f.is_file():
            continue
        vid, i = str(v["id"]), 0
        while vid in have or (to / f"{vid}.v").exists():
            vid, i = f"{vid[:-3]}{i:03d}", i + 1
        have.add(vid)
        rows.append({**v, "id": vid, "reason": f"chapter {k} before joining: {v.get('reason') or ''}"[:200]})
        C.put[to / f"{vid}.v"] = (f.read_bytes(), None, None)
    rows.sort(key=lambda v: str(v.get("id")))
    C.put[to / "index.json"] = (_blob({**mine, "path": str(path), "versions": rows}), None, None)


# ---- making it happen, or not at all ---------------------------------------------------------------------------------------
def _hold_root() -> Path:
    return store.check(store.PATHS["backups"] / HOLD)


def _mv(a: Path, b: Path) -> None:
    """Rename a file or folder. Windows refuses for a moment while a scanner looks at it."""
    for i in range(8):
        try:
            os.rename(a, b)
            return
        except FileNotFoundError:
            if i or not os.path.lexists(a):                # b's folder is missing, or was until another thread made it
                raise
            b.parent.mkdir(parents=True, exist_ok=True)
        except PermissionError:
            if i == 7:
                raise
            time.sleep(0.03 * (i + 1))
        except OSError as exc:
            if getattr(exc, "winerror", None) != 17 and exc.errno != errno.EXDEV:     # not "on another drive"
                raise
            tmp = b.with_name(f".{b.name}.bookops.tmp")
            rm_tree(tmp)
            (shutil.copytree if a.is_dir() else shutil.copy2)(a, tmp)
            os.rename(tmp, b)
            shutil.rmtree(a) if a.is_dir() else a.unlink()
            return


def _write_new(p: Path, data: bytes) -> None:
    with open(p, "wb") as f:
        f.write(data)
        f.flush()
        os.fsync(f.fileno())


def _many(fn, rows) -> None:
    """fn for every row, several at once. Waits for all of them, also when one fails; then raises the first failure."""
    with ThreadPoolExecutor(16) as pool:
        for x in [pool.submit(fn, row) for row in rows]:
            x.result()


def _stage(todo: list[tuple[Path, bytes]]) -> None:
    """Write the new files, each one down to the disk, before anything of the novel is touched."""
    _many(lambda x: _write_new(*x), todo)


def _set_created(p: Path, ns: int) -> None:
    """Chapters shows when a chapter was written, and Windows gives a renamed file the date of the file that had its name
    a moment ago. A date that can't be set is logged."""
    if os.name != "nt" or abs(p.stat().st_ctime_ns - ns) < 10 ** 9:
        return
    try:
        import ctypes
        from ctypes import wintypes as W
        k = ctypes.WinDLL("kernel32", use_last_error=True)
        k.CreateFileW.restype = W.HANDLE
        k.CreateFileW.argtypes = [W.LPCWSTR, W.DWORD, W.DWORD, ctypes.c_void_p, W.DWORD, W.DWORD, W.HANDLE]
        k.SetFileTime.argtypes = [W.HANDLE, ctypes.POINTER(W.FILETIME), ctypes.c_void_p, ctypes.c_void_p]
        k.CloseHandle.argtypes = [W.HANDLE]
        h = k.CreateFileW(str(p), 0x100, 7, None, 3, 0, None)   # FILE_WRITE_ATTRIBUTES, OPEN_EXISTING
        if h in (None, W.HANDLE(-1).value):
            raise ctypes.WinError(ctypes.get_last_error())
        try:
            t = ns // 100 + 116444736000000000
            if not k.SetFileTime(h, ctypes.byref(W.FILETIME(t & 0xFFFFFFFF, t >> 32)), None, None):
                raise ctypes.WinError(ctypes.get_last_error())
        finally:
            k.CloseHandle(h)
    except Exception as exc:
        _log(f"_set_created, {p.name}: {exc}")


def _fix_index(d: Path, path: str) -> None:
    """A moved version folder names the file it belongs to."""
    f = d / "index.json"
    try:
        idx = json.loads(f.read_text(encoding="utf-8"))
    except (FileNotFoundError, ValueError):                # a damaged list of versions is rebuilt by history itself
        return
    if isinstance(idx, dict) and idx.get("path") != path:
        idx["path"] = path
        tmp = f.with_name(".index.json.tmp")
        tmp.write_bytes(_blob(idx))
        store._replace(tmp, f)


class ListDamaged(ValueError):
    """Nobody can tell any more where the old files in a hold folder belong. Its text says where they are and what to do."""


def _spec(d: Path) -> dict:
    """The list of moved files in a hold folder. ValueError when it is damaged."""
    spec = json.loads((d / "list.json").read_bytes().decode("utf-8"))
    if not (isinstance(spec, dict) and isinstance(spec.get("book"), str) and isinstance(spec.get("index"), dict)
            and all(isinstance(x, list) and len(x) == 2 for x in spec["index"].values())
            and all(isinstance(spec.get(k), list) and all(
                isinstance(x, list) and len(x) == 4 and isinstance(x[0], str) and isinstance(x[1], str) for x in spec[k])
                for k in ("old", "new"))):
        raise ValueError("it is not a list of moved files")
    return spec


def _give_up(now: Path) -> ListDamaged:
    """The list is damaged: the folder with the old files is set aside whole, so the novel can be split and joined again."""
    aside = safety.set_aside(now)
    return ListDamaged(
        f"The app's list of the moved files of the novel in the folder {now.parent.name} is damaged, so it can't put them back. "
        "Chapters may be missing from the novel, or be there twice. Nothing was deleted. The old files are in this folder: "
        f"{aside or now}. To get the whole novel back, restore the last checkpoint (Settings, Backups)." + (
            "" if aside else " Another program has a file in that folder open. Close it and start the app again; until then this "
                             "novel can't be split or joined."))


def _take_back(now: Path) -> list[str]:
    """Put everything back as the list says. Safe to run again after being cut off. -> names that could not be put back.
    ListDamaged when the list can't be used: then nothing is moved and nothing deleted."""
    try:
        spec = _spec(now)
    except FileNotFoundError:                              # the list is written before anything moves
        if (now / "list.done").exists() or not _left(now):
            _away(now)
            return []
        _log(f"the list of moved files in {now} is gone")
        raise _give_up(now) from None
    except OSError as exc:                                 # it may be readable at the next start
        _log(f"the list of moved files in {now}: {exc}")
        return ["the list of moved files"]
    except ValueError as exc:
        _log(f"the list of moved files in {now} is damaged: {exc}")
        raise _give_up(now) from None
    stuck, real = [], _checked([Path(p) for p, *_ in (*spec["new"], *spec["old"])])

    def tried(fn, name):
        try:
            fn()
        except OSError:
            _log()
            stuck.append(name)
    if (now / "second").exists():                          # new files were going in: take them out again
        for path, src, *_ in reversed(spec["new"]):
            p, s = real[Path(path)], now / src
            if p.exists() and not s.exists():
                tried(lambda: _mv(p, s), p.name)
        if stuck:
            return stuck
        tried((now / "second").unlink, "the list of moved files")
        if stuck:
            return stuck
    for path, k, mtime, made in spec["old"]:
        p, s = real[Path(path)], now / k
        if not s.exists():
            continue
        if p.exists():                                     # somebody made a file there meanwhile: keep it, but ours goes back
            tried(lambda: _mv(p, p.with_name(f"{p.name}.{time.strftime('%H%M%S')}.kept")), p.name)
        tried(lambda: _mv(s, p), p.name)
        if p.is_file() and mtime is not None:
            tried(lambda: os.utime(p, ns=(mtime, mtime)) if p.stat().st_mtime_ns != mtime else None, p.name)
            if made:
                _set_created(p, made)
    for new, (was, _) in spec["index"].items():
        d = Path(new).with_name(Path(was).name)
        if d.is_dir():
            tried(lambda: _fix_index(d, was), d.name)
    if not stuck:
        try:
            _put_jobs(_dict(json.loads((now / "jobs.json").read_text(encoding="utf-8"))))
        except (FileNotFoundError, ValueError):            # not there, or cut off while it was written: no job was changed yet
            pass
        except OSError:
            _log()
            return ["the list of Claude jobs"]
        rm_tree(Path(spec["book"]) / ".cache")
        if _left(now):
            _log(f"the list in {now} does not name all the old files")
            raise _give_up(now)
        _away(now)
    return stuck


def _left(now: Path) -> bool:
    """Old files are still in this hold folder."""
    return (now / "old").is_dir() and any((now / "old").iterdir())


def _away(d: Path) -> None:
    """Remove a finished hold folder. Its list gets another name first, so nothing is ever put back from it; it goes last,
    as old files without any list count as lost."""
    try:
        if (d / "list.json").exists():
            store._replace(d / "list.json", d / "list.done")
        if (d / "old").exists():
            rm_tree(d / "old")
        if (d / "old").exists():                           # a file in it is in use: the next start removes it
            return
    except OSError:
        _log()
        return
    rm_tree(d)


def _busy():
    """One change at a time, also with a second window of the app open. -> a function that lets go."""
    d = _hold_root()
    d.mkdir(parents=True, exist_ok=True)
    try:
        return safety._hold(d)
    except ValueError:
        raise ValueError("Another window of the app is splitting or joining chapters right now.") from None


def _swap(root: Path, new: list, old: list, index: dict, stage: list[tuple[str, bytes]], info: dict) -> Path:
    """Move `old` [(path, place in the hold, mtime, created)] out and `new` [(path, where in the hold it comes from, mtime,
    created)] in. The old files must still have the times and sizes in `info["check"]` once they are locked. All or nothing.
    -> the hold folder of the finished change."""
    old, new = (sorted(rows, key=lambda x: str(x[0])) for rows in (old, new))      # a folder before what lies in it
    now = _hold_root() / root.name / "now"
    check, got = info.pop("check"), []
    paths = set(_checked([p for p, *_ in (*new, *old)]).values())
    try:
        for x in {id(x): x for x in (store._lock(p) for p in sorted(paths, key=str))}.values():
            if not x.acquire(timeout=20):
                raise ValueError("The novel is being saved somewhere else in the app. Wait a moment, then try again.")
            got.append(x)
        for p, was in check.items():
            if store.stamp(p) != f"{was[0]}:{was[1]}":
                raise ValueError(STALE)
        for sub in ("old", "new"):
            (now / sub).mkdir(parents=True, exist_ok=True)
        _stage([(now / src, data) for src, data in stage])
        spec = {**info, "book": str(root), "old": [[str(p), *r] for p, *r in old], "new": [[str(p), *r] for p, *r in new],
                "index": {str(k): v for k, v in index.items()}}
        _write_new(now / "list.tmp", json.dumps(spec, ensure_ascii=False).encode("utf-8"))
        _mv(now / "list.tmp", now / "list.json")
        inner, outer = _nested(old)                        # what lies in a folder that moves too goes out before it
        _many(lambda x: _mv(x[0], now / x[1]), inner)
        _many(lambda x: _mv(x[0], now / x[1]), outer)
        _write_new(now / "second", b"1")
        inner, outer = _nested(new)                        # and in after it
        _many(lambda x: _move_in(now, *x), outer)
        _many(lambda x: _move_in(now, *x), inner)
        for d, (_, path) in index.items():
            _fix_index(Path(d), path)
        rm_tree(root / ".cache")
    except Exception as exc:
        try:
            stuck = _take_back(now) if now.exists() else []
        except ListDamaged as lost:
            raise ValueError(f"It did not work. {lost}") from exc
        if stuck:
            raise ValueError(f"It did not work, and {len(stuck)} {'file' if len(stuck) == 1 else 'files'} could not be put back "
                             f"yet ({', '.join(stuck[:3])}). Close other programs that use them and start the app again: it "
                             "will finish putting them back.") from exc
        if isinstance(exc, ValueError):
            raise
        _log()
        name = Path(exc.filename).name if getattr(exc, "filename", None) else ""
        why = f"{name} is in use or can't be written" if name and not re.fullmatch(r"\d+", name) else "a file could not be written"
        raise ValueError(f"It did not work: {why}. Everything was put back as it was.") from exc
    finally:
        for x in got:
            x.release()
    return now


def _nested(rows: list) -> tuple[list, list]:
    """(rows inside a folder that is a row itself, the other rows)."""
    top = {p for p, *_ in rows}
    split = ([], [])
    for x in rows:
        split[top.isdisjoint(x[0].parents)].append(x)
    return split


def _move_in(now: Path, p: Path, src: str, mtime: int | None, made: int | None) -> None:
    _mv(now / src, p)
    if mtime is not None:
        st = p.stat()
        if stat.S_ISREG(st.st_mode) and st.st_mtime_ns != mtime:
            os.utime(p, ns=(mtime, mtime))
    if made:
        _set_created(p, made)


def _whole(ctx, path: str):
    """The novel, unless half of it is still in the hold (then even its settings can be missing)."""
    if (_hold_root() / Path(str(path)).name / "now" / "list.json").exists():
        raise ValueError("An earlier split or join was cut off. Close the app and open it again: it puts everything back first.")
    return ctx.book(path)


def _quiet(book) -> None:
    safety._quiet_now()
    root = os.path.normcase(str(book.path))
    for e in safety._entries().values():
        if isinstance(e, dict) and e.get("kind") == "chapter" and os.path.normcase(str(e.get("book"))) == root:
            raise ValueError(f"Chapter {e.get('ref')} has unsaved text kept from an earlier session. Restore or discard it "
                             "first (Settings, Backups).")


def _old_rows(paths) -> tuple[list, dict, dict]:
    """(rows for `_swap`, {path: its place in the hold}, {file: stamp})."""
    rows, slot, check = [], {}, {}
    for i, p in enumerate(paths):
        st = p.stat()
        f = stat.S_ISREG(st.st_mode)
        slot[p] = f"old/{i}"
        rows.append((p, slot[p], st.st_mtime_ns if f else None, st.st_ctime_ns if f and p.parent.name == "chapters" else None))
        if f:
            check[p] = (st.st_mtime_ns, st.st_size)
    return rows, slot, check


def _apply(ctx, path: str, C: Change, key: str, name: str) -> dict:
    book = _whole(ctx, path)
    root = Path(book.path)
    let_go = _busy()
    try:
        cp = safety.save_checkpoint(root, name)
        for k in (C.n, C.n + 1) if C.op == "join" else (C.n,):
            _keep_text(book.chapter_files()[k], name[:1].lower() + name[1:])
        _history(C, root)
        _fits(C)
        old, slot, check = _old_rows(C.olds())
        made = {p: c for p, _, _, c in old}
        put = sorted(C.put.items(), key=lambda x: str(x[0]))
        stage = [(f"new/{i}", data) for i, (_, (data, _, _)) in enumerate(put)]
        new = [(p, f"new/{i}", t, c) for i, (p, (_, t, c)) in enumerate(put)]
        new += [(p, slot[src], C.touch.get(p), made.get(src)) for p, src in sorted(C.move.items(), key=lambda x: str(x[0]))]
        if _digest(_listing(root)) != key:
            raise ValueError(STALE)
        now = _swap(root, new, old, C.index, stage, {
            "op": C.op, "n": C.n, "at": time.strftime("%Y-%m-%d %H:%M"), "check": check, "off": C.M.off, "size": C.M.size})
        _keep(now, root, _move_jobs(now, root, C.M))
    finally:
        let_go()
    return {"ok": True, "n": C.n, "checkpoint": cp["name"], "at": cp["at"]}


def _keep_text(p: Path, reason: str) -> None:
    """Save the chapter as an old version, unless a try that failed just before did it already."""
    data, rows = p.read_bytes(), history.versions(p)
    try:
        if rows and rows[0].get("reason") == reason and history.read_bytes(p, rows[0]["id"]) == data:
            return
    except (OSError, ValueError, LookupError):
        pass
    history.save(p, data, reason=reason)


def _keep(now: Path, root: Path, jobs: dict) -> None:
    """The change is done: keep what it replaced for one Undo."""
    last = now.with_name("last")
    try:
        after = {"listing": _listing(root), "jobs": jobs, "problems": _problems_sum(root),
                 "place": store.stamp(store.book_file(root, "reading"))}
        _write_new(now / "after.json", json.dumps(after, ensure_ascii=False).encode("utf-8"))
        if last.exists():
            try:
                _spec(last)
            except FileNotFoundError:
                (_away if (last / "list.done").exists() else safety.set_aside)(last)
            except (OSError, ValueError) as exc:           # its old files may be the only ones left
                _log(f"the list of moved files in {last} can't be used: {exc}")
                safety.set_aside(last)
            else:
                _away(last)
        if last.exists():
            _mv(last, last.with_name(f"old-{time.time_ns()}"))
        _mv(now, last)
    except OSError:            # the novel is complete; without this folder there is only no Undo
        _log()
        _away(now)


def _problems_sum(root: Path) -> str:
    """The put-off problems without the date the app notes by itself when one is gone."""
    d = _dict(store.read(store.book_file(root, "problems"), {}))
    return hashlib.sha1(json.dumps({k: {a: b for a, b in _dict(v).items() if a != "gone"} for k, v in d.items()},
                                   sort_keys=True).encode()).hexdigest()


def _job_chapters(root: Path) -> dict:
    """{job id: chapter} of this novel's finished Claude jobs."""
    try:
        d = store.read(store.global_file("jobs"), {})
    except (OSError, ValueError):
        _log()
        return {}
    return {str(x.get("id")): x["chapter"] for x in _rows(_dict(d).get("jobs"))
            if _num(x.get("chapter")) is not None and os.path.normcase(str(x.get("book"))) == os.path.normcase(str(root))}


def _put_jobs(want: dict) -> None:
    """The list of finished Claude jobs names chapters too: give these jobs these chapters."""
    def go(cur):
        for x in _rows(_dict(cur).get("jobs")):
            if str(x.get("id")) in want:
                x["chapter"] = want[str(x["id"])]
        return cur
    try:
        if want and store.global_file("jobs").is_file():
            store.update(store.global_file("jobs"), go, {"jobs": []})
    except (OSError, ValueError):
        _log()


def _set_jobs(now: Path, was: dict, want: dict) -> None:
    """Like `_put_jobs`, with the old chapters written into the hold first: cut off now, they go back with the files."""
    if not want:
        return
    try:
        _write_new(now / "jobs.json", json.dumps(was, ensure_ascii=False).encode("utf-8"))
    except OSError:                                        # the numbers stay old then: only the list of jobs shows them
        _log()
        return
    _put_jobs(want)


def _move_jobs(now: Path, root: Path, M: Shift) -> dict:
    """-> {job id: the chapter it named before}."""
    was = {k: ch for k, ch in _job_chapters(root).items() if M.one(_num(ch)) != _num(ch)}
    want = {k: M.one(ch) if isinstance(ch, int) else str(M.one(_num(ch))) for k, ch in was.items()}
    _set_jobs(now, was, want)
    return was


# ---- actions: split and join ------------------------------------------------------------------------------------------------
@action("bookops.start")
def start(ctx, book: str, n: int, line: int = -1) -> dict:
    """The lines chapter n can be cut at, the facts it recorded, and the line nearest to `line`."""
    b = _whole(ctx, book)
    n = _int(n, "The chapter")
    files = b.chapter_files()
    if n not in files:
        raise ValueError(f"Chapter {n} has no text yet.")
    text = _read(files[n], f"Chapter {n}")[1]
    cuts, at = _cuts(text), len(_head(text))
    if not cuts:
        raise ValueError(f"Chapter {n} has only one paragraph, so it can't be split.")
    count, before, rows = editing.words(text[at:]), 0, []
    for line_no, pos, words in cuts:
        before += editing.words(text[at:pos])
        at = pos
        rows.append({"line": line_no, "text": words[:140], "before": before, "after": count - before})
    want = _int(line, "The line")
    near = min(rows, key=lambda r: abs(r["line"] - want) if want > 0 else abs(r["before"] - count / 2))
    story, d = ctx.story(book), b.facts().get(n) or {}
    lines = [{"id": f"{key}:{i}", "kind": label, "text": _line_words(story, key, x)[:300]}
             for key, label in LINES for i, x in enumerate(_peek(d, key))]
    return {"n": n, "words": count, "rows": rows, "line": near["line"], "facts": lines, "title": editing._title(_head(text))}


def _ask(book, op: str, n: int) -> tuple[int | None, list[str]]:
    """(the number the user has to type, or None; the warnings) when readers already have these chapters."""
    marks = _marked(book)
    newest = max(marks, default=0)
    if n > newest:
        return None, []
    warn = [f"Chapter {newest} is the newest one marked as published, so readers know chapters {n} to {newest} by these numbers."
            if newest > n else f"Chapter {n} is marked as published: readers have it.",
            "After this, the numbers here and on the site are no longer the same until you change the site as well."]
    if op == "split":
        warn.append(f"The second half, chapter {n + 1}, is not marked as published, although readers have read it. Mark it in "
                    "Publish if that is what you want.")
    return n, warn


def _view(ctx, book: str, C: Change) -> dict:
    b = _whole(ctx, book)
    need, warn = _ask(b, C.op, C.n)
    words = [editing.words(_lf_body(C.put[p][0].decode("utf-8-sig"))) for p in sorted(C.put) if p.parent.name == "chapters"]
    return {"op": C.op, "n": C.n, "key": _digest(_listing(Path(b.path))), "words": words, "type": need,
            "rows": [{"what": a, "count": c, "text": t} for a, c, t in C.rows], "warn": [*warn, *C.warn], "left": C.left,
            "last": max(b.chapter_files(), default=C.n)}


@action("bookops.split_look")
def split_look(ctx, book: str, n: int, line: int, title: str = "", moves: list | None = None) -> dict:
    """Everything a split would move. Writes nothing."""
    return _view(ctx, book, _prepare(ctx, book, "split", n, line, title, moves))


@action("bookops.join_look")
def join_look(ctx, book: str, n: int) -> dict:
    """Everything joining chapter n with the next one would move. Writes nothing."""
    return _view(ctx, book, _prepare(ctx, book, "join", n))


def _go(ctx, book: str, op: str, n: int, key: str, typed, name: str, **how) -> dict:
    if not _OP.acquire(blocking=False):
        raise ValueError("Another split or join is still being made.")
    try:
        b = _whole(ctx, book)
        _quiet(b)
        need = _ask(b, op, n)[0]
        if need is not None and str("" if typed is None else typed).strip() != str(need):
            raise ValueError(f"Readers already have these chapters. Type {need}, the chapter's number, to go on.")
        if _digest(_listing(Path(b.path))) != str(key):
            raise ValueError(STALE)
        return {**_apply(ctx, book, _prepare(ctx, book, op, n, **how), str(key), name), "op": op}
    finally:
        _OP.release()


@action("bookops.split")
def split(ctx, book: str, n: int, line: int, key: str, title: str = "", moves: list | None = None, typed=None) -> dict:
    n = _int(n, "The chapter")
    return _go(ctx, book, "split", n, key, typed, f"Before splitting chapter {n}", at=line, title=title, moves=moves)


@action("bookops.join")
def join(ctx, book: str, n: int, key: str, typed=None) -> dict:
    n = _int(n, "The chapter")
    return _go(ctx, book, "join", n, key, typed, f"Before joining chapters {n} and {n + 1}")


# ---- actions: undo, and after a crash ----------------------------------------------------------------------------------------
def _last(root: Path) -> tuple[Path, dict, dict] | None:
    d = _hold_root() / root.name / "last"
    try:
        spec, after = _spec(d), json.loads((d / "after.json").read_text(encoding="utf-8"))
    except FileNotFoundError:
        return None
    except (OSError, ValueError) as exc:
        _log(f"_last, the change that could be undone: {exc}")
        return None
    return (d, spec, after) if os.path.normcase(str(spec.get("book"))) == os.path.normcase(str(root)) else None


STILL = "The checkpoint made before it is still there (Settings, Backups)."


def _lost_undo(root: Path) -> str:
    """Why there is no Undo although a split or join was made ("" = none was made)."""
    d = _hold_root() / root.name / "last"
    try:
        _spec(d)
        json.loads((d / "after.json").read_text(encoding="utf-8"))
    except FileNotFoundError:
        return ""
    except (OSError, ValueError):
        return f"The list of the last split or join can't be read, so it can't be undone. The old files are in this folder: {d}. {STILL}"
    return ""


def _undo_gap(root: Path, after: dict) -> str:
    """Why the last change can't be undone any more ("" = it can)."""
    here, then = _listing(root), dict(after["listing"])
    here.pop("app/problems.json", None), then.pop("app/problems.json", None)
    diff = sorted(k for k in here.keys() | then.keys() if here.get(k) != then.get(k) and not GENERATED.fullmatch(k))
    if not diff and _problems_sum(root) != after.get("problems"):
        diff = ["the list of problems"]
    if not diff:
        return ""
    m = next((m for k in diff if (m := re.match(r"(?:chapters|facts)/0*(\d+)\.", k))), None)
    return f"{'Chapter ' + m[1] if m else 'Something in the novel'} was changed since, so it can't be undone any more. {STILL}"


@action("bookops.last")
def last(ctx, book: str) -> dict:
    """The last split or join of this novel and why it can't be undone, if so."""
    root = Path(_whole(ctx, book).path)
    got = _last(root)
    if not got:
        why = _lost_undo(root)
        return {"last": None, "why": why} if why else {"last": None}
    _, spec, after = got
    return {"last": {"op": spec["op"], "n": spec["n"], "at": spec["at"], "why": _undo_gap(root, after)}}


@action("bookops.undo")
def undo(ctx, book: str) -> dict:
    """Put everything back as it was before the last split or join. Refused once anything else changed."""
    if not _OP.acquire(blocking=False):
        raise ValueError("Another split or join is still being made.")
    try:
        b = _whole(ctx, book)
        root = Path(b.path)
        _quiet(b)
        let_go = _busy()
        try:
            got = _last(root)
            if not got:
                raise ValueError(_lost_undo(root) or "There is no split or join to undo.")
            d, spec, after = got
            why = _undo_gap(root, after)
            if why:
                raise ValueError(why)
            _undo(root, d, spec, after)
        finally:
            let_go()
        return {"ok": True, "op": spec["op"], "n": spec["n"]}
    finally:
        _OP.release()


def _undo(root: Path, d: Path, spec: dict, after: dict) -> None:
    came = {src: Path(path) for path, src, *_ in spec["new"]}      # place in the hold -> where that file is now
    place = store.book_file(root, "reading")
    cur = _app_data(place, "reading") if store.stamp(place) != after.get("place") else None      # None: not read on since
    mine, listing, then = {Path(p) for p, *_ in spec["new"]}, _listing(root), after["listing"]
    packs = {root / k for k in listing if GENERATED.fullmatch(k)}
    gone = {p for p in mine if not p.exists()}
    if any(p.parent != root / "briefs" or not GENERATED.fullmatch(f"briefs/{p.name}") for p in gone):
        raise ValueError(f"Some of the moved files are gone, so it can't be undone any more. {STILL}")
    made_since = {p for p in packs - mine if then.get(f"briefs/{p.name}") != listing[f"briefs/{p.name}"]}
    other = {p for p in packs if then.get(f"briefs/{p.name}") != listing[f"briefs/{p.name}"]}      # keep their own time
    chapters = max((int(m[1]) for k in listing if (m := re.match(r"chapters/(\d+)\.md$", k))), default=0)
    back = Shift("join" if spec["op"] == "split" else "split", spec["n"], spec["off"], spec["size"])
    moved = _brief_names(root / "briefs", back, chapters, made_since, [Path(p) for p, *_ in spec["old"]
                                                                       if Path(p).parent == root / "briefs"])
    here = sorted((mine - gone) | set(moved) | ({place} if isinstance(cur, dict) else set()), key=str)
    old, slot, check = _old_rows(here)
    stage, new = [], [(to, slot[p], None, None) for p, to in moved.items()]

    def copy_in(src: Path, to: Path, mtime, made):
        name = f"new/{len(stage)}"
        stage.append((name, src.read_bytes()))
        new.append((to, name, mtime, made))
    try:
        for path, k, mtime, made in spec["old"]:
            p, src = Path(path), d / k
            if p == place and isinstance(cur, dict):
                continue
            if k in came:
                if came[k] not in gone:
                    new.append((p, slot[came[k]], None if came[k] in other else mtime, made))
            elif src.is_dir():                                     # copies, so the kept files stay whole if this fails
                for f in sorted(x for x in src.rglob("*") if x.is_file()):
                    copy_in(f, p / f.relative_to(src), f.stat().st_mtime_ns, None)
            else:
                copy_in(src, p, mtime, made)
    except OSError:
        raise ValueError(f"The kept files of the last change can't be read, so it can't be undone any more. {STILL}") from None
    if isinstance(cur, dict):                                      # he may have read on: his place moves back with the numbers
        _reading(cur, back, {})
        stage.append(("new/place", _blob(cur)))
        new.append((place, "new/place", None, None))
    index = {str(Path(p).with_name(Path(was).name)): (path, was) for p, (was, path) in spec["index"].items()}
    now = _swap(root, new, old, index, stage, {"op": "undo", "n": spec["n"], "check": check})
    want = _dict(after.get("jobs"))
    _set_jobs(now, {k: ch for k, ch in _job_chapters(root).items() if k in want}, want)
    _away(now)
    _away(d)


@action("bookops.recover")
def recover(ctx) -> dict:
    """At the start of the app: put back a split or join that was cut off (the app was closed or the PC stopped)."""
    root = _hold_root()
    if not root.is_dir() or not any(root.glob("*/now")):
        return {"done": False}
    try:
        let_go = _busy()
    except ValueError:                                             # another window is in the middle of one
        return {"done": False}
    stuck, lost, cut = [], [], False
    try:
        for now in root.glob("*/now"):
            cut = cut or (now / "list.json").exists()
            try:
                stuck += _take_back(now)
            except ListDamaged as exc:
                lost.append(str(exc))
            except Exception:
                _log()
                stuck.append(now.parent.name)
    finally:
        let_go()
    if not cut and not lost:                                       # it had only been writing down what it was going to do
        return {"done": False}
    said = "The app was closed in the middle of splitting or joining chapters. "
    if stuck:
        lost.append(f"{len(stuck)} {'file' if len(stuck) == 1 else 'files'} could not be put back yet ({', '.join(stuck[:3])}). "
                    "Close programs that use them, then start the app again.")
    return {"done": True, "ok": not lost, "message": said + (" ".join(lost) or "Everything was put back as it was before.")}
