"""Catch any write into the real books/ folder made by THIS test process (any thread), with a Python audit hook.

Comparing a listing of books/ before and after a test also flags files another session writes at that moment. The hook
sees only this process's own opens for writing, renames, removes and new folders, so it checks exactly what the test
could have changed, and it is stricter: it also catches a write that put back the same bytes."""
from __future__ import annotations

import os
import sys
import threading
from pathlib import Path

REAL_BOOKS = Path(__file__).resolve().parent.parent.parent / "books"
_ROOT = os.path.normcase(str(REAL_BOOKS.resolve())) + os.sep
_lock = threading.Lock()
_active = 0
_hits: list[str] = []
_WRITE_FLAGS = os.O_WRONLY | os.O_RDWR | os.O_CREAT | os.O_APPEND | os.O_TRUNC


def _inside(p) -> str | None:
    try:
        if isinstance(p, int):
            return None
        s = os.fsdecode(p)
        full = os.path.normcase(os.path.abspath(s))
    except Exception:
        return None
    return full if (full + os.sep).startswith(_ROOT) or full + os.sep == _ROOT else None


def _hook(event, args):
    if not _active:
        return
    paths = ()
    if event == "open":
        path, mode, flags = (list(args) + [None, None, None])[:3]
        writing = (isinstance(mode, str) and any(c in mode for c in "wax+")) or \
                  (isinstance(flags, int) and flags & _WRITE_FLAGS)
        if writing:
            paths = (path,)
    elif event in ("os.rename", "os.link", "os.symlink"):
        paths = tuple(args[:2])
    elif event in ("os.remove", "os.rmdir", "os.mkdir", "os.truncate", "os.chmod", "shutil.rmtree", "shutil.move",
                   "shutil.copyfile", "shutil.copytree"):
        paths = tuple(args[-1:] if event in ("shutil.copyfile", "shutil.copytree", "shutil.move") else args[:1])
    for p in paths:
        hit = _inside(p)
        if hit:
            with _lock:
                _hits.append(f"{event}: {hit}")


sys.addaudithook(_hook)


def start() -> None:
    global _active
    with _lock:
        _active += 1


def stop() -> list[str]:
    """End watching; returns the writes into books/ seen since start()."""
    global _active
    with _lock:
        _active = max(0, _active - 1)
        out = list(_hits)
        if not _active:
            _hits.clear()
    return out
