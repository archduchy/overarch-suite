"""A small made-up library in a temporary folder: sounds with a manifest, a 3D pack, a flipbook, two projects."""
import csv
import json
import math
import struct
import sys
import tempfile
import time
import wave
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent))
from PIL import Image  # noqa: E402

from app import config, scan, store  # noqa: E402


def tone(p: Path, seconds=0.5, hz=440, rate=22050, channels=1):
    p.parent.mkdir(parents=True, exist_ok=True)
    with wave.open(str(p), "wb") as w:
        w.setnchannels(channels), w.setsampwidth(2), w.setframerate(rate)
        w.writeframes(b"".join(struct.pack("<h", int(9000 * math.sin(i * hz * 6.283 / rate))) * channels for i in range(int(seconds * rate))))


def pic(p: Path, color=(200, 60, 60), size=(64, 64), mode="RGB"):
    p.parent.mkdir(parents=True, exist_ok=True)
    Image.new(mode, size, color).save(p)


class Bench:
    def __init__(self):
        self.tmp = tempfile.TemporaryDirectory(prefix="foleytest-", ignore_cleanup_errors=True)
        r = self.root = Path(self.tmp.name).resolve()
        s, k, p = r / "sounds", r / "packs", r / "projects"
        self.sounds, self.packs, self.projects, self.data = s, k, p, r / "data"
        tone(s / "doors" / "creak_01.wav", 0.5, 300)
        tone(s / "doors" / "SlamHeavy02.wav", 1.5, 200)
        tone(s / "loose.wav", 0.4, 500)
        tone(s / "music" / "theme.wav", 2, 600)
        with open(s / "doors" / "_manifest.csv", "w", newline="", encoding="utf-8") as f:
            w = csv.writer(f)
            w.writerow("id,file,name,username,license,url,tags".split(","))
            w.writerow(["1", "creak_01.wav", "Old door creak <img src=x onerror=window.pwned=1>", "Anna", "http://creativecommons.org/publicdomain/zero/1.0/", "https://freesound.org/s/1/", "door wood creaking"])
            w.writerow(["2", "SlamHeavy02.wav", "Heavy slam", "Bob", "https://creativecommons.org/licenses/by/4.0/", "https://freesound.org/s/2/", "door slam"])
            w.writerow(["3", "..\\..\\evil.wav", "x", "x", "CC0", "", ""])
        for fmt, ext in (("OBJ format", "obj"), ("FBX format", "fbx"), ("GLB format", "glb")):
            d = k / "kit" / "Models" / fmt
            d.mkdir(parents=True)
            for n in ("barrel", "tree"):
                (d / f"{n}.{ext}").write_bytes(f"{fmt} {n}\n".encode() + (b"mtllib barrel.mtl\n" if ext == "obj" and n == "barrel" else b""))
        obj = k / "kit" / "Models" / "OBJ format"
        (obj / "barrel.mtl").write_text("newmtl a\nmap_Kd Textures/colormap.png\n")
        pic(obj / "Textures" / "colormap.png", (1, 2, 3))
        pic(k / "kit" / "Previews" / "barrel.png", (0, 200, 0))
        pic(k / "kit" / "Preview.png", (0, 0, 200))
        (k / "kit" / "License.txt").write_text("License: (Creative Commons Zero, CC0)\nhttp://creativecommons.org/publicdomain/zero/1.0/")
        (k / "LICENSES.md").write_text("## Kenney \u2014 2 packs, CC0\n\n| folder | page |\n|---|---|\n| `kit` | https://kenney.nl/kit |\n| `odd` | https://x.test/odd |\n", encoding="utf-8")
        (k / "odd").mkdir()
        (k / "odd" / "rock.glb").write_bytes(b"rock")
        (k / "odd" / "License_Standard.txt").write_text("Odd Asset License (OAL) v1.0\nDo not resell.")
        fx = k / "flipbook" / "smoke" / "puff"
        pic(fx / "flipbook.png", (250, 250, 250, 120), (256, 256), "RGBA")
        pic(fx / "preview.png")
        (fx / "info.json").write_text(json.dumps({"title": "Smoke puff", "license": "cc0", "author": "Cy", "page": "https://o.test/a", "source": "x", "rows": 4, "cols": 4, "frames": 14,
                                                  "roblox": {"Texture": "flipbook.png", "FlipbookFramerate": 20}}))
        pic(k / "icons" / "heart.png", (255, 0, 0, 255), (32, 32), "RGBA")
        (p / "Game One" / "assets").mkdir(parents=True)
        (p / "Game Two").mkdir()
        (p / "skipme").mkdir()
        (p / "Game One" / "assets" / "door.wav").write_bytes((s / "doors" / "creak_01.wav").read_bytes())
        tone(p / "Game One" / "assets" / "loose.wav", 0.4, 777)  # same name and size, other content
        (r / "registry.jsonl").write_text(json.dumps({"path": str(k / "icons" / "heart.png"), "license": "cc-by", "license_url": "https://creativecommons.org/licenses/by/3.0/", "author": "Di",
                                                      "page": "https://g.test/h", "title": "Heart", "tags": ["love"], "games": ["game-two"]}) + "\nnot json\n")
        self.settings = r / "settings.json"
        self.write()

    def write(self, **more):
        d = {"sources": [{"id": "sounds", "name": "Sounds", "folder": str(self.sounds)}, {"id": "packs", "name": "Packs", "folder": str(self.packs)}],
             "catalogues": {"registry": str(self.root / "registry.jsonl")}, "projects": {"inside": str(self.projects), "skip": ["skipme"]}, "cache_mb": 20, **more}
        self.settings.write_text(json.dumps(d), encoding="utf-8")
        return self.settings

    def cfg(self):
        return config.load(self.settings)

    def scan(self, say=lambda d: None):
        self.log = []
        return scan.Scan(self.cfg(), self.data, say, self.log.append).run()

    def lib(self):
        return store.Library(self.data)

    def everything(self) -> dict:
        """path -> (size, time) of every file outside Foley's data folder: to show that nothing was touched."""
        return {str(p): (p.stat().st_size, p.stat().st_mtime_ns) for p in self.root.rglob("*") if p.is_file() and self.data not in p.parents}

    def clean(self):
        self.tmp.cleanup()


def wait(test, seconds=20):
    end = time.monotonic() + seconds
    while time.monotonic() < end:
        if test():
            return True
        time.sleep(0.05)
    return False
