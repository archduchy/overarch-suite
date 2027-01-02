'One place for what every session and tool should know about a project (J6):'
from __future__ import annotations

import json
import os
import re
import secrets
from pathlib import Path

from .. import folders
from ..safe import Refused, choice, flag, line, many, number, obj, path, text
from ..shelfkit import store as st
from ..tool import Tool

FILE = "project.json"
CAP = 1_000_000
STYLE = {"font": str, "size": (int, float), "weight": int, "colour": str, "background": str, "stroke": str, "stroke_width": (int, float), "corner": (int, float), "padding": (int, float), "note": str}
COLOURS = ("colour", "background", "stroke")
KNOWN = {"title": str, "about": str, "folders": dict, "languages": list, "source_language": str, "words": list, "styles": dict}
MOST = {"folders": 60, "languages": 60, "words": 5000, "styles": 100}


def read(shelf: st.Shelf) -> dict:
    """What the file holds; a part in the wrong form is left out and named under "bad"."""
    try:
        raw = shelf.own(FILE).read_bytes()
    except FileNotFoundError:
        return {}
    except OSError as e:
        raise Refused(f"{(shelf.root / FILE).as_posix()} can't be read ({e.strerror or type(e).__name__}).") from None
    if len(raw) > CAP:
        raise Refused(f"{(shelf.root / FILE).as_posix()} is larger than {CAP // 1_000_000} MB.")
    try:
        d = json.loads(raw.decode("utf-8-sig"))
    except (ValueError, RecursionError) as e:
        raise Refused(f"{(shelf.root / FILE).as_posix()} is no proper JSON ({line(e, 100)}). Mend it by hand; nothing was changed.") from None
    if not isinstance(d, dict):
        raise Refused(f"{(shelf.root / FILE).as_posix()} has to hold an object.")
    bad = [k for k, v in d.items() if k in KNOWN and not isinstance(v, KNOWN[k])]
    out = {k: v for k, v in d.items() if k not in bad}
    for k in ("words", "languages"):
        if k in out and not all(isinstance(x, str) for x in out[k]):
            bad.append(k)
            out[k] = [x for x in out[k] if isinstance(x, str)]
    if "folders" in out and not all(isinstance(x, str) for x in out["folders"].values()):
        bad.append("folders")
        out["folders"] = {k: x for k, x in out["folders"].items() if isinstance(x, str)}
    if "styles" in out and not all(isinstance(x, dict) for x in out["styles"].values()):
        bad.append("styles")
        out["styles"] = {k: x for k, x in out["styles"].items() if isinstance(x, dict)}
    return {**out, **({"bad": bad} if bad else {})}


def of(project: str | None = None) -> dict:
    """The settings that count for a call. {} when no project is known; a project that is named has to be there."""
    if project is None and folders.project() is None:
        return {}
    return read(st.which(project))


def _save(shelf: st.Shelf, d: dict) -> None:
    raw = (json.dumps({k: v for k, v in d.items() if k != "bad"}, ensure_ascii=False, indent=2) + "\n").encode("utf-8")
    if shelf.top is not None:
        folders.write(str(shelf.root / FILE), raw, True, endings=(".json",))
        return
    to = shelf.own(FILE)   # kept with Overarch: folders.py writes nothing in there for a tool
    part = shelf.own(f".{secrets.token_hex(6)}.part")
    try:
        part.write_bytes(raw)
        os.replace(part, to)
    except OSError as e:
        part.unlink(missing_ok=True)
        raise Refused(f"{to.as_posix()} could not be written ({e.strerror or type(e).__name__}).") from None


def folder(shelf: st.Shelf, said: str) -> tuple[Path | None, str]:
    """(the folder, "") or (None, why it can't be used)."""
    try:
        return folders.read_folder(said if os.path.isabs(said) or shelf.top is None else str(shelf.top / said)), ""
    except Refused as e:
        return None, line(e, 200)


def _colours(shelf: st.Shelf) -> dict:
    return {c["name"]: c["values"][-1]["value"] for c in shelf.colours().values()}


# ---- looking -----------------------------------------------------------------------------------------------------------------------------
def _projects() -> str:
    got = {}
    for t in st._tops():
        for p in [t, *sorted(x for x in t.iterdir() if x.is_dir() and not x.name.startswith("."))][:400]:
            if (p / st.NAME).is_dir():
                got[folders._norm(p)] = f"- {p.name}: {p.as_posix()}"
    own = folders.store() / "shelf"
    return "\n".join([*got.values(), *([f"- overarch:{p.name} (kept with Overarch)" for p in sorted(own.iterdir()) if p.is_dir()] if own.is_dir() else [])])


def project_look(app, a, cancel):
    from . import refs, simulate
    free = [t.as_posix() for t in st._tops()]
    may = f"Folders the tools may use: {', '.join(free) or 'none but the results folder'}. Only the owner adds one, in Overarch's settings file data/link/folders.json; no tool can."
    if a.get("all"):
        return {"text": "Projects with a shelf or settings, in the folders that may be used:\n" + (_projects() or "none") + "\n" + may, "data": {"folders": free}}
    s = st.which(a.get("project"))
    d, colours, problems = read(s), _colours(s), []
    out = [f"{d.get('title') or s.name}" + (f": {line(d['about'], 400)}" if d.get("about") else ""), f"Folder: {s.top.as_posix() if s.top else 'kept with Overarch'}"]
    data = {k: v for k, v in d.items() if k != "bad"}
    if d.get("bad"):
        problems.append(f"{FILE}: {', '.join(d['bad'])} {'is' if len(d['bad']) == 1 else 'are'} in the wrong form; that part was left out.")
    data["folders"] = {}
    for n, said in d.get("folders", {}).items():
        p, why = folder(s, said)
        data["folders"][n] = {"path": p.as_posix() if p else said, "usable": p is not None}
        out.append(f"- {line(n, 60)}: {p.as_posix() if p else line(said, 200) + ' (can not be used: ' + why + ')'}")
    if d.get("languages") or d.get("source_language"):
        out.append(f"Languages: {', '.join(d.get('languages', [])) or 'none named'}, written in {d.get('source_language', 'en')}")
    if colours:
        data["colours"] = colours
        some = list(colours.items())[:200 if a.get("detail") else 24]
        out.append(f"Colours ({len(colours)}): " + ", ".join(f"{n} {v}" for n, v in some) + (" ..." if len(some) < len(colours) else ""))
    for n, y in d.get("styles", {}).items():
        shown = {k: (f"{v} ({colours[v]})" if k in COLOURS and v in colours else v) for k, v in y.items()}
        out.append(f"Style {line(n, 60)}: " + ", ".join(f"{k} {line(v, 200)}" for k, v in shown.items()))
        problems += [f"Style {line(n, 60)}: there is no colour “{line(y[k], 60)}” on the shelf." for k in COLOURS if isinstance(y.get(k), str) and not st.HEX.fullmatch(y[k]) and y[k] not in colours]
    if d.get("words"):
        out.append(f"Own words ({len(d['words'])}): " + ", ".join(line(w, 40) for w in d["words"][:1000 if a.get("detail") else 30]) + (" ..." if len(d["words"]) > 30 and not a.get("detail") else ""))
    try:
        sims = simulate.simulators(s)
    except Refused as e:
        sims = {}
        problems.append(str(e))
    out += [f"Simulator {line(n, 40)} (table_whatif): {line(v.get('about', ''), 200)}; runs {line(' '.join(v['run']), 200)} on a copy of {v['copy']}" for n, v in sims.items()]
    data["simulators"] = {n: {"about": v.get("about", ""), "run": v["run"], "copy": v["copy"]} for n, v in sims.items()}
    things, some = s.things(), refs.every(s)
    data["shelf"], data["references"] = len(things), len(some)
    out.append(f"On the shelf (shelf_look): {len(things)}. References (ref_find): {len(some)}, {sum(r['study_only'] for r in some)} of them only for study.")
    lack = [k for k in ("folders", "languages", "styles", "words") if not d.get(k)]
    if lack:
        out.append(f"Not set yet: {', '.join(lack)} (project_set)" + ("." if colours else "; no colours either (shelf_colour_set)."))
    return {"text": "\n".join([*out, may, *([s.note] if s.note else [])]), "data": data, "problems": [*problems, *s.bad]}


# ---- writing -------------------------------------------------------------------------------------------------------------------------------
def project_set(app, a, cancel):
    s = st.which(a.get("project"))
    news = {k: v for k, v in a.items() if k != "project"}
    if not news:
        raise Refused("Say what to set: title, about, folders, languages, source_language, add_words, styles.")
    fresh = {}
    for f in a.get("folders", []):
        if any(re.fullmatch(re.escape(f["name"]), x, re.I) for x in fresh):
            raise Refused(f"The folder “{line(f['name'], 60)}” is named twice.")
        p = folders.read_folder(f["path"] if os.path.isabs(f["path"]) or s.top is None else str(s.top / f["path"]))
        fresh[f["name"]] = p.relative_to(s.top).as_posix() if s.top and folders._under(str(p), str(s.top)) else p.as_posix()
    colours = _colours(s)
    styles = {}
    for y in a.get("styles", []):
        got = {k: v for k, v in y.items() if k != "name"}
        if not got:
            raise Refused(f"The style “{line(y['name'], 60)}” says nothing.")
        for k in COLOURS:
            if k in got and not st.HEX.fullmatch(got[k]) and got[k] not in colours:
                raise Refused(f"Style “{line(y['name'], 60)}”: “{line(got[k], 60)}” is no #rrggbb and no colour on the shelf." + (f" There are: {', '.join(list(colours)[:40])}." if colours else " Put it there with shelf_colour_set first."))
        styles[y["name"]] = got
    with s.locked():
        d = read(s)
        if d.get("bad"):
            raise Refused(f"{(s.root / FILE).as_posix()}: {', '.join(d['bad'])} {'is' if len(d['bad']) == 1 else 'are'} in the wrong form. Mend that by hand first; nothing was changed.")
        for k in ("title", "about", "source_language"):
            if k in a:
                d[k] = a[k]
        if "languages" in a:
            d["languages"] = list(dict.fromkeys(x.lower().replace("_", "-") for x in a["languages"]))
        d["folders"] = {**d.get("folders", {}), **fresh}
        d["styles"] = {**d.get("styles", {}), **{n: {**d.get("styles", {}).get(n, {}), **y} for n, y in styles.items()}}
        d["words"] = sorted({*d.get("words", []), *a.get("add_words", [])}, key=str.casefold)
        for what, names in (("folders", a.get("drop_folders", [])), ("styles", a.get("drop_styles", [])), ("words", a.get("drop_words", []))):
            for n in names:
                if n not in d[what]:
                    raise Refused(f"There is no “{line(n, 60)}” among the {what}. Nothing was changed.")
                d[what].remove(n) if what == "words" else d[what].pop(n)
        for k, most in MOST.items():
            if len(d.get(k, ())) > most:
                raise Refused(f"More than {most} {k}. Nothing was changed.")
        _save(s, {k: v for k, v in d.items() if v not in ({}, [])})
    r = project_look(app, {"project": a["project"]} if "project" in a else {}, cancel)
    return {**r, "text": f"Kept in {(s.root / FILE).as_posix()}, for every session."}


def _project_now(app, a, r) -> str:
    return "\n" + project_look(app, {"project": a["project"]} if "project" in a else {}, None)["text"]


PROJECT = text("which project: a folder I may use, or the name of one (without: the folder you work in)", 1000)
CODE = text("a language such as de or es-es", 10, pattern=r"[A-Za-z]{2,3}(?:[-_][A-Za-z]{2,4})?")
NAME = text("a short name", 60)
COLOUR = text("#rrggbb, or the name of a colour on the shelf", 80)
TOOLS = [
    Tool("project_look", "What every session should know about a project, in one answer: its folders, languages, own words, styles, colours, simulators, and how much is on the shelf and among the references.",
         obj(project=PROJECT, all=flag("true: instead, which projects have a shelf or settings"), detail=flag("true: all colours and words")), project_look),
    Tool("project_set", "Sets such things for all sessions: named folders (only ones I may use), languages, the game's own words, text and button styles. What you leave out stays. Colours: shelf_colour_set. Commands are never set by a tool.",
         obj(project=PROJECT, title=text("the game's name", 120), about=text("one or two sentences", 1000), folders=many("folders by name, for example icons", obj(("name", "path"), name=NAME, path=path("a folder")), 60),
             languages=many("all languages the game should have", CODE, 60), source_language={**CODE, "description": "the language it is written in"},
             add_words=many("words that are right in this game", text("a word or name", 80), 1000),
             styles=many("styles by name, for example button", obj(("name",), name=NAME, font=text("font", 80), size=number("text size", 1, 500), weight=number("400 normal, 700 bold", 100, 1000), colour=COLOUR, background=COLOUR,
                         stroke=COLOUR, stroke_width=number("pixels", 0, 100), corner=number("pixels", 0, 500), padding=number("pixels", 0, 500), note=text("a note", 300)), 60),
             drop_folders=many("names to take out", NAME, 60), drop_styles=many("names to take out", NAME, 60), drop_words=many("words to take out", text("a word", 80), 1000)), project_set, changes=True, now=_project_now),
]
