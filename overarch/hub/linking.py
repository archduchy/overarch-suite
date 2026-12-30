"""The question "Link your apps with your Claude?" and the Claude box in Settings. The page may only send the words in
WORDS; what is done, and where, is decided here, in link/claude.py and in link/restart.py. Nothing is changed before the
person's click, and Claude is only restarted by a button that says so.

The question comes the first time Overarch opens and never again, whatever is answered. So "ask" writes
data/claude-link.json before the page shows anything: a crash, a closed window or a failed setup can't bring it back, and
neither can an update, a repair or an unlink. From then on only the box in Settings offers it. That box says what is really
in Claude's settings at that moment and whether Claude has really opened the link, not what was once clicked."""
from __future__ import annotations

import json
import threading
import time
import traceback
from pathlib import Path

# link: restart Claude and test. stay: the same without a restart. how: how far that is. prompt: the text for Claude Code.
WORDS = ("ask", "state", "link", "stay", "how", "prompt", "unlink")
FILE = "claude-link.json"  # {"shown": time, "last": "linked", "failed" or "unlinked"}
GONE = "The link is no longer in Claude\u2019s settings. You can link again."
FAILED = "Linking did not work last time. You can try again."
ENDED = "That stopped in the middle. If Claude is closed, open it again, then try once more."


class Linking:
    """make: gives a link.claude.Link. A hidden hub (a test) has none unless it brings its own, so no test can reach the
    real settings of Claude."""

    def __init__(self, hub, make=None):
        self.hub, self.make, self.lock = hub, make, threading.Lock()
        self.helper = None  # link/restart.py, while it runs and until its result is noted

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
            self.hub.log(traceback.format_exc())
            return True

    def _keep(self, last: str = "") -> None:
        """Also after a damaged file was put aside: the mark that the question was shown is always written back."""
        try:
            d = self.hub._read(FILE)
        except OSError:
            self.hub.log(traceback.format_exc())
            return
        d.setdefault("shown", time.strftime("%Y-%m-%dT%H:%M:%S%z"))
        self.hub._write(FILE, {**d, "last": last} if last else d)

    def _look(self, link) -> dict:
        """What is in Claude's settings, how many of its apps are open, and when Claude last opened the link."""
        from link import restart, seen
        s, times = link.state(), seen.last(self.hub.data)
        apps = restart.Apps(link.env).running()
        quiet = sum(times.get(a["app"], 0) < a["born"] for a in apps)
        said = ""
        if s["linked"] and times:
            said = f"Claude last opened the link at {restart.clock(max(times.values()))}."
            if quiet:
                said += f" {quiet} of your {len(apps)} open Claude apps {'has' if quiet == 1 else 'have'} not opened it yet." if len(apps) > 1 \
                    else " Its open app has not opened it yet."
        elif s["linked"]:
            said = "Claude has not opened the link yet."
        return {**s, "open": len(apps), "sessions": restart.Apps.sessions(apps), "tested": bool(s["linked"] and times and not quiet), "said": said}

    def _how(self) -> dict:
        """{"step", "apps"} while it runs, {"step": "done", "result"} once, {} when nothing runs."""
        p = self.helper
        if p is None:
            return {}
        over = p.poll() is not None  # looked at first: what it wrote last is there by then
        try:
            d = json.loads((self.hub.data / "link" / "restart.json").read_text(encoding="utf-8"))
        except (OSError, ValueError) as e:  # not there yet, or being replaced just now
            d = {}
            if over:
                self.hub.log(f"Claude link: its helper left no result: {e!r}")
        if d.get("pid") != p.pid:
            d = {}
        if d.get("step") != "done":
            if not over:
                return {"step": d.get("step", "starting"), "apps": d.get("apps", 0)}
            d = {"result": {"ok": False, "tested": False, "text": ENDED}, "error": f"the helper ended with {p.returncode}"}
        self.helper = None
        r = d["result"]
        self._keep("linked" if r["ok"] else "failed")
        if d.get("error") or not r["ok"]:
            self.hub.log(f"Claude link: {d.get('error') or r['text']}")
        return {"step": "done", "result": r}

    def do(self, word: str) -> dict | None:
        if not self.make:
            return None
        with self.lock:
            if word == "how":
                h = self._how()
                if "result" in h:
                    try:
                        h["result"] = {**self._look(self.make()), **h["result"]}
                    except Exception:  # the result is said all the same
                        self.hub.log(traceback.format_exc())
                return h
            link = self.make()
            if word == "prompt":
                return {"prompt": link.prompt()}
            if word == "ask":
                if self._there():
                    return {"ask": False}
                s = self._look(link)
                self._keep()
                return {**s, "ask": self._there() and not s["linked"]}  # no mark, no question
            if word == "state":
                s = self._look(link)
                if self.helper:
                    return {**s, "busy": True}
                if self._there():
                    self._keep()
                try:
                    last = self.hub._read(FILE).get("last")
                except OSError:
                    self.hub.log(traceback.format_exc())
                    last = ""
                if s["claude"] and not s["linked"] and not s["note"]:
                    s["note"] = {"linked": GONE, "failed": FAILED}.get(last, "")
                return s
            if self.helper:
                return {"busy": True}
            if word in ("link", "stay"):
                self.helper = link.start(self.hub.data, word == "stay")
                return {"busy": True}
            r = link.unlink()
            self._keep("linked" if r["linked"] else "unlinked")
            if r["ok"]:
                from link import seen
                seen.forget(self.hub.data)
            else:
                self.hub.log(f"Claude link, {word}: {r['text']}")
            return {**self._look(link), **r}
