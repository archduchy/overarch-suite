"""A throwaway games folder with made-up notes, and an app on it that records what it would have opened."""
import json
import shutil
import sys
import tempfile
import time
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.dont_write_bytecode = True
sys.path.insert(0, str(HERE.parent))
from marquee.control import Control  # noqa: E402
from marquee.registry import Registry  # noqa: E402

ALPHA = """# Alpha
Last updated: 2026-11-20 (something)

A game about **ducks**. Place 111222333444555 is live since May.

## Current direction
Make ducks <img src=x onerror=window.pwned=1> better.
"""
HAND = """# Handoff, 2026-11-19
## Open problems
- The pond leaks.
## Next steps
1. Fix the `Duck*` **pond** so it
   holds water.
2. Then the reeds.
   - by the shore
"""


def game(id, folder, **k):
    return {"id": id, "name": id.title(), "about": f"The {id} game.", "folders": [folder], **k}


class Bench:
    def __init__(self):
        self.base = Path(tempfile.mkdtemp(prefix="mqtest-"))
        self.root, self.data = self.base / "games", self.base / "data"
        self.root.mkdir()
        self.data.mkdir()
        self.links, self.folders, self.texts, self.logs = [], [], [], []
        self.games, self.ignored, self.figures = [], {}, None

    def note(self, rel, text):
        p = self.root / rel
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_bytes(text.encode("utf-8"))
        return p

    def usual(self):
        self.note("alpha/CLAUDE.md", ALPHA)
        self.note("alpha/HANDOFF.md", HAND)
        self.note("beta/CLAUDE.md", "# Beta\n**PAUSED by the user since 2026-11-01**: no work.\nLast updated: 2026-11-02\n")
        self.note("gamma/CLAUDE.md", "# Gamma\nJust a game.\n")
        self.note("newone/readme.txt", "x")
        self.note("newone/default.project.json", "{}")
        self.note("filmthing/CLAUDE.md", "# Films\nRenders for videos.\n")
        self.games = [game("alpha", "alpha", status={"is": "live", "file": "CLAUDE.md", "quote": "is live since May"}, universe=7770001,
                           places=[{"id": 111222333444555, "name": "Pond", "start": True}, {"id": 111222333444556, "name": "Lab"}]),
                      game("beta", "beta"), game("gamma", "gamma")]
        return self

    def write(self):
        p = self.base / "games.json"
        p.write_text(json.dumps({"app": {"name": "Checkpoint test", "app_id": "Marquee.SelfTest", "icon": ""}, "root": str(self.root),
                                 "figures": str(self.figures or ""), "games": self.games, "ignored": self.ignored}), encoding="utf-8")
        return p

    def seams(self, **k):
        return {**dict(open_link=self.links.append, open_folder=self.folders.append, open_text=self.texts.append,
                       studio=lambda: True, edge=lambda: False, every=1), **k}

    def control(self, **k):
        return Control(Registry(self.write()), self.data, log=self.logs.append, **self.seams(**k))

    def clean(self):
        for _ in range(20):
            shutil.rmtree(self.base, ignore_errors=True)
            if not self.base.exists():
                break
            time.sleep(0.3)
        if self.base.exists():
            print(f"left behind, a file in it is still held: {self.base}")


def wait(test, seconds=15):
    end = time.monotonic() + seconds
    while time.monotonic() < end:
        if test():
            return True
        time.sleep(0.05)
    return False
