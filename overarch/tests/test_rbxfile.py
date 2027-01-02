"""The one reader for Roblox files: every kind of value in both forms of file, damaged and lying files, both ways of zstd. Made-up files,
nothing on the disk. python tests/test_rbxfile.py"""
import io
import random
import struct
import sys
import unittest
from pathlib import Path
from unittest import mock

sys.dont_write_bytecode = True
sys.path[:0] = [str(Path(__file__).resolve().parent.parent), str(Path(__file__).resolve().parent)]
from link import rbxfile as rbx  # noqa: E402
from link.rbxfile import zstd  # noqa: E402


FRAME = ((1.0, 2.0, 3.0), (1.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 1.0))


def text(b):
    b = b.encode() if isinstance(b, str) else b
    return struct.pack("<I", len(b)) + b


def mixed(rows: bytes, wide=4) -> bytes:
    return b"".join(rows[k::wide] for k in range(wide))


def ints(*v):
    return mixed(b"".join(struct.pack(">I", (x << 1 ^ x >> 31) & 0xFFFFFFFF) for x in v))


def floats(*v):
    out = []
    for x in v:
        k = struct.unpack(">I", struct.pack(">f", x))[0]
        out.append(struct.pack(">I", (k << 1 | k >> 31) & 0xFFFFFFFF))
    return mixed(b"".join(out))


def words(*v):
    return mixed(b"".join(struct.pack(">I", x) for x in v))


def refs(*v):
    return ints(*[b - a for a, b in zip((0, *v), v)])


def part(tag, b, full=None):
    return tag.ljust(4, b"\0") + struct.pack("<III", 0, len(b) if full is None else full, 0) + b


def inst(k, name, *ids):
    return part(b"INST", struct.pack("<I", k) + text(name) + b"\0" + struct.pack("<I", len(ids)) + refs(*ids))


def prop(k, name, kind, b):
    return part(b"PROP", struct.pack("<I", k) + text(name) + bytes([kind]) + b)


def file(*parts, end=True):
    return rbx.HEAD + b"\0" * 18 + b"".join(parts) + (part(b"END", b"</roblox>") if end else b"")


def tree(b, form=None):
    return rbx.tree(io.BytesIO(b), lambda cls, p: p != "Skip", form or {})


PARENTS = part(b"PRNT", b"\0" + struct.pack("<I", 2) + refs(4, 9) + refs(-1, 4))
KINDS = {      # name: (kind, bytes of two instances, the two values)
    "Text": (0x01, text("a") + text(b"\xff\0"), [b"a", b"\xff\0"]), "Flag": (0x02, b"\1\0", [True, False]), "Int": (0x03, ints(-5, 2147483647), [-5, 2147483647]),
    "Float": (0x04, floats(-0.5, 1e10), [-0.5, 1e10]), "Double": (0x05, struct.pack("<2d", 0.1, -3), [0.1, -3.0]), "UDim": (0x06, floats(0.5, 1) + ints(-7, 8), [(0.5, -7), (1.0, 8)]),
    "UDim2": (0x07, floats(0, 1) + floats(0.25, 2) + ints(1, 2) + ints(3, -4), [(0.0, 1, 0.25, 3), (1.0, 2, 2.0, -4)]), "Brick": (0x0B, words(194, 1), [194, 1]),
    "Colour": (0x0C, floats(0, 1) + floats(0.5, 0) + floats(1, 0), [(0.0, 0.5, 1.0), (1.0, 0.0, 0.0)]), "V2": (0x0D, floats(1, 2) + floats(3, 4), [(1.0, 3.0), (2.0, 4.0)]),
    "V3": (0x0E, floats(1, 2) + floats(3, 4) + floats(5, 6), [(1.0, 3.0, 5.0), (2.0, 4.0, 6.0)]),
    "Frame": (0x10, b"\x02" + b"\0" + struct.pack("<9f", *range(9)) + floats(1, 4) + floats(2, 5) + floats(3, 6), [FRAME, ((4.0, 5.0, 6.0), tuple(map(float, range(9))))]),
    "Enum": (0x12, words(0, 4000000000), [0, 4000000000]), "Ref": (0x13, refs(9, -1), [9, -1]), "Numbers": (0x15, struct.pack("<I3f", 1, 0, 1, 0.5) + struct.pack("<I", 0), [[(0.0, 1.0, 0.5)], []]),
    "Colours": (0x16, struct.pack("<I5f", 1, 0, 1, 0, 1, 0) * 2, [[(0.0, 1.0, 0.0, 1.0, 0.0)]] * 2), "Range": (0x17, struct.pack("<4f", 1, 2, 3, 4), [(1.0, 2.0), (3.0, 4.0)]),
    "Rect": (0x18, floats(1, 5) + floats(2, 6) + floats(3, 7) + floats(4, 8), [(1.0, 2.0, 3.0, 4.0), (5.0, 6.0, 7.0, 8.0)]), "Bytes3": (0x1A, b"\xff\0\0\xff\0\x33", [(1.0, 0.0, 0.0), (0.0, 1.0, 0.2)]),
    "Long": (0x1B, mixed(struct.pack(">2Q", 2 ** 63 - 1, 2 ** 41), 8), [-2 ** 62, 2 ** 40]), "Shared": (0x1C, words(1, 0), [b"two", b"one"]), "Code": (0x1D, text("x") * 2, [b"x", b"x"]),
    "Maybe": (0x1E, b"\x10\x02\x02" + floats(1, 0) + floats(2, 0) + floats(3, 0) + b"\x02\1\0", [FRAME, None]),
    "Font": (0x20, (text("fam") + struct.pack("<HB", 700, 1) + text("f")) + (text("g") + struct.pack("<HB", 400, 0) + text("")), [("fam", 700, "Italic"), ("g", 400, "Normal")]),
    "Address": (0x22, ints(1, 0) + struct.pack("<I", 1) + text("rbxassetid://5") + struct.pack("<II", 0, 0), [b"rbxassetid://5", b""])}
WHOLE = file(part(b"SSTR", struct.pack("<II", 0, 2) + b"\0" * 16 + text("one") + b"\0" * 16 + text("two")), inst(0, "Thing", 4, 9), inst(1, "Empty"),
             prop(0, "Name", 0x01, text("Up") + text("Low")), *[prop(0, n, k, b) for n, (k, b, _) in KINDS.items()], prop(0, "Odd", 0x7F, b"??"), prop(0, "Skip", 0x7E, b""), PARENTS)
XML = """<roblox version="4"><Item class="Thing" referent="A"><Properties><string name="Name">Up</string><ProtectedString name="Code"><![CDATA[x <!DOCTYPE y>]]></ProtectedString>
<BinaryString name="Data">AP8=</BinaryString><bool name="Flag">true</bool><int name="Int">-5</int><int64 name="Long">1099511627776</int64><token name="Enum">3</token><float name="Float">INF</float>
<double name="Double">0.1</double><UDim name="UDim"><S>0.5</S><O>-7</O></UDim><UDim2 name="UDim2"><XS>0</XS><XO>1</XO><YS>0.25</YS><YO>3</YO></UDim2><Color3 name="Colour"><R>0</R><G>0.5</G><B>1</B></Color3>
<Color3uint8 name="Bytes3">4294901760</Color3uint8><Vector2 name="V2"><X>1</X><Y>3</Y></Vector2><Vector3 name="V3"><X>1</X><Y>3</Y><Z>5</Z></Vector3>
<CoordinateFrame name="Frame"><X>1</X><Y>2</Y><Z>3</Z><R00>1</R00><R01>0</R01><R02>0</R02><R10>0</R10><R11>1</R11><R12>0</R12><R20>0</R20><R21>0</R21><R22>1</R22></CoordinateFrame>
<OptionalCoordinateFrame name="Maybe"></OptionalCoordinateFrame><Ref name="Ref">B</Ref><Ref name="Lost">null</Ref><NumberSequence name="Numbers">0 1 0.5 </NumberSequence><ColorSequence name="Colours">0 1 0 1 0 </ColorSequence>
<NumberRange name="Range">1 2 </NumberRange><Rect2D name="Rect"><min><X>1</X><Y>2</Y></min><max><X>3</X><Y>4</Y></max></Rect2D><Content name="Address"><url>rbxassetid://5</url></Content>
<Font name="Font"><Family><url>fam</url></Family><Weight>700</Weight><Style>Italic</Style></Font><SharedString name="Shared">k1</SharedString><Faces name="Odd">3</Faces></Properties>
<Item class="Low" referent="B"><Properties><string name="Name">Low</string></Properties></Item></Item><SharedStrings><SharedString md5="k1">dHdv</SharedString></SharedStrings></roblox>"""


class Reader(unittest.TestCase):
    def test_every_kind_binary(self):
        t = tree(WHOLE)
        self.assertEqual((t.classes, t.names, t.parents, t.whole), ({4: "Thing", 9: "Thing"}, {4: b"Up", 9: b"Low"}, {4: -1, 9: 4}, True))
        self.assertEqual(t.unread, [("Thing", "Odd", 0x7F)])
        self.assertEqual({n: [t.props[i][n] for i in (4, 9)] for n in KINDS}, {n: v for n, (_, _, v) in KINDS.items()})
        self.assertEqual(tree(WHOLE, {0x02: str}).props[4]["Flag"], "True")

    def test_every_kind_xml(self):
        for b in (XML.encode(), b"\xef\xbb\xbf" + XML.encode(), ('<?xml version="1.0" encoding="utf-16"?>' + XML).encode("utf-16")):
            t = tree(b)
            self.assertEqual((t.classes, t.names, t.parents), ({0: "Thing", 1: "Low"}, {0: b"Up", 1: b"Low"}, {0: -1, 1: 0}))
            self.assertEqual(t.unread, [("Thing", "Odd", "Faces")])
            want = {n: v[0] for n, (_, _, v) in KINDS.items() if n not in ("Text", "Brick")}
            want.update(Code=b"x <!DOCTYPE y>", Data=b"\0\xff", Long=2 ** 40, Enum=3, Float=float("inf"), Maybe=None, Ref=1, Lost=-1)
            self.assertEqual(t.props[0], want)

    def test_rows_of_numbers(self):
        r = random.Random(1)
        for n in (0, 1, 2, 7, 1000):
            i, f = [r.randrange(-2 ** 31, 2 ** 31) for _ in range(n)], [struct.unpack("f", struct.pack("f", r.uniform(-1e6, 1e6)))[0] for _ in range(n)]
            self.assertEqual(rbx.i32s(ints(*i), 0, n), tuple(i))
            self.assertEqual(rbx.f32s(floats(*f), 0, n), tuple(f))

    def test_attributes(self):
        b = struct.pack("<I", 4) + text("s") + b"\2" + text("hey") + text("n") + b"\6" + struct.pack("<d", 2.5) + text("c") + b"\x14" + struct.pack("<3f", 1, 2, 3) + b"\2" + text("?") + b"\x63rest"
        self.assertEqual(rbx.attributes(b), [("s", 2, b"hey"), ("n", 6, 2.5), ("c", 0x14, FRAME), ("", 0x63, b"rest")])
        self.assertEqual(rbx.attributes(b""), [])
        for i in range(1, len(b) - 5):
            self.assertRaises(rbx.Damaged, rbx.attributes, b[:i])

    def test_lies_and_damage(self):
        huge = struct.pack("<I", 0) + text("Thing") + b"\0" + struct.pack("<I", 4_000_000_000)
        for b, word in ((file(part(b"INST", huge)), "more instances"), (file(part(b"INST", b"\0" * 9, 201_000_000).replace(b"INST" + b"\0" * 4, b"INST" + struct.pack("<I", 9))), "201 MB"),
                        (WHOLE[:len(WHOLE) // 2], "cut short"), (file(inst(0, "Thing", 4), prop(0, "S", 0x15, struct.pack("<I", 1001))), "too long"), (b"<roblox!nothing", "start"), (b"<html/>", "no Roblox"),
                        (b"", "no Roblox"), (b"PK\3\4", "no Roblox"), (b"<roblox>" + b"<Item>" * 402, "nested too deep"), (b"<roblox><Item><Properties>" + b"<a/>" * 100_001, "pieces"),
                        (b"<roblox><Item><b><Item/></b></Item></roblox>", "do not stand"),
                        (b'<roblox><Item><Properties><int name="n">x</int></Properties></Item></roblox>', "its value n"), (b"<roblox><Item>", "broken")):
            with self.assertRaisesRegex(rbx.Damaged, word):
                tree(b)
        for b in ('<!DOCTYPE x [<!ENTITY a "b">]><roblox/>', "<!DOCTYPE roblox><roblox/>"):
            for coded in (b.encode(), ('<?xml version="1.0" encoding="utf-16"?>' + b).encode("utf-16")):
                with self.assertRaisesRegex(rbx.Damaged, "DOCTYPE"):
                    tree(coded)
        with self.assertRaisesRegex(rbx.Damaged, "."):       # an entity nobody declared
            tree(b"<roblox><Item><Properties><string>&b;</string></Properties></Item></roblox>")

    def test_any_byte_wrong(self):
        r = random.Random(2)
        for whole in (WHOLE, XML.encode()):
            for _ in range(1500):
                b = bytearray(whole)
                for _ in range(r.randrange(1, 4)):
                    b[r.randrange(32, len(b))] = r.randrange(256)
                b = bytes(b[:r.randrange(len(b))] if r.random() < 0.2 else b)
                try:
                    tree(b)
                except rbx.Damaged as e:
                    self.assertLess(len(str(e)), 250)

    def test_limits_hold(self):
        with mock.patch.object(rbx, "MOST_NODES", 1):
            self.assertRaisesRegex(rbx.TooBig, "more instances", tree, WHOLE)
            self.assertRaisesRegex(rbx.TooBig, "more instances", tree, XML.encode())
        self.assertRaises(rbx.TooBig, lambda: rbx.Binary(io.BytesIO(WHOLE), unpacked=20))
        self.assertFalse(tree(file(inst(0, "Thing", 4), end=False)).whole)
        self.assertEqual(len(tree(b"<roblox>" + b"<Item><a/><a/><Properties/></Item>" * 60_000 + b"</roblox>").classes), 60_000)     # what is closed does not count
        held = [len(a) for w, a, _ in rbx.walk(io.BytesIO(b"<roblox>" + b'<Item><Properties><int name="a">1</int></Properties></Item>' * 5 + b"</roblox>")) if w == "props"]
        self.assertEqual(held, [1] * 5)

    def test_lz4(self):
        self.assertEqual(rbx.lz4(b"\x35abc\3\0\x10z", 13), b"abcabcabcabcz")
        self.assertEqual(rbx.lz4(b"\x35abc\3\0\x10z", 13, 5), b"abcab")
        for b, n in ((b"\x35abc\3\0", 11), (b"\x35abc\4\0", 12), (b"\x35abc\0\0", 12), (b"\xf0", 9), (b"\x90ab", 9), (b"\x1fa\1\0" + b"\xff" * 50, 40)):
            self.assertRaises(rbx.Damaged, rbx.lz4, b, n)

    def test_zstd_both_ways(self):
        import fx_base
        whole = zstd.decompress(fx_base.ZSTD_TEXT, plain=True)
        self.assertEqual(zstd.decompress(fx_base.ZSTD_TEXT), whole)
        r = random.Random(4)
        for plain in (True, False):
            self.assertEqual(zstd.decompress(fx_base.ZSTD_TEXT, limit=100, plain=plain), whole[:100])
            for cap in (10, len(whole) - 1):
                self.assertRaises(ValueError, zstd.decompress, fx_base.ZSTD_TEXT, cap, plain=plain)
            for _ in range(60):
                b = bytearray(fx_base.ZSTD_TEXT)
                b[r.randrange(len(b))] ^= 1 << r.randrange(8)
                try:
                    self.assertLessEqual(len(zstd.decompress(bytes(b), 100_000, plain=plain)), 100_000)
                except ValueError as e:
                    self.assertLess(len(str(e)), 200)

    def test_nothing_piles_up(self):
        import tracemalloc
        f = io.BytesIO(b"<roblox>" + (b"<Properties>" + b"<a/>" * 50 + b"</Properties>") * 20_000 + b"</roblox>")  # before the count: it is 4.5 MB itself
        tracemalloc.start()
        try:
            for _ in rbx.walk(f):
                pass
            self.assertLess(tracemalloc.get_traced_memory()[1], 2_000_000)
        finally:
            tracemalloc.stop()
        with self.assertRaisesRegex(rbx.Damaged, "no whole name"):
            tree(file(inst(0, "Thing", 4), prop(0, "S" * 1001, 1, text("x"))))


if __name__ == "__main__":
    unittest.main()
