"""What the desk's tests share: a made-up project in a temp folder, and every call through the same way a session's call takes."""
import json
import os
import shutil
import struct
import sys
import tempfile
import unittest
import zlib
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from link import folders  # noqa: E402
from link.safe import Refused  # noqa: E402
from link.tools import Tools  # noqa: E402


def png(p: Path, colour=(200, 40, 40), size=(24, 16), more=b"", mark=None) -> Path:
    """A picture of one colour; mark: a second colour for its upper left quarter."""
    rows = b"".join(b"\0" + b"".join(bytes(mark if mark and x < size[0] // 2 and y < size[1] // 2 else colour) for x in range(size[0])) for y in range(size[1]))
    part = lambda k, d: struct.pack(">I", len(d)) + k + d + struct.pack(">I", zlib.crc32(k + d))
    p.parent.mkdir(parents=True, exist_ok=True)
    p.write_bytes(b"\x89PNG\r\n\x1a\n" + part(b"IHDR", struct.pack(">IIBBBBB", *size, 8, 2, 0, 0, 0)) + (part(b"tEXt", more) if more else b"") + part(b"IDAT", zlib.compress(rows)) + part(b"IEND", b""))
    return p


def put(p: Path, s) -> Path:
    p.parent.mkdir(parents=True, exist_ok=True)
    p.write_bytes(s if isinstance(s, bytes) else (s if isinstance(s, str) else json.dumps(s)).encode("utf-8"))
    return p


class Base(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(os.path.realpath(tempfile.mkdtemp(prefix="ovdesk-test-")))
        self.over, self.game, self.more = self.tmp / "overarch", self.tmp / "My Game", self.tmp / "more"
        for d in (self.over, self.game, self.more):
            d.mkdir()
        self.tools = Tools(ROOT, project=str(ROOT), way="cli")
        self.home()
        self.shelf = self.game / "project-shelf"

    def home(self, *allowed, project=None):
        put(self.over / "data/link/folders.json", {"folders": [str(p) for p in allowed or [self.more]]})
        folders.begin(self.over, project or self.game, guarded=([], []))

    def tearDown(self):
        shutil.rmtree(self.tmp, ignore_errors=True)

    def do(self, tool, may_change=True, **a):
        return self.tools.do("overarch", tool, a, may_change)

    def no(self, part, tool, **a):
        with self.assertRaises(Refused) as e:
            self.do(tool, **a)
        self.assertRegex(str(e.exception), part)
