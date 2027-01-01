"""Previews, made only when asked for and kept in data/cache up to a size limit. The files themselves are only read."""
from __future__ import annotations

import base64
import hashlib
import io
import json
import math
import os
import re
import struct
import subprocess
import tempfile
import threading
import time
from array import array
from pathlib import Path

from .store import IMAGE, SOUND

QUIET = 0x08000000  # no console; normal priority, as somebody waits for it
DIRECT = {".wav": "audio/wav", ".mp3": "audio/mpeg", ".ogg": "audio/ogg", ".oga": "audio/ogg", ".opus": "audio/ogg", ".flac": "audio/flac",
          ".m4a": "audio/mp4"}
DIRECT_MAX = 3_000_000
FIRST = 600         # seconds of a long recording the preview holds
BARS = 400
TOO_LONG = 120      # seconds ffmpeg gets for one preview: ten minutes of sound take it a few
PIXELS = 120_000_000
OURS = re.compile(r"[0-9a-f]{40}\.(webp|ogg|json)")


def uri(b: bytes, mime: str) -> str:
    return f"data:{mime};base64," + base64.b64encode(b).decode()


class Media:
    def __init__(self, lib, folder: Path, limit_mb: int = 400, log=lambda t: None):
        self.lib, self.dir, self.limit, self.log = lib, Path(folder), limit_mb * 1_000_000, log
        self.dir.mkdir(parents=True, exist_ok=True)
        self.two = threading.Semaphore(2)
        self.one = threading.Lock()       # one sound is worked on at a time
        self.gate = threading.Lock()
        self.want, self.proc = 0, None
        self.fresh = 0
        threading.Thread(target=self.prune, name="prune", daemon=True).start()

    # ---- the cache ---------------------------------------------------------------------------------------------------
    def _place(self, r, what: str, end: str) -> Path:
        return self.dir / (hashlib.sha1(f"{r['path'].lower()}|{r['size']}|{r['mtime']}|{what}".encode()).hexdigest() + end)

    def _have(self, p: Path):
        try:
            b = p.read_bytes()
            os.utime(p)  # used now: goes last
            return b
        except FileNotFoundError:
            return None
        except OSError as e:
            self.log(f"cache: {e}")
            return None

    def _save(self, p: Path, b: bytes) -> None:
        tmp = None
        try:
            fd, tmp = tempfile.mkstemp(dir=self.dir, suffix=".part")
            with os.fdopen(fd, "wb") as f:
                f.write(b)
            os.replace(tmp, p)
        except OSError as e:
            if not p.is_file():  # it is there when it was asked for twice and the other one is being read
                self.log(f"cache: {e}")
            if tmp:
                try:
                    os.remove(tmp)
                except FileNotFoundError:
                    pass
                except OSError as x:
                    self.log(f"cache: {x}")
            return
        self.fresh += len(b)
        if self.fresh > self.limit / 20:
            self.fresh = 0
            self.prune()

    def prune(self) -> None:
        """Over the limit: the ones used longest ago go, down to nine tenths."""
        try:
            files = []
            for e in os.scandir(self.dir):
                st = e.stat()
                if OURS.fullmatch(e.name):
                    files.append((st.st_mtime, st.st_size, e.path))
                elif e.name.endswith(".part") and st.st_mtime < time.time() - 3600:
                    os.remove(e.path)  # half written
        except OSError as e:
            self.log(f"cache: not tidied: {e}")
            return
        total = sum(f[1] for f in files)
        if total <= self.limit:
            return
        for _, size, path in sorted(files):
            try:
                os.remove(path)
                total -= size
            except OSError as e:
                self.log(f"cache: {e}")
            if total <= self.limit * 0.9:
                break

    # ---- pictures ----------------------------------------------------------------------------------------------------
    def _picture(self, fid: int):
        """The file that shows this result: itself, or the picture its pack has of a model."""
        r = self.lib.get(fid)
        if r and r["ext"] not in IMAGE:
            r = self.lib.get(r["pic"]) if r["pic"] else None
        return r

    def _shrink(self, r, side: int, frame: bool, quality=82) -> bytes | None:
        what = f"{side}{'f' if frame and r['sheet'] else ''}"
        p = self._place(r, what, ".webp")
        b = self._have(p)
        if b is not None:
            return b or None  # empty: a picture that cannot be read
        from PIL import Image
        Image.MAX_IMAGE_PIXELS = None
        out = b""
        with self.two:
            try:
                with Image.open(r["path"]) as im:
                    if im.size[0] * im.size[1] > PIXELS:
                        self.log(f"{r['path']}: too large for a preview")
                    else:
                        im.draft("RGB", (side * 2, side * 2))
                        im = plain(im)
                        if frame and r["sheet"]:
                            rows, cols, n, _ = r["sheet"].split(",")
                            rows, cols, at = int(rows), int(cols), int(n) // 3
                            w, h = im.size[0] / cols, im.size[1] / rows
                            x, y = at % cols, at // cols
                            im = im.crop((int(x * w), int(y * h), int((x + 1) * w), int((y + 1) * h)))
                        im.thumbnail((side, side))
                        o = io.BytesIO()
                        im.save(o, "WEBP", quality=quality, method=3)
                        out = o.getvalue()
            except OSError as e:
                if e.errno or not os.path.exists(r["path"]):  # not there or not readable: not kept; damage has no number
                    if not isinstance(e, FileNotFoundError):
                        self.log(f"{r['path']}: {e}")
                    return None
                self.log(f"{r['path']}: {e}")
            except Exception as e:
                self.log(f"{r['path']}: {type(e).__name__}: {e}")
        self._save(p, out)
        return out or None

    def thumbs(self, ids: list[int]) -> dict:
        return {str(i): self._show(self._picture(i), 256, True) for i in ids}

    def big(self, fid: int) -> dict:
        r = self._picture(fid)
        if r and r["ext"] == ".gif" and r["size"] < 8_000_000:  # as it is, so it moves
            try:
                return {"src": uri(Path(r["path"]).read_bytes(), "image/gif")}
            except OSError as e:
                self.log(f"{r['path']}: {e}")
                return {"src": None}
        return {"src": self._show(r, 1400, False)}

    def _show(self, r, side: int, frame: bool):
        if not r or r["ext"] not in IMAGE:
            return None
        if r["ext"] == ".svg":  # shown by an <img>, where scripts in it never run
            try:
                return uri(Path(r["path"]).read_bytes(), "image/svg+xml") if r["size"] < 300_000 else None
            except OSError as e:
                self.log(f"{r['path']}: {e}")
                return None
        b = self._shrink(r, side, frame)
        return uri(b, "image/webp") if b else None

    def sheet(self, fid: int) -> dict:
        r = self.lib.get(fid)
        if not r or not r["sheet"]:
            return {"src": None}
        b = self._shrink(r, 1536, False, 88)
        rows, cols, n, fps = r["sheet"].split(",")
        return {"src": uri(b, "image/webp") if b else None, "rows": int(rows), "cols": int(cols), "frames": int(n), "fps": float(fps)}

    # ---- sounds ------------------------------------------------------------------------------------------------------
    def sound(self, fid: int) -> dict:
        """Something the page can play and the bars of its waveform. A newer request ends an older one."""
        with self.gate:
            self.want += 1
            me = self.want
            if self.proc:
                self.proc.kill()
        r = self.lib.get(fid)
        if not r or r["ext"] not in SOUND:
            return {"ok": False, "say": "This is not a sound."}
        with self.one:
            if me != self.want:
                return {"ok": False, "old": True}
            try:
                return self._sound(r, me)
            except FileNotFoundError:
                if not os.path.exists(r["path"]):
                    return {"ok": False, "say": "The file is no longer there. Scan again to update the list."}
                return self._bare(r)
            except OSError as e:
                self.log(f"{r['path']}: {e}")
                return {"ok": False, "say": f"The file cannot be read ({e.strerror})."}

    def _direct(self, r) -> bool:
        many = re.search(r"\d+ channels", r["audio"] or "")
        return r["ext"] in DIRECT and r["size"] <= DIRECT_MAX and not many

    def _bare(self, r) -> dict:
        if r["ext"] in DIRECT and r["size"] < 20_000_000:
            return {"ok": True, "src": uri(Path(r["path"]).read_bytes(), DIRECT[r["ext"]]), "bars": [], "cut": False,
                    "note": "ffmpeg was not found, so there is no waveform."}
        return {"ok": False, "say": "ffmpeg was not found, and this file needs it to be played."}

    def _sound(self, r, me: int) -> dict:
        direct = self._direct(r)
        pb, ps = self._place(r, "bars", ".json"), self._place(r, "play", ".ogg")
        bars, play = self._have(pb), None if direct else self._have(ps)
        whole = Path(r["path"]).read_bytes() if direct else None
        if direct and bars is None:
            quick = wav_bars(whole)
            if quick:
                bars = json.dumps(quick).encode()
                self._save(pb, bars)
        if bars is None or not direct and play is None:
            tmp = self.dir / f"{ps.stem}.part"
            cmd = ["ffmpeg", "-v", "error", "-nostdin", "-y", "-protocol_whitelist", "file,pipe", "-t", str(FIRST), "-i", "file:" + r["path"]]
            if not direct:
                cmd += ["-map", "0:a:0", "-ac", "2", "-ar", "48000", "-c:a", "libopus", "-b:a", "96k", "-map_metadata", "-1", "-f", "ogg", str(tmp)]
            cmd += ["-map", "0:a:0", "-ac", "1", "-ar", "8000", "-f", "s16le", "pipe:1"]
            with self.gate:
                if me != self.want:
                    return {"ok": False, "old": True}
                slow = False
                self.proc = subprocess.Popen(cmd, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.PIPE, creationflags=QUIET)
            try:
                raw, err = self.proc.communicate(timeout=TOO_LONG)
                bad = self.proc.returncode
            except subprocess.TimeoutExpired:
                self.proc.kill()
                self.proc.communicate()
                raw, err, bad = b"", f"ffmpeg was not done after {TOO_LONG} seconds".encode(), -1
                slow = True
            finally:
                with self.gate:
                    self.proc = None
            try:
                if me != self.want:
                    return {"ok": False, "old": True}
                if bad and not raw:
                    self.log(f"{r['path']}: {err.decode('utf-8', 'replace')[-400:]}")
                    return {"ok": False, "say": "Reading this sound took too long, so it was given up. Try it again, or play it in another program." if slow
                            else "This sound could not be read. The file may be damaged."}
                if not direct:
                    play = tmp.read_bytes()
                    self._save(ps, play)
            finally:
                if not direct:
                    tmp.unlink(missing_ok=True)
            bars = json.dumps(peaks(array("h", raw[:len(raw) // 2 * 2]))).encode()
            self._save(pb, bars)
        return {"ok": True, "src": uri(whole if direct else play, DIRECT[r["ext"]] if direct else "audio/ogg"), "bars": json.loads(bars),
                "cut": bool(r["seconds"] and r["seconds"] > FIRST + 1)}

    def quiet(self) -> None:
        with self.gate:
            self.want += 1
            if self.proc:
                self.proc.kill()


def plain(im):
    """8 bits, with transparency where there is some. 16-bit greys are scaled, not cut off."""
    if im.mode in ("I", "F") or im.mode.startswith("I;16"):
        lo, hi = im.getextrema()
        return im.convert("F").point(lambda v: v * (255 / hi if hi > 255 else 1)).convert("L") if hi else im.convert("L")
    if im.mode in ("P", "LA", "PA") or "transparency" in im.info:
        return im.convert("RGBA")
    return im if im.mode in ("RGB", "RGBA", "L") else im.convert("RGB")


# How Pillow reads the samples of a wav, by (format, bits), and what turns them into 16-bit loudness. 24 bits: see below.
SAMPLES = {(1, 8): ("F;8", 256), (1, 16): ("F;16S", 1), (1, 24): ("F;16S", 1), (1, 32): ("F;32S", 1 / 65536), (3, 32): ("F;32F", 32768)}


def wav_bars(b: bytes) -> list[int] | None:
    """The bars of a plain wav without starting ffmpeg, which takes a second. None: not one of these, or damaged; ffmpeg decides."""
    if b[:4] != b"RIFF" or b[8:12] != b"WAVE":
        return None
    at, form, data = 12, None, None
    while at + 8 <= len(b) and data is None:
        name, size = struct.unpack_from("<4sI", b, at)
        at += 8
        if name == b"fmt " and size >= 16 and at + size <= len(b):
            kind, many, rate, _, step, bits = struct.unpack_from("<HHIIHH", b, at)
            if kind == 0xFFFE and size >= 26:  # the long form names the format further on
                kind = struct.unpack_from("<H", b, at + 24)[0]
            form = kind, bits
        elif name == b"data":
            data = b[at:at + size]
        at += size + size % 2
    if form not in SAMPLES or not data or many not in (1, 2) or not rate or step * 8 != many * form[1]:
        return None
    from PIL import Image
    wide, (raw, unit) = form[1] // 8, SAMPLES[form]
    n = min(len(data) // (wide * many), FIRST * rate)
    if not n:
        return None
    data = data[:n * many * wide]
    if wide == 3:  # the two upper bytes of each sample
        two = bytearray(n * many * 2)
        two[::2], two[1::2] = data[1::3], data[2::3]
        data = bytes(two)
    im = Image.frombytes("F", (many, n), data, "raw", raw)
    if wide == 1:
        im = im.point(lambda v: v * 1 - 128)
    if many == 2:
        im = im.reduce((2, 1))
    loud = array("f", im.resize((1, -(-n * 8000 // rate)), Image.Resampling.LANCZOS).tobytes())
    return peaks(loud, unit) if math.isfinite(sum(loud)) else None  # a sample that is no number (NaN) spoils the sum


def peaks(a: array, unit: float = 1) -> list[int]:
    if not a:
        return []
    n = min(BARS, len(a))
    out = []
    for i in range(n):
        part = a[i * len(a) // n:(i + 1) * len(a) // n]
        out.append(min(max(max(part), -min(part)) * unit, 32767))
    top = max(out)
    return [round(v * 100 / top) for v in out] if top > 32 else [0] * n
