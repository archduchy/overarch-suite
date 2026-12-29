import base64
import io
import shutil
import subprocess
import unittest

from PIL import Image

from common import Bench, pic, tone
from app import media


class MediaTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        b = cls.b = Bench()
        tone(b.sounds / "long.wav", 40, 300, 48000, 2)
        run = lambda *a: subprocess.run(["ffmpeg", "-v", "error", "-y", *map(str, a)], check=True, creationflags=0x08000000, stdin=subprocess.DEVNULL)
        run("-i", b.sounds / "loose.wav", b.sounds / "o.ogg")
        run("-i", b.sounds / "loose.wav", "-c:a", "pcm_s24le", b.sounds / "deep.wav")
        run("-i", b.sounds / "loose.wav", b.sounds / "x.aiff")
        (b.sounds / "broken.wav").write_bytes(b"RIFF\x00\x00")
        (b.packs / "icons" / "bad.png").write_bytes(b"no picture")
        pic(b.packs / "icons" / "t.tga", (9, 9, 9), (300, 100))
        b.scan()
        cls.lib = b.lib()
        cls.m = media.Media(cls.lib, b.data / "cache", 20)
        cls.id = staticmethod(lambda n: cls.lib.db.execute("SELECT id FROM files WHERE name=? ORDER BY lead DESC", (n,)).fetchone()[0])

    @classmethod
    def tearDownClass(cls):
        cls.lib.close()
        cls.b.clean()

    def test_sounds(self):
        before = self.b.everything()
        for n in ("creak_01.wav", "o.ogg", "deep.wav", "x.aiff", "long.wav"):
            r = self.m.sound(self.id(n))
            self.assertTrue(r.get("ok"), (n, r))
            head, body = r["src"].split(",")
            self.assertTrue(head.startswith("data:audio/"), head)
            self.assertGreater(len(base64.b64decode(body)), 500)
            self.assertTrue(0 < len(r["bars"]) <= 400 and max(r["bars"]) <= 100 and max(r["bars"]) > 10, (n, r["bars"][:9]))
        self.assertLess(len(r["src"]), 3_000_000)  # the 7.7 MB recording is made smaller for the preview
        self.assertEqual(self.m.sound(self.id("long.wav")), r)  # second time from the cache
        r = self.m.sound(self.id("broken.wav"))
        self.assertFalse(r["ok"])
        self.assertTrue(r["say"])
        self.assertFalse(self.m.sound(999999)["ok"])
        self.assertEqual(self.b.everything(), before)

    def test_pictures(self):
        def size(u):
            return Image.open(io.BytesIO(base64.b64decode(u.split(",")[1]))).size
        ids = [self.id(n) for n in ("heart.png", "bad.png", "barrel.glb", "tree.glb", "flipbook.png", "t.tga", "creak_01.wav")]
        t = self.m.thumbs(ids)
        self.assertEqual([bool(t[str(i)]) for i in ids], [True, False, True, False, True, True, False])
        self.assertEqual(size(t[str(ids[4])]), (64, 64))  # one frame of the 4 by 4 sheet
        self.assertEqual(size(t[str(ids[5])]), (256, 85))
        s = self.m.sheet(ids[4])
        self.assertEqual((s["rows"], s["cols"], s["frames"], s["fps"]), (4, 4, 14, 20))
        self.assertIsNone(self.m.big(ids[1])["src"])

    def test_cache_stays_under_its_limit(self):
        m = media.Media(self.lib, self.b.data / "small", 1)
        for i in range(30):
            m._save(m.dir / (f"{i:040x}.webp"), b"x" * 100_000)
        m.prune()
        self.assertLessEqual(sum(p.stat().st_size for p in m.dir.iterdir()), 1_000_000)
        self.assertTrue((m.dir / f"{29:040x}.webp").exists())
        (m.dir / "note.txt").write_text("not ours")
        m.prune()
        self.assertTrue((m.dir / "note.txt").exists())
        shutil.rmtree(m.dir)


if __name__ == "__main__":
    unittest.main()
