"""The one reader for Roblox files: .rbxl and .rbxm (binary), .rbxlx and .rbxmx (XML). Standard library only; nothing in a file is run.

Every number in a file is a claim: it is held against the bytes that are there and against the limits below before memory is taken.
A property comes out as (kind, plain value), the same for both forms of file; the kinds are the binary form's numbers:

    1 1D 1C texts and data: bytes          4 5 float     2 bool     3 B 12 1B int     13 the number of an instance, or -1
    6 (scale, offset)    7 (x scale, x offset, y scale, y offset)    D 17 two, C E 1A three, 18 four floats (1A: colours 0 to 1)
    10 1E (position, 9 numbers by rows), 1E also None     15 [(time, value, envelope)]     16 [(time, r, g, b, envelope)]
    20 (family, weight, style)     22 address: bytes, None for an object in the file

tree()    all instances with the properties the caller wants, for models and effects
Binary    one chunk at a time, for places of any size
walk()    the XML form as a stream, for places of any size"""
from __future__ import annotations

import base64
import os
import struct
import xml.etree.ElementTree as ET
from functools import lru_cache
from itertools import accumulate
from xml.parsers import expat

from . import zstd

HEAD = b"<roblox!\x89\xff\r\n\x1a\n"
MOST_CHUNK = 200_000_000          # one part, unpacked
MOST_UNPACKED = 1_500_000_000     # all parts of a place that are unpacked whole, one after the other
MOST_TREE = 400_000_000           # the same for a file kept as a tree
MOST_CHUNKS = 500_000
MOST_INSTANCES = 3_000_000        # in one file
MOST_NODES = 1_000_000            # kept as a tree
MOST_KEYS = 1000                  # in one sequence
MOST_DEEP = 400                   # instances inside each other
MOST_ELEMENTS = 100_000           # XML elements of one instance
START = 80                        # bytes that hold a property's class, name and kind


class Damaged(ValueError):
    """The file is not what it says it is. One part of a sentence."""


class TooBig(Damaged):
    """The file may be whole, but it is more than is read here. Goes on after its name: "has more than ..."."""


# ---- unpacking -----------------------------------------------------------------------------------------------------------
def lz4(b: bytes, size: int, first: int | None = None) -> bytes:
    """One LZ4 block that unpacks to size bytes. first: only so many of them."""
    out, i, n = bytearray(), 0, len(b)
    stop = size if first is None else min(size, first)
    try:
        while i < n and len(out) < stop:
            token = b[i]
            i += 1
            k = token >> 4
            if k == 15:
                while (x := b[i]) == 255:
                    k, i = k + 255, i + 1
                k, i = k + x, i + 1
            if i + k > n or len(out) + k > size:
                raise Damaged("a packed part runs past its end")
            out += b[i:i + k]
            i += k
            if i >= n:
                break
            back = b[i] | b[i + 1] << 8
            i, k = i + 2, token & 15
            if k == 15:
                while (x := b[i]) == 255:
                    k, i = k + 255, i + 1
                k, i = k + x, i + 1
            k, at = k + 4, len(out) - back
            if back == 0 or at < 0 or len(out) + k > size:
                raise Damaged("a packed part points outside itself")
            out += out[at:at + k] if back >= k else (bytes(out[at:]) * (k // back + 1))[:k]
    except IndexError:
        raise Damaged("a packed part is cut off") from None
    if len(out) < stop:
        raise Damaged(f"a part has {len(out)} bytes, the file says {size}")
    return bytes(out[:stop])


# ---- rows of numbers -----------------------------------------------------------------------------------------------------
@lru_cache(maxsize=4)
def _ones(n: int) -> int:
    return int.from_bytes(b"\0\0\0\1" * n, "big")


def _words(b: bytes, at: int, n: int) -> bytearray:
    """n numbers of four bytes, which the file stores as all first bytes, all second bytes and so on."""
    if at + 4 * n > len(b):
        raise Damaged("a row of numbers runs past its part")
    x = bytearray(4 * n)
    for k in range(4):
        x[k::4] = b[at + k * n:at + (k + 1) * n]
    return x


def u32s(b: bytes, at: int, n: int) -> tuple:
    return struct.unpack(f">{n}I", _words(b, at, n))


def i32s(b: bytes, at: int, n: int) -> tuple:
    """The lowest bit of each number is its sign. All numbers are turned at once, as one long whole number."""
    v = int.from_bytes(_words(b, at, n), "big")
    low = v & _ones(n)
    return struct.unpack(f">{n}i", ((v ^ low) >> 1 ^ low * 0xFFFFFFFF).to_bytes(4 * n, "big"))


def f32s(b: bytes, at: int, n: int) -> tuple:
    v = int.from_bytes(_words(b, at, n), "big")
    low = v & _ones(n)
    return struct.unpack(f">{n}f", ((v ^ low) >> 1 | low << 31).to_bytes(4 * n, "big"))


def refs(b: bytes, at: int, n: int) -> list:
    return list(accumulate(i32s(b, at, n)))


class At:
    """Reads on through bytes; past the end is an error."""

    def __init__(self, b: bytes, i=0):
        self.b, self.i = b, i

    def take(self, n: int) -> bytes:
        if n < 0 or self.i + n > len(self.b):
            raise Damaged("a part is cut off")
        self.i += n
        return self.b[self.i - n:self.i]

    def get(self, form: str) -> tuple:
        return struct.unpack("<" + form, self.take(struct.calcsize("<" + form)))

    def u32(self) -> int:
        return self.get("I")[0]

    def text(self) -> bytes:
        return self.take(self.u32())

    def row(self, read, n: int):
        """n numbers with one of the four readers above."""
        x = read(self.b, self.i, n)
        self.i += 4 * n
        return x

    def rows(self, wide: int, n: int) -> list:
        return list(zip(*[self.row(f32s, n) for _ in range(wide)]))

    def keys(self, form: str) -> list:
        n = self.u32()
        if n > MOST_KEYS:
            raise Damaged("a sequence is too long")
        return [self.get(form) for _ in range(n)]

    def turn(self) -> tuple:
        """A rotation: one of the 24 right-angled ones by its number, or nine numbers."""
        k = self.take(1)[0]
        return turned(k) if k else self.get("9f")


@lru_cache(maxsize=64)
def turned(n: int) -> tuple:
    side = ((1, 0, 0), (0, 1, 0), (0, 0, 1), (-1, 0, 0), (0, -1, 0), (0, 0, -1))
    a, b = divmod(n - 1, 6)
    if not 0 <= a < 6 or a % 3 == b % 3:
        raise Damaged("a rotation has an unknown number")
    x, y = side[a], side[b]
    z = (x[1] * y[2] - x[2] * y[1], x[2] * y[0] - x[0] * y[2], x[0] * y[1] - x[1] * y[0])
    return tuple(float(q[k]) for k in range(3) for q in (x, y, z))


BYTE = [x / 255 for x in range(256)]


def values(kind: int, r: At, n: int, shared) -> list | tuple | None:
    """The n values of one property, or None for a kind that is not read. shared() gives the file's shared texts."""
    if kind in (0x01, 0x1D):
        return [r.text() for _ in range(n)]
    if kind == 0x02:
        return [x != 0 for x in r.take(n)]
    if kind == 0x03:
        return r.row(i32s, n)
    if kind == 0x04:
        return r.row(f32s, n)
    if kind == 0x05:
        return r.get(f"{n}d")
    if kind == 0x06:
        return list(zip(r.row(f32s, n), r.row(i32s, n)))
    if kind == 0x07:
        sx, sy, ox, oy = r.row(f32s, n), r.row(f32s, n), r.row(i32s, n), r.row(i32s, n)
        return list(zip(sx, ox, sy, oy))
    if kind in (0x0B, 0x12):
        return r.row(u32s, n)
    if kind in (0x0C, 0x0E):
        return r.rows(3, n)
    if kind == 0x0D:
        return r.rows(2, n)
    if kind == 0x10:
        turns = [r.turn() for _ in range(n)]
        return list(zip(r.rows(3, n), turns))
    if kind == 0x13:
        return r.row(refs, n)
    if kind == 0x15:
        return [r.keys("3f") for _ in range(n)]
    if kind == 0x16:
        return [r.keys("5f") for _ in range(n)]
    if kind == 0x17:
        return list(struct.iter_unpack("<2f", r.take(8 * n)))
    if kind == 0x18:
        return r.rows(4, n)
    if kind == 0x1A:
        return list(zip(*[[BYTE[x] for x in r.take(n)] for _ in range(3)]))
    if kind == 0x1B:
        x = bytearray(8 * n)
        for k in range(8):
            x[k::8] = r.take(n)
        return [v >> 1 ^ -(v & 1) for v in struct.unpack(f">{n}Q", x)]
    if kind == 0x1C:
        have = shared()
        return [have[k] if k < len(have) else b"" for k in r.row(u32s, n)]
    if kind == 0x1E:
        r.take(1)
        frames = values(0x10, r, n, shared)
        r.take(1)
        return [f if ok else None for f, ok in zip(frames, r.take(n))]
    if kind == 0x20:
        out = []
        for _ in range(n):
            family, (weight, style) = r.text(), r.get("HB")
            r.text()
            out.append((family.decode("utf-8", "replace"), weight, "Italic" if style else "Normal"))
        return out
    if kind == 0x22:
        sorts = r.row(i32s, n)
        texts = [r.text() for _ in range(r.u32())]
        if sorts.count(1) > len(texts):
            raise Damaged("an address is missing")
        take = iter(texts)
        return [next(take) if s == 1 else b"" if s == 0 else None for s in sorts]
    return None


def attributes(b: bytes) -> list:
    """[(name, kind, value)] out of AttributesSerialize. A kind that is not known ends it: the last one is then ("", kind, the bytes left)."""
    out: list = []
    r = At(b)
    for _ in range(r.u32() if b else 0):
        name, kind = r.text().decode("utf-8", "replace"), r.take(1)[0]
        if kind == 0x02:
            v = r.text()
        elif kind == 0x03:
            v = r.take(1)[0] != 0
        elif kind in (0x04, 0x05, 0x06, 0x0E):
            v = r.get({0x04: "i", 0x05: "f", 0x06: "d", 0x0E: "I"}[kind])[0]
        elif kind in (0x09, 0x0A, 0x0F, 0x10, 0x11, 0x1B, 0x1C):
            v = r.get({0x09: "fi", 0x0A: "fifi", 0x0F: "3f", 0x10: "2f", 0x11: "3f", 0x1B: "2f", 0x1C: "4f"}[kind])
        elif kind == 0x14:
            v = (r.get("3f"), r.turn())
        elif kind == 0x15:
            v = (r.text().decode("utf-8", "replace"), r.u32())
        elif kind == 0x17:
            v = [(t, x, e) for e, t, x in r.keys("3f")]
        elif kind == 0x19:
            v = [(t, *rgb, e) for e, t, *rgb in r.keys("5f")]
        else:
            return [*out, ("", kind, b[r.i:])]
        out.append((name, kind, v))
    return out


# ---- the binary form -----------------------------------------------------------------------------------------------------
class Binary:
    """f: the open file. Only the list of its parts and the classes are held; the rest is unpacked when it is asked for."""

    def __init__(self, f, unpacked=MOST_UNPACKED, instances=MOST_INSTANCES):
        self.f, self.left = f, unpacked
        self.packers, self.parts, self.ended, self._shared = set(), [], False, None
        size = f.seek(0, os.SEEK_END)
        f.seek(0)
        if f.read(len(HEAD)) != HEAD:
            raise Damaged("the start of the file is wrong")
        at = 32
        while at + 16 <= size and not self.ended:
            f.seek(at)
            tag, packed, full = struct.unpack("<4sII", f.read(12))
            at += 16
            if at + (packed or full) > size:
                raise Damaged(f"it is cut short: its part {tag.decode('latin1').strip(chr(0))} runs past the end")
            self.parts.append((tag, at, packed, full))
            if len(self.parts) > MOST_CHUNKS:
                raise TooBig(f"has more than {MOST_CHUNKS:,} parts")
            at += packed or full
            self.ended = tag == b"END\0"
        self.classes, count = {}, 0       # number: (class, numbers of its instances)
        for c in self._of(b"INST"):
            r = At(self.raw(c))
            k, name, _, n = r.u32(), r.text().decode("utf-8", "replace"), r.take(1), r.u32()
            count += n
            if count > instances:
                raise TooBig(f"has more instances than are read here ({instances:,})")
            self.classes[k] = (name, r.row(refs, n))

    def _of(self, tag: bytes) -> list:
        return [c for c in self.parts if c[0] == tag]

    def raw(self, c, first: int | None = None) -> bytes:
        """One part, unpacked. first: only so many bytes of it."""
        _, at, packed, full = c
        if full > MOST_CHUNK:
            raise TooBig(f"has a part that unpacks to {full / 1e6:,.0f} MB, more than is read here")
        if first is None:
            self.left -= full
            if self.left < 0:
                raise TooBig("unpacks to more than is read here")
        self.f.seek(at)
        b = self.f.read(packed or full if packed or first is None else min(first, full))
        if packed and b[:4] == zstd.MAGIC:
            self.packers.add("zstd")
            b = zstd.decompress(b, max_out=full, limit=first)
        elif packed:
            self.packers.add("lz4")
            b = lz4(b, full, first)
        if len(b) != (full if first is None else min(first, full)):
            raise Damaged(f"a part has {len(b)} bytes, the file says {full}")
        return b

    def parents(self) -> list:
        """[(instance, the one it sits in or -1)] in the file's own order."""
        out = []
        for c in self._of(b"PRNT"):
            r = At(self.raw(c), 1)
            n = r.u32()
            out += zip(r.row(refs, n), r.row(refs, n))
        return out

    def shared(self) -> list:
        if self._shared is None:
            self._shared = []
            for c in self._of(b"SSTR"):
                r = At(self.raw(c), 4)
                for _ in range(r.u32()):
                    r.take(16)
                    self._shared.append(r.text())
        return self._shared

    def props(self):
        """(class number, property, kind, handle for values()) of every property whose class is known."""
        for c in self._of(b"PROP"):
            b = self.raw(c, START)
            n = struct.unpack_from("<I", b, 4)[0] if len(b) >= 8 else c[3]
            if 9 + n > c[3] or n > 1000:   # the longest name Roblox has is far shorter
                raise Damaged("a property has no whole name")
            if 9 + n > len(b):
                b = self.raw(c, 9 + n)
            k = struct.unpack_from("<I", b)[0]
            if k in self.classes:
                yield k, b[8:8 + n].decode("utf-8", "replace"), b[8 + n], (c, 9 + n)

    def values(self, k: int, kind: int, handle):
        """One value for each instance of class k, or None for a kind that is not read."""
        c, at = handle
        return values(kind, At(self.raw(c), at), len(self.classes[k][1]), self.shared)


# ---- the XML form --------------------------------------------------------------------------------------------------------
def _begins(f) -> None:
    """The first element has to be <roblox>. Before it stands no DOCTYPE: only there could a file define words of its own that grow without end."""
    found: list = []

    def no(*_):
        raise Damaged("it brings its own declarations (DOCTYPE), which Roblox never writes, so it was not read")
    f.seek(0)
    p = expat.ParserCreate()
    p.StartDoctypeDeclHandler = no
    p.StartElementHandler = lambda tag, _: found.append(tag)
    try:
        for _ in range(16):
            b = f.read(1 << 16)
            p.Parse(b, not b)
            if found or not b:
                break
    except expat.ExpatError as e:
        if not found:
            raise Damaged(f"it is no Roblox file, or its XML is broken ({e})") from None
    if not found or found[0] != "roblox":
        raise Damaged("it is no Roblox file")
    f.seek(0)


def walk(f, instances=MOST_INSTANCES):
    """f: the open file. Gives ("open", class, referent) and ("close", None, None) for every instance, between them once
    ("props", {name: element}, None) with elements for xml_value(), and at the end ("shared", key, bytes)."""
    _begins(f)
    over, less, count, held = [], [], 0, 0     # over: the root and the open instances; held: elements in memory; less: how many before each open instance or Properties
    try:
        for event, el in ET.iterparse(f, ("start", "end")):
            tag = el.tag
            if event == "start":
                held += 1
                if tag == "Item":
                    over.append(el)
                    less.append(held - 1)
                    count += 1
                    if count > instances:
                        raise TooBig(f"has more instances than are read here ({instances:,})")
                    if len(over) > MOST_DEEP:
                        raise TooBig("is nested too deep")
                    yield "open", el.get("class") or "", el.get("referent") or ""
                elif tag == "Properties":
                    less.append(held - 1)
                elif not over:
                    over.append(el)
                elif held > MOST_ELEMENTS:
                    raise TooBig(f"has an instance with more than {MOST_ELEMENTS:,} pieces")
            elif tag == "Properties":
                held = less.pop()
                if len(over) > 1:
                    yield "props", {p.get("name") or "": p for p in el}, None
                elif not over:
                    raise Damaged("it does not begin the way Studio writes it")
                _drop(over[-1], el)
            elif tag == "Item":
                over.pop()
                yield "close", None, None
                _drop(over[-1], el)
                held = less.pop()
            elif tag == "SharedString" and len(over) == 1 and el.get("md5"):
                yield "shared", el.get("md5"), _b64(el.text)
                el.clear()
                held -= 1
    except ET.ParseError as e:
        raise Damaged(f"its XML is broken ({str(e)[:100]})") from None


def _drop(over, el) -> None:
    """Out of the instance it stands in, so that only what is open stays in memory."""
    try:
        over.remove(el)
    except ValueError:
        raise Damaged("its instances do not stand where Studio writes them") from None


def _b64(s) -> bytes:
    try:
        return base64.b64decode("".join((s or "").split()))
    except ValueError:
        raise Damaged("packed data in it is broken") from None


def xml_value(el):
    """(kind, value) of a property element, None for a kind that is not read. A SharedString comes as its key."""
    try:
        return _xml_value(el)
    except (ValueError, KeyError, IndexError) as e:
        raise Damaged(f"its value {el.get('name')} can't be read ({str(e)[:80]})") from None


def _xml_value(el):
    tag, s = el.tag, (el.text or "").strip()
    if tag in ("string", "ProtectedString"):
        return 0x01, (el.text or "").encode("utf-8")
    if tag == "BinaryString":
        return 0x01, _b64(s)
    if tag == "bool":
        return 0x02, s.lower() == "true"
    if tag in ("int", "int64", "token"):
        return {"int": 0x03, "int64": 0x1B, "token": 0x12}[tag], int(s)
    if tag in ("float", "double"):
        return 0x04 if tag == "float" else 0x05, float(s)
    if tag == "SharedString":
        return 0x1C, s
    if tag == "Ref":
        return 0x13, s
    kids = {k.tag: (k.text or "").strip() for k in el}

    def some(names):
        return tuple(float(kids[k]) for k in names)
    if tag in ("Content", "ContentId"):
        return 0x22, None if kids.get("Ref") else (kids.get("url") or kids.get("uri") or s).encode("utf-8")
    if tag == "Color3uint8" or tag == "Color3" and not kids:
        v = int(s)
        return 0x1A, (BYTE[v >> 16 & 255], BYTE[v >> 8 & 255], BYTE[v & 255])
    if tag in ("Color3", "Vector3", "Vector2"):
        kind, names = {"Color3": (0x0C, "RGB"), "Vector3": (0x0E, "XYZ"), "Vector2": (0x0D, "XY")}[tag]
        return kind, some(names)
    if tag == "OptionalCoordinateFrame":
        inside = el.find("CFrame")
        return 0x1E, None if inside is None else _frame({k.tag: k.text or "" for k in inside})
    if tag == "CoordinateFrame":
        return 0x10, _frame(kids)
    if tag == "UDim":
        return 0x06, (float(kids["S"]), int(kids["O"]))
    if tag == "UDim2":
        return 0x07, (float(kids["XS"]), int(kids["XO"]), float(kids["YS"]), int(kids["YO"]))
    if tag == "Rect2D":
        return 0x18, tuple(float(el.findtext(k) or "0") for k in ("min/X", "min/Y", "max/X", "max/Y"))
    if tag == "Font":
        return 0x20, (el.findtext("Family/url") or "", int(kids.get("Weight") or 400), kids.get("Style") or "Normal")
    if tag not in ("NumberRange", "NumberSequence", "ColorSequence"):
        return None
    row = [float(x) for x in s.split()]
    if tag == "NumberRange":
        return 0x17, (row[0], row[1])
    wide = 3 if tag == "NumberSequence" else 5
    if len(row) > wide * MOST_KEYS or len(row) % wide:
        raise ValueError("a sequence of a wrong length")
    return 0x15 if wide == 3 else 0x16, list(zip(*[iter(row)] * wide))


def _frame(kids: dict) -> tuple:
    return tuple(float(kids[k]) for k in "XYZ"), tuple(float(kids[f"R{i}{j}"]) for i in range(3) for j in range(3))


# ---- a whole tree --------------------------------------------------------------------------------------------------------
class Tree:
    """classes {number: class}, names {number: bytes}, parents {number: number or -1}, props {number: {property: value}} of the instances that
    have a wanted one, unread [(class, property, kind)], whole: the file has its end mark."""

    def __init__(self):
        self.classes, self.names, self.parents, self.props, self.unread, self.whole = {}, {}, {}, {}, [], True


def tree(f, wanted, form: dict) -> Tree:
    """f: the open file of either form. wanted(class, property) says what is read. form {kind: how its value is turned}; the other kinds stay
    as they are. Shared texts and references are already looked up."""
    t, same = Tree(), {}
    f.seek(0)
    start = f.read(8)
    f.seek(0)
    if start == HEAD[:8]:
        b = Binary(f, instances=MOST_NODES, unpacked=MOST_TREE)
        t.whole = b.ended
        for name, ids in b.classes.values():
            t.classes.update(dict.fromkeys(ids, name))
        t.parents = dict(b.parents())
        for k, prop, kind, handle in b.props():
            name, ids = b.classes[k]
            if prop != "Name" and not wanted(name, prop):
                continue
            got = b.values(k, kind, handle)
            if got is None:
                t.unread.append((name, prop, kind))
            elif prop == "Name":
                t.names.update((i, same.setdefault(v, v)) for i, v in zip(ids, got))
            else:
                turn = form.get(kind)
                for i, v in zip(ids, got):
                    t.props.setdefault(i, {})[prop] = turn(v) if turn else v
        return t
    ids, late, shared, stack = {}, [], {}, []
    for what, a, b in walk(f, MOST_NODES):
        if what == "open":
            n = len(t.classes)
            t.classes[n], t.parents[n], ids[b] = a, stack[-1] if stack else -1, n
            stack.append(n)
        elif what == "close":
            stack.pop()
        elif what == "shared":
            shared[a] = b
        else:
            n = stack[-1]
            for prop, el in a.items():
                if prop != "Name" and not wanted(t.classes[n], prop):
                    continue
                kind, v = xml_value(el) or (None, None)
                if kind is None:
                    t.unread.append((t.classes[n], prop, el.tag))
                elif prop == "Name":
                    t.names[n] = same.setdefault(v, v)
                elif kind in (0x13, 0x1C):
                    t.props.setdefault(n, {})[prop] = None       # keeps its place in the order
                    late.append((n, prop, kind, v))
                else:
                    t.props.setdefault(n, {})[prop] = form[kind](v) if kind in form else v
    for n, prop, kind, key in late:
        v = ids.get(key, -1) if kind == 0x13 else shared.get(key, b"")
        t.props[n][prop] = form[kind](v) if kind in form else v
    return t
