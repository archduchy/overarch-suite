"""The question "Link your apps with your Claude?" and the Claude box in Settings. The page may only send the four words in
WORDS; what is done, and where, is decided here and in link/claude.py. Nothing is changed before the person's click.

The question comes the first time Overarch opens and never again, whatever is answered. So "ask" writes
data/claude-link.json before the page shows anything: a crash, a closed window or a failed setup can't bring it back, and
neither can an update, a repair or an unlink. From then on only the box in Settings offers it. That box says what is really
in Claude's settings at that moment, not what was once clicked."""
from __future__ import annotations

import threading
import time
from pathlib import Path

WORDS = ("ask", "state", "link", "unlink")
FILE = "claude-link.json"  # {"shown": time, "last": "linked", "failed" or "unlinked"}
GONE = "The link is no longer in Claude\u2019s settings. You can link again."
FAILED = "Linking did not work last time. You can try again."


class Linking:
    """make: gives a link.claude.Link. A hidden hub (a test) has none unless it brings its own, so no test can reach the
    real settings of Claude."""

    def __init__(self, hub, make=None):
        self.hub, self.make, self.lock = hub, make, threading.Lock()

    @staticmethod
    def real():
        from link.claude import Link
        return Link(Path(__file__).resolve().parent.parent)

    def _there(self) -> bool:
        try:
            (self.hub.data / FILE).lstat()
            return True
        except FileNotFoundError:
            return False
        except OSError:  # there, but Windows won't say: rather not ask than ask twice
            return True

    def _keep(self, last: str = "") -> None:
        """Also after a damaged file was put aside: the mark that the question was shown is always written back."""
        try:
            d = self.hub._read(FILE)
        except OSError:
            return
        d.setdefault("shown", time.strftime("%Y-%m-%dT%H:%M:%S%z"))
        self.hub._write(FILE, {**d, "last": last} if last else d)

    def do(self, word: str) -> dict | None:
        if not self.make:
            return None
        with self.lock:
            link = self.make()
            if word == "ask":
                if self._there():
                    return {"ask": False}
                s = link.state()
                self._keep()
                return {**s, "ask": self._there() and not s["linked"]}  # no mark, no question
            if word == "state":
                s = link.state()
                if self._there():
                    self._keep()
                try:
                    last = self.hub._read(FILE).get("last")
                except OSError:
                    last = ""
                if s["claude"] and not s["linked"] and not s["note"]:
                    s["note"] = {"linked": GONE, "failed": FAILED}.get(last, "")
                return s
            r = getattr(link, word)()
            self._keep(("linked" if r["linked"] else "failed") if word == "link" else "linked" if r["linked"] else "unlinked")
            if not r["ok"]:
                self.hub.log(f"Claude link, {word}: {r['text']}")
            return r
