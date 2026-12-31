"""Beta build: the newest, unfinished version of the app, opened next to the real one from Settings.

The beta is a folder of its own, `<project>/beta/`, with the app's code (put there by `tools/make_beta.py`) and copies
of the user's data. Every folder the app uses is found from where its code lies, so the beta reads and writes only
inside `beta/`. `open_beta()` copies the data in again each time, so changes made in the beta never reach the real
books and are gone at the next opening. A beta starts nothing for real (`Api(dry_scrape=True)`): no research run, no
Claude job, no phone server. `beta-build.json` in a project folder marks it as a beta.
"""
from __future__ import annotations

import json
import os
import shutil
import subprocess
import sys
import threading
from pathlib import Path

from . import _log, action, rm_tree

MARK = "beta-build.json"
LOCK = "beta.lock"
DATA = ("books", "appdata", "reports", "research_notes", "ideas", "docs", "scraper", "research")
SKIP = {"raw", "__pycache__", ".run.lock", "logs", "extension"}  # big or only needed for a real run
_OPENING = threading.Lock()
_HELD = []  # the open lock file of a running beta


def build(root) -> dict | None:
    """The marker of the beta that lives in `root`, or None."""
    try:
        d = json.loads((Path(root) / MARK).read_text(encoding="utf-8"))
        return d if isinstance(d, dict) else None
    except FileNotFoundError:
        return None
    except (OSError, ValueError) as exc:
        _log(f"beta.build: {exc}")
        return None


def mirror(src: Path, dst: Path, base: Path, skip=SKIP) -> int:
    """Make `dst` (inside the beta folder `base`) the same as `src`; returns how many files were copied."""
    src, dst, base = Path(src), Path(dst), Path(base)
    if base.resolve() not in dst.resolve().parents or base.resolve() in (src.resolve(), *src.resolve().parents):
        raise ValueError(f"not inside the beta folder: {dst}")
    n, seen = 0, set()
    dst.mkdir(parents=True, exist_ok=True)
    for e in os.scandir(src):
        if e.name in skip or e.name.endswith(".lock") or e.is_symlink():
            continue
        seen.add(e.name.lower())
        to = dst / e.name
        if e.is_dir():
            if to.is_file():
                to.unlink()
            n += mirror(Path(e.path), to, base, skip)
            continue
        try:
            a = e.stat()
            if to.is_dir():
                shutil.rmtree(to)
            b = to.stat() if to.exists() else None
            if b is None or a.st_size != b.st_size or a.st_mtime_ns != b.st_mtime_ns:
                shutil.copy2(e.path, to)
                n += 1
        except FileNotFoundError:
            continue  # gone while copying: the real app is in use
    for e in os.scandir(dst):
        if e.name.lower() not in seen and not e.name.endswith(".lock"):   # the beta's own lock files stay
            if e.is_dir() and not e.is_symlink():
                rm_tree(e.path)
            else:
                os.unlink(e.path)
    return n


def hold(root) -> None:
    """Called by a beta when it starts: keeps `beta.lock` locked while it runs (Windows frees it if it crashes)."""
    f = open(Path(root) / LOCK, "a+b")
    if _lock(f):
        _HELD.append(f)
    else:
        f.close()
        _log(f"beta.hold: {LOCK} could not be locked")


def _lock(f) -> bool:
    try:
        import msvcrt
        f.seek(0)
        msvcrt.locking(f.fileno(), msvcrt.LK_NBLCK, 1)
        return True
    except (OSError, ImportError):
        return False


def running(folder) -> bool:
    p = Path(folder) / LOCK
    if not p.is_file():
        return False
    try:
        with open(p, "r+b") as f:
            if not _lock(f):
                return True
            import msvcrt
            f.seek(0)
            msvcrt.locking(f.fileno(), msvcrt.LK_UNLCK, 1)
    except ImportError:   # not Windows: no locks
        return False
    except OSError as exc:   # not known: its data is not replaced under it
        _log(f"beta.running: {exc}")
        return True
    return False


def refresh(root) -> int:
    """Copy the user's data into the beta folder."""
    root = Path(root)
    base = root / "beta"
    if not build(base):
        raise ValueError("there is no beta build")
    return sum(mirror(root / d, base / d, base) for d in DATA if (root / d).is_dir())


def _pythonw() -> str:
    exe = Path(sys.executable)
    w = exe.with_name("pythonw.exe")
    return str(w if w.is_file() else exe)


@action("beta.info")
def info(ctx) -> dict:
    here = build(ctx.root)
    if here:
        return {"here": True, "available": False, "built": here.get("built", ""), "note": here.get("note", "")}
    b = build(Path(ctx.root) / "beta")
    if not b:
        return {"here": False, "available": False}
    return {"here": False, "available": True, "built": b.get("built", ""), "note": b.get("note", ""),
            "running": running(Path(ctx.root) / "beta")}


@action("beta.open")
def open_beta(ctx) -> dict:
    root = Path(ctx.root)
    base = root / "beta"
    if build(root):
        return {"error": "This is the beta build already."}
    if not build(base):
        return {"error": "There is no beta build right now."}
    if ctx.dry:
        return {"ok": True, "dry": True}
    if not _OPENING.acquire(blocking=False):
        return {"error": "The beta is already opening."}
    try:
        if running(base):
            return {"error": "The beta is already open. Look for it in the taskbar."}
        n = refresh(root)
        env = {k: v for k, v in os.environ.items() if k not in ("PYTHONPATH", "PYTHONHOME")}
        p = subprocess.Popen([_pythonw(), str(base / "NovelBible.pyw")], cwd=str(base), env=env,
                             stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        return {"ok": True, "copied": n, "pid": p.pid}
    finally:
        _OPENING.release()
