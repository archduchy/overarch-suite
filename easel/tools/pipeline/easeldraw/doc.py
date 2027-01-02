'The `.easel` file:'
import io
import json
import re
import unicodedata
import uuid
import zipfile
import zlib
from dataclasses import dataclass, field
from pathlib import Path

import numpy as np
from PIL import Image

FORMAT, VERSION, MIME = "easel-drawing", 1, b"application/x-easel-drawing"
TILE, TILE_BYTES, TILES_PER_ENTRY = 64, 8192, 256
MAX_SIDE, MAX_FRAMES, MAX_LAYERS, MAX_COLOURS = 1024, 240, 32, 65535
MAX_TILES = (256 << 20) // TILE_BYTES               # 32,768 different tiles, 256 MB
MAX_JSON, MAX_UNPACKED, MAX_ENTRIES = 16 << 20, 320 << 20, 200
MAX_PIXELS = 60_000_000                             # one opened picture, all its frames together
MAX_TEXT, MAX_RAMPS, MAX_RAMP, MAX_MS = 80, 64, 64, 10_000
MAX_DIRECTORY = MAX_ENTRIES * 400                   # bytes of the ZIP's own list; ours needs about 70 an entry
MAX_DEEP = 20                                       # unknown fields: lists in lists
PATTERN = (80, 80, 90)
PLAYS, MIRRORS = ("forward", "backward", "pingpong"), ("off", "x", "y", "both")
NEWER = "This drawing was made with a newer Easel."
TILE_NAME = re.compile(r"tiles/(\d{4})\.bin")
LOCAL_ID = re.compile(r"[A-Za-z0-9_-]{1,40}")
DRAWING_ID = re.compile(r"[0-9a-f]{32}")
KNOWN = {"format", "version", "id", "size", "colours", "palette", "ramps", "layers", "frames", "tags", "cels", "mirror",
         "grid", "copiedFrom", "savedAt", "easelVersion"}


class Refused(Exception):
    'Not done, and why.'

    def __init__(self, code, message, **more):
        super().__init__(message)
        self.code, self.message, self.more = code, message, more

    def public(self):
        return {"error": self.message, "code": self.code, **self.more}


def _bad(what):
    return Refused("damaged", f"This file is not a drawing Easel can open: {what}.")


@dataclass
class Drawing:
    id: str
    w: int
    h: int
    colours: list                                   # [[r, g, b, a]], number 0 is always [0, 0, 0, 0]
    palette: list                                   # numbers, the first is always 0
    layers: list                                    # [{id, name, show, lock, lockAlpha}], the lowest first
    frames: list                                    # [{id, ms}]
    cels: dict                                      # {layer id: {frame id: int32 array of tile numbers, row by row}}
    tiles: np.ndarray                               # (n, 64, 64) uint16; tile number k is tiles[k - 1], 0 is empty
    ramps: list = field(default_factory=list)
    tags: list = field(default_factory=list)
    mirror: dict = None
    grid: dict = None
    copied_from: dict = None
    saved_at: str = ""
    easel_version: str = ""
    extra: dict = field(default_factory=dict)       # unknown fields of the document, kept and written back
    damaged: list = field(default_factory=list)     # [{"layer": name, "frame": number from 1}] with tiles lost on the disk
    notes: list = field(default_factory=list)
    read_version: int = VERSION                     # the format version of the file it came from

    def __post_init__(self):
        self.mirror = self.mirror or {"on": "off", "x": self.w - 1, "y": self.h - 1}
        self.grid = self.grid or {"show": False, "size": 16}

    @property
    def tw(self):
        return -(-self.w // TILE)

    @property
    def th(self):
        return -(-self.h // TILE)


# ---------------------------------------------------------------- small checks
def new_id():
    return uuid.uuid4().hex


def _whole(v, lo, hi, what):
    if type(v) is not int or not lo <= v <= hi:
        raise _bad(f"{what} is not a whole number from {lo} to {hi}")
    return v


def _flag(v, what):
    if type(v) is not bool:
        raise _bad(f"{what} is not true or false")
    return v


def _list(v, lo, hi, what):
    if type(v) is not list or not lo <= len(v) <= hi:
        raise _bad(f"{what} is not a list of {lo} to {hi} entries")
    return v


def _dict(v, what):
    if type(v) is not dict:
        raise _bad(f"{what} is missing or has the wrong form")
    return v


def _one_of(v, choices, what):
    if type(v) is not str or v not in choices:
        raise _bad(f"{what} is not one of {', '.join(choices)}")
    return v


def text(v, what="a text", most=MAX_TEXT):
    """A name as it may be stored: no control characters, no halves of a character, not too long."""
    if type(v) is not str or len(v) > most or any(unicodedata.category(c) in ("Cc", "Cs") for c in v):
        raise _bad(f"{what} is not a plain text of at most {most} characters")
    return v


def _local_id(v, seen, what):
    if type(v) is not str or not LOCAL_ID.fullmatch(v) or v in seen:
        raise _bad(f"{what} has no id of its own")
    seen.add(v)
    return v


def _plain(v, deep=0):
    """An unknown field is kept as it is, as long as it can be written back."""
    if deep > MAX_DEEP:
        raise _bad("a field is nested too deep")
    if type(v) is dict:
        for x in v.values():
            _plain(x, deep + 1)
    elif type(v) is list:
        for x in v:
            _plain(x, deep + 1)
    return v


def _rest(d, known):
    return {k: _plain(v) for k, v in d.items() if k not in known}


# ---------------------------------------------------------------- the document
def _up_to_date(d):
    """Bring an older document up to VERSION, in memory. Returns (document, the version it had)."""
    was = d.get("version")
    if type(was) is not int or was < 1:
        raise _bad("its version number is missing")
    if was > VERSION:
        raise Refused("newer", NEWER, version=was)
    return d, was                                   # version 1 is the first one: no steps yet


def check(d, tile_count):
    """A document as it came out of a file or from the page -> a Drawing without tiles. Raises Refused."""
    _dict(d, "the document")
    if d.get("format") != FORMAT:
        raise Refused("not-easel", "This file is not an Easel drawing.")
    d, was = _up_to_date(d)
    if type(d.get("id")) is not str or not DRAWING_ID.fullmatch(d["id"]):
        raise _bad("its id is missing")
    size = _list(d.get("size"), 2, 2, "the size")
    if any(type(v) is int and v > MAX_SIDE for v in size):
        raise Refused("size", f"Easel draws up to {MAX_SIDE} x {MAX_SIDE}.", size=size)
    w, h = (_whole(v, 1, MAX_SIDE, "the size") for v in size)
    places = -(-w // TILE) * -(-h // TILE)

    colours = _list(d.get("colours"), 1, MAX_COLOURS, "the colour table")
    for k, c in enumerate(colours):
        _list(c, 4, 4, f"colour {k}")
        for v in c:
            _whole(v, 0, 255, f"colour {k}")
        if (c[3] == 0) != (k == 0) or k == 0 and any(c):
            raise _bad(f"colour {k} is transparent in the wrong place")
    n = len(colours)

    def numbers(v, lo, hi, least, what):
        _list(v, lo, hi, what)
        for x in v:
            _whole(x, least, n - 1, what)
        if len(set(v)) != len(v):
            raise _bad(f"{what} holds a colour twice")
        return v

    palette = numbers(d.get("palette"), 1, MAX_COLOURS, 0, "the palette")
    if palette[0] != 0:
        raise _bad("the palette does not begin with transparent")
    ramps = [numbers(r, 2, MAX_RAMP, 1, "a ramp") for r in _list(d.get("ramps", []), 0, MAX_RAMPS, "the ramps")]

    layers, seen = [], set()
    for x in _list(d.get("layers"), 1, MAX_LAYERS, "the layers"):
        _dict(x, "a layer")
        layers.append({"id": _local_id(x.get("id"), seen, "a layer"), "name": text(x.get("name"), "a layer's name"),
                       **{k: _flag(x.get(k, k == "show"), f"a layer's {k}") for k in ("show", "lock", "lockAlpha")},
                       **_rest(x, {"id", "name", "show", "lock", "lockAlpha"})})
    frames, fseen = [], set()
    for x in _list(d.get("frames"), 1, MAX_FRAMES, "the frames"):
        _dict(x, "a frame")
        frames.append({"id": _local_id(x.get("id"), fseen, "a frame"), "ms": _whole(x.get("ms"), 1, MAX_MS, "a frame's time"), **_rest(x, {"id", "ms"})})
    tags, last = [], -1
    for x in _list(d.get("tags", []), 0, MAX_FRAMES, "the tags"):
        _dict(x, "a tag")
        t = {"name": text(x.get("name"), "a tag's name"), "colour": _whole(x.get("colour"), 0, 7, "a tag's colour"),
             "from": _whole(x.get("from"), 0, len(frames) - 1, "a tag's first frame"), "to": _whole(x.get("to"), 0, len(frames) - 1, "a tag's last frame"),
             "play": _one_of(x.get("play"), PLAYS, "how a tag plays"), **_rest(x, {"name", "colour", "from", "to", "play"})}
        tags.append(t)
    tags.sort(key=lambda t: t["from"])
    for t in tags:
        if t["from"] <= last or t["to"] < t["from"]:
            raise _bad("two tags overlap or a tag ends before it begins")
        last = t["to"]

    cels = {}
    for lid, row in _dict(d.get("cels"), "the list of pictures").items():
        if lid not in seen:
            raise _bad("a picture belongs to no layer")
        cels[lid] = {}
        for fid, nums in _dict(row, "a layer's pictures").items():
            if fid not in fseen:
                raise _bad("a picture belongs to no frame")
            _list(nums, places, places, "a picture")
            if not all(type(v) is int and 0 <= v <= tile_count for v in nums):
                raise _bad("a picture names a tile that does not exist")
            if any(nums):
                cels[lid][fid] = np.array(nums, np.int32)

    m, g = d.get("mirror"), d.get("grid")
    if m is not None:
        _dict(m, "the mirror")
        m = {"on": _one_of(m.get("on"), MIRRORS, "the mirror"), "x": _whole(m.get("x"), 0, 2 * (w - 1), "the mirror's place"),
             "y": _whole(m.get("y"), 0, 2 * (h - 1), "the mirror's place")}
    if g is not None:
        _dict(g, "the grid")
        g = {"show": _flag(g.get("show"), "the grid"), "size": _whole(g.get("size"), 1, MAX_SIDE, "the grid's size")}
    src = d.get("copiedFrom")
    if src is not None:
        _dict(src, "where it was copied from")
        src = {k: text(src.get(k, ""), "where it was copied from", 260) for k in ("folder", "round", "tag")}
    return Drawing(id=d["id"], w=w, h=h, colours=colours, palette=palette, ramps=ramps, layers=layers, frames=frames, tags=tags, cels=cels,
                   tiles=np.zeros((0, TILE, TILE), np.uint16), mirror=m, grid=g, copied_from=src, saved_at=text(d.get("savedAt", ""), "the time"),
                   easel_version=text(d.get("easelVersion", ""), "the version"), extra=_rest(d, KNOWN), read_version=was)


def unpack(document, tiles, lost=()):
    """document (a dict) and its tiles ((n, 64, 64) uint16) -> a checked Drawing. lost: tile numbers that could not be read."""
    d = check(document, len(tiles))
    if len(tiles) > MAX_TILES:
        raise Refused("tiles", "This drawing needs more than 256 MB of pictures.", tiles=len(tiles))
    if len(tiles) and int(tiles.max()) >= len(d.colours):
        raise _bad("a pixel has a colour that is not in the table")
    d.tiles = tiles
    if lost:
        gone = np.zeros(len(tiles) + 1, bool)
        gone[list(lost)] = True
        for f, fr in enumerate(d.frames, 1):
            for la in d.layers:
                nums = d.cels.get(la["id"], {}).get(fr["id"])
                if nums is not None and gone[nums].any():
                    nums[gone[nums]] = 0
                    d.damaged.append({"layer": la["name"], "frame": f})
    _trim(d)
    return d


def _trim(d):
    """Pixels beyond the canvas inside the tiles of the right and the lower edge are made empty."""
    grid = np.arange(d.tw * d.th).reshape(d.th, d.tw)
    right, low = d.w % TILE, d.h % TILE
    edges = []
    if right:
        edges.append((grid[:d.th - 1 if low else d.th, -1], slice(0, 0), slice(right, TILE)))
    if low:
        edges.append((grid[-1, :d.tw - 1 if right else d.tw], slice(low, TILE), slice(0, 0)))
    if right and low:
        edges.append((grid[-1:, -1], slice(low, TILE), slice(right, TILE)))
    all_cels = [c for row in d.cels.values() for c in row.values()]
    for places, rows, cols in edges:
        used = np.unique(np.concatenate([c[places] for c in all_cels])) if all_cels else np.zeros(0, np.int32)
        used = used[used > 0]
        if not len(used):
            continue
        part = d.tiles[used - 1]
        over = part[:, rows, :].any(axis=(1, 2)) | part[:, :, cols].any(axis=(1, 2))
        if not over.any():
            continue
        fixed = part[over]
        fixed[:, rows, :] = 0
        fixed[:, :, cols] = 0
        to = {int(k): len(d.tiles) + j + 1 for j, k in enumerate(used[over])}
        d.tiles = np.concatenate([d.tiles, fixed])
        for c in all_cels:
            for p in places:
                c[p] = to.get(int(c[p]), c[p])
        d.notes = ["Pixels beyond the edge of the canvas were left out."]


def pack(d):
    """A Drawing -> (document as a dict, tiles): equal tiles once, empty ones as 0, unused ones gone, numbered in order of use."""
    order = [(la["id"], fr["id"]) for la in d.layers for fr in d.frames if fr["id"] in d.cels.get(la["id"], {})]
    n = len(d.tiles)
    to, keep = np.zeros(n + 1, np.int32), []
    if order:
        nums = np.concatenate([d.cels[a][b] for a, b in order])
        used, first = np.unique(nums, return_index=True)
        used = used[np.argsort(first)]
        used = used[used > 0]
        full = d.tiles[used - 1].any(axis=(1, 2)) if len(used) else []
        seen = {}
        for k in used[full]:
            raw = d.tiles[k - 1].tobytes()
            at = seen.get(raw)
            if at is None:
                keep.append(k - 1)
                at = seen[raw] = len(keep)
            to[k] = at
    tiles = d.tiles[keep].astype("<u2", copy=False) if keep else np.zeros((0, TILE, TILE), "<u2")
    if len(tiles) > MAX_TILES:
        raise Refused("tiles", "This drawing needs more than 256 MB of pictures.", tiles=len(tiles))
    cels = {}
    for a, b in order:
        nums = to[d.cels[a][b]]
        if nums.any():
            cels.setdefault(a, {})[b] = nums.tolist()
    return {**d.extra, "format": FORMAT, "version": VERSION, "id": d.id, "size": [d.w, d.h], "colours": d.colours, "palette": d.palette,
            "ramps": d.ramps, "layers": d.layers, "frames": d.frames, "tags": d.tags, "cels": cels, "mirror": d.mirror, "grid": d.grid,
            "copiedFrom": d.copied_from, "savedAt": d.saved_at, "easelVersion": d.easel_version}, tiles


def same(a, b):
    """True when two drawings hold exactly the same, however their tiles are numbered."""
    (da, ta), (db, tb) = pack(a), pack(b)
    return da == db and np.array_equal(ta, tb)


# ---------------------------------------------------------------- the file
def to_bytes(d):
    """The whole `.easel` file, read again and compared before it is given out. The same drawing always gives the same bytes."""
    document, tiles = pack(d)
    check(document, len(tiles))                     # never write what could not be opened again
    raw = json.dumps(document, separators=(",", ":"), allow_nan=False).encode("ascii")
    if len(raw) > MAX_JSON:
        raise Refused("document", "This drawing has too many layers and frames to be saved.", bytes=len(raw))
    out = io.BytesIO()
    with zipfile.ZipFile(out, "w") as z:
        def put(name, data, how=zipfile.ZIP_DEFLATED, level=6):
            z.writestr(zipfile.ZipInfo(name, (1980, 1, 1, 0, 0, 0)), data, how, level)
        put("mimetype", MIME, zipfile.ZIP_STORED)
        put("document.json", raw)
        for k in range(0, len(tiles), TILES_PER_ENTRY):
            put(f"tiles/{k // TILES_PER_ENTRY:04d}.bin", tiles[k:k + TILES_PER_ENTRY].tobytes(), level=1)
        put("preview.png", png(compose(d, 0)), zipfile.ZIP_STORED)
    data = out.getvalue()
    if _open(data)[1] != document or not np.array_equal(from_bytes(data).tiles, tiles):
        raise Refused("disk", "The drawing did not read back the same, so it was not saved.")
    return data


def png(rgba):
    memory = io.BytesIO()
    Image.fromarray(rgba).save(memory, "PNG")
    return memory.getvalue()


def _number(s):
    if len(s) > 15:                                 # Python 3.10 needs minutes for a number of a million digits
        raise _bad("a number is too long")
    return int(s)


def _fraction(s):
    v = float(s) if len(s) <= 40 else float("inf")
    if v in (float("inf"), float("-inf")):
        raise _bad("a number is too long")
    return v


def _no_number(s):
    raise _bad(f"{s} is not a number")


def _json(raw):
    try:
        return json.loads(raw.decode("utf-8"), parse_int=_number, parse_float=_fraction, parse_constant=_no_number)
    except (UnicodeDecodeError, ValueError, RecursionError) as e:
        raise _bad("its description can't be read") from e


class _Archive:
    """The ZIP of a drawing, opened with its limits. Only the names of the format are ever read, and nothing goes to the disk."""

    def __init__(self, data):
        end = data[-22:]
        # Our files have no comment and no ZIP64 part. So the list zipfile will read is the one measured here.
        if len(end) < 22 or end[:4] != b"PK\5\6" or end[20:] != b"\0\0":
            raise _bad("it is not complete")
        if data[-42:-38] == b"PK\6\7" or int.from_bytes(end[10:12], "little") > MAX_ENTRIES or int.from_bytes(end[12:16], "little") > MAX_DIRECTORY:
            raise _bad("it has too many entries")
        try:
            self.z = zipfile.ZipFile(io.BytesIO(data))
            infos = self.z.infolist()
        except (zipfile.BadZipFile, NotImplementedError, UnicodeDecodeError, ValueError, OSError) as e:
            raise _bad("its list of contents is damaged") from e
        if len(infos) > MAX_ENTRIES:
            raise _bad("it has too many entries")
        if sum(i.file_size for i in infos) > MAX_UNPACKED:
            raise Refused("huge", "This file unpacks to more than any drawing needs.", bytes=sum(i.file_size for i in infos))
        self.infos = {}
        for i in infos:
            if i.filename in self.infos:
                raise _bad("it holds a name twice")
            self.infos[i.filename] = i

    def read(self, name, most):
        """One entry, or Refused. A damaged one raises zipfile.BadZipFile or zlib.error."""
        i = self.infos.get(name)
        if i is None:
            raise _bad(f"{name} is missing")
        if i.flag_bits & 0x2041 or i.compress_type not in (zipfile.ZIP_STORED, zipfile.ZIP_DEFLATED):
            raise _bad(f"{name} is encrypted or packed in a way Easel does not use")
        if i.file_size > most:
            raise Refused("huge", f"{name} in this file is too large.", bytes=i.file_size)
        with self.z.open(i) as f:
            raw = f.read(most + 1)                  # never more, whatever the list says; the checksum is compared at the end
        if len(raw) != i.file_size:
            raise zipfile.BadZipFile(f"{name} is cut off")
        return raw


DAMAGED = (zipfile.BadZipFile, zlib.error, EOFError, NotImplementedError, OSError, UnicodeDecodeError, ValueError)


def _open(data):
    """(archive, document) after the first checks."""
    a = _Archive(data)
    try:
        if a.read("mimetype", 100) != MIME:
            raise Refused("not-easel", "This file is not an Easel drawing.")
        return a, _json(a.read("document.json", MAX_JSON))
    except DAMAGED as e:
        raise _bad("its description is damaged") from e


def from_bytes(data):
    """The bytes of a `.easel` file -> Drawing. Raises Refused; look at `damaged` and `notes` afterwards."""
    a, document = _open(data)
    names = sorted(n for n in a.infos if TILE_NAME.fullmatch(n))
    if names != [f"tiles/{k:04d}.bin" for k in range(len(names))]:
        raise _bad("a part of its pictures is missing")
    count, lost, at = 0, [], []
    for k, n in enumerate(names):
        size = a.infos[n].file_size
        if size % TILE_BYTES or not 0 < size <= TILE_BYTES * TILES_PER_ENTRY or k < len(names) - 1 and size != TILE_BYTES * TILES_PER_ENTRY:
            raise _bad("a part of its pictures has the wrong length")
        at.append(count)
        count += size // TILE_BYTES
    if count > MAX_TILES:
        raise Refused("tiles", "This drawing needs more than 256 MB of pictures.", tiles=count)
    tiles = np.zeros((count, TILE, TILE), "<u2")
    for n, first in zip(names, at):
        many = a.infos[n].file_size // TILE_BYTES
        try:
            tiles[first:first + many] = np.frombuffer(a.read(n, TILE_BYTES * TILES_PER_ENTRY), "<u2").reshape(many, TILE, TILE)
        except DAMAGED:                             # Refused is not in the list: encrypted parts are refused, damaged ones are named
            lost += range(first + 1, first + many + 1)
    return unpack(document, tiles, lost)


def read_most(f, most):
    """The bytes of an open file, at most one more than `most`. In steps, because read(n) sets n bytes aside however small the file is."""
    parts, left = [], most + 1
    while left and (b := f.read(min(left, 1 << 20))):
        parts.append(b)
        left -= len(b)
    return b"".join(parts)


def read_file(path):
    """(bytes of a `.easel` file); refused when it can't be one because of its size."""
    path = Path(path)
    with open(path, "rb") as f:
        data = read_most(f, MAX_UNPACKED)
    if len(data) > MAX_UNPACKED:
        raise Refused("huge", "This file is larger than any drawing.", bytes=path.stat().st_size)
    return data


def id_of(data):
    """Only the id of a drawing, from the bytes of its file."""
    return check(_open(data)[1], MAX_TILES).id


def read(path):
    return from_bytes(read_file(path))


def peek(path):
    """What a card shows, without reading the pictures: {id, w, h, frames, layers, savedAt, copiedFrom, preview: PNG bytes or None}."""
    a, document = _open(read_file(path))
    d = check(document, MAX_TILES)
    try:
        preview = a.read("preview.png", 8 << 20) if "preview.png" in a.infos else None
    except DAMAGED:
        preview = None                              # the card shows its stand-in; the drawing itself opens
    return {"id": d.id, "w": d.w, "h": d.h, "frames": len(d.frames), "layers": len(d.layers), "savedAt": d.saved_at,
            "copiedFrom": d.copied_from, "preview": preview}


# ---------------------------------------------------------------- pixels
def cel(d, layer, frame):
    """The colour numbers of one cel, (h, w) uint16. layer, frame: positions from 0."""
    nums = d.cels.get(d.layers[layer]["id"], {}).get(d.frames[frame]["id"])
    if nums is None:
        return np.zeros((d.h, d.w), np.uint16)
    with_empty = np.zeros((d.tw * d.th, TILE, TILE), np.uint16)
    full = nums > 0
    with_empty[full] = d.tiles[nums[full] - 1]
    return with_empty.reshape(d.th, d.tw, TILE, TILE).swapaxes(1, 2).reshape(d.th * TILE, d.tw * TILE)[:d.h, :d.w].copy()


def _cut(numbers):
    """(h, w) colour numbers -> (places, 64, 64)."""
    h, w = numbers.shape
    th, tw = -(-h // TILE), -(-w // TILE)
    whole = np.zeros((th * TILE, tw * TILE), np.uint16)
    whole[:h, :w] = numbers
    return whole.reshape(th, TILE, tw, TILE).swapaxes(1, 2).reshape(th * tw, TILE, TILE)


def set_cels(d, items):
    """Put pictures in: items of (layer, frame, (h, w) colour numbers), positions from 0. Equal tiles of one call are stored once."""
    new, seen, n = [], {}, len(d.tiles)
    for layer, frame, numbers in items:
        numbers = np.asarray(numbers)
        if numbers.shape != (d.h, d.w) or int(numbers.max()) >= len(d.colours) or int(numbers.min()) < 0:
            raise ValueError("a picture of the wrong size or with unknown colours")
        cut = _cut(numbers)
        nums = np.zeros(len(cut), np.int32)
        for p in np.flatnonzero(cut.any(axis=(1, 2))):
            raw = cut[p].tobytes()
            if raw not in seen:
                new.append(cut[p])
                seen[raw] = n + len(new)
            nums[p] = seen[raw]
        d.cels.setdefault(d.layers[layer]["id"], {})[d.frames[frame]["id"]] = nums
    if new:
        d.tiles = np.concatenate([d.tiles, np.stack(new)])


def compose(d, frame, layers=None):
    """What is seen of a frame, (h, w, 4) uint8, to the last bit as compose() in page/model.js gives it. layers: positions from 0; without it, all that are shown."""
    table = np.array(d.colours, np.uint8)
    out = np.zeros((d.h, d.w, 4), np.uint8)
    for k, la in enumerate(d.layers):
        if (k not in layers) if layers is not None else not la["show"]:
            continue
        nums = cel(d, k, frame)
        rgba = table[nums]
        full = rgba[..., 3] == 255
        out[full] = rgba[full]
        half = (nums > 0) & ~full
        if half.any():
            t, b = rgba[half].astype(np.int64), out[half].astype(np.int64)
            ta, ba = t[:, 3:], b[:, 3:]
            a = ta * 255 + ba * (255 - ta)
            out[half] = np.concatenate([(2 * (t[:, :3] * ta * 255 + b[:, :3] * ba * (255 - ta)) + a) // (2 * a), (a + 127) // 255], 1)
    return out


# ---------------------------------------------------------------- new drawings
def new_drawing(w, h, colours=(), frames=1):
    """An empty drawing with one layer. colours: [(r, g, b)] or [(r, g, b, a)], they become the palette."""
    table = [[0, 0, 0, 0]] + [[*map(int, c), 255][:4] for c in colours]
    d = Drawing(new_id(), w, h, table, list(range(len(table))), [{"id": "l1", "name": "Layer 1", "show": True, "lock": False, "lockAlpha": False}],
                [{"id": f"f{k + 1}", "ms": PATTERN[k % 3]} for k in range(frames)], {}, np.zeros((0, TILE, TILE), np.uint16))
    check(pack(d)[0], 0)
    return d


def from_pictures(pictures, ms=None, *, layer="Layer 1", palette=(), copied_from=None, reduce=None):
    """RGBA pictures of one size -> a drawing with one layer and a frame each.

    ms: a time per frame (kept as it is, within 1 to 10,000). palette: [(r, g, b)] that come first and in this order, e.g. the
    list in a sheet's JSON. More than 65,535 colours are refused with code "colours"; reduce=255 then makes the copy with that
    many, nearest colour, no dither. Pixels with alpha 0 all become transparent; half transparent ones stay as they are.
    """
    first = np.asarray(pictures[0])
    h, w = first.shape[:2]
    if not (1 <= w <= MAX_SIDE and 1 <= h <= MAX_SIDE):
        raise Refused("size", f"Easel draws up to {MAX_SIDE} x {MAX_SIDE}.", size=[w, h])
    if len(pictures) > MAX_FRAMES:
        raise Refused("frames", f"Easel holds up to {MAX_FRAMES} frames.", frames=len(pictures))
    if w * h * len(pictures) > MAX_PIXELS:
        raise Refused("huge", "These pictures have more than 60 million pixels.", pixels=w * h * len(pictures))
    if any(np.asarray(p).shape != (h, w, 4) or np.asarray(p).dtype != np.uint8 for p in pictures):
        raise ValueError("pictures of one size, RGBA, 8 bit")
    if reduce:
        pictures = _reduced(pictures, reduce)
    # A table with one place per RGB colour instead of sorting 20 million pixels; only half transparent pixels are sorted.
    clear = 1 << 24
    there = np.zeros(clear + 1, bool)
    keys, halves = [], []
    for p in pictures:
        k = np.ascontiguousarray(p).view("<u4")[..., 0]
        rgb, a = k & 0xFFFFFF, np.asarray(p)[..., 3]
        solid = a == 255
        if not solid.all():
            half = ~solid & (a > 0)
            halves.append((half, *np.unique(k[half], return_inverse=True)) if half.any() else None)
            rgb[~solid] = clear
        else:
            halves.append(None)
        there[rgb] = True
        keys.append(rgb)
    there[clear] = False
    solid = np.flatnonzero(there)
    wanted = list(dict.fromkeys(int(r) | int(g) << 8 | int(b) << 16 for r, g, b in palette))
    light = (solid & 255) * 299 + (solid >> 8 & 255) * 587 + (solid >> 16) * 114
    rest = solid[np.argsort(light, kind="stable")]
    solid = np.concatenate([np.array(wanted, np.int64), rest[~np.isin(rest, wanted)]])
    soft = np.unique(np.concatenate([x[1] for x in halves if x] or [np.zeros(0, np.uint32)]))
    n = 1 + len(solid) + len(soft)
    if n > MAX_COLOURS:
        raise Refused("colours", f"This picture has {n - 1:,} colours. Easel holds {MAX_COLOURS:,}.", colours=n - 1)
    number = np.zeros(clear + 1, np.uint16)
    number[solid] = np.arange(1, len(solid) + 1)
    table = np.zeros((n, 4), np.int64)
    table[1:len(solid) + 1] = np.stack([solid & 255, solid >> 8 & 255, solid >> 16, np.full(len(solid), 255)], 1)
    table[len(solid) + 1:] = np.stack([soft & 255, soft >> 8 & 255, soft >> 16 & 255, soft >> 24], 1)

    def numbers():
        for k, (rgb, half) in enumerate(zip(keys, halves)):
            nums = number[rgb]
            if half:
                nums[half[0]] = (np.searchsorted(soft, half[1]) + len(solid) + 1).astype(np.uint16)[half[2]]
            yield 0, k, nums
    times = [PATTERN[k % 3] for k in range(len(pictures))] if ms is None else [min(MAX_MS, max(1, int(t))) for t in ms]
    d = new_drawing(w, h, frames=len(pictures))
    d.colours = table.tolist()
    d.palette = list(range(n)) if n <= 256 else list(range(len(wanted) + 1))
    d.layers[0]["name"] = text(layer, "a layer's name")
    for f, t in zip(d.frames, times, strict=True):
        f["ms"] = t
    d.copied_from = copied_from
    set_cels(d, numbers())
    check(pack(d)[0], len(d.tiles))
    return d


def _reduced(pictures, n):
    """The same pictures with at most n colours: nearest colour, no dither. Half transparent ones count as colours of their own."""
    strip = np.concatenate([np.asarray(p).reshape(-1, 4) for p in pictures])
    full = strip[:, 3] > 0
    seen = strip[full]
    if not len(seen):
        return pictures
    solid = bool((seen[:, 3] == 255).all())
    im = Image.fromarray(seen[None, :, :3] if solid else seen[None])
    q = im.quantize(n, Image.Quantize.MEDIANCUT if solid else Image.Quantize.FASTOCTREE, dither=Image.Dither.NONE)
    strip[full] = np.asarray(q.convert("RGBA"))[0]
    strip[~full] = 0
    return list(strip.reshape(len(pictures), *np.asarray(pictures[0]).shape))


def half_transparent(d):
    """How many pixels, over all layers and frames, are neither clear nor full."""
    soft = np.array([0 < c[3] < 255 for c in d.colours])
    if not soft.any() or not len(d.tiles):
        return 0
    each = np.concatenate([[0], soft[d.tiles].sum(axis=(1, 2))])
    return int(sum(each[nums].sum() for row in d.cels.values() for nums in row.values()))
