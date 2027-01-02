"""One tool of an app, as every module with tools makes it.

It stands apart from safe.py for the sessions that are open while an update comes. Such a session has safe.py, folders.py and
the rest of the base in memory from its start and loads each group of tools from the disk at its first use, so a group of the
new version can meet the base of an old one. What the groups need and an older base doesn't have belongs in a file of its own
like this one: it is then loaded together with them. tests/test_update.py watches over that."""
from __future__ import annotations

from . import safe

WRITTEN = "files"


class Tool(safe.Tool):
    """fn(app, args, cancel) -> a text, or {"text": short text, "data": {...}, "images": [paths],
    "problems": [one line per item that failed]}. changes: it alters something, so only change_app may run it.
    long: it may take minutes, so it can run in the background (True, or its time limit in seconds).
    now: every changing tool has one. It says what stands there after the change, and Tools puts it at the end of the answer:
    now(app, args, the answer) -> text reads the store again ("" when nothing was to be written), or WRITTEN, when files are all
    it changes: Tools looks at each of them again and names it with its size."""

    def __init__(self, name: str, about: str, schema: dict, fn, changes=False, long=False, now=None):
        super().__init__(name, about, schema, fn, changes, long)
        self.now = now
