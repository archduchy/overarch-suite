"""Pictures in and out: open a PNG, GIF, WebP or sheet, copy a finished animation, export, Send to Review.

Nothing here writes outside store.temp_dir(): a finished file is read back there, and store.py takes it to its place. Writing GIF,
WebP, sheets and frames, and reading them back, is pixelcheck's work, so drawings leave Easel exactly as built animations do.
What a picture claims to be (size, number of frames) is read from its own bytes before anything is unpacked.
"""
import io
import math
import re
import struct
from pathlib import Path

import numpy as np
import pixelcheck
from PIL import Image

from . import doc
from .doc import MAX_FRAMES, MAX_MS, MAX_PIXELS, MAX_SIDE, Refused

MAX_FILE = 64 << 20
MAX_OUT = MAX_SIDE * MAX_SIDE * MAX_FRAMES          # pixels of one exported animation, all frames together
MAX_COMMENTS = 5000                                 # pieces of comment in a GIF; Pillow gets slower with each one
MAX_PALETTE = 4096                                  # colours listed in a sheet's JSON
MAX_PADDING = 64
NO_TIME = 100                                       # ms of a frame that says 0, as browsers show it
GIF_COLOURS = 255
ENDING = {"png": ".png", "frames": ".png", "sheet": ".png", "gif": ".gif", "webp": ".webp"}
SIDE = {"gif": 65535, "webp": 16383}                # what the format itself can hold
PREV = re.compile(r"prev.*", re.I)


def _request(message, **more):
    return Refused("request", message, **more)


def _broken(name, why="it is damaged or not complete"):
    return Refused("damaged", f"{name} can't be opened: {why}.")


# ---------------------------------------------------------------- what a file says about itself
def _gif_head(b):
    """(width, height, frames) of a GIF. Frames that reach beyond the picture make it larger. Counting stops above MAX_FRAMES."""
    def table(flags):
        return 3 << (flags & 7) + 1 if flags & 128 else 0
    w, h = struct.unpack_from("<2H", b, 6)
    at, n, comments = 13 + table(b[10]), 0, 0
    while at < len(b) and b[at] != 0x3B and n <= MAX_FRAMES:
        comment = False
        if b[at] == 0x21:
            comment = b[at + 1] == 0xFE
            at += 2
        elif b[at] == 0x2C:
            x, y, fw, fh, flags = struct.unpack_from("<4HB", b, at + 1)
            w, h, n = max(w, x + fw), max(h, y + fh), n + 1
            at += 11 + table(flags)
        else:
            at += 1
            continue
        while b[at]:
            at += b[at] + 1
            comments += comment
            if comments > MAX_COMMENTS:
                raise ValueError("too many comments")
        at += 1
    return w, h, n


def _webp_head(b):
    def u24(at):
        return int.from_bytes(b[at:at + 3], "little")
    kind, n, at = b[12:16], 0, 12
    if kind == b"VP8X":
        w, h = 1 + u24(24), 1 + u24(27)
    elif kind == b"VP8L":
        bits = struct.unpack_from("<I", b, 21)[0]
        w, h = 1 + (bits & 0x3FFF), 1 + (bits >> 14 & 0x3FFF)
    elif kind == b"VP8 ":
        w, h = (v & 0x3FFF for v in struct.unpack_from("<2H", b, 26))
    else:
        raise ValueError("no picture in it")
    while at + 8 <= len(b) and n <= MAX_FRAMES:
        size = struct.unpack_from("<I", b, at + 4)[0]
        n += b[at:at + 4] == b"ANMF"
        at += 8 + size + (size & 1)
    return w, h, max(1, n)


def _png_head(b):
    w, h = struct.unpack_from(">2I", b, 16)
    at, n = 8, 1
    while at + 12 <= len(b) and b[at + 4:at + 8] != b"IDAT":
        size = struct.unpack_from(">I", b, at)[0]
        if b[at + 4:at + 8] == b"acTL":
            n = struct.unpack_from(">I", b, at + 8)[0]
        at += 12 + size
    return w, h, max(1, n)


def _head(b, name):
    """(format, width, height, frames), or Refused when it is none of ours, too large, or has too many frames."""
    if b[:6] in (b"GIF87a", b"GIF89a"):
        kind, read = "GIF", _gif_head
    elif b[:4] == b"RIFF" and b[8:12] == b"WEBP":
        kind, read = "WEBP", _webp_head
    elif b[:8] == b"\x89PNG\r\n\x1a\n" and b[12:16] == b"IHDR":
        kind, read = "PNG", _png_head
    else:
        raise _broken(name, "it is not a PNG, GIF or WebP picture")
    try:
        w, h, n = read(b)
    except (struct.error, IndexError, ValueError) as e:
        raise _broken(name) from e
    if not w or not h or not n:
        raise _broken(name, "there is no picture in it")
    if n > MAX_FRAMES:
        raise Refused("frames", f"{name} has more than {MAX_FRAMES} frames. Easel holds up to {MAX_FRAMES}.", most=MAX_FRAMES)
    if w * h * n > MAX_PIXELS:
        raise Refused("huge", f"{name} has more than {MAX_PIXELS // 1_000_000} million pixels ({w} x {h}, {n} frame{'s' * (n > 1)}).", size=[w, h], frames=n)
    return kind, w, h, n


def _too_large(name, w, h):
    return Refused("size", f"{name} is {w} x {h}. Easel draws up to {MAX_SIDE} x {MAX_SIDE}.", size=[w, h], most=MAX_SIDE)


# ---------------------------------------------------------------- pixels of a file
def _rgba(im):
    if not im.mode.startswith("I"):
        return np.asarray(im.convert("RGBA"))
    grey = np.asarray(im).astype(np.int64)          # 16 bit grey: Pillow would cut it off at 255
    out = np.repeat((grey >> 8).clip(0, 255)[..., None], 4, 2).astype(np.uint8)
    out[..., 3] = np.where(grey == im.info.get("transparency", -1), 0, 255)
    return out


def _unpack(b, kind, w, h, n, name):
    """(frames as one (n, h, w, 4) array, their times as the file has them)."""
    try:
        with Image.open(io.BytesIO(b), formats=(kind,)) as im:
            skip = int(bool(getattr(im, "default_image", False)))     # a PNG whose first picture is only for programs that can't play it
            if kind != "GIF" and getattr(im, "n_frames", 1) != n + skip:
                raise ValueError("the number of frames is wrong")
            out, ms = np.zeros((n, h, w, 4), np.uint8), []
            for k in range(n):
                if k + skip:
                    im.seek(k + skip)
                a = _rgba(im)
                out[k, :a.shape[0], :a.shape[1]] = a
                ms.append(im.info.get("duration") or 0)
            return out, ms
    except Exception as e:                          # Pillow raises many kinds for a broken file, and there is only its work in here
        raise _broken(name) from e


def _times(ms, notes):
    """Times as a file has them -> whole numbers Easel can hold; what had to be changed is said in notes."""
    if not all(v > 0 for v in ms):
        notes.append(f"Frames without a time got {NO_TIME} ms, as browsers show them.")
    if any(v > MAX_MS for v in ms):
        notes.append(f"Times above {MAX_MS // 1000} seconds were shortened to that.")
    return [max(1, math.floor(min(MAX_MS, v) + 0.5)) if v > 0 else NO_TIME for v in ms]


# ---------------------------------------------------------------- sheets
def _cut(sheet, w, h, columns, rows):
    """A sheet as (places, h, w, 4), row by row, without a loop."""
    return sheet[:rows * h, :columns * w].reshape(rows, h, columns, w, 4).swapaxes(1, 2).reshape(-1, h, w, 4)


def _sheet_frames(sheet, info):
    n = info["frames"]
    columns = min(info["columns"], n)
    return _cut(sheet, info["w"], info["h"], columns, -(-n // columns))[:n]


def _sheet_info(raw, w, h):
    """The JSON of a sheet of w x h pixels -> {w, h, columns, frames, ms or None, palette, tags, notes}. ValueError says why it doesn't fit."""
    try:
        j = doc._json(raw)
    except Refused as e:
        raise ValueError("it can't be read") from e
    if type(j) is not dict:
        raise ValueError("it is not the description of a sheet")
    for k in ("frame_w", "frame_h", "columns", "frames"):
        if type(j.get(k)) is not int or j[k] < 1:
            raise ValueError(f"{k} is missing or not a whole number")
    fw, fh, columns, n = j["frame_w"], j["frame_h"], j["columns"], j["frames"]
    if min(columns, n) * fw > w or -(-n // columns) * fh > h:
        raise ValueError("the picture is smaller than it says")
    notes = []

    def number(v):
        return type(v) in (int, float) and v > 0
    ms, fps = j.get("duration_ms"), j.get("fps")
    if number(ms):
        ms = [ms] * n
    elif type(ms) is not list or len(ms) != n or not all(number(v) for v in ms):
        ms = [1000 / fps] * n if number(fps) else None
        if ms is None:
            notes.append("The times beside this sheet don't fit its frames, so each frame got the usual one.")
    palette = j.get("palette", [])
    if type(palette) is not list or len(palette) > MAX_PALETTE or not all(
            type(c) is list and len(c) == 3 and all(type(v) is int and 0 <= v <= 255 for v in c) for c in palette):
        notes.append("The palette beside this sheet can't be read, so the colours are in order of brightness.")
        palette = []
    return {"w": fw, "h": fh, "columns": columns, "frames": n, "ms": ms and _times(ms, notes), "palette": palette, "tags": j.get("tags", []), "notes": notes}


def _from_sheet(b, head, info, name, reduce=None, copied_from=None):
    """A sheet and what _sheet_info says of it -> Drawing."""
    kind, w, h, _ = head
    if max(info["w"], info["h"]) > MAX_SIDE:
        raise _too_large(f"A frame of {name}", info["w"], info["h"])
    if info["frames"] > MAX_FRAMES:
        raise Refused("frames", f"{name} has {info['frames']} frames. Easel holds up to {MAX_FRAMES}.", frames=info["frames"], most=MAX_FRAMES)
    frames = _sheet_frames(_unpack(b, kind, w, h, 1, name)[0][0], info)
    d = _drawing(list(frames), info["ms"], reduce, info["palette"], copied_from)
    d.notes += info["notes"]
    if info["tags"]:
        try:
            d.tags = doc.check({**doc.pack(d)[0], "tags": info["tags"]}, len(d.tiles)).tags
        except Refused:
            d.notes.append("The tags beside this sheet don't fit its frames and were left out.")
    return d


def _drawing(pictures, ms, reduce, palette=(), copied_from=None):
    if reduce is not None and (type(reduce) is not int or not 2 <= reduce <= 256):
        raise _request("A picture can be reduced to 2 to 256 colours.")
    return doc.from_pictures(pictures, ms, palette=() if reduce else palette, reduce=reduce, copied_from=copied_from)


# ---------------------------------------------------------------- in
def read_file(path, name=None):
    """The bytes of a picture, never more than MAX_FILE."""
    path = Path(path)
    name = name or path.name
    try:
        with open(path, "rb") as f:
            b = doc.read_most(f, MAX_FILE)
    except (FileNotFoundError, NotADirectoryError) as e:
        raise Refused("missing", f"{name} is not there any more.", path=str(path)) from e
    except OSError as e:
        raise Refused("disk", f"{name} can't be read: {e.strerror or e}.", path=str(path)) from e
    if len(b) > MAX_FILE:
        raise Refused("huge", f"{name} is larger than {MAX_FILE >> 20} MB.", most=MAX_FILE)
    return b


def open_file(path_or_bytes, name, *, frame=None, reduce=None):
    """A PNG, GIF or WebP -> a new drawing. name: how messages call it. A sheet is known by the JSON of the same name beside it (either
    of the two can be opened); frame=(w, h) cuts one without it, and then empty places at the end are left out.

    Refused: "size" (more={"size": its real size}; a frame size helps), "colours" (reduce=255 makes the copy), "huge", "frames",
    "damaged", "missing". What was put right is in d.notes."""
    beside, notes = None, []
    if isinstance(path_or_bytes, (bytes, bytearray, memoryview)):
        b = bytes(path_or_bytes)
        if len(b) > MAX_FILE:
            raise Refused("huge", f"{name} is larger than {MAX_FILE >> 20} MB.", most=MAX_FILE)
    else:
        path = Path(path_or_bytes)
        if path.suffix.lower() == ".json":
            path = path.with_suffix(".png")
            name = path.name
        b = read_file(path, name)
        beside = path.with_suffix(".json")
    head = kind, w, h, n = _head(b, name)
    if frame is not None:
        return _cut_by_hand(b, head, name, frame, reduce)
    if beside is not None and n == 1 and beside.is_file():
        try:
            info = _sheet_info(read_file(beside), w, h)
        except ValueError as e:
            notes.append(f"{beside.name} beside it was not used: {e}.")
        else:
            return _from_sheet(b, head, info, name, reduce)
    if max(w, h) > MAX_SIDE:
        raise _too_large(name, w, h)
    pictures, ms = _unpack(b, kind, w, h, n, name)
    d = _drawing(list(pictures), _times(ms, notes) if n > 1 else None, reduce)
    d.notes += notes
    return d


def _cut_by_hand(b, head, name, frame, reduce):
    'A sheet without its JSON:'
    kind, w, h, n = head
    if type(frame) not in (list, tuple) or len(frame) != 2 or any(type(v) is not int or v < 1 for v in frame):
        raise _request("A frame size is two whole numbers.")
    if n > 1:
        raise _request(f"{name} is an animation and has its frames already.")
    fw, fh = frame
    if fw > w or fh > h:
        raise _request(f"{name} is {w} x {h}, so a frame of {fw} x {fh} does not fit.", size=[w, h])
    if max(fw, fh) > MAX_SIDE:
        raise _too_large("This frame", fw, fh)
    cells = _cut(_unpack(b, kind, w, h, 1, name)[0][0], fw, fh, w // fw, h // fh)
    full = np.flatnonzero(cells[..., 3].any(axis=(1, 2)))
    d = _drawing(list(cells[:full[-1] + 1 if len(full) else 1]), None, reduce)
    if w % fw or h % fh:
        d.notes.append(f"{name} is not a whole number of frames wide and high; what was left over at the edge is not in the drawing.")
    return d


def _tag_of(path):
    """A file's version, in the form Easel's scan gives it: size and exact date."""
    st = path.stat()
    return f"{st.st_size}-{st.st_mtime_ns}"


def _plain_name(s):
    """One folder or file name, never a path."""
    return type(s) is str and 0 < len(s) <= 200 and not re.search(r'[<>:"/\\|?*\x00-\x1f]', s) and s[0] not in ". " and s[-1] not in ". "


def copy_of(store, root, folder, round=None, tag="", *, name=None):
    """ "Edit a copy": an animation in root/output/<folder>/ (round: its prevN folder, without it the current one) as a new drawing.

    A folder can hold several animations. name says which; without it the one whose file has this tag, the one called like the
    folder, or the only one. From the sheet if there is one that can be used, otherwise the 1x GIF. Nothing in output/ is touched."""
    round = round or ""
    if not _plain_name(folder) or round and not (_plain_name(round) and PREV.fullmatch(round)) or name is not None and not _plain_name(name) \
            or type(tag) is not str or len(tag) > 200:
        raise _request("This is not the name of an animation.")
    at = Path(root) / "output" / folder / round
    if not at.is_dir():
        raise Refused("missing", f"{'/'.join(filter(None, ('output', folder, round)))} is not there any more.")
    found = {}
    for p in sorted(at.iterdir()):
        m = re.fullmatch(r"(.+?)(_sheet\.png|(?:_\d+x)?\.(?:gif|webp))", p.name, re.I)
        if m and p.is_file():
            found.setdefault(m[1], {})[m[2].lower()] = p
    shown = [n for n, files in found.items() if tag and any(_tag_of(p) == tag for p in files.values())]
    pick = name if name is not None else shown[0] if shown else folder if folder in found else next(iter(found)) if len(found) == 1 else None
    if pick is None and found:
        raise Refused("several", f"output/{folder} holds {len(found)} animations. Please say which one.", names=list(found))
    files = found.get(pick, {})
    sheet, gif = files.get("_sheet.png"), files.get("_1x.gif")
    if not sheet and not gif:
        raise Refused("missing", f"{pick or folder} has no sheet and no GIF in its real size, so there is nothing to copy the pixels from.")
    notes = ["This animation was built again since it was shown. The copy is of the newest files."] if tag and pick not in shown else []

    def source(p):
        return {"folder": folder, "round": round, "tag": tag or _tag_of(p)}
    d = None
    if sheet:
        try:
            b = read_file(sheet)
            head = _head(b, sheet.name)
            try:
                info = _sheet_info(read_file(sheet.with_suffix(".json")), head[1], head[2])
            except ValueError as e:
                raise _broken(sheet.name, f"the description beside it does not fit, {e}") from e
            d = _from_sheet(b, head, info, sheet.name, copied_from=source(sheet))
        except Refused as e:
            if not gif or e.code not in ("damaged", "missing"):
                raise
            notes.append("The sheet of this animation can't be used, so the copy was made from its GIF.")
    if d is None:
        d = open_file(gif, gif.name)
        d.copied_from = source(gif)
    d.notes = notes + d.notes
    return d


# ---------------------------------------------------------------- frames of a drawing
def _place(v, count, what):
    if type(v) is not int or not 0 <= v < count:
        raise _request(f"There is no such {what} in this drawing.")
    return v


def _chosen(d, tag=None, frames=None, play=True):
    """Positions of frames. play: in the order they are seen; otherwise each once, from left to right. As playOrder() in page/model.js."""
    if frames is not None:
        if tag is not None:
            raise _request("Choose a tag or single frames, not both.")
        if type(frames) not in (list, tuple) or not 1 <= len(frames) <= 2 * MAX_FRAMES:
            raise _request(f"Choose 1 to {2 * MAX_FRAMES} frames.")
        return [_place(f, len(d.frames), "frame") for f in frames]
    if tag is None:
        return list(range(len(d.frames)))
    if type(tag) is str:
        tag = next((k for k, t in enumerate(d.tags) if t["name"] == tag), None)
    t = d.tags[_place(tag, len(d.tags), "tag")]
    up = list(range(t["from"], t["to"] + 1))
    return up if not play or t["play"] == "forward" else up[::-1] if t["play"] == "backward" else up + up[-2:0:-1]


def _pictures(d, order, layer):
    layers = None if layer is None else [_place(layer, len(d.layers), "layer")]
    each = {f: doc.compose(d, f, layers) for f in set(order)}
    return [each[f] for f in order], [d.frames[f]["ms"] for f in order]


def frames_of(d, *, tag=None, layer=None, frames=None):
    """([RGBA arrays], [ms]) in playing order: of the whole drawing, of a tag (position or name), or of these frames (positions).
    layer: only this one (position), also when it is hidden; otherwise all that are shown."""
    return _pictures(d, _chosen(d, tag, frames), layer)


def _palette(frames):
    """Every colour that is seen, (k, 3). One place for each RGB colour instead of sorting 20 million pixels."""
    there = np.zeros(1 << 24, bool)
    for f in frames:
        there[(np.ascontiguousarray(f).view("<u4")[..., 0] & 0xFFFFFF)[f[..., 3] > 0]] = True
    k = np.flatnonzero(there)
    return np.stack([k & 255, k >> 8 & 255, k >> 16], 1).astype(np.uint8)


def _soft(frames):
    """How many pixels are neither clear nor full."""
    return sum(int(((f[..., 3] > 0) & (f[..., 3] < 255)).sum()) for f in frames)


def gif_times(ms):
    """Times in steps of 10 ms, as a GIF has them, so that each frame ends as near as possible to where it should."""
    out, real, at = [], 0, 0
    for v in ms:
        real += v
        step = max(1, (2 * real + 10) // 20 - at)   # a time of 0 would be shown as 100 ms
        out.append(step * 10)
        at += step
    return out


# ---------------------------------------------------------------- out
def _tags_for(d, order):
    """The tags of a sheet with these frames: where each one stands in it. One whose frames are not side by side is left out."""
    out = []
    for t in d.tags:
        at = [k for k, f in enumerate(order) if t["from"] <= f <= t["to"]]
        if at and at[-1] - at[0] == len(at) - 1 and all(order[a] < order[b] for a, b in zip(at, at[1:])):
            out.append({"name": t["name"], "colour": t["colour"], "from": at[0], "to": at[-1], "play": t["play"]})
    return out


def _unreadable(what):
    return Refused("disk", f"The {what} did not read back the same, so nothing was exported.")


def _check_picture(path, want):
    with Image.open(path) as im:
        if not np.array_equal(np.asarray(im.convert("RGBA")), want):
            raise _unreadable("picture")


def _check_sheet(png, js, frames, ms):
    """Easel's own reader has to get the same frames and times out of it."""
    b = png.read_bytes()
    kind, w, h, _ = _head(b, png.name)
    try:
        info = _sheet_info(js.read_bytes(), w, h)
    except ValueError as e:
        raise _unreadable("sheet") from e
    got = _sheet_frames(_unpack(b, kind, w, h, 1, png.name)[0][0], info)
    if info["ms"] != list(ms) or len(got) != len(frames) or not all(np.array_equal(a, f) for a, f in zip(got, frames)):
        raise _unreadable("sheet")


def _check_animation(path, frames, k, ms, pal):
    if not _soft(frames):
        if not pixelcheck.verify_export(path, frames, k, pixelcheck.palette_keys(pal), ms)["ok"]:
            raise _unreadable("animation")
        return
    # verify_export counts a half transparent pixel as a fault, so a WebP with such pixels is compared here. Encoders merge equal neighbours.
    want, times = [], []
    for f, t in zip(frames, ms):
        if want and np.array_equal(want[-1], f):
            times[-1] += t
        else:
            want.append(f)
            times.append(t)
    with Image.open(path) as im:
        n = getattr(im, "n_frames", 1)
        if n == len(frames):
            want, times = frames, ms
        good = n == len(want)
        for j in range(n if good else 0):
            im.seek(j)
            got = np.array(im.convert("RGBA"))
            got[got[..., 3] == 0] = 0
            good = good and np.array_equal(got, pixelcheck.zoom(want[j], k)) and (n == 1 or im.info.get("duration") == times[j])
    if not good:
        raise _unreadable("animation")


def _gif_can(frames, pal):
    soft = _soft(frames)
    if soft:
        raise Refused("half", f"{soft:,} pixel{'s are' if soft > 1 else ' is'} half transparent. A GIF only has clear and full ones.", pixels=soft)
    if len(pal) > GIF_COLOURS:
        raise Refused("colours", f"This has {len(pal):,} colours. A GIF holds {GIF_COLOURS}; WebP holds them all.", colours=len(pal), most=GIF_COLOURS)


def _trimmed(frames):
    """(the frames without the empty edge that all of them have, where they stood: (x, y))."""
    seen = np.logical_or.reduce([f[..., 3] > 0 for f in frames])
    if not seen.any():
        return frames, (0, 0)
    ys, xs = np.flatnonzero(seen.any(1)), np.flatnonzero(seen.any(0))
    return [f[ys[0]:ys[-1] + 1, xs[0]:xs[-1] + 1] for f in frames], (int(xs[0]), int(ys[0]))


def _columns(layout, columns, count):
    if type(layout) is not str or layout not in ("grid", "row", "column"):
        raise _request("A sheet is laid out as grid, row or column.")
    if columns is None:
        return {"grid": 8, "row": count, "column": 1}[layout]
    if layout != "grid" or type(columns) is not int or not 1 <= columns <= 2 * MAX_FRAMES:
        raise _request(f"A grid has 1 to {2 * MAX_FRAMES} columns; a row and a column have none to choose.")
    return columns


def _targets(store, kind, to, count, page):
    'The files an export will make, each allowed by the gate.'
    if not isinstance(to, (str, Path)) or Path(to).suffix.lower() != ENDING[kind]:
        raise _request(f"This export needs a file name that ends in {ENDING[kind]}.")
    to = Path(to)
    if kind == "frames":
        digits = max(2, len(str(count - 1)))
        names = [f"{to.stem}_{k:0{digits}d}.png" for k in range(count)]
    else:
        names = [to.name] + [f"{to.stem}.json"] * (kind == "sheet")
    out = []
    for n in names:
        p = to.with_name(n)
        try:
            out.append(store.gate(p))
        except Refused:
            if page and (p == to or p.exists()):
                raise Refused("protected", f"{n} was not chosen since Easel started." if p == to else
                              f"{n} is there already, and only {to.name} was chosen. Please take another name.", path=str(p)) from None
            out.append(store.choose(p))             # the same rules as in the dialog: never in output/, source/ and so on
    return out


def _ask_first(targets, replace):
    there = [p for p in targets if p.exists()]
    if there and not replace:
        raise Refused("exists", f"{there[0].name} is there already." if len(there) == 1 else
                      f"{there[0].name} and {len(there) - 1} more of these files are there already.", path=str(there[0]), files=[p.name for p in there])


def _place_all(store, made, targets, replace):
    done = []
    with store.lock():
        _ask_first(targets, replace)
        for a, b in zip(made, targets, strict=True):
            try:
                done.append(str(store.place(a, b, replace=replace)))
            except Refused as e:
                if not done:
                    raise
                raise Refused(e.code, f"{e.message} {len(done)} of {len(targets)} files were written before that.", **{**e.more, "done": done}) from e
    return done


def export(store, d, kind, to, *, scale=1, tag=None, layer=None, frame=0, frames=None, layout="grid", columns=None, trim=False, padding=0, replace=False, page=False):
    'Write one export and return its paths.'
    if type(kind) is not str or kind not in ENDING:
        raise _request("Easel exports png, frames, sheet, gif and webp.")
    if type(scale) is not int or not 1 <= scale <= 16:
        raise _request("The scale is a whole number from 1 to 16.")
    if type(trim) is not bool or type(replace) is not bool or type(padding) is not int or not 0 <= padding <= MAX_PADDING:
        raise _request(f"trim and replace are true or false, padding is a whole number from 0 to {MAX_PADDING}.")
    if kind == "png":
        if tag is not None or frames is not None and (type(frames) not in (list, tuple) or len(frames) != 1):
            raise _request("One picture is made of one frame.")
        order = _chosen(d, None, frames if frames is not None else [frame])
    else:
        order = _chosen(d, tag, frames, play=kind in ("gif", "webp"))
    columns = _columns(layout, columns, len(order))
    targets = _targets(store, kind, to, len(order), page)
    _ask_first(targets, replace)

    def fits(w, h, n):
        w, h = (w + 2 * padding) * scale, (h + 2 * padding) * scale
        pw, ph = (w * columns, h * -(-n // columns)) if kind == "sheet" else (w, h)
        if pw * ph > MAX_PIXELS or max(pw, ph) > SIDE.get(kind, MAX_PIXELS) or w * h * n > MAX_OUT:
            raise Refused("huge", f"That would be {pw} x {ph} pixels" + (f" and {n} frames" if kind != "sheet" and n > 1 else "") + ". Please choose a smaller size.",
                          size=[pw, ph], frames=n)
    if not trim:
        fits(d.w, d.h, len(order))
    pictures, ms = _pictures(d, order, layer)
    at = (0, 0)
    if trim:
        pictures, at = _trimmed(pictures)
        fits(pictures[0].shape[1], pictures[0].shape[0], len(order))
    if padding:
        pictures = [np.pad(f, ((padding, padding), (padding, padding), (0, 0))) for f in pictures]
    with store.temp_dir() as t:
        if kind in ("png", "frames"):
            pixelcheck.save_frames((pixelcheck.zoom(f, scale) for f in pictures), t, "x")
            made = [t / f"x_{k:02d}.png" for k in range(len(pictures))]
            for p, f in zip(made, pictures):
                _check_picture(p, pixelcheck.zoom(f, scale))
        elif kind == "sheet":
            made, pal = [t / "x.png", t / "x.json"], _palette(pictures)
            big = [pixelcheck.zoom(f, scale) for f in pictures]
            extra = {"tags": _tags_for(d, order), "layers": [la["name"] for k, la in enumerate(d.layers) if (la["show"] if layer is None else k == layer)]}
            if scale > 1:
                extra["zoomed"] = scale             # "scale" stays 1: frame_w and frame_h are the pixels of this file
            if trim or padding:
                extra.update(source_w=d.w, source_h=d.h, offset_x=at[0] - padding, offset_y=at[1] - padding, padding=padding)
            pixelcheck.save_sheet(big, *made, ms, columns, pal if len(pal) <= MAX_PALETTE else [], extra)
            _check_sheet(*made, big, ms)
        else:
            made, pal = [t / f"x.{kind}"], _palette(pictures)
            if kind == "gif":
                _gif_can(pictures, pal)
                ms = gif_times(ms)
                pixelcheck.save_gif((pixelcheck.zoom(f, scale) for f in pictures), made[0], ms, pal)
            else:
                pixelcheck.save_webp(pictures, made[0], ms, scale)
            _check_animation(made[0], pictures, scale, ms, pal)
        return _place_all(store, made, targets, replace)


def send_to_review(store, d, name):
    """Make the drawing the current round of its own folder in output/, in Easel's standard files at 1x. The round before goes to prevN/.
    Returns {"folder", "before"}. All files are made and read back first, and store.send() moves all or none.

    Refused "half" and "colours": Review shows a GIF, which has neither half transparent pixels nor more than 255 colours."""
    if d.w * d.h * len(d.frames) > MAX_PIXELS:
        raise Refused("huge", f"Review takes up to {MAX_PIXELS // 1_000_000} million pixels, all frames together.", size=[d.w, d.h], frames=len(d.frames))
    folder = store.sent_folder(d.id, name)
    stem = folder[len("draw-"):]                    # the files keep their name when the drawing gets another one: Review knows a round by it
    frames, ms = frames_of(d)
    pal = _palette(frames)
    _gif_can(frames, pal)
    times = gif_times(ms)
    with store.temp_dir() as t:
        pixelcheck.export_all(frames, t, stem, times, (1,), pal, 8,
                              {"duration_ms": ms, "total_ms": sum(ms), "tags": _tags_for(d, range(len(frames))), "layers": [la["name"] for la in d.layers if la["show"]]})
        _check_animation(t / f"{stem}_1x.gif", frames, 1, times, pal)
        _check_sheet(t / f"{stem}_sheet.png", t / f"{stem}_sheet.json", frames, ms)
        for k, f in enumerate(frames):
            _check_picture(t / "frames" / f"{stem}_{k:02d}.png", f)
        with store.lock():
            if store.sent_folder(d.id, name) != folder:
                raise Refused("busy", "Another drawing of this name was sent at the same moment. Please send it again.")
            return store.send(d.id, name, t, {"copiedFrom": d.copied_from})
