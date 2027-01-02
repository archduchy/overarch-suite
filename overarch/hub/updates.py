"""Tells the person about a new version of the apps and, when they press Update, gets the installer, proves it and starts it.

Updates(root, data, folder, trust, open_apps, log).do(word) is all there is: one of WORDS, and what the page draws comes back.
Work goes on by itself on a thread; the page asks again with "state". close() when the window closes.

What may be believed: the signed file (update_file.py), once its signature is proved, and the installer's own list
(installed.json) beside the apps. What is remembered (data/update.json) holds no path, no command and no address, so a
changed one can cost a notice and nothing else."""
from __future__ import annotations

import ctypes
import hashlib
import http.client
import io
import json
import math
import msvcrt
import os
import re
import shutil
import socket
import ssl
import subprocess
import tempfile
import threading
import time
import traceback
from ctypes import wintypes as W
from pathlib import Path
from urllib.parse import urljoin, urlsplit

from . import update_file, update_link, update_start, update_trust
from .update_file import number
from .update_start import patient
from .winapi import user_environment

WORDS = ("state", "look", "get", "stop", "start", "later", "on", "off", "page")
FOLDER = "Overarch update"  # below LOCALAPPDATA. Removing the apps looks for this name and for update_link.NAME
DAY = 86_400
HOPS = 4
CONNECT, STEP = 10.0, 0.25  # seconds: for a connection; until somebody who wants to end a download is heard
BREAKAWAY = 0x01000000 | 0x00000200  # CREATE_BREAKAWAY_FROM_JOB | CREATE_NEW_PROCESS_GROUP
ABOUT = "Starts the update of the Overarch apps again"

# Every text of the strip: (bold words, the rest, buttons as (word, label), whether it is a failure)
_LATER, _OK, _GET, _AGAIN, _NOW = ("later", "Later"), ("later", "OK"), ("get", "Update"), ("get", "Try again"), ("start", "Update now")
STRIP = {
    "found": ("Update available.", "It's a {mb} MB download. Everything you made stays.", (_GET, _LATER), False),
    "downloading": ("Getting the update.", "{done}You can keep working.", (("stop", "Cancel"),), False),
    "checking": ("Checking the update.", "This takes a moment.", (), False),
    "ready": ("The update is ready.", "{open}Overarch {closes}opens again when it's done.", (_NOW, _LATER), False),
    "tether": ("Tether is still on.", "Right-click its icon beside the clock and choose Quit. Then press Update now again.", (_NOW, _LATER), False),
    "starting": ("Updating now.", "Overarch closes in a moment and comes back in a few minutes.", (), False),
    "done": ("You're up to date.", "Everything you made is still there.", (_OK,), False),
    "unfinished": ("The update didn't finish.", "Some apps may not work until it does. Nothing you made is lost.", (_AGAIN, _LATER), True),
    "by_hand": ("The last setup didn't finish.", "Open the installer file again. It puts everything right, and nothing you made is lost.", (_LATER,), True),
    "not_installed": ("The update wasn't installed.", "You can keep using your apps.", (_AGAIN, _LATER), True),
    "newer": ("You already have a newer version.", "Nothing was changed.", (_OK,), False),
    "stopped": ("Update stopped.", "Nothing was changed.", (_GET, _LATER), False),
    "failed": ("The download didn't finish.", "Nothing was changed.", (_AGAIN, _LATER), True),
    "fake": ("This file isn't the real update, so it was deleted.", "Nothing was changed. Please try again another day.", (_OK,), True),
    "refused": ("Windows didn't let the update start.", "You can get it from the download page instead.", (("page", "Open page"), _LATER), True),
    "space": ("Not enough free space.", "The update needs about {gb} GB. Free some up, then try again.", (_AGAIN, _LATER), True),
    "offline": ("No internet right now.", "Try again when you're back online.", (_AGAIN, _LATER), True),
}
# Instead of the texts above, when the installer shows its pages, because the licence in the update is not the one that was accepted here
READY_PAGES = "The installer opens and shows a new licence. {open}Overarch closes for it, and the installer's last page opens it again."
STARTING_PAGES = "The installer has opened. Read its licence and follow its pages. Overarch closes when you start the update there."
TETHER_ON = "If your phone is connected through Tether, it loses the connection, and Tether stays off afterwards. Do this at the PC, not from the phone."
TETHER_WAS_ON = "Tether was on before the update. Open it again if you want to use your phone. It shows a new PIN."
ABOUT_LOOKING = ("At most once a day, and again at the next start if that didn't work, Overarch looks at its download page on GitHub. It sends nothing about you. "
                 "GitHub sees your internet address, as with any page you open, and that it is Overarch asking.")
NOT_THIS_COPY = "This copy wasn't put in by the installer, so it doesn't look for updates."
ANSWERS = {"": "", "looking": "Looking\u2026", "newest": "You have the newest version.", "there": "An update is there.",
           "failed": "That didn't work. Check your internet and try again."}
BUSY = ("downloading", "checking", "starting")
AGAIN_AS_FOUND = ("not_installed", "stopped", "failed", "fake", "refused", "space", "offline")  # after Later: the plain notice again


class Refused(Exception):
    """An answer that is not taken: another address, or not what was asked for."""


class TooMuch(Refused):
    """More bytes than the signed file, or than the signed size allows."""


class Stopped(Exception):
    """The person, or the closing window, ended it."""


NO_ANSWER = (OSError, http.client.HTTPException)


# ---- the network -----------------------------------------------------------------------------------------------------
def address(url: str, hosts) -> tuple[str, str]:
    """(host, path) of an https address on one of these hosts. Refused: any other."""
    u = urlsplit(url)
    host = u.netloc.lower()
    if u.scheme != "https" or not re.fullmatch(r"[a-z0-9.-]+(:[0-9]+)?", host) or not any(
            host.endswith(h[1:]) if h.startswith("*.") else host == h for h in hosts):
        raise Refused("it was sent on to an address that is not the download page's")
    return host, (u.path or "/") + ("?" + u.query if u.query else "")


class _Line(io.RawIOBase):
    """What http.client reads the answer from. It waits in short steps, so that an end from outside is noticed at once: on Windows
    nothing wakes a program that waits for the network."""

    def __init__(self, sock, go_on, silence: float):
        self.sock, self.go_on, self.silence, self.sendall = sock, go_on, silence, sock.sendall

    def readable(self) -> bool:
        return True

    def makefile(self, *_a) -> io.BufferedReader:
        return io.BufferedReader(self)

    def close(self) -> None:
        """http.client closes it as soon as the head has come. The connection is closed where it was made."""

    def patient(self, step):
        end = time.monotonic() + self.silence
        while True:
            self.go_on()
            try:
                return step()
            except TimeoutError:
                if time.monotonic() > end:
                    raise

    def readinto(self, buf) -> int:
        return self.patient(lambda: self.sock.recv_into(buf))


class Fetch:
    """One download. stop() ends it from outside."""

    def __init__(self, trust, silence: float, total: float):
        self.hosts, self.silence, self.end = trust.HOSTS, silence, time.monotonic() + total
        self.tls = ssl.create_default_context(cadata=trust.CERTIFICATES)
        self.stopped = False

    def stop(self) -> None:
        self.stopped = True

    def _on(self) -> None:
        if self.stopped:
            raise Stopped()
        if time.monotonic() > self.end:
            raise TimeoutError("it took too long")

    def get(self, url: str, most: int, take) -> int:
        """Gives the body to take(piece), at most `most` bytes. Returns the answer's number: 200, or 404 for nothing there."""
        for _ in range(HOPS + 1):
            status, on = self._one(url, most, take)
            if not on:
                return status
            url = urljoin(url, on)
        raise Refused("it was sent on too often")

    def _one(self, url: str, most: int, take) -> tuple[int, str]:
        host, path = address(url, self.hosts)
        self._on()
        name, _, port = host.partition(":")
        with socket.create_connection((name, int(port or 443)), timeout=min(self.silence, CONNECT)) as plain:
            plain.settimeout(STEP)
            with self.tls.wrap_socket(plain, server_hostname=name, do_handshake_on_connect=False) as sock:
                line = _Line(sock, self._on, self.silence)
                line.patient(sock.do_handshake)
                ask = http.client.HTTPConnection(host)
                ask.sock = line
                ask.request("GET", path, headers={"User-Agent": "Overarch"})
                with ask.getresponse() as r:
                    return self._answer(r, most, take)

    def _answer(self, r, most: int, take) -> tuple[int, str]:
        if r.status in (301, 302, 303, 307, 308):
            return r.status, r.headers.get("Location") or ""
        if r.status == 404:
            return 404, ""
        if r.status != 200:
            raise Refused(f"the page answered {r.status}")
        got = 0
        while piece := r.read1(1 << 16):
            self._on()
            got += len(piece)
            if got > most:
                raise TooMuch("it is longer than it may be")
            take(piece)
        return 200, ""


# ---- the file --------------------------------------------------------------------------------------------------------
_k = ctypes.WinDLL("kernel32", use_last_error=True)
_k.CreateFileW.argtypes = [W.LPCWSTR, W.DWORD, W.DWORD, ctypes.c_void_p, W.DWORD, W.DWORD, W.HANDLE]
_k.CreateFileW.restype = W.HANDLE
_k.GetFinalPathNameByHandleW.argtypes = [W.HANDLE, W.LPWSTR, W.DWORD, W.DWORD]


class Held:
    """The installer, opened so that everybody else may only read it. What is checked and what is started is this opening."""

    def __init__(self, file: Path):
        h = _k.CreateFileW(str(file), 0x80000000, 1, None, 3, 0x08000000, None)  # GENERIC_READ, FILE_SHARE_READ, OPEN_EXISTING, read in a row
        if h in (None, W.HANDLE(-1).value):
            raise ctypes.WinError(ctypes.get_last_error())
        self.fd, self.handle = msvcrt.open_osfhandle(h, os.O_RDONLY), h
        buf = ctypes.create_unicode_buffer(32768)
        if not _k.GetFinalPathNameByHandleW(h, buf, len(buf), 0):
            self.close()
            raise OSError("Windows did not say where the file really is")
        real = buf.value
        self.path = Path("\\\\" + real[8:] if real.startswith("\\\\?\\UNC\\") else real.removeprefix("\\\\?\\"))

    def is_it(self, size: int, sha256: str, go_on=lambda: True) -> bool:
        if os.fstat(self.fd).st_size != size:
            return False
        os.lseek(self.fd, 0, os.SEEK_SET)
        h = hashlib.sha256()
        while piece := os.read(self.fd, 1 << 20):
            if not go_on():
                raise Stopped()
            h.update(piece)
        return h.hexdigest() == sha256

    def close(self) -> None:
        if self.fd is not None:
            os.close(self.fd)
            self.fd = None


def _save(file: Path, data: bytes) -> None:
    """On the disk before the next step: a power cut must not leave an empty one."""
    with patient(lambda: open(file, "wb")) as f:
        f.write(data)
        f.flush()
        os.fsync(f.fileno())


def installer_name(version: str) -> str:
    return f"Overarch.Setup.{version}.exe"


def update_folder() -> Path:
    """Where the installer is kept."""
    return Path(os.environ["LOCALAPPDATA"]) / FOLDER


def open_apps_of(control) -> list[dict]:
    """The apps that the installer will ask to close, from the hub's Control. One without a window is left alone by it (Emboss
    for Claude, Relay's server); only Tether counts also then, because it serves a phone that way."""
    names = {a.id: a.name for a in control.reg.apps}
    return [{"id": r["id"], "name": names.get(r["id"], r["id"]), "window": r["windows"] > 0} for r in control.state()["apps"]
            if r["windows"] or r["state"] == "starting" or r["id"] == "tether" and r["state"] in ("background", "closing")]


def listed(names: list[str]) -> str:
    return names[0] if len(names) == 1 else ", ".join(names[:-1]) + " and " + names[-1]


class Updates:
    """root: the folder with all the apps. data: Overarch's own data folder. folder: where the installer is kept.
    open_apps(): [{"id", "name", "window"}] of the apps that are open now. The rest is for the tests."""
    # in seconds (the tests shorten them)
    first_look = 10.0               # after the page is there
    look_limits = (10.0, 20.0)      # silence, and in all
    load_limits = (30.0, 3 * 3600.0)
    gone_wait = 60.0                # an installer that has just opened Overarch still holds its own file for a moment

    def __init__(self, root: Path, data: Path, folder: Path, trust=update_trust, open_apps=lambda: [], log=lambda text: None, *,
                 desktop: Path | None = None, browse=os.startfile, environment=user_environment, now=time.time):
        self.root, self.data, self.folder, self.trust = Path(os.path.realpath(root)), Path(data), Path(folder), trust
        self.open_apps, self.log, self.desktop, self.browse, self.environment, self.now = open_apps, log, desktop, browse, environment, now
        self.lock = threading.RLock()
        self.kind = ""                   # what the strip says: a name from STRIP, or nothing
        self.content = None              # the signed content that is on offer
        self.ahead: list[str] = []       # names of apps that are newer here than in it
        self.got = 0
        self.held: Held | None = None    # the checked installer
        self.fetch: Fetch | None = None  # what Cancel ends
        self.fetches: set[Fetch] = set() # everything that talks to the page just now
        self.work: threading.Thread | None = None
        self.looker: threading.Timer | None = None
        self.answer = ""                 # of Settings' "Look now"
        self.pages = False               # the installer that was started shows its pages
        self.was_on = False              # Tether, before the update that has just ended
        self.begun = self.closing = False
        self.aside: dict = {}            # what belongs into update.json while that is damaged
        self.told: set[str] = set()      # what the log needs only once: the page asks every second
        self.read = None                 # the installer's list as it was read last

    # ---- what the page may say -----------------------------------------------------------------------------------------
    def do(self, word) -> dict:
        if type(word) is not str or word not in WORDS:
            return {"ok": False}
        with self.lock:
            if self.closing:
                return {"ok": False}
            if not self.begun:
                self.begun = True
                self._begin()
            {"look": self._press_look, "get": self._press_get, "stop": self._press_stop, "start": self._press_start, "later": self._press_later,
             "on": lambda: self._keep(on=True), "off": lambda: self._keep(on=False), "page": self._press_page, "state": self._ask_again}[word]()
            return {"ok": True, **self._state()}

    def close(self, seconds: float = 5.0) -> None:
        """The window closes: a download ends and leaves nothing behind. An installer that runs goes on. One that is just being started keeps its
        file held until it runs: _start lets go of it, or the end of this program does."""
        with self.lock:
            self.closing = True
            if self.looker:
                self.looker.cancel()
            work = self.work if self.kind in ("downloading", "checking") else None
            running = list(self.fetches)
        for f in running:
            f.stop()
        if work:
            work.join(seconds)
        with self.lock:
            if self.kind != "starting":
                self._let_go()

    def _press_look(self) -> None:
        if self._may() and self.answer != "looking":
            self.answer = "looking"
            threading.Thread(target=self._look, args=(True,), name="update-look", daemon=True).start()

    def _press_get(self) -> None:
        if self.kind in BUSY or self.kind in ("ready", "tether", "by_hand") or not self._may():
            return
        self._keep(later=0)
        self.kind, self.got, self.fetch = "downloading", 0, None
        self._start_work(self._get)

    def _press_stop(self) -> None:
        if self.kind == "downloading" and self.fetch:
            self.fetch.stop()

    def _press_start(self) -> None:
        if self.kind not in ("ready", "tether") or not self.held or not self._may():
            return
        self._keep(later=0)
        self.kind = "starting"
        self._start_work(self._start)

    def _press_later(self) -> None:
        if self.kind in ("done", "newer"):
            self.kind, self.was_on = "", False
        elif self.kind and self.kind not in BUSY:
            self._keep(later=self.now())
            if self.kind in AGAIN_AS_FOUND:
                self.kind = "unfinished" if self._list()["unfinished"] else "found" if self.content else ""

    def _press_page(self) -> None:
        try:
            self.browse(self.trust.PAGE + "/latest")
        except OSError as e:
            self.log(f"update: the download page could not be opened: {e}")

    def _ask_again(self) -> None:
        if self.kind == "starting" and not self.held:  # an installer that this Overarch did not start
            self._settle()

    def _start_work(self, job) -> None:
        def body():
            try:
                job()
            except Stopped:
                self._say("stopped")
            except Exception:
                self.log("update: " + traceback.format_exc())
                with self.lock:
                    self._let_go()
                    self.kind = "failed"
        self.work = threading.Thread(target=body, name="update", daemon=True)
        self.work.start()

    def _say(self, kind: str, log: str = "") -> None:
        with self.lock:
            self.kind = kind
        if log:
            self.log("update: " + log)

    def _log_once(self, text: str) -> None:
        if text not in self.told:
            self.told.add(text)
            self.log("update: " + text)

    # ---- what is remembered --------------------------------------------------------------------------------------------
    def _words_file(self) -> dict | None:
        """What update.json holds. None: it is there, but nobody can tell what it says."""
        try:
            d = json.loads(patient(lambda: (self.data / "update.json").read_text(encoding="utf-8")))
            if type(d) is not dict:
                raise ValueError("it has another form")
            return d
        except FileNotFoundError:
            return {}
        except (OSError, ValueError, RecursionError) as e:
            self._log_once(f"update.json can't be read, so looking counts as switched off until the switch is used: {type(e).__name__}")
            return None

    def _kept_words(self) -> dict:
        return self._known(self._words_file())

    def _known(self, d: dict | None) -> dict:
        """Only these fields, each of its own kind; anything else in the file is passed over."""
        d = {"on": False, **self.aside} if d is None else d
        when = lambda v: v if type(v) in (int, float) and abs(v) < 1e12 else 0
        which = lambda v: v if number(v) else ""
        return {"on": d.get("on") is not False, "looked": when(d.get("looked")), "later": when(d.get("later")), "highest": which(d.get("highest")),
                "started": which(d.get("started")), "tether_was_on": d.get("tether_was_on") is True}

    def _keep(self, **new) -> None:
        with self.lock:
            d = self._words_file()
            now = self._known(d)
            if d is None and "on" not in new:  # the person's choice may still be in it
                self.aside.update(new)
                return
            if d is not None and {**now, **new} == now:
                return
            try:
                self.data.mkdir(parents=True, exist_ok=True)
                _save(self.data / "update.json.new", json.dumps({**now, **new}).encode())
                patient(lambda: os.replace(self.data / "update.json.new", self.data / "update.json"))
                self.aside.clear()
            except OSError as e:
                self.log(f"update: update.json could not be saved: {e}")

    def _list(self) -> dict:
        """The installer's list: {"apps", "known", "unfinished", "root"}. Nothing in it when it is missing or damaged."""
        file = self.root / "Setup files" / "installed.json"
        try:
            s = file.stat()
            if self.read and self.read[0] == (s.st_mtime_ns, s.st_size):
                return self.read[1]
            d = json.loads(patient(lambda: file.read_text(encoding="utf-8-sig")))
            apps, known, un, up = d["apps"], d.get("known", []), d.get("unfinished"), d.get("updates")
            if type(apps) is not dict or not all(type(a) is dict for a in apps.values()) or type(known) is not list:
                raise ValueError("it has another form")
            out = {"apps": {k: {"version": a.get("version"), "name": a.get("name")} for k, a in apps.items()}, "known": known,
                   "unfinished": un if type(un) is dict else None, "root": up.get("root") if type(up) is dict else None}
            self.read = ((s.st_mtime_ns, s.st_size), out)
            return out
        except FileNotFoundError:
            pass  # a copy that no installer made
        except (OSError, ValueError, KeyError, TypeError, AttributeError, RecursionError) as e:
            self._log_once(f"the installer's list can't be read: {type(e).__name__}: {e}")
        return {"apps": {}, "known": [], "unfinished": None, "root": None}

    def _accepted(self) -> str:
        """The number of the licence that a person accepted here, as the installer wrote it down. "" if nobody did, and for every
        file that is not whole. Overarch only reads it."""
        try:
            with open(self.root / "Setup files" / "accepted.json", "rb") as f:
                raw = f.read(4097)
            d = json.loads(raw.decode("utf-8-sig"), object_pairs_hook=update_file._once)
            if len(raw) > 4096 or type(d) is not dict or not update_file.licence(d.get("version")) or not re.fullmatch("[0-9a-f]{64}", str(d.get("text"))):
                raise ValueError("it has another form")
            return d["version"]
        except FileNotFoundError:
            return ""
        except (OSError, ValueError, RecursionError) as e:
            self._log_once(f"accepted.json can't be read, so the licence counts as not accepted: {type(e).__name__}: {e}")
            return ""

    def _silent(self, content: dict) -> bool:
        """Without the installer's pages only if the person has accepted the very licence that comes with this update."""
        return bool(content["licence"]) and content["licence"] == self._accepted()

    def _may(self, d: dict | None = None) -> bool:
        """Only the copy that the real installer put into this very folder looks for updates and starts one."""
        there = (d or self._list())["root"]
        return type(there) is str and os.path.isabs(there) and os.path.normcase(os.path.realpath(there)) == os.path.normcase(self.root)

    def _names(self, ids: list[str], d: dict) -> list[str]:
        return [str(d["apps"].get(i, {}).get("name") or i.title())[:40] for i in ids]

    def _here(self) -> tuple[int, ...]:
        """The version that is installed."""
        return number(self._list()["apps"].get("overarch", {}).get("version"))

    # ---- the start of Overarch, and the end of an installer --------------------------------------------------------------
    def _begin(self) -> None:
        d = self._list()
        if not self._may(d):
            self.kind = "by_hand" if d["unfinished"] else ""
            return
        words = self._kept_words()
        self._settle()
        if not self.kind and words["on"]:
            self._offer(self._kept_news(), d)
        if words["on"] and not 0 <= self.now() - words["looked"] < DAY:
            self.looker = threading.Timer(self.first_look, self._look)
            self.looker.daemon = True
            self.looker.start()

    def _settle(self, code: int | None = None) -> None:
        """What became of the last update: from the installer's list, and its exit code if this Overarch is still open."""
        with self.lock:
            if self.closing:  # the next Overarch does it, and has to find what was started
                self._let_go()
                return
            words, un = self._kept_words(), self._list()["unfinished"]
            started = words["started"]
            whole = bool(started) and not un and self._here() >= number(started)
            if code is None and not whole and (started or un) and update_start.at_work(self.trust.MUTEX):
                self.kind = "starting"  # it is still at work, or has just opened this Overarch and ends in a moment
                return
            self._let_go()
            if code == 7:
                self.kind = "newer"
            elif un:
                self.kind = "unfinished" if self._repairers(un) or words["on"] else "by_hand"
                return
            elif started:
                self.kind, self.was_on = "done" if whole else "not_installed", whole and words["tether_was_on"]
            else:
                self.kind = ""
            self._keep(started="", tether_was_on=False)
            if not un:
                self._tidy_soon()

    def _tidy_soon(self) -> None:
        threading.Thread(target=self._tidy, name="update-tidy", daemon=True).start()

    def _tidy(self) -> None:
        """Nothing is unfinished: the shortcut goes, and every download that is not a whole, newer installer."""
        end = time.monotonic() + self.gone_wait
        while True:
            try:
                link = update_link.place(self.desktop)
                with self.lock:
                    if self.kind in BUSY or self.held or self.closing:
                        return
                    if update_link.ours(link, self.folder):
                        link.unlink()
                    good = {exe.parent for c, _, exe in self._kept_installers() if number(c["version"]) > self._here()}
                    for f in self._downloads():
                        if f not in good:
                            shutil.rmtree(f)
                return
            except OSError as e:
                if time.monotonic() >= end:
                    self.log(f"update: something of the last update could not be deleted and is tried again at the next start: {e}")
                    return
                time.sleep(0.5)

    def _downloads(self) -> list[Path]:
        """The folders that _load made, by their names: nothing else in there is touched."""
        try:
            return [f for f in self.folder.iterdir() if f.is_dir() and re.fullmatch(r"[0-9]+\.[0-9]+\.[0-9]+-\w{8}", f.name)]
        except FileNotFoundError:
            return []

    def _kept_installers(self) -> list[tuple[dict, bytes, Path]]:
        """Whole downloads from before with their signed files, the newest first. The checksum is taken when one is used."""
        out = []
        for f in self._downloads():
            try:
                raw = (f / update_file.NAME).read_bytes()
                content, _ = update_file.read(raw, self.trust.KEYS)
                exe = f / installer_name(content["version"]) if content else None
                if exe and exe.stat().st_size == content["size"]:
                    out.append((content, raw, exe))
            except FileNotFoundError:  # a download that was cut short
                continue
            except OSError as e:
                self._log_once(f"a kept installer can't be read: {e}")
        return sorted(out, key=lambda c: number(c[0]["version"]), reverse=True)

    def _repairers(self, un: dict) -> list[tuple[dict, bytes, Path]]:
        """The kept installers that can end a half update: never one from before the version that is installed, or before the half one."""
        least = max(self._here(), number(un.get("version")))
        return [c for c in self._kept_installers() if number(c[0]["version"]) >= least]

    # ---- looking -------------------------------------------------------------------------------------------------------
    def _kept_news(self) -> dict | None:
        try:
            return update_file.read((self.data / "update.txt").read_bytes(), self.trust.KEYS)[0]
        except FileNotFoundError:
            return None
        except OSError as e:
            self.log(f"update: the kept signed file can't be read: {e}")
            return None

    def _ask(self, url: str, most: int, take, limits, cancel: bool) -> int:
        """cancel: the strip's Cancel ends it."""
        fetch = Fetch(self.trust, *limits)
        with self.lock:
            if self.closing or cancel and self.fetch and self.fetch.stopped:
                raise Stopped()
            self.fetches.add(fetch)
            if cancel:
                self.fetch = fetch
        try:
            return fetch.get(url, most, take)
        finally:
            with self.lock:
                self.fetches.discard(fetch)

    def _newest(self, cancel: bool = False) -> tuple[dict | None, bytes]:
        """(the content of the public signed file, the file). None: there is none, or only one from before the newest that was
        ever seen. Refused: what came is not to be believed. NO_ANSWER: no answer."""
        got = bytearray()
        status = self._ask(f"{self.trust.PAGE}/latest/download/{update_file.NAME}", update_file.LIMIT, got.extend, self.look_limits, cancel)
        raw, content = bytes(got), None
        if status == 200:
            content, why = update_file.read(raw, self.trust.KEYS)
            if not content:
                raise Refused(f"the signed file is not believed: {why}")
        with self.lock:
            highest = self._kept_words()["highest"]
            if content and number(content["version"]) < number(highest):
                self.log(f"update: the page offers {content['version']}, but {highest} was seen before, so it is passed over")
                content = None
            if content:
                self._keep(highest=content["version"], looked=self.now())
                try:
                    _save(self.data / "update.txt", raw)
                except OSError as e:  # then the strip comes only after the next look
                    self.log(f"update: the signed file could not be kept: {e}")
            else:
                (self.data / "update.txt").unlink(missing_ok=True)
                self._keep(looked=self.now())
        return content, raw

    def _offer(self, content: dict | None, d: dict) -> bool:
        """Whether this content is news here; then the strip says so, if it says nothing more important."""
        r = update_file.newer(content, d, self._kept_words()["highest"]) if content else {"news": False, "ahead": []}
        self.ahead = self._names(r["ahead"], d)
        if self.kind in ("", "found"):
            self.kind = "found" if r["news"] else ""
        if self.kind not in BUSY and not self.held:
            self.content = content if r["news"] else None
        return r["news"]

    def _look(self, pressed: bool = False) -> None:
        answer = "failed"
        try:
            if not pressed and not (self._may() and self._kept_words()["on"]):
                return
            content, _ = self._newest()
            with self.lock:
                answer = "there" if self._offer(content, self._list()) else "newest"
        except Stopped:
            pass  # the window closes
        except (*NO_ANSWER, ValueError, Refused) as e:
            self.log(f"update: the look did not work: {type(e).__name__}: {e}")
        except Exception:
            self.log("update: " + traceback.format_exc())
        finally:
            if pressed:
                self.answer = answer

    # ---- getting it ----------------------------------------------------------------------------------------------------
    def _get(self) -> None:
        d = self._list()
        kept = self._repairers(d["unfinished"]) if d["unfinished"] else self._kept_installers()
        content, raw, why = None, b"", ""
        try:
            content, raw = self._newest(cancel=True)
        except NO_ANSWER as e:
            why = "offline"
            self.log(f"update: no answer from the download page: {type(e).__name__}: {e}")
        except (Refused, ValueError) as e:
            why = "failed"
            self.log(f"update: {e}")
        if d["unfinished"]:  # the same version is fine then: the installer repairs
            if kept and (not content or number(kept[0][0]["version"]) >= number(content["version"])):
                content, raw = kept[0][:2]
            elif not content:
                return self._say(why or "failed")
        elif not content or not self._offer(content, d):
            return self._say(why or ("newer" if content and self.ahead else "done"))
        with self.lock:
            self.content = content
        for c, _, exe in kept:
            if c == content:
                if self._check(exe, content, again=True):
                    return
                if why:  # a new one can't be had just now
                    return self._say("fake")
        self._load(content, raw)

    def _enough(self, content: dict) -> bool:
        """The download where it is kept, and the rest where the apps are."""
        need: dict[str, int] = {}
        for place, n in ((self.folder, content["size"]), (self.root, content["space"])):
            drive = place.anchor.lower()
            need[drive] = need.get(drive, 0) + n
        return all(shutil.disk_usage(drive).free >= n for drive, n in need.items())

    def _load(self, content: dict, raw: bytes) -> None:
        if not self._enough(content):
            return self._say("space", "not enough free space")
        self.folder.mkdir(parents=True, exist_ok=True)
        to = Path(tempfile.mkdtemp(prefix=content["version"] + "-", dir=self.folder))
        exe, whole, late = to / installer_name(content["version"]), False, None
        try:
            with self.lock:
                self.kind, self.got = "downloading", 0
            with open(exe, "wb") as f:
                def take(piece):
                    f.write(piece)
                    self.got += len(piece)
                self._ask(f"{self.trust.PAGE}/download/setup-{content['version']}/{exe.name}", content["size"], take, self.load_limits, True)
                f.flush()
                os.fsync(f.fileno())
            if self.got != content["size"]:
                raise Refused(f"{self.got} of {content['size']} bytes came")
            _save(to / update_file.NAME, raw)
            whole = True
        except TooMuch as e:
            late = ("fake", f"the download is not the installer that was signed: {e}")
        except (*NO_ANSWER, ValueError, Refused) as e:
            full = isinstance(e, OSError) and e.errno == 28  # ENOSPC
            late = ("space" if full else "failed", f"the download did not finish: {type(e).__name__}: {e}")
        finally:
            if not whole:
                self._delete(to)
        if late:
            return self._say(*late)
        self._check(exe, content)

    def _delete(self, folder: Path) -> None:
        try:
            shutil.rmtree(folder)
        except OSError as e:
            self.log(f"update: a download could not be deleted and is tried again at the next start: {e}")

    def _check(self, exe: Path, content: dict, again: bool = False) -> bool:
        """Size and checksum through the same opening that the start uses. A wrong file is deleted."""
        self._say("checking")
        held, good = patient(lambda: Held(exe)), False
        try:
            good = held.is_it(content["size"], content["sha256"], lambda: not self.closing)
        finally:
            if not good:
                held.close()
        if good:
            with self.lock:
                self.held, self.kind = held, "ready"
            return True
        self._delete(exe.parent)
        self.log(f"update: {'the kept file' if again else 'the download'} is not the installer that was signed; deleted")
        if not again:
            self._say("fake")
        return False

    # ---- starting it ---------------------------------------------------------------------------------------------------
    def _let_go(self) -> None:
        if self.held:
            self.held.close()
            self.held = None

    def _start(self) -> None:
        tether = next((a for a in self.open_apps() if a["id"] == "tether"), None)
        if tether and not tether["window"]:  # put away beside the clock: the installer would wait for it in vain
            return self._say("tether")
        held, content = self.held, self.content
        exe, un = held.path, self._list()["unfinished"]
        silent = self._silent(content)
        self.pages = not silent
        words = f'{"/SILENT " if silent else ""}/NORESTART /open=1 "/DIR={self.root}" "/LOG={exe.parent / "setup.log"}"'
        try:
            link = update_link.place(self.desktop)
            if link.exists() and not update_link.ours(link, self.folder):
                raise OSError("something else has its name")
            update_link.make(link, exe, words, exe.parent, ABOUT)
        except OSError as e:  # the update itself does not need it
            self.log(f"update: the Desktop shortcut could not be made: {e}")
        self._keep(started=content["version"], tether_was_on=bool(tether))
        with self.lock:
            if self.closing:
                self.log("update: Overarch was closed before the installer was started")
                self._let_go()
                if not un:  # a half update still needs the shortcut
                    self._keep(started="", tether_was_on=False)
                    self._unlink()
                return
        os.set_handle_inheritable(held.handle, True)
        try:
            p = subprocess.Popen(f'"{exe}" {words}', executable=str(exe), cwd=str(exe.parent), env=self.environment(), creationflags=BREAKAWAY, close_fds=True,
                                 startupinfo=subprocess.STARTUPINFO(lpAttributeList={"handle_list": [held.handle]}))
        except OSError as e:  # also: no way out of the Windows job this runs in. Inside it, it could be ended half way
            self.log(f"update: Windows did not start the installer: {e}")
            with self.lock:
                self._let_go()
                self.kind = "refused"
                if not un:
                    self._keep(started="", tether_was_on=False)
                    self._tidy_soon()
            return
        os.set_handle_inheritable(held.handle, False)
        code = p.wait()
        self.log(f"update: the installer has ended with {code}")
        self._settle(code)

    def _unlink(self) -> None:
        try:
            link = update_link.place(self.desktop)
            if update_link.ours(link, self.folder):
                link.unlink()
        except OSError as e:
            self.log(f"update: the Desktop shortcut could not be deleted and is tried again at the next start: {e}")

    # ---- what the page draws -------------------------------------------------------------------------------------------
    def _hidden(self, words: dict) -> bool:
        """Later was pressed less than a day ago. A clock that was set back does not keep the strip away."""
        if self.kind in BUSY or self.kind in ("done", "newer") or not 0 <= self.now() - words["later"] < DAY:
            return False
        if self.kind not in ("unfinished", "by_hand"):
            return True
        try:  # Later was about this one only if it came after it
            return words["later"] >= time.mktime(time.strptime(self._list()["unfinished"]["since"], "%Y-%m-%d %H:%M:%S"))
        except (TypeError, KeyError, ValueError, OverflowError):  # the list does not say since when
            return True

    def _state(self) -> dict:
        words, kind, c, may = self._kept_words(), self.kind, self.content, self._may()
        strip = None
        if kind and not self._hidden(words) and (kind != "found" or words["on"] or self.answer == "there"):
            bold, rest, buttons, bad = STRIP[kind]
            mb, more = max(1, round(c["size"] / 1e6)) if c else 0, ""
            fill = {"mb": mb, "gb": math.ceil((c["size"] + c["space"]) / 1e9) if c else 0, "open": "", "closes": "closes for it and ",
                    "done": f"{min(mb, round(self.got / 1e6))} of {mb} MB. " if c else ""}
            if kind == "ready":
                there = self.open_apps()
                if there:
                    one = len(there) == 1
                    fill.update(open=f"{listed([a['name'] for a in there])} {'is open and gets' if one else 'are open and get'} closed for it, so save your work first. ", closes="")
                more = TETHER_ON if any(a["id"] == "tether" for a in there) else ""
                if not self._silent(c):
                    rest = READY_PAGES
            elif kind == "starting" and self.pages:
                rest = STARTING_PAGES
            elif kind == "done" and self.was_on:
                more = TETHER_WAS_ON
            strip = {"kind": kind, "bold": bold, "text": rest.format(**fill), "more": more, "news": list(c["news"]) if kind == "found" else [],
                     "buttons": [list(b) for b in buttons], "bad": bad, "part": min(1, self.got / c["size"]) if kind == "downloading" and c else None}
        offer = {"found": _GET, "ready": _NOW, "tether": _NOW, "unfinished": _AGAIN}.get(kind) if may else None
        ahead = f"{listed(self.ahead)} {'is' if len(self.ahead) == 1 else 'are'} newer on this PC than in the update, so there is nothing to install." if self.ahead else ""
        return {"strip": strip, "busy": kind in BUSY or self.answer == "looking",
                "card": {"may": may, "on": words["on"], "text": ABOUT_LOOKING if may else NOT_THIS_COPY,
                         "answer": ahead if ahead and self.answer not in ("failed", "looking") else ANSWERS[self.answer], "offer": list(offer) if offer else None}}
