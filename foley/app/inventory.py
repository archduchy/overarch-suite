'The worker behind "Look through this PC":'
from __future__ import annotations

import argparse
import ctypes
import hashlib
import json
import os
import re
import shutil
import sys
import threading
import time
from pathlib import Path

from . import config, store
from .config import LOW, ONLINE, leads_away, norm, whole_name
from .scan import IMAGE_KIND, MUSIC

KINDS = ("sound", "music", "icon", "texture", "effect", "picture", "model", "other")  # the order of every list of counts
SOUND, MUSIC_AT, ICON, TEXTURE, EFFECT, PICTURE, MODEL, OTHER = range(8)
OF = {**{e: SOUND for e in store.SOUND}, **{e: PICTURE for e in store.IMAGE}, **{e: MODEL for e in store.MODEL}, **{e: OTHER for e in store.OTHER}}
IMAGE_AT = {"icon": ICON, "texture": TEXTURE, "effect": EFFECT}
MAIN = range(7)  # "other" (video, fonts, archives) is counted, but makes no folder worth showing by itself

# ---- what is left out, by name. Why: what the page says about it
AT_THE_TOP = {n: "program" for n in (
    "windows", "windows.old", "program files", "program files (x86)", "program files (arm)", "programdata", "perflogs", "recovery", "msocache",
    "intel", "amd", "nvidia", "drivers", "xboxgames", "boot", "efi", "documents and settings", "config.msi")}
ANYWHERE = {**{n: "program" for n in ("steamapps", "windowsapps", "epic games", "node_modules", "site-packages", "dist-packages", "venv", "__pycache__")},
            **{n: "private" for n in ("appdata", "application data", "local settings", "programdata")},
            **{n: "cache" for n in ("temp", "tmp", "cache", "caches", "code cache", "gpucache", "cachestorage", "deriveddatacache", "__macosx")}}
WIDE = {"desktop", "documents", "downloads"}  # folders of a person that hold all sorts of things: what lies in them is shown one by one

ENOUGH = 20        # pictures that make a folder worth showing; of sounds and models three are enough
LOOSE = 20         # files right in a folder of many things, so that the folder itself is offered too
SPLIT = 1000       # from this size on a folder with sounds here and pictures there is shown in its parts
PARTS = 30         # but not in more than these
MANY = 10          # more small folders than this under one that isn't a main folder: shown as that one
ROWS = 500         # the longest list
PER_DRIVE = 3      # threads for one drive
EXAMPLES = 6


class Node:
    """A folder that is being looked through. It goes as soon as all folders in it are done; only its sums stay."""
    __slots__ = ("path", "up", "deep", "left", "share", "wide", "mine", "image", "music", "n", "b", "files", "direct", "new", "rows", "part")

    def __init__(self, path, up, deep, share, wide, mine, image, music):
        self.path, self.up, self.deep, self.share, self.wide, self.mine, self.image, self.music = path, up, deep, share, wide, mine, image, music
        self.left = 1           # itself and the folders in it that are not done
        self.n, self.b = [0] * 8, [0] * 8
        self.files = self.direct = 0
        self.new = 0.0
        self.rows: list[dict] = []
        self.part = False


class Drive:
    def __init__(self, root: str, lock):
        self.root, self.name, self.total, self.free = root, whole_name(root), 0, 0
        self.stack: list[tuple] = []
        self.busy = 0
        self.more = threading.Condition(lock)
        self.state = "on"        # done, stopped, gone (taken away meanwhile), shut (never opened)
        self.top: Node | None = None


class Look:
    def __init__(self, roots: list[str], sources: list[dict] = (), skip: list[str] = (), say=lambda d: None, threads=PER_DRIVE):
        self.say, self.threads = say, threads
        self.lock = threading.Lock()
        self.over = self.stopped = False
        self.drives = [Drive(r, self.lock) for r in roots]
        self.sources = [norm(s["folder"]) for s in sources]
        self.skip = {norm(p) for p in skip if p}
        self.files = self.folders = 0
        self.found = [0] * 8
        self.done = 0.0          # of 1 per drive
        self.open: set[Node] = set()
        self.left_out: dict[str, list] = {}   # why -> [how many, a few of them]
        self.shut: list = [0, []]             # folders that Windows does not open

    # ---- one folder
    def relation(self, path: str) -> str:
        """"is": a folder of the library. "holds": one lies in it. "in": it lies in one."""
        p = norm(path)
        for s in self.sources:
            if p == s:
                return "is"
            if s.startswith(p.rstrip("\\") + "\\"):
                return "holds"
            if p.startswith(s.rstrip("\\") + "\\"):
                return "in"
        return ""

    def why_not(self, name: str, path: str, st, deep: int) -> str:
        low, a = name.lower(), st.st_file_attributes
        if leads_away(st):
            return "link"
        if a & ONLINE:
            return "online"
        if self.sources and self.relation(path) in ("is", "holds"):
            return ""
        if a & 6 or low.startswith("$") or low == "system volume information":
            return "hidden"
        if low.startswith("."):
            return "private"
        if deep == 1 and low in AT_THE_TOP:
            return AT_THE_TOP[low]
        if low in ANYWHERE:
            return ANYWHERE[low]
        return "program" if self.skip and norm(path) in self.skip else ""

    def read(self, node: Node) -> dict:
        """Everything right in one folder. Runs without the lock."""
        n, b, dirs, out = [0] * 8, [0] * 8, [], []
        files = hidden = online = links = dll = exe = 0
        new = 0.0
        base = node.path.rstrip("\\") + "\\"
        sound, image = MUSIC_AT if node.music else SOUND, node.image
        no = ""
        try:
            with os.scandir(long(node.path)) as all_of_it:
                for i, e in enumerate(all_of_it):
                    if not i & 2047 and self.over:
                        break
                    name = e.name
                    if e.is_dir(follow_symlinks=False):
                        why = self.why_not(name, base + name, e.stat(follow_symlinks=False), node.deep + 1)
                        if why:
                            out.append((why, base + name))
                        else:
                            dirs.append(name)
                        continue
                    files += 1
                    dot = name.rfind(".")
                    ext = name[dot:].lower()
                    k = OF.get(ext) if dot > 0 else None
                    if k is None:
                        dll += ext == ".dll"
                        exe += ext == ".exe"
                        continue
                    st = e.stat(follow_symlinks=False)
                    a = st.st_file_attributes
                    if a & 6:
                        hidden += 1
                    elif leads_away(st) or e.is_symlink():
                        links += 1
                    elif a & ONLINE:
                        online += 1
                    else:
                        k = sound if k == SOUND else image if k == PICTURE else k
                        n[k] += 1
                        b[k] += st.st_size
                        new = max(new, st.st_mtime)
        except OSError as e:
            no = e.strerror or type(e).__name__
        if dll >= 3 and exe and not node.wide and self.relation(node.path) == "":  # an installed program
            return {"program": True, "files": files}
        return {"n": n, "b": b, "dirs": dirs, "out": out, "files": files, "new": new, "no": no,
                "some": [(w, c) for w, c in (("hidden file", hidden), ("online file", online), ("link", links)) if c]}

    # ---- the drives
    def work(self, d: Drive) -> None:
        while True:
            with self.lock:
                while not d.stack and d.busy and not self.over:
                    d.more.wait()
                if self.over or not d.stack:
                    d.more.notify_all()
                    return
                up, name, share = d.stack.pop()
                node = self.node(up, name, share) if up else d.top
                self.open.add(node)
                d.busy += 1
            got = self.read(node)
            gone = bool(got.get("no")) and not os.path.isdir(d.root)
            with self.lock:
                if self.over:  # its sums are made up already
                    return
                if gone and d.state == "on":
                    d.state = "gone" if node.up else "shut"
                    for up, name, share in d.stack:
                        up.part = True
                        self.finish(up)
                        self.done += share
                    d.stack.clear()
                self.take(d, node, got, gone)
                d.busy -= 1
                if d.stack or not d.busy:
                    d.more.notify_all()

    def node(self, up: Node | None, name: str, share: float) -> Node:
        if up is None:
            return Node(name, None, 0, share, True, self.relation(name), PICTURE, False)
        path, low = up.path.rstrip("\\") + "\\" + name, name.lower()
        image = next((IMAGE_AT[k] for k, rx in IMAGE_KIND if rx.search(low)), up.image)
        deep = up.deep + 1
        wide = up.wide and (deep == 1 and low == "users" or deep == 2 and up.path.lower().endswith("\\users")
                            or deep == 3 and (low in WIDE or low.startswith("onedrive")) or deep == 4 and low in WIDE)
        return Node(path, up, deep, share, wide, self.relation(path) if self.sources else "", image, up.music or bool(MUSIC.search(low)))

    def note(self, why: str, path: str, n=1) -> None:
        x = self.left_out.setdefault(why, [0, []])
        x[0] += n
        if len(x[1]) < EXAMPLES:
            x[1].append(path)

    def take(self, d: Drive, node: Node, got: dict, gone: bool) -> None:
        self.folders += 1
        self.files += got["files"]
        if got.get("program"):
            self.note("program", node.path)
            self.done += node.share
            self.finish(node)
            return
        if got["no"]:
            node.part = True
            if not gone:
                self.shut[0] += 1
                if len(self.shut[1]) < EXAMPLES:
                    self.shut[1].append(node.path)
                if node.up is None:
                    d.state = "shut"
        for why, path in got["out"]:
            self.note(why, path)
        for why, n in got["some"]:
            self.note(why, node.path, n)
        for k in range(8):
            node.n[k] += got["n"][k]
            node.b[k] += got["b"][k]
            self.found[k] += got["n"][k]
        node.files += got["files"]
        node.direct = sum(got["n"][k] for k in MAIN)
        node.new = max(node.new, got["new"])
        dirs = got["dirs"] if not gone else []
        share = node.share / (len(dirs) + 1)
        self.done += share
        node.left += len(dirs)
        d.stack += [(node, name, share) for name in reversed(dirs)]
        self.finish(node)

    def finish(self, node: Node) -> None:
        """One more part of this folder is done. When it was the last, its sums go up and so on."""
        while node is not None:
            node.left -= 1
            if node.left:
                return
            self.open.discard(node)
            node = self.close(node)

    def close(self, node: Node) -> Node | None:
        node.rows = rolled(node)
        up = node.up
        if up is not None:
            for k in range(8):
                up.n[k] += node.n[k]
                up.b[k] += node.b[k]
            up.files += node.files
            up.new = max(up.new, node.new)
            up.part = up.part or node.part
            up.rows += node.rows
            if len(up.rows) > 2 * ROWS:
                up.rows = largest(up.rows)
        return up

    def run(self) -> None:
        for d in self.drives:
            look_at(d)
            d.top = self.node(None, d.root, 1.0)
            with self.lock:
                d.stack.append((None, d.root, 1.0))
        for d in self.drives:
            for i in range(self.threads):
                threading.Thread(target=self.work, args=(d,), name=f"look {d.name} {i}", daemon=True).start()
        while not self.over and self.going():
            self.tell()
            time.sleep(0.1 if self.files < 20_000 else 0.25)
        with self.lock:
            stopped, self.over = self.over, True
            self.stopped = stopped and any(d.stack or d.busy for d in self.drives)
            for d in self.drives:
                if d.stack or d.busy:
                    d.state = "stopped"
                elif d.state == "on":
                    d.state = "done"
                for up, _, _ in d.stack:
                    (up or d.top).part = True  # stopped before its first folder: only the drive itself waits
                d.more.notify_all()
            for node in sorted(self.open, key=lambda x: -x.deep):  # what was under way: with what is known of it
                node.part = True
                self.close(node)
            self.open.clear()

    def going(self) -> bool:
        with self.lock:
            return any(d.stack or d.busy for d in self.drives)

    def tell(self) -> None:
        here = [whole_name(d.root) if not re.match(r"^[A-Za-z]:\\?$", d.root) else d.root[:2] for d in self.drives if d.stack or d.busy]
        self.say({"text": "Looking through " + (" and ".join([", ".join(here[:-1]), here[-1]]) if len(here) > 1 else here[0] if here else "this PC"),
                  "done": round(min(self.done, len(self.drives)) * 1000), "total": len(self.drives) * 1000, "files": self.files, "folders": self.folders,
                  "found": list(self.found)})

    def result(self, seconds: float) -> dict:
        rows = []
        for d in self.drives:
            for r in d.top.rows:
                rows.append({**r, "drive": d.root})
        rows = largest(rows)
        shown = [sum(x) for x in zip(*([r["n"] for r in rows if not r["under"]] or [[0] * 8]))]
        size = sum(sum(r["b"][:7]) for r in rows if not r["under"])
        n, b = ([sum(getattr(d.top, w)[k] for d in self.drives) for k in range(8)] for w in ("n", "b"))
        for i, r in enumerate(rows):
            r["id"] = i
        return {"v": 1, "at": time.time(), "seconds": round(seconds, 1), "stopped": self.stopped, "kinds": list(KINDS), "files": self.files, "folders": self.folders,
                "drives": [{"root": d.root, "name": d.name, "total": d.total, "free": d.free, "state": d.state, "n": d.top.n, "b": d.top.b} for d in self.drives],
                "rows": rows, "few": {"n": sum(n[:7]) - sum(shown[:7]), "b": sum(b[:7]) - size}, "left_out": self.left_out, "shut": self.shut}


# ---- summing up: which folders are shown
def main_of(n: list) -> int:
    return sum(n[:7])


def worth(n: list) -> bool:
    return n[SOUND] + n[MUSIC_AT] + n[MODEL] >= 3 or main_of(n) >= ENOUGH


def row(node: Node, have: str = "") -> dict:
    return {"path": node.path, "n": list(node.n), "b": list(node.b), "new": node.new, "part": node.part, "have": have, "under": ""}


def group(n: list) -> int:
    """What a folder mostly holds: 0 sounds, 1 pictures, 2 models."""
    some = (n[SOUND] + n[MUSIC_AT], sum(n[ICON:PICTURE + 1]), n[MODEL])
    return some.index(max(some))


def largest(rows: list[dict], most=ROWS) -> list[dict]:
    """The library's own folders always, then the ones with the most files. What lies under one that falls out stands for itself."""
    rows = sorted(rows, key=lambda r: (not r["have"], -main_of(r["n"]), r["path"]))[:most]
    there = {r["path"] for r in rows}
    for r in rows:
        if r["under"] not in there:
            r["under"] = ""
    return rows


def rolled(node: Node) -> list[dict]:
    """The rows for this folder and all in it. A folder that is mostly sounds, pictures and models is one row, however deep it
    goes; in one with all sorts of things the folders in it are shown instead."""
    main, rows = main_of(node.n), node.rows
    if node.mine == "is":
        return [row(node, "is")] if main else []
    if node.mine == "in" or not main:
        return []
    top = [r for r in rows if not r["under"]]
    could = not node.wide and node.mine != "holds"
    if could:
        if not top:
            return [row(node)] if worth(node.n) else []
        dense = main >= 0.3 * (node.files - node.n[OTHER])
        if dense and not mixed(node, top, main):
            return [row(node)]
        if node.deep >= 2 and len(top) > MANY and max(main_of(r["n"]) for r in top) < 0.4 * main:
            return [row(node)]
        if node.direct >= max(LOOSE, main / 2):
            return [row(node)]
    if node.direct >= LOOSE and node.mine != "holds" and node.deep and not (node.deep <= 2 and node.wide):
        for r in top:
            r["under"] = node.path
        return [row(node)] + rows
    return rows


def mixed(node: Node, top: list, main: int) -> bool:
    if main < SPLIT or not 2 <= len(top) <= PARTS or sum(main_of(r["n"]) for r in top) < 0.9 * main:
        return False
    return len({group(r["n"]) for r in top if main_of(r["n"]) >= 0.05 * main}) > 1


# ---- drives
def long(path: str) -> str:
    """Windows opens a path of more than 260 signs only when it is written like this."""
    return "\\\\?\\" + path if len(path) > 240 and not path.startswith("\\\\") else path


def fixed_drives() -> list[str]:
    """The drives that are built in or plugged in as disks. No sticks, discs or network drives, and no letter that only stands
    for a folder of another drive."""
    k = ctypes.WinDLL("kernel32", use_last_error=True)
    k.GetDriveTypeW.argtypes, k.QueryDosDeviceW.argtypes = [ctypes.c_wchar_p], [ctypes.c_wchar_p, ctypes.c_wchar_p, ctypes.c_uint]
    k.GetLogicalDrives.restype = ctypes.c_uint
    out, has = [], k.GetLogicalDrives()
    for i in range(26):
        letter = chr(65 + i) + ":"
        if has >> i & 1 and k.GetDriveTypeW(letter + "\\") == 3:
            to = ctypes.create_unicode_buffer(1024)
            if k.QueryDosDeviceW(letter, to, 1024) and not to.value.startswith("\\??\\"):
                out.append(letter + "\\")
    return out


def look_at(d: Drive) -> None:
    """Its name and how full it is. A drive that doesn't say stays without them."""
    try:
        d.total, _, d.free = shutil.disk_usage(d.root)
    except OSError:
        return
    if len(d.root) <= 3:
        k, name = ctypes.WinDLL("kernel32"), ctypes.create_unicode_buffer(261)
        if k.GetVolumeInformationW(ctypes.c_wchar_p(d.root), name, 261, None, None, None, None, 0) and name.value.strip():
            d.name = f"{name.value.strip()} ({d.root[:2]})"
        else:
            d.name = d.root[:2]


def places() -> list[str]:
    """Where Windows and the programs of this PC really lie, whatever the folders are called."""
    return [os.environ.get(n, "") for n in ("SystemRoot", "ProgramFiles", "ProgramFiles(x86)", "ProgramW6432", "ProgramData", "APPDATA", "LOCALAPPDATA", "TEMP", "TMP")]


def save(data: Path, d: dict) -> None:
    new = data / "inventory.json.new"
    new.write_text(json.dumps(d), encoding="utf-8")
    for left in range(20, -1, -1):
        try:
            os.replace(new, data / "inventory.json")
            return
        except PermissionError:  # open in another program just now
            if not left:
                raise
            time.sleep(0.05)


def whole_one(data: Path) -> bool:
    """Is there an inventory that went through to the end?"""
    try:
        return json.loads((data / "inventory.json").read_text(encoding="utf-8")).get("stopped") is False
    except (OSError, ValueError, AttributeError):
        return False


def main() -> int:
    a = argparse.ArgumentParser()
    a.add_argument("--settings", required=True)
    a.add_argument("--data", required=True)
    a.add_argument("--root", action="append", help="look through this folder instead of the drives (for the tests)")
    a = a.parse_args()
    data = Path(a.data)
    out = open(sys.stdout.fileno(), "w", encoding="utf-8", buffering=1, closefd=False)

    def say(d):
        try:
            out.write(json.dumps(d) + "\n")
        except (OSError, ValueError):
            os._exit(0)  # nobody listens any more: the window is gone
    k = ctypes.WinDLL("kernel32", use_last_error=True)
    k.CreateMutexW.restype, k.CreateMutexW.argtypes = ctypes.c_void_p, [ctypes.c_void_p, ctypes.c_int, ctypes.c_wchar_p]
    lock = k.CreateMutexW(None, 0, "Local\\Foley.Look." + hashlib.sha1(norm(data).encode()).hexdigest()[:16])
    if not lock or ctypes.get_last_error() == 183:
        say({"end": "busy"})
        return 1
    k.GetCurrentProcess.restype = ctypes.c_void_p
    k.SetPriorityClass.argtypes = [ctypes.c_void_p, ctypes.c_uint]
    k.SetPriorityClass(k.GetCurrentProcess(), LOW)
    try:
        sources = config.load(Path(a.settings))["sources"]
    except config.ConfigError as e:
        say({"end": "failed", "say": str(e)})
        return 1
    look = Look(a.root or fixed_drives(), sources, [*places(), str(data)], say)
    asked = []

    def listen():
        for line in sys.stdin:
            if line.strip() == "stop":
                asked.append(True)
                break
        look.over = True
        k.SetPriorityClass(k.GetCurrentProcess(), 0x20)  # normal: on a busy PC the end doesn't wait for a turn
    threading.Thread(target=listen, daemon=True).start()
    begun = time.monotonic()
    try:
        look.run()
        d = look.result(time.monotonic() - begun)
        # the window was closed: a whole inventory from before is worth more than the beginning of a new one
        keep = not d["stopped"] or main_of(look.found) > 0 and (bool(asked) or not whole_one(data))
        if keep:
            save(data, d)
        say({"end": "stopped" if d["stopped"] else "done", "files": look.files, "found": main_of(look.found), "kept": keep})
        code = 0
    except Exception as e:
        import traceback
        print(traceback.format_exc(), file=sys.stderr, flush=True)  # the window puts it into its log
        say({"end": "failed", "say": f"Looking through this PC ended with an error: {type(e).__name__}: {e}"})
        code = 1
    out.flush()
    os._exit(code)  # a thread may still hang on a drive that doesn't answer


if __name__ == "__main__":
    sys.exit(main())
