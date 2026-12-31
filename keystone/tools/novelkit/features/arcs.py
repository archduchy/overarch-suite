"""Arcs and volumes (group H4): the arc planner, the volume view and the switch of the story checks.

Actions (read-only unless the name says save, set or clear):
  arcs.load, arcs.check, arcs.preview, arcs.save, arcs.proposal_clear
  arcs.volumes, arcs.cover_set
  arcs.story_checks, arcs.story_checks_set

outline/arcs.yaml changes only through arcs.save, with the stamp of the file the page read, through store.safe_write.
The page sends the whole list as it should be; only the changed fields of the changed arcs and volumes are rewritten.
Every other byte (comments, order, line endings, other arcs) stays, and the text is refused when it would not read back
as exactly the asked-for outline. A book whose outline is made by a script is never written to: the change is kept as a
proposal in app/arcs.json, which also holds the cover picked for each volume.
"""
from __future__ import annotations

import copy
import re
import threading
from collections import Counter
from datetime import datetime

import yaml

from . import _log, action, loose_chapter, planning, planplus, store
from ..book import BookError, as_list, parse_yaml

_LOCK = threading.Lock()
CH_MAX = 100000
ITEMS_CAP = 2000           # arcs or volumes in one outline
WARN_CAP = 40
TITLE_MAX = 200
TEXTS = ("goal", "promise", "power_change")
LISTS = ("beats", "cast")
KNOWN = {"id", "title", "volume", "chapters", *TEXTS, *LISTS}
LABEL = {"title": "name", "chapters": "chapters", "volume": "volume", "goal": "goal", "promise": "promise",
         "power_change": "power change", "beats": "beats", "cast": "cast"}
NEW_ORDER = ("id", "title", "volume", "chapters", "goal", "promise", "power_change", "beats", "cast")
HAND_EDIT = ("This book's outline is written in a way the app cannot change without losing something, so nothing was "
             "changed. Edit the arcs in the outline file by hand.")
BROKEN = "The outline could not be read, so nothing here can be changed. Story, Problems says what is wrong with it."
STALE = "The outline changed since you opened it. Load it again before saving; your changes were not saved."


# ---- reading -----------------------------------------------------------------------------------------------------
def _path(book):
    return book.outline_dir / "arcs.yaml"


def _text(book) -> str:
    p = _path(book)
    if not p.is_file():
        return ""
    try:
        return p.read_bytes().decode("utf-8")
    except (UnicodeDecodeError, OSError):
        raise ValueError(BROKEN) from None


def _parse(text: str) -> dict:
    """The outline as a dict (empty file = {}). Raises ValueError when it is not one."""
    try:
        raw = parse_yaml(text.lstrip("\ufeff"), "outline")
    except BookError:
        raise ValueError(BROKEN) from None
    raw = {} if raw is None else raw
    if not isinstance(raw, dict) or any(raw.get(k) is not None and not isinstance(raw[k], list)
                                        for k in ("arcs", "volumes")):
        raise ValueError(BROKEN)
    return raw


def _whole(v) -> bool:
    return isinstance(v, int) and not isinstance(v, bool)


def _range(v) -> list[int] | None:
    return [v[0], v[1]] if isinstance(v, list) and len(v) == 2 and all(map(_whole, v)) else None


def _arc_ok(a) -> bool:
    return isinstance(a, dict) and bool(a.get("id")) and _range(a.get("chapters")) is not None


def _vol_ok(v) -> bool:
    return isinstance(v, dict) and v.get("n") is not None


def _held(key: str, v) -> bool:
    """The form could not hold all of this stored value, so it stays as it is."""
    return bool(planplus._locked(key, v))


def _shown(key: str, v):
    if _held(key, v):
        return [str(x) for x in as_list(v)] if key in LISTS else str(v)
    out = planplus._norm(key, v)
    return out if out is not None else ([] if key in LISTS else "")


def _title(a: dict) -> str:
    return " ".join(str(a.get("title") or a.get("id") or "").split())


def _view_arc(key: int, a: dict) -> dict:
    s, e = _range(a["chapters"])
    out = {"key": key, "title": _title(a), "start": s, "end": e,
           "volume": "" if a.get("volume") is None else str(a["volume"])}
    for k in (*TEXTS, *LISTS):
        out[k] = _shown(k, a.get(k))
    out["held"] = [k for k in (*TEXTS, *LISTS) if _held(k, a.get(k))]
    return out


def _view_vol(key: int, v: dict) -> dict:
    r = _range(v.get("chapters"))
    return {"key": key, "n": str(v["n"]), "title": " ".join(str(v.get("title") or "").split()), "chapters": r}


def _runs(nums) -> list[list[int]]:
    out: list[list[int]] = []
    for c in sorted(set(nums)):
        if out and out[-1][1] == c - 1:
            out[-1][1] = c
        else:
            out.append([c, c])
    return out


def _span(a: int, b: int) -> str:
    return f"chapter {a}" if a == b else f"chapters {a} to {b}"


def _state(book, raw=None) -> tuple[list[dict], list[dict], dict]:
    raw = _parse(_text(book)) if raw is None else raw
    return ([_view_arc(i, a) for i, a in enumerate(raw.get("arcs") or []) if _arc_ok(a)],
            [_view_vol(i, v) for i, v in enumerate(raw.get("volumes") or []) if _vol_ok(v)], raw)


# ---- what the page asks for --------------------------------------------------------------------------------------
def _chapter(v, what: str) -> int:
    if isinstance(v, str) and re.fullmatch(r"\s*\d{1,7}\s*", v):
        v = int(v)
    if not _whole(v) or not 1 <= v <= CH_MAX:
        raise ValueError(f"{what} has to be a chapter number from 1 to {CH_MAX:,}")
    return v


def _line(v, what: str) -> str:
    if v is not None and not isinstance(v, (str, int, float)):
        raise ValueError(f"{what} takes text")
    s = " ".join(str("" if v is None else v).split())
    if len(s) > TITLE_MAX:
        raise ValueError(f"{what} is too long: {TITLE_MAX} characters at most")
    return s


def _items(v, what: str) -> list[dict]:
    if not isinstance(v, list) or not all(isinstance(x, dict) for x in v):
        raise ValueError(f"the list of {what} is not readable")
    if len(v) > ITEMS_CAP:
        raise ValueError(f"at most {ITEMS_CAP:,} {what}")
    return v


def _keys(items: list[dict], rows: list[dict], what: str) -> dict[int, dict]:
    """{place in the file: what is asked for it}. An unknown or doubled place is refused."""
    have, out = {r["key"] for r in rows}, {}
    for x in items:
        k = x.get("key")
        if k is None:
            continue
        if not _whole(k) or k not in have or k in out:
            raise ValueError(f"the {what} on screen no longer match the outline. Load it again")
        out[k] = x
    return out


def _new_id(title: str, taken: set[str]) -> str:
    base = re.sub(r"[^a-z0-9]+", "-", title.lower()).strip("-")[:40].strip("-") or "arc"
    # the id names the arc's summary file: a Windows device name, or a volume's or a chapter range's key, cannot be one
    if re.fullmatch(r"con|prn|aux|nul|com\d|lpt\d|(vol|ch)-[\d-]+", base):
        base = "arc-" + base
    out, i = base, 2
    while out in taken:
        out, i = f"{base}-{i}", i + 1
    taken.add(out)
    return out


def _wanted(book, story, raw: dict, rows: list[dict], vrows: list[dict], arcs, volumes, ok_names) -> dict:
    """The asked-for outline, checked: {arcs: [{key, entry, changes}] in chapter order, volumes: [...], gone, vgone}."""
    arcs, volumes = _items(arcs, "arcs"), _items(volumes, "volumes")
    old_a, old_v = raw.get("arcs") or [], raw.get("volumes") or []
    byv, bya = _keys(volumes, vrows, "volumes"), _keys(arcs, rows, "arcs")
    vols, nums = [], {}
    for v in volumes:
        k = v.get("key")
        now = _view_vol(k, old_v[k]) if k is not None else {}
        title, rng = v.get("title"), v.get("chapters")
        if k is None or title != now["title"]:            # what stands in the file already is never refused
            title = _line(title, "A volume's name")
        if rng is not None and rng != now.get("chapters"):
            if not isinstance(rng, list) or len(rng) != 2:
                raise ValueError("a volume's chapters need a first and a last one")
            rng = [_chapter(x, "A volume's chapter") for x in rng]
            if rng[0] > rng[1]:
                raise ValueError("a volume cannot end before it starts")
        if k is None:
            n = _chapter(v.get("n"), "A volume's number")
            entry = {"n": n, **({"title": title} if title else {}), **({"chapters": rng} if rng else {})}
            changes = dict(entry)
        else:
            n, entry, changes = old_v[k]["n"], copy.deepcopy(old_v[k]), {}
            if title != now["title"]:
                changes["title"] = title or None
            if rng != now["chapters"]:
                changes["chapters"] = rng
            _apply(entry, changes)
        if k is None and sum(str(x.get("n")) == str(n) for x in volumes) > 1:
            raise ValueError(f"there is a volume {n} already")
        nums.setdefault(str(n), n)
        vols.append({"key": k, "entry": entry, "changes": changes})

    ents = story.entities
    known = planplus._known((e["id"], [e["name"], *e["aliases"]]) for e in ents.values() if e["type"] != "unknown")
    fine = {str(x) for x in as_list(ok_names)}
    taken = {str(a["id"]) for a in old_a if isinstance(a, dict) and a.get("id")}
    taken |= {p.stem.lower() for p in (book.path / "summaries" / "arcs").glob("*.md")}   # a deleted arc's summary is not a new arc's
    out = []
    for a in arcs:
        k = a.get("key")
        old = old_a[k] if k is not None else {}
        now = _view_arc(k, old) if k is not None else {"title": "", "start": None, "end": None, "volume": "",
                                                       **{f: "" for f in TEXTS}, **{f: [] for f in LISTS}}
        title, s, e = a.get("title"), a.get("start"), a.get("end")
        if k is None or title != now["title"]:
            title = _line(title, "An arc's name")
        what = f"“{title}”" if title else "The arc"
        if not title:
            raise ValueError("every arc needs a name")
        if [s, e] != [now["start"], now["end"]]:
            s, e = _chapter(s, f"The first chapter of {what}"), _chapter(e, f"The last chapter of {what}")
            if s > e:
                raise ValueError(f"{what} cannot end before it starts")
        changes = {}
        if title != now["title"]:
            changes["title"] = title
        vol = a.get("volume") if a.get("volume") == now["volume"] else _line(a.get("volume"), "A volume")
        if vol != now["volume"]:
            if vol and vol not in nums:
                raise ValueError(f"there is no volume {vol}. Add it first")
            changes["volume"] = nums[vol] if vol else None
        if [s, e] != [now["start"], now["end"]]:
            changes["chapters"] = [s, e]
        for f in (*TEXTS, *LISTS):
            v = a.get(f, now[f])
            if f in LISTS and not (isinstance(v, list) and all(isinstance(x, str) for x in v)) or \
                    f in TEXTS and not (v is None or isinstance(v, str)):
                raise ValueError(f"The {LABEL[f]} of {what} takes text")
            if v == now[f]:
                continue
            if k is not None and _held(f, old.get(f)):
                raise ValueError(f"The {LABEL[f]} of {what} cannot be changed here: it is written in a way this form cannot hold")
            if planplus._locked(f, v):
                raise ValueError(f"The {LABEL[f]} of {what} is too long to save")
            v = planplus._norm(f, v)
            if f == "cast" and v:
                v = list(dict.fromkeys(planplus._resolve(x, known) for x in v))
                strange = [x for x in v if x not in known and x not in fine and x not in now["cast"]]
                if strange:
                    raise ValueError(f"nobody called “{strange[0]}” has a card. Pick a name from the list")
            if v != planplus._norm(f, old.get(f)):
                changes[f] = v
        if k is None:
            changes = {f: v for f, v in changes.items() if v is not None}
            changes = {"id": _new_id(title, taken), **changes}
            entry = {f: changes[f] for f in NEW_ORDER if f in changes}
        else:
            entry = copy.deepcopy(old)
            _apply(entry, changes)
        out.append({"key": k, "entry": entry, "changes": changes, "asked": a, "now": now if k is not None else None})
    out.sort(key=lambda x: (x["entry"]["chapters"][0], x["entry"]["chapters"][1]))
    vgone = [r for r in vrows if r["key"] not in byv]
    left = {str(x["entry"].get("volume")) for x in out if x["entry"].get("volume") is not None}
    for r in vgone:
        if r["n"] in left and r["n"] not in nums:
            raise ValueError(f"volume {r['n']} still has arcs. Move them to another volume first")
    return {"arcs": out, "volumes": vols, "gone": [r for r in rows if r["key"] not in bya], "vgone": vgone}


def _apply(entry: dict, changes: dict) -> None:
    for f, v in changes.items():
        if v is None:
            entry.pop(f, None)
        else:
            entry[f] = v


# ---- the outline's text: change the asked-for items, nothing else -----------------------------------------------
def _find_section(lines: list[str], key: str) -> tuple[int, int] | None:
    """(key line, line after the last) of a list at the top level. Its items may start at column 0."""
    head = re.compile(rf"""^(['"]?){key}\1[ \t]*:(?=\s|$)""")
    at = [i for i, l in enumerate(lines) if head.match(l)]
    if not at:
        return None
    if len(at) > 1:
        raise ValueError(HAND_EDIT)
    end = at[0] + 1
    for j in range(at[0] + 1, len(lines)):
        if planplus._TOP.match(lines[j]) and not re.match(r"-\s", lines[j]):
            break
        if lines[j].strip():
            end = j + 1
    return at[0], end


def _item_spans(lines: list[str], a: int, b: int) -> list[tuple[int, int]]:
    """(first line, line after the last) of every item between lines a and b. Comments no deeper than the dash and blank
    lines after an item stay outside it."""
    dash = next((re.match(r"[ ]*-(?=\s)", l) for l in lines[a:b] if l.strip() and not l.lstrip().startswith("#")), None)
    if dash is None:
        return []
    depth = dash.end() - 1
    starts = [i for i in range(a, b) if re.match(rf"[ ]{{{depth}}}-(\s|$)", lines[i])]
    out = []
    for i, s in enumerate(starts):
        end = starts[i + 1] if i + 1 < len(starts) else b
        while end > s + 1:
            t = lines[end - 1]
            if t.strip() and not (t.lstrip().startswith("#") and len(t) - len(t.lstrip(" \t")) <= depth):
                break
            end -= 1
        out.append((s, end))
    return out


def _flow(entry: dict) -> str:
    return yaml.dump(entry, Dumper=planplus._Dumper, sort_keys=False, allow_unicode=True, width=10 ** 9,
                     default_flow_style=True).strip()


def _new_item(entry: dict, depth: int, flow: bool, nl: str) -> list[str]:
    pad = " " * depth
    if flow:
        return [f"{pad}- {_flow(entry)}{nl}"]
    entry = {k: planplus._Flow(v) if k in ("chapters", "cast") else v for k, v in entry.items()}
    body = planplus._dump(entry).splitlines()
    return [(pad + ("- " if i == 0 else "  ") + l if l.strip() else l) + nl for i, l in enumerate(body)]


def _edit_item(block: list[str], entry: dict, changes: dict, nl: str) -> list[str]:
    first = block[0]
    dash = first.index("-")
    tail = first[dash + 1:]
    rest, lead = tail.strip(), tail[:len(tail) - len(tail.lstrip(" \t"))]
    if rest.startswith("{"):                              # a {flow} item: written fresh, its comment kept
        if len(block) > 1:
            raise ValueError(HAND_EDIT)
        notes = planplus._comments([first], "")
        if len(notes) > 1:
            raise ValueError(HAND_EDIT)
        note = (notes[0][2] or "  ") + notes[0][0] if notes else ""
        return [first[:dash + 1] + lead + _flow(entry) + note + nl]
    if not rest or rest.startswith("#"):
        return planplus._edit_block(block, changes, nl)
    if "\t" in lead:
        raise ValueError(HAND_EDIT)
    # the first field stands on the dash's line: take the dash off, edit the fields as one block, put it back
    new = planplus._edit_block(["", first[:dash] + " " + first[dash + 1:], *block[1:]], changes, nl)[1:]
    for i, l in enumerate(new):
        if l.strip() and not l.lstrip().startswith("#"):
            new[i] = l[:dash] + "-" + l[dash + 1:]
            return new
    raise ValueError(HAND_EDIT)


def _edit_section(lines: list[str], key: str, old: list, want: list[dict], nl: str) -> tuple[list[str], list]:
    """(lines, the list as it must read back) with one top-level list changed. `want` items: {key, entry, changes}."""
    keep = {w["key"]: w for w in want if w["key"] is not None}
    valid = _arc_ok if key == "arcs" else _vol_ok
    gone = {i for i, x in enumerate(old) if valid(x) and i not in keep}
    if not gone and not any(w["changes"] for w in want):
        return lines, old
    fresh: dict[int, list[dict]] = {}                     # after which old item (-1 = before all) the new ones go
    after = -1
    for w in want:
        if w["key"] is None:
            fresh.setdefault(after, []).append(w["entry"])
        else:
            after = w["key"]
    result = []
    for i in range(-1, len(old)):
        if i >= 0 and i not in gone:
            result.append(keep[i]["entry"] if i in keep else old[i])
        result += fresh.get(i, [])

    lines = list(lines)
    hit = _find_section(lines, key)
    if hit is None:
        if old:
            raise ValueError(HAND_EDIT)
        if lines and lines[-1].strip():
            lines[-1] = lines[-1].rstrip("\r\n") + nl
        lines.append(f"{key}:{nl}")
        hit = (len(lines) - 1, len(lines))
    a, b = hit
    head = re.match(r"""(['"]?\w+['"]?[ \t]*:)(?:[ \t]+([^\s#][^#\r\n]*?))?([ \t]+#[^\r\n]*)?[ \t]*\r?\n?$""", lines[a])
    if not head or (head.group(2) and (old or head.group(2) not in ("[]", "null", "~", "[ ]"))):
        raise ValueError(HAND_EDIT)
    spans = _item_spans(lines, a + 1, b)
    if len(spans) != len(old):
        raise ValueError(HAND_EDIT)
    lines[a] = head.group(1) + ("" if result else " []") + (head.group(3) or "") + nl
    depth = lines[spans[0][0]].index("-") if spans else 2
    flowing = [lines[s][depth + 1:].lstrip().startswith("{") for s, _ in spans]

    def made(i):
        flow = flowing[max(i, 0)] if spans else key == "volumes"
        return [l for e in fresh.get(i, []) for l in _new_item(e, depth, flow, nl)]
    for i in range(len(spans) - 1, -1, -1):               # from the bottom up, so earlier line numbers stay right
        s, e = spans[i]
        if i in gone:
            new = [" " * depth + c[0] + nl for c in planplus._comments(lines[s:e], "")]
        elif i in keep and keep[i]["changes"]:
            new = _edit_item(lines[s:e], keep[i]["entry"], keep[i]["changes"], nl)
        else:
            new = lines[s:e]
        lines[s:e] = new + made(i)
    if -1 in fresh:
        at = spans[0][0] if spans else a + 1
        while spans and at - 1 > a and lines[at - 1].lstrip().startswith("#"):
            at -= 1
        lines[at:at] = made(-1)
    return lines, result


def change_text(text: str, raw: dict, want: dict) -> str:
    try:
        return _change_text(text, raw, want)
    except ValueError as exc:                             # planplus says the same about a plan
        raise ValueError(HAND_EDIT if str(exc) == planplus.HAND_EDIT else str(exc)) from None


def _change_text(text: str, raw: dict, want: dict) -> str:
    """The outline's text with the asked-for arcs and volumes. Raises ValueError rather than change anything else, lose a
    comment, or write something that reads back differently."""
    bom = "\ufeff" if text.startswith("\ufeff") else ""
    text = text[len(bom):]
    nl = "\r\n" if "\r\n" in text else "\n"
    lines = planplus._lines(text)
    unended = bool(lines) and not lines[-1].endswith("\n")
    if unended:
        lines[-1] += nl
    goal = dict(raw)
    for key in ("volumes", "arcs"):
        lines, items = _edit_section(lines, key, raw.get(key) or [], want[key], nl)
        if items or raw.get(key):
            goal[key] = items
    out = "".join(lines)
    if unended and out.endswith(nl):
        out = out[:-len(nl)]
    try:
        same = {k: v for k, v in _parse(out).items() if v is not None} == {k: v for k, v in goal.items() if v is not None}
        lost = Counter(c[0].strip() for c in planplus._comments(planplus._lines(text), "")) - \
            Counter(c[0].strip() for c in planplus._comments(planplus._lines(out), ""))
    except ValueError:
        same, lost = False, None
    if not same or lost:
        raise ValueError(HAND_EDIT)
    return bom + out


# ---- warnings ------------------------------------------------------------------------------------------------------
def _owner(spans: list[tuple[int, int, object, str]], c: int):
    """The arc a chapter falls in: the first one by start, as everywhere in the app."""
    return next(((k, t) for s, e, k, t in spans if s <= c <= e), (None, ""))


def _owners(spans, nums) -> dict[int, tuple]:
    """_owner for many chapters: spans sorted by start, chapters walked upward."""
    out, live, i = {}, [], 0
    for c in sorted(nums):
        while i < len(spans) and spans[i][0] <= c:
            live.append(spans[i])
            i += 1
        live = [x for x in live if x[1] >= c]
        out[c] = (live[0][2], live[0][3]) if live else (None, "")
    return out


def _summary(book, kind: str, key) -> str | None:
    if re.search(r'[\\/:*?"<>|]', str(key)):
        return None
    try:
        return book.summary(kind, key)
    except (BookError, OSError, ValueError) as exc:
        _log(f"_summary, {kind} {key}: {exc}")
        return ""                                         # there, but unreadable


def _moves(old, new, nums) -> list[tuple[int, int, str, str]]:
    """Runs of chapters that leave one arc for another: (from, to, old arc, new arc)."""
    was, now, out = _owners(old, nums), _owners(new, nums), []
    for c in sorted(nums):
        if was[c][0] == now[c][0]:
            continue
        if out and out[-1][1] == c - 1 and out[-1][2:] == (was[c][1], now[c][1]):
            out[-1] = (out[-1][0], c, *out[-1][2:])
        else:
            out.append((c, c, was[c][1], now[c][1]))
    return out


def _move_words(what: str, m: tuple) -> str:
    a, b, was, now = m
    verb, one = ("moves", "falls") if a == b else ("move", "fall")
    if was and now:
        return f"{what} {_span(a, b)} {verb} from “{was}” to “{now}”."
    return f"{what} {_span(a, b)} {one} into no arc any more (was “{was}”)." if was else \
        f"{what} {_span(a, b)} now {'belongs' if a == b else 'belong'} to “{now}”."


def warnings_for(book, rows: list[dict], want: dict) -> list[dict]:
    """What is odd about the outline as asked for: {level: warn|note, text}. Gaps and overlaps are about the outline as it
    would be; the rest is about what the change does to chapters, plans and summaries that already exist."""
    out: list[tuple[str, str]] = []
    new = [(x["entry"]["chapters"][0], x["entry"]["chapters"][1], x["key"] if x["key"] is not None else ("new", i),
            _title(x["entry"])) for i, x in enumerate(want["arcs"])]
    old = sorted((r["start"], r["end"], r["key"], r["title"]) for r in rows)
    written = planning._written(book)
    last = max(written, default=0)

    end, top = 0, ""
    for s, e, _, t in [x for x in new if x[0] > x[1]]:
        out.append(("warn", f"“{t}” ends before it starts."))
    new = [x for x in new if x[0] <= x[1]]
    for s, e, _, t in new:
        if s > end + 1:
            out.append(("warn", f"No arc covers {_span(end + 1, s - 1)}."))
        elif s <= end:
            out.append(("warn", f"“{top}” and “{t}” both hold {_span(s, min(e, end))}."))
        if e > end:
            end, top = e, t
    if new and last > end:
        out.append(("warn", f"No arc covers {_span(end + 1, last)}, already written."))

    for m in _moves(old, new, written):
        out.append(("warn", _move_words("Written", m)))
    plans = {c for c in book.plan() if c not in written and c > 0}
    for m in _moves(old, new, plans):
        out.append(("warn" if m[2] else "note", _move_words("The plan of" if m[0] == m[1] else "The plans of", m)))

    now = {x["key"]: x for x in want["arcs"] if x["key"] is not None}
    raw_ids = {r["key"]: r.get("id") for r in rows}
    for r in rows:
        x, eid = now.get(r["key"]), raw_ids.get(r["key"])
        rng = x["entry"]["chapters"] if x else None
        if rng == [r["start"], r["end"]] or eid is None or _summary(book, "arc", eid) is None:
            continue
        out.append(("warn", f"The summary of “{r['title']}” was written for {_span(r['start'], r['end'])}"
                    + (f"; the arc would hold {_span(*rng)}." if rng else "; that arc would be gone.")))
    had = {str(v["n"]): v.get("chapters") for v in book.outline()["volumes"]}
    for v in want["volumes"]:
        n = str(v["entry"]["n"])
        mine = [x["entry"]["chapters"] for x in want["arcs"] if str(x["entry"].get("volume")) == n]
        cover = [min(r[0] for r in mine), max(r[1] for r in mine)] if mine else None
        rng = _range(v["entry"].get("chapters"))
        if rng and cover and rng != cover:
            out.append(("note", f"Volume {n} is set to {_span(*rng)}, but its arcs hold {_span(*cover)}."))
        rng, was = rng or cover, had.get(n)
        if was and rng != was and _summary(book, "volume", v["entry"]["n"]) is not None:
            out.append(("warn", f"The summary of volume {n} was written for {_span(*was)}"
                        + (f"; the volume would hold {_span(*rng)}." if rng else "; the volume would be empty.")))
    if any(x["changes"] for x in want["arcs"]) or want["gone"]:
        for s, e in book.chunks():
            a, b = _owner(new, s), _owner(new, e)
            if a[0] != b[0] and _owner(old, s)[0] == _owner(old, e)[0]:
                out.append(("note", f"The summary of {_span(s, e)} would run from “{a[1] or 'no arc'}” into “{b[1] or 'no arc'}”."))
    for r in [*want["gone"], *want["vgone"]]:
        if r.get("extra"):
            name = f"Volume {r['n']}" if "n" in r else f"“{r['title']}”"
            out.append(("warn", f"{name} also holds notes this screen does not show ({', '.join(r['extra'])}). "
                        "They would go with it."))
    out = list(dict.fromkeys(out))
    res = [{"level": a, "text": t} for a, t in out[:WARN_CAP]]
    if len(out) > WARN_CAP:
        res.append({"level": "note", "text": f"And {len(out) - WARN_CAP} more like these."})
    return res


# ---- the planner -------------------------------------------------------------------------------------------------
def _open(ctx, path: str):
    book, story = ctx.book(path), ctx.story(path)
    stamp = store.stamp(_path(book))
    text = _text(book)
    rows, vrows, raw = _state(book, _parse(text))
    for r in rows:
        a = raw["arcs"][r["key"]]
        r["id"] = str(a["id"])
        r["extra"] = [str(k).replace("_", " ") for k in a if k not in KNOWN]
    for v in vrows:
        v["extra"] = [str(k).replace("_", " ") for k in raw["volumes"][v["key"]] if k not in ("n", "title", "chapters")]
    return book, story, stamp, text, rows, vrows, raw


def _app(book) -> dict:
    d = store.read(store.book_file(book, "arcs"), {})
    return d if isinstance(d, dict) else {}


def _proposal(book) -> dict | None:
    p = _app(book).get("proposal")
    return p if isinstance(p, dict) and isinstance(p.get("arcs"), list) and isinstance(p.get("volumes"), list) \
        and isinstance(p.get("changed"), list) else None


def _same(rows: list[dict], vrows: list[dict]) -> dict:
    return {"arcs": [{k: v for k, v in r.items() if k not in ("held", "extra", "id")} for r in rows], "volumes": vrows}


@action("arcs.load")
def load(ctx, path: str, n: int | None = None) -> dict:
    book, story = ctx.book(path), ctx.story(path)
    n = planning._n(n, book)
    try:
        book, story, stamp, _, rows, vrows, raw = _open(ctx, path)
    except ValueError as exc:
        return {"n": n, "broken": str(exc)}
    want = _wanted(book, story, raw, rows, vrows, _same(rows, vrows)["arcs"], vrows, None)
    written = planning._written(book)
    people = [{"id": e["id"], "name": e["name"], "aliases": e["aliases"],
               "who": e["type"] == "character"} for e in story.entities.values()
              if e["type"] != "unknown" and (e["first"] is None or e["first"] <= n)]
    people.sort(key=lambda e: e["name"].lower())
    in_cast = {c for r in rows for c in r["cast"]}
    prop = _proposal(book)
    total = len(raw.get("arcs") or []) + len(raw.get("volumes") or [])
    return {"n": n, "stamp": stamp, "arcs": rows, "volumes": vrows, "skipped": total - len(rows) - len(vrows),
            "written": _runs(written), "last": max(written, default=0),
            "planned": max((c for c in book.plan() if c > 0), default=0),
            "people": people, "names": {c: story.entities[c]["name"] for c in in_cast if c in story.entities
                                        and story.entities[c]["type"] != "unknown"},
            "script": planning.find_generator(book) is not None, "warnings": warnings_for(book, rows, want),
            "proposal": {"at": prop.get("at"), "changed": prop["changed"][:400], "arcs": prop["arcs"],
                         "volumes": prop["volumes"], "fits": prop.get("stamp") == stamp} if prop else None}


@action("arcs.check")
def check(ctx, path: str, arcs: list, volumes: list, ok_names: list | None = None) -> dict:
    book, story, stamp, _, rows, vrows, raw = _open(ctx, path)
    return {"warnings": warnings_for(book, rows, _wanted(book, story, raw, rows, vrows, arcs, volumes, ok_names)),
            "stamp": stamp}


def _words(f: str, v, story) -> str:
    if v is None or v == [] or v == "":
        return "nothing"
    if f == "chapters":
        return _span(*v)
    if f == "volume":
        return f"volume {v}"
    if f == "cast":
        return ", ".join(story.entities[x]["name"] if x in story.entities else str(x) for x in as_list(v))
    return "; ".join(str(x) for x in as_list(v))


def _changed(raw: dict, want: dict, story) -> list[dict]:
    """The change in plain words, one row per field: {name, what, old, new}."""
    out = []
    for kind, gone in (("volumes", want["vgone"]), ("arcs", want["gone"])):
        def label(e):
            return f"Volume {e['n']}" + (f": {e['title']}" if e.get("title") else "") if kind == "volumes" else _title(e)
        for x in want[kind]:
            if x["key"] is None:
                rng = x["entry"].get("chapters")
                out.append({"name": label(x["entry"]), "what": "new", "old": "",
                            "new": _words("chapters", rng, story) if rng else "a new volume"})
                out += [{"name": label(x["entry"]), "what": LABEL[f], "old": "", "new": _words(f, x["entry"][f], story)}
                        for f in ("volume", *TEXTS, *LISTS) if x["entry"].get(f) and kind == "arcs"]
                continue
            old = raw[kind][x["key"]]
            for f, v in x["changes"].items():
                out.append({"name": label(old), "what": LABEL[f], "old": _words(f, old.get(f), story),
                            "new": _words(f, v, story)})
        out += [{"name": label(raw[kind][r["key"]]), "what": "removed", "new": "",
                 "old": _span(r["start"], r["end"]) if kind == "arcs" else ""} for r in gone]
    return out


def _build(ctx, path, arcs, volumes, ok_names) -> dict:
    book, story, stamp, text, rows, vrows, raw = _open(ctx, path)
    want = _wanted(book, story, raw, rows, vrows, arcs, volumes, ok_names)
    changed = _changed(raw, want, story)
    if not changed:
        raise ValueError("nothing was changed")
    script = planning.find_generator(book) is not None
    return {"book": book, "stamp": stamp, "changed": changed, "script": script,
            "text": "" if script else change_text(text, raw, want), "warnings": warnings_for(book, rows, want)}


@action("arcs.preview")
def preview(ctx, path: str, arcs: list, volumes: list, ok_names: list | None = None) -> dict:
    out = _build(ctx, path, arcs, volumes, ok_names)
    return {k: out[k] for k in ("stamp", "changed", "script", "warnings")}


@action("arcs.save")
def save(ctx, path: str, arcs: list, volumes: list, stamp: str, ok_names: list | None = None) -> dict:
    """Write the asked-for outline. `stamp` is the one arcs.load gave with the arcs the page started from."""
    with _LOCK:
        if str(stamp) != store.stamp(_path(ctx.book(path))):
            raise ValueError(STALE)
        out = _build(ctx, path, arcs, volumes, ok_names)
        book = out["book"]
        if out["script"]:
            prop = {"at": datetime.now().strftime("%Y-%m-%d %H:%M"), "stamp": out["stamp"], "arcs": arcs,
                    "volumes": volumes, "changed": out["changed"]}
            _change_app(book, lambda d: {**d, "proposal": prop})
            return {"proposal": True, "message": "Kept as a proposal. A script in this book makes its outline and would "
                                                 "write over the change, so make it in the script too."}
        new = not _path(book).is_file()
        try:
            r = store.safe_write(_path(book), out["text"].encode("utf-8"), expect_mtime=out["stamp"], reason="arcs")
        except store.Stale:
            raise ValueError(STALE) from None
        return {"proposal": False, "stamp": r["stamp"], "message": "Arcs saved",
                "files": [{"file": "outline/arcs.yaml", "version": r.get("version"), "stamp": r["stamp"], "created": new}]}


def _change_app(book, fn) -> None:
    store.update(store.book_file(book, "arcs"), lambda d: fn(d if isinstance(d, dict) else {}), {})


@action("arcs.proposal_clear")
def proposal_clear(ctx, path: str) -> dict:
    _change_app(ctx.book(path), lambda d: {k: v for k, v in d.items() if k != "proposal"})
    return {"ok": True}


# ---- volumes ------------------------------------------------------------------------------------------------------
def _said(text: str, last: bool) -> str:
    """The first or last line of a chapter's prose, without the marks that are not words."""
    lines = [l.strip() for l in text.replace("\r", "").split("\n")]
    lines = [l for l in lines if re.search(r"\w", l) and not l.startswith("#")]
    if not lines:
        return ""
    s = re.sub(r"\*+", "", lines[-1] if last else lines[0])
    return ("…" + s[-279:] if last else s[:279] + "…") if len(s) > 280 else s


def _covers(book) -> tuple[list[dict], str]:
    from . import publishing
    d = publishing._covers_data(book)
    return [{"id": str(c["id"]), "name": str(c.get("name") or "Cover")} for c in d["covers"]
            if isinstance(c, dict) and c.get("id")], str(d["chosen"])


@action("arcs.volumes")
def volumes(ctx, path: str, n: int | None = None) -> dict:
    """Every volume of the saved outline up to the slider's chapter `n`."""
    book, story = ctx.book(path), ctx.story(path)
    n = planning._n(n, book)
    try:
        _state(book)
    except ValueError as exc:
        return {"n": n, "broken": str(exc)}
    files = [c for c in book.chapter_numbers() if c <= n]
    covers, chosen = _covers(book)
    picked = _app(book).get("covers")
    picked = picked if isinstance(picked, dict) else {}
    have = {c["id"] for c in covers}
    threads = [(t["title"], t["planted"], at["closed"]) for t in story.threads.values()
               if (at := planning.thread_at(t, n))]
    out = []
    for v in book.outline()["volumes"]:
        num, rng = str(v["n"]), _range(v.get("chapters"))
        inside = [c for c in files if rng and rng[0] <= c <= rng[1]]
        opened = [t for t, ch, end in threads if rng and rng[0] <= ch <= rng[1] and not end]
        closed = [t for t, _, end in threads if rng and end and rng[0] <= end["ch"] <= rng[1]]
        first = last = ""
        if inside:
            first = _said(loose_chapter(book, inside[0])[0] or "", False)
            last = _said(loose_chapter(book, inside[-1])[0] or "", True)
        done = bool(rng) and rng[1] <= n
        text = _summary(book, "volume", v["n"]) if done else None      # a summary tells how the volume ends
        size = rng[1] - rng[0] + 1 if rng else 0
        pick = str(picked.get(num) or "")
        out.append({"n": num, "title": str(v.get("title") or ""), "chapters": rng, "size": size, "written": len(inside),
                    "words": sum((book.chapter_info(c) or {}).get("words") or 0 for c in inside),
                    "share": round(len(inside) / size * 100) if size else 0,
                    "arcs": [_title(a) for a in book.outline()["arcs"] if str(a.get("volume")) == num],
                    "open": opened[:200], "open_total": len(opened), "closed": closed[:200],
                    "closed_total": len(closed), "first": first, "last": last,
                    "from": inside[0] if inside else None, "to": inside[-1] if inside else None,
                    "summary": "early" if not done else "there" if text else "unreadable" if text == "" else "missing",
                    "summary_text": (text or "")[:6000], "cover": pick if pick in have else ""})
    return {"n": n, "volumes": out, "covers": covers, "chosen": chosen if chosen in have else ""}


@action("arcs.cover_set")
def cover_set(ctx, path: str, volume: str, cover: str = "") -> dict:
    """Which of the pictures in Covers belongs to a volume ("" = the novel's own cover)."""
    book = ctx.book(path)
    volume, cover = str(volume), str(cover or "")
    if volume not in {str(v["n"]) for v in book.outline()["volumes"]}:
        raise ValueError(f"there is no volume {volume[:40]}. Save the arcs first")
    if cover and cover not in {c["id"] for c in _covers(book)[0]}:
        raise ValueError("that cover is not in Covers any more")

    def change(d):
        c = dict(d["covers"]) if isinstance(d.get("covers"), dict) else {}
        c.pop(volume, None)
        if cover:
            c[volume] = cover
        return {**d, "covers": c}
    _change_app(book, change)
    return {"ok": True}


# ---- the switch of the story checks (lint.py: story-cost, story-aftermath) ------------------------------------------
_SWITCH = re.compile(r"""^((['"]?)story_checks\2[ \t]*:)(?=\s|$)([ \t]*)([^#\r\n]*?)([ \t]+#[^\r\n]*)?[ \t]*(\r?\n|$)""")


@action("arcs.story_checks")
def story_checks(ctx, path: str) -> dict:
    book = ctx.book(path)
    return {"on": book.config.get("story_checks") is True}


@action("arcs.story_checks_set")
def story_checks_set(ctx, path: str, on: bool) -> dict:
    """Write `story_checks` in book.yaml: that one line, nothing else."""
    if not isinstance(on, bool):
        raise ValueError("the story checks are either on or off")
    with _LOCK:
        p = ctx.book(path).path / "book.yaml"
        stamp = store.stamp(p)
        refuse = "The book's settings file could not be changed safely, so nothing was written. Add the switch there by hand."
        try:
            text = p.read_bytes().decode("utf-8")
            old = parse_yaml(text.lstrip("\ufeff"), "book")
        except (OSError, UnicodeDecodeError, BookError):
            raise ValueError(refuse) from None
        old = {} if old is None else old
        if not isinstance(old, dict):
            raise ValueError(refuse)
        if old.get("story_checks") is on or (not on and "story_checks" not in old):
            return {"on": on, "files": [], "message": "Nothing to change"}
        nl = "\r\n" if "\r\n" in text else "\n"
        bom = "\ufeff" if text.startswith("\ufeff") else ""
        lines = planplus._lines(text[len(bom):])
        at = [i for i, l in enumerate(lines) if _SWITCH.match(l)]
        word = "true" if on else "false"
        if at:
            m = _SWITCH.match(lines[at[0]])
            lines[at[0]] = m.group(1) + (m.group(3) or " ") + word + (m.group(5) or "") + m.group(6)
        else:
            if lines and not lines[-1].endswith("\n"):
                lines[-1] += nl
            lines.append(f"story_checks: {word}{nl}")
        out = "".join(lines)
        try:
            same = parse_yaml(out, "book") == {**old, "story_checks": on}
        except BookError:
            same = False
        if len(at) > 1 or not same:
            raise ValueError(refuse)
        try:
            r = store.safe_write(p, (bom + out).encode("utf-8"), expect_mtime=stamp, reason="story checks")
        except store.Stale:
            raise ValueError("The book's settings changed just now. Try again") from None
        return {"on": on, "message": "Story checks are " + ("on" if on else "off"),
                "files": [{"file": "book.yaml", "version": r.get("version"), "stamp": r["stamp"]}]}
