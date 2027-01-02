"""Foley's window: the family's shared Electron window (shellwin.py) with the page-drawn title bar.

The page is one local text (index.html with app.css and app.js put into it): no web port, no network, no other page.
It can call the methods check.allowed names and nothing else; each call's arguments are checked before anything runs.
The frame, full screen, size switches, theme, remembered place, text menu, text size and dragging files out are the suite
kit's (suitewin.py, suiteparts.py, shellwin.py, winmotion.py and page/suite.css, suite.js, icons.js): copies that are never
changed here."""
from __future__ import annotations

import ctypes
import json
import os
import re
import sqlite3
import subprocess
import sys
import threading
import time
import traceback
from ctypes import wintypes as W
from pathlib import Path

from . import APP_ID, ICON, NAME, clipboard, config, folderdialog, shellwin, suitewin
from .check import LISTEN, allowed
from .media import Media
from .send import Refused, Sender, target
from .store import SORTS, TYPES, Library, MineDamaged, broken, credit_line, meta, warm

ROOT = Path(__file__).resolve().parent.parent
PAGE = Path(__file__).resolve().parent / "page"
LOG_CAP = 200_000
WINDOW = {n for n in vars(suitewin.WinApi) if n.startswith("win_")}  # the kit's messages

_u = ctypes.WinDLL("user32", use_last_error=True)
_k = ctypes.WinDLL("kernel32", use_last_error=True)
_vp = ctypes.c_void_p
for _n, _a, _r in (
        ("PostMessageW", [W.HWND, W.UINT, W.WPARAM, W.LPARAM], W.BOOL),
        ("AllowSetForegroundWindow", [W.DWORD], W.BOOL),
        ("GetWindowThreadProcessId", [W.HWND, ctypes.POINTER(W.DWORD)], W.DWORD),
        ("GetPropW", [W.HWND, W.LPCWSTR], W.HANDLE), ("EnumWindows", [_vp, W.LPARAM], W.BOOL)):
    _f = getattr(_u, _n)
    _f.argtypes, _f.restype = _a, _r
_k.CreateMutexW.argtypes, _k.CreateMutexW.restype = [_vp, W.BOOL, W.LPCWSTR], W.HANDLE
_k.CloseHandle.argtypes = [W.HANDLE]


ORIGIN = "app://foley"  # the page's own address; the window shows and reaches nothing else
FLUSH_LIMIT = 2.0  # seconds the page gets to hand over what is still on its way, when the window closes
LONGEST = 9000     # characters of one message from the page: 500 files and two folder names
# A second start waits this long for a copy that is just ending: longer than the kit gives that one at most
REOPEN = shellwin.CALL_LIMIT + shellwin.END_LIMIT + shellwin.KILL_LIMIT + 4
SAVES = {"star", "coll_new", "coll_rename", "coll_delete", "coll_put", "send", "listen", "heard", "heard_clear",
         "look_add", "source_rename", "source_remove"}  # one after another, as the page sent them


class App(suitewin.Window):
    """One Foley window. data: its own folder (index, stars, previews, window place, theme, log, browser profile).
    hidden: for the self-test, not to be seen, never active, no taskbar button."""
    LOOK = "window-settings.json"  # theme, "Reduce motion" and text size, beside the last project and the picked folders
    # What the page remembers until next time (data/left.json): choices only, never what was searched for
    parts = {"text": True, "size": True, "drag": True,
             "keep": {"view": ("list", "grid"), "sort": ("", *(x for x in SORTS if x != "heard")), "kind": ("", *TYPES)}}

    def __init__(self, settings: Path = ROOT / "settings.json", data: Path = ROOT / "data", hidden=False):
        self.settings, self.data, self.hidden = Path(settings), Path(data), hidden
        self.data.mkdir(parents=True, exist_ok=True)
        self.log_lock = threading.Lock()
        self.unlogged: list[str] = []     # lines app.log did not take yet, and why
        self.unlogged_why = ""
        self.title = NAME
        self.app_id = APP_ID + (f".Test{os.getpid()}" if hidden else "")
        self.icon = ROOT / "icon" / ICON
        self.own: dict | None = None  # Foley's part of LOOK: "last" (the last project), "picked" (folders picked as projects), "listen"
        self.new_last, self.new_picks, self.new_listen = None, [], {}  # what came to it since the start
        self.look_load()
        self.cfg = {"sources": [], "catalogues": {}, "projects_in": "", "projects_skip": set(), "cache_mb": 400}
        self.cfg_error = self.note = ""
        self.unread: list[str] = []       # what of the projects folder cannot be read, as it stands in the log
        self.healing = threading.Lock()
        self.lib = self.media = self.sender = None  # opened in run(), once it is sure that no other Foley is open
        self.scanner, self.looker = Scanner(self), Looker(self)
        self.opened: list[str] = []       # what Explorer or Notepad was asked to show (the self-test only notes it)
        self.dialog = None                # the self-test's answer for the folder dialog
        self.copied: list[list[str]] = [] # what went to the clipboard (the self-test only notes it, the real one is never touched)
        self.drag_failed = False
        self.sent_to = ""
        self.mutex = None
        self.blocked: list[str] = []
        self.refused = 0
        self.ready = threading.Event()

    def open_library(self) -> None:
        self.reload()
        warm(self.data, self.log)
        self.lib = Library(self.data, self.log)
        self.media = Media(self.lib, self.data / "cache", self.cfg["cache_mb"], self.log)
        self.sender = Sender(self.lib, self.log)

    def reload(self) -> None:
        """Reads settings.json again. With a mistake in it the last good settings stay, and the page says so."""
        try:
            self.cfg, self.cfg_error = config.load(self.settings), ""
            if self.media:
                self.media.limit = self.cfg["cache_mb"] * 1_000_000
        except config.ConfigError as e:
            self.cfg_error = str(e)

    def own_read(self) -> bool:
        """False: the file is there and can't be read just now, so nothing may be taken from it or saved over it."""
        if self.own is None:
            try:
                self.own = self._read(self.LOOK)
            except OSError as e:
                self.log(f"{self.LOOK} can't be read just now: {e!r}")
        return self.own is not None

    def last_used(self):
        return self.new_last or (self.own.get("last") if self.own_read() else None)

    def keep_last(self, last: dict) -> None:
        self.new_last = last
        self.look_save(last=last)

    def listening(self) -> dict:
        """Volume (0 to 100), playing again and again, playing what gets selected. A value that makes no sense counts as not there."""
        old = self.own.get("listen") if self.own_read() else None
        old = {k: v for k, v in old.items() if k in LISTEN and LISTEN[k](v)} if isinstance(old, dict) else {}
        return {"volume": 100, "loop": False, "follow": False, **old, **self.new_listen}

    def keep_listening(self, new: dict) -> dict:
        """It counts from now on. The file gets it only when the older values in there are known."""
        self.new_listen.update(new)
        if self.own_read():
            self.look_save(listen=self.listening())
        return {"ok": True}

    def info(self) -> dict:
        self.reload()
        s = self.lib.summary()
        with self.lib.lock:
            problems = json.loads(meta(self.lib.db, "problems", "[]"))  # of the last finished scan
            limits = json.loads(meta(self.lib.db, "limits", "{}"))      # projects only partly checked for copies
        return {"name": NAME, "mistake": self.cfg_error, "error": " ".join(x for x in (self.cfg_error or self.note, self.log_trouble()) if x), "last": self.last_used(),
                "listen": self.listening(), "problems": problems, "limits": limits,
                "sources": [{"id": x["id"], "name": x["name"], "n": s["sources"].get(x["id"], 0), "folder": x["folder"],
                             "here": os.path.isdir(x["folder"])} for x in self.cfg["sources"]], **{k: v for k, v in s.items() if k != "sources"}}

    # ---- the list of folders, and what "Look through this PC" found
    def changed(self, go) -> dict:
        """Changes the list in settings.json. Every mistake in there is said before anything is written."""
        out = go()
        self.reload()
        return out

    def source_add(self) -> dict:
        self.reload()
        if self.cfg_error:
            raise Refused(self.cfg_error)
        got = self.dialog if self.hidden else folderdialog.pick(self.hwnd)
        if not got:
            return {"ok": False}
        new, out = self.changed(lambda: config.add(self.settings, [got]))
        if out:
            raise Refused(out[0][1])
        return {"ok": True, "id": new[0]["id"], "name": new[0]["name"]}

    def looked(self) -> dict:
        """The last inventory, with what the library has of it by now."""
        d = self._read("inventory.json")
        if d.get("v") != 1:
            return {"ok": True, "at": 0}
        have = [(s["name"], config.norm(s["folder"]).rstrip("\\") + "\\") for s in self.cfg["sources"]]
        for x in d["rows"]:
            p = config.norm(x["path"]).rstrip("\\") + "\\"
            x["have"] = next(("is" if p == f else "in" for _, f in have if p.startswith(f)), "")
            x["holds"] = "" if x["have"] else next((n for n, f in have if f.startswith(p)), "")
        return {"ok": True, **d}

    def look_rows(self, at: float, rows: list[int]) -> list[str]:
        """The page names rows of the inventory it shows, never a folder."""
        d = self._read("inventory.json")
        if d.get("v") != 1 or d["at"] != at or not all(i < len(d["rows"]) for i in rows):
            raise Refused("That list is not the newest one any more. Open it again.")
        return [d["rows"][i]["path"] for i in rows]

    def look_add(self, at: float, rows: list[int]) -> dict:
        paths = self.look_rows(at, rows)
        new, out = self.changed(lambda: config.add(self.settings, paths))
        return {"ok": True, "names": [s["name"] for s in new], "out": [{"folder": f, "why": why} for f, why in out]}

    def picked_folders(self) -> list[str]:
        p = self.own.get("picked") if self.own_read() else None
        old = [x for x in p if isinstance(x, str)] if isinstance(p, list) else []
        return ([x for x in old if x not in self.new_picks] + self.new_picks)[-20:]

    def keep_picked(self, folder: str) -> None:
        """It counts from now on. The file gets it only when the older ones in there are known."""
        self.new_picks = [p for p in self.new_picks if p != folder] + [folder]
        if self.own_read():
            self.look_save(picked=self.picked_folders())

    def show(self, command: list[str]) -> None:
        'Details left out.'
        self.opened.append(command[-1])
        if self.hidden:
            return
        if command[0] == "explorer.exe" and len(command) == 3:
            subprocess.Popen(f'explorer.exe /select,"{command[2]}"')  # Explorer wants its own quoting; a path has no quotes
        else:
            subprocess.Popen(command)

    # ---- files that leave the window: dragged out or copied. The page names ids; the list and the folders decide.
    def drag_folders(self) -> list[str]:
        return [s["folder"] for s in self.cfg["sources"]]

    def drag_file(self, fid: str) -> str | None:
        """The kit asks for each id, then checks that the file is there and lies in one of drag_folders()."""
        r = self.lib.get(int(fid)) if re.fullmatch(r"[1-9][0-9]{0,14}", fid) else None
        return r["path"] if r else None

    def own_file(self, fid: int) -> str:
        """The same rules for copying."""
        r = self.lib.get(fid)
        real = Path(os.path.realpath(r["path"])) if r else None
        if not real or not real.is_file():
            raise Refused(f"{r['name'] if r else 'A file'} is no longer there. Scan again to update the list.")
        if not any(Path(os.path.realpath(f)) in real.parents for f in self.drag_folders()):
            raise Refused(f"{r['name']} is not in one of your folders any more. Scan again to update the list.")
        return str(real)

    def copy_files(self, ids: list[int]) -> dict:
        """All of them or none."""
        files = list(dict.fromkeys(self.own_file(i) for i in ids))
        if self.hidden:
            self.copied.append(files)
        else:
            try:
                clipboard.put(files)
            except clipboard.Busy:
                raise Refused("Another program is using the clipboard. Try again in a moment.") from None
        return {"ok": True, "n": len(files)}

    def credits(self, ids: list[int]) -> dict:
        'Details left out.'
        rows = [r for r in map(self.lib.get, ids) if r]
        need, dark = ([r for r in rows if r["grp"] == g] for g in ("credit", "unknown"))
        return {"ok": True, "credit": len(need), "unknown": len(dark), "lines": list(dict.fromkeys(filter(None, map(credit_line, need))))}

    def finish(self) -> None:
        self.looker.stop()
        self.scanner.end()
        self.looker.end()
        if self.lib and self.sender:
            self.sender.halt.set()
            self.media.quiet()
            end = time.time() + 10
            while self.sender.busy["on"] and time.time() < end:
                time.sleep(0.05)
            if self.sender.busy["on"]:
                self.log("closing while a copy has not stopped after 10 s")
            self.lib.close()

    # ---- small files -------------------------------------------------------------------------------------------------
    def log(self, text: str) -> None:
        line = f"--- {time.strftime('%Y-%m-%d %H:%M:%S')} [{threading.current_thread().name}]\n{text.rstrip()}\n"
        with self.log_lock:
            self.unlogged = self.unlogged[-199:] + [line]
            self._to_log()
            if self.unlogged:
                print(f"app.log cannot be written ({self.unlogged_why}): {line}", file=sys.stderr)

    def _to_log(self) -> None:
        """Writes what is not in the log yet. What it does not take waits for the next try. Called with log_lock held."""
        p = self.data / "app.log"
        try:
            if p.is_file() and p.stat().st_size > LOG_CAP:
                p.write_text(p.read_text(encoding="utf-8", errors="replace")[-LOG_CAP // 2:], encoding="utf-8")
            with open(p, "a", encoding="utf-8") as f:
                f.write("".join(self.unlogged))
            self.unlogged = []
        except OSError as e:
            self.unlogged_why = e.strerror or type(e).__name__

    def log_trouble(self) -> str:
        """For the page: that the log cannot be written, and the last thing it should have taken."""
        with self.log_lock:
            if self.unlogged:
                self._to_log()
            if not self.unlogged:
                return ""
            return f"data\\app.log cannot be written ({self.unlogged_why}). The last thing for it: {self.unlogged[-1].splitlines()[-1][:200]}"

    def _read(self, name: str) -> dict:
        """Only a missing file is empty. OSError: it is there and can't be read just now, so nothing may be saved over it."""
        p = self.data / name
        for left in range(20, -1, -1):
            try:
                d = json.loads(p.read_text(encoding="utf-8"))
                if isinstance(d, dict):
                    return d
                raise ValueError("not a list of names and values")
            except FileNotFoundError:
                return {}
            except (OSError, ValueError) as e:
                if left:
                    time.sleep(0.05)
                    continue
                if isinstance(e, OSError):
                    raise
                os.replace(p, self.data / (name + ".damaged"))  # kept, and the next save starts a new one
                self.log(f"{name} was damaged and is kept as {name}.damaged: {e}")
                return {}

    def _write(self, name: str, d: dict) -> bool:
        try:
            tmp = self.data / (name + ".tmp")
            tmp.write_text(json.dumps(d), encoding="utf-8")
            for left in range(20, -1, -1):
                try:
                    os.replace(tmp, self.data / name)
                    break
                except PermissionError:  # open in another program just now
                    if not left:
                        raise
                    time.sleep(0.05)
            return True
        except OSError:
            self.log(traceback.format_exc())
            return False

    # ---- what the page may call --------------------------------------------------------------------------------------
    def allowed(self, name, args) -> bool:
        """The kit's nine window messages, then this app's own fixed list (check.py). The messages of its parts (text menu, size,
        keep, drag) are checked in suiteparts.py before anything comes here."""
        if type(name) is not str or type(args) is not list:
            return False
        known = self.win_allowed(name, args)
        return allowed(name, args) if known is None else known

    def in_order(self, name, args) -> bool:
        'What saves:'
        return name in SAVES

    def heal(self, e: Exception, made: int, draw=True) -> None:
        """The index turned out to be damaged: it is put aside, a new one starts empty and the page says so."""
        with self.healing:
            if self.lib.made != made:
                return
            self.scanner.end()  # it holds the file too
            self.lib.rebuild(str(e), made)
            self.note = "The list of files was damaged and starts new. Your stars and collections are safe. Press Scan to fill it again."
            if draw and self.ready.is_set():
                threading.Thread(target=self.redraw, name="redraw", daemon=True).start()

    def page(self) -> str:
        made = self.lib.made
        try:
            info = self.info()
        except sqlite3.DatabaseError as e:
            if not broken(e):
                raise
            self.heal(e, made, draw=False)
            info = self.info()
        return build_page(self.look_class(), info)

    # ---- one at a time ------------------------------------------------------------------------------------------------
    def first(self) -> bool:
        """True for the first window. A second start brings the first one's window forward and returns False."""
        end = time.time() + REOPEN
        with suitewin.StillClosing(self.title, self.app_id, quiet=self.hidden) as note:
            while True:
                ctypes.set_last_error(0)
                m = _k.CreateMutexW(None, False, "Local\\" + self.app_id)
                if m and ctypes.get_last_error() != 183:  # ERROR_ALREADY_EXISTS
                    self.mutex = m
                    return True
                if m:
                    _k.CloseHandle(m)
                h = find_window(self.app_id)
                if h:
                    pid = W.DWORD()
                    _u.GetWindowThreadProcessId(h, ctypes.byref(pid))
                    _u.AllowSetForegroundWindow(pid.value)
                    _u.PostMessageW(h, suitewin.WM_BRING, 0, 0)
                    return False
                if time.time() > end:
                    break
                note.look()
                time.sleep(0.2)
        self.log("another window holds the lock but has no window")
        if not self.hidden:
            message_box(f"{NAME} is already starting, or it is not responding. Try again in a moment.")
        return False

    # ---- running -----------------------------------------------------------------------------------------------------
    def run(self, then=None) -> int:
        if not self.first():
            return 0
        try:
            self.open_library()
            self.show_window(Api(self), html=self.page(), origin=ORIGIN, profile=self.data / ".window", icon=self.icon,
                             relaunch=self._relaunch(), then=then, size=(1240, 820), longest=LONGEST)
        finally:
            if self.mutex:
                _k.CloseHandle(self.mutex)
                self.mutex = None
            self.finish()
        if self.lost:
            self.say_lost()
        return 0

    # ---- closing -----------------------------------------------------------------------------------------------------
    def on_close(self) -> bool:
        """A copy or a preview under way stops, an open folder window goes, and the page hands over what it has not sent yet.
        What it has sent is saved without its help: the kit waits for running calls. Nothing that goes wrong here keeps
        the window open."""
        try:
            self.looker.stop()  # both are told now, so that they have ended when the window program has
            self.scanner.stop()
            self.sender.halt.set()
            self.media.quiet()
            folderdialog.close(self.hwnd)
            self.shell.js("window.FOLEY_flush ? window.FOLEY_flush() : 0", timeout=FLUSH_LIMIT)
        except Exception as e:
            self.log(f"closing: the page did not hand over what was on its way: {e}")
        return True

    def signing_out(self) -> None:
        self.on_close()
        end = time.time() + 0.5
        while self.sender.busy["on"] and time.time() < end:  # the file being copied is taken away again, not left half done
            time.sleep(0.02)

    def window_event(self, m: dict) -> None:
        ev = m.get("ev")
        if ev == "loaded":
            self.ready.set()
        elif ev == "blocked":
            self.blocked.append(m["url"][:80])
        elif ev == "link":  # the page has no links of its own
            self.blocked.append("new window")
        elif ev == "drag-failed":
            self.drag_failed = True
        elif ev == "drag-end":  # let go somewhere, or taken back with Esc: Windows doesn't say which
            ok, self.drag_failed = not self.drag_failed, False
            self.shell.post("js", code=f"window.FOLEY_dragged&&window.FOLEY_dragged({json.dumps(ok)})")
        elif ev == "page-gone":
            threading.Thread(target=self.redraw, name="redraw", daemon=True).start()

    def window_lost(self, why: str) -> None:
        self.log(f"the window is gone: {why}")

    def say_lost(self) -> None:
        """The window program ended by itself: say so, not just a window that vanishes."""
        if not self.hidden:
            message_box(f"{NAME}'s window stopped working and has closed. Your files are not affected; open "
                        f"{NAME} again.\n\nDetails: {self.data / 'app.log'}")

    def redraw(self) -> None:
        time.sleep(1)
        self.shell.post("html", html=self.page())

    def _relaunch(self) -> str:
        """So a pinned window keeps its own name and icon and starts Foley.pyw, not the window program."""
        exe = Path(sys.executable).with_name("pythonw.exe")
        return subprocess.list2cmdline([str(exe if exe.is_file() else sys.executable), str(ROOT / "Foley.pyw")])


class Api(suitewin.WinApi):
    """Everything the page can reach (App.allowed has checked the name and arguments before). The window's own nine
    messages come with the kit."""

    def _do(self, fn, *a):
        made = self._win.lib.made
        try:
            return fn(*a)
        except (Refused, config.ConfigError) as e:
            return {"ok": False, "say": str(e)}
        except Exception as e:
            self._win.log(traceback.format_exc())
            if broken(e):
                try:
                    self._win.heal(e, made)
                    return {"ok": False, "say": self._win.note}
                except Exception as e2:
                    self._win.log(traceback.format_exc())
                    if isinstance(e2, MineDamaged):
                        return {"ok": False, "say": str(e2)}
            return {"ok": False, "say": "Something went wrong. " + (self._win.log_trouble() or "Details are in data/app.log.")}

    def info(self):
        return self._do(self._win.info)

    def find(self, q):
        return self._do(self._win.lib.find, q)

    def item(self, fid):
        return self._do(self._win.lib.details, fid)

    def folders(self, source, folder):
        return self._do(self._win.lib.folders, source, folder)

    def thumbs(self, ids):
        return self._do(self._win.media.thumbs, ids)

    def big(self, fid):
        return self._do(self._win.media.big, fid)

    def sheet(self, fid):
        return self._do(self._win.media.sheet, fid)

    def sound(self, fid):
        return self._do(self._win.media.sound, fid)

    def quiet(self):
        return self._do(self._win.media.quiet)

    def star(self, ids, on):
        return self._do(self._win.lib.star, ids, on) or {"ok": True}

    def coll_new(self, name, ids):
        return self._do(self._win.lib.coll_new, name, ids)

    def coll_rename(self, cid, name):
        return self._do(self._win.lib.coll_rename, cid, name)

    def coll_delete(self, cid):
        return self._do(self._win.lib.coll_delete, cid) or {"ok": True}

    def coll_put(self, cid, ids, on):
        return self._do(self._win.lib.coll_put, cid, ids, on)

    def paths(self, ids):
        return self._do(self._win.lib.paths, ids)

    def copy_files(self, ids):
        return self._do(self._win.copy_files, ids)

    def credits(self, ids):
        return self._do(self._win.credits, ids)

    def listen(self, new):
        return self._do(self._win.keep_listening, new)

    def heard(self, fid):
        return self._do(self._win.lib.played, fid) or {"ok": True}

    def heard_clear(self):
        return self._do(self._win.lib.played_clear) or {"ok": True}

    def lost(self, coll):
        return self._do(self._win.lib.lost, coll)

    def reveal(self, fid):
        def go():
            r = self._win.lib.get(fid)
            if not r or not os.path.exists(r["path"]):
                raise Refused("The file is no longer there. Scan again to update the list.")
            self._win.show(["explorer.exe", "/select,", r["path"]])
            return {"ok": True}
        return self._do(go)

    def settings_open(self):
        return self._do(lambda: self._win.show(["notepad.exe", str(self._win.settings)]) or {"ok": True})

    def paper(self, fid):
        """The file that states the license, shown in Explorer."""
        def go():
            r = self._win.lib.get(fid)
            if not r or not os.path.isfile(r["lic_from"]):
                raise Refused("That file is no longer there. Scan again to update the list.")
            self._win.show(["explorer.exe", "/select,", r["lic_from"]])
            return {"ok": True}
        return self._do(go)

    # ---- the folders of the library
    def source_add(self):
        return self._do(self._win.source_add)

    def source_rename(self, sid, name):
        return self._do(lambda: self._win.changed(lambda: config.rename(self._win.settings, sid, name)) and {"ok": True})

    def source_remove(self, sid):
        return self._do(lambda: self._win.changed(lambda: config.remove(self._win.settings, sid)) and {"ok": True})

    # ---- look through this PC
    def look_start(self):
        return self._do(self._win.looker.start)

    def look_stop(self):
        return self._do(self._win.looker.stop)

    def look_state(self):
        return dict(self._win.looker.state)

    def look_result(self):
        return self._do(self._win.looked)

    def look_add(self, at, rows):
        return self._do(self._win.look_add, at, rows)

    def look_reveal(self, at, row):
        def go():
            folder = self._win.look_rows(at, [row])[0]
            if not os.path.isdir(folder):
                raise Refused("That folder is no longer there.")
            self._win.show(["explorer.exe", folder])
            return {"ok": True}
        return self._do(go)

    def sent_open(self):
        def go():
            if not os.path.isdir(self._win.sent_to):
                raise Refused("That folder is not there.")
            self._win.show(["explorer.exe", self._win.sent_to])
            return {"ok": True}
        return self._do(go)

    # ---- send to project
    def projects(self):
        h = self._win
        unread: list[str] = []
        left: list[tuple] = []
        known = config.projects(h.cfg, unread, left)
        unread += [why for _, why in left]
        for x in unread:
            if x not in h.unread:
                h.log("the projects folder: " + x)
        h.unread = unread
        have = {p["folder"] for p in known}
        extra = [{"name": os.path.basename(p), "folder": p} for p in h.picked_folders() if p not in have and os.path.isdir(p)]
        return self._do(lambda: {"projects": known + extra, "last": h.last_used(), "unread": unread})

    def pick_folder(self):
        def go():
            h = self._win
            got = h.dialog if h.hidden else folderdialog.pick(h.hwnd)
            if not got:
                return {"ok": False}
            folder = os.path.abspath(got)
            target(h.cfg, folder, "")
            h.keep_picked(folder)
            return {"ok": True, "name": os.path.basename(folder), "folder": folder}
        return self._do(go)

    def _project(self, folder):
        if not self._win.sender.allowed_project(self._win.cfg, folder, set(self._win.picked_folders())):
            raise Refused("Pick the project from the list first.")

    def subfolders(self, project, sub):
        def go():
            self._project(project)
            _, at = target(self._win.cfg, project, sub)
            names = []
            if at.is_dir():
                for e in os.scandir(at):
                    if not e.name.startswith((".", "~")) and e.name.lower() not in config.SKIP_IN_PROJECTS and not config.is_link(e) \
                            and e.is_dir(follow_symlinks=False):
                        names.append(e.name)
            return {"ok": True, "names": sorted(names, key=str.lower)[:300]}
        return self._do(go)

    def plan(self, ids, project, sub):
        def go():
            self._project(project)
            return self._win.sender.plan(self._win.cfg, ids, project, sub)
        return self._do(go)

    def send(self, token):
        def go():
            h = self._win
            plan = h.sender.plans.get(token)
            out = h.sender.do(token)
            if out.get("ok"):
                h.sent_to = out["folder"]
                h.keep_last({"project": plan["project"], "sub": plan["sub"]})
            return out
        return self._do(go)

    def send_state(self):
        return dict(self._win.sender.busy)

    def send_stop(self):
        self._win.sender.halt.set()
        return {"ok": True}

    # ---- scan
    def scan_start(self):
        return self._do(self._win.scanner.start)

    def scan_stop(self):
        return self._do(self._win.scanner.stop)

    def scan_state(self):
        return dict(self._win.scanner.state)


def find_window(app_id: str) -> int:
    found = []

    def each(h, _lp):
        if _u.GetPropW(h, app_id):
            found.append(int(h))
            return False
        return True
    cb = ctypes.WINFUNCTYPE(W.BOOL, W.HWND, W.LPARAM)(each)
    _u.EnumWindows(ctypes.cast(cb, _vp), 0)
    return found[0] if found else 0


def build_page(look: str, info: dict, extra: str = "") -> str:
    """look: the classes of <html> (App.look_class)."""
    def read(name):
        return (PAGE / name).read_text(encoding="utf-8")
    data = json.dumps(info).replace("<", "\\u003c")
    parts = {"/*CSS*/": read("app.css"), "/*DATA*/null": data, "/*EXTRA*/": extra, "/*JS*/": read("app.js"),
             "THEME": look, **suitewin.page_parts()}
    return re.sub("|".join(re.escape(k) for k in parts), lambda m: parts[m.group()], read("index.html"))


def message_box(text: str) -> None:
    if os.environ.get("TESTS_SILENT") == "1":  # Windows plays a sound with its own box; the kit has one without
        return suitewin._soundless(NAME, text)
    ctypes.WinDLL("user32").MessageBoxW(None, ctypes.c_wchar_p(text), ctypes.c_wchar_p(NAME), 0x10010)


class Worker:
    """Starts and stops a process of its own, and keeps what it said last. It ends when its input closes."""
    MODULE = NAMED = ""
    MORE: dict = {}      # what else it says while it works
    LAST = 8.0           # seconds to stop by itself when Foley closes, before it is ended

    def __init__(self, app: App):
        self.app, self.proc, self.lock = app, None, threading.Lock()
        self.state = {"on": False, "text": "", "done": 0, "total": 0, "end": "", "say": "", "changed": 0, "n": 0, **self.MORE}

    def arguments(self) -> list[str]:
        return []

    def start(self) -> dict:
        with self.lock:
            if self.state["on"]:
                return {"ok": True}
            self.app.reload()
            if self.app.cfg_error:
                raise Refused(self.app.cfg_error)
            exe = Path(sys.executable).with_name("python.exe")
            self.proc = subprocess.Popen(
                [str(exe if exe.is_file() else sys.executable), "-m", self.MODULE, "--settings", str(self.app.settings), "--data", str(self.app.data), *self.arguments()],
                cwd=str(ROOT), stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE, creationflags=0x08000000)  # it lowers its own priority once it runs: started low it can wait a minute for its first turn
            self.made = self.app.lib.made
            self.state = {"on": True, "text": "Starting", "done": 0, "total": 0, "end": "", "say": "", "changed": 0, "n": self.state["n"] + 1, **self.MORE}
            threading.Thread(target=self._listen, args=(self.proc,), name=self.NAMED, daemon=True).start()
        return {"ok": True}

    def _listen(self, proc) -> None:
        end, wrote = {}, []
        errors = threading.Thread(target=lambda: wrote.append(proc.stderr.read()), name=self.NAMED + "-errors", daemon=True)
        errors.start()
        for line in proc.stdout:
            try:
                d = json.loads(line)
            except ValueError:
                self.app.log(f"the {self.NAMED} said something that cannot be read: {line[:300]!r}")
                continue
            if "end" in d:
                end = d
            else:
                self.state.update({k: d[k] for k in ("text", "done", "total", *self.MORE)})
        proc.wait()
        errors.join()
        proc.stdout.close()
        proc.stderr.close()
        try:
            proc.stdin.close()
        except OSError as e:
            self.app.log(f"the {self.NAMED} had ended before it could be told to stop: {e}")
        if wrote and wrote[0].strip():
            self.app.log(f"the {self.NAMED} wrote: " + wrote[0].decode("utf-8", "replace")[-3000:])
        self.state.update(end=end.get("end", "failed"), say=self.ended(end), changed=end.get("changed", 0), on=False)

    def ended(self, end: dict) -> str:
        'Details left out.'
        raise NotImplementedError

    def stop(self) -> dict:
        try:
            if self.proc and self.proc.poll() is None:
                self.proc.stdin.write(b"stop\n")
                self.proc.stdin.flush()
        except (OSError, ValueError) as e:  # ValueError: it ended just now and its pipe is closed
            if self.proc.poll() is None:
                self.app.log(f"the {self.NAMED} could not be told to stop: {e}")
        return {"ok": True}

    def end(self) -> None:
        """With the window: a worker that does not stop by itself within a few seconds is ended (finished steps stay saved)."""
        if self.proc and self.proc.poll() is None:
            self.stop()
            try:
                self.proc.wait(self.LAST)
            except subprocess.TimeoutExpired:
                self.app.log(f"the {self.NAMED} did not stop by itself within {self.LAST:.0f} s and is ended")
                self.proc.kill()
                try:
                    self.proc.wait(shellwin.KILL_LIMIT)
                except subprocess.TimeoutExpired:
                    self.app.log(f"the {self.NAMED} was stopped, but Windows has not cleared it away yet")


class Scanner(Worker):
    MODULE, NAMED = "app.scan", "scan"

    def ended(self, end: dict) -> str:
        say = {"done": "", "stopped": "", "busy": "Another scan is still running."}.get(end.get("end", ""), end.get("say") or
                                                                                      "The scan ended by itself. What it found so far is kept.")
        if end.get("damaged"):
            try:
                self.app.heal(RuntimeError(say), self.made)
                say = self.app.note
            except Exception as e:
                self.app.log(traceback.format_exc())
                say = str(e)
        elif end.get("end") == "done":
            self.app.note = ""
        return say


class Looker(Worker):
    """Look through this PC (inventory.py). It holds nothing but a small file, so it gets less time when Foley closes."""
    MODULE, NAMED, LAST = "app.inventory", "inventory", 3.0
    MORE = {"files": 0, "folders": 0, "found": []}
    roots: list[str] = []  # the self-test's folders instead of the drives

    def arguments(self) -> list[str]:
        return [x for r in self.roots for x in ("--root", r)]

    def ended(self, end: dict) -> str:
        if end.get("end") == "stopped" and not end["kept"]:
            return "Stopped before anything was found."
        return {"done": "", "stopped": "", "busy": "Foley is already looking through this PC."}.get(end.get("end", ""), end.get("say") or
                                                                                                    "Looking through this PC ended by itself. Try it again.")


def main() -> int:
    app = None
    try:
        check = os.environ.get("FOLEY_CHECK")  # a data folder: run hidden with it (to test the shortcut itself)
        app = App(data=Path(check), hidden=True) if check else App()
        return app.run()
    except Exception as e:
        if app:
            app.log(traceback.format_exc())
        if not os.environ.get("FOLEY_CHECK"):
            message_box(f"{NAME} could not open its window.\n\n{e if isinstance(e, MineDamaged) else f'{type(e).__name__}: {e}'}\n\n"
                        f"Details: {ROOT / 'data' / 'app.log'}")
        return 1
