"""Sees which apps are open and opens, closes and restarts them.

Closing only ever asks (WM_CLOSE, what the window's own X ends in); no code here can end a program by force.
Every action runs on a thread of its own and leaves one plain sentence in `messages` when something is not as wished."""
from __future__ import annotations

import json
import os
import subprocess
import threading
import time
import traceback
from pathlib import Path

from . import winapi
from .registry import NO_BETA, App, Registry

BREAKAWAY = 0x01000000 | 0x00000200  # CREATE_BREAKAWAY_FROM_JOB | CREATE_NEW_PROCESS_GROUP


def _pids_first(wins):
    return sorted(wins, key=lambda w: w["hwnd"])


def explorer(folder: Path) -> None:
    exe = Path(os.environ.get("SystemRoot", r"C:\Windows")) / "explorer.exe"
    subprocess.Popen([str(exe), str(folder)], close_fds=True)


def notepad(file: Path) -> None:
    exe = Path(os.environ.get("SystemRoot", r"C:\Windows")) / "System32" / "notepad.exe"
    subprocess.Popen([str(exe), str(file)], close_fds=True)


class Control:
    # how long each step may take, in seconds (the tests shorten them)
    ask_after = 6.0       # a window still there this long after a close request is probably asking something
    restart_wait = 90.0   # a restart keeps waiting this long for the answer to that question
    end_wait = 121.0      # from the window's end to the program's end: longer than the suite's shared window may take (111 s in shellwin, 6 s in suitewin)
    settle = 5.0          # a program that ended without a window may have handed over to another copy of itself
    tick = 0.2
    fade = 60.0           # a hint that may no longer be true goes after this long

    def __init__(self, registry: Registry, log=lambda text: None, focus=winapi.bring_forward, open_folder=explorer,
                 open_text=notepad):
        self.reg, self.log, self.focus = registry, log, focus
        self.open_folder, self.open_text = open_folder, open_text
        self.lock = threading.RLock()
        self.busy: dict[str, str] = {}
        self.messages: dict[str, dict] = {}
        self.had_window: dict = {}   # process key -> when its window was last seen
        self.browsers: dict = {}     # app id -> (profile folder, pid, key) of the browser process seen on it last
        self.started: dict = {}      # app id -> (Popen, when)
        self.called_off: set = set()
        self._snap, self._snap_at = None, 0.0
        self._strangers: dict = {}   # (pid, its number) -> process(), of those in the last picture that are no app's
        self._apps: list = []        # the apps they were compared with
        self._updates: dict = {}
        self.all_running = False
        self.quit = threading.Event()

    # ---- looking -----------------------------------------------------------------------------------------------------
    def snapshot(self, fresh=False) -> dict:
        with self.lock:
            now = time.monotonic()
            if not fresh and self._snap and now - self._snap_at < 0.25:
                return self._snap
            at, busy = time.time(), dict(self.busy)  # what was true when this picture was begun
            apps = [a for app in self.reg.apps for a in (app, app.beta_build) if a]
            wanted = {"python.exe", "pythonw.exe"} | {a.exe.name.lower() for a in apps}
            # What a process is never changes, so a stranger is asked and compared once. All others are asked every time: one
            # that has ended stays on Windows' list as long as somebody holds its handle, and only process() tells.
            known = self._strangers if apps == self._apps else {}
            every, procs, strangers = winapi.programs(), [], {}
            for pid, (name, _, number) in every.items():
                if name not in wanted:
                    continue
                p = known.get((pid, number)) if number else None
                if p is None:
                    p = winapi.process(pid)
                    if p is None:
                        continue
                    if any(a.is_mine(p) or a.may_be_mine(p) for a in apps):
                        procs.append(p)
                        continue
                strangers[pid, number] = p
            self._strangers, self._apps = strangers, apps
            self._snap = {"procs": procs, "apps": apps, "strangers": list(strangers.values()), "wins": winapi.top_windows(),
                          "parents": {pid: by for pid, (_, by, _) in every.items()}, "at": at, "busy": busy}
            self._snap_at = time.monotonic()  # after the work: that alone can take longer than 0.25 s
            return self._snap

    @staticmethod
    def among(app: App, snap: dict) -> list:
        """Where the app's processes are in this picture. One that is no longer in the list of apps (work on it goes on while
        the list is read anew) may have its own among the strangers; those are asked again, because they may have ended."""
        if app in snap["apps"]:
            return snap["procs"]
        return snap["procs"] + [p for s in snap["strangers"] if (p := winapi.process(s["pid"])) and p["key"] == s["key"]]

    def own(self, app: App, snap: dict) -> list:
        return [p for p in self.among(app, snap) if app.is_mine(p)]

    def look(self, app: App, fresh=False, snap=None) -> dict:
        """{state, wins, keys, dialog}. state: open, hung, starting, closing, background (runs without a window), closed."""
        with self.lock:
            snap, now = snap or self.snapshot(fresh), time.time()
            procs = self.own(app, snap)
            keys = [p["key"] for p in procs]
            pids = {p["pid"] for p in procs}
            # An app in a browser: only the process that has the app's own profile folder open counts, so the same
            # browser under any other profile is never shown, asked to close or waited for.
            owner = self._browser(app) if app.profile else 0
            win_pids = {owner} - {0} if app.profile else pids
            wins = _pids_first(w for w in snap["wins"] if w["pid"] in win_pids and w["title"]
                               and (w["shell"] or w["cls"].startswith(app.window_class)))
            dialog = next((w for w in snap["wins"] if w["pid"] in pids and w["cls"] == "#32770"), None)
            if owner:
                keys = [("browser", owner)]
            if wins:
                shown = {w["pid"] for w in wins}
                for k in keys:
                    if k[1] in shown or k[0] in shown:
                        self.had_window[k] = max(snap["at"], self.had_window.get(k, 0))
                state = "hung" if any(winapi.is_hung(w["hwnd"]) for w in wins) else "open"
            elif keys:
                # a window seen only after this picture was taken is not lost: the page may still hold an older picture
                lost = [t for t in map(self.had_window.get, keys) if t and t <= snap["at"]]
                if lost:
                    state = "closing" if now - max(lost) < self.end_wait else "background"
                elif now - max(self._births(procs, owner)) < app.start_seconds:
                    state = "starting"
                else:
                    state = "background"
            else:
                state = "closed"
            return {"state": state, "wins": wins, "keys": keys, "dialog": dialog}

    def _browser(self, app: App) -> int:
        """The process that has the app's profile folder open, until it has really ended: Firefox takes down the window that
        names the folder a while before that, and a new one started then finds the folder in use and ends without a window."""
        folder = app.profile.folder()
        owner = winapi.profile_owner(folder)
        known = self.browsers.get(app.id)
        if owner:
            if not known or known[:2] != (folder, owner):
                p = winapi.process(owner)
                if p:
                    self.browsers[app.id] = (folder, owner, p["key"])
            return owner
        if known and known[0] == folder and (winapi.process(known[1]) or {}).get("key") == known[2]:
            return known[1]
        self.browsers.pop(app.id, None)
        return 0

    @staticmethod
    def _births(procs, owner):
        browser = winapi.process(owner) if owner else None
        return [p["born"] for p in procs] + ([browser["born"]] if browser else []) or [0]

    def server(self, app: App) -> str:
        """The app's background server: "on", "off", or "other" when a different program has its port. "" without one."""
        s = app.server
        if not s:
            return ""
        pid = winapi.port_owner(s["port"])
        if not pid:
            return "off"
        p = winapi.process(pid)
        ok = bool(p) and (not s.get("program") or os.path.basename(p["exe"]).lower() == s["program"].lower())
        if ok and s.get("pid_file"):
            try:
                ok = json.loads((app.folder / s["pid_file"]).read_text(encoding="utf-8")).get("pid") == pid
            except (OSError, ValueError, AttributeError):
                ok = False
        return "on" if ok else "other"

    def update_of(self, app: App):
        at, value = self._updates.get(app.id, (0, None))
        if time.monotonic() - at > 60 or not at:
            value = app.last_update()
            self._updates[app.id] = (time.monotonic(), value)
        return value

    def state(self) -> dict:
        """What the page draws, for every app."""
        return self.state_and_snap()[0]

    def state_and_snap(self) -> tuple[dict, dict]:
        """The same with the snapshot it was read from, for a caller that has more to look up at this moment."""
        with self.lock:
            rev = self.reg.rev
            self.reg.refresh()
            if self.reg.rev != rev:
                self._updates.clear()
            apps = list(self.reg.apps)
            snap = self.snapshot()
        out = []
        for a in apps:
            row = {"id": a.id, "server": "", "missing": a.missing(), "version": a.version.read(), **self._row(a, snap)}
            beta = {"state": "closed", "busy": "", "version": "", "why": NO_BETA}
            if a.beta_build:
                r = self._row(a.beta_build, snap)
                row["message"] = row["message"] or r["message"]  # one box for both; the beta's sentences name the beta
                beta = {"state": r["state"], "busy": r["busy"], "version": a.beta_build.version.read(),
                        "why": a.no_beta() if r["state"] == "closed" and not r["busy"] else ""}
            out.append({**row, "beta_build": beta})
        return {"rev": self.reg.rev, "error": self.reg.error, "version": self.reg.version.read(), "apps": out,
                "opening_all": self.all_running}, snap

    def _row(self, a: App, snap: dict) -> dict:
        """What the page is told about one program, an app or its beta: {state, windows, busy, message[, server]}."""
        row = {"state": "unknown", "windows": 0, "message": None,
               "busy": self.busy.get(a.id) or snap["busy"].get(a.id, "")}  # work that ended after the picture was taken: the next one shows its result
        try:
            l = self.look(a, snap=snap)
            st = l["state"]
            if st == "closed" and self.busy.get(a.id) in ("open", "restart") and a.id in self.started:
                st = "starting"
            m = self.messages.get(a.id)
            if m and not self.busy.get(a.id) and (st in m["until"] or time.monotonic() > m["end"]):
                self.messages.pop(a.id, None)
                m = None
            if not m and st == "starting" and l["dialog"]:
                m = {"kind": "warn", "text": f"{a.name} is showing a message in a small window of its own."}
            row.update(state=st, windows=len(l["wins"]), server=self.server(a),
                       message={"kind": m["kind"], "text": m["text"]} if m else None)
        except Exception:
            self.log(traceback.format_exc())
            row["message"] = {"kind": "error", "text": f"Could not tell whether {a.name} is open."}
        return row

    def info(self) -> dict:
        """What rarely changes: names and their drawn forms, icons, last updates (and the versions, for the first picture)."""
        with self.lock:
            apps = list(self.reg.apps)
        return {"rev": self.reg.rev, "error": self.reg.error, "name": self.reg.hub.get("name") or "Overarch",
                "version": self.reg.version.read(),
                "apps": [{"id": a.id, "name": a.name, "old_name": a.old_name, "beta": a.beta, "about": a.about, "icon": a.icon_uri(),
                          "folder": str(a.folder), "has_server": bool(a.server), "update": self.update_of(a),
                          "version": a.version.read(), "wordmark": a.wordmark.read()}
                         for a in apps]}

    # ---- doing -------------------------------------------------------------------------------------------------------
    def say(self, app: App, kind: str, text: str, until=(), fade=float("inf")) -> None:
        """until: the states in which the sentence is no longer true. fade: seconds after which it goes anyway."""
        self.messages[app.id] = {"kind": kind, "text": text, "until": until, "end": time.monotonic() + fade}

    def do(self, action: str, app_id: str = "") -> dict:
        """From the page. Only these actions, only ids from apps.json. Returns at once; the work goes on by itself."""
        if action == "open_all":
            return self._open_all()
        if action == "settings":
            return self._settings()
        if action == "refresh":
            with self.lock:  # the new rev makes the page fetch names, icons, drawn names and dates again
                self.reg.reload()
                self._updates.clear()
            return {"ok": True}
        app = self.reg.get(app_id)
        beta = app.beta_build if app is not None else None
        if beta is not None and action == "dismiss" and app.id not in self.messages and beta.id in self.messages:
            self.messages.pop(beta.id, None)  # the box shows the beta's sentence only while the app has none
            return {"ok": True}
        if app is not None and action == "dismiss":
            self.messages.pop(app.id, None)
            if self.busy.get(app.id) == "restart":
                self.called_off.add(app.id)
            return {"ok": True}
        if app is not None and action == "open" and self.busy.get(app.id) in ("close", "restart"):
            wins = self.look(app)["wins"]
            if wins:
                self.focus(wins[-1]["hwnd"])
            return {"ok": bool(wins)}
        if action == "beta":  # opens the beta or brings it forward; it is closed by its own window, never from here
            if beta is None or (app.no_beta() and self.look(beta)["state"] == "closed"):
                return {"ok": False}
            return {"ok": self._run(beta, "open", self._open) is not None}
        work = {"open": self._open, "close": self._close, "restart": self._restart, "folder": self._folder}.get(action)
        if app is None or work is None:
            return {"ok": False}
        if action == "folder":
            self._folder(app)
            return {"ok": True}
        return {"ok": self._run(app, action, work) is not None}

    def _run(self, app: App, action: str, work):
        with self.lock:
            if self.busy.get(app.id):
                return None
            self.busy[app.id] = action
            self.called_off.discard(app.id)
            self.messages.pop(app.id, None)

        def body():
            try:
                work(app)
            except Exception:
                self.log(traceback.format_exc())
                self.say(app, "error", f"Something went wrong with {app.name}. Details are in Overarch's app.log.")
            finally:
                with self.lock:
                    self.busy.pop(app.id, None)
                    self.started.pop(app.id, None)
        t = threading.Thread(target=body, name=f"{action}-{app.id}", daemon=True)
        t.start()
        return t

    def finish(self, seconds: float = end_wait + 5) -> None:
        """The hub's window has closed: a restart under way still gets its second half, everything else just stops."""
        end = time.monotonic() + seconds
        while time.monotonic() < end and "restart" in self.busy.values():
            time.sleep(self.tick)
        self.quit.set()

    def _open_all(self) -> dict:
        with self.lock:
            if self.all_running:
                return {"ok": False}
            self.all_running = True

        def body():
            try:
                for app in list(self.reg.apps):  # one after the other, so four starts do not fight over the PC
                    if self.quit.is_set():
                        return
                    try:
                        if self.look(app, fresh=True)["state"] != "closed":
                            continue
                        t = self._run(app, "open", self._open)
                    except Exception:
                        self.log(traceback.format_exc())
                        self.say(app, "error", f"{app.name} could not be opened. Details are in Overarch's app.log.", until=("open",))
                        continue
                    if t:
                        t.join(25)
            finally:
                self.all_running = False
        threading.Thread(target=body, name="open-all", daemon=True).start()
        return {"ok": True}

    def _settings(self) -> dict:
        try:
            self.open_text(self.reg.path)
            return {"ok": True}
        except OSError:
            self.log(traceback.format_exc())
            return {"ok": False}

    def _folder(self, app: App) -> None:
        if not app.folder.is_dir():
            self.say(app, "error", f"The folder {app.folder} is not there. If it moved, correct its entry in apps.json.")
            return
        try:
            self.open_folder(app.folder)
        except OSError as e:
            self.say(app, "error", f"The folder could not be opened: {e.strerror or e}.")

    def _open(self, app: App) -> None:
        l = self.look(app, fresh=True)
        if l["state"] == "closing":  # its window is gone and it is still saving: a second copy now would clash with it
            self._until(lambda: self.look(app, True)["state"] != "closing", self.end_wait)
            l = self.look(app, fresh=True)
        st = l["state"]
        if st in ("open", "hung"):
            self.focus(l["wins"][-1]["hwnd"])
            if st == "hung":
                self.say(app, "warn", f"{app.name} is open but not responding. Give it a moment.", until=("open", "closed"))
        elif st == "starting":
            self._await_window(app, None)
        elif st in ("background", "closing"):
            self.say(app, "error", f"{app.name} is running without a window, so a second copy was not started. "
                     "If this stays, end it in Task Manager and open it again.", until=("open", "closed"))
        else:
            self._launch(app)

    def _launch(self, app: App) -> None:
        why = app.missing()
        if why:
            self.say(app, "error", why)
            return
        by_hand = next((p for p in self.among(app, self.snapshot(True)) if app.may_be_mine(p)), None)
        if by_hand:
            self.say(app, "warn", f"{app.name} may already be running: it seems to have been started by hand (process "
                     f"{by_hand['pid']}). A second copy was not started; use its own window or close it first.",
                     until=("open",), fade=self.fade)
            return
        kw = dict(cwd=str(app.start_in), env=winapi.user_environment(), close_fds=True)
        try:
            try:
                p = subprocess.Popen(app.command, creationflags=BREAKAWAY, **kw)
            except PermissionError:  # no breakaway allowed here
                self.log(f"{app.name}: started without breakaway, so it can end together with what started Overarch")
                p = subprocess.Popen(app.command, creationflags=0x200, **kw)
        except OSError as e:
            self.log(traceback.format_exc())
            self.say(app, "error", f"{app.name} could not be started: {e.strerror or e}.")
            return
        with self.lock:
            self.started[app.id] = (p, time.time())
        self._await_window(app, p)

    def _await_window(self, app: App, p) -> None:
        end, gone = time.monotonic() + app.start_seconds, None
        while time.monotonic() < end and not self.quit.is_set():
            l = self.look(app, fresh=True)
            if l["wins"]:
                if winapi.foreground_is_mine():
                    self.focus(l["wins"][-1]["hwnd"])
                return
            if l["state"] == "closed" and (p is None or p.poll() is not None):
                gone = gone or time.monotonic()
                code = p.returncode if p is not None else 0
                if code or time.monotonic() - gone > self.settle:
                    where = f" Its own log may say why: {app.log}" if app.log and app.log.is_file() else ""
                    self.say(app, "error", f"{app.name} ended again before it showed a window.{where}", until=("open",))
                    return
            else:
                gone = None
            time.sleep(self.tick)
        if not self.quit.is_set():
            self.say(app, "warn", f"{app.name} has not shown a window after {round(app.start_seconds)} seconds. "
                     "It is still running and may just be slow.", until=("open", "closed"))

    def _until(self, test, seconds: float) -> bool:
        end = time.monotonic() + seconds
        while not self.quit.is_set():
            if test():
                return True
            if time.monotonic() >= end:
                return False
            time.sleep(self.tick)
        return False

    def _ask_to_close(self, app: App, patient: bool) -> bool:
        """Ask every window of the app to close. True once they are gone. patient: a restart waits for the answer."""
        l = self.look(app, fresh=True)
        if not l["wins"]:
            if l["state"] == "closed":
                return True
            self.say(app, "warn", f"{app.name} has no window to close right now. Try again in a moment.",
                     until=("open", "closed"))
            return False
        if l["state"] == "hung":
            self.say(app, "error", f"{app.name} is not responding, so it was not closed. Wait for it, or end it "
                     "yourself in Task Manager; unsaved work would be lost.", until=("open", "closed"))
            return False
        blocked = [w for w in l["wins"] if not winapi.is_enabled(w["hwnd"])]
        if blocked:
            self.focus(blocked[0]["hwnd"])
            self.say(app, "warn", f"{app.name} has a dialog open. Answer it first, then close again.",
                     until=("closed",), fade=self.fade)
            return False
        targets = [w["hwnd"] for w in l["wins"]]
        for h in targets:
            winapi.ask_close(h)

        def gone():
            return not self.look(app, True)["wins"]
        if self._until(gone, self.ask_after):
            return True
        left = self.look(app, True)["wins"]
        if left:
            self.focus(left[-1]["hwnd"])
            after = " It starts again once it has closed; dismiss this to call that off." if patient else ""
            self.say(app, "warn", f"{app.name} is still open. It may be asking about unsaved work: look at its window."
                     + after, until=("closed",), fade=self.fade)
        if patient:
            self._until(lambda: app.id in self.called_off or gone(), self.restart_wait)
            if app.id in self.called_off:
                return False
            if gone():
                self.messages.pop(app.id, None)
                return True
            return False
        return gone()

    def _close(self, app: App) -> None:
        if self._ask_to_close(app, False):
            self.messages.pop(app.id, None)

    def _restart(self, app: App) -> None:
        if not self._ask_to_close(app, True):
            m = self.messages.get(app.id)
            if m and "starts again" in m["text"]:
                self.say(app, "warn", f"{app.name} is still open, so it was not restarted.", until=("closed",),
                         fade=self.fade)
            return
        if not self._until(lambda: self.look(app, True)["state"] == "closed", self.end_wait):
            self.say(app, "error", f"{app.name}'s window closed, but the program is still finishing, so it was not "
                     "started again. Open it in a moment.", until=("open", "closed"))
            return
        self._launch(app)
