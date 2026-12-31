'The texture tools as a session calls them:'
from __future__ import annotations

import hashlib
import json
import re
import shutil
import tempfile
from pathlib import Path

from .. import folders, pics
from ..safe import MEDIA_MEMORY, Refused, choice, flag, line, many, number, obj, path, text
from ..tool import Tool

SECONDS = 170
CLOSED = {"dirs": sorted(folders.CLOSED_DIRS), "files": folders.CLOSED_FILES.pattern}
LOOKS = '{"lists": [{"name": "My textures", "folder": "D:/art/textures"}]}'


def _settings() -> Path:
    return folders.store() / "textures.json"


def _lists(problems: list[str]) -> list[dict]:
    'Details left out.'
    f = _settings()
    try:
        every = json.loads(f.read_bytes().decode("utf-8-sig"))["lists"]
        if not isinstance(every, list):
            raise TypeError
    except FileNotFoundError:
        return []
    except OSError as e:
        problems.append(f"{f.as_posix()} can't be read ({e.strerror}).")
        return []
    except (ValueError, KeyError, TypeError, RecursionError):
        problems.append(f"{f.as_posix()} is damaged. It has to look like {LOOKS}.")
        return []
    out, taken = [], set()
    for x in every[:20]:
        x = x if isinstance(x, dict) else {}
        name = line(x["name"], 40) if isinstance(x.get("name"), str) and x["name"].strip() else f"List {len(out) + 1}"
        if why := folders._too_wide(x.get("folder")):
            problems.append(f"The texture list “{name}” is not used: {why}.")
            continue
        real = folders._real(x["folder"])
        if real.lower() not in taken:
            taken.add(real.lower())
            out.append(_spec(name, real))
    return out


def _spec(name: str, real: str) -> dict:
    return {"name": name, "folder": real, "key": hashlib.sha1(real.lower().encode("utf-8", "replace")).hexdigest()[:16]}


def _asked(a: dict, problems: list[str]) -> dict:
    """What both searches share: which lists, what is never opened, where the numbers are kept."""
    if a.get("folder"):
        real = folders.read_folder(a["folder"])
        every = [_spec(real.name, str(real))]
    else:
        every = _lists(problems)
        if a.get("list"):
            names = ", ".join(x["name"] for x in every)
            every = [x for x in every if x["name"].lower() == a["list"].lower()]
            if not every:
                raise Refused(" ".join([f"There is no texture list “{line(a['list'], 40)}”. There are: {names or 'none'}.", *problems]))
    if not every:
        raise Refused(" ".join([*problems, f"The owner has named no usable texture list. He does it in {_settings().as_posix()}: {LOOKS}. "
                                "Until then, give a `folder` with pictures in your project."]))
    cache = folders.store() / "textures"
    try:
        cache.mkdir(parents=True, exist_ok=True)
    except OSError as e:
        raise Refused(f"{cache.as_posix()} could not be made ({e.strerror}).") from None
    return {**a, "lists": every, "closed": CLOSED, "cache": str(cache)}


def _work(app, tool: str, args: dict, cancel, seconds: int, place=lambda files: []) -> dict:
    """As pics._work, with the texture tools' own worker."""
    staging = Path(tempfile.mkdtemp(prefix="ovtex-"))
    try:
        exe, libs = pics._exe(app)
        said = pics.run([exe, "-I", "-B", str(pics.HERE / "w_textures_worker.py"), libs], staging, seconds, json.dumps({"tool": tool, "args": args, "staging": str(staging)}), cancel,
                        {"OPENBLAS_NUM_THREADS": "1", "OMP_NUM_THREADS": "1"}, memory=MEDIA_MEMORY)
        r = json.loads(said)
        if r.get("refused"):
            raise Refused(r["refused"])
        shown = []
        for f, to in zip(r["files"], place(r["files"])):
            pics._move(f["staged"], to, False)
            shown.append(to.as_posix())
        return {"text": r["text"], "data": {**r["data"], "files": shown}, "images": shown, "problems": r["problems"]}
    finally:
        shutil.rmtree(staging, ignore_errors=True)


def texture_search(app, a, cancel):
    problems: list[str] = []
    place = pics._one_file(a, "textures")
    return pics._with(_work(app, "texture_search", _asked(a, problems), cancel, SECONDS, place), problems)


def texture_similar(app, a, cancel):
    if bool(a.get("id")) + bool(a.get("picture")) != 1:
        raise Refused("Give either the `id` of a listed texture or a `picture` from your folders.")
    problems, a = [], dict(a)
    place = pics._one_file(a, "similar-textures")
    if a.get("picture"):
        a["picture"] = str(folders.read_path(a["picture"], pics.STILL))
    return pics._with(_work(app, "texture_similar", _asked(a, problems), cancel, SECONDS, place), problems)


def texture_used(app, a, cancel):
    problems, tops = [], []
    if not a.get("folders") and not folders.project():
        raise Refused("Name the project folders to search in `folders`.")
    for p in a.get("folders") or [str(folders.project())]:
        try:
            tops.append(str(folders.read_folder(p)))
        except Refused as e:
            problems.append(str(e))
    tops = [t for t in dict.fromkeys(tops) if not any(t != o and folders._under(t, o) for o in tops)]   # one inside another is read once
    if not tops:
        raise Refused(" ".join(problems))
    w = {**a, "ids": [re.search(r"\d+", x)[0] for x in a["ids"]], "folders": tops, "closed": CLOSED}
    return pics._with(_work(app, "texture_used", w, cancel, 100), problems)


CATEGORY = text("only this category; the answer names them all when there is no such one", 60)
KIND = choice("only flipbook sheets, or only single pictures", "sheet", "single")
LIST = text("only this one of the owner's lists", 40)
PLACE = path("instead of the owner's lists: a folder of yours with pictures, or with an index.csv")

TOOLS = [
    Tool("texture_search", "SEE particle textures before you choose one: found by words, on one contact sheet with number, name and id. Says for each how it behaves: soft or hard edge, where it fades, "
         "tiles or not, frames and layout, on black or see-through, average colour, licence and credit. Look at the picture; a name alone says little. A word that is an id finds that texture.",
         obj((), words=text("such as: leaf, or smoke puff; left out: all", 120), category=CATEGORY, kind=KIND, edge=choice("only such edges, as measured", "soft", "hard"), tiles=flag("true: only those that tile"),
             with_picture=flag("false: also those without a picture here, as text; nobody has looked at them"), makers=flag("true: look for the words in the makers' names too"), list=LIST, folder=PLACE,
             page=number("page (1)", 1, 100000), per_page=number("textures on a page (12)", 1, 20), title=pics.TITLE, to=pics.TO, detail=pics.DETAIL), texture_search, long=SECONDS),
    Tool("texture_similar", "Textures that look like a given one, by shape, softness, detail and colour: a contact sheet with the given one first, and how close each is in percent. The first call on a new list "
         "takes a while, because it looks at every picture once.",
         obj((), id=text("the given one: its id in a list", 20, pattern=r"\d{5,20}"), picture=path("or: a picture in your folders"), category=CATEGORY, kind=KIND, count=number("how many (11)", 1, 19), list=LIST, folder=PLACE,
             title=pics.TITLE, to=pics.TO, detail=pics.DETAIL), texture_similar, long=SECONDS),
    Tool("texture_used", "Where a texture is already used: looks for its id in a project's files (.rbxmx, .rbxlx, .model.json, .json, .luau, .lua) and gives file, line and what holds it.",
         obj(("ids",), ids=many("the ids", text("such as 123456789 or rbxassetid://123456789", 40, pattern=r"(?:rbxassetid://)?\d{5,20}"), 20),
             folders=many("project folders; left out: the one you work in", path("a folder"), 5), detail=pics.DETAIL), texture_used, long=100),
]
