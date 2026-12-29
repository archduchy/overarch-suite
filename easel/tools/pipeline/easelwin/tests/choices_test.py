"""The kept choices and their way over from the old window, on made-up files only. No window, no browser.
Run: python -B choices_test.py. One line per check, ends with 1 if one failed."""
import importlib.util
import json
import struct
import sys
import tempfile
import shutil
from pathlib import Path

sys.dont_write_bytecode = True
HERE = Path(__file__).resolve().parent


def load(name):
    s = importlib.util.spec_from_file_location(name, HERE.parent / f"{name}.py")
    m = importlib.util.module_from_spec(s)
    s.loader.exec_module(m)
    return m


kept, old = load("kept"), load("oldchoices")
bad = []


def check(name, ok, more=""):
    print(("ok    " if ok else "FAIL  ") + name + (f"  {more}" if not ok else ""), flush=True)
    if not ok:
        bad.append(name)


def fails(f, *kinds):
    try:
        f()
    except kinds:
        return True
    return False


# ---- a small LevelDB writer, after the file format's own description
def vi(n):
    out = b""
    while n > 127:
        out, n = out + bytes([n & 127 | 128]), n >> 7
    return out + bytes([n])


def ps(b):
    return vi(len(b)) + b


def log_file(records):
    out = b""
    for r in records:
        first = True
        while True:
            room = 32768 - len(out) % 32768
            if room < 7:
                out, room = out + b"\0" * room, 32768
            part, r = r[:room - 7], r[room - 7:]
            kind = (1 if not r else 2) if first else (4 if not r else 3)
            out += b"crc." + struct.pack("<HB", len(part), kind) + part
            first = False
            if not r:
                break
    return out


def batch(seq, entries):
    return struct.pack("<QI", seq, len(entries)) + b"".join(
        b"\0" + ps(k) if v is None else b"\1" + ps(k) + ps(v) for k, v in entries)


def snappy(b):
    """Packs repeats of at least 8 as copies, so that both kinds of pieces are there."""
    out, i, lit = vi(len(b)), 0, b""

    def flush(lit):
        res = b""
        while lit:
            p, lit = lit[:70], lit[70:]
            res += (bytes([len(p) - 1 << 2]) if len(p) <= 60 else bytes([60 << 2, len(p) - 1])) + p
        return res
    while i < len(b):
        n, at = 0, b.rfind(b[i:i + 8], 0, i) if i + 8 <= len(b) else -1
        if at >= 0:
            while n < 64 and i + n < len(b) and b[at + n] == b[i + n]:
                n += 1
            out, lit = out + flush(lit) + bytes([n - 1 << 2 | 2]) + struct.pack("<H", i - at), b""
            i += n
        else:
            lit, i = lit + b[i:i + 1], i + 1
    return out + flush(lit)


def block(pairs, pack):
    out, last = b"", b""
    for k, v in pairs:
        same = 0
        while same < min(len(last), len(k)) and last[same] == k[same]:
            same += 1
        out, last = out + vi(same) + vi(len(k) - same) + vi(len(v)) + k[same:] + v, k
    out += struct.pack("<II", 0, 1)
    return (snappy(out) + b"\1" if pack else out + b"\0") + b"crc."


def table(entries, pack):
    """entries: (key, seq, value or None), sorted"""
    pairs = [(k + struct.pack("<Q", seq << 8 | (v is not None)), v or b"") for k, seq, v in entries]
    a = block(pairs, pack)
    i = block([(pairs[-1][0], vi(0) + vi(len(a) - 5))], pack)
    foot = vi(0) + vi(0) + vi(len(a)) + vi(len(i) - 5)
    return a + i + foot.ljust(40, b"\0") + struct.pack("<Q", 0xDB4775248B80FB57)


def key(port, name, host="http://127.0.0.1"):
    return f"_{host}:{port}".encode() + b"\0\1" + name.encode("latin-1")


def one(text):
    return b"\1" + text.encode("latin-1")


def profile(root, tables, logs, dead=(), log_no=9):
    """tables/logs: {number: bytes}; dead: tables that lie there and no longer count"""
    d = root.joinpath(*old.WHERE)
    d.mkdir(parents=True)
    edit = vi(1) + ps(b"leveldb.BytewiseComparator") + vi(2) + vi(log_no) + vi(9) + vi(0) + vi(3) + vi(50) + vi(4) + vi(99)
    for n in tables:
        edit += vi(7) + vi(0) + vi(n) + vi(1) + ps(b"a" * 9) + ps(b"z" * 9)
    gone = vi(5) + vi(1) + ps(b"k" * 9) + b"".join(vi(6) + vi(0) + vi(n) for n in dead)
    (d / "MANIFEST-000007").write_bytes(log_file([edit, gone]))
    (d / "CURRENT").write_text("MANIFEST-000007\n")
    (d / "LOCK").write_bytes(b"")
    (d / "LOG").write_text("chatter")
    for n, b in tables.items():
        (d / f"{n:06d}.ldb").write_bytes(b)
    for n, b in logs.items():
        (d / f"{n:06d}.log").write_bytes(b)
    return d


def state(d):
    return {p.name: (p.read_bytes(), p.stat().st_mtime_ns) for p in d.iterdir()}


def reading(tmp):
    cards = json.dumps({f"wave-rig/{i}": {"speed": 0.5, "hold": True} for i in range(3000)})  # longer than one log block
    p = tmp / "a"
    d = profile(p, {
        3: table([(key(8765, "pah-sort"), 5, one("name")), (key(8765, "pah-view"), 4, one("reqs"))], True),
        4: table([(key(8765, "pah-flash"), 3, one("1")), (key(8765, "pah-zoom"), 8, None), (key(8765, "pah-zoom"), 2, one("3"))], False),
        5: table([(key(8765, "pah-ghost"), 1, one("back again"))], True)}, {
        6: log_file([batch(90, [(key(8765, "pah-view"), one("from a log that no longer counts"))])]),
        9: log_file([batch(20, [(key(8765, "pah-view"), one("anims")), (key(8765, "pah-cards"), one(cards))]),
                     batch(30, [(key(8766, "pah-view"), one("tests")), (key(8766, "pah-sound"), one("1"))]),
                     batch(40, [(key(8765, "pah-char"), b"\0" + "Königin 女王".encode("utf-16-le")), (key(8765, "pah-flash"), None),
                                (key(8765, "other"), one("not ours")), (key(9999, "pah-sort"), one("wrong port")),
                                (key(8765, "pah-sort", "https://example.com"), one("wrong site")), (b"META:http://127.0.0.1:8765", b"\x08\x01"), (b"VERSION", b"1")])])},
        dead=(5,))
    was = state(d)
    got = old.read(p)
    check("sorted tables, packed and not, and the log", got.get("sort") == "name" and got.get("cards") == cards, {k: v[:60] for k, v in got.items()})
    check("the newest writing of a name counts, also from another port", got.get("view") == "tests" and got.get("sound") == "1", got.get("view"))
    check("what was taken out stays out", "zoom" not in got and "flash" not in got, sorted(got))
    check("files that no longer count bring nothing back", "ghost" not in got, sorted(got))
    check("other letters than ours", got.get("char") == "Königin 女王", got.get("char"))
    check("only our names, ports and address", set(got) == {"sort", "cards", "view", "sound", "char"}, sorted(got))
    check("the old profile is as it was", state(d) == was)
    check("no copy is left", not list(Path(tempfile.gettempdir()).glob("easel-old-*")))
    check("no old window: nothing, and no error", old.read(tmp / "none") == {})
    n = 9
    b = (d / f"{n:06d}.log").read_bytes()
    (d / f"{n:06d}.log").write_bytes(b + b"\1\2\3\4\xff\x7f\1half")  # killed while writing
    check("a torn end costs only what was being written", old.read(p) == got)
    (d / "000003.ldb").unlink()
    check("a missing table is an error, not fewer choices", fails(lambda: old.read(p), ValueError))
    (d / "000003.ldb").write_bytes(b"x" * 100)
    check("a damaged table too", fails(lambda: old.read(p), ValueError))
    check("no copy is left after an error", not list(Path(tempfile.gettempdir()).glob("easel-old-*")))
    b = b"abc" * 50 + bytes(range(200)) + b"abc" * 50
    check("packed text comes back", old.unsnappy(snappy(b)) == b)


def keeping(tmp):
    disk, said, state = {}, [], {"read": True, "write": True, "writes": 0}

    def read(name):
        if not state["read"]:
            raise OSError("busy")
        return json.loads(disk[name]) if name in disk else {}

    def write(name, d):
        if not state["write"]:
            return False
        disk[name] = json.dumps(d)
        state["writes"] += 1
        return True
    new = lambda first=None: kept.Kept(read, write, said.append, first)
    asked = []

    def first():
        asked.append(1)
        return {"view": "anims", "sent:anim-wave:2-Second arm": "1", "secret": "x", "zoom": 3}
    k = new(first)
    check("the old choices come along, only the known ones", k.start() == {"view": "anims", "sent:anim-wave:2-Second arm": "1"}, k.start())
    check("and are on the disk at once", json.loads(disk[kept.FILE])["v"] == k.start())
    check("a choice is on the disk when it says so", k.keep({"zoom": "2"}) == {"ok": True} and json.loads(disk[kept.FILE])["v"]["zoom"] == "2")
    n = state["writes"]
    check("the same choice again writes nothing", k.keep({"zoom": "2"}) == {"ok": True} and state["writes"] == n)
    check("taking one out", k.keep({"view": None}) == {"ok": True} and "view" not in new().start())
    check("the next start asks the old window no more", new(first).start() == {"zoom": "2", "sent:anim-wave:2-Second arm": "1"} and len(asked) == 1, asked)
    was, state["read"] = dict(disk), False
    k = new(first)
    check("a file that can't be read just now is never written over", k.start() == {} and k.keep({"zoom": "1"}) == {"ok": False} and disk == was and len(asked) == 1)
    check("the choice of that moment still counts in this window", k.start() == {"zoom": "1"})
    state["read"] = True
    check("then it is kept when it is sent again", k.keep({"zoom": "1"}) == {"ok": True} and new().start() == {"zoom": "1", "sent:anim-wave:2-Second arm": "1"})
    state["write"] = False
    check("not on the disk: it says no", k.keep({"zoom": "3"}) == {"ok": False} and new().start()["zoom"] == "1")
    state["write"] = True
    check("and yes the next time", k.keep({"zoom": "3"}) == {"ok": True} and new().start()["zoom"] == "3")
    disk.clear()

    def torn():
        raise old.Damaged("made up")
    k = new(torn)
    check("the old window can't be read: nothing says it was brought along", k.start() == {} and k.keep({"view": "reqs"}) == {"ok": False} and not disk)
    check("the next start brings them along", new(first).start()["view"] == "anims")
    k = new()
    for x, want in (({"view": "a"}, True), ({"view": None}, True), ({"sent:x y.z:1-Ä": "1"}, True), ({}, False), ({"other": "a"}, False), ({"view": 1}, False),
                    ({"view\n": "a"}, False), ({"sent:": "1"}, False), ({"sent:a\nb": "1"}, False), ({"view": "a" * 2_000_001}, False), ([], False), ({1: "a"}, False)):
        check(f"what the page may send: {str(x)[:40]}", k.fits(x) is want)


def make_profile(root, values):
    """A whole old profile with these choices, for app_test.py."""
    profile(root, {}, {9: log_file([batch(1, [(key(8765, "pah-" + k), one(v)) for k, v in values.items()])])})


if __name__ == "__main__":
    tmp = Path(tempfile.mkdtemp(prefix="easel-choices-"))
    try:
        reading(tmp)
        keeping(tmp)
    finally:
        shutil.rmtree(tmp, ignore_errors=True)
    print(f"{len(bad)} failed" if bad else "all ok")
    sys.exit(1 if bad else 0)
