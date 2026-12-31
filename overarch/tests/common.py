"""Builds throwaway apps in a temp folder and cleans up exactly what they started (by process id, after checking that
the id still runs our dummy)."""
import ctypes
import json
import shutil
import sys
import tempfile
import time
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent))
from hub import winapi  # noqa: E402
from hub.control import Control  # noqa: E402
from hub.registry import Registry  # noqa: E402

PYW = str(Path(sys.executable).with_name("pythonw.exe"))


class Bench:
    def __init__(self):
        self.root = Path(tempfile.mkdtemp(prefix="hubtest-"))
        self.entries, self.focused, self.folders, self.texts, self.logs = [], [], [], [], []
        self.hub_extra = {}

    def app(self, id, entry=None, **mode):
        d = self.root / id
        d.mkdir()
        shutil.copy(HERE / "dummy.py", d / "app.pyw")
        (d / "mode.json").write_text(json.dumps(mode))
        self.entries.append({"id": id, "name": id.title(), "about": "A test app.", "folder": str(d),
                             "run": [PYW, "app.pyw"], "window_class": "HubDummy", "start_seconds": 15, **(entry or {})})
        return d

    def beta(self, id, live="1.0.0", new="1.1.0", entry=None, **mode):
        """An unfinished newer build of the app `id`, in its folder "beta", as apps.json's "beta_build" names it."""
        d = self.root / id / "beta"
        d.mkdir()
        shutil.copy(HERE / "dummy.py", d / "app.pyw")
        (d / "mode.json").write_text(json.dumps({"title": "Dummy beta", **mode}))
        (d / "v.json").write_text(json.dumps({"version": new}))
        (d.parent / "v.json").write_text(json.dumps({"version": live}))
        e = next(e for e in self.entries if e["id"] == id)
        e["version"] = {"file": "v.json", "key": "version"}
        e["beta_build"] = {"start_in": "beta", "run": [PYW, "beta/app.pyw"], "window_class": "HubDummy",
                           "start_seconds": 15, "version": {"file": "beta/v.json", "key": "version"}, **(entry or {})}
        return d

    def write(self):
        p = self.root / "apps.json"
        (self.root / "icon").mkdir(exist_ok=True)  # as beside the real apps.json: the window's icon
        shutil.copy(HERE.parent / "icon" / "overarch-hub-1.ico", self.root / "icon")
        p.write_text(json.dumps({"hub": {"name": "Overarch", "window_title": "Overarch hub test",
                                         "app_id": "OverarchHub.SelfTest",
                                         **self.hub_extra}, "apps": self.entries}))
        return p

    def seams(self):
        return dict(focus=self.focused.append, open_folder=self.folders.append, open_text=self.texts.append)

    def control(self):
        c = Control(Registry(self.write()), log=self.logs.append, **self.seams())
        c.ask_after, c.restart_wait, c.end_wait, c.settle, c.tick = 1.5, 12.0, 8.0, 1.0, 0.05
        return c

    def pids(self, id):
        f = self.root / id / "pids.txt"
        return [int(x) for x in f.read_text().split()] if f.exists() else []

    def shown(self, id):
        """The window of an app that has been started: it writes the number down itself, a moment after it is there."""
        got = []

        def there():
            try:
                got.append(int((self.root / id / "shown").read_text()))
            except OSError:  # not there yet, or still held by the one that writes it
                return False
            return True
        wait(there, 30)
        return got[0]

    def alive(self, id):
        out = []
        for pid in self.pids(id):
            p = winapi.process(pid)
            line = " ".join(p["argv"]).lower() if p else ""
            if str(self.root).lower() in line or "byhand.pyw" in line:
                out.append(pid)
        return out

    def end(self, id):
        kill(self.alive(id))

    def starters(self):
        """The processes whose program lies in this bench's own folder: the .exe that starts an app and ends (Browsers in
        test_control.py). It writes no pids.txt, and nobody but this bench can have started it."""
        root, out = self.root.resolve(), []
        names = {f.name.lower() for f in root.rglob("*.exe")}
        for pid, (name, *_) in (winapi.programs() if names else {}).items():
            p = winapi.process(pid) if name in names else None
            if p and Path(p["exe"]).resolve().is_relative_to(root):
                out.append(pid)
        return out

    def clean(self):
        kill(self.starters())  # first: one that still runs may start its app only now
        for f in list(self.root.glob("*/pids.txt")) + list(self.root.glob("*/beta/pids.txt")):
            self.end(f.parent)
        for _ in range(20):  # Windows lets go of a program's files a moment after it has ended
            kill(self.starters())
            shutil.rmtree(self.root, ignore_errors=True)
            if not self.root.exists():
                break
            time.sleep(0.4)


def kill(pids):
    k = ctypes.WinDLL("kernel32")
    for pid in pids:
        h = k.OpenProcess(1, False, pid)
        k.TerminateProcess(ctypes.c_void_p(h), 0)
        k.CloseHandle(ctypes.c_void_p(h))


def wait(test, seconds=20):
    end = time.monotonic() + seconds
    while time.monotonic() < end:
        if test():
            return True
        time.sleep(0.05)
    return False
