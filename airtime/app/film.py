"""How many pictures a second an MP4 file shows, read from its own index. Opens the file for reading only and starts nothing."""
from __future__ import annotations

import struct


def _boxes(f, at: int, end: int):
    """(name, start of what is in it, its end) of every box between two places in the file."""
    while at + 8 <= end:
        f.seek(at)
        size, name = struct.unpack(">I4s", f.read(8))
        head = 8
        if size == 1:
            size, head = struct.unpack(">Q", f.read(8))[0], 16
        elif size == 0:  # up to the end
            size = end - at
        if size < head or at + size > end:
            return
        yield name, at + head, at + size
        at += size


def _find(f, at: int, end: int, *way):
    for name, a, b in _boxes(f, at, end):
        if name == way[0]:
            return _find(f, a, b, *way[1:]) if way[1:] else (a, b)
    return None


def rate(path) -> float | None:
    """None: the file doesn't say, or isn't an MP4 file."""
    try:
        with open(path, "rb") as f:
            movie = _find(f, 0, f.seek(0, 2), b"moov")
            for name, a, b in _boxes(f, *movie) if movie else ():
                kind = _find(f, a, b, b"mdia", b"hdlr") if name == b"trak" else None
                if not kind:
                    continue
                f.seek(kind[0] + 8)
                if f.read(4) != b"vide":
                    continue
                f.seek(_find(f, a, b, b"mdia", b"mdhd")[0])
                head = f.read(24)
                scale = struct.unpack(">I", head[20:24] if head[0] == 1 else head[12:16])[0]
                f.seek(_find(f, a, b, b"mdia", b"minf", b"stbl", b"stts")[0] + 4)
                runs = struct.iter_unpack(">II", f.read(8 * struct.unpack(">I", f.read(4))[0]))
                pictures = ticks = 0
                for n, long in runs:
                    pictures, ticks = pictures + n, ticks + n * long
                got = round(pictures * scale / ticks, 3)
                return got if 1 <= got <= 240 else None
    except (OSError, struct.error, TypeError, IndexError, ZeroDivisionError):
        return None  # being written just now, or another kind of file
    return None
