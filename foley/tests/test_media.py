import base64
import io
import math
import shutil
import struct
import subprocess
import unittest
from unittest import mock
from array import array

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

    def test_ffmpeg_that_never_ends_is_given_up(self):
        import sys
        import threading
        real, made = subprocess.Popen, []

        def hang(cmd, **k):
            made.append(real([sys.executable, "-c", "import time; time.sleep(60)"], **k))
            return made[-1]
        got = []
        with mock.patch.object(media.subprocess, "Popen", hang), mock.patch.object(media, "TOO_LONG", 1, create=True):
            t = threading.Thread(target=lambda: got.append(self.m.sound(self.id("x.aiff"))), daemon=True)
            self.m.forget("x.aiff") if hasattr(self.m, "forget") else shutil.rmtree(self.m.dir, ignore_errors=True)
            self.m.dir.mkdir(exist_ok=True)
            t.start()
            t.join(20)
            waits = t.is_alive()
            for p in made:
                p.kill()
            t.join(20)
        self.assertFalse(waits)
        self.assertIn("took too long", got[0]["say"])
        self.assertEqual([p.poll() is None for p in made], [False])
        self.assertTrue(self.m.sound(self.id("x.aiff"))["ok"])  # and the next try is a fresh one

    def test_waveform_without_ffmpeg(self):
        """Every kind of plain wav gives the bars ffmpeg gives; anything else is left to ffmpeg."""
        rate, n = 44100, 44100
        curve = [math.sin(i / 14) * (i / n) for i in range(n)]
        kinds = {(1, 8): lambda v: struct.pack("B", round(v * 127) + 128), (1, 16): lambda v: struct.pack("<h", round(v * 32767)),
                 (1, 24): lambda v: struct.pack("<i", round(v * 8388607))[:3], (1, 32): lambda v: struct.pack("<i", round(v * 2147483000)),
                 (3, 32): lambda v: struct.pack("<f", v)}
        for (kind, bits), one in kinds.items():
            for many in (1, 2):
                data = b"".join(one(v) * many for v in curve)
                form = struct.pack("<HHIIHH", kind, many, rate, rate * many * bits // 8, many * bits // 8, bits)
                junk = b"odd " + struct.pack("<I", 3) + b"abc\0"
                body = b"WAVEfmt " + struct.pack("<I", 16) + form + junk + b"data" + struct.pack("<I", len(data)) + data
                b = b"RIFF" + struct.pack("<I", len(body)) + body
                raw = subprocess.run(["ffmpeg", "-v", "error", "-i", "pipe:0", "-ac", "1", "-ar", "8000", "-f", "s16le", "pipe:1"], input=b,
                                     capture_output=True, check=True).stdout
                want, got = media.peaks(array("h", raw)), media.wav_bars(b)
                self.assertEqual(len(got), len(want))
                self.assertLessEqual(max(abs(x - y) for x, y in zip(got, want)), 3, (kind, bits, many))
                for bad in (b"", b[:30], b[:44], b"RIFX" + b[4:], b.replace(form, form[:2] + b"\x06\0" + form[4:])):
                    self.assertIsNone(media.wav_bars(bad))

    def test_a_wav_with_broken_samples_still_plays(self):
        """Samples that are no number or endless: ffmpeg makes the bars, wherever they stand."""
        n = 44100
        for many in (1, 2):
            for bad in (math.nan, math.inf, -math.inf):
                for at in (0, 1, n // 2, n // 2 + 777, n * many - 1):
                    v = array("f", (math.sin(i / 14) / 2 for i in range(n) for _ in range(many)))
                    v[at] = bad
                    body = (b"WAVEfmt " + struct.pack("<IHHIIHH", 16, 3, many, n, n * many * 4, many * 4, 32) +
                            b"data" + struct.pack("<I", len(v) * 4) + v.tobytes())
                    self.assertIsNone(media.wav_bars(b"RIFF" + struct.pack("<I", len(body)) + body), (many, bad, at))
        f = self.b.sounds / "creak_nan.wav"
        f.write_bytes(b"RIFF" + struct.pack("<I", len(body)) + body)
        self.addCleanup(f.unlink)
        self.b.scan()
        r = self.m.sound(self.id(f.name))
        self.assertTrue(r["ok"], r)
        self.assertTrue(r["bars"] and max(r["bars"]) <= 100, r["bars"][:9])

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
