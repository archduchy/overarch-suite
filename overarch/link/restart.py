"""Links Claude and proves it: closes Claude's desktop apps, adds the link, opens them again and waits until each one has
really opened the link. Runs as a program of its own, so closing Overarch in the middle can't leave Claude closed.

    python restart.py <data folder> [--stay]      --stay: link and test, but leave the running apps alone

What it is doing is in <data folder>/link/restart.json. Nothing is ended by force: Claude is asked the way Windows asks
before an update, and quits by itself. An app that does not is left open, and the person is told."""
from __future__ import annotations

import os
import sys

if __name__ == "__main__":
    sys.dont_write_bytecode = True
    sys.path[0] = os.path.dirname(os.path.dirname(os.path.realpath(__file__)))

import ctypes
import hashlib
import json
import subprocess
import time
import traceback
from ctypes import wintypes as W
from pathlib import Path

from hub import winapi
from link import seen
from link.claude import NO_WINDOW, Link, Stop

FILE = "restart.json"
WITHIN = "OVERARCH_CLAUDE_WITHIN"  # tests: only Claude apps in this folder are seen
BREAKAWAY = 0x01000000 | 0x00000200
CLOSE_WAIT, ANSWER_WAIT, TIDY = 40.0, 120.0, 0.3
_u = ctypes.WinDLL("user32", use_last_error=True)
EACH = ctypes.WINFUNCTYPE(W.BOOL, W.HWND, W.LPARAM)
_u.SendMessageTimeoutW.argtypes = [W.HWND, W.UINT, W.WPARAM, W.LPARAM, W.UINT, W.UINT, ctypes.POINTER(ctypes.c_size_t)]
_u.SendMessageTimeoutW.restype = ctypes.c_ssize_t
_u.GetWindowThreadProcessId.argtypes = [W.HWND, ctypes.POINTER(W.DWORD)]
_u.GetClassNameW.argtypes = [W.HWND, W.LPWSTR, ctypes.c_int]
_u.EnumWindows.argtypes = [EACH, W.LPARAM]
_k = ctypes.WinDLL("kernel32", use_last_error=True)
_k.CreateMutexW.argtypes, _k.CreateMutexW.restype = [ctypes.c_void_p, W.BOOL, W.LPCWSTR], W.HANDLE
_k.WaitForSingleObject.argtypes = [W.HANDLE, W.DWORD]


def alone(data: Path, limit: float):
    """Waits until no other helper of this Overarch runs. Windows lets go of it when this program ends."""
    name = "Local\\OverarchClaudeLink-" + hashlib.sha256(os.path.normcase(os.path.realpath(data)).encode("utf-8")).hexdigest()[:24]
    h = _k.CreateMutexW(None, False, name)
    if not h or _k.WaitForSingleObject(h, int(limit * 1000)) not in (0, 0x80):
        raise TimeoutError("another helper is still linking Claude")
    return h


def clock(at: float) -> str:
    t = time.localtime(at)
    day = "" if t[:3] == time.localtime()[:3] else time.strftime("%b ", t) + f"{t.tm_mday}, "
    return f"{day}{t.tm_hour % 12 or 12}:{t.tm_min:02d} {'AM' if t.tm_hour < 12 else 'PM'}"


class Apps:
    """The desktop apps of Claude that are open now."""

    def __init__(self, env: dict):
        self.env = env
        within, home = env.get(WITHIN), winapi.user_environment().get("USERPROFILE", "")
        self.within = os.path.normcase(os.path.abspath(within)) + os.sep if within else ""
        mine = os.path.normcase(env.get("USERPROFILE", "")) == os.path.normcase(home) and bool(home)
        self.blind = not self.within and not mine  # a test's throwaway home: the person's own Claude is never touched

    def running(self) -> list[dict]:
        if self.blind:
            return []
        out = []
        for pid, name in winapi.process_names().items():
            p = winapi.process(pid) if name == "claude.exe" else None
            if p and seen.DESKTOP.search(p["exe"]) and not any(a.startswith("--type=") for a in p["argv"]) \
                    and os.path.normcase(p["exe"]).startswith(self.within):
                d = seen.data_dir(p["argv"])
                out.append({**p, "dir": d, "app": seen.key(p["exe"], d)})
        return out

    @staticmethod
    def sessions(apps: list[dict]) -> int:
        """How many Code sessions are open in these apps. A restart ends them."""
        pids, up = {a["pid"] for a in apps}, seen.parents()
        mine = [winapi.process(p) for p, name in winapi.process_names().items() if name == "claude.exe" and up.get(p) in pids]
        return sum(1 for p in mine if p and not seen.DESKTOP.search(p["exe"]))

    @staticmethod
    def _windows(pid: int, helpers: bool = False) -> list[int]:
        """Claude's own windows, also the hidden ones, or the helper windows that Windows and Chromium add."""
        out, name = [], ctypes.create_unicode_buffer(64)

        def each(h, _):
            p = W.DWORD()
            _u.GetWindowThreadProcessId(h, ctypes.byref(p))
            if p.value == pid and _u.GetClassNameW(h, name, 64) and (name.value == "Chrome_WidgetWin_1") != helpers:
                out.append(h)
            return True
        _u.EnumWindows(EACH(each), 0)
        return out

    @staticmethod
    def _there(app: dict) -> bool:
        p = winapi.process(app["pid"])
        return bool(p) and p["key"] == app["key"]

    def ask(self, app: dict) -> bool:
        """WM_QUERYENDSESSION to every window, and WM_ENDSESSION with "close-app" if none says no. A plain close would only
        hide Claude beside the clock."""
        r, asked = ctypes.c_size_t(), []
        for h in self._windows(app["pid"]):
            if not self._there(app):
                return True
            asked.append(h)
            if not _u.SendMessageTimeoutW(h, 0x0011, 0, 1, 2, 5000, ctypes.byref(r)) or not r.value:
                for x in asked:
                    _u.SendMessageTimeoutW(x, 0x0016, 0, 1, 2, 5000, ctypes.byref(r))
                return False
        for h in asked:
            if self._there(app):
                _u.SendMessageTimeoutW(h, 0x0016, 1, 1, 2, 5000, ctypes.byref(r))
        return bool(asked)

    def close(self, apps: list[dict], limit: float) -> list[dict]:
        """Those that said no. One that said yes may still need longer than the limit."""
        no = [a for a in apps if not self.ask(a)]
        asked, start, told = [a for a in apps if a not in no], time.time(), False
        while (left := [a for a in asked if self._there(a)]) and time.time() < start + limit:
            if not told and time.time() > start + TIDY:  # time to finish by itself; then the rest of what Windows sends
                told, r = True, ctypes.c_size_t()
                for a in left:
                    for h in self._windows(a["pid"], helpers=True):
                        if self._there(a):
                            _u.SendMessageTimeoutW(h, 0x0016, 1, 1, 2, 1000, ctypes.byref(r))
            time.sleep(0.2)
        return no

    def _package(self, exe: str) -> str:
        """Where the Store build is now: Windows may have put a newer Claude in while it was closed."""
        r = subprocess.run(["powershell.exe", "-NoProfile", "-Command", "(Get-AppxPackage -Name Claude | Select-Object -First 1).InstallLocation"],
                           capture_output=True, text=True, stdin=subprocess.DEVNULL, timeout=60, creationflags=NO_WINDOW)
        place = r.stdout.strip()
        if r.returncode or not place:
            raise OSError("Claude was not found any more")
        return os.path.join(place, "app", os.path.basename(exe))

    def open(self, app: dict) -> None:
        env = winapi.user_environment() if not self.within else dict(self.env)
        env = {k: v for k, v in env.items() if not k.upper().startswith(("CLAUDECODE", "CLAUDE_CODE_", "CLAUDE_AGENT_SDK_", "ELECTRON_RUN_AS_NODE"))}
        quiet = dict(stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, close_fds=True, env=env)
        store = Path(app["exe"]).parent.parent.name.split("_")  # Claude_<version>_x64__<publisher>
        if not app["dir"] and not self.within and len(store) >= 5:
            shell = os.path.join(env.get("SystemRoot") or env.get("SYSTEMROOT") or r"C:\Windows", "explorer.exe")
            subprocess.Popen([shell, f"shell:AppsFolder\\{store[0]}_{store[-1]}!Claude"], **quiet)
            return
        more = [seen.DIR + app["dir"]] if app["dir"] else []
        exe = app["exe"]
        stub = Path(exe).parent.parent / "claude.exe"  # the installer build: this one starts the newest version
        if Path(exe).parent.name.lower().startswith("app-") and stub.is_file():
            exe = str(stub)
        if not os.path.exists(exe) and not self.within and len(store) >= 5:
            exe = self._package(exe)
        try:
            subprocess.Popen([exe, *more], creationflags=BREAKAWAY, **quiet)
        except PermissionError:  # no breakaway allowed here
            subprocess.Popen([exe, *more], creationflags=0x200, **quiet)


class Run:
    def __init__(self, link: Link, data: Path, apps: Apps | None = None):
        self.link, self.data, self.apps = link, data, apps or Apps(link.env)
        self.file = data / "link" / FILE

    def say(self, step: str, **more) -> None:
        """Raises when it can't be written; what must go on without it uses tell()."""
        self.file.parent.mkdir(parents=True, exist_ok=True)
        tmp = self.file.with_name(FILE + ".new")
        tmp.write_text(json.dumps({"pid": os.getpid(), "at": time.time(), "step": step, **more}), encoding="utf-8")
        for left in range(40, -1, -1):
            try:
                return os.replace(tmp, self.file)
            except PermissionError:  # Overarch reads it just now
                if not left:
                    raise
                time.sleep(0.05)

    def tell(self, step: str, **more) -> None:
        """A step for the window. Claude is opened again whether or not it can be shown."""
        try:
            self.say(step, **more)
        except OSError:
            traceback.print_exc(file=sys.stderr)

    def code(self, since: float) -> bool:
        """Claude Code opens the link once, as it does at the start of a session."""
        exe = self.link.code()
        if not exe:
            return False
        try:
            self.link._claude(exe, "mcp", "get", "overarch")
        except Stop as e:
            print(e, file=sys.stderr)
        return self.heard(seen.CODE, since)

    def heard(self, app: str, since: float) -> bool:
        return seen.last(self.data).get(app, 0) >= since

    def go(self, stay: bool = False) -> dict:
        began, running = time.time(), self.apps.running()
        # one that has opened the link since it was started needs no restart
        need = [a for a in running if not self.heard(a["app"], a["born"])]
        self.link.more = [a["dir"] for a in running if a["dir"]]
        asked = [] if stay or self.link.blocked() else need
        opened, no, lost = {}, [], []  # opened: {process id of the closed app: when it was opened again}
        answered = lambda a: a["pid"] in opened and self.heard(a["app"], opened[a["pid"]])
        slow = lambda: [a for a in asked if a not in no and a["pid"] not in opened]

        def settle(waiting, limit: float) -> None:
            """Opens what has closed, also one that needed long, until nothing is waited for."""
            end = time.time() + limit
            while True:
                for a in asked:
                    if a["pid"] not in opened and not self.apps._there(a):
                        opened[a["pid"]] = time.time()
                        try:
                            self.apps.open(a)
                        except Exception:
                            traceback.print_exc(file=sys.stderr)
                            lost.append(a)
                if not waiting() or time.time() >= end:
                    return
                time.sleep(0.3)
        try:
            if asked:
                self.tell("closing", apps=len(asked))
                no += self.apps.close(asked, CLOSE_WAIT)
            self.tell("linking")
            r = self.link.link()
        except BaseException:
            settle(slow, ANSWER_WAIT)
            raise
        if asked:
            self.tell("opening", apps=len(asked) - len(no))
        settle(lambda: False, 0)
        self.tell("waiting", apps=len(opened))
        code = self.code(began) if r["ok"] and r["code"] else None
        settle((lambda: slow() + [a for a in asked if a["pid"] in opened and a not in lost and not answered(a)]) if r["ok"] else slow, ANSWER_WAIT)
        fresh = [a for a in running if (answered(a) if a["pid"] in opened else self.heard(a["app"], a["born"]))]
        quiet = [a for a in asked if a["pid"] in opened and a not in fresh and a not in lost]
        here = {a["app"] for a in self.apps.running()} if quiet else set()
        lost += [a for a in quiet if a["app"] not in here]
        stuck = [a for a in asked if a["pid"] not in opened]
        later = [a for a in need if a not in asked]
        return self.words(r, code, fresh, [a for a in quiet if a not in lost], stuck, lost, later, bool(running))

    def words(self, r, code, fresh, deaf, stuck, lost, later, open_now=True) -> dict:
        n = lambda some: "Claude" if len(some) == 1 else f"{len(some)} of your Claude apps"
        had = lambda some, one, more: one if len(some) == 1 else more
        out, times = [], seen.last(self.data)
        proven = bool(r["ok"] and (fresh or code) and not (deaf or stuck or lost or later or r["part"] or code is False))
        if not r["ok"]:
            out.append(r["text"])
        elif proven:
            heard = max(times.get(a, 0) for a in [x["app"] for x in fresh] + ([seen.CODE] if code else []))
            many = f"All {len(fresh)} Claude apps" if len(fresh) > 1 else "Claude"
            out.append(f"Connected and tested. {many} opened the link, last at {clock(heard)}.")
            if not fresh and r["desktop"]:
                out.append("Chats in Claude’s app can use it too, the next time you open that app.")
        else:
            out.append("The link is in Claude’s settings, but it is not fully tested yet.")
            if r["part"]:
                out.append(r["text"])
            if code is False:
                out.append("Claude Code did not open the link.")
            if not open_now and code is None:
                out.append("Claude is not open now. Open it, then press Test in Overarch’s Settings.")
            if deaf:
                out.append(f"{n(deaf)} opened again but {had(deaf, 'has', 'have')} not opened the link yet.")
            if later:
                out.append(f"{n(later)} will see it after a restart: quit Claude with a right-click on its icon beside the clock, then open it again.")
        if stuck:
            out.append(f"{n(stuck)} did not close by itself. Quit it with a right-click on its icon beside the clock, then open it again.")
        if lost:
            out.append(f"{n(lost)} could not be opened again. Please open it yourself.")
        return {**r, "tested": proven, "text": " ".join(out)}


def main(argv: list[str]) -> int:
    data, stay = Path(argv[0]), "--stay" in argv[1:]
    held = alone(data, 300)  # noqa: F841 - kept until this program ends
    run = Run(Link(Path(__file__).resolve().parent.parent), data)
    try:
        run.say("done", result=run.go(stay))
        return 0
    except Exception:
        why = traceback.format_exc()
        run.say("done", error=why, result={"ok": False, "tested": False, "text": "That did not work. Try again in a moment."})
        return 1


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
