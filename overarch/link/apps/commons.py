"""Commons' tools for sessions: a board in words and numbers, a picture of it, and a new board as a file for import.

A board that exists is only read. Writing into one goes through Commons' host, which wants its secret key; no tool may have that."""
from __future__ import annotations

import json
import secrets
from pathlib import Path

from .. import folders
from ..cuts import fill
from ..safe import Refused, choice, decimal, flag, hide, line, many, number, obj, path, python_exe, run, text
from ..tool import Tool

HERE = Path(__file__).resolve().parent
PAGE = 25
MOST = 40_000_000  # bytes of pictures in one new board
PICTURES = (".png", ".jpg", ".jpeg", ".webp")


def _js(app, ask: dict, cancel) -> dict:
    from ..small import _node
    out = run([_node(app), str(HERE / "commons_look.mjs"), str(app.folder)], app.folder, 90, feed=json.dumps(ask | {"whole": True}), cancel=cancel)
    try:
        d = fill(json.loads(out))
    except ValueError:
        raise Refused("Commons' code gave no proper answer. Try again; if it stays, report it with overarch's feedback.") from None
    if d.get("refused"):
        raise Refused(line(d["refused"], 500))
    return d


HURT = "Its file is damaged, so things may be missing; this is what could be read."


def _who(d: dict) -> str:
    n = d["others"]
    if n is None:
        return "Who else has been on this board could not be read: take it as SHARED."
    return (f"SHARED: {n} other {'person has' if n == 1 else 'people have'} been on this board. Whatever stands on it, they see." if n else
            "Nobody else has been on this board so far; whoever gets its link sees everything on it.")


# ---- reading --------------------------------------------------------------------------------------------------------------------
def _part(p: dict) -> str:
    x, y, r, b = p["share"]
    return f"the {p['part']} of {p['name']} (x {x}-{r} %, y {y}-{b} %)" if p["part"] != "nearly all" else f"nearly all of {p['name']}"


def _points(p: dict, verb: str) -> str:
    out = []
    if p.get("holds"):
        out.append(f"{verb} " + ", ".join(h["name"] for h in p["holds"]))
    if p.get("on"):
        out.append(f"{'on' if out else verb} {_part(p['on'])}")
    if p.get("near"):
        out.append("near " + " and ".join(n["name"] for n in p["near"]))
    return ", ".join(out) or "on the empty board"


def _box(at: list) -> str:
    return f"{at[0]}, {at[1]}, {at[2]} x {at[3]}" + (f", turned {at[4]:g}°" if len(at) > 4 else "")


def _item(i: dict, detail: bool) -> str:
    k, most = i["kind"], 1000 if detail else 160
    say = f"“{line(i['text'], most)}”" if i.get("text") else ""
    if k == "line":
        a, b = (i[e]["name"] if i[e] else "the empty board" for e in ("from", "to"))
        arrow = {(False, True): "arrow from {} to {}", (True, False): "arrow from {1} to {0}", (True, True): "arrow both ways between {} and {}"}.get(tuple(e != "none" for e in i["ends"]), "line between {} and {}")
        return f"- {arrow.format(a, b)}{', ' + say if say else ''}, {i['color']} [{i['id']}]"
    if k == "drawing":
        if i["is"] == "arrow":
            return f"- drawn arrow, {i['color']}, from {_part(i['from']) if i['from'] else 'the empty board'} to {_part(i['to']) if i['to'] else 'the empty board'} [{i['id']}]"
        verb = {"circle": "round", "box": "round", "cross": "over", "highlighter stroke": "over"}.get(i["is"], "on")
        name = {"scribble": "scribble or handwriting"}.get(i["is"], i["is"])
        return f"- drawn {name}, {i['color']}{', ' + str(i['strokes']) + ' strokes' if i['strokes'] > 1 else ''}: {_points(i['points'], verb)}; at {_box(i['at'])} [{i['id']}]"
    if k == "comment":
        return f"- comment{' (done)' if i['done'] else ''} on {i['on']['name'] if i['on'] else 'the empty board'}: {say}" + "".join(f"\n  answer: “{line(x, most)}”" for x in i["answers"][:20 if detail else 3]) + f" [{i['id']}]"
    out = [f"- {i.get('shape', '') + ' ' if k == 'shape' else ''}{k}", say or ("text kept back, it is private" if i.get("private") else "")]
    out.append(", ".join(x for x in (i.get("color"), f"border {i['border']}" if i.get("border") and not i.get("color") else "") if x))
    if k == "picture":
        out.append(f"{i['pixels'][0]} x {i['pixels'][1]} pixels" if i["pixels"] else "its file is missing")
        out.append("cropped" if i.get("crop") else "")
    if k == "frame":
        out.append(f"holds {i['holds']} things" + (", hidden from visitors" if i.get("hidden") else ""))
    out.append(f"column {i['column']}" if i.get("column") else "")
    out.append("done" if i.get("done") else "")
    out.append(f"below “{i['below']}”" if i.get("below") else "")
    out.append(f"{i['place']} of {i.get('in', 'the board')}, at {_box(i['at'])}")
    out.append("has a link" if i.get("link") else "")
    s = ", ".join(x for x in out if x)
    if i.get("points"):
        s += "; " + _points(i["points"], "round" if k == "shape" else "on")
    if i.get("columns"):
        s += "; columns: " + ", ".join(i["columns"])
    if i.get("more"):
        s += f"; “{line(i['more'], most)}”"
    if i.get("rows"):
        s += "".join("\n  | " + " | ".join(line(c, 60) for c in r) for r in i["rows"][:60 if detail else 6])
    return f"{s} [{i['id']}]"


ORDER = ["frame", "drawing", "comment", "picture", "note", "text", "shape", "line", "card", "kanban", "table", "mind map part", "emoji"]


def board_map(app, a, cancel):
    d = _js(app, {"do": "map", "board": a["board"], "part": a.get("part", "")}, cancel)
    kinds, find = a.get("kinds"), a.get("find", "").lower()
    some = [i for i in d["items"] if (not kinds or i["kind"] in kinds) and (not find or find in json.dumps(i, ensure_ascii=False).lower())]
    some.sort(key=lambda i: (ORDER.index(i["kind"]) if i["kind"] in ORDER else 99, round((i.get("at") or [0, 0])[1] / 100), (i.get("at") or [0])[0]))
    n, last = a.get("page", 1), max(1, -(-len(some) // PAGE))
    rows = some[(n - 1) * PAGE:n * PAGE]
    x, y, w, h = d["size"]
    counts = ", ".join(f"{d['counts'][k]} {k}{'s' if d['counts'][k] != 1 else ''}" for k in ORDER if k in d["counts"])
    head = [f"{d['name']}: {counts or 'empty'}. It runs from {x}, {y} and is {w} x {h} large (x to the right, y down; at = left, top, width x height)."]
    if d["broken"]:
        head.append(HURT)
    return {"text": hide("\n".join([*head, *(_item(i, a.get("detail", False)) for i in rows)]) + ("" if rows else "\nNothing fits that.") + (f"\nPage {n} of {last}, {len(some)} in all." if last > 1 else "")) + f"\n{_who(d)}",
            "data": {"name": d["name"], "size": d["size"], "counts": d["counts"], "others": d["others"], "items": rows, "pages": last}}


def board_picture(app, a, cancel):
    if a.get("part") and a.get("area"):
        raise Refused("Give either part or area, not both.")
    if a.get("area") and not (a["area"][2] > 0 and a["area"][3] > 0):
        raise Refused("area is left, top, width, height; width and height have to be over 0.")
    d = _js(app, {"do": "draw", "board": a["board"], "part": a.get("part", ""), "area": a.get("area"), "light": not a.get("dark", False), "comments": a.get("comments", False)}, cancel)
    to = folders.write_path(a.get("to"), False, "board.png", (".png",))
    tmp = folders.store() / f"board-{secrets.token_hex(4)}.part"
    tmp.parent.mkdir(parents=True, exist_ok=True)
    try:
        for x in d["list"]:  # a key or a password somebody typed is hidden in the picture too
            if x.get("tx"):
                x["tx"] = hide(x["tx"])[:6000]
        ask = {k: d[k] for k in ("list", "region", "back")} | {"width": a.get("width", 1600), "file": str(tmp)}
        try:
            got = json.loads(run([python_exe(app), "-I", str(HERE / "commons_draw.py")], HERE, 90, feed=json.dumps(ask), cancel=cancel))
        except ValueError:
            raise Refused("The picture could not be drawn. Try a part of the board.") from None
        f = folders.write(str(to), tmp.read_bytes(), False, endings=(".png",))
    finally:
        tmp.unlink(missing_ok=True)
    x, y, w, h = d["region"]
    out = [f"{f['path']}, {f['bytes']} bytes, {got['size'][0]} x {got['size'][1]} pixels: {d['name']}, the area from {x:.0f}, {y:.0f}, {w:.0f} x {h:.0f} large."]
    if d["broken"]:
        out.append(HURT)
    left = [k for k in d["left"]] + ([f"{got['bad']} things that could not be drawn"] if got["bad"] else []) + ([f"{got['tiny']} texts too small to read: draw a part"] if got["tiny"] else [])
    if left:
        out.append("Left out or simplified: " + "; ".join(left) + ".")
    if d["pins"]:
        out.append("Comments: " + "; ".join(f"{p['n']}. {hide(p['text'])}" for p in d["pins"][:30]))
    out.append("Drawn by the link itself, so letters break differently than in Commons.")
    return {"text": "\n".join([*out, _who(d)]), "images": [f["path"]], "data": f}


# ---- a new board --------------------------------------------------------------------------------------------------------------------
def _reference(sections: list) -> list:
    """Frames below each other; in each its pictures side by side, then its notes."""
    out, y = [], 0
    for n, s in enumerate(sections):
        pics, notes = s.get("pictures", []), s.get("notes", [])
        rows, across = -(-len(pics) // 5), max(3, min(5, max(len(pics), len(notes))))
        h, f = 90 + (60 if s.get("text") else 0) + rows * 300 + -(-len(notes) // 5) * 200 + 20, f"~f{n}"
        out.append({"kind": "frame", "id": f, "text": s["title"], "x": 0, "y": y, "w": 60 + across * 320, "h": h})
        at = y + 40
        if s.get("text"):
            out.append({"kind": "text", "in": f, "text": s["text"], "x": 40, "y": at, "w": across * 320 - 20, "h": 50, "size": 18})
            at += 60
        out += [{"kind": "picture", "in": f, "picture": p, "x": 40 + i % 5 * 320, "y": at + i // 5 * 300, "w": 300, "h": 280} for i, p in enumerate(pics)]
        at += rows * 300
        out += [{"kind": "note", "in": f, "text": t, "x": 40 + i % 5 * 320, "y": at + i // 5 * 200, "w": 300, "h": 180, "color": "yellow"} for i, t in enumerate(notes)]
        y += h + 80
    return out


def _map(sections: list) -> list:
    """One numbered area per section on a grid, with a list of them on the right."""
    across = max(1, min(4, round(len(sections) ** 0.5 + 0.49)))
    rows = -(-len(sections) // across)
    out = [{"kind": "frame", "id": "~map", "text": "Map", "x": 0, "y": 0, "w": 60 + across * 560, "h": 60 + rows * 460},
           {"kind": "frame", "id": "~list", "text": "Areas", "x": 140 + across * 560, "y": 0, "w": 640, "h": max(60 + rows * 460, 60 + len(sections) * 130)}]
    colors = ["softgreen", "softblue", "softyellow", "softorange", "softviolet", "softteal", "softred", "softpink"]
    for n, s in enumerate(sections):
        x, y, at = 40 + n % across * 560, 40 + n // across * 460, f"~a{n}"
        out.append({"kind": "shape", "id": at, "in": "~map", "shape": "round", "text": f"{n + 1}. {s['title']}" if not s.get("pictures") else "", "color": colors[n % 8], "x": x, "y": y, "w": 520, "h": 420, "size": 32})
        if s.get("pictures"):
            out += [{"kind": "text", "in": "~map", "text": f"{n + 1}. {s['title']}", "x": x + 20, "y": y + 12, "w": 480, "h": 36, "size": 24}]
            w = 480 / len(s["pictures"][:3])
            out += [{"kind": "picture", "in": "~map", "picture": p, "x": x + 20 + i * w, "y": y + 60, "w": w - 10, "h": 340} for i, p in enumerate(s["pictures"][:3])]
        words = "\n".join([f"{n + 1}. {s['title']}", *([s["text"]] if s.get("text") else []), *s.get("notes", [])])
        out.append({"kind": "text", "in": "~list", "text": words, "x": 180 + across * 560, "y": 40 + n * 130, "w": 560, "h": 110, "size": 18})
    return out


def _compare(sections: list) -> list:
    """One column per version, the same rows in each."""
    out, pics = [], max(len(s.get("pictures", [])) for s in sections)
    for n, s in enumerate(sections):
        x, f = n * 520, f"~f{n}"
        out.append({"kind": "frame", "id": f, "text": s["title"], "x": x, "y": 0, "w": 480, "h": 150 + pics * 360 + max(1, max(len(q.get("notes", [])) for q in sections)) * 180})
        out.append({"kind": "text", "in": f, "text": s.get("text") or s["title"], "x": x + 30, "y": 30, "w": 420, "h": 70, "size": 20})
        out += [{"kind": "picture", "in": f, "picture": p, "x": x + 30, "y": 120 + i * 360, "w": 420, "h": 340} for i, p in enumerate(s.get("pictures", []))]
        out += [{"kind": "note", "in": f, "text": t, "x": x + 30, "y": 120 + pics * 360 + i * 180, "w": 420, "h": 160, "color": "lightblue"} for i, t in enumerate(s.get("notes", []))]
    return out


def board_file(app, a, cancel):
    items, template = list(a.get("items", [])), a.get("template")
    if bool(template) != bool(a.get("sections")):
        raise Refused("A template needs its `sections`, and `sections` need a `template`: reference, map or compare.")
    if any(i.get("id", "").startswith("~") for i in items):
        raise Refused("An item's `id` can't begin with ~.")
    if template:
        items = {"reference": _reference, "map": _map, "compare": _compare}[template](a["sections"]) + items
    if not items:
        raise Refused("Give `items`, or a `template` with `sections`.")
    free = 0
    for i in items:
        if i.get("picture"):
            i["picture"] = str(folders.read_path(i["picture"], PICTURES))
        if i["kind"] not in ("line", "comment") and "x" not in i and "y" not in i:  # without a place: a grid of its own, below nothing
            i["x"], i["y"], free = free % 6 * 360, -400 - free // 6 * 360, free + 1
    name = "".join(c if c.isalnum() else "-" for c in a["name"].lower()).strip("-")[:40] or "board"
    to = folders.write_path(a.get("to"), a.get("overwrite", False), f"{name}.json", (".json",))
    tmp = folders.store() / f"board-{secrets.token_hex(4)}.part"
    tmp.parent.mkdir(parents=True, exist_ok=True)
    try:
        d = _js(app, {"do": "make", "name": a["name"], "items": items, "file": str(tmp), "most": MOST, "place": a.get("place", False)}, cancel)
        f = folders.write(str(to), tmp.read_bytes(), a.get("overwrite", False), endings=(".json",))
    finally:
        tmp.unlink(missing_ok=True)
    out = [f"{f['path']}, {f['bytes']} bytes: a board file with {d['count']} things and {d['pictures']} pictures."]
    if d.get("placed"):
        out.append(f"It is also a new board in Commons now, id {d['placed']}: board_map and board_picture read it, and the owner finds it on Commons' first page. Nobody has a link to it.")
    else:
        out.append((f"NOT put into Commons: {d['why']}. " if a.get("place") else "") + "The owner puts it in on Commons' first page with \"Open a file\"; then it is a new board nobody else has a link to.")
    out.append("If they share it, everybody with the link sees everything on it, comments too.")
    if d["trouble"]:
        out.insert(1, "PROBLEMS: " + "; ".join(line(t, 300) for t in d["trouble"][:10]) + ".")
    return {"text": "\n".join(out), "problems": d["trouble"], "data": {**f, "board": d.get("placed")}}


def _board_now(app, a, r) -> str:
    """The file, opened again, and the new board as Commons' own store reads it."""
    f, id = r["data"], r["data"]["board"]
    d = json.loads(Path(f["path"]).read_text(encoding="utf-8"))
    said = f"{Path(f['path']).name} holds the board {line(d['name'], 80)} with {len(d['objs'])} things and {len(d['pics'])} pictures."
    if not id:
        return said + (" No board was added to Commons." if a.get("place") else "")
    m = _js(app, {"do": "map", "board": id, "part": ""}, None)
    return f"{said} In Commons, board {id}, {line(m['name'], 80)}, holds {len(m['items'])} things."


def health(app) -> list[str]:
    return [f"{f} is not in Commons any more, so not all of its tools can work" for f in
            ("app/page/shared/schema.js", "app/page/js/geo.js", "app/page/js/thing-ink.js", "app/page/js/thing-look.js", "app/page/js/mind.js", "host/store.mjs", "host/boards.mjs", "host/pictures.mjs", "host/home.mjs") if not (app.folder / f).is_file()]


BOARD = text("the board's id, from `boards`", 24, pattern=r"[A-Za-z0-9_-]{6,24}")
PART = text("only this frame, picture or other thing, by its id", 24, pattern=r"[A-Za-z0-9_-]{6,24}")
LOCAL = text("a short name of your own for it, so others can name it", 40)
PLACE = {k: decimal(w, *r) for k, w, r in (("x", "left", (-5e6, 5e6)), ("y", "top, downwards", (-5e6, 5e6)), ("w", "width", (1, 2e5)), ("h", "height", (1, 2e5)))}
ITEM = obj(("kind",), kind=choice("what it is", "note", "text", "shape", "frame", "picture", "line", "comment"), id=LOCAL, text=text("its words; a frame's title; a picture's caption", 6000), **PLACE,
           color=text("note: yellow, orange, red, pink, violet, blue, cyan, teal, green, gray, white, black; shape and frame also softred, softblue ...; or #rrggbb", 20), size=number("letter size; without it notes fill themselves", 4, 400),
           shape=choice("which shape", "rect", "round", "ellipse", "diamond", "triangle", "hexagon", "star", "arrow", "bubble", "cylinder", "cloud", "cross"), picture=path("the picture's file"), **{"in": text("the id of the frame it lies in", 40)},
           **{"from": text("line: the id it starts at", 40)}, to=text("line: the id it ends at", 40), from_x=PLACE["x"], from_y=PLACE["y"], to_x=PLACE["x"], to_y=PLACE["y"], arrow=flag("line: an arrow head at its end, true without it"), on=text("comment: the id it is about", 40))
SECTION = obj(("title",), title=text("its name", 100), text=text("a line or two about it", 1000), pictures=many("its pictures", path("a file"), 20), notes=many("its notes", text("one", 1000), 20))
TOOLS = [
    Tool("board_map", "A board in words and numbers: every note, text, shape, picture, frame, line, table and comment with place, size and colour, and what each drawn circle, arrow or cross is about (which part of which picture, near which note).",
         obj(("board",), board=BOARD, part=PART, kinds=many("only these kinds", choice("a kind", *ORDER), 13), find=text("only things with this word", 100), detail=flag("longer texts"), page=number("which page", 1, 5000)), board_map),
    Tool("board_picture", "A picture (PNG) of a board or a part of it, drawn without opening Commons. Says what it leaves out.",
         obj(("board",), board=BOARD, part=PART, area=many("only this area: left, top, width, height", decimal("a number", -5e6, 5e6), 4, 4), width=number("pixels on the longer side, 1600 without it", 200, 4000), dark=flag("the dark look"),
             comments=flag("open comments as numbers, with their texts in the answer"), to=path("where to save it, .png")), board_picture, changes=False, long=True),
    Tool("board_file", "Makes a NEW board as a file the owner imports in Commons: notes, texts, shapes, frames, pictures, lines, comments, or a template (reference board, map plan, comparison). It can't write into a board that exists: that needs the host's key, which no tool has.",
         obj(("name",), name=text("the board's name", 80), items=many("what stands on it", ITEM, 500), template=choice("lays `sections` out", "reference", "map", "compare"), sections=many("the template's parts", SECTION, 40),
             place=flag("also put it into Commons as a new private board, if Commons isn't running"), to=path("where to save it, .json"), overwrite=flag("replace a file that is there")), board_file, changes=True, long=True, now=_board_now),
]
