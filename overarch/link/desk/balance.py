"""Tables of numbers: look at one, change values in it, and ask the project's own simulator what a change would do (N6)."""
from __future__ import annotations

import difflib
import shutil
import tempfile
import time
from pathlib import Path

from .. import folders
from ..safe import Refused, flag, line, many, number, obj, path, text
from ..shelfkit import store as st
from ..tool import WRITTEN, Tool
from . import simulate as sim
from .tables import ENDINGS, Doc, say, show, split, text_table

WAYS = {"at": str, "value": object, "times": (int, float), "plus": (int, float), "whole": bool, "new": bool, "add": object, "key": str, "remove": bool, "file": str}
MOST_WHAT = 8
HOW = ('one change: {"at": "Maps.Map1.waves", "value": 6}. at: the value\'s name as table_read shows it; * stands for every entry ("Towers.*.damage"). Then one of: value (any value or table; '
       'new: true when the field is not there yet), times (1.1 = ten percent more), plus, add (a new row or entry; key: its name), remove: true. whole: true rounds')


def _doc(p) -> tuple[Path, Doc]:
    src = folders.read_path(p, ENDINGS)
    return src, Doc.load(src)


def _look(c: dict, file: bool) -> dict:
    for k, v in c.items():
        if k not in WAYS or k == "file" and not file:
            raise Refused(f"A change has no “{line(k, 40)}”. It takes: {', '.join(w for w in WAYS if file or w != 'file')}.")
        if WAYS[k] is not object and (not isinstance(v, WAYS[k]) or isinstance(v, bool) and WAYS[k] is not bool):
            raise Refused(f"“{k}” in a change has the wrong form.")
    if "at" not in c:
        raise Refused("A change needs “at”: the name of the value.")
    return c


def _said(done: list[dict], most: int) -> list[str]:
    rows = [f"- {d['at']}: " + ("added " + show(d["new"]) if d.get("added") else "removed " + show(d["old"]) if d.get("removed") else f"{show(d['old'])} -> {show(d['new'])}") for d in done]
    return rows[:most] + ([f"- and {len(rows) - most} more (detail: true shows all)"] if len(rows) > most else [])


# ---- reading -----------------------------------------------------------------------------------------------------------------------
def table_read(app, a, cancel):
    src, d = _doc(a["file"])
    if "table" not in a:
        every = d.tables()
        deep = [t for t in every if "." not in t["name"]] if len(every) > 60 else every
        rows = [f"- {t['name']}: {t['rows']} {t['of']}" + (f", line {t['line']}" if t["line"] else "") for t in deep[:100]]
        if d.kind in ("csv", "tsv"):
            return _grid(d, d.top, src.name, a)
        more = f"\nOnly the outermost {len(rows)} of {len(every)} tables are listed; name one to see into it." if len(rows) < len(every) else ""
        return {"text": f"{src.name} holds:\n" + "\n".join(rows or ["no table"]) + more + "\nNot seen: what the game's code fills in while it runs.", "data": {"tables": every[:500]}}
    name, item, _ = d.find(a["table"])[0]
    if item["node"]["is"] != "table":
        return {"text": f"{a['table']} = {show(d.cell(item['node']))}", "data": {"value": d.cell(item["node"])}}
    return _grid(d, item["node"], a["table"], a)


def _grid(d: Doc, node: dict, name: str, a: dict) -> dict:
    heads, rows = d.grid(node)
    if a.get("columns"):
        if lack := [c for c in a["columns"] if c not in heads]:
            raise Refused(f"There is no column “{line(lack[0], 60)}”. There are: {', '.join(heads[:60])}.")
        heads = a["columns"]
    if w := a.get("rows", "").casefold():
        rows = [r for r in rows if w in r[0].casefold() or any(w in str(v).casefold() for v in r[1].values())]
    size, page = 40, a.get("page", 1)
    part = rows[(page - 1) * size:page * size]
    shown, left = heads, []
    if not a.get("columns") and len(heads) > 14:
        shown, left = heads[:14], heads[14:]
    out = text_table([" ", *shown], [[n, *[r.get(h) for h in shown]] for n, r in part], 28)
    notes = [f"{len(rows)} rows, page {page} of {max(1, -(-len(rows) // size))}."]
    if left:
        notes.append(f"{len(left)} more columns (name them in `columns`): {', '.join(left[:40])}.")
    if any(str(v).startswith("=") for _, r in part for v in r.values()):
        notes.append("A value with = in front is code: it is shown, not worked out.")
    if d.more.get("long"):
        notes.append(f"{len(d.more['long'])} rows have more cells than the first row has names, first in row {d.more['long'][0]}; those cells are not shown.")
    return {"text": f"{name}\n{out}\n" + " ".join(notes), "data": {"columns": heads, "rows": [{"row": n, **{h: r[h] for h in heads if h in r}} for n, r in part], "all": len(rows)}}


# ---- changing ----------------------------------------------------------------------------------------------------------------------
def table_change(app, a, cancel):
    src, d = _doc(a["file"])
    was, done = d.bytes(), []
    before = d.text
    for c in a["changes"]:
        done += d.change(_look(c, False))
    diff = "".join(difflib.unified_diff(before.splitlines(True), d.text.splitlines(True), f"a/{src.name}", f"b/{src.name}", n=2))
    if diff and not diff.endswith("\n"):
        diff += "\n"
    short = "\n".join(line(x, 200) if len(x) > 200 else x for x in diff.splitlines()[:60 if a.get("detail") else 24])
    said = _said(done, 200 if a.get("detail") else 20)
    data = {"changes": done[:500]}
    if a.get("overwrite") and (a.get("to") or a.get("patch")):
        raise Refused("overwrite: true changes the file itself, so leave out `to` and `patch`.")
    if a.get("dry_run"):
        return {"text": f"Nothing was written. {src.name} would change like this:\n" + "\n".join(said) + "\n" + short, "data": data}
    if a.get("overwrite"):
        if src.read_bytes() != was:
            raise Refused(f"{src.name} was changed by somebody else just now, so nothing was written. Try again.")
        f = folders.write(str(src), d.bytes(), True)
        where = f"{src.as_posix()} itself was changed; the old one is kept with Overarch."
    elif a.get("patch"):
        f = folders.write(a.get("to"), diff, False, src.stem + ".patch", (".patch", ".diff"))
        where = f"{src.name} is as it was. The patch: {f['path']}"
    else:
        f = folders.write(a.get("to"), d.bytes(), False, src.name, (src.suffix.lower(),))
        where = f"{src.name} is as it was. A copy with the changes: {f['path']}"
    return {"text": where + "\n" + "\n".join(said) + "\n" + short, "data": {**data, "file": f}}


def _table_now(app, a, r) -> str:
    """The changed places, read from the written file. A removed entry is told by how many its table still has."""
    f = r["data"].get("file")
    if not f:
        return ""
    if a.get("patch"):
        text_ = Path(f["path"]).read_text(encoding="utf-8")
        n = sum(x[:1] in "+-" and x[:3] not in ("+++", "---") for x in text_.splitlines())
        return f"the patch has {n} changed lines."
    d, rows = Doc.load(Path(f["path"])), {}
    for c in r["data"]["changes"]:
        name = c["at"]
        if c.get("removed"):
            up = split(name)[:-1]
            rows[say(up) or "the file"] = f"{len(d.find(up)[0][1]['node']['items'])} entries"
        else:
            rows[name] = show(d.cell(d.find(name)[0][1]["node"]))
    some = list(rows.items())[:200 if a.get("detail") else 20]
    return f"in {Path(f['path']).name}: " + ", ".join(f"{k} = {line(v, 200)}" for k, v in some) + (f", and {len(rows) - len(some)} more" if len(some) < len(rows) else "") + "."


# ---- what if -----------------------------------------------------------------------------------------------------------------------
def _pick(every: dict, asked: str | None, shelf) -> tuple[str, dict]:
    if not every:
        raise Refused(f"{shelf.name} names no simulator. Its owner or a session writes it by hand into {(shelf.root / sim.FILE).as_posix()}, for example: {sim.EXAMPLE}"
                      if shelf.top else "A simulator needs a project folder.")
    if asked is None and len(every) == 1:
        asked = next(iter(every))
    if asked not in every:
        raise Refused(("Name the `simulator`" if asked is None else f"There is no simulator “{line(asked, 40)}”") + ". There are: " + "; ".join(f"{k} ({line(v.get('about', ''), 80)})" for k, v in every.items()) + ".")
    return asked, every[asked]


def table_whatif(app, a, cancel):
    shelf = st.which(a.get("project"))
    name, s = _pick(sim.simulators(shelf), a.get("simulator"), shelf)
    home = folders.read_folder(str(shelf.top / s["copy"]))
    if not folders._under(str(home), str(shelf.top)) or folders._norm(home) == folders._norm(shelf.top):
        raise Refused(f"{sim.FILE}: “copy” has to be a folder inside the project, not the project itself.")
    names = [w["name"] for w in a["what_ifs"]]
    if len(set(names)) < len(names) or "now" in names:
        raise Refused("Each what-if needs a name of its own, and none may be called “now”.")
    ready, base = [], {}
    for w in a["what_ifs"]:   # everything is tried on paper first, so no run is wasted
        docs, done = {}, []
        for c in w["changes"]:
            file = _look(c, True).get("file") or a.get("file")
            if not file:
                raise Refused(f"“{line(w['name'], 40)}”: name the `file` the values stand in.")
            src = folders.read_path(file, ENDINGS)
            if not folders._under(str(src), str(home)):
                raise Refused(f"{src.name} lies outside {home.as_posix()}, the folder this simulator reads, so a change in it would show nothing. Name the file in there.")
            if src not in docs:
                docs[src] = Doc.load(src) if src not in base else Doc(base[src], src.name)
                base.setdefault(src, docs[src].bytes())
            done += docs[src].change({k: v for k, v in c.items() if k != "file"})
        ready.append((w["name"], docs, done))
    if a.get("dry_run"):
        return {"text": "\n".join([f"Would run {1 + len(ready)} times, each on its own copy of {home.as_posix()}: {line(' '.join(s['run']), 400)}", *(f"- {line(n, 40)}: {'; '.join(line(x, 160) for x in done)}" for n, _, done in ready),
                                  "Nothing was run."]), "data": {"runs": 1 + len(ready), "command": s["run"]}, "problems": []}
    how, got, problems, took = s["result"]["values"], {}, [], []
    stage = Path(tempfile.mkdtemp(prefix="ovdesk-"))
    try:
        for n, docs in [("now", {}), *((n, d) for n, d, _ in ready)]:
            here, t0 = stage / f"{len(took)}", time.monotonic()
            sim.copy(home, here, s.get("skip", []), cancel)
            for src, d in docs.items():
                to = here / src.relative_to(home)
                if not to.is_file():
                    raise Refused(f"{src.name} is among what “skip” leaves out, so the simulator would not see the change.")
                to.write_bytes(d.bytes())
            try:
                got[n] = sim.play(app, s, here, cancel)
            except Refused as e:
                if n == "now" or cancel is not None and cancel.is_set():
                    raise Refused(f"The simulator did not run on the numbers as they are: {e}" if n == "now" else str(e)) from None
                problems.append(f"{n}: {e}")
            took.append(time.monotonic() - t0)
            shutil.rmtree(here, ignore_errors=True)
    finally:
        shutil.rmtree(stage, ignore_errors=True)
    out = [f"{name}: {line(s.get('about', ''), 200)}".rstrip(": ")]
    for n, _, done in ready:
        out += [f"{n}:", *_said(done, 40 if a.get("detail") else 6)]
    every = list(dict.fromkeys(r for g in got.values() for r in g))
    ran = [n for n, _, _ in ready if n in got]
    marks = {"same": " =", "chance": " ~", "better": " +", "worse": " -"}
    data, csv_rows = {"rows": [], "what_ifs": {n: d[:200] for n, _, d in ready}, "seconds": [round(t, 1) for t in took]}, []
    for v, h in how.items():
        rows, count = [], {n: {"same": 0, "chance": 0, "better": 0, "worse": 0} for n in ran}
        for r in every:
            old, cells = got["now"].get(r, {}).get(v), []
            row = {"row": r, "value": v, "now": old[0] if old else None}
            for n in ran:
                new = got[n].get(r, {}).get(v)
                if new is None or old is None:
                    cells.append("-" if new is None else f"{new[0]:.4g} (new)")
                    row[n] = new[0] if new else None
                    continue
                w = sim.verdict(old, new, h)
                count[n][w] += 1
                share = f" ({(new[0] / old[0] - 1) * 100:+.0f}%)" if old[0] and w != "same" else ""
                cells.append(f"{new[0]:.4g}{share}{marks[w]}")
                row[n], row[f"{n}: change"] = new[0], w
            data["rows"].append(row)
            rows.append([r, f"{old[0]:.4g}" if old else "-", *cells])
        size, page = 60, a.get("page", 1)
        out += ["", f"{v} ({h.get('better', 'more')} is better" + ("" if h.get("spread") else "; no spread is given, so a difference may be chance") + ")", text_table(["", "now", *ran], rows[(page - 1) * size:page * size])]
        if len(rows) > size:
            out.append(f"{len(rows)} rows, page {page} of {-(-len(rows) // size)}.")
        out += [f"{n}: " + ", ".join(f"{c} {'within chance' if w == 'chance' else w}" for w, c in count[n].items() if c) for n in ran]
    out += ["", "+ better, - worse, = the same" + (", ~ within what the runs swing by themselves" if any(h.get("spread") for h in how.values()) else
            "") + f". Ran: {' '.join(s['run'])}, {len(took)} times on throwaway copies, {sum(took):.0f} seconds. No file of the game was changed."]
    files = []
    if a.get("to"):
        heads = ["row", "value", "now", *[x for n in ran for x in (n, f"{n}: change")]]
        def esc(x):
            if x is None:
                return ""
            s = show(x)
            if isinstance(x, str) and s[:1] in ("=", "+", "-", "@"):
                s = "'" + s   # else Excel would work a name such as =A1 out as a formula
            return '"' + s.replace('"', '""') + '"'
        files.append(folders.write(a["to"], "\ufeff" + "\r\n".join(",".join(esc(r.get(h)) for h in heads) for r in [dict(zip(heads, heads)), *data["rows"]]) + "\r\n", bool(a.get("overwrite")), endings=(".csv",)))
        out.append(f"The table: {files[0]['path']}")
    return {"text": "\n".join(out), "data": data, "problems": problems}


ONE = {"type": "object", "description": HOW, "additionalProperties": True, "properties": {"at": text("the value's name", 400)}, "required": ["at"]}
FILE_ = path("a .luau, .lua, .json, .csv or .tsv file")
DETAIL = flag("true: everything")
TOOLS = [
    Tool("table_read", "A game's numbers as a table: reads a Luau config, JSON or CSV without running it. Without `table`: which tables the file holds.",
         obj(("file",), file=FILE_, table=text("which table, for example Towers or Maps.Map1.spots", 400), columns=many("only these columns", text("a column", 120), 40),
             rows=text("only rows with this word", 100), page=number("which page", 1, 10_000)), table_read),
    Tool("table_change", "Changes values or rows in such a file; comments and everything else stay as they are. Without `overwrite` the game's file is left alone and you get a changed copy, or a patch.",
         obj(("file", "changes"), file=FILE_, changes=many("the changes, in order", ONE, 200), to=path("the new file (without: the results folder)"), patch=flag("true: a .patch instead of a changed copy"),
             overwrite=flag("true: change the file itself; the old one is kept"), dry_run=flag("true: only show"), detail=DETAIL), table_change, changes=True, now=_table_now),
    Tool("table_whatif", "What would these numbers do? Runs the project's own simulator (named in project-shelf/commands.json) on the numbers as they are and on each what-if, on throwaway copies, "
         "and puts all stages side by side. Changes no file of the game.",
         obj(("what_ifs",), what_ifs=many("the what-ifs", obj(("name", "changes"), name=text("a short name", 40), changes=many("its changes; `file` in one when it is another file", ONE, 60)), MOST_WHAT),
             file=path("the file the values stand in, inside the folder the simulator reads"), simulator=text("which one, when the project names several", 60), project=text("a project folder, when not the one you work in", 1000),
             to=path("also write the table as a .csv file"), overwrite=flag("true: replace that .csv"), dry_run=flag("true: only show which command would run on what"), page=number("which page of a long table", 1, 1000), detail=DETAIL), table_whatif, changes=True, long=6 * 3600, now=WRITTEN),
]
