"""Plan group of the Overarch app (package C): Board, Tension, Hooks, Promises, Ideas and What-if.

Actions (all read-only unless named apply/set/save/add/delete):
  plan.board, plan.preview, plan.apply, plan.proposal_clear      (24: plan board, reorder unwritten chapters)
  plan.tension, plan.tension_set                                 (25: tension curve, manual values in app/tension.json)
  plan.hooks                                                     (26: hook and payoff strips, lint's thresholds)
  plan.promises                                                  (27: what readers are owed at chapter n)
  ideas.list, ideas.read, ideas.set, ideas.add, ideas.remove     (28: ideas/ files + appdata/ideas.json)
  whatif.list, whatif.save, whatif.delete, whatif.preview, whatif.apply   (29: branches in app/branches.json)

The plan (outline/plan.yaml) changes only through plan.apply / whatif.apply, after a preview, with the preview's
stamp, through store.safe_write. If the book has a plan generator (make_outline.py anywhere under the book), the
generator would overwrite plan.yaml, so the change is saved to app/boards.json as a proposal instead.
"""
from __future__ import annotations

import copy
import difflib
import os
import re
import time
from pathlib import Path

import yaml

from . import ACTIONS, _log, action, bad_note, history, loose_text, store
from ..book import NO_PAYOFF, BookError, as_list, parse_yaml, read_text, split_frontmatter
from ..brief import BINDING_QUOTES

GENERATOR = "make_outline.py"
IDEAS_DIR: Path | None = None          # None = <project>/ideas (tests point it elsewhere)
IDEA_EXTS = {".md", ".txt"}
EDIT_FIELDS = ("title", "goal", "hook_type", "payoff_type", "dread", "clash", "turn", "notes", "beats", "words")
FLAT_RUN = 4                           # chapters in a row ...
FLAT_SPREAD = 1.0                      # ... whose tension stays within this many points count as flat. On the scaled
                                       # 0-10 line one raw point is 0.67, so 1.0 still means "at most one raw point apart"
# The app's estimate adds points for payoff, hook and plot events (raw sums run to 13 or more) and scales them to 0-10:
# score = min(10, raw * 10 / TENSION_SCALE). A rating set by hand always wins.
TENSION_SCALE = 15
NEW_BOOK_ACTION = "extras.new_book"

# ---- tension weights (shown on screen; unknown types count as 2) -------------------------------------------------
PAYOFF_W = {"none": 0, "setup": 1, "comic": 1, "bond": 2, "reward": 3, "breakthrough": 4, "reveal": 4, "victory": 4,
            "reversal": 5}
HOOK_W = {"quiet": 0, "question": 2, "withheld": 2, "decision": 3, "reveal": 3, "victory-cost": 3, "threat": 4,
          "cliffhanger": 5}
EXTRA_W = {"dread": 1, "clash": 1, "turn": 2, "loss": 2, "death": 2, "closed": 1}
UNKNOWN_W = 2


# ---- shared helpers ----------------------------------------------------------------------------------------------
def _book(ctx, path):
    return ctx.book(str(path))


def _plan_path(book) -> Path:
    return Path(book.path) / "outline" / "plan.yaml"


def find_generator(book) -> str | None:
    """Relative path of a plan generator (make_outline.py) anywhere under the book, preferring outline/."""
    root = Path(book.path)
    if (root / "outline" / GENERATOR).is_file():
        return f"outline/{GENERATOR}"
    for d, dirs, files in os.walk(root):
        dirs[:] = [x for x in dirs if x not in (".cache", "app", "chapters", "facts")]
        if GENERATOR in files:
            return Path(d, GENERATOR).relative_to(root).as_posix()
    return None


def _written(book) -> set[int]:
    return set(book.chapter_numbers()) | set(book.facts())


def _last_written(book) -> int:
    return max(_written(book), default=0)


def movable(book) -> list[int]:
    """Planned chapters after the last written one: the only ones the board may move."""
    last = _last_written(book)
    return sorted(n for n in book.plan() if n > last)


def _plan_copy(book) -> dict[int, dict]:
    """A copy of the plan to change. Refuses when plan.yaml exists but does not parse: an unreadable plan reads as empty,
    and writing a change made from "empty" would replace the whole plan."""
    pp = _plan_path(book)
    if pp.is_file():
        try:
            raw = parse_yaml(read_text(pp), "outline/plan.yaml")
        except (BookError, OSError, UnicodeDecodeError) as exc:
            raise ValueError(f"outline/plan.yaml could not be read ({exc}). Nothing was changed: fix the file "
                             "(Problems lists the error), press Refresh, then try again.") from None
        if raw is not None and not isinstance(raw, dict):
            raise ValueError("outline/plan.yaml must map chapter numbers to plans. Nothing was changed: fix the file, "
                             "press Refresh, then try again.")
    return {int(k): copy.deepcopy(v) for k, v in book.plan().items()}


def _norm_plan(raw) -> dict[int, dict]:
    if not isinstance(raw, dict):
        return {}
    out = {}
    for k, v in raw.items():
        try:
            out[int(k)] = v if isinstance(v, dict) else {"notes": v}
        except (TypeError, ValueError):
            continue
    return out


def _now() -> str:
    return time.strftime("%Y-%m-%d %H:%M")


def _int(v, what) -> int:
    if isinstance(v, bool):
        raise ValueError(f"{what} must be a whole number")
    try:
        f = float(v)
    except (TypeError, ValueError):
        raise ValueError(f"{what} must be a whole number") from None
    if f != int(f):
        raise ValueError(f"{what} must be a whole number")
    return int(f)


def _n(n, book=None) -> int:
    if n is None:
        return _last_written(book) if book is not None else 0
    return max(0, _int(n, "chapter"))


# ---- plan.yaml text: renumber and replace blocks, keeping comments where possible --------------------------------
_KEY = re.compile(r"""^(['"]?)(\d+)\1\s*:(?=\s|$)""")
_CHREF = re.compile(r"(\bch:\s*)(\d+)")


def _blocks(text: str) -> tuple[str, dict[int, str]]:
    """plan.yaml split into the header (lines before the first chapter key) and one text block per chapter."""
    header, blocks, cur, buf = [], {}, None, []
    for line in text.splitlines(keepends=True):
        m = _KEY.match(line)
        if m:
            if cur is None:
                header = buf
            else:
                blocks[cur] = "".join(buf)
            cur, buf = int(m.group(2)), [line]
        else:
            buf.append(line)
    if cur is None:
        header = buf
    else:
        blocks[cur] = "".join(buf)
    return "".join(header), blocks


def _dump_one(n: int, entry: dict) -> str:
    return yaml.safe_dump({n: entry}, sort_keys=False, allow_unicode=True, width=118, default_flow_style=False)


def _parse_block(text: str):
    try:
        return _norm_plan(parse_yaml(text, "plan block"))
    except BookError:
        return None


def remap_refs(plan: dict[int, dict], mapping: dict[int, int]) -> dict[int, dict]:
    """Every `rests_on: [{ch: k}]` that points at a moved chapter follows it."""
    out = {}
    for n, p in plan.items():
        p = copy.deepcopy(p)
        if isinstance(p, dict) and isinstance(p.get("rests_on"), list):
            for r in p["rests_on"]:
                if isinstance(r, dict) and isinstance(r.get("ch"), int) and r["ch"] in mapping:
                    r["ch"] = mapping[r["ch"]]
        out[n] = p
    return out


def rebuild(text: str, new_plan: dict[int, dict], mapping: dict[int, int] | None = None) -> tuple[str, bool]:
    """New plan.yaml text for `new_plan`. Unchanged chapter blocks keep their text and comments (renumbered through
    `mapping` old->new); changed ones are written fresh. Returns (text, kept_comments)."""
    mapping = mapping or {}
    inv = {v: k for k, v in mapping.items()}
    header, blocks = _blocks(text)
    out, kept = [header] if header else [], True
    for k in sorted(new_plan):
        src = inv.get(k, k)
        piece = None
        if src in blocks:
            cand = _KEY.sub(lambda m: f"{m.group(1)}{k}{m.group(1)}:", blocks[src], count=1)
            if mapping:
                cand = _CHREF.sub(lambda m: m.group(1) + str(mapping.get(int(m.group(2)), int(m.group(2)))), cand)
            if _parse_block(cand) == {k: new_plan[k]}:
                piece = cand
        if piece is None:
            piece = _dump_one(k, new_plan[k])
        if piece and not piece.endswith("\n"):
            piece += "\n"
        out.append(piece)
    result = "".join(out)
    try:
        ok = _norm_plan(parse_yaml(result, "plan.yaml")) == new_plan
    except BookError:
        ok = False
    if not ok:  # comments could not be kept safely: write the whole plan fresh (header comments stay)
        kept = False
        head = "".join(l for l in header.splitlines(keepends=True) if l.lstrip().startswith("#") or not l.strip())
        result = head + (yaml.safe_dump(new_plan, sort_keys=False, allow_unicode=True, width=118,
                                        default_flow_style=False) if new_plan else "")
    return result, kept


def _diff(old: str, new: str, name="outline/plan.yaml", cap=400) -> dict:
    lines = list(difflib.unified_diff(old.splitlines(), new.splitlines(), name + " (now)", name + " (after)",
                                      lineterm="", n=2))
    added = sum(1 for l in lines if l.startswith("+") and not l.startswith("+++"))
    removed = sum(1 for l in lines if l.startswith("-") and not l.startswith("---"))
    return {"lines": lines[:cap], "cut": len(lines) > cap, "added": added, "removed": removed}


# ---- hooks, payoffs and tension ----------------------------------------------------------------------------------
def shapes(book, n: int | None = None, plan: dict | None = None) -> dict[int, dict]:
    """Hook and payoff type per chapter: the fact file's (what was written) for chapters up to `n`, else the plan's."""
    plan = book.plan() if plan is None else plan
    facts = book.facts()
    n = max(facts, default=0) if n is None else n
    nums = sorted(set(plan) | {k for k in facts if k <= n})
    out = {}
    for c in nums:
        f = facts.get(c) if c <= n else None
        p = plan.get(c) or {}
        f = f or {}
        out[c] = {}
        for k in ("hook_type", "payoff_type"):
            fv, pv = str(f.get(k) or "").strip().lower(), str(p.get(k) or "").strip().lower()
            out[c][k] = fv or pv
            out[c][k.split("_")[0] + "_from"] = "written" if fv else ("plan" if pv else "")
    return out


def craft_marks(book, sh: dict[int, dict]) -> dict:
    """The same checks and thresholds as lint's hook-repeat, hook-overused and payoff-drought."""
    limit = int(book.config.get("max_chapters_without_payoff", 3))
    nums = sorted(sh)
    repeat, overused, droughts = [], [], []
    for n in nums:
        h = sh[n]["hook_type"]
        prev = sh.get(n - 1, {}).get("hook_type", "")
        if h and h == prev:
            repeat.append(n)
        else:
            recent = [sh[k]["hook_type"] for k in range(n - 4, n + 1) if k in sh]
            if h and recent.count(h) >= 3:
                overused.append(n)
    run: list[int] = []
    for n in nums + [None]:
        p = sh[n]["payoff_type"] if n is not None else ""
        if n is not None and p in NO_PAYOFF and (not run or run[-1] == n - 1):
            run.append(n)
            continue
        if len(run) > limit:
            droughts.append([run[0], run[-1]])
        run = [n] if n is not None and p in NO_PAYOFF else []
    return {"repeat": repeat, "overused": overused, "droughts": droughts, "limit": limit}


def tension_score(raw: float) -> float:
    """The app's 0-10 estimate from a raw points sum (scaled, not cut off: see TENSION_SCALE)."""
    return min(10.0, round(max(0.0, raw) * 10 / TENSION_SCALE, 1))


def tension_parts(book, n: int, plan: dict | None = None) -> dict[int, dict]:
    """Estimated score per chapter, 0-10, with the raw parts that made it (see the weights at the top of this file)."""
    plan = book.plan() if plan is None else plan
    facts = book.facts()
    sh = shapes(book, n, plan)
    out = {}
    for c in sorted(set(sh) | {k for k in facts if k <= n}):
        p = plan.get(c) or {}
        f = facts.get(c) if c <= n else None
        parts = []
        s = sh.get(c, {})
        if s.get("payoff_type"):
            parts.append(["payoff " + s["payoff_type"], PAYOFF_W.get(s["payoff_type"], UNKNOWN_W)])
        if s.get("hook_type"):
            parts.append(["hook " + s["hook_type"], HOOK_W.get(s["hook_type"], UNKNOWN_W)])
        for k in ("dread", "clash", "turn", "loss"):
            if p.get(k):
                parts.append([k, EXTRA_W[k]])
        if f:
            deaths = sum(1 for ch in as_list(f.get("changes")) if isinstance(ch, dict)
                         and str(ch.get("field", "")).lower() == "status" and str(ch.get("to", "")).lower() == "dead")
            if deaths:
                parts.append(["death" + ("s" if deaths > 1 else ""), EXTRA_W["death"]])
            th = f.get("threads") if isinstance(f.get("threads"), dict) else {}
            closed = len(as_list(th.get("close")))
            if closed:
                parts.append([f"{closed} thread{'s' if closed > 1 else ''} closed", min(2, closed) * EXTRA_W["closed"]])
        has_data = bool(parts) or bool(p) or bool(f)
        raw = sum(w for _, w in parts)
        score = tension_score(raw) if has_data else None
        out[c] = {"score": score, "raw": raw if has_data else None, "parts": parts,
                  "from": "written" if f else ("plan" if p else "")}
    return out


def flat_runs(values: list[tuple[int, float]], run=FLAT_RUN, spread=FLAT_SPREAD) -> list[list[int]]:
    """Stretches of `run`+ consecutive chapters whose values stay within `spread` points."""
    out, i, vals = [], 0, [(c, v) for c, v in values if v is not None]
    while i < len(vals):
        j, lo, hi = i, vals[i][1], vals[i][1]
        while j + 1 < len(vals) and vals[j + 1][0] == vals[j][0] + 1:
            nlo, nhi = min(lo, vals[j + 1][1]), max(hi, vals[j + 1][1])
            if nhi - nlo > spread:
                break
            lo, hi, j = nlo, nhi, j + 1
        if j - i + 1 >= run:
            out.append([vals[i][0], vals[j][0]])
            i = j + 1
        else:
            i += 1
    return out


# ---- board -------------------------------------------------------------------------------------------------------
def _title(book, c: int, p: dict) -> str:
    if p.get("title"):
        return str(p["title"])
    info = book.chapter_info(c) if c in set(book.chapter_numbers()) else None
    if info and info.get("meta", {}).get("title"):
        return str(info["meta"]["title"])
    return ""


def _proposals(book) -> list[dict]:
    d = store.read(store.book_file(book, "boards"), {})
    return [x for x in (d.get("proposals") if isinstance(d, dict) else []) or [] if isinstance(x, dict)]


@action("plan.board")
def board(ctx, path: str) -> dict:
    book = _book(ctx, path)
    plan, facts, files = book.plan(), book.facts(), set(book.chapter_numbers())
    wpc = int(book.config.get("words_per_chapter") or 0)
    cards = []
    for c in sorted(set(plan) | set(facts) | files):
        p = plan.get(c) or {}
        f = facts.get(c) or {}
        info = book.chapter_info(c) if c in files else None
        state = "ingested" if c in facts else ("written" if c in files else "planned")
        words = (info or {}).get("words") or None
        arc = book.arc_for(c)
        cards.append({"n": c, "title": _title(book, c, p), "goal": str(p.get("goal") or ""),
                      "hook_type": str(f.get("hook_type") or p.get("hook_type") or ""),
                      "payoff_type": str(f.get("payoff_type") or p.get("payoff_type") or ""),
                      "words": words, "target": None if words else (p.get("words") or wpc or None),
                      "state": state, "arc": arc["id"] if arc else None, "planned": bool(p),
                      "turn": bool(p.get("turn")), "loss": bool(p.get("loss")),
                      "seeds": len(as_list(p.get("seeded_details"))), "threads": [str(t) for t in as_list(p.get("threads"))]})
    arcs = [{"id": a["id"], "title": str(a.get("title") or a["id"]), "chapters": a["chapters"]}
            for a in book.outline()["arcs"]]
    pp = _plan_path(book)
    return {"cards": cards, "arcs": arcs, "movable": movable(book), "last_written": _last_written(book),
            "generator": find_generator(book), "has_plan": pp.is_file(), "stamp": store.stamp(pp),
            "proposals": _proposals(book)[-5:]}


def _check_order(book, order) -> tuple[list[int], dict[int, int]]:
    slots = movable(book)
    if not isinstance(order, list):
        raise ValueError("order must be a list of chapter numbers")
    order = [_int(x, "chapter") for x in order]
    if sorted(order) != slots or len(set(order)) != len(order):
        raise ValueError("order must list each unwritten planned chapter once "
                         f"(chapters {slots[0]}-{slots[-1]})" if slots else "there are no unwritten planned chapters")
    mapping = {old: new for old, new in zip(order, slots) if old != new}
    return slots, mapping


def _bond_count(story, who, lost, before) -> int:
    try:
        return len({m["ch"] for m in story.bond_moments(who, lost, before=before)})
    except Exception as exc:
        _log(f"_bond_count: {exc}")
        return 0


def _mentions(text: str) -> set[int]:
    return {int(m.group(1)) for m in re.finditer(r"\b(?:ch|chapter|chapters|chs)\.?\s*(\d{1,5})\b", text, re.I)}


def _strings(v):
    if isinstance(v, str):
        yield v
    elif isinstance(v, dict):
        for k, x in v.items():
            if k != "rests_on":
                yield from _strings(x)
    elif isinstance(v, list):
        for x in v:
            yield from _strings(x)


def change_warnings(book, story, old: dict[int, dict], new: dict[int, dict], mapping: dict[int, int]) -> list[dict]:
    """Everything tied to chapter numbers that a change touches: thread due windows, seeded details, rests_on,
    planned turns and losses, arcs, chapter numbers written in plan text, and new hook/payoff problems."""
    W = []

    def w(level, text, ch=None):
        W.append({"level": level, "text": text, "ch": ch})
    threads = story.threads
    for a, b in sorted(mapping.items()):
        p = new.get(b) or {}
        for tid in as_list(p.get("threads")):
            t = threads.get(str(tid))
            if not t or not t.get("due"):
                continue
            lo, hi = t["due"]
            lo = lo if lo is not None else 0
            if lo <= a <= hi and not lo <= b <= hi:
                w("warn", f"Ch {a} moves to {b}, outside the due window of thread '{t['title']}' (ch {lo}-{hi}).", b)
            elif b > hi:
                w("warn", f"Ch {b} (was {a}) works on thread '{t['title']}', which is due by ch {hi}.", b)
            else:
                w("info", f"Thread '{t['title']}' is due in ch {lo}-{hi}; ch {a} moves to {b}, still inside.", b)
        for s in as_list(p.get("seeded_details")):
            w("info", f"The detail \"{s}\" is now planted in ch {b} instead of ch {a}.", b)
        if p.get("turn"):
            w("warn", f"The planned turn \"{p['turn']}\" moves from ch {a} to ch {b}.", b)
        if isinstance(p.get("loss"), dict):
            loss = p["loss"]
            who, lost = loss.get("who") or p.get("pov"), loss.get("lost")
            need = int(book.config.get("bonds_before_loss", 3))
            if who and lost:
                before, after = _bond_count(story, who, lost, a), _bond_count(story, who, lost, b)
                lvl = "warn" if after < need else "info"
                w(lvl, f"The planned loss of '{lost}' moves from ch {a} to ch {b}: {after} chapters with a shared moment "
                       f"before it (was {before}, lint wants {need}).", b)
            else:
                w("warn", f"The planned loss moves from ch {a} to ch {b}.", b)
        aa, ab = book.arc_for(a), book.arc_for(b)
        if (aa or {}).get("id") != (ab or {}).get("id"):
            w("info", f"Ch {a} moves into {('arc ' + str(ab.get('title') or ab['id'])) if ab else 'no arc'} "
                      f"(from {('arc ' + str(aa.get('title') or aa['id'])) if aa else 'no arc'}).", b)
    moved = set(mapping)
    for k, p in sorted(new.items()):
        if not isinstance(p, dict):
            continue
        for r in as_list(p.get("rests_on")):
            if isinstance(r, dict) and isinstance(r.get("ch"), int) and r["ch"] >= k:
                w("warn", f"Ch {k}'s turn rests on ch {r['ch']}, which now comes at or after it.", k)
        hits = set()
        for s in _strings(p):
            hits |= _mentions(s) & moved
        for h in sorted(hits):
            w("warn", f"The plan text of ch {k} mentions chapter {h}, which moves to {mapping[h]}. The text is not changed.", k)
    for k, p in sorted(old.items()):
        for r in as_list((p or {}).get("rests_on") if isinstance(p, dict) else None):
            if isinstance(r, dict) and r.get("ch") in mapping:
                w("info", f"Ch {mapping.get(k, k)} rests on ch {r['ch']}, which becomes ch {mapping[r['ch']]}; "
                          "the reference follows it.", mapping.get(k, k))
    before = craft_marks(book, shapes(book, None, old))
    after = craft_marks(book, shapes(book, None, new))
    for n in sorted(set(after["repeat"]) - set(before["repeat"])):
        w("warn", f"Ch {n} would end on the same hook type as ch {n - 1}.", n)
    for d in after["droughts"]:
        if d not in before["droughts"]:
            w("warn", f"Ch {d[0]}-{d[1]} would go {d[1] - d[0] + 1} chapters without a payoff (lint allows {after['limit']}).", d[1])
    for n in sorted(set(before["repeat"]) - set(after["repeat"])):
        w("good", f"Fixes the repeated hook at ch {n}.", n)
    return W


def _preview(ctx, path, new_plan: dict[int, dict], mapping: dict[int, int], what: str) -> dict:
    book = _book(ctx, path)
    pp = _plan_path(book)
    old_text = read_text(pp) if pp.is_file() else ""
    old = _plan_copy(book)
    text, kept = rebuild(old_text, new_plan, mapping)
    gen = find_generator(book)
    return {"what": what, "mapping": [{"from": a, "to": b} for a, b in sorted(mapping.items(), key=lambda x: x[1])],
            "warnings": change_warnings(book, ctx.story(str(path)), old, new_plan, mapping),
            "diff": _diff(old_text, text), "kept_comments": kept, "generator": gen,
            "will": "proposal" if gen else "write", "stamp": store.stamp(pp), "_text": text}


def _reorder_plan(book, order) -> tuple[dict[int, dict], dict[int, int]]:
    old = _plan_copy(book)  # first: an unreadable plan is refused with a clear message
    _, mapping = _check_order(book, order)
    new = {mapping.get(k, k): v for k, v in old.items()}
    return remap_refs(new, mapping), mapping


@action("plan.preview")
def preview(ctx, path: str, order: list) -> dict:
    """What moving the unwritten chapters into `order` would change. Writes nothing."""
    book = _book(ctx, path)
    new, mapping = _reorder_plan(book, order)
    out = _preview(ctx, path, new, mapping, "reorder")
    out.pop("_text")
    if not mapping:
        out["warnings"].insert(0, {"level": "info", "text": "Nothing moves: this is the order the plan already has.", "ch": None})
    return out


def _commit(ctx, path, out: dict, stamp: str, record: dict) -> dict:
    """Write the previewed plan (or save it as a proposal when a generator owns plan.yaml)."""
    book = _book(ctx, path)
    pp = _plan_path(book)
    if stamp is None or str(stamp) != out["stamp"]:
        raise ValueError("the plan changed since the preview; look at the preview again before applying")
    if out["generator"]:
        prop = {"at": _now(), "base_stamp": out["stamp"], "generator": out["generator"], **record,
                "mapping": out["mapping"]}

        def add(d):
            d = d if isinstance(d, dict) else {}
            d["proposals"] = ([x for x in d.get("proposals") or [] if isinstance(x, dict)] + [prop])[-20:]
            return d
        f = store.book_file(book, "boards")
        store.update(f, add, {})
        return {"ok": True, "proposal": True, "file": str(f),
                "message": f"Saved as a proposal in app/boards.json. plan.yaml is made by {out['generator']}, "
                           f"so {out.get('advice') or 'change the order there'} and run it again; editing plan.yaml would be overwritten."}
    try:
        r = store.safe_write(pp, out["_text"], expect_mtime=stamp, reason=record.get("reason", "plan board"))
    except store.Stale:
        raise ValueError("the plan changed since the preview; look at the preview again before applying") from None
    return {"ok": True, "proposal": False, "version": r.get("version"), "stamp": r.get("stamp"),
            "message": "Plan updated. The old plan is kept in Settings, Version history."}


@action("plan.apply")
def apply(ctx, path: str, order: list, stamp: str | None = None) -> dict:
    """Apply a previewed reorder. `stamp` must be the preview's stamp (refused if plan.yaml changed since)."""
    book = _book(ctx, path)
    new, mapping = _reorder_plan(book, order)
    if not mapping:
        raise ValueError("nothing moves")
    out = _preview(ctx, path, new, mapping, "reorder")
    return _commit(ctx, path, out, stamp, {"kind": "reorder", "order": [int(x) for x in order],
                                           "reason": "plan board: reorder"})


@action("plan.proposal_clear")
def proposal_clear(ctx, path: str, at: str | None = None) -> dict:
    book = _book(ctx, path)

    def rm(d):
        d = d if isinstance(d, dict) else {}
        d["proposals"] = [x for x in d.get("proposals") or [] if isinstance(x, dict) and at is not None and x.get("at") != at]
        return d
    store.update(store.book_file(book, "boards"), rm, {})
    return {"ok": True, "proposals": _proposals(book)}


# ---- tension ----------------------------------------------------------------------------------------------------
def _manual(book) -> dict[int, float]:
    d = store.read(store.book_file(book, "tension"), {})
    vals = d.get("values") if isinstance(d, dict) else {}
    out = {}
    for k, v in (vals or {}).items():
        try:
            out[int(k)] = float(v)
        except (TypeError, ValueError):
            continue
    return out


@action("plan.tension")
def tension(ctx, path: str, n: int | None = None) -> dict:
    book = _book(ctx, path)
    n = _n(n, book)
    parts = tension_parts(book, n)
    man = _manual(book)
    rows = []
    for c in sorted(set(parts) | set(man)):
        p = parts.get(c, {"score": None, "parts": [], "from": ""})
        v = man.get(c, p["score"])
        kind = "rated" if c in man else ("estimate" if p["from"] == "written" else "plan estimate" if p["score"] is not None else "")
        rows.append({"ch": c, "value": v, "auto": p["score"], "raw": p.get("raw"), "manual": man.get(c),
                     "parts": p["parts"], "from": p["from"], "kind": kind})
    flats = flat_runs([(r["ch"], r["value"]) for r in rows])
    return {"n": n, "rows": rows, "flat": flats, "flat_run": FLAT_RUN, "flat_spread": FLAT_SPREAD, "scale": TENSION_SCALE,
            "estimate_note": ("The line is the app's estimate from hook, payoff and plot events, not a reader's rating. "
                              f"Points are added up and scaled to 0-10 (raw x 10 / {TENSION_SCALE}); the scale was "
                              "matched to one of your ratings, so treat it as a rough guess. Your own ratings always win."),
            "weights": {"payoff": PAYOFF_W, "hook": HOOK_W, "extra": EXTRA_W, "unknown": UNKNOWN_W}}


@action("plan.tension_set")
def tension_set(ctx, path: str, ch: int, value=None) -> dict:
    """Set chapter `ch`'s tension by hand (0-10), or clear it with value None. The old values go into version history;
    the answer names the file, its version and stamp (for the undo strip)."""
    book = _book(ctx, path)
    ch = _int(ch, "chapter")
    if ch < 1 or ch > 100000:
        raise ValueError("chapter must be 1 or more")
    if value is not None and value != "":
        try:
            value = float(value)
        except (TypeError, ValueError):
            raise ValueError("tension is a number from 0 to 10") from None
        if not 0 <= value <= 10 or value != value:
            raise ValueError("tension is a number from 0 to 10")
        value = round(value, 1)
    f, old = store.book_file(book, "tension"), {}

    def upd(d):
        old["created"] = not f.is_file()
        old["version"] = history.save(f, None, f"tension of chapter {ch}")  # None when there is no file yet
        d = d if isinstance(d, dict) else {}
        vals = d.get("values") if isinstance(d.get("values"), dict) else {}
        if value is None or value == "":
            vals.pop(str(ch), None)
        else:
            vals[str(ch)] = value
        d["values"] = vals
        return d
    store.update(f, upd, {})
    return {"ok": True, "file": "app/tension.json", "stamp": store.stamp(f), **old}


# ---- hooks and payoffs ------------------------------------------------------------------------------------------
@action("plan.hooks")
def hooks(ctx, path: str, n: int | None = None) -> dict:
    book = _book(ctx, path)
    n = _n(n, book)
    sh = shapes(book, n)
    marks = craft_marks(book, sh)
    in_drought = {c for a, b in marks["droughts"] for c in range(a, b + 1)}
    rows = [{"ch": c, **s, "repeat": c in marks["repeat"], "overused": c in marks["overused"],
             "drought": c in in_drought} for c, s in sh.items()]
    cfg = book.config
    return {"n": n, "rows": rows, "marks": marks,
            "hook_types": [str(x) for x in as_list(cfg.get("hook_types"))],
            "payoff_types": [str(x) for x in as_list(cfg.get("payoff_types"))]}


# ---- promises ---------------------------------------------------------------------------------------------------
def thread_at(t: dict, n: int) -> dict | None:
    """A thread as it stood after chapter n (None if not opened yet)."""
    if t["planted"] > n:
        return None
    closed = None
    for c in t.get("closures") or []:
        if c["ch"] <= n and (c.get("reopened") is None or c["reopened"] > n):
            closed = c
    touches = [x["ch"] for x in t.get("touches") or [] if x["ch"] <= n]
    return {"closed": closed, "last": max([t["planted"], *touches])}


def promises_at(book, story, n: int) -> list[dict]:
    cfg = book.config
    stale_after, soon = int(cfg["stale_thread_after"]), int(cfg["due_soon_window"])
    plan = book.plan()
    planned = {}
    for c, p in sorted(plan.items()):
        if c > n:
            for tid in as_list(p.get("threads")):
                planned.setdefault(str(tid), []).append(c)
    out = []
    for t in story.threads.values():
        at = thread_at(t, n)
        if at is None or at["closed"]:
            continue
        due, last = t.get("due"), at["last"]
        if due and n > due[1]:
            state, rank, key = "overdue", 0, -(n - due[1])
        elif due and ((due[0] is not None and n >= due[0]) or due[1] - n <= soon):
            state, rank, key = ("due now" if due[0] is not None and n >= due[0] else "due soon"), 1, due[1] - n
        elif n - last > stale_after:
            state, rank, key = "gone quiet", 2, -(n - last)
        else:
            state, rank, key = "open", 3 if due else 4, (due[1] - n) if due else -(n - t["planted"])
        out.append({"kind": "thread", "id": t["id"], "title": t["title"], "what": t.get("kind") or "thread",
                    "since": t["planted"], "age": n - t["planted"], "last": last, "quiet": n - last,
                    "due": due, "state": state, "rank": rank, "key": key, "about": t.get("about") or [],
                    "planned_in": planned.get(t["id"], [])[:6]})
    for q in story.quotes:
        if q["ch"] <= n and str(q.get("why") or "").lower() in BINDING_QUOTES:
            out.append({"kind": "oath", "id": f"q{q['ch']}-{len(out)}", "title": q["text"], "what": str(q["why"]),
                        "who": q.get("who"), "to": q.get("to"), "since": q["ch"], "age": n - q["ch"], "due": None,
                        "state": "binding", "rank": 5, "key": -(n - q["ch"])})
    arc = book.arc_for(n) if n else None
    if arc and arc.get("promise"):
        out.append({"kind": "arc", "id": "arc-" + arc["id"], "title": str(arc["promise"]), "what": "arc promise",
                    "since": arc["chapters"][0], "age": max(0, n - arc["chapters"][0]), "due": [None, arc["chapters"][1]],
                    "state": "arc", "rank": 6, "key": 0, "arc": str(arc.get("title") or arc["id"])})
    out.sort(key=lambda x: (x["rank"], x["key"], x["since"]))
    return out


@action("plan.promises")
def promises(ctx, path: str, n: int | None = None) -> dict:
    book = _book(ctx, path)
    n = _n(n, book)
    items = promises_at(book, ctx.story(str(path)), n)
    names = {e["id"]: e["name"] for e in ctx.story(str(path)).entities.values()}
    for x in items:
        for k in ("who", "to"):
            if x.get(k):
                x[k + "_name"] = names.get(x[k], x[k])
        if x.get("about"):
            x["about_names"] = [names.get(a, a) for a in x["about"]]
    counts = {}
    for x in items:
        counts[x["state"]] = counts.get(x["state"], 0) + 1
    return {"n": n, "items": items, "counts": counts,
            "stale_after": int(book.config["stale_thread_after"]), "due_soon": int(book.config["due_soon_window"])}


# ---- ideas ------------------------------------------------------------------------------------------------------
def _ideas_dir(ctx) -> Path:
    return IDEAS_DIR if IDEAS_DIR is not None else Path(ctx.root) / "ideas"


def _idea_file(ctx, name) -> Path:
    name = str(name or "")
    d = _ideas_dir(ctx).resolve()
    if not name or "/" in name or "\\" in name or name.startswith(".") or Path(name).suffix.lower() not in IDEA_EXTS:
        raise ValueError("not an idea file")
    p = (d / name).resolve()
    if p.parent != d or not p.is_file():
        raise ValueError("no such idea file")
    return p


def _slug(title: str) -> str:
    s = re.sub(r"[^a-z0-9]+", "-", title.lower()).strip("-")
    return (s[:40].rstrip("-") or "new-book")


def _cmd(title: str) -> str:
    t = re.sub(r'["\r\n]', "", title)[:120] or "New book"
    return f'python novel.py new-book {_slug(t)} --title "{t}"'


def _meta() -> dict:
    d = store.read(store.global_file("ideas"), {})
    d = d if isinstance(d, dict) else {}
    files = d.get("files") if isinstance(d.get("files"), dict) else {}
    quick = [x for x in d.get("quick") or [] if isinstance(x, dict) and x.get("id")]
    return {"files": files, "quick": quick}


def _clean_meta(m: dict) -> dict:
    out = {}
    if "rating" in m:
        r = _int(m["rating"], "rating") if m["rating"] not in (None, "") else 0
        if not 0 <= r <= 5:
            raise ValueError("rating is 0 to 5")
        out["rating"] = r
    if "tags" in m:
        tags = m["tags"]
        if isinstance(tags, str):
            tags = tags.split(",")
        if not isinstance(tags, list):
            raise ValueError("tags are a list")
        clean = []
        for t in tags:
            t = re.sub(r"\s+", " ", str(t)).strip()[:30]
            if t and t.lower() not in [c.lower() for c in clean]:
                clean.append(t)
        out["tags"] = clean[:12]
    if "notes" in m:
        out["notes"] = str(m["notes"] or "")[:4000]
    if "text" in m:
        t = str(m["text"] or "").strip()
        if not t:
            raise ValueError("an idea needs some text")
        out["text"] = t[:4000]
    return out


def _idea_title(text: str, fallback: str) -> str:
    for line in text.splitlines():
        s = line.strip()
        if s:
            return re.sub(r"^#+\s*", "", s)[:120]
    return fallback


@action("ideas.list")
def ideas_list(ctx) -> dict:
    d = _ideas_dir(ctx)
    meta = _meta()
    cards, bad = [], {}
    if d.is_dir():
        for p in sorted(d.iterdir(), key=lambda x: x.name.lower()):
            if not p.is_file() or p.suffix.lower() not in IDEA_EXTS or p.name.startswith("."):
                continue
            text, why = loose_text(p)
            if why:
                bad[p.name] = why
            if text is None:
                continue
            try:
                fm, rest = split_frontmatter(text, p.name)
            except BookError:
                fm, rest = {}, text
            body = re.sub(r"\s+", " ", re.sub(r"(?m)^#+\s*", "", rest)).strip()
            m = meta["files"].get(p.name) if isinstance(meta["files"].get(p.name), dict) else {}
            title = str(fm.get("title") or "").strip()[:120] or _idea_title(rest, p.stem)
            heads = [re.sub(r"^#+\s*", "", l).strip() for l in text.splitlines() if re.match(r"^#{2,3}\s+\S", l)][:12]
            cards.append({"kind": "file", "id": p.name, "name": p.name, "title": title, "excerpt": body[:320],
                          "words": len(re.findall(r"[\w'-]+", text)), "sections": heads,
                          "modified": time.strftime("%Y-%m-%d", time.localtime(p.stat().st_mtime)),
                          "rating": int(m.get("rating") or 0), "tags": list(m.get("tags") or []),
                          "notes": str(m.get("notes") or ""), "command": _cmd(title)})
    for q in meta["quick"]:
        title = _idea_title(str(q.get("text") or ""), "Idea")
        cards.append({"kind": "quick", "id": str(q["id"]), "name": None, "title": title, "excerpt": str(q.get("text") or "")[:320],
                      "text": str(q.get("text") or ""), "words": len(str(q.get("text") or "").split()), "sections": [],
                      "modified": str(q.get("created") or ""), "rating": int(q.get("rating") or 0),
                      "tags": list(q.get("tags") or []), "notes": str(q.get("notes") or ""), "command": _cmd(title)})
    tags = sorted({t for c in cards for t in c["tags"]}, key=str.lower)
    return {"cards": cards, "tags": tags, "folder": str(d), "folder_exists": d.is_dir(), "note": bad_note(bad, "Idea file"),
            "new_book": NEW_BOOK_ACTION in ACTIONS, "new_book_action": NEW_BOOK_ACTION}


@action("ideas.read")
def ideas_read(ctx, name: str) -> dict:
    p = _idea_file(ctx, name)
    text, why = loose_text(p)
    if text is None:
        raise ValueError(f"{p.name} could not be opened. Close other programs that use it, then try again.")
    return {"name": p.name, "text": text, "note": bad_note({p.name: why}, "Idea file") if why else None}


@action("ideas.set")
def ideas_set(ctx, id: str, kind: str = "file", values: dict | None = None) -> dict:
    """Rating (0-5), tags and notes for an idea file (the file itself is never changed), or a quick idea's text."""
    if not isinstance(values, dict):
        raise ValueError("values must be an object")
    clean = _clean_meta(values)
    if kind == "file":
        clean.pop("text", None)
        name = _idea_file(ctx, id).name

        def upd(d):
            d = d if isinstance(d, dict) else {}
            files = d.get("files") if isinstance(d.get("files"), dict) else {}
            cur = files.get(name) if isinstance(files.get(name), dict) else {}
            cur.update(clean)
            files[name] = cur
            d["files"] = files
            return d
    elif kind == "quick":
        found = []

        def upd(d):
            d = d if isinstance(d, dict) else {}
            for q in d.get("quick") or []:
                if isinstance(q, dict) and str(q.get("id")) == str(id):
                    q.update(clean)
                    found.append(1)
            return d
    else:
        raise ValueError("kind is file or quick")
    store.update(store.global_file("ideas"), upd, {})
    if kind == "quick" and not found:
        raise ValueError("no such idea")
    return {"ok": True}


@action("ideas.add")
def ideas_add(ctx, text: str, tags=None) -> dict:
    clean = _clean_meta({"text": text, "tags": tags or []})
    item = {"id": f"i{time.time_ns():x}", "text": clean["text"], "tags": clean["tags"], "rating": 0, "notes": "",
            "created": _now()}

    def upd(d):
        d = d if isinstance(d, dict) else {}
        d["quick"] = [x for x in d.get("quick") or [] if isinstance(x, dict)] + [item]
        return d
    store.update(store.global_file("ideas"), upd, {})
    return {"ok": True, "id": item["id"]}


@action("ideas.remove")
def ideas_remove(ctx, id: str) -> dict:
    """Remove a quick idea (idea files in ideas/ are never deleted by the app)."""
    gone = []

    def upd(d):
        d = d if isinstance(d, dict) else {}
        keep = [x for x in d.get("quick") or [] if isinstance(x, dict)]
        d["quick"] = [x for x in keep if str(x.get("id")) != str(id)]
        gone.append(len(keep) - len(d["quick"]))
        return d
    store.update(store.global_file("ideas"), upd, {})
    if not gone or not gone[0]:
        raise ValueError("no such quick idea")
    return {"ok": True}


# ---- what-if branches --------------------------------------------------------------------------------------------
def _branches(book) -> list[dict]:
    d = store.read(store.book_file(book, "branches"), {})
    return [b for b in (d.get("branches") if isinstance(d, dict) else []) or [] if isinstance(b, dict) and b.get("id")]


def _clean_entry(e) -> dict:
    if not isinstance(e, dict):
        raise ValueError("a branch chapter is an object of plan fields")
    out = {}
    for k, v in e.items():
        k = str(k)
        if not re.match(r"^[a-z][a-z0-9_]{0,40}$", k):
            raise ValueError(f"bad plan field: {k}")
        if k in ("title", "goal", "hook_type", "payoff_type", "dread", "clash", "turn", "notes"):
            v = str(v or "").strip()[:4000]
            if k in ("hook_type", "payoff_type"):
                v = v.lower()
            if not v:
                continue
        elif k == "beats":
            v = [str(x).strip()[:2000] for x in (v.splitlines() if isinstance(v, str) else as_list(v)) if str(x).strip()][:20]
            if not v:
                continue
        elif k == "words":
            if v in (None, ""):
                continue
            v = _int(v, "words")
            if not 100 <= v <= 20000:
                raise ValueError("words is 100 to 20000")
        out[k] = copy.deepcopy(v)
    return out


def _branch_plan(book, b: dict) -> tuple[dict[int, dict], list[int]]:
    """The whole plan as the branch would make it, and the chapters it changes."""
    new = _plan_copy(book)
    changed = []
    for k, e in (b.get("chapters") or {}).items():
        c = int(k)
        if new.get(c) != e:
            changed.append(c)
        new[c] = copy.deepcopy(e)
    return new, sorted(changed)


@action("whatif.list")
def whatif_list(ctx, path: str) -> dict:
    book = _book(ctx, path)
    plan, last = book.plan(), _last_written(book)
    real = {str(c): plan[c] for c in movable(book)}
    out = []
    for b in _branches(book):
        new, changed = _branch_plan(book, b)
        rows = []
        for c in sorted(set(int(k) for k in b.get("chapters") or {}) | {int(k) for k in real}):
            r, x = plan.get(c), (b.get("chapters") or {}).get(str(c))
            keys = sorted(set((r or {}).keys()) | set((x or {}).keys()))
            diff = [k for k in keys if x is not None and (r or {}).get(k) != x.get(k)]
            rows.append({"ch": c, "real": r, "branch": x, "diff": diff, "new": r is None and x is not None})
        out.append({**b, "rows": rows, "changed": changed})
    return {"branches": out, "real": real, "last_written": last, "movable": movable(book), "fields": list(EDIT_FIELDS),
            "hook_types": [str(x) for x in as_list(book.config.get("hook_types"))],
            "payoff_types": [str(x) for x in as_list(book.config.get("payoff_types"))],
            "generator": find_generator(book)}


@action("whatif.save")
def whatif_save(ctx, path: str, branch: dict) -> dict:
    """Create (no id) or update a branch: {id?, name, note, chapters: {"12": {plan fields}}}. A new branch with no
    chapters starts as a copy of every unwritten planned chapter."""
    book = _book(ctx, path)
    if not isinstance(branch, dict):
        raise ValueError("branch must be an object")
    name = re.sub(r"\s+", " ", str(branch.get("name") or "")).strip()[:80]
    if not name:
        raise ValueError("a branch needs a name")
    last = _last_written(book)
    chapters = branch.get("chapters")
    if chapters is None and not branch.get("id"):
        plan = book.plan()
        chapters = {str(c): copy.deepcopy(plan[c]) for c in movable(book)}
    if not isinstance(chapters, dict):
        raise ValueError("chapters must map chapter numbers to plan fields")
    clean = {}
    for k, e in chapters.items():
        c = _int(k, "chapter")
        if c <= last:
            raise ValueError(f"ch {c} is already written; a branch only plans chapters after ch {last}")
        if c > 100000:
            raise ValueError("chapter number too big")
        clean[str(c)] = _clean_entry(e)
    if len(clean) > 2000:
        raise ValueError("too many chapters in one branch")
    bid = str(branch.get("id") or "")
    if bid and not re.match(r"^b[0-9a-f]+$", bid):
        raise ValueError("bad branch id")
    out = {}

    def upd(d):
        d = d if isinstance(d, dict) else {}
        bs = [b for b in d.get("branches") or [] if isinstance(b, dict)]
        if bid:
            for b in bs:
                if b.get("id") == bid:
                    b.update({"name": name, "note": str(branch.get("note") or "")[:2000], "chapters": clean,
                              "updated": _now()})
                    out["b"] = b
            if "b" not in out:
                raise ValueError("no such branch")
        else:
            b = {"id": f"b{time.time_ns():x}", "name": name, "note": str(branch.get("note") or "")[:2000],
                 "chapters": clean, "created": _now(), "updated": _now()}
            bs.append(b)
            out["b"] = b
        d["branches"] = bs
        return d
    store.update(store.book_file(book, "branches"), upd, {})
    return {"ok": True, "branch": out["b"]}


@action("whatif.delete")
def whatif_delete(ctx, path: str, id: str) -> dict:
    book = _book(ctx, path)
    gone = []

    def upd(d):
        d = d if isinstance(d, dict) else {}
        bs = [b for b in d.get("branches") or [] if isinstance(b, dict)]
        d["branches"] = [b for b in bs if b.get("id") != id]
        gone.append(len(bs) - len(d["branches"]))
        return d
    store.update(store.book_file(book, "branches"), upd, {})
    if not gone[0]:
        raise ValueError("no such branch")
    return {"ok": True}


def _branch(book, id) -> dict:
    for b in _branches(book):
        if b.get("id") == id:
            return b
    raise ValueError("no such branch")


def _branch_preview(ctx, path, id) -> dict:
    book = _book(ctx, path)
    b = _branch(book, id)
    last = _last_written(book)
    bad = [int(k) for k in b.get("chapters") or {} if int(k) <= last]
    if bad:
        raise ValueError(f"ch {', '.join(map(str, bad))} is written now; remove it from the branch first")
    new, changed = _branch_plan(book, b)
    out = _preview(ctx, path, new, {}, "branch")
    out["branch"] = {"id": b["id"], "name": b.get("name")}
    out["changed"] = changed
    return out


@action("whatif.preview")
def whatif_preview(ctx, path: str, id: str) -> dict:
    out = _branch_preview(ctx, path, id)
    out.pop("_text")
    if not out["changed"]:
        out["warnings"].insert(0, {"level": "info", "text": "This branch matches the plan: nothing would change.", "ch": None})
    return out


@action("whatif.apply")
def whatif_apply(ctx, path: str, id: str, stamp: str | None = None) -> dict:
    out = _branch_preview(ctx, path, id)
    if not out["changed"]:
        raise ValueError("this branch matches the plan: nothing to apply")
    return _commit(ctx, path, out, stamp, {"kind": "branch", "branch": out["branch"], "chapters": out["changed"],
                                           "reason": f"what-if: {out['branch']['name']}"})
