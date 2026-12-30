"""Fingerprints of folders and files, for caches that must be rebuilt exactly when their input files change.

`tree(*roots)` lists every file under each root with its mtime and size (folders by name, a missing root as missing),
with one os.scandir per folder: any edit, new file, deletion or rename changes it. About 10 ms for the scraper's
3,000-file data folder. `files(*paths)` does the same for single files. Both are plain hashable values.
"""
from __future__ import annotations

import os
import threading


SKIP = ("__pycache__",)  # written by Python itself on import; never an input
MAX_DEPTH = 16             # a folder loop (junction) can't run forever


def tree(*roots) -> frozenset:
    out = []
    for root in roots:
        root = str(root)
        stack = [(root, 0)]
        try:
            os.stat(root)
        except OSError:
            out.append((root, "missing", 0))
            continue
        while stack:
            d, depth = stack.pop()
            try:
                with os.scandir(d) as it:
                    for e in it:
                        try:
                            if e.name.endswith(".lock"):   # features/store.update's lock files: never an input
                                continue
                            if e.is_dir():
                                if e.name in SKIP:
                                    continue
                                out.append((e.path, -1, -1))
                                if depth < MAX_DEPTH and not e.is_symlink():
                                    stack.append((e.path, depth + 1))
                                else:
                                    out.append((e.path, "not walked", 0))
                            else:
                                st = e.stat()
                                out.append((e.path, st.st_mtime_ns, st.st_size))
                        except OSError:
                            out.append((e.path, "unreadable", 0))
            except NotADirectoryError:
                st = os.stat(d)
                out.append((d, st.st_mtime_ns, st.st_size))
            except OSError:
                out.append((d, "unreadable", 0))
    return frozenset(out)


def files(*paths) -> tuple:
    out = []
    for p in paths:
        try:
            st = os.stat(p)
            out.append((str(p), st.st_mtime_ns, st.st_size))
        except OSError:
            out.append((str(p), "missing", 0))
    return tuple(out)


class Memo:
    """A small cache of computed answers, each kept with the fingerprint of its inputs. `get(key, sig, make)` returns
    the kept answer while `sig` is unchanged, else calls `make()` and keeps that. Answers are shared: callers copy."""

    def __init__(self, size: int = 16):
        self.size = size
        self.data: dict = {}
        self._lock = threading.Lock()

    def get(self, key, sig, make, keep=None):
        """`keep(value)` False: hand the answer out but don't keep it (an error that a retry may not repeat)."""
        with self._lock:
            hit = self.data.get(key)
        if hit is not None and hit[0] == sig:
            return hit[1]
        value = make()
        if keep is not None and not keep(value):
            return value
        with self._lock:
            if len(self.data) >= self.size and key not in self.data:
                self.data.pop(next(iter(self.data)))
            self.data[key] = (sig, value)
        return value

    def clear(self):
        with self._lock:
            self.data.clear()
