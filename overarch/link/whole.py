"""An answer of Emboss or Armature that is longer than one answer may be: cut for the session, and kept whole beside it.

The files lie in data/link/whole/ and hold exactly what the answer would have said, after its secrets were hidden. Only files
with the name this module gives are ever removed: all but the newest 20, and whatever is older than a day."""
from __future__ import annotations

import os
import re
import secrets
import time
from pathlib import Path

from . import folders
from .safe import ANSWER_CAP, clean, cut, log

MOST, OLDEST = 20, 24 * 3600
NAME = re.compile(r"answer-[a-z]{2,20}-\d{8}-\d{6}-[0-9a-f]{6}\.txt")


def folder() -> Path:
    return folders.store() / "whole"


def sweep(most=MOST) -> None:
    """Takes out the old ones. A file under any other name is left alone, and so is a link."""
    found = []
    try:
        for f in os.scandir(folder()):
            if NAME.fullmatch(f.name) and f.is_file(follow_symlinks=False):
                found.append((f.stat(follow_symlinks=False).st_mtime, f.path))
    except FileNotFoundError:
        return
    except OSError as e:
        return log(f"the kept answers can't be looked through: {e.strerror or type(e).__name__}")
    now = time.time()
    for n, (at, p) in enumerate(sorted(found, reverse=True)):
        if n >= most or now - at > OLDEST:
            try:
                os.unlink(p)
            except OSError as e:  # somebody reads it: the next long answer tries again
                log(f"{Path(p).name} can't be removed: {e.strerror or type(e).__name__}")


def shown(app: str, text: str) -> str:
    """The text as it goes out. text: its secrets are hidden already."""
    text = clean(text)
    if len(text) <= ANSWER_CAP:
        return text
    try:
        folder().mkdir(parents=True, exist_ok=True)
        sweep(MOST - 1)
        p = folder() / f"answer-{app}-{time.strftime('%Y%m%d-%H%M%S')}-{secrets.token_hex(3)}.txt"
        with open(p, "xb") as f:
            f.write(text.encode("utf-8", "replace"))
        size = p.stat().st_size
    except OSError as e:
        log(f"a long answer can't be kept: {e!r}")
        return cut(text, f"The whole answer could not be written to a file ({e.strerror or type(e).__name__}): ask for less, or for the next part.")
    return cut(text, f"The whole answer: {p.as_posix()}, {size:,} bytes. It is removed after a day, or when {MOST} newer ones are there.")
