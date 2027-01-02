'/api/draw/* and /draw/<file>:'
import json
import logging
import re
import secrets
import threading
import time
import traceback
import unicodedata
from pathlib import Path
from urllib.parse import parse_qsl

from . import doc, exports
from .doc import DRAWING_ID, Refused
from .store import SEND_MAX, _why, clean_name

PAGE = Path(__file__).resolve().parent / "page"
FILES = {**{f"{n}.js": "text/javascript; charset=utf-8" for n in ("model", "strokes", "select", "render", "input", "panels", "frames", "keep", "main", "list")},
         "draw.css": "text/css; charset=utf-8", "panels.css": "text/css; charset=utf-8",
         "list.css": "text/css; charset=utf-8"}
JSON, RAW = "application/json", "application/octet-stream"
SMALL, STATE_MAX = 1 << 20, doc.MAX_JSON + (1 << 20)
NEW_COLOURS = 4096
KEEP_TILES, KEEP_BYTES = 600, 2 * doc.MAX_TILES * doc.TILE_BYTES       # seconds and bytes that opened tiles wait to be fetched
FAULT = "That did not work, and it is Easel's fault. Details are in .pixelhub/app.log."
NEEDED = object()


def _request(message):
    return Refused("request", message)


# ---------------------------------------------------------------- checking what comes in
def _text(v, what, most):
    if type(v) is not str or not v.strip() or len(v) > most or any(unicodedata.category(c) in ("Cc", "Cs") for c in v):
        raise _request(f"{what} is missing or is not a plain text.")
    return v


def _name(v):
    return _text(v, "The name", 300)


def _path(v):
    return _text(v, "The path", 1000)


def _id(v):
    if type(v) is not str or not DRAWING_ID.fullmatch(v):
        raise _request("This is not the id of a drawing.")
    return v


def _flag(v):
    if type(v) is not bool:
        raise _request("This is either true or false.")
    return v


def _dict(v):
    if type(v) is not dict:
        raise _request("A part of this request has the wrong form.")
    return v


def _time(v):
    if type(v) not in (int, float):
        raise _request("A time in this request is not a number.")
    return v


def _any(v):
    return v                                        # whoever gets it checks it


def _or_none(check):
    return lambda v: None if v is None else check(v)


def _whole(lo, hi):
    def check(v):
        if type(v) is not int or not lo <= v <= hi:
            raise _request(f"A number in this request is not a whole number from {lo} to {hi:,}.")
        return v
    return check


def _digits(lo, hi):
    """A whole number that came as text, in a query."""
    def check(v):
        if not re.fullmatch(r"[0-9]{1,12}", v):
            raise _request(f"A number in this request is not a whole number from {lo} to {hi:,}.")
        return _whole(lo, hi)(int(v))
    return check


def _stamp(v):
    """The stamp of a file as save() gave it. mtime may have lost its last digits: JavaScript can't hold them, and only sha256 is compared."""
    _dict(v)
    if set(v) != {"size", "mtime", "sha256"} or type(v["size"]) is not int or type(v["mtime"]) not in (int, float) \
            or type(v["sha256"]) is not str or not re.fullmatch(r"[0-9a-f]{64}", v["sha256"]):
        raise _request("The stamp of the file has the wrong form.")
    return v


def _colours(v):
    if type(v) is not list or len(v) > NEW_COLOURS or not all(
            type(c) is list and len(c) == 3 and all(type(x) is int and 0 <= x <= 255 for x in c) for c in v):
        raise _request(f"A palette is a list of up to {NEW_COLOURS:,} colours, each three whole numbers from 0 to 255.")
    return list(dict.fromkeys(map(tuple, v)))


def _take(given, **wanted):
    """The fields of a request. wanted: name=check (needed) or name=(check, what it is when it is not there). Others are refused."""
    strange = sorted(set(given) - set(wanted))
    if strange:
        raise _request(f"This request has a field nobody knows: {strange[0][:40]!r}.")
    out = {}
    for k, v in wanted.items():
        check, default = v if type(v) is tuple else (v, NEEDED)
        if k in given:
            out[k] = check(given[k])
        elif default is NEEDED:
            raise _request(f"{k} is missing in this request.")
        else:
            out[k] = default
    return out


def _number(s):
    if len(s) > 25:                                 # a stamp's mtime has 19 digits; Python 3.10 needs minutes for a million
        raise ValueError("a number is too long")
    return int(s)


def _fraction(s):
    v = float(s)
    if abs(v) == float("inf"):                      # 1e999: it could not be written into a file again
        raise ValueError("a number is too large")
    return v


def _not_a_number(s):
    raise ValueError(f"{s} is not a number")


def _body(raw):
    try:
        v = json.loads(raw.decode("utf-8"), parse_int=_number, parse_float=_fraction, parse_constant=_not_a_number)
    except (UnicodeDecodeError, ValueError, RecursionError) as e:
        raise _request("This request can't be read.") from e
    return _dict(v)


def _query(q):
    """The query as {name: text}. q: the part of the address after the ?, or such a dict."""
    if isinstance(q, dict):
        return q
    try:
        pairs = parse_qsl(q or "", keep_blank_values=True, strict_parsing=bool(q), errors="strict", max_num_fields=20)
    except ValueError as e:
        raise _request("The address of this request can't be read.") from e
    if len(dict(pairs)) != len(pairs):
        raise _request("The address of this request names a field twice.")
    return dict(pairs)


# ---------------------------------------------------------------- opened drawings
_waiting, _guard = {}, threading.Lock()             # {key: (tiles, when)}: opened, and not fetched yet


def _wait(tiles):
    if not len(tiles):
        return ""
    key, now = secrets.token_hex(16), time.monotonic()
    with _guard:
        for k in [k for k, (_, at) in _waiting.items() if now - at > KEEP_TILES]:
            del _waiting[k]
        while _waiting and sum(t.nbytes for t, _ in _waiting.values()) + tiles.nbytes > KEEP_BYTES:
            del _waiting[next(iter(_waiting))]      # the oldest
        _waiting[key] = tiles, now
    return key


def _get_tiles(store, q, body):
    a = _take(q, key=_name, first=_digits(1, doc.MAX_TILES))
    with _guard:
        tiles = _waiting.get(a["key"], (None,))[0]
        if tiles is None:
            raise Refused("missing", "This drawing has to be opened again.")
        if a["first"] > len(tiles):
            raise _request("There is no such part of this drawing.")
        end = a["first"] - 1 + SEND_MAX // doc.TILE_BYTES
        if end >= len(tiles):
            del _waiting[a["key"]]
    return 200, RAW, tiles[a["first"] - 1:end].tobytes()


def _opened(d, name, path=None, stamp=None, copy="", **more):
    """more: inside (the file is in drawings/), after (what the next state goes on from) and by (who kept it) when there is something to say."""
    document, tiles = doc.pack(d)
    return {"document": document, "tiles": len(tiles), "key": _wait(tiles), "name": name, "path": path, "stamp": stamp, "copy": copy, "notes": d.notes,
            "inside": False, "after": None, "by": None, **more}


def _free(store, base=None):
    """A name no drawing has, waiting ones included: "base", "base 2" ..., or "Drawing 4". One that can't be a file name becomes a number."""
    with store.lock():
        taken = {u["name"].casefold() for u in store.unsaved()}
    first = 1 if base is None else 0
    try:
        name = store.free_name(base or "Drawing", first)
    except Refused:
        base, first = None, 1
        name = store.free_name()
    while name.casefold() in taken:
        first = max(2, first + 1)
        name = store.free_name(base or "Drawing", first)
    return name


def _fit(store, name):
    """This name, or "Drawing 4" when it is one that Easel can't give: only the file it came from could have it."""
    try:
        clean_name(name)
    except Refused:
        return _free(store)
    return name


def chosen(store, path):
    'Details left out.'
    return store.choose(path)


def _file(store, path, reading=False):
    p = store.asked(path, reading)
    if not p.is_file():                             # CON and the like are no files either: reading them would never end
        raise Refused("missing", f"{p.name} is not there any more.", path=str(p))
    return p


def _drawing_of(store, did, page=None, path=None):
    """A drawing as it is now. page: what this window has sent last, and nothing else. path: this file, or the unsaved work that belongs to
    it. With the id alone: the unsaved work, else a file with this id. One with holes does not go out."""
    with store.lock():
        p = store.asked(path) if path else None
        try:
            o = store.open_unsaved(did, page)
        except Refused as e:
            if page or e.code != "missing":
                raise
            o = None
        if o and (p is None or o["path"] and store.same(o["path"], p)):
            d = o["drawing"]
        else:
            p = p or next((c["path"] for c in store.list() if c.get("id") == did), None)
            if p is None:
                raise Refused("missing", "This drawing was never kept. Please save it first.", id=did)
            d = doc.read(_file(store, p))
    if d.damaged:
        raise Refused("damaged", "Parts of this drawing are damaged on the disk. Open it and look at it first.", damaged=d.damaged)
    return d


def _damage(d):
    return f"{len(d.damaged)} pictures of it are damaged and partly empty. This is a copy; what is on the disk stays as it is."


# ---------------------------------------------------------------- the routes
def _list(store, q, b):
    _take(q)
    with store.lock():
        return {"drawings": store.list(), "unsaved": store.unsaved()}


def _preview(store, q, b):
    path = _take(q, path=_path)["path"]
    if Path(path).suffix.lower() != ".easel":
        raise _request("Only drawings have a preview.")
    with store.lock():
        png = doc.peek(_file(store, path))["preview"]
    if not png or not png.startswith(b"\x89PNG\r\n\x1a\n") or not all(0 < int.from_bytes(png[k:k + 4], "big") <= doc.MAX_SIDE for k in (16, 20)):
        raise Refused("missing", "This drawing has no preview.")
    return 200, "image/png", png


def _kept(store, q, b):
    with store.lock():
        return store.kept(_take(q, id=_id)["id"])


def _stand(store, q, b):
    """Asked every 2 seconds, so without the lock: store.stand() waits by itself when a save swaps the file."""
    path = _take(q, path=_path)["path"]
    if Path(path).suffix.lower() != ".easel":
        raise _request("Only drawings can be watched.")
    return store.stand(_file(store, path))


def _new(store, q, b):
    a = _take(b, w=_whole(1, doc.MAX_SIDE), h=_whole(1, doc.MAX_SIDE), name=(_or_none(_name), None), palette=(_colours, []))
    if a["name"]:
        clean_name(a["name"])
    return _opened(doc.new_drawing(a["w"], a["h"], a["palette"]), _free(store, a["name"]))


def _open(store, q, b):
    if "path" in b:
        a = _take(b, path=_path, frame=(_any, None), reduce=(_any, None))
        p = _file(store, a["path"], reading=True)
        if p.suffix.lower() != ".easel":
            return _opened(exports.open_file(p, p.name, frame=a["frame"], reduce=a["reduce"]), _free(store, p.stem))
        if a["frame"] is not None or a["reduce"] is not None:
            raise _request("A drawing is opened as it is.")
        with store.lock():
            o = store.open(p)
        return _opened(o["drawing"], p.stem if o["path"] else _free(store, f"{p.stem[:50]} copy"), o["path"], o["stamp"], o["copy"],
                       inside=bool(o["path"]) and store.inside(o["path"]))
    if "unsaved" in b:
        did = _take(b, unsaved=_id)["unsaved"]
        with store.lock():
            o = store.open_unsaved(did)
        d = o["drawing"]
        if not d.damaged:
            try:
                if o["path"]:
                    store.asked(o["path"])
            except (Refused, OSError):              # chosen in an earlier run, or its disk is gone: the work itself is whole
                d.notes.append(f"Its file {Path(o['path']).name} can't be used now. Save puts the drawing into drawings/.")
                return _opened(d, _fit(store, o["name"]), after=o["after"], by=o["by"])
            return _opened(d, o["name"], o["path"], o["stamp"], inside=bool(o["path"]) and store.inside(o["path"]), after=o["after"], by=o["by"])
        d.id = doc.new_id()                         # sent on under its own id, it would push out what is left on the disk
        return _opened(d, _free(store, f"{o['name'][:50]} copy"), copy=_damage(d))
    if "id" in b:
        a = _take(b, id=_id, copy=_name)
        with store.lock():
            name = next((c["name"] for c in store.list() if c.get("id") == a["id"]), "Drawing")
            d = store.open_copy(a["id"], a["copy"])
        return _opened(d, _free(store, f"{name[:50]} copy"), copy=_damage(d) if d.damaged else "This is an earlier version, opened as a copy.")
    c = _take(_take(b, copy=_dict)["copy"], folder=_name, round=(_or_none(_any), None), tag=(_any, ""), name=(_or_none(_name), None))
    d = exports.copy_of(store, store.root, c["folder"], c["round"], c["tag"], name=c["name"])
    return _opened(d, _free(store, f"{(c['name'] or c['folder'])[:50]} copy"))


def _import(store, q, b):
    a = _take(q, name=(_name, "Picture"), frame_w=(_digits(1, doc.MAX_SIDE), None), frame_h=(_digits(1, doc.MAX_SIDE), None), reduce=(_digits(2, 256), None))
    name = re.split(r"[/\\]", a["name"])[-1] or "Picture"
    stem = Path(name).stem
    if (a["frame_w"] is None) != (a["frame_h"] is None):
        raise _request("A frame size has a width and a height.")
    frame = None if a["frame_w"] is None else (a["frame_w"], a["frame_h"])
    if b[:4] != b"PK\3\4":
        return _opened(exports.open_file(b, name, frame=frame, reduce=a["reduce"]), _free(store, stem))
    if frame or a["reduce"]:
        raise _request("A drawing is opened as it is.")
    d = doc.from_bytes(b)
    d.id = doc.new_id()
    return _opened(d, _free(store, f"{stem[:50]} copy"), copy=_damage(d) if d.damaged else "This is a copy; the file itself stays as it is.")


def _begin(store, q, b):
    a = _take(b, id=_id, page=(_id, None), after=(_or_none(_time), None))
    return {"gen": store.begin_unsaved(a["id"], a["page"], a["after"])}


def _put_tiles(store, q, b):
    a = _take(q, id=_id, gen=_digits(1, 10**9 - 1), first=_digits(1, 10**8 - 1), page=(_id, None))
    return store.put_tiles(a["id"], a["gen"], a["first"], b, page=a["page"])


def _put_state(store, q, b):
    a = _take(b, id=_id, gen=_whole(1, 10**9 - 1), document=_dict, name=_name, target=(_or_none(_path), None), stamp=(_or_none(_stamp), None), saved=(_flag, False),
              page=(_id, None), after=(_or_none(_time), None))
    return store.put_state(a["id"], a["gen"], a["document"], name=a["name"], target=a["target"], stamp=a["stamp"], saved=a["saved"], page=a["page"], after=a["after"])


def _save(store, q, b):
    a = _take(b, id=_id, to=(_or_none(_path), None), replace=(_flag, False), page=(_id, None))
    if a["to"] is not None and Path(a["to"]).suffix.lower() != ".easel":
        raise _request("A drawing is saved as a file that ends in .easel.")
    r = store.save_unsaved(a["id"], a["to"], a["replace"], a["page"])
    return {**r, "name": Path(r["path"]).stem, "inside": store.inside(r["path"])}


def _mine(b):
    a = _take(b, id=_id, page=(_id, None), after=(_or_none(_time), None))
    return {"did": a["id"], "page": a["page"], "after": a["after"]}


def _finish(store, q, b):
    store.finish_unsaved(**_mine(b))
    return {"ok": True}


def _forget(store, q, b):
    return {"entry": store.forget_unsaved(**_mine(b))}


def _rename(store, q, b):
    a = _take(b, path=_path, name=_name)
    p = store.rename(a["path"], a["name"])
    return {"path": p, "name": Path(p).stem}


def _duplicate(store, q, b):
    r = store.duplicate(_take(b, path=_path)["path"])
    return {**r, "name": Path(r["path"]).stem}


def _delete(store, q, b):
    return {"entry": store.delete(_take(b, path=_path)["path"])}


def _restore(store, q, b):
    entry = _take(b, entry=_name)["entry"]
    with store.lock():
        path = store.restore(entry)
        left = any(x["entry"] == entry for x in store.trash())
    return {"path": path, "note": "Unsaved work that was deleted with it stays in the Bin, because this drawing has newer unsaved work by now." if left else ""}


def _copies(store, q, b):
    a = _take(q, id=_id, path=(_path, None))
    return {"copies": store.copies(a["id"], a["path"] and store.asked(a["path"]))}


def _trash(store, q, b):
    _take(q)
    return {"trash": store.trash()}


def _export(store, q, b):
    options = {"scale": 1, "tag": None, "layer": None, "frame": 0, "frames": None, "layout": "grid", "columns": None, "trim": False, "padding": 0, "replace": False}
    a = _take(b, id=_id, kind=_name, to=_path, page=(_id, None), **{k: (_any, v) for k, v in options.items()})
    store.asked(a["to"])
    return {"paths": exports.export(store, _drawing_of(store, a.pop("id"), a.pop("page")), a.pop("kind"), a.pop("to"), page=True, **a)}


def _send(store, q, b):
    a = _take(b, id=_id, name=_name, page=(_id, None), path=(_or_none(_path), None))
    return exports.send_to_review(store, _drawing_of(store, a["id"], a["page"], a["path"]), a["name"] if re.search(r"\w", a["name"]) else "Drawing")     # \u2665.easel was named in Windows


GET = {"list": _list, "preview": _preview, "kept": _kept, "stand": _stand, "tiles": _get_tiles, "copies": _copies, "trash": _trash}
POST = {"new": _new, "open": _open, "import": _import, "begin": _begin, "tiles": _put_tiles, "state": _put_state, "save": _save, "finish": _finish, "forget": _forget,
        "rename": _rename, "duplicate": _duplicate, "delete": _delete, "restore": _restore, "export": _export, "send": _send}
BYTES = {"import": exports.MAX_FILE, "tiles": SEND_MAX}        # these get raw bytes; all others JSON


def most_bytes(path):
    """The largest body Easel's handler should read for this path. What is longer is refused without being read."""
    what = path[len("/api/draw/"):]
    return BYTES.get(what) or (STATE_MAX if what == "state" else SMALL)


def _answer(status, v):
    return status, JSON, json.dumps(v).encode("ascii")


def _error(status, code, message):
    return _answer(status, {"error": {"error": message, "code": code}})


def handle(store, method, path, query, headers, body, log=None):
    """(status, content type, bytes), or None when the path is not ours. query: what stands after the ?. log(text): where the trace of
    a fault goes, Easel's app.log; without it, Python's own log."""
    method = "GET" if method == "HEAD" else method
    if path.startswith("/draw/"):
        name = path[len("/draw/"):]
        if method != "GET":
            return _error(405, "request", "This is only read.")
        if name not in FILES or not (PAGE / name).is_file():
            return _error(404, "missing", "There is no such file.")
        return 200, FILES[name], (PAGE / name).read_bytes()
    if not path.startswith("/api/draw/"):
        return None
    what = path[len("/api/draw/"):]
    route = {"GET": GET, "POST": POST}.get(method, {}).get(what)
    if route is None:
        return _error(405, "request", "This is asked for in another way.") if what in GET or what in POST else _error(404, "request", "Easel does not know this request.")
    try:
        body = body or b""
        if len(body) > most_bytes(path):
            raise Refused("huge", "This is more than Easel takes at once.", most=most_bytes(path))
        q = _query(query)
        if method == "POST" and what not in BYTES:
            _take(q)
            body = _body(body)
        v = route(store, q, body)
        return v if type(v) is tuple else _answer(200, v)
    except Refused as e:
        return _answer(409, {"error": e.public()})
    except FileNotFoundError:
        return _answer(409, {"error": Refused("missing", "This file or folder is not there any more.").public()})
    except OSError as e:                            # the disk or another program refused; written down all the same
        _write_down(log, path)
        return _answer(409, {"error": Refused("disk", f"That did not work: {_why(e)}.").public()})
    except Exception:
        _write_down(log, path)
        return _error(500, "fault", FAULT)


def _write_down(log, path):
    (log or logging.getLogger("easeldraw").error)(f"{path} failed\n{traceback.format_exc()}")
