"""The choices the page kept in its browser storage until 1.2.4, read once from the old window's profile.

That storage is a LevelDB folder (<profile>/EBWebView/Default/Local Storage/leveldb). It is copied to a temporary folder and
read there: the original is never opened for writing, never locked, never changed. Only names that begin with "pah-" on
http://127.0.0.1:<a port of the app> are looked at. Standard library only; no browser is started.

Two kinds of files: *.log (what was written last) and *.ldb (sorted tables). The MANIFEST says which of them count."""
from __future__ import annotations

import re
import shutil
import struct
import tempfile
from pathlib import Path

WHERE = ("EBWebView", "Default", "Local Storage", "leveldb")
MAGIC = 0xDB4775248B80FB57
BLOCK = 32768


class Damaged(ValueError):
    pass


def _varint(b: bytes, i: int) -> tuple[int, int]:
    n = shift = 0
    while True:
        if i >= len(b) or shift > 63:
            raise Damaged("a number runs past the end")
        c = b[i]
        i += 1
        n |= (c & 0x7F) << shift
        if c < 0x80:
            return n, i
        shift += 7


def _piece(b: bytes, i: int) -> tuple[bytes, int]:
    n, i = _varint(b, i)
    if i + n > len(b):
        raise Damaged("a text runs past the end")
    return b[i:i + n], i + n


def unsnappy(b: bytes) -> bytes:
    size, i = _varint(b, 0)
    out = bytearray()
    while i < len(b):
        t = b[i]
        i += 1
        if t & 3 == 0:
            n = t >> 2
            if n >= 60:
                k = n - 59
                n = int.from_bytes(b[i:i + k], "little")
                i += k
            n += 1
            if i + n > len(b):
                raise Damaged("packed text cut off")
            out += b[i:i + n]
            i += n
            continue
        if t & 3 == 1:
            n, back, i = 4 + (t >> 2 & 7), (t >> 5) << 8 | b[i], i + 1
        else:
            k = 2 if t & 3 == 2 else 4
            n, back, i = 1 + (t >> 2), int.from_bytes(b[i:i + k], "little"), i + k
        if not 0 < back <= len(out):
            raise Damaged("packed text points before its start")
        for _ in range(n):  # may overlap itself
            out.append(out[-back])
    if len(out) != size:
        raise Damaged("packed text has the wrong length")
    return bytes(out)


def log_records(b: bytes):
    """The records of a .log or MANIFEST file. A torn end (the program was killed while writing) just ends it."""
    part = b""
    for at in range(0, len(b), BLOCK):
        block, i = b[at:at + BLOCK], 0
        while i + 7 <= len(block):
            n, kind = struct.unpack_from("<HB", block, i + 4)
            data = block[i + 7:i + 7 + n]
            if kind == 0 and n == 0:
                break
            if kind not in (1, 2, 3, 4) or len(data) < n:
                return
            i += 7 + n
            part = data if kind in (1, 2) else part + data
            if kind in (1, 4):
                yield part
                part = b""


def log_entries(b: bytes):
    """(key, sequence, value or None when it was deleted)"""
    for r in log_records(b):
        if len(r) < 12:
            raise Damaged("a batch is too short")
        seq, count = struct.unpack_from("<QI", r)
        i = 12
        for n in range(count):
            if i >= len(r):
                raise Damaged("a batch ends early")
            kind = r[i]
            key, i = _piece(r, i + 1)
            value = None
            if kind == 1:
                value, i = _piece(r, i)
            elif kind != 0:
                raise Damaged(f"unknown entry {kind}")
            yield key, seq + n, value


def _block(b: bytes, at: int, size: int) -> bytes:
    if at + size + 5 > len(b):
        raise Damaged("a block runs past the end")
    raw, kind = b[at:at + size], b[at + size]
    if kind == 1:
        return unsnappy(raw)
    if kind:
        raise Damaged(f"packed in a way this does not know ({kind})")
    return raw


def _pairs(b: bytes):
    end, i, key = len(b) - 4 - 4 * struct.unpack_from("<I", b, len(b) - 4)[0], 0, b""
    if end < 0:
        raise Damaged("a block without its table")
    while i < end:
        same, i = _varint(b, i)
        new, i = _varint(b, i)
        n, i = _varint(b, i)
        if same > len(key) or i + new + n > end:
            raise Damaged("an entry runs past its block")
        key = key[:same] + b[i:i + new]
        yield key, b[i + new:i + new + n]
        i += new + n


def table_entries(b: bytes):
    if len(b) < 48 or struct.unpack_from("<Q", b, len(b) - 8)[0] != MAGIC:
        raise Damaged("not a table")
    foot = b[-48:]
    _, i = _varint(foot, 0)
    _, i = _varint(foot, i)
    at, i = _varint(foot, i)
    size, i = _varint(foot, i)
    for _, handle in _pairs(_block(b, at, size)):
        a, j = _varint(handle, 0)
        n, j = _varint(handle, j)
        for key, value in _pairs(_block(b, a, n)):
            if len(key) < 8:
                raise Damaged("a key is too short")
            tag = struct.unpack_from("<Q", key, len(key) - 8)[0]
            yield key[:-8], tag >> 8, value if tag & 0xFF else None


def counting(d: Path) -> list[Path]:
    """The files that count now. One that was replaced may still lie there, and could bring back what was taken out."""
    name = (d / "CURRENT").read_text(encoding="ascii").strip()
    if not re.fullmatch(r"MANIFEST-\d+", name):
        raise Damaged("CURRENT names no list")
    tables, log, before = set(), 0, 0
    for r in log_records((d / name).read_bytes()):
        i = 0
        while i < len(r):
            tag, i = _varint(r, i)
            if tag == 1:
                _, i = _piece(r, i)
            elif tag in (2, 3, 4, 9):
                n, i = _varint(r, i)
                log, before = (n if tag == 2 else log), (n if tag == 9 else before)
            elif tag == 5:
                _, i = _varint(r, i)
                _, i = _piece(r, i)
            elif tag == 6:
                _, i = _varint(r, i)
                n, i = _varint(r, i)
                tables.discard(n)
            elif tag == 7:
                _, i = _varint(r, i)
                n, i = _varint(r, i)
                _, i = _varint(r, i)
                _, i = _piece(r, i)
                _, i = _piece(r, i)
                tables.add(n)
            else:
                raise Damaged(f"unknown line {tag} in the list")
    out = []
    for n in sorted(tables):
        p = next((q for q in (d / f"{n:06d}.ldb", d / f"{n:06d}.sst") if q.is_file()), None)
        if p is None:
            raise Damaged(f"table {n} is missing")
        out.append(p)
    return out + sorted(p for p in d.glob("*.log") if p.stem.isdigit() and (int(p.stem) >= log or int(p.stem) == before))


def _text(b: bytes) -> str:
    if b[:1] == b"\x01":
        return b[1:].decode("latin-1")
    if b[:1] == b"\x00":
        return b[1:].decode("utf-16-le")
    raise Damaged("a text of an unknown kind")


def storage(d: Path, ports, prefix: str) -> dict[str, str]:
    """{name without the prefix: text} of http://127.0.0.1:<port>. When two ports have a name, the one written last counts."""
    origins = {b"_http://127.0.0.1:%d" % p for p in ports}
    new: dict[tuple, tuple] = {}
    for f in counting(d):
        b = f.read_bytes()
        for key, seq, value in (log_entries if f.suffix == ".log" else table_entries)(b):
            at, zero, name = key.partition(b"\0")
            if zero and at in origins and seq >= new.get((at, name), (-1,))[0]:
                new[at, name] = (seq, value)
    out: dict[str, tuple] = {}
    for (_, name), (seq, value) in new.items():
        if value is None:
            continue
        name = _text(name)
        if name.startswith(prefix) and seq >= out.get(name[len(prefix):], (-1,))[0]:
            out[name[len(prefix):]] = (seq, _text(value))
    return {k: v for k, (_, v) in out.items()}


def read(profile: Path, ports=range(8765, 8775), prefix: str = "pah-") -> dict[str, str]:
    """The old window's choices; {} when there never was one. OSError or Damaged: they are there and can't be read."""
    src = Path(profile).joinpath(*WHERE)
    if not (src / "CURRENT").is_file():
        return {}
    tmp = Path(tempfile.mkdtemp(prefix="easel-old-"))
    try:
        for p in src.iterdir():
            if p.is_file() and p.name != "LOCK" and not p.name.startswith("LOG"):
                shutil.copyfile(p, tmp / p.name)
        return storage(tmp, ports, prefix)
    finally:
        shutil.rmtree(tmp, ignore_errors=True)
