"""Reads apps.json: which apps there are and how each is started and recognised. The page only ever sends an app's id;
what runs comes from here. A mistake in the file gives a plain sentence, not a traceback."""
from __future__ import annotations

import base64
import glob
import json
import os
import re
import stat
import struct
from datetime import datetime
from pathlib import Path

ID = re.compile(r"[a-z][a-z0-9-]{0,30}")
PYTHONS = ("python.exe", "pythonw.exe")
VERSION = re.compile(r"[0-9]{1,4}\.[0-9]{1,4}\.[0-9]{1,4}")  # 1.0.0 and nothing else: the text goes on the page
VERSION_CAP = 100_000
VIEWBOX = re.compile(rb'viewBox="0 0 ([0-9]{1,6}(?:\.[0-9]{1,4})?) ([0-9]{1,6}(?:\.[0-9]{1,4})?)"')
WORDMARK_CAP = 100_000
PROFILE = re.compile(r"[a-z0-9]{1,40}-profile(-[0-9]{1,6})?")  # one folder name: no path, no "..", no drive
BROWSER_CAP = 20_000
# What a "beta_build" block may say; everything else about the beta is the app's own.
BETA_KEYS = ("start_in", "run", "icon", "log", "edge_profile", "browser_file", "window_class", "start_seconds", "version")
NO_BETA = "No beta right now"
BROWSER_WINDOWS = ("Chrome_WidgetWin", "MozillaWindowClass")  # Chrome, Edge and their relatives; Firefox and its own


class ConfigError(Exception):
    pass


def _number(version: str) -> tuple[int, ...]:
    return tuple(int(x) for x in version.split("."))


def _norm(p) -> str:
    return os.path.normcase(os.path.abspath(str(p)))


def quiet(text: str) -> None:
    pass


class Version:
    """Where a version number is kept: a JSON file and a key in it, from apps.json's "version" block. The file is the
    app's own and is only read, again whenever it has changed. Anything unexpected gives ""; log is told of a file that is
    there and can't be read."""

    def __init__(self, block, folder: Path, where: str, log=quiet):
        self.file, self.key, self._stamp, self._text, self.log = None, "", None, "", log
        if block is None:
            return
        if not (isinstance(block, dict) and all(isinstance(block.get(k), str) and block[k] for k in ("file", "key"))):
            raise ConfigError(f"\"version\" needs a \"file\" and a \"key\" {where}")
        self.file, self.key = folder / block["file"], block["key"]

    def read(self) -> str:
        if self.file is None:
            return ""
        try:
            st = os.stat(self.file)
            if not stat.S_ISREG(st.st_mode) or st.st_size > VERSION_CAP:
                return ""
            stamp = (st.st_mtime_ns, st.st_size)
            if stamp != self._stamp:
                v = json.loads(self.file.read_bytes().decode("utf-8-sig"))[self.key]
                self._text = v if isinstance(v, str) and VERSION.fullmatch(v) else ""
                self._stamp = stamp
            return self._text
        except FileNotFoundError:
            pass
        except (OSError, ValueError, KeyError, TypeError, RecursionError) as e:
            self.log(f"the version in {self.file} can't be read: {_why(e)}")
        self._stamp = None
        return ""


class Wordmark:
    """An app's drawn name, from apps.json's "wordmark" block: an .svg for the dark look and one for the light look,
    both the app's own files and only read. "baseline" is how far down the picture the letters sit, in its own units
    (left out: at the bottom). The page shows them as pictures, which run nothing and load nothing. None when there is
    none or anything about them is unexpected: the tile then types the name."""

    def __init__(self, block, folder: Path, where: str, log=quiet):
        self.files, self.baseline, self.log = None, None, log
        if block is None:
            return
        if not (isinstance(block, dict) and all(isinstance(block.get(k), str) and block[k] for k in ("dark", "light"))
                and type(block.get("baseline", 1)) in (int, float)):
            raise ConfigError(f"\"wordmark\" needs a \"dark\" and a \"light\" file (\"baseline\" is a number) {where}")
        self.files = {k: folder / block[k] for k in ("dark", "light")}
        self.baseline = block.get("baseline")

    def read(self) -> dict | None:
        if self.files is None:
            return None
        try:
            out, sizes = {}, set()
            for look, path in self.files.items():
                st = os.stat(path)
                if not stat.S_ISREG(st.st_mode) or st.st_size > WORDMARK_CAP:
                    raise ValueError("no file, or too large")
                raw = path.read_bytes()
                head = VIEWBOX.search(raw, 0, 500)
                if not raw.startswith(b"<svg") or not head:
                    raise ValueError("no <svg> with a viewBox at its start")
                sizes.add((float(head[1]), float(head[2])))
                out[look] = "data:image/svg+xml;base64," + base64.b64encode(raw).decode()
            if len(sizes) != 1:
                raise ValueError("the two looks differ in size")
            w, h = sizes.pop()
            base = h if self.baseline is None else self.baseline
            if not (0 < base <= h <= 3 * base and 0 < w <= 20 * base):
                raise ValueError("a size that does not fit in a tile")
            return {**out, "w": w, "h": h, "base": base}
        except FileNotFoundError:
            return None
        except (OSError, ValueError) as e:
            self.log(f"the drawn name {path} can't be read: {_why(e)}")
            return None


class Profile:
    """The profile folder of an app that runs in a browser. `first` is the one apps.json names. The app may keep a small
    JSON file ("browser_file") that names another one, which lies beside that file; it is read at every look, since it
    can change between two starts. A file that is missing, damaged, too large, or that names anything but a plain
    profile folder counts as not there: then it is `first`."""

    def __init__(self, first: str, file: Path | None, log=quiet):
        self.first, self.file, self._last, self.log = first, file, first, log

    def folder(self) -> str:
        if self.file is None:
            return self.first
        name = None
        try:
            with open(self.file, "rb") as f:
                raw = f.read(BROWSER_CAP + 1)
            d = json.loads(raw.decode("utf-8-sig")) if len(raw) <= BROWSER_CAP else None
            name = d.get("profile") if isinstance(d, dict) else None
        except PermissionError:  # just being replaced by the app: what it said a moment ago still holds
            return self._last
        except FileNotFoundError:
            pass
        except (OSError, ValueError, RecursionError) as e:
            self.log(f"the browser's folder in {self.file} can't be read: {_why(e)}")
        ok = isinstance(name, str) and PROFILE.fullmatch(name)
        self._last = os.path.normpath(self.file.parent / name) if ok else self.first
        return self._last


class App:
    def __init__(self, d: dict, log=quiet):
        self.tell = log
        if not isinstance(d, dict):
            raise ConfigError("every entry under \"apps\" must be a block in { }")
        self.id = d.get("id")
        if not (isinstance(self.id, str) and ID.fullmatch(self.id)):
            raise ConfigError(f"the id {self.id!r} must be small letters, digits and dashes")
        where = f"in the app \"{self.id}\""

        def text(key, need=False):
            v = d.get(key, "")
            if not isinstance(v, str) or (need and not v.strip()):
                raise ConfigError(f"\"{key}\" is missing or not text {where}")
            return v

        self.name = text("name", True)
        self.old_name = text("old_name")
        self.beta = d.get("beta", False)  # a small "Beta" pill after the name
        if type(self.beta) is not bool:
            raise ConfigError(f"\"beta\" must be true or false {where}")
        self.about = text("about")
        self.folder = Path(text("folder", True))
        if not self.folder.is_absolute():
            raise ConfigError(f"\"folder\" must be a full path {where}")
        self.start_in = self.folder / text("start_in")
        run = d.get("run")
        if not (isinstance(run, list) and run and all(isinstance(x, str) and x for x in run)):
            raise ConfigError(f"\"run\" must be a list, the program first {where}")
        self.exe = Path(os.path.normpath(self.folder / run[0]))
        self.python = self.exe.name.lower() in PYTHONS
        self.script = None
        self.args = run[1:]
        if self.python:
            flags = [x for x in run[1:3] if x in ("-E", "-s")]
            run = run[:1] + run[1 + len(flags):]
            if len(run) < 2:
                raise ConfigError(f"\"run\" needs the script after Python {where}")
            self.script = Path(os.path.normpath(self.folder / run[1]))
            self.args = run[2:]
        elif self.exe.suffix.lower() != ".exe":  # never a .bat or .cmd: Windows would start a shell for it
            raise ConfigError(f"\"run\" must start with an .exe file {where}")
        self.command = [str(self.exe)] + ([*flags, str(self.script)] if self.script else []) + self.args
        also = d.get("also_runs_as", [])
        if not (isinstance(also, list) and all(isinstance(x, str) for x in also)):
            raise ConfigError(f"\"also_runs_as\" must be a list {where}")
        self.also = [_norm(self.folder / x) for x in also]
        cmds = d.get("also_commands", [])
        if not (isinstance(cmds, list) and all(isinstance(c, list) and c and all(isinstance(x, str) for x in c)
                                               for c in cmds)):
            raise ConfigError(f"\"also_commands\" must be a list of lists {where}")
        self.also_commands = [(_norm(self.folder / c[0]), c[1:]) for c in cmds]
        prof = text("edge_profile")
        named = text("browser_file")
        if named and not prof:
            raise ConfigError(f"\"browser_file\" needs an \"edge_profile\" beside it {where}")
        self.profile = Profile(os.path.normpath(self.folder / prof), self.folder / named if named else None, log) if prof else None
        self.window_class = d.get("window_class") or (BROWSER_WINDOWS if prof else "WindowsForms10.Window.")
        self.icon = self.folder / text("icon") if d.get("icon") else None
        self.log = self.folder / text("log") if d.get("log") else None
        self.start_seconds = d.get("start_seconds", 90)
        if type(self.start_seconds) not in (int, float) or not 1 <= self.start_seconds <= 600:
            raise ConfigError(f"\"start_seconds\" must be a number from 1 to 600 {where}")
        self.server = d.get("server")
        if self.server is not None and not (isinstance(self.server, dict) and type(self.server.get("port")) is int):
            raise ConfigError(f"\"server\" needs a \"port\" number {where}")
        self.updated = d.get("updated") or {}
        if not isinstance(self.updated, dict):
            raise ConfigError(f"\"updated\" must be a block in {{ }} {where}")
        self.version = Version(d.get("version"), self.folder, where, log)
        self.wordmark = Wordmark(d.get("wordmark"), self.folder, where, log)
        self._exe, self._script = _norm(self.exe), _norm(self.script) if self.script else ""
        self.beta_build = self._beta(d["beta_build"], where) if d.get("beta_build") is not None else None

    def _beta(self, block, where: str) -> "App":
        """The unfinished newer build from apps.json's "beta_build" block: a program of its own beside the app, looked
        at and started like any other. Its id has a ":" in it, which no id from the page can have."""
        if not (isinstance(block, dict) and block.get("run") and block.get("version")):
            raise ConfigError(f"\"beta_build\" must be a block with a \"run\" and a \"version\" {where}")
        try:
            b = App({**{k: block[k] for k in BETA_KEYS if k in block}, "id": self.id, "name": self.name,
                     "folder": str(self.folder)}, self.tell)
        except ConfigError as e:
            raise ConfigError(f"{e}, under \"beta_build\"") from None
        same_data = self.profile and b.profile and (_norm(self.profile.first) == _norm(b.profile.first) or (
            self.profile.file and b.profile.file and _norm(self.profile.file) == _norm(b.profile.file)))
        if same_data or self.is_mine({"exe": str(b.exe), "argv": b.command}) \
                or b.is_mine({"exe": str(self.exe), "argv": self.command}):
            raise ConfigError(f"\"beta_build\" is the same program or profile folder as the app itself {where}")
        b.id, b.name = self.id + ":beta", self.name + " beta"
        return b

    def no_beta(self) -> str:
        """Why there is no beta to open, for its button's tooltip, or "". An old entry may stay in apps.json: once the
        app itself has the beta's version (or a higher one), or the beta's folder is gone, there is none."""
        b = self.beta_build
        if b is None or b.missing():
            return NO_BETA
        new, now = b.version.read(), self.version.read()
        if not new or not now:
            return NO_BETA + ": a version number cannot be read"
        return "" if _number(new) > _number(now) else f"{NO_BETA}: v{now} is the newest"

    def is_mine(self, p: dict) -> bool:
        """Is this process the app? By exact path: any Python running exactly this script with exactly these
        arguments (so not a self-test of it, its beta, or another program on the same Python), or this very exe with
        these arguments (a browser app's starter: any, since it only counts while its window is on the way)."""
        if self.script is None:
            return _norm(p["exe"]) == self._exe and (self.profile is not None or p["argv"][1:] == self.args)
        if os.path.basename(p["exe"]).lower() not in PYTHONS:
            return False
        script, rest = script_of(p["argv"])
        if not script or not os.path.isabs(script):
            return False
        s = _norm(script)
        return (rest == self.args and (s == self._script or any(_match(s, pat) for pat in self.also))
                or (s, rest) in self.also_commands)

    def may_be_mine(self, p: dict) -> bool:
        """Started by hand with a short path ("pythonw NovelBible.pyw"): which folder it means cannot be told. Such a
        process is never shown, closed or restarted as the app, but no second copy is started beside it either."""
        if self.script is None or os.path.basename(p["exe"]).lower() not in PYTHONS:
            return False
        script, rest = script_of(p["argv"])
        if not script or os.path.isabs(script):
            return False
        name = os.path.basename(script).lower()
        return any(name == os.path.basename(s).lower() and rest == a
                   for s, a in [(self._script, self.args), *self.also_commands])

    def missing(self) -> str:
        """What is not where apps.json says, as a sentence, or ""."""
        for p in (self.exe, self.script):
            if p is not None and not p.is_file():
                return f"{p} is not there. If {self.name} moved, correct its entry in apps.json."
        if not self.start_in.is_dir():
            return f"The folder {self.start_in} is not there. Correct the entry in apps.json."
        return ""

    def icon_uri(self) -> str:
        try:
            return _ico_uri(self.icon) if self.icon else ""
        except FileNotFoundError:
            return ""
        except (OSError, struct.error, ValueError) as e:
            self.tell(f"the icon {self.icon} can't be read: {_why(e)}")
            return ""

    def last_update(self) -> dict | None:
        """{"at": seconds, "note": text, "kind": "version" | "files"} from what the app itself keeps. Read-only."""
        u = self.updated
        try:
            if u.get("record"):
                found = sorted(glob.glob(str(self.folder / u["record"])))  # the folder names start with the date
                if u.get("current"):
                    now = json.loads((self.folder / u["current"]).read_text(encoding="utf-8"))["id"]
                    found = [f for f in found if Path(f).parent.name == now]
                if not found:
                    return None
                d = json.loads(Path(found[-1]).read_text(encoding="utf-8"))
                note = d.get(u.get("note", "")) or ""
                return {"at": _seconds(d[u["time"]]), "note": str(note)[:120], "kind": "version"}
            if u.get("files"):
                at = max((os.path.getmtime(f) for pat in u["files"] for f in glob.glob(str(self.folder / pat))
                          if os.path.isfile(f)), default=0)
                return {"at": at, "note": "", "kind": "files"} if at else None
        except FileNotFoundError:
            pass
        except (OSError, ValueError, KeyError, TypeError, AttributeError) as e:
            self.tell(f"{self.name}: the last update can't be read: {_why(e)}")
        return None


def _why(e: Exception) -> str:
    return f"{type(e).__name__}: {e}"


def _match(path: str, pattern: str) -> bool:
    """* stands for one folder or file name, never for several."""
    a, b = path.split(os.sep), pattern.split(os.sep)
    return len(a) == len(b) and all(y == "*" or x == y for x, y in zip(a, b))


def script_of(argv: list[str]) -> tuple[str, list[str]]:
    """(script, its arguments) of a Python command line; ("", []) for -m, -c or no script."""
    i = 1
    while i < len(argv):
        a = argv[i]
        if a in ("-m", "-c", "-") or a.startswith(("-m", "-c")):
            return "", []
        if a in ("-X", "-W", "--check-hash-based-pycs"):
            i += 2
            continue
        if a.startswith("-"):
            i += 1
            continue
        return a, argv[i + 1:]
    return "", []


def _seconds(v) -> float:
    if isinstance(v, (int, float)):
        return v / 1000 if v > 1e11 else float(v)
    return datetime.fromisoformat(str(v).replace("Z", "+00:00")).timestamp()


def _ico_uri(path: Path) -> str:
    """The largest picture in an .ico as a data address. A .png or .svg works too."""
    raw = Path(path).read_bytes()
    if len(raw) > 3_000_000:
        return ""
    ext = Path(path).suffix.lower()
    kind = {".png": "image/png", ".svg": "image/svg+xml"}.get(ext, "image/x-icon")
    if ext == ".ico":
        n = struct.unpack_from("<HHH", raw, 0)[2]
        best = None
        for i in range(n):
            w, _h, _c, _r, _p, _b, size, at = struct.unpack_from("<BBBBHHII", raw, 6 + 16 * i)
            part = raw[at:at + size]
            if part[:8] == b"\x89PNG\r\n\x1a\n" and (best is None or (w or 256) > best[0]):
                best = (w or 256, part)
        if best and best[0] >= 64:
            raw, kind = best[1], "image/png"
    return f"data:{kind};base64,{base64.b64encode(raw).decode()}"


class Registry:
    """apps.json, read again whenever it changes. A damaged edit keeps the last good list and says what is wrong.
    log gets each sentence once: the files behind it are read again every second or so."""

    def __init__(self, path: Path, log=quiet):
        self.path, self._log, self._told = Path(path), log, set()
        self.apps: list[App] = []
        self.hub: dict = {}
        self.version = Version(None, self.path.parent, "", self.tell)  # the hub's own
        self.error = ""
        self.rev = 0
        self._stamp = None
        self.refresh()

    def tell(self, text: str) -> None:
        if text not in self._told:
            self._told.add(text)
            self._log(text)

    def reload(self) -> None:
        """The refresh button: read the list again even when it has not changed."""
        self._stamp = 0
        self.refresh()

    def refresh(self) -> None:
        try:
            st = self.path.stat()
            stamp = (st.st_mtime_ns, st.st_size)
        except OSError:
            stamp = None
        if stamp is not None and stamp == self._stamp:
            return
        if stamp is None and self._stamp is None and self.rev:
            return
        self._stamp = stamp
        try:
            if stamp is None:
                raise ConfigError("the file is not there")
            d = json.loads(self.path.read_text(encoding="utf-8-sig"))
            if not isinstance(d, dict) or not isinstance(d.get("apps"), list):
                raise ConfigError("it needs a list called \"apps\"")
            apps = [App(x, self.tell) for x in d["apps"]]
            ids = [a.id for a in apps]
            for i in ids:
                if ids.count(i) > 1:
                    raise ConfigError(f"two apps have the id \"{i}\"")
            hub = d.get("hub") or {}
            if not isinstance(hub, dict) or not all(isinstance(v, str) for k, v in hub.items() if k != "version"):
                raise ConfigError("\"hub\" must be a block of texts")
            own = Version(hub.get("version"), self.path.parent, "under \"hub\"", self.tell)
            self.apps, self.hub, self.version, self.error = apps, hub, own, ""
        except json.JSONDecodeError as e:
            self.error = f"apps.json cannot be read: line {e.lineno}, {e.msg}."
        except (ConfigError, UnicodeDecodeError, OSError) as e:
            self.error = f"apps.json cannot be used: {e}."
        self.rev += 1

    def get(self, app_id) -> App | None:
        return next((a for a in self.apps if a.id == app_id), None) if isinstance(app_id, str) else None
