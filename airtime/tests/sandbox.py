"""A temporary copy of the content project's data for the tests. It only reads the real folder.

Small files are copied; a video is an empty file of the same size and time, so its stamp ("size:time", what an approval
is tied to) is the real one, without the gigabytes. real_video=<id> copies that one for playback checks."""
from __future__ import annotations

import ctypes
import os
import re
import shutil
import sys
import tempfile
from pathlib import Path

REAL = Path(r"D:\claude\content")
ID = re.compile(r"\d{4}-\d{2}-\d{2}_(brand1|brand2|myths)_v\d+_[a-z0-9-]+")
SMALL = ("episode.json", "qa.json", "music.json", "timeline.json", "look.json")
ANALYTICS = ("approvals.jsonl", "music-approvals.jsonl", "posting.json", "posts.csv", "posts-replaced.csv", "analytics.csv",
             "public-stats.csv", "accounts.csv", "voice-test.json", "trend-brief.md", "idea-bank.md", "comment-ideas.md",
             "design-guidance.md", "next-video-changes.md", "account-types.json", "posting/ledger.jsonl",
             "learning/config.json", "learning/sound-config.json", "feedback/qa-rerun.json",
             "public-stats.json", "feedback/hold.json", "feedback/usage.json", "feedback/STATUS.md", "feedback/log.jsonl",
             "feedback/handoffs.jsonl", "feedback/recheck.json", "attention/state.json", "comments/store.json",
             "posting/reposts.json", "posting/phone-watcher.json", "posting/runs.jsonl", "trends/live.json",
             "trends/library/youtube.json", "trends/reference-sounds.json")
BESIDE = ("reports/INDEX.md", "accounts/pending-name-changes.md")
GATE = ("approvals.jsonl", "music-approvals.jsonl", "posting.json")


def stand_in(src: Path, dst: Path) -> None:
    st = src.stat()
    with open(dst, "wb") as f:
        import msvcrt
        n = ctypes.c_ulong()
        ctypes.WinDLL("kernel32").DeviceIoControl(ctypes.c_void_p(msvcrt.get_osfhandle(f.fileno())), 0x000900C4, None, 0,
                                                  None, 0, ctypes.byref(n), None)  # sparse: takes no room
        f.seek(max(0, st.st_size - 1))  # not truncate(): that writes every zero
        f.write(b"\0")
    os.utime(dst, ns=(st.st_atime_ns, st.st_mtime_ns))


def make(root: Path | None = None, real_video: str = "") -> Path:
    root = Path(root or tempfile.mkdtemp(prefix="airtime-data-"))
    a = root / "analytics"
    for name in ANALYTICS:
        s = REAL / "analytics" / name
        if s.is_file():
            (a / name).parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(s, a / name)
    for name in BESIDE:
        if (REAL / name).is_file():
            (root / name).parent.mkdir(exist_ok=True)
            shutil.copy2(REAL / name, root / name)
    (a / "trends").mkdir(exist_ok=True)
    (a / "learning" / "reports").mkdir(parents=True, exist_ok=True)
    (a / "reviews").mkdir(exist_ok=True)
    for sub, pat in (("trends", "*_sounds.json"), ("reviews", "*.md"), ("learning/reports", "*.json")):
        for s in sorted((REAL / "analytics" / sub).glob(pat))[-2:]:
            shutil.copy2(s, a / sub / s.name)
    ex, th = root / "exports", root / "renders" / "_thumbs"
    ex.mkdir()
    th.mkdir(parents=True)
    for d in (REAL / "saves" / "other").iterdir():
        if not (ID.fullmatch(d.name) and d.is_dir()):
            continue
        out = root / "saves" / "other" / d.name
        out.mkdir(parents=True)
        for n in SMALL:
            if (d / n).is_file():
                shutil.copy2(d / n, out / n)
        qa = out / "qa.json"
        if qa.is_file():  # QA names the export by its full path: here it is the copy's
            t, keep = qa.read_text(encoding="utf-8"), qa.stat()
            for old in (str(REAL), REAL.as_posix()):
                t = t.replace(old.replace("\\", "\\\\"), str(root).replace("\\", "\\\\"))
            qa.write_text(t, encoding="utf-8")
            os.utime(qa, ns=(keep.st_atime_ns, keep.st_mtime_ns))
        v = REAL / "exports" / (d.name + ".mp4")
        if v.is_file():
            shutil.copy2(v, ex / v.name) if d.name == real_video else stand_in(v, ex / v.name)
        for s, o in ((REAL / "exports", ex), (REAL / "renders" / "_thumbs", th)):
            c = s / (d.name + "_cover.jpg")
            if c.is_file():
                shutil.copy2(c, o / c.name)
    return root


def code(edit=()) -> Path:
    """A copy of the code decide.py uses (no sign-in files). edit: (file, old text, new text), to play a disturbance."""
    root = Path(tempfile.mkdtemp(prefix="airtime-code-"))
    for name in ("dashboard/approvals.py", "posting/poster.py", "posting/net.py", "posting/config.json"):
        (root / "tools" / name).parent.mkdir(parents=True, exist_ok=True)
        text = (REAL / "tools" / name).read_text(encoding="utf-8")
        for f, old, new in edit:
            if f == name:
                if old not in text:
                    raise LookupError(f"{old!r} is not in {name}")
                text = text.replace(old, new)
        (root / "tools" / name).write_text(text, encoding="utf-8")
    return root


def drop(root: Path, say=True) -> None:
    if root and Path(root).resolve() != REAL.resolve() and Path(root).name.startswith("airtime-"):
        shutil.rmtree(root, ignore_errors=True)
        if say and Path(root).exists():
            print(f"left behind, a file in it is still held: {root}", file=sys.stderr)


if __name__ == "__main__":
    print(make(Path(sys.argv[1]) if len(sys.argv) > 1 else None))
