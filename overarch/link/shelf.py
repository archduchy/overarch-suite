"""One shelf per project, for every session and app: pictures, sheets, sounds, models, effects and fonts with their source, licence
and versions, and the project's colours and styles by name. Standard library only; drawing and searching run in a child process.

It lies in the project as project-shelf/ (see shelfkit/store.py). Nothing is changed or deleted here, only added."""
from __future__ import annotations

import json
import re
import shutil
import tempfile
from pathlib import Path

from . import folders, pics
from .safe import MEDIA_MEMORY, Refused, choice, flag, line, log, many, number, obj, path, text, when
from .tool import Tool
from . import study
from .shelfkit import forms, hand
from .shelfkit import store as st

WORKER = Path(__file__).resolve().parent / "shelfkit" / "worker.py"
PAGE, TILES = 20, 24
BEFORE = ("source", "licence", "author", "link", "app", "document")
CLOSED = {"dirs": sorted(folders.CLOSED_DIRS), "files": folders.CLOSED_FILES.pattern}


def _child(app, tool: str, args: dict, cancel, seconds: int, place=lambda files: []) -> dict:
    staging = Path(tempfile.mkdtemp(prefix="ovshelf-"))
    try:
        exe, libs = pics._exe(app)
        r = json.loads(pics.run([exe, "-I", "-B", str(WORKER), libs], staging, seconds, json.dumps({"tool": tool, "args": args, "staging": str(staging)}), cancel,
                                {"OPENBLAS_NUM_THREADS": "1", "OMP_NUM_THREADS": "1"}, memory=MEDIA_MEMORY))
        shown = []
        for f, to in zip(r.get("files", []), place(r.get("files", []))):
            pics._move(f["staged"], to, args.get("overwrite", False))
            shown.append(to.as_posix())
        return {**r, "shown": shown}
    finally:
        shutil.rmtree(staging, ignore_errors=True)


# ---- words ---------------------------------------------------------------------------------------------------------------------
def _n(n: int, one: str, more="") -> str:
    return f"{n:,} {one if n == 1 else more or one + 's'}"


def _facts(v: dict, short=False) -> str:
    lic = f"licence {v['licence']}" if forms.known(v.get("licence")) else "LICENCE UNKNOWN"
    src = f"source {v['source']}" if forms.known(v.get("source")) else "SOURCE UNKNOWN"
    rows = [lic, src, *([f"by {v['author']}"] if v.get("author") else []), *([f"made in {v['app']}"] if v.get("app") else [])]
    if not short:
        rows += [f"{k} {v[f]}" for k, f in (("link", "link"), ("document", "document"), ("note:", "note")) if v.get(f)]
        rows += [f"tags {', '.join(v['tags'])}"] if v.get("tags") else []
    return " · ".join(rows + ([f"rbxassetid://{v['roblox_id']}"] if v.get("roblox_id") else []))


def _state(s: st.Shelf, t: dict, v: dict) -> str:
    """What is wrong with a version's file, or ""."""
    p, why = s.look(v)
    if why == "missing":
        return f"its file is no longer at {v['file']}"
    if why == "changed":
        now = next((o for o in t["versions"] if o is not v and o["file"] == v["file"] and s.look(o)[1] == ""), None)
        return f"{v['file']} holds version {now['version']} now" if now else f"{v['file']} was changed since it was registered"
    return f"its file can't be read: {why}" if why else ""


def _row(s: st.Shelf, t: dict, v: dict, n="", short=True) -> str:
    size = f", {v['width']}x{v['height']}" if "width" in v else ""
    bad = _state(s, t, v)
    return f"{n}{t['id']}  “{t['name']}” ({t['kind']}, version {v['version']}{size}) · {_facts(v, short)} · {when(v['at'])}" + (f" · PROBLEM: {bad}" if bad else "")


def _where(s: st.Shelf) -> str:
    return f"The shelf of {s.name}, {s.root.as_posix()}"


def _damage(s: st.Shelf) -> list[str]:
    return [*s.bad[:5], *([f"and {len(s.bad) - 5} more damaged lines"] if len(s.bad) > 5 else [])]


def _done(s: st.Shelf, r: dict, notes=(), problems=(), wrote=False) -> dict:
    """The answer. A problem means the call did not fully work: damage is one for a reading tool, a note for one that wrote its line."""
    notes = [*([s.note] if s.note else []), *notes, *(_damage(s) if wrote else [])]
    return {**r, "text": "\n".join([r["text"], *(f"Note: {line(x, 400)}" for x in notes)]), "problems": [*(line(x, 400) for x in problems), *([] if wrote else _damage(s))]}


def _public(t: dict, v: dict) -> dict:
    return {"thing": t["id"], "kind": t["kind"], "name": t["name"], "versions": len(t["versions"]), **{k: x for k, x in v.items() if k != "mtime"},
            "licence": v.get("licence") or "unknown", "source": v.get("source") or "unknown"}


# ---- putting something on it ------------------------------------------------------------------------------------------------------
def _given(a: dict) -> dict:
    out = {k: s for k, most in st.FACTS.items() if (s := line(a.get(k, ""), most))}
    if id := line(a.get("roblox_id", ""), 80):
        if not (m := re.fullmatch(r"(?:rbxassetid://|https://www\.roblox\.com/asset/\?id=)?(\d{5,20})", id)):
            raise Refused(f"“{line(id, 60)}” is no Roblox id. It looks like 1234567890 or rbxassetid://1234567890.")
        out["roblox_id"] = m[1]
    if tags := list(dict.fromkeys(x for t in a.get("tags", []) if (x := line(t, 40)))):
        out["tags"] = tags
    return out


def _beside(p: Path) -> dict:
    """What Foley wrote about a sound it made, in sound-sources.json beside it."""
    try:
        some = None
        for q in sorted(p.parent.glob("sound-sources*.json"), key=lambda q: (len(q.name), q.name)):  # -2 when another program has the first
            d = json.loads(folders.read_path(str(q)).read_bytes()[:5_000_000].decode("utf-8"))
            if isinstance(d, dict) and isinstance(d.get("files"), dict) and p.name in d["files"]:
                some = d["files"][p.name]["from"]
    except (OSError, ValueError) as e:
        log(f"the sound-sources.json beside {p.name} can't be read: {type(e).__name__}")
        return {}
    except (Refused, KeyError, TypeError):
        return {}
    if not isinstance(some, list) or not some or not all(isinstance(x, dict) for x in some):
        return {}
    out = {}
    for k in ("source", "licence", "author", "link"):
        every = [line(x[k], 200) if isinstance(x.get(k), str) and forms.known(x[k]) else "" for x in some]
        if all(every):
            out[k] = line(" + ".join(dict.fromkeys(every)), st.FACTS[k])
    return out


def _kind(a: dict, p: Path) -> str:
    can = st.kinds_of(p)
    if not can:
        raise Refused(f"{p.name}: the shelf takes no {st.ending(p) or 'files without an ending'}. It takes: " + "; ".join(f"{k} {' '.join(e)}" for k, (_, e) in st.KINDS.items()) + ".")
    if want := a.get("kind"):
        if want not in can:
            raise Refused(f"{p.name} can't be a {want}. It can be: {' or '.join(can)}.")
        return want
    if len(can) > 1 and "picture" not in can:
        raise Refused(f"Say in `kind` what {p.name} is: {' or '.join(can)}.")
    return can[0]


def _note(s: st.Shelf, a: dict, facts: dict) -> dict:
    """Facts for a version that is there already."""
    if not a.get("thing"):
        raise Refused("Give the file as `path`, or the `thing` whose facts you want to add.")
    if not facts:
        raise Refused("Give the `path` of a new version, or facts to add, such as licence, source or roblox_id.")
    with s.locked():
        every = s.things(held=True)
        t = s.find(a["thing"], every)
        v = _version(t, a.get("version"))
        s.add("shelf.jsonl", {"do": "facts", "thing": t["id"], "version": v["version"], "at": st.now(), **facts})
    was = [f"{k} was “{v[k]}”" for k in facts if v.get(k) and v[k] != facts[k]]
    v.update(facts)
    return _done(s, {"text": f"Noted for “{t['name']}”, version {v['version']}" + (f" ({'; '.join(was)}; the earlier line stays in the file)" if was else "") + ".\n" + _row(s, t, v, short=False),
            "data": _public(t, v)}, wrote=True)


def _put_now(app, a, r) -> str:
    s = st.which(a.get("project"))
    t = s.find(r["data"]["thing"], s.things())
    v, last = _version(t, r["data"]["version"]), t["versions"][-1]["version"]
    bad = _state(s, t, v)
    return f"the shelf has {_n(len(t['versions']), 'version', 'versions')} of {t['id']}, the newest is {last}; the file of version {v['version']} " + (f"has a problem: {bad}." if bad else "is there and unchanged.")


def _version(t: dict, n) -> dict:
    if n is None:
        return t["versions"][-1]
    v = next((v for v in t["versions"] if v["version"] == n), None)
    if v is None:
        raise Refused(f"“{t['name']}” has no version {n}. There are: {', '.join(str(v['version']) for v in t['versions'])}.")
    return v


def shelf_put(app, a, cancel):
    s, facts = st.which(a.get("project")), _given(a)
    if not a.get("path"):
        return _note(s, a, facts)
    if not a.get("thing") and not line(a.get("name", ""), 100):
        raise Refused("Give a `name`. The same name again (and the same kind) makes a new version.")
    p = folders.read_path(a["path"])
    kind, own = _kind(a, p), s.top is not None and folders._under(str(p), str(s.top))
    if p.stat().st_size == 0:
        raise Refused(f"{p.name} is empty.")
    from_foley = {k: v for k, v in (_beside(p) if kind == "sound" else {}).items() if k not in facts}
    part, notes = None, []
    if own:
        if p.stat().st_size > st.READ_CAP:
            raise st.too_large(p, st.READ_CAP)
        sha, size = st.checksum(p, st.READ_CAP)
        rel, where = p.relative_to(s.top).as_posix(), "project"
        if len(rel) > 400:
            raise Refused(f"The path of {p.name} below the project is longer than 400 characters.")
    else:
        part, sha, size = s.bring(p)
    try:
        with s.locked():
            every = s.things(held=True)
            if a.get("thing"):
                t = s.find(a["thing"], every)
                if a.get("kind") and a["kind"] != t["kind"] or t["kind"] not in st.kinds_of(p):
                    raise Refused(f"“{t['name']}” is a {t['kind']}, and {p.name} is a {kind}. Put it up under a name of its own.")
            else:
                name = line(a["name"], 100)
                t = next((t for t in every if t["kind"] == kind and st.key(t["name"]) == st.key(name)), None) or {"id": st.slot(every, kind), "kind": kind, "name": name, "versions": []}
            old = t["versions"][-1] if t["versions"] else None
            if same := next((v for v in t["versions"] if v["sha256"] == sha), None):
                return _again(s, t, same, facts, p, own)
            if a.get("as_before"):
                if not old:
                    raise Refused(f"“{t['name']}” has no earlier version to take facts from.")
                facts = {**{k: old[k] for k in (*BEFORE, "tags") if k in old}, **from_foley, **facts}
            facts = {**from_foley, **facts}
            if twin := next((x for x in every if x["id"] != t["id"] and any(v["sha256"] == sha for v in x["versions"])), None):
                notes.append(f"The same file is on the shelf already as {twin['id']} “{twin['name']}”.")
            n = old["version"] + 1 if old else 1
            if part:
                rel, n = s.keep(part, t["id"], t["kind"], t["name"], n, st.ending(p), every)
                where = "shelf"
            at = s.own(rel) if part else p
            v = {"version": n, "at": st.now(), "file": rel, "where": where, "sha256": sha, "bytes": size, "mtime": at.stat().st_mtime_ns, **facts}
            if wh := folders.pixels(at):
                v["width"], v["height"] = wh
            try:
                s.add("shelf.jsonl", {"do": "put", "thing": t["id"], "kind": t["kind"], "name": t["name"], **v})
            except Refused:
                if part:
                    at.unlink(missing_ok=True)   # the copy made a moment ago; no line knows it
                raise
    finally:
        if part:
            part.unlink(missing_ok=True)
    t["versions"].append(v)
    if from_foley:
        notes.append(f"{', '.join(from_foley)}: taken from sound-sources.json beside the sound.")
    if miss := [k for k in ("source", "licence") if not forms.known(v.get(k))]:
        had = [f"{k} “{old[k]}”" for k in miss if old and forms.known(old.get(k))]
        notes.append(f"Its {' and '.join(miss)} {'is' if len(miss) == 1 else 'are'} unknown." + (f" Version {old['version']} had {', '.join(had)}; if that still holds, note it with shelf_put." if had else ""))
    head = f"Version {n} of “{t['name']}”; version {old['version']} stays." if old else f"“{t['name']}” is on the shelf."
    how = "Copied to" if part else "It lies in the project and was not copied:"
    return _done(s, {"text": f"{head} {how} {at.as_posix()}\n{_row(s, t, v, short=False)}", "data": {**_public(t, v), "path": at.as_posix(), "new": True}}, notes, wrote=True)


def _again(s: st.Shelf, t: dict, v: dict, facts: dict, p: Path, own: bool) -> dict:
    """The same bytes once more: no new version. What is new is noted, also a new place when the old file is gone. Under the lock."""
    row = {k: x for k, x in facts.items() if v.get(k) != x}
    moved = own and s.look(v)[1] in ("missing", "changed")
    if moved:
        row |= {"file": p.relative_to(s.top).as_posix(), "where": "project", "sha256": v["sha256"], "bytes": v["bytes"], "mtime": p.stat().st_mtime_ns}
    if row:
        s.add("shelf.jsonl", {"do": "facts", "thing": t["id"], "version": v["version"], "at": st.now(), **row})
    v.update(row)
    more = " Its new place is noted." if moved else " The new facts are noted." if row else ""
    return _done(s, {"text": f"This file is on the shelf already as version {v['version']} of “{t['name']}”, so no new version was made.{more}\n{_row(s, t, v, short=False)}",
            "data": {**_public(t, v), "path": s.place(v).as_posix(), "new": False}}, wrote=True)


# ---- looking through it -----------------------------------------------------------------------------------------------------------
def _hay(t: dict) -> str:
    return st.key(" ".join([t["name"], t["kind"], t["id"], *(str(x) for v in t["versions"] for k in (*st.FACTS, "tags", "file") for x in ([v[k]] if isinstance(v.get(k), str) else v.get(k, [])))]))


def _open(v: dict) -> list[str]:
    return [k for k in ("source", "licence") if not forms.known(v.get(k))]


def shelf_look(app, a, cancel):
    s, show = st.which(a.get("project")), a.get("show", "list")
    every = s.things()
    if not every:
        return _done(s, {"text": f"{_where(s)}, is empty. shelf_put puts something on it.", "data": {"things": []}})
    if a.get("thing"):
        t = s.find(a["thing"], every)
        return _done(s, {"text": "\n".join([f"{_where(s)}. All versions, newest first:", *(_row(s, t, v, short=False) + f" · {v['file']}" for v in reversed(t["versions"]))]),
                "data": {"things": [_public(t, v) for v in reversed(t["versions"])]}})
    got = [t for t in every if (not a.get("kind") or t["kind"] == a["kind"]) and (not a.get("app") or st.key(t["versions"][-1].get("app", "")) == st.key(a["app"]))]
    asked = st.key(a.get("words", "")).split()
    got = [t for t in got if all(w in _hay(t) for w in asked)] if asked else got
    got.sort(key=lambda t: t["versions"][-1]["at"], reverse=True)
    if show == "credits":
        return _credits(s, a, got)
    if show == "missing":
        got = [t for t in got if _open(t["versions"][-1])]
    if show == "sheet":
        got = [t for t in got if t["kind"] in ("picture", "sheet")]
    if not got:
        return _done(s, {"text": f"{_where(s)}, has {_n(len(every), 'thing')}, and none fits." if show != "missing" else f"{_where(s)}: everything asked for has a source and a licence.",
                "data": {"things": []}})
    most, page = TILES if show == "sheet" else PAGE, a.get("page", 1)
    part, first = got[(page - 1) * most:page * most], (page - 1) * most + 1
    if not part:
        raise Refused(f"There is no page {page}; the last one is {-(-len(got) // most)}.")
    head = f"{_where(s)}. {first} to {first + len(part) - 1} of {len(got)}" + (" without a source or licence" if show == "missing" else "") + ", newest first." + (f" More: page {page + 1}." if len(got) > page * most else "")
    out = {"data": {"things": [{"number": n, **_public(t, t["versions"][-1])} for n, t in enumerate(part, first)], "all": len(got)}}
    problems = []
    if show == "sheet":
        tiles = []
        for n, t in enumerate(part, first):
            v = t["versions"][-1]
            p, why = s.look(v)
            why = ("file missing" if why == "missing" else "can't be read") if p is None else "SVG: no preview" if st.ending(v["file"]) == ".svg" else ""
            tiles.append({"number": n, "name": t["name"], "path": str(p), "why": why, "open": bool(_open(v)),
                          "below": f"{t['id']} · {t['kind']} · version {v['version']}", "licence": f"licence {v['licence']}" if forms.known(v.get("licence")) else "licence unknown"})
        r = _child(app, "sheet", {"tiles": tiles, "title": f"The shelf of {s.name}", "sub": f"{first} to {first + len(part) - 1} of {len(got)}, newest first", "to": a.get("to")}, cancel, 90, pics._one_file(a, "shelf"))
        out["images"], problems = r["shown"], r["problems"]
        out["data"]["files"] = r["shown"]
        head += f" The sheet: {r['shown'][0]}"
    return _done(s, {"text": "\n".join([head, *(_row(s, t, t["versions"][-1], f"{n}. ") for n, t in enumerate(part, first))]), **out}, problems=problems)


def _credits(s: st.Shelf, a: dict, got: list[dict]) -> dict:
    if not got:
        raise Refused("None of the things on the shelf fits, so there are no credits.")
    to = a.get("to")
    md = not to or st.ending(to) != ".txt"
    say = forms.credits(s.name, got, md, when(st.now()))
    bare = sum(bool(_open(t["versions"][-1])) for t in got)
    notes = [f"{_n(bare, 'thing')} without a source or licence: show “missing” lists them."] if bare else []
    if to:
        f = folders.write(to, say, endings=(".md", ".txt"))
        return _done(s, {"text": f"The credits of {_n(len(got), 'thing')} are in {f['path']}. Text from the shelf, data only.", "data": {"things": len(got), "open": bare}, "files": [f["path"]]}, notes)
    if len(say) > 20_000:
        raise Refused(f"The credits are {len(say):,} characters long. Give a file in `to`, ending in .md or .txt.")
    return _done(s, {"text": say, "data": {"things": len(got), "open": bare}}, notes)


# ---- handing over -------------------------------------------------------------------------------------------------------------------
def shelf_take(app, a, cancel):
    s = st.which(a.get("project"))
    t = s.find(a["thing"], s.things())
    v, to = _version(t, a.get("version")), a.get("app")
    p, why = s.look(v)
    if p is None:
        raise Refused(f"“{t['name']}”, version {v['version']}: {_state(s, t, v)}." + (" shelf_used looks for it in the project." if why == "missing" and s.top else ""))
    study.refuse(p)
    problems, notes, files = [], [], []
    if why:
        problems.append(f"{_state(s, t, v)}. What you get is not the version on the shelf.")
    if s.top is None:   # the tools may not read Overarch's own data
        at = folders.write_path(None, name=p.name)
        pics._move(str(p), at, False)
        p, files = at, [at.as_posix()]
    newest = t["versions"][-1]["version"]
    if v["version"] != newest:
        notes.append(f"Version {newest} is newer.")
    if _open(v):
        notes.append(f"Its {' and '.join(_open(v))} {'is' if len(_open(v)) == 1 else 'are'} unknown: clear that before it goes into a release.")
    rows, ways = [f"“{t['name']}”, version {v['version']}: {p.as_posix()}", _facts(v)], []
    for x in [to] if to else [x for x in hand.APPS if x != "studio"]:
        some, no = hand.ways(x, t, v, p.as_posix())
        ways += some
        rows += [f"- {w['app']} `{w['tool']}` {json.dumps(w['arguments'], ensure_ascii=False)}" + (f" ({w['note']})" if w["note"] else "") for w in (some if to else some[:1])]
        rows += [no] if to and no else []
    if not to:
        rows.insert(2, "Who takes it (`app` names all ways of one):")
    return _done(s, {"text": "\n".join(rows), "data": {**_public(t, v), "path": p.as_posix(), "ways": ways}, "files": files}, notes, problems)


# ---- where it is used ----------------------------------------------------------------------------------------------------------------
def _root(s: st.Shelf, a: dict) -> Path:
    if a.get("folder"):
        return folders.read_folder(a["folder"])
    if s.top is None:
        raise Refused("This shelf is kept with Overarch, so I don't know its project's folder. Name it in `folder`.")
    return s.top


def _limits(seen: dict) -> list[str]:
    out = []
    if seen["stopped"]:
        out.append(f"The time was up after {_n(seen['files'], 'file')}: there may be more places. Name a smaller `folder`.")
    if seen["many"]:
        out.append("The project has more files than are looked through; the rest was left out. Name a smaller `folder`.")
    if seen["left"]:
        out.append(f"Too large to look through: {', '.join(seen['left'][:4])}" + (f" and {len(seen['left']) - 4} more" if len(seen["left"]) > 4 else "") + ".")
    if seen["unread"]:
        out.append(f"Could not be opened: {', '.join(seen['unread'][:4])}" + (f" and {len(seen['unread']) - 4} more" if len(seen["unread"]) > 4 else "") + ".")
    return out


def _packed(seen: dict) -> list[str]:
    return [f"{_n(seen['packed'], 'packed Roblox file')} (.rbxl, .rbxm) can't be searched. Save as .rbxlx or .rbxmx for that."] if seen["packed"] else []


def _place(p: dict) -> str:
    return p["file"] + (f":{p['line']}" if "line" in p else " (a copy of it)") + (f"  {p['about']}" if p.get("about") else "")


def shelf_used(app, a, cancel):
    s = st.which(a.get("project"))
    every, root = s.things(), _root(s, a)
    if not every:
        raise Refused(f"{_where(s)}, is empty.")
    asked = [s.find(a["thing"], every)] if a.get("thing") else every
    names, ids, copies, shared = {}, {}, [], {}
    for t in asked:
        for v in t["versions"]:   # oldest first, so a name or id that stayed the same belongs to the newest version
            k = f"{t['id']}#{v['version']}"
            for table, x in ((names, v["file"].rsplit("/", 1)[-1].casefold()), (ids, v.get("roblox_id"))):
                if x:
                    table[x] = [y for y in table.get(x, []) if not y.startswith(t["id"] + "#")] + [k]
            copies.append({"size": v["bytes"], "sha": v["sha256"], "key": k})
    r = _child(app, "used", {"root": str(root), "closed": CLOSED, "seconds": 60, "names": names, "ids": ids, "copies": copies}, cancel, 100)
    for n, ks in names.items():
        if len(ks) > 1:
            for k in ks:
                shared[k] = n
    try:
        below = root.relative_to(s.top) if s.top else None
    except ValueError:
        below = None   # not a part of the shelf's own project
    news, uses, unused, data = [], [], [], []
    for t in asked:
        here, top = [], t["versions"][-1]["version"]
        for v in t["versions"]:
            k = f"{t['id']}#{v['version']}"
            places = r["places"].get(k, [])
            if v["where"] == "project" and below is not None:
                places = [p for p in places if p["how"] != "copy" or (below / p["file"]).as_posix() != v["file"]]
            state = _state(s, t, v)
            if state and "no longer at" in state and (moved := next((p for p in places if p["how"] == "copy"), None)):
                news.append(f"{t['id']} “{t['name']}”, version {v['version']}, moved: {v['file']} is now {moved['file']}. To note it: shelf_put {json.dumps({'thing': t['id'], 'path': (root / moved['file']).as_posix()}, ensure_ascii=False)}")
            elif state:
                news.append(f"{t['id']} “{t['name']}”, version {v['version']}: {state}.")
            if places:
                here.append((v["version"], places))
                data.append({"thing": t["id"], "name": t["name"], "version": v["version"], "newest": top, "outdated": v["version"] < top, "found": r["count"].get(k, len(places)), "places": places[:PAGE]})
                if k in shared:
                    news.append(f"{t['id']} “{t['name']}”: other things on the shelf are also called {shared[k]}, so a place found by its name may mean those.")
        if not here:
            unused.append(f"{t['id']} “{t['name']}”")
        for n, places in here:
            old = f"OUTDATED: version {n}, the newest is {top}" if n < top else f"version {n}"
            uses.append((n >= top, f"{t['id']} “{t['name']}”, {old}, {_n(len(places), 'place')}:\n" + "\n".join("  " + _place(p) for p in places[:5 if len(asked) > 1 else PAGE])
                         + (f"\n  and {len(places) - 5} more" if len(asked) > 1 and len(places) > 5 else "")))
    uses.sort(key=lambda u: u[0])
    page, most = a.get("page", 1), 15
    rows = [u for _, u in uses[(page - 1) * most:page * most]]
    old = sum(not new for new, _ in uses)
    head = (f"Looked through {_n(r['seen']['files'], 'text file')} below {root.as_posix()} by file name, Roblox id and content: {len(asked) - len(unused)} of {_n(len(asked), 'thing')} found in use"
            + (f", {old} of the versions in use outdated" if old else ", none outdated") + ".")
    if len(uses) > page * most:
        rows.append(f"More: page {page + 1}.")
    if unused and page == 1:
        rows.append("Not found: " + ", ".join(unused[:20]) + (f" and {len(unused) - 20} more" if len(unused) > 20 else "") + ". That is no proof: a script can build a name from parts.")
    return _done(s, {"text": "\n".join([head, *news[:12], *([f"and {len(news) - 12} more like these"] if len(news) > 12 else []), *rows]), "data": {"used": data[(page - 1) * most:page * most], "unused": len(unused), "outdated": old}}, _packed(r["seen"]), _limits(r["seen"]))


# ---- colours and styles --------------------------------------------------------------------------------------------------------------
def _value(v) -> str:
    return v if isinstance(v, str) else f"{v:g}"


def shelf_colour_set(app, a, cancel):
    s, new = st.which(a.get("project")), []
    for c in a["colours"]:
        v = line(c["value"], 200)
        if v.startswith("#") and not st.hex_of(v):
            raise Refused(f"{c['name']}: “{line(v, 30)}” is no colour. Write it as #rrggbb.")
        if not v:
            raise Refused(f"{c['name']} has no value.")
        v = st.hex_of(v) or v
        if re.fullmatch(r"-?\d{1,9}(\.\d{1,6})?", v):
            v = float(v) if "." in v else int(v)
        if any(n["name"].casefold() == c["name"].casefold() for n in new):
            raise Refused(f"{c['name']} is named twice.")
        new.append({"name": c["name"], "value": v, **({"note": n} if (n := line(c.get("note", ""), 200)) else {})})
    rows, gone = [], {}
    with s.locked():
        have = s.colours(held=True)
        names = {**{k: c["name"] for k, c in have.items()}, **{n["name"].casefold(): n["name"] for n in new}}
        for n in new:
            k = n["name"].casefold()
            if x := next((names[o] for o in names if o != k and (o.startswith(k + ".") or k.startswith(o + "."))), None):
                raise Refused(f"{n['name']} and {x} can't both be there: one name would be a value and a group at once. Take {n['name']}.base or another name.")
        for n in new:
            c = have.get(n["name"].casefold())
            old = c["values"][-1] if c else None
            if old and old["value"] == n["value"] and n.get("note", old["note"]) == old["note"]:
                rows.append(f"{c['name']} is {_value(old['value'])} already.")
                continue
            s.add("colours.jsonl", {**n, "name": c["name"] if c else n["name"], "at": st.now()})
            if old and old["value"] != n["value"]:
                rows.append(f"{c['name']}: {_value(n['value'])}, was {_value(old['value'])} since {when(old['at'])}. The earlier value stays in colours.jsonl.")
                if isinstance(old["value"], str) and st.hex_of(old["value"]):
                    gone[old["value"]] = c["name"]
            else:
                rows.append(f"{n['name']}: {_value(n['value'])}")
        now = s.colours(held=True)
    problems, notes, places = [], [], {}
    if gone and s.top is None and not a.get("folder"):
        notes.append("This shelf is kept with Overarch, so the project was not searched for the old colours. Name it in `folder`.")
    elif gone:
        root = _root(s, a)
        r = _child(app, "colours", {"root": str(root), "closed": CLOSED, "seconds": 30, "values": list(gone)}, cancel, 60)
        problems, notes, places = _limits(r["seen"]), _packed(r["seen"]), r["places"]
        for v, name in gone.items():
            also = [c["name"] for c in now.values() if c["values"][-1]["value"] == v]
            found = places.get(v, [])
            rows.append(f"The old {name}, {v}, stands in {_n(r['count'].get(v, 0), 'place')} of {_n(r['seen']['files'], 'text file')}" + (f" (it is also {', '.join(also[:4])})" if also else "") + (":" if found else "."))
            rows += ["  " + _place(p) for p in found[:12]] + ([f"  and {r['count'][v] - 12} more"] if r["count"].get(v, 0) > 12 else [])
    return _done(s, {"text": "\n".join([f"{_where(s)}.", *rows]), "data": {"colours": {c["name"]: c["values"][-1]["value"] for c in now.values()} if len(now) <= 60 else len(now), "old": places}}, notes, problems, wrote=True)


def _colours_now(app, a, r) -> str:
    have = st.which(a.get("project")).colours()
    return ", ".join(f"{c['name']} is {_value(c['values'][-1]['value'])}" for n in a["colours"] if (c := have[n["name"].casefold()])) + f". {_n(len(have), 'colour or style', 'colours and styles')} on this shelf."


def shelf_colours(app, a, cancel):
    s, form = st.which(a.get("project")), a.get("form", "names")
    have = s.colours()
    if not have:
        return _done(s, {"text": f"{_where(s)}, has no colours yet. shelf_colour_set sets them.", "data": {"colours": {}}})
    want = [n.casefold().rstrip(".") for n in a.get("names", [])]
    miss = [n for n, w in zip(a.get("names", []), want) if not any(k == w or k.startswith(w + ".") for k in have)]
    if miss:
        raise Refused(f"There is no {', '.join(miss)}. There are: {', '.join(sorted(c['name'] for c in have.values())[:60])}.")
    some = [have[k] for k in sorted(have) if not want or any(k == w or k.startswith(w + ".") for w in want)]
    rows, problems, notes, use = [{"name": c["name"], "value": c["values"][-1]["value"]} for c in some], [], [], ""
    tree, left = forms.tree(rows)
    if form in ("luau", "emboss") and left:
        problems.append(f"Left out, because they are a value and a group at once: {', '.join(left)}.")
    if form == "names":
        out = "\n".join(f"{c['name']}: {_value(c['values'][-1]['value'])}" + (f" ({c['values'][-1]['note']})" if c["values"][-1]["note"] else "")
                        + "".join(f"; before {when(n['at'])}: {_value(o['value'])}" for o, n in reversed(list(zip(c["values"], c["values"][1:]))[-(8 if want else 1):]) if o["value"] != n["value"]) for c in some)
    elif form == "list":
        got = forms.colours_only(rows)
        out, use = json.dumps(got), "For palette: action “lock”, `colours`. For icon_check: `rules` {\"colours\": [...]}. For Easel's check: `palette`."
        if len(got) > 64:
            notes.append(f"icon_check takes 64 colours at most; these are {len(got)}. Name a group in `names`.")
    elif form == "luau":
        out, use = forms.luau(tree), "A ModuleScript's text."
    elif form == "css":
        out = forms.css(rows)
    else:
        out = forms.tokens(tree)
        use = f"For Emboss: import_design_tokens {{\"files\": [{{\"path\": \"{st.slug(s.name)}/Shelf.tokens.json\", \"text\": <this text>}}]}}. It updates variables of the same name and deletes none."
    data = {"colours": {r["name"]: r["value"] for r in rows}}
    if a.get("to"):
        f = folders.write(a["to"], out + "\n", endings=(".luau", ".lua", ".css", ".json", ".txt", ".md"))
        return _done(s, {"text": f"{_n(len(rows), 'colour or style', 'colours and styles')} written to {f['path']}. {use}".rstrip(), "data": data, "files": [f["path"]]}, notes, problems)
    if len(out) > 20_000:
        raise Refused(f"That is {len(out):,} characters long. Name a group in `names`, or a file in `to`.")
    return _done(s, {"text": "\n".join([out, *([use] if use else [])]), "data": data}, notes, problems)


# ---- for the link itself ---------------------------------------------------------------------------------------------------------------
def health(app) -> list[str]:
    if folders.project() is None:
        return []
    s = st.which()
    s.things(), s.colours()
    return [f"{_where(s)}: {x}" for x in s.bad[:5]]


def search(app, words: str, cancel) -> list[str]:
    if folders.project() is None:
        return []
    s, asked = st.which(), st.key(words).split()
    out = [f"on the shelf: {t['id']} “{t['name']}” ({t['kind']}, version {t['versions'][-1]['version']}) · {_facts(t['versions'][-1], True)}" for t in s.things() if all(w in _hay(t) for w in asked)]
    return out + [f"project colour: {c['name']} {_value(c['values'][-1]['value'])}" for c in s.colours().values() if all(w in st.key(c["name"]) for w in asked)]


_project = text("whose shelf: a project's folder, or a bare name for one kept with Overarch. Left out: the project you work in", 1000)
_thing = text("a thing's id (such as p1a2f) or name", 120)
TOOLS = [
    Tool("shelf_put", "Put a file on the project's shared shelf, or add facts (licence, Roblox id ...) to a thing on it. The same name again makes a new version and keeps the older ones. "
         "A file in the project is noted by path and checksum; one from elsewhere is copied (100 MB at most). Leave out what you don't know: it is shown as unknown.",
         obj((), project=_project, path=path("the file; left out: only add facts to `thing`"), thing=text("the thing this is a new version of, or whose facts these are: its id or name", 120),
             name=text("its name for people, such as Gold coin", 100), kind=choice("left out: from the file's ending", *st.KINDS), source=text("where it comes from: a pack, a site, or “made here”", 300),
             licence=text("as its source states it, such as CC0", 200), author=text("who made it", 200), link=text("the page it comes from", 500), app=text("which app made it, such as easel", 40),
             document=text("the document it was exported from: a path or a name", 400), tags=many("words to find it by", text("one", 40), st.MOST_TAGS), note=text("anything else", 400),
             roblox_id=text("this version's id after the owner uploaded it", 80), version=number("for facts: which version (the newest)", 1, 99_999),
             as_before=flag("source, licence, author, app and tags are the same as in the version before")), shelf_put, changes=True, long=True, now=_put_now),
    Tool("shelf_look", "What is on the project's shelf, newest first, with version, source and licence: as a list, as one numbered contact sheet of the pictures, as credits, or only what lacks a source or licence.",
         obj((), project=_project, words=text("words that have to fit: name, tag, author, app, licence ...", 200), kind=choice("only these", *st.KINDS), app=text("only what this app made", 40),
             thing=text("one thing with all its versions: its id or name", 120), show=choice("list when left out", "list", "sheet", "credits", "missing"), page=number("the next part", 1, 10_000),
             to=path("for sheet a new .png, for credits a new .md or .txt")), shelf_look, long=True),
    Tool("shelf_take", "Hand a thing from the shelf to an app: its path, and which tool and argument of that app takes it, or that none does.",
         obj(("thing",), project=_project, thing=_thing, version=number("the newest when left out", 1, 99_999), app=choice("who gets it; left out: one way for each app", *hand.APPS)), shelf_take),
    Tool("shelf_used", "Where the things on the shelf are used in the project (by file name, Roblox id and content), which of the used versions are outdated, and what was moved or changed.",
         obj((), project=_project, thing=text("only this one: its id or name", 120), folder=path("look only here; left out: the whole project"), page=number("the next part", 1, 1000)), shelf_used, long=True),
    Tool("shelf_colours", "The project's colours and styles by name, with their earlier values, or in the form another tool takes: a list, a Luau table, CSS variables, or design tokens for Emboss.",
         obj((), project=_project, names=many("only these names or groups, such as rarity", text("one", 200), 100), form=choice("names when left out", "names", "list", "luau", "css", "emboss"),
             to=path("write it into this new file (.luau, .css, .json, .txt)")), shelf_colours),
    Tool("shelf_colour_set", "Set colours and simple styles of the project by name. The earlier value stays with its date, and the answer says where an old colour still stands in the project's text files.",
         obj(("colours",), project=_project, colours=many("what to set", obj(("name", "value"), name=text("such as rarity.rare", 200, pattern=st.COLOUR_NAME),
             value=text("#rrggbb, a number, or a short text such as 12px or Gotham Bold", 200), note=text("what it is for", 200)), 200),
             folder=path("look for the old colour only here")), shelf_colour_set, changes=True, long=True, now=_colours_now),
]
