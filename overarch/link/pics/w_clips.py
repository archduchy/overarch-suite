"""Frames from anything that moves: a flipbook sheet, a GIF, a video, a list of pictures. And back into a video."""
from __future__ import annotations

import json
import re
import subprocess
from pathlib import Path

import numpy as np
from PIL import Image, ImageSequence

from w_base import Bad, as_rgba, fit, name_of, open_rgba, opened, resize, weight

VIDEO = {".mp4": "mov", ".mov": "mov", ".m4v": "mov", ".webm": "matroska", ".mkv": "matroska", ".avi": "avi"}
QUIET = ["-hide_banner", "-nostdin", "-loglevel", "error"]
MOST_FRAMES = 1200


def tool(cmd: list[str], feed=None, seconds=280) -> subprocess.CompletedProcess:
    try:
        return subprocess.run(cmd, input=feed, stdin=subprocess.DEVNULL if feed is None else None, capture_output=True, timeout=seconds)
    except FileNotFoundError:
        raise Bad(f"{cmd[0]} is not installed or not in PATH, so videos can't be read or written here.") from None
    except subprocess.TimeoutExpired:
        raise Bad(f"{cmd[0]} took longer than {seconds} seconds and was stopped.") from None


def source_args(path: str) -> list[str]:
    """Only files, and only as the kind their name says, so a playlist dressed up as a video can't fetch anything."""
    kind = VIDEO.get(Path(path).suffix.lower())
    if not kind:
        raise Bad(f"{name_of(path)}: this kind of file is not read as a video ({', '.join(sorted(VIDEO))}).")
    return ["-protocol_whitelist", "file", "-f", kind, "-i", path]


def said(p) -> str:
    rows = [x.strip() for x in p.stderr.decode("utf-8", "replace").splitlines() if x.strip()]
    return re.sub(r"[A-Za-z]:[\\/]\S+", "the file", rows[-1])[:200] if rows else "no reason given"


def probe(path: str) -> dict:
    p = tool(["ffprobe", "-v", "error", "-show_streams", "-show_format", "-of", "json", *source_args(path)], seconds=60)
    if p.returncode:
        raise Bad(f"{name_of(path)} can't be read as a video: {said(p)}.")
    d = json.loads(p.stdout or b"{}")
    v = next((s for s in d.get("streams", []) if s.get("codec_type") == "video"), None)
    a = [s for s in d.get("streams", []) if s.get("codec_type") == "audio"]
    if v is None:
        raise Bad(f"{name_of(path)} has no picture in it, only sound.")

    def rate(s):
        x, _, y = str(s or "0/1").partition("/")
        return float(x) / float(y or 1) if float(y or 1) else 0.0
    turn = next((int(x.get("rotation", 0)) for x in v.get("side_data_list", []) if "rotation" in x), 0)
    w, h = int(v["width"]), int(v["height"])
    if abs(turn) % 180 == 90:
        w, h = h, w
    seconds = float(v.get("duration") or d.get("format", {}).get("duration") or 0)
    return {"w": w, "h": h, "fps": rate(v.get("avg_frame_rate")) or rate(v.get("r_frame_rate")) or 25.0,
            "seconds": seconds or float(d.get("format", {}).get("duration") or 0), "codec": v.get("codec_name", "?"),
            "pixels": v.get("pix_fmt", "?"), "bytes": int(d.get("format", {}).get("size") or 0),
            "total": float(d.get("format", {}).get("duration") or seconds),
            "sound": [{"codec": s.get("codec_name", "?"), "rate": int(s.get("sample_rate") or 0), "channels": int(s.get("channels") or 0),
                       "seconds": float(s.get("duration") or 0)} for s in a]}


def parse_grid(text: str) -> tuple[int, int]:
    m = re.fullmatch(r"\s*(\d{1,2})\s*[xX×]\s*(\d{1,2})\s*", str(text))
    if not m or not 1 <= int(m[1]) <= 16 or not 1 <= int(m[2]) <= 16:
        raise Bad(f"The grid “{text}” should look like 8x8 (columns x rows, 1 to 16 each).")
    return int(m[1]), int(m[2])


def guess_grid(im: Image.Image) -> tuple[int, int] | None:
    """The finest of 8x8, 4x4 and 2x2 whose cell borders are empty. None when no border is."""
    n = 512
    w = weight(im if max(im.size) <= n else im.resize((n, n), Image.BOX))
    mean = float(w.mean())
    if mean < 1e-4:
        return None
    for g in (8, 4, 2):
        ys = [round(w.shape[0] * i / g) for i in range(1, g)]
        xs = [round(w.shape[1] * i / g) for i in range(1, g)]
        lines = np.concatenate([np.minimum(w[y - 1], w[y]) for y in ys] + [np.minimum(w[:, x - 1], w[:, x]) for x in xs])
        if float(lines.mean()) < 0.12 * mean:
            return g, g
    return None


class Clip:
    """Frames 0..n-1 of one source, read in one pass and only at the size asked for."""

    def __init__(self, src: dict, fps: float = 0):
        self.src, self.kind = src, src["kind"]
        self.guessed = False
        self.sheet = None
        if self.kind == "frames":
            self.paths = src["paths"]
            if not self.paths:
                raise Bad("There are no pictures in that folder.")
            self.name = f"{len(self.paths)} pictures"
            self.n, self.fps = len(self.paths), fps or 24.0
            with opened(self.paths[0]) as im:
                self.w, self.h = im.size
            return
        self.path = src["path"]
        self.name = name_of(self.path)
        if Path(self.path).suffix.lower() in VIDEO:
            self.kind = "video"
            i = self.info = probe(self.path)
            self.w, self.h = i["w"], i["h"]
            start, end = src.get("start", 0.0), src.get("end") or i["seconds"]
            if start >= i["seconds"] > 0:
                raise Bad(f"{self.name} is only {i['seconds']:.2f} s long, so nothing starts at {start:.2f} s.")
            self.start, self.seconds = start, max(0.04, min(end, i["seconds"] or end) - start)
            self.fps = min(fps or i["fps"], 60.0)
            self.n = max(1, round(self.seconds * self.fps))
            return
        im = opened(self.path)
        if src.get("grid") is None and getattr(im, "n_frames", 1) > 1:
            self.kind = "moving"
            times = []
            for f in ImageSequence.Iterator(im):
                times.append(max(20, f.info.get("duration", 100) or 100))
                if len(times) > MOST_FRAMES:
                    raise Bad(f"{self.name} has more than {MOST_FRAMES} frames.")
            self.n, self.times = len(times), times
            self.w, self.h = im.size
            self.fps = fps or 1000 * len(times) / sum(times)
            im.close()
            return
        im.close()
        self.kind = "sheet"
        self.sheet = open_rgba(self.path)
        g = src.get("grid")
        if g:
            self.cols, self.rows = parse_grid(g)
        else:
            found = guess_grid(self.sheet)
            if not found:
                raise Bad(f"{self.name}: I can't tell its grid. Give `grid`, such as 8x8.")
            (self.cols, self.rows), self.guessed = found, True
        self.w, self.h = self.sheet.width // self.cols, self.sheet.height // self.rows
        if self.w < 4 or self.h < 4:
            raise Bad(f"{self.name} ({self.sheet.width} x {self.sheet.height} px) is too small for a {self.cols}x{self.rows} grid.")
        self.n = min(self.cols * self.rows, src.get("count") or 999)
        self.fps = fps or 24.0

    @property
    def grid(self) -> str:
        return f"{self.cols}x{self.rows}" if self.kind == "sheet" else ""

    def cell(self, i: int) -> Image.Image:
        W, H = self.sheet.size
        c, r = i % self.cols, i // self.cols
        return self.sheet.crop((W * c // self.cols, H * r // self.rows, W * (c + 1) // self.cols, H * (r + 1) // self.rows))

    def about(self) -> str:
        what = {"frames": "pictures", "video": "video", "moving": "animated picture", "sheet": f"{self.grid} sheet" if self.kind == "sheet" else ""}[self.kind]
        return f"{self.name}: {what}{' (grid guessed)' if self.guessed else ''}, {self.n} frames of {self.w} x {self.h} px, {self.fps:.4g} fps, {self.n / self.fps:.2f} s"

    def read(self, picks: list[int], box: int = 0, pixel=False):
        """(index, picture) for each wanted frame in rising order, the long side at most box."""
        want = sorted(set(i for i in picks if 0 <= i < self.n))

        def size(im):
            return fit(im, box, box, pixel, grow=pixel) if box else im
        if self.kind == "frames":
            for i in want:
                yield i, size(open_rgba(self.paths[i]))
        elif self.kind == "sheet":
            for i in want:
                yield i, size(self.cell(i))
        elif self.kind == "moving":
            left = set(want)
            with opened(self.path) as im:
                for i, f in enumerate(ImageSequence.Iterator(im)):
                    if i in left:
                        yield i, size(as_rgba(f.copy()))
        elif want:
            yield from self._video(want, box)

    def _video(self, want, box):
        k = min(1.0, box / max(self.w, self.h)) if box else 1.0
        w, h = max(2, round(self.w * k)), max(2, round(self.h * k))
        cmd = ["ffmpeg", *QUIET, "-threads", "2", "-ss", f"{self.start:.4f}", *source_args(self.path), "-map", "0:v:0", "-t", f"{self.seconds:.4f}",
               "-vf", f"fps={self.fps:.6f},scale={w}:{h}:flags=bicubic", "-f", "rawvideo", "-pix_fmt", "rgba", "-"]
        try:
            p = subprocess.Popen(cmd, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL)
        except FileNotFoundError:
            raise Bad("ffmpeg is not in PATH, so videos can't be read here.") from None
        left, size, i, last = set(want), w * h * 4, 0, None
        try:
            while left:
                b = p.stdout.read(size)
                if len(b) < size:
                    break
                if i in left or i == max(left):
                    last = Image.frombuffer("RGBA", (w, h), b, "raw", "RGBA", 0, 1).copy()
                if i in left:
                    left.discard(i)
                    yield i, last
                i += 1
        finally:
            p.kill()
            p.stdout.close()
            p.wait()
        if last is None and i == 0:
            raise Bad(f"{self.name}: no frame could be read from it.")
        # the last one or two frames of a video are often a rounding short: they are left out, not made up


def spread(n: int, count: int) -> list[int]:
    """count frames, evenly from the first to the last."""
    if count >= n:
        return list(range(n))
    if count == 1:
        return [n // 2]
    return sorted({round(i * (n - 1) / (count - 1)) for i in range(count)})


class Film:
    """Writes frames as they come: an MP4 that plays everywhere, or a GIF."""

    def __init__(self, path: str, w: int, h: int, fps: float, kind="mp4", loops=1):
        self.path, self.kind, self.n = path, kind, 0
        self.w, self.h = (w + w % 2, h + h % 2) if kind == "mp4" else (w, h)
        head = ["ffmpeg", *QUIET, "-y", "-f", "rawvideo", "-pix_fmt", "rgb24", "-s", f"{self.w}x{self.h}", "-r", f"{fps:.6f}", "-i", "-", "-threads", "2"]
        if kind == "mp4":
            tail = ["-c:v", "libx264", "-preset", "veryfast", "-crf", "17", "-pix_fmt", "yuv420p", "-movflags", "+faststart"]
        else:
            tail = ["-filter_complex", "split[a][b];[a]palettegen=max_colors=200[p];[b][p]paletteuse=dither=bayer:bayer_scale=4", "-loop", "0"]
        import tempfile
        self.err = tempfile.TemporaryFile()
        try:
            self.p = subprocess.Popen([*head, *tail, path], stdin=subprocess.PIPE, stdout=subprocess.DEVNULL, stderr=self.err)
        except FileNotFoundError:
            raise Bad("ffmpeg is not in PATH, so no video can be written here.") from None

    def add(self, im: Image.Image) -> None:
        im = im.convert("RGB")
        if im.size != (self.w, self.h):
            c = Image.new("RGB", (self.w, self.h))
            c.paste(im, (0, 0))
            im = c
        try:
            self.p.stdin.write(im.tobytes())
        except OSError:
            self.close()
        self.n += 1

    def close(self) -> None:
        try:
            self.p.stdin.close()
        except OSError:
            pass
        if self.p.wait():
            self.err.seek(0)
            log = self.err.read().decode("utf-8", "replace").strip().splitlines()
            raise Bad(f"ffmpeg could not write the {self.kind}: {(log or ['no reason given'])[-1][:200]}")
        self.err.close()


__all__ = ["Clip", "Film", "spread", "probe", "tool", "said", "source_args", "parse_grid", "guess_grid", "VIDEO", "QUIET", "resize"]
