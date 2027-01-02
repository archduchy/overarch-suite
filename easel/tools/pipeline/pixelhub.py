#!/usr/bin/env python3
'pixelhub.py - Easel, the desktop app of a pixel-art animation project.'
import argparse
import fnmatch
import hashlib
import hmac
import json
import os
import re
import secrets
import subprocess
import sys
import tempfile
import threading
import time
import traceback
import urllib.parse
import webbrowser
from datetime import datetime
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

APP_NAME = "Easel"
OLD_NAMES = ("Art Hub", "Pixel Art Hub")   # earlier names: --make-shortcut removes their shortcuts of this launcher
APP_ID = "PixelArtAnimation.PixelArtHub"   # keeps the first name on purpose: existing pins and the shortcut carry it
IMG_EXT = {".png", ".webp", ".jpg", ".jpeg", ".gif"}
MIME = {".png": "image/png", ".webp": "image/webp", ".jpg": "image/jpeg", ".jpeg": "image/jpeg",
        ".gif": "image/gif", ".mp4": "video/mp4", ".webm": "video/webm"}
VIDEO_EXT = {".mp4", ".webm"}                        # <name>.mp4 (flat background) and <name>_alpha.webm (transparent), by mkvideo.py
LOCK = threading.Lock()
STATE = {"files": {}, "prompts": {}, "images": {}, "watch": []}   # id -> Path / prompt text / [Path, ...]; attach paths
PING = {"last": time.time(), "bye": 0.0, "ok": 0, "said": False, "sigbad": 0}    # said: the page works but shows an error answer; ok: pings from a page that has drawn its first state
VERSION_FILES = []                                   # extra project-relative code files a launcher adds to a version
VER = {"on": False, "id": None, "fallback": ""}      # on: versions are kept; id: this start's; fallback: date, if one runs
SECOND_WAIT = 120                                    # app mode: seconds a second start waits for the first one's window (its end can take 111: shellwin's limits)
PASS = {"now": ""}                                 # app mode: this start's random pass; the window's page and a second start have it
DRAW_WAIT = 0                                        # app mode: seconds for the page to draw before the window closes
BETA = None                                          # the beta build's marker (beta-build.json); the launcher sets it
BACKUP_ITEMS = None                                  # what the daily backup zips (globs); None: pixelver.BACKUP_ITEMS
                                                     # with an error (0: never). A launcher with a fallback sets it.


def fid(path):
    return hashlib.sha1(str(path).lower().encode("utf-8")).hexdigest()[:12]


def stamp(t):
    return datetime.fromtimestamp(t).strftime("%Y-%m-%d %H:%M")


def data_dir(root):
    d = root / ".pixelhub"
    d.mkdir(exist_ok=True)
    return d


def log(root, text):
    try:
        with open(data_dir(root) / "app.log", "a", encoding="utf-8", errors="replace") as f:     # half an emoji has no UTF-8
            f.write(f"--- {time.strftime('%Y-%m-%d %H:%M:%S')} {text}\n")
    except OSError as e:
        print(f"app.log can't be written ({e!r}): {text}", file=sys.stderr, flush=True)


HOME = {"root": None}                                # the project served (main, scan): for faults met where no root is at hand
_FAULTS = set()
SAY = []                                             # [title, text] for the person, until a ping has taken them to the page
_SAYLOCK = threading.Lock()


def fault(text, root=None):
    """log, once per text: a file that stays unreadable is met again by every scan."""
    if text in _FAULTS:
        return
    _FAULTS.add(text)
    root = root or HOME["root"]
    if root:
        log(root, text)
    else:
        print(text, file=sys.stderr, flush=True)


def tell(title, text="Details are in .pixelhub/app.log."):
    with _SAYLOCK:
        if [title, text] not in SAY:
            SAY.append([title, text])


# ---------------------------------------------------------------- icon (pixel art, 16 x 16 native)
def icon_pixels():
    """A play triangle with two onion-skin ghosts on a dark tile. Returns {(x, y): '#rrggbb'}."""
    rim, bg, g2, g1, main, hi = "#2a2a33", "#1a1a20", "#23305e", "#3552b8", "#4b76ff", "#9db4ff"
    px = {}
    for y in range(16):
        for x in range(16):
            ex, ey = x in (0, 15), y in (0, 15)
            if (ex and y in (0, 1, 14, 15)) or (ey and x in (0, 1, 14, 15)):
                continue                                   # rounded corners
            edge = ex or ey or (x, y) in ((1, 1), (14, 1), (1, 14), (14, 14))
            px[(x, y)] = rim if edge else bg

    def tri(x0, col):
        for y in range(4, 12):
            for i in range(min(y - 4, 11 - y) * 2 + 1):
                px[(x0 + i, y)] = col
    tri(1, g2)
    tri(4, g1)
    tri(7, main)
    for p in ((7, 4), (7, 5), (7, 6), (8, 5)):
        px[p] = hi                                         # a lit edge on the front frame
    return px


# The title bar's logo: the flat lockup (the bare mark and the "Easel" wordmark, no tile). It is built in, so no start
# path can show the old tile and typed name; a launcher may set a newer one from logo/icons/current.json.
TITLE_SVG = ('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1470.77 420" class="lockup" overflow="visible" '
             'role="img" aria-label="Easel"><g transform="translate(0 100) scale(0.5) translate(-144 -478)"><path '
             'd="M216,700 A150 150 0 0 1 516,700 A150 150 0 0 0 816,700" fill="none" stroke="currentColor" stroke-'
             'width="144" stroke-linecap="butt" stroke-linejoin="miter"/><circle cx="816" cy="636" r="140" fill="#'
             '4B76FF"/></g><g transform="translate(498.34 0)"><g fill="currentColor" fill-rule="evenodd"><path d="'
             'M218.52,228 A110 110 0 1 0 180.71,294.26 L147.28,254.43 A58 58 0 0 1 54.86,228ZM54.86,192 A58 58 0 0'
             ' 1 165.14,192Z"/><path d="M234,210 A110 110 0 1 1 454,210 A110 110 0 1 1 234,210ZM286,210 A58 58 0 1'
             ' 0 402,210 A58 58 0 1 0 286,210Z"/><path d="M402,100 H454 V320 H402Z"/><path d="M598.15,166.5 C593.7'
             '3,162.91 588.96,159.77 583.92,157.12 C578.86,154.47 573.53,152.32 568.02,150.82 C562.73,149.38 557.2'
             '6,148.53 551.78,148.5 C546.85,148.47 541.9,149.1 537.22,150.64 C533.52,151.85 529.96,153.64 527.06,1'
             '56.25 C525.23,157.89 523.64,159.89 522.89,162.23 C522.42,163.71 522.37,165.34 522.83,166.82 C523.5,1'
             '69 525.03,170.82 526.74,172.33 C529.88,175.09 533.75,176.89 537.69,178.28 C543.66,180.39 549.92,181.'
             '53 556.14,182.68 C565.28,184.37 574.42,186.25 583.19,189.33 C593.55,192.96 603.41,198.21 611.71,205.'
             '4 C620.75,213.24 627.84,223.42 631.51,234.81 C635.24,246.4 635.35,259.12 631.87,270.79 C628.5,282.1 '
             '621.85,292.35 613.23,300.41 C604.99,308.12 595,313.88 584.34,317.6 C574.16,321.16 563.36,322.89 552.'
             '56,323 C542.29,323.1 532.01,321.74 522.07,319.17 C512.59,316.71 503.41,313.15 494.72,308.67 C486.33,'
             '304.34 478.39,299.15 471.06,293.21 L503.49,253.21 C508.09,256.93 513.07,260.18 518.33,262.9 C523.63,'
             '265.63 529.21,267.82 534.98,269.31 C540.55,270.76 546.3,271.56 552.04,271.5 C557.24,271.45 562.45,27'
             '0.7 567.36,268.98 C571.27,267.61 575.03,265.63 578.06,262.8 C580.04,260.94 581.74,258.69 582.52,256.'
             '08 C583.05,254.3 583.06,252.37 582.49,250.6 C581.69,248.12 579.95,246.03 577.97,244.32 C574.57,241.3'
             '6 570.4,239.42 566.14,237.93 C559.88,235.73 553.31,234.53 546.78,233.32 C537.92,231.68 529.05,229.85'
             ' 520.55,226.85 C510.43,223.27 500.8,218.1 492.74,211.01 C483.92,203.26 477.06,193.18 473.6,181.95 C4'
             '70.09,170.52 470.19,158.01 473.82,146.61 C477.32,135.6 484.03,125.69 492.62,117.96 C500.81,110.59 51'
             '0.66,105.16 521.11,101.72 C531.08,98.44 541.59,96.94 552.08,97 C562.03,97.06 571.95,98.51 581.55,101'
             '.13 C590.66,103.61 599.48,107.13 607.85,111.52 C615.9,115.74 623.53,120.77 630.59,126.5Z"/><path d="'
             'M866.94,228 A110 110 0 1 0 829.13,294.26 L795.71,254.43 A58 58 0 0 1 703.29,228ZM703.29,192 A58 58 0'
             ' 0 1 813.56,192Z"/><path d="M896.43,0 H948.43 V320 H896.43Z"/></g><circle cx="344" cy="210" r="36" f'
             'ill="#4B76FF"/></g></svg>')


def use_logo(root):
    """A start without a launcher: the icon and the title logo the project keeps in logo/icons/current.json, if any."""
    global make_icon, icon_svg, TITLE_SVG
    try:
        d = Path(root) / "logo" / "icons"
        info = json.loads((d / "current.json").read_text(encoding="utf-8"))
        ico, svg, title = d / info["ico"], info["inline_svg"], info.get("title_svg", "")
    except FileNotFoundError:
        return
    except (OSError, ValueError, KeyError, TypeError, AttributeError) as e:
        return fault(f"logo/icons/current.json can't be read, the built-in icon is in use: {e!r}", root)
    if ico.is_file() and isinstance(svg, str) and svg.startswith("<svg"):
        make_icon, icon_svg = (lambda _root: ico), (lambda: svg)
    if isinstance(title, str) and title.startswith("<svg"):
        TITLE_SVG = title


def icon_svg():
    r = "".join(f'<rect x="{x}" y="{y}" width="1" height="1" fill="{c}"/>' for (x, y), c in sorted(icon_pixels().items()))
    return f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16" shape-rendering="crispEdges">{r}</svg>'


def make_icon(root):
    """Write .pixelhub/pixel-art-hub.ico (16-256 px, each a whole-number nearest zoom). Needs Pillow."""
    from PIL import Image
    path = data_dir(root) / "pixel-art-hub.ico"
    base = Image.new("RGBA", (16, 16), (0, 0, 0, 0))
    for (x, y), c in icon_pixels().items():
        base.putpixel((x, y), tuple(int(c[i:i + 2], 16) for i in (1, 3, 5)) + (255,))
    sizes = [16, 32, 48, 64, 128, 256]
    frames = [base.resize((s, s), Image.NEAREST) for s in sizes]
    frames[-1].save(path, format="ICO", sizes=[(s, s) for s in sizes], append_images=frames[:-1])
    return path


# ---------------------------------------------------------------- taskbar identity (Windows)
# A window of pythonw.exe that only has an app id pins as "Python": pythonw.exe with no script, Python's icon. The
# window has to say what a pin of it starts and shows, and a shortcut has to carry the same id to share its button.
_APPMODEL = "{9F4C2855-9F79-4B39-A8D0-E1D42DE1D5F3}"      # System.AppUserModel.* property set
_IID_STORE = "{886D8EEB-8CF2-4446-8D02-CDBA1DBDCF99}"     # IPropertyStore
_IID_FILE = "{0000010B-0000-0000-C000-000000000046}"      # IPersistFile
_CLSID_LINK = "{00021401-0000-0000-C000-000000000046}"    # ShellLink
_PID_COMMAND, _PID_ICON, _PID_NAME, _PID_ID = 2, 3, 4, 5


def _guid(text):
    import ctypes
    import uuid
    return (ctypes.c_ubyte * 16).from_buffer_copy(uuid.UUID(text).bytes_le)


def _method(obj, index, *argtypes):
    """Method `index` of a COM object's vtable; a failed HRESULT raises OSError."""
    import ctypes
    vtbl = ctypes.cast(obj, ctypes.POINTER(ctypes.POINTER(ctypes.c_void_p)))[0]
    fn = ctypes.WINFUNCTYPE(ctypes.HRESULT, ctypes.c_void_p, *argtypes)(vtbl[index])
    return lambda *args: fn(obj, *args)


def _store_values(store, values, write=None):
    """Read [(pid, text-or-None)] from an IPropertyStore, or with `write` set the given [(pid, text)] and commit."""
    import ctypes

    class Key(ctypes.Structure):
        _fields_ = [("fmtid", ctypes.c_ubyte * 16), ("pid", ctypes.c_ulong)]

    class Var(ctypes.Structure):                           # PROPVARIANT; 31 = VT_LPWSTR
        _fields_ = [("vt", ctypes.c_ushort), ("r", ctypes.c_ushort * 3), ("p", ctypes.c_void_p), ("x", ctypes.c_void_p)]
    args = (ctypes.POINTER(Key), ctypes.POINTER(Var))
    out = []
    for pid, text in values:
        key = Key(_guid(_APPMODEL), pid)
        if write:
            buf = ctypes.create_unicode_buffer(text)
            _method(store, 6, *args)(ctypes.byref(key), ctypes.byref(Var(vt=31, p=ctypes.addressof(buf))))   # SetValue copies
        else:
            var = Var()
            _method(store, 5, *args)(ctypes.byref(key), ctypes.byref(var))                                   # GetValue
            out.append((pid, ctypes.wstring_at(var.p) if var.vt == 31 and var.p else None))
            ctypes.windll.ole32.PropVariantClear(ctypes.byref(var))
    if write:
        _method(store, 7)()                                # Commit
    return out


def shortcut_app_id(lnk, app_id=None):
    """Read a .lnk's app id, or with `app_id` write it, so the app's window and a pin of this shortcut are one button."""
    import ctypes
    ole = ctypes.windll.ole32
    ole.CoInitialize(None)
    ole.CoCreateInstance.restype = ctypes.HRESULT
    ole.CoCreateInstance.argtypes = [ctypes.c_void_p, ctypes.c_void_p, ctypes.c_ulong, ctypes.c_void_p,
                                     ctypes.POINTER(ctypes.c_void_p)]
    link, store = ctypes.c_void_p(), ctypes.c_void_p()
    ole.CoCreateInstance(_guid(_CLSID_LINK), None, 1, _guid(_IID_FILE), ctypes.byref(link))
    try:
        _method(link, 5, ctypes.c_wchar_p, ctypes.c_ulong)(str(lnk), 2 if app_id else 0)            # IPersistFile.Load
        _method(link, 0, ctypes.c_void_p, ctypes.POINTER(ctypes.c_void_p))(_guid(_IID_STORE), ctypes.byref(store))
        try:
            if not app_id:
                return _store_values(store, [(_PID_ID, None)])[0][1]
            _store_values(store, [(_PID_ID, app_id)], write=True)
        finally:
            _method(store, 2)()
        _method(link, 6, ctypes.c_wchar_p, ctypes.c_int)(str(lnk), 1)                                # IPersistFile.Save
        return app_id
    finally:
        _method(link, 2)()


def _pythonw():
    exe = Path(sys.executable)
    return exe.with_name("pythonw.exe") if exe.with_name("pythonw.exe").is_file() else exe


def make_shortcut(root, launcher, name=APP_NAME):
    ico = make_icon(root)
    pyw = _pythonw()
    q = lambda p: str(p).replace("'", "''")
    desk = subprocess.run(["powershell", "-NoProfile", "-Command", "[Environment]::GetFolderPath('Desktop')"],
                          capture_output=True, text=True, check=True).stdout.strip()
    lnk = Path(desk) / f"{name}.lnk"
    launch = f'"{root / launcher}"'
    script = (f"$s=(New-Object -ComObject WScript.Shell).CreateShortcut('{q(lnk)}');"
              f"$s.TargetPath='{q(pyw)}';$s.Arguments='{q(launch)}';"
              f"$s.WorkingDirectory='{q(root)}';$s.IconLocation='{q(ico)},0';"
              f"$s.Description='Finished animations and Gemini copy and paste';$s.Save()")
    subprocess.run(["powershell", "-NoProfile", "-Command", script], check=True)
    shortcut_app_id(lnk, APP_ID)
    # one shortcut only: the one under an earlier name goes, if it starts this very launcher (another project's stays)
    for old in OLD_NAMES:
        was = Path(desk) / f"{old}.lnk"
        if old.lower() != name.lower() and was.is_file():
            read = f"[Console]::OutputEncoding=[Text.Encoding]::UTF8;(New-Object -ComObject WScript.Shell).CreateShortcut('{q(was)}').Arguments"
            args = subprocess.run(["powershell", "-NoProfile", "-Command", read], capture_output=True, encoding="utf-8",
                                  errors="replace", check=True).stdout.strip()
            if args.lower() == launch.lower():
                was.unlink()
    return lnk


# ---------------------------------------------------------------- characters
# Whose animation it is: the launcher names the characters (pixelhub.CHARACTERS, pixelhub.CHARACTER) or the command
# line does (--character "Name=glob,glob", --default-character). The page's menu at the left of the tabs shows one
# character or all of them. A request file says whose it is with a "**Character:**" line before its first request.
CHARACTERS = []                                      # [(name, [globs of output/ folder names])]: the first match wins
CHARACTER = ""                                       # every other folder, and every request file that names nobody
NO_CHARACTER = "Other"


def named(folder):
    """True when the launcher names a character for this folder."""
    return any(fnmatch.fnmatch(folder.lower(), g.lower()) for _, globs in CHARACTERS for g in globs)


def char_of(folder):
    for name, globs in CHARACTERS:
        if any(fnmatch.fnmatch(folder.lower(), g.lower()) for g in globs):
            return name
    return CHARACTER or NO_CHARACTER


# ---------------------------------------------------------------- animations
def _group_name(stem):
    return re.sub(r"_(\d+)x$", "", stem)


def _file_scale(stem):
    m = re.search(r"_(\d+)x$", stem)
    return int(m.group(1)) if m else None


# Tests: the exports of output/
# folders matching TESTING (the launcher sets it, or --testing), and any export whose canvas is part-sized (narrower or
# lower than PART_SHARE of the largest canvas among its character's other animations), go to the Testing tab, never to
# Animations. A test folder's PART_OF file ("walk", or lines "export=animation") lists its exports in that
# animation's Part menu too. An animation's old versions are its output/<folder>/prev*/ exports of the same name; its
# solo parts are output/<folder>/parts/<part>.webp|.gif|.mp4 (same canvas, frames and timing as the whole).
TESTING = ["lab-*"]
PART_SHARE = 0.75
ANIM_EXT = (".gif", ".webp")
SPEED_SUFFIX = re.compile(r"(.+)_(slow|slowmo|fast|half|quarter)")      # NOT _1x / _8x: those are zoom files of the same export
_INFO = {}                                           # str(path) -> (size, mtime_ns, {what Pillow or ffprobe read})
_INFO_LOCK = threading.Lock()
_INFO_NEW = set()                                    # paths read since _INFO was last written to disk (save_info)


_ST = {}                                             # str(path) -> stat, from the folder listings of the scan now running
_LISTED = set()                                      # the folders listed: a file of one that is not in _ST is not there
_SHEETS = {}                                         # str(path) -> (size, mtime_ns, dict): the parsed _sheet.json files
BROKEN = []                                          # exports the last scan could not read ("folder/name")
LOST = []                                            # folders that could not be listed since the last scan began
BADPIC = []                                          # pictures of requests the last scan could not read
LEFT = []                                            # files left out since the last scan began: Windows would not say what they are
_SCANLOCK = threading.Lock()                         # one scan at a time


def _ls(d):
    """A folder's entries by name ([] when it is not there, or in LOST). Their is_file / is_dir / stat come with the listing,
    so the once-a-second fingerprint does not ask Windows again for each file."""
    try:
        with os.scandir(d) as it:
            return sorted(it, key=lambda e: e.name)
    except FileNotFoundError:
        return []
    except OSError as e:
        fault(f"folder can't be read: {e!r}")
        if str(d) not in LOST:
            LOST.append(str(d))
        return []


def _left(p, e):
    """One file that can't be read: written down, named to the person at the end of the scan, and left out alone."""
    p, root = Path(p), HOME["root"]
    name = p.relative_to(root).as_posix() if root and Path(root) in p.parents else str(p)
    fault(f"{name} can't be read: {e!r}")
    if name not in LEFT:
        LEFT.append(name)


def _entries(d):
    """_ls(d) of the files, their stats kept for the scan now running (_stat)."""
    out = []
    for e in _ls(d):
        try:
            if e.is_file():
                _ST[e.path] = e.stat()
                out.append(e)
        except FileNotFoundError:
            continue
        except OSError as err:
            _left(e.path, err)
    _LISTED.add(str(d))
    return out


def _stat(p):
    """A file's stat: from the listing of this scan, else asked now; None when it is not there or can't be read (_left)."""
    hit = _ST.get(str(p))
    if hit is None and str(p.parent) not in _LISTED:
        try:
            hit = p.stat()
        except FileNotFoundError:
            return None
        except OSError as e:
            _left(p, e)
            return None
    return hit


def _info_file(root):
    return data_dir(root) / "media-info.json"


def load_info(root):
    """What earlier starts read from the exports (sizes, frame delays), so a start decodes only what is new.
    An entry counts only for the same size and date."""
    try:
        raw = json.loads(_info_file(root).read_text(encoding="utf-8"))
        with _INFO_LOCK:
            for k, v in raw.items():
                size, mt, info = v
                if isinstance(size, int) and isinstance(mt, int) and isinstance(info, dict):
                    if Path(k).suffix.lower() in VIDEO_EXT and not info.get("size"):
                        continue                     # no size: read again
                    _INFO.setdefault(str(root / k), (size, mt, info))
    except FileNotFoundError:
        pass
    except (OSError, ValueError, TypeError, AttributeError) as e:
        log(root, f"media-info.json can't be read, the exports are read again: {e!r}")


def save_info(root):
    """Keep _INFO for the next start (only when something new was read); files that are gone are left out."""
    with _INFO_LOCK:
        if not _INFO_NEW:
            return
        fresh = set(_INFO_NEW)
        _INFO_NEW.clear()
        keep = {k: v for k, v in _INFO.items() if k in _ST}
    try:
        base = str(root) + os.sep
        p = _info_file(root)
        tmp = p.with_name(f"{p.name}.{os.getpid()}.tmp")
        tmp.write_text(json.dumps({k[len(base):]: v for k, v in keep.items() if k.startswith(base)}), encoding="utf-8")
        os.replace(tmp, p)
    except (OSError, TypeError, ValueError):
        with _INFO_LOCK:
            _INFO_NEW.update(fresh)                  # tried again after the next scan
        log(root, "media info not kept\n" + traceback.format_exc())


def _probe(p):
    """An mp4's size, frame count and rate (ffprobe). {"bad": True} when it can't be read, {} without ffprobe."""
    import shutil
    ff = shutil.which("ffprobe")
    if not ff:
        fault("ffprobe is not installed: the size, frames and rate of videos are unknown")
        return {}
    try:
        r = subprocess.run([ff, "-v", "error", "-select_streams", "v:0", "-show_entries",
                            "stream=width,height,avg_frame_rate,nb_frames,duration", "-of", "json", str(p)],
                           capture_output=True, timeout=15, creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
        s = (json.loads(r.stdout or b"{}").get("streams") or [{}])[0]
        a, _, b = str(s.get("avg_frame_rate", "0/1")).partition("/")
        fps = float(a) / float(b or 1) if float(b or 1) else 0
        out = {"size": (int(s["width"]), int(s["height"]))} if s.get("width") else {}
        if fps > 0:
            out["fps"] = fps
        if str(s.get("nb_frames", "")).isdigit():
            out["frames"] = int(s["nb_frames"])
        if s.get("duration"):
            out["ms"] = float(s["duration"]) * 1000
        if not out.get("size"):
            raise ValueError((r.stderr or b"").decode("utf-8", "replace").strip()[-300:] or "no picture in it")
        return out
    except (OSError, subprocess.SubprocessError, ValueError, KeyError, TypeError, AttributeError) as e:
        fault(f"video can't be read: {p}: {e!r}")
        return {"bad": True}


def _media_info(p, durs=False):
    """Size (and with durs the frame count and each frame's delay) of a GIF or WebP, or an mp4's numbers; read once per
    path, size and date, so the re-scans stay fast. "bad": it could not be read; that is not kept, the next scan tries again."""
    st = _stat(p)
    if st is None:
        return {}
    key = str(p)
    with _INFO_LOCK:
        hit = _INFO.get(key)
    info = hit[2] if hit and hit[0] == st.st_size and hit[1] == st.st_mtime_ns else None
    if info is not None and (not durs or "durs" in info):
        return info
    info = dict(info or {})
    if p.suffix.lower() in VIDEO_EXT:
        got = _probe(p)
        info.update(got)
        info["durs"] = None
        if not got.get("size"):
            return info
    else:
        try:
            from PIL import Image
            with Image.open(p) as im:
                info["size"] = im.size
                if durs:
                    n, ds = getattr(im, "n_frames", 1), []
                    for i in range(n):
                        if i:
                            im.seek(i)
                        if p.suffix.lower() == ".webp":
                            im.load()                # a WebP frame's delay is known once it is decoded
                        d = im.info.get("duration")
                        if not isinstance(d, (int, float)) or d <= 0:
                            ds = None
                            break
                        ds.append(d)
                    info["frames"], info["durs"] = n, ds
        except Exception as e:                       # Pillow raises many kinds for a broken file
            fault(f"picture can't be read: {p}: {e!r}")
            info.setdefault("durs", None)
            info["bad"] = True
            return info
    with _INFO_LOCK:
        _INFO[key] = (st.st_size, st.st_mtime_ns, info)
        _INFO_NEW.add(key)
    return info


_STRIPS = {}                                         # (path, size, mtime_ns, w, h) -> PNG bytes (the newest few)


STRIP_V = 1                                          # raise it when strip_png draws differently: kept strips are then made again
STRIPS_KEPT = 160                                    # strip PNGs kept in .pixelhub/strips/ (about 0.7 MB each)


def _keep_strip(f, data):
    """Store a strip for the next start; the longest unused beyond STRIPS_KEPT go."""
    try:
        f.parent.mkdir(parents=True, exist_ok=True)
        tmp = f.with_name(f"{f.name}.{os.getpid()}-{threading.get_ident()}.tmp")
        tmp.write_bytes(data)
        os.replace(tmp, f)
        old = sorted((e for e in _ls(f.parent) if e.is_file()), key=lambda e: -e.stat().st_mtime)
        for e in old[STRIPS_KEPT:]:
            os.unlink(e.path)
    except OSError as e:
        fault(f"a player strip was not kept: {e!r}")


def strip_png(p, w, h, cols=8, store=None):
    """All frames of a GIF or WebP, composited, at w x h each (nearest-neighbour when the file is a zoom), in a grid of
    `cols` columns, as one PNG with alpha: what the page's canvas player draws from."""
    import io
    from PIL import Image
    st = p.stat()
    key = (str(p), st.st_size, st.st_mtime_ns, w, h)
    with _INFO_LOCK:
        hit = _STRIPS.get(key)
    if hit:
        return hit
    f = store / (hashlib.sha1(repr((STRIP_V, *key, cols)).encode("utf-8", "replace")).hexdigest()[:24] + ".png") if store else None
    if f:
        try:                                         # kept at an earlier start
            data = f.read_bytes()
            os.utime(f)
            return data
        except FileNotFoundError:
            pass
        except OSError as e:
            fault(f"a kept player strip can't be read: {e!r}")
    with Image.open(p) as im:
        n = getattr(im, "n_frames", 1)
        c = min(n, cols)
        out = Image.new("RGBA", (c * w, ((n + c - 1) // c) * h), (0, 0, 0, 0))
        for i in range(n):
            im.seek(i)
            fr = im.convert("RGBA")
            if fr.size != (w, h):
                fr = fr.resize((w, h), Image.NEAREST)
            out.paste(fr, ((i % c) * w, (i // c) * h))
    buf = io.BytesIO()
    out.save(buf, "PNG", compress_level=3)
    data = buf.getvalue()
    now = p.stat()
    if (now.st_size, now.st_mtime_ns) != key[1:3]:   # replaced while it was read: shown, not kept under the old date
        return data
    with _INFO_LOCK:
        while len(_STRIPS) >= 6:
            _STRIPS.pop(next(iter(_STRIPS)))
        _STRIPS[key] = data
    if f:
        _keep_strip(f, data)
    return data


def _rate(r):
    return str(int(round(r))) if abs(r - round(r)) <= 0.2 else f"{r:.1f}"


def _timing(durs):
    """Frames, total ms and the fps label of a delay list: 40 ms each is "25", 80-80-90 is "12"; delays that differ by
    more than 15 ms are a mixed list, shown as both rates ("12-25"), each from its own group of delays."""
    n, tot = len(durs), sum(durs)
    if max(durs) - min(durs) <= 15:
        return n, tot, _rate(1000 * n / tot)
    ds, cl = sorted(durs), []
    for d in ds:
        if cl and d - cl[-1][-1] <= 15:
            cl[-1].append(d)
        else:
            cl.append([d])
    rs = sorted(1000 * len(c) / sum(c) for c in cl) if len(cl) > 1 else [1000 / ds[-1], 1000 / ds[0]]
    lo, hi = _rate(rs[0]), _rate(rs[-1])
    return n, tot, lo if lo == hi else f"{lo}-{hi}"


def _tag(st):
    """A file's version in its address: size and exact date. The browser keeps a file for an hour under its address, so
    the date is in nanoseconds: an export can be written twice within a second."""
    return f"{st.st_size}-{st.st_mtime_ns}"


def _sheet(d, name):
    p = d / f"{name}_sheet.json"
    st = _stat(p)
    if st is None:
        return {}
    hit = _SHEETS.get(str(p))
    if hit and hit[:2] == (st.st_size, st.st_mtime_ns):
        return hit[2]
    try:
        info = json.loads(p.read_text(encoding="utf-8"))
        if not isinstance(info, dict):
            raise ValueError("not an object")
    except (OSError, ValueError) as e:
        fault(f"{p} can't be read: {e!r}")
        return {"bad": True}
    for k in ("scale", "frame_w", "frame_h", "frames"):
        if k in info and not (type(info[k]) is int and info[k] > 0):
            fault(f"{p}: {k} is {info[k]!r}, not a whole number above 0")
            info["bad"] = True
            del info[k]
    if not ("frame_w" in info and "frame_h" in info):
        info.pop("frame_w", None)
        info.pop("frame_h", None)
    _SHEETS[str(p)] = (st.st_size, st.st_mtime_ns, info)
    return info


def _rank(f):
    sc = _file_scale(f.stem)
    if sc == 1:
        return 0                                     # the 1x gif: zoomed by the page, the cleanest nearest-neighbour
    if sc is None:
        return 1 if f.suffix.lower() == ".webp" else 2
    return 3


def _entry(root, d, name, fs, files, base=None, deep=True):
    """_read_entry; an export that cannot be read is left out and named in BROKEN: it never ends the scan."""
    try:
        return _read_entry(root, d, name, fs, files, base, deep)
    except Exception:
        log(root, f"export not readable: {d / name}\n" + traceback.format_exc())
        _broken(root, d, name)
        return None


def _broken(root, d, name):
    key = d.relative_to(root / "output").as_posix() + "/" + name
    if key not in BROKEN:
        BROKEN.append(key)


def _read_entry(root, d, name, fs, files, base=None, deep=True):
    """What a card shows of one export (the files of one name in one folder): media, size, frames, fps, seconds, files.
    fs: its GIF and WebP files (none for an mp4-only part, which takes base's canvas). None when nothing is known."""
    fs = sorted(fs, key=_rank)
    vids = {}

    def media(p, durs=False):
        got = _media_info(p, durs)
        if got.get("bad"):
            _broken(root, d, name)
        return got
    for kind, vn in (("mp4", f"{name}.mp4"), ("webm", f"{name}_alpha.webm")):
        vf = d / vn
        vst = _stat(vf)
        if vst:
            files[fid(vf)] = vf
            vids[kind] = {"id": fid(vf), "name": vf.name, "kb": round(vst.st_size / 1024),
                          "v": f"{vst.st_size}-{vst.st_mtime_ns}"}      # a new size or date: the card is rebuilt
    if not fs and not vids:
        return None
    show = fs[0] if fs else d / (vids.get("mp4") or vids["webm"])["name"]
    info = _sheet(d, name)
    if info.get("bad"):
        _broken(root, d, f"{name}_sheet.json")
    mi = media(show)
    sc = _file_scale(show.stem)
    if sc is None:
        sc = int(info.get("scale", 4)) if fs and any(k != "bad" for k in info) else 1
    fw, fh = info.get("frame_w"), info.get("frame_h")
    if not fw and fs and mi.get("size"):
        fw, fh = mi["size"][0] // sc, mi["size"][1] // sc
    if not fw and base:
        fw, fh = base["w"], base["h"]
    if not fw and mi.get("size"):
        fw, fh = mi["size"]
    if not fw:
        return None
    frames, ms, fps = info.get("frames"), None, None
    durs = info.get("duration_ms")
    if isinstance(durs, (int, float)) and durs > 0:
        durs = [durs] * (frames if isinstance(frames, int) and frames > 0 else 1)   # one delay for every frame
    elif not isinstance(durs, list) or not durs or not all(isinstance(x, (int, float)) and x > 0 for x in durs):
        durs = None
    # A WebP (libwebp) stores one frame for identical neighbours and gives it the delay of all of them: its stored frames are
    # fewer than the animation's. Frames, fps and seconds then come from the delays' total and the animation's frame time
    # (the sheet's delay, else the whole animation's, else the shortest delay), never from the stored count.
    sd = media(show, True).get("durs") if fs and deep else None      # old versions: the sheet's delays only (a cold scan stays fast)
    mg = None
    known = bool(durs) or bool(base and base.get("frames") and base.get("ms"))
    if sd and (show.suffix.lower() == ".webp" or known):
        unit = sum(durs) / len(durs) if durs else base["ms"] / base["frames"] if base and base.get("frames") and base.get("ms") else min(sd)
        lt = round(sum(sd) / unit) if unit > 0 else 0
        if lt > len(sd) and max(sd) > 1.5 * unit and all(abs(x - unit * round(x / unit)) <= 15 for x in sd):
            mg = (float(unit), lt)
    sfps = info.get("fps")
    if mg and not durs:
        frames, ms, fps = frames or mg[1], float(sum(sd)), _rate(1000 / mg[0])
    elif durs:
        n, ms, fps = _timing(durs)
        frames = frames or n
    elif isinstance(sfps, (int, float)) and sfps > 0:
        fps = _rate(sfps)
        if not frames:
            frames = media(show, True).get("frames")
        ms = frames * 1000 / sfps if frames else None
    else:
        md = media(show, True)
        if md.get("durs"):
            n, ms, fps = _timing(md["durs"])
            frames = frames or n
        else:
            vf = d / (vids.get("mp4") or vids.get("webm") or {"name": ""})["name"] if vids else None
            pv = media(vf) if vf else md
            frames = frames or pv.get("frames") or md.get("frames")
            if pv.get("fps"):
                fps = _rate(pv["fps"])
                ms = pv.get("ms") or (frames * 1000 / pv["fps"] if frames else None)
    # the delays the page's player uses (ms per stored frame, the strip's frames) and the frame time its readout counts in
    pd = sd if sd else (durs if durs and fs and len(durs) == (frames or 0) else None)
    punit = mg[0] if mg else None
    sts = {f: s for f in [*fs, show] if (s := _stat(f))}     # a file a build has just taken away is left out
    if show not in sts:
        return None
    mt = max(s.st_mtime for s in sts.values())
    links = []
    for f in sorted((f for f in fs if f in sts), key=lambda f: (f.suffix, f.name)):
        files[fid(f)] = f
        links.append({"name": f.name, "id": fid(f), "kb": round(sts[f].st_size / 1024), "v": _tag(sts[f])})
    for vd in vids.values():
        links.append({"name": vd["name"], "id": vd["id"], "kb": vd["kb"], "v": vd["v"]})
    files[fid(show)] = show
    top = d.relative_to(root / "output").parts[0]
    return {"name": name, "folder": top, "where": d.relative_to(root / "output").as_posix(), "id": fid(show),
            "v": _tag(sts[show]), "w": fw, "h": fh, "frames": frames, "ms": ms, "fps": fps,
            "date": stamp(mt), "mtime": mt, "links": links, "char": char_of(top), "video": vids or None,
            "pdurs": [int(x) for x in pd] if pd and len(pd) > 1 else None, "punit": punit,
            "draws": any(e.name.lower() in (f"{name}_sheet.png".lower(), f"{name}_1x.gif".lower()) for e in _entries(d)),
            "lazy": bool(fs and not deep)}


def _exports(d, exts=ANIM_EXT):
    """The files of d by export name (gif and webp; with VIDEO_EXT also videos)."""
    groups = {}
    for f in [Path(e.path) for e in _entries(d)]:
        if f.suffix.lower() in exts:
            groups.setdefault(re.sub(r"_alpha$", "", _group_name(f.stem)) if f.suffix.lower() in VIDEO_EXT
                              else _group_name(f.stem), []).append(f)
    return groups


def _parts(root, d, files, whole):
    """The solo parts of an export: <d>/parts/<part>.webp|.gif|.mp4."""
    out = []
    for name, fs in _exports(d / "parts", ANIM_EXT + tuple(VIDEO_EXT)).items():
        e = _entry(root, d / "parts", name, [f for f in fs if f.suffix.lower() in ANIM_EXT], files, whole)
        if e:
            out.append(e)
    return out


def _versions(root, d, name, files):
    """The old versions of an export: every <d>/prev*/ that holds one of the same name, newest first."""
    out = []
    for p in [Path(e.path) for e in _ls(d) if e.is_dir() and e.name.lower().startswith("prev")]:
        fs = _exports(p).get(name)
        e = _entry(root, p, name, fs or [], files, deep=False) if fs or _stat(p / f"{name}.mp4") else None
        if e:
            e["key"] = p.name
            e["parts"] = _parts(root, p, files, e)
            out.append(e)
    out.sort(key=lambda e: -e["mtime"])
    return out


def _part_of(d):
    """A test folder's PART_OF: one line naming the animation for all its exports, or lines export=animation."""
    try:
        lines = [x.strip() for x in (d / "PART_OF").read_text(encoding="utf-8-sig").splitlines()]
    except FileNotFoundError:
        return "", {}
    except (OSError, ValueError) as e:
        fault(f"{d / 'PART_OF'} can't be read: {e!r}")
        BROKEN.append(f"{d.name}/PART_OF")
        return "", {}
    every, each = "", {}
    for x in lines:
        if not x or x.startswith("#"):
            continue
        if "=" in x:
            k, _, v = x.partition("=")
            each[k.strip()] = v.strip()
        elif not every:
            every = x
    return every, each


def is_test_folder(name):
    return any(fnmatch.fnmatch(name.lower(), g.lower()) for g in TESTING)


def _sub(e):
    return [e[k] for k in ("id", "v", "video", "frames", "ms", "fps", "pdurs", "links")]


def scan_animations(root, ignore, files):
    """Every current export of output/: the animations, each with its old versions, solo parts and attached tests,
    and the tests ("test": True), which the page shows under Testing."""
    out = []
    BROKEN.clear()
    _ST.clear()
    _LISTED.clear()
    for d in [Path(e.path) for e in _ls(root / "output") if e.is_dir()]:
        if d.name.startswith("prev"):
            continue
        if any(fnmatch.fnmatch(d.name, g) for g in ignore):
            continue
        test = is_test_folder(d.name)
        every, each = _part_of(d) if test else ("", {})
        ents = {}
        for name, fs in _exports(d).items():
            a = _entry(root, d, name, fs, files)
            if not a:
                _broken(root, d, name)
            if a:
                a["test"], a["testdir"] = test, test
                if d.name.startswith("draw-"):
                    _draw().own(root / "output", d.name, a, named, char_of)
                ents[name] = a
        for name in list(ents):                       # <name>_slow etc. on the same canvas: a speed variant of <name>'s card
            m = SPEED_SUFFIX.fullmatch(name)
            base = ents.get(m.group(1)) if m else None
            if base and (base["w"], base["h"]) == (ents[name]["w"], ents[name]["h"]) and not SPEED_SUFFIX.fullmatch(m.group(1)):
                ents[name]["suffix"] = m.group(2)
                base.setdefault("variants", []).append(ents.pop(name))
        for name, a in ents.items():
            if test:
                a["of"] = each.get(name) or every
            else:
                a["versions"] = _versions(root, d, name, files)
                a["parts"] = _parts(root, d, files, a)
            out.append(a)
    big = {}                                         # each character's largest canvas among its non-test animations
    for a in out:
        if not a["testdir"] and not a.get("drawn"):  # a drawing may have any size
            w, h = big.get(a["char"], (0, 0))
            big[a["char"]] = (max(w, a["w"]), max(h, a["h"]))
    for a in out:
        w, h = big.get(a["char"], (0, 0))
        if not a["testdir"] and not a.get("drawn") and (a["w"] < PART_SHARE * w or a["h"] < PART_SHARE * h):
            a["test"] = True                         # a part-sized export: a test, whatever its folder
    for a in out:
        a["tests"] = [t for t in out if t["test"] and t.get("of") and t["of"] == a["name"]] if not a["test"] else []
    for a in out:
        a["sig"] = hashlib.sha1(json.dumps([
            a["id"], a["v"], a["frames"], a["w"], a["h"], a["fps"], a["ms"], a["video"], a["links"],
            [(v["key"], *_sub(v), [_sub(p) for p in v["parts"]]) for v in a.get("versions") or []],
            [_sub(p) for p in a.get("parts") or []],
            [_sub(t) for t in a["tests"]],
            [_sub(x) for x in a.get("variants") or []], a.get("pdurs")], sort_keys=True, default=str).encode()).hexdigest()[:16]
    out.sort(key=lambda a: -a["mtime"])
    return out


# ---------------------------------------------------------------- requests
def _line(sec, label):
    m = re.search(r"(?m)^\*\*" + re.escape(label) + r":\*\*\s*(.+?)\s*$", sec)
    return m.group(1) if m else ""


def _head_line(text, label, default):
    """A "**Label:** value" line of a request file's head (before its first request), else the default."""
    head = re.split(r"(?m)^## \d+\. ", text, maxsplit=1)[0]
    return _line(head, label).strip("` ") or default


def _stem_times(folder):
    """{name without its ending: date} of the pictures and videos in a folder."""
    out = {}
    for e in _ls(folder):
        f = Path(e.name)
        if f.suffix.lower() in IMG_EXT | VIDEO_EXT:
            try:
                if e.is_file():
                    out[f.stem.lower()] = e.stat().st_mtime
            except FileNotFoundError:
                continue
            except OSError as err:
                _left(e.path, err)
    return out


def _stems(folder):
    return set(_stem_times(folder))


FIX_FILE = "fix-requests.md"                         # prompts/<this> is shown under Fixes, not under Gemini requests


UNREAD = []                                          # requests without a readable prompt ("file.md 3"), of the last scan


def _sections(text):
    """A request file cut before each "## <n>. " line, but not inside a fenced prompt."""
    out, at, fence = [], 0, False
    for m in re.finditer(r"(?m)^(?:[ \t]*(```)|## (?=\d+\. ))", text):
        if m.group(1):
            fence = not fence
        elif not fence:
            out.append(text[at:m.start()])
            at = m.end()
    if fence:                                        # a fence that never closes: cut at every heading, so one request is lost, not the rest
        return re.split(r"(?m)^## (?=\d+\. )", text)
    return out + [text[at:]]


_SEEN = {}                                           # attachment -> (date, size) as the last scan read it, None: not there


def _now(p):
    try:
        st = p.stat()
        return st.st_mtime_ns, st.st_size
    except OSError:                                  # not there, or no possible path: its card says that it is missing
        return None


def scan_requests(root, files, prompts, images, watch=None):
    UNREAD.clear()
    BADPIC.clear()
    _SEEN.clear()
    watch = [] if watch is None else watch           # every attach path, present or not: fingerprint() watches them
    pdir = root / "prompts"
    if not pdir.is_dir():
        return []
    t_saved, t_rej = _stem_times(root / "source"), _stem_times(root / "source" / "rejected")
    saved, rejected = set(t_saved), set(t_rej)
    rroot = root.resolve()
    seen = {}                                        # the same few pictures are attached to most requests

    def resolved(a):
        if a not in seen:
            q = (root / a.replace("\\", "/")).resolve()
            _SEEN[q] = _now(q)
            try:
                ok = q.suffix.lower() in IMG_EXT and (rroot == q or rroot in q.parents) and q.is_file()
            except OSError as e:
                _left(q, e)
                ok = False
            seen[a] = (q, _stat(q) if ok else None)
        return seen[a]
    groups = []
    for md in sorted(pdir.glob("*.md"), key=lambda p: (p.name != "all-cutouts.md", p.name)):
        try:
            text = md.read_text(encoding="utf-8-sig", errors="replace")
        except FileNotFoundError:
            continue
        except OSError as e:
            fault(f"{md} can't be read: {e!r}")
            UNREAD.append(md.name)
            continue
        if re.search(r"(?m)^>\s*Replaced by", text):
            continue
        cards = []
        # Which animation the file's requests are for ("**Animation:** Wave" in its head; a request's own line wins),
        # else the file's name. The page gives every animation with a request still to do its own tab.
        anim, char = _head_line(text, "Animation", md.stem), _head_line(text, "Character", CHARACTER or NO_CHARACTER)
        for sec in _sections(text):
            head = re.match(r"(\d+)\. ([^\r\n]+)", sec)
            body = re.search(r"(?ms)^[ \t]*```[^\r\n`]*\r?\n(.*?)\r?\n[ \t]*```", sec)
            if not head or not body:
                if head:
                    UNREAD.append(f"{md.name} {head.group(1)}")
                continue
            attach = []
            for a in re.findall(r"(?i)`([^`]+\.(?:png|webp|jpe?g|gif))`", _line(sec, "Attach")):
                p, st = resolved(a)
                if p not in watch:
                    watch.append(p)
                ok = bool(st)
                pic = _media_info(p) if ok else {}
                if pic.get("bad") and a not in BADPIC:
                    BADPIC.append(a)
                attach.append({"name": Path(a.replace("\\", "/")).name, "ok": ok, "path": p if ok else None,
                               "v": _tag(st) if ok else 0, "size": pic.get("size")})
            sl = _line(sec, "Save as")
            names = [Path(s.strip().replace("\\", "/")).name
                     for s in (re.findall(r"`([^`]+)`", sl) or sl.replace("`", "").split(",")) if s.strip()]
            n = int(head.group(1))
            rid, k = f"{md.stem}:{n}", 1
            while rid in prompts:                    # the same number twice in one file: each card keeps its own prompt
                k += 1
                rid = f"{md.stem}:{n}-{k}"
            prompts[rid] = body.group(1)
            images[rid] = [a["path"] for a in attach if a["ok"]]
            for a in attach:
                if a["ok"]:
                    files[fid(a["path"])] = a["path"]
            stat = _line(sec, "Status").strip("` *").lower()
            res = []
            for nm in names:
                st = Path(nm).stem.lower()
                # "**Status:** open" on a card that replaces a drawing already in source/: the old file does not count as the result
                res.append({"name": nm, "state": ("redo" if stat == "open" else "saved") if st in saved else "rejected" if st in rejected else "missing"})
                if res[-1]["state"] == "saved" and st in t_rej and t_rej[st] > t_saved.get(st, 0):
                    res[-1]["state"] = "rejected"      # rejected again after it was saved
            # done = every result saved in source/ and none re-rejected since (a rejected file newer than the saved one);
            # a "**Status:** open|done" line in the card wins; a card with no result is open until it says done
            done = (stat == "done") if stat in ("open", "done") else bool(res) and all(x["state"] == "saved" for x in res)
            cards.append({
                "id": rid, "n": n, "done": done, "title": head.group(2).strip(),
                "anim": _line(sec, "Animation").strip("` ") or anim, "char": char,
                "attach": [{"name": a["name"], "ok": a["ok"], "id": fid(a["path"]) if a["ok"] else None,
                            "v": a["v"], "size": a["size"]} for a in attach],
                "results": res, "same": bool(re.search(r"Same chat as request", sec)),
                "same_as": int(m.group(1)) if (m := re.search(r"Same chat as request (\d+)", sec)) else None,
                "prompt": body.group(1), "chars": len(body.group(1)),
            })
        if cards:
            groups.append({"file": md.name, "requests": cards})
    return groups


_OLD = {}                                            # folder of an old version -> (read again from then on, its part of the fingerprint)
_WATCH = threading.local()                           # .list: other attachments than those of the state on screen


def _fingerprint(root, ignore, watch):
    """fingerprint() with this attachment list. It goes round the outside, not as a third argument: launchers
    put a wrapper with exactly (root, ignore) in fingerprint's place, and what it adds must count."""
    _WATCH.list = watch
    try:
        return fingerprint(root, ignore)
    finally:
        _WATCH.list = None


def fingerprint(root, ignore):
    """A cheap signature (names, sizes, dates: no file is opened) of everything scan() reads. The page asks for it
    every second and re-scans when it has changed and then stayed the same for one more second (a file still being
    written keeps changing), so nobody presses Refresh."""
    h = hashlib.sha1()
    now = time.monotonic()

    def add(e, name_only=False, h=h):                # a path, or a folder listing's entry (its stat came with it)
        p = getattr(e, "path", e)
        try:
            st = e.stat()
        except OSError:                              # not there, or no possible path
            h.update(f"{p}|-\n".encode("utf-8", "replace"))
            return
        h.update((f"{p}\n" if name_only else f"{p}|{st.st_mtime_ns}|{st.st_size}\n").encode("utf-8", "replace"))

    def ext(e):
        return os.path.splitext(e.name)[1].lower()

    def old(d):
        """An old version's folder. Six of seven folders are these and they hardly ever change, so each is read again
        only every 5 to 14 seconds (not all at once), or every time while it changes. Not by the folder's date: a
        listing shows that late, and asking for it costs as much as reading the folder."""
        until, was = _OLD.get(d, (0, None))
        if now >= until:
            own = hashlib.sha1()
            folder(d, False, own)
            folder(os.path.join(d, "parts"), False, own)
            is_now = own.digest()
            _OLD[d] = (now + 5 + hash(d) % 10 if is_now == was else 0, is_now)
            was = is_now
        h.update(was)

    def folder(d, deep, h):                          # an animation's folder, its old versions and solo parts (and theirs)
        subs = []
        for e in _ls(d):
            low = e.name.lower()
            if e.is_dir():
                if deep and (low.startswith("prev") or e.name == "parts"):
                    subs.append(e)
            elif ext(e) in (".gif", ".webp") or ext(e) in VIDEO_EXT or e.name.endswith("_sheet.json") or e.name == "PART_OF":
                add(e, h=h)
        for e in subs:
            if e.name == "parts":
                folder(e.path, False, h)
            else:
                old(e.path)
    for d in _ls(root / "output"):
        if d.is_dir() and not d.name.startswith("prev") and not any(fnmatch.fnmatch(d.name, g) for g in ignore):
            folder(d.path, True, h)
    for e in _ls(root / "prompts"):
        if e.is_file() and ext(e) == ".md":
            add(e)
    for sub in ("source", "source/rejected"):        # saved / rejected chips; the dates too: a redrawn picture closes its fix
        for e in _ls(root / sub):
            if e.is_file() and ext(e) in IMG_EXT | VIDEO_EXT:      # a reference video saved as a result counts too
                add(e)
    h.update(_more().stamp(root).encode("utf-8", "replace"))   # the sessions' answers and build status
    add(root / "beta" / "beta-build.json")           # Settings shows both
    for e in _ls(root / "backups" / "auto"):
        if e.name.endswith(".zip"):
            add(e)
    watch = getattr(_WATCH, "list", None)
    if watch is None:
        with LOCK:
            watch = list(STATE.get("watch") or [])
    for p in watch:
        add(p)
    if VER["on"]:
        for m in sorted((root / ".pixelhub" / "versions").glob("*/meta.json")):
            add(m)
    return h.hexdigest()[:16]


def _ver():
    """pixelver.py: the earlier versions of this app, its backups and the beta build."""
    import pixelver
    pixelver.LOG = fault
    return pixelver


# ---------------------------------------------------------------- settings (Overarch's features/settings.py)
SETTINGS = {"theme": "dark", "reduce_motion": False, "auto_update": True, "change_notes": True}
_SETLOCK = threading.Lock()


def settings_file(root):
    return data_dir(root) / "settings.json"


def env_theme():
    """PIXELHUB_THEME=light|dark wins over the setting (Overarch's OVERARCH_THEME)."""
    t = (os.environ.get("PIXELHUB_THEME") or "").strip().lower()
    return t if t in ("dark", "light") else ""


def _clean(key, v):
    if key == "theme":
        if v not in ("dark", "light"):
            raise ValueError("the theme is dark or light")
        return v
    if key in ("reduce_motion", "auto_update", "change_notes"):
        if not isinstance(v, bool):
            raise ValueError(f"{key} is true or false")
        return v
    raise ValueError(f"unknown setting: {key}")


def _stored(root):
    """What settings.json holds. A damaged file is moved aside, never written over; one that can't be read raises OSError."""
    p = settings_file(root)
    for i in range(20):
        try:
            text = p.read_bytes()
            break
        except FileNotFoundError:
            return {}
        except PermissionError:                      # the app or its beta is putting a new one there
            if i == 19:
                raise
            time.sleep(0.05)
    try:
        raw = json.loads(text.decode("utf-8"))
        if not isinstance(raw, dict):
            raise ValueError("not an object")
        return raw
    except ValueError as e:
        at, k = f"settings.damaged-{time.strftime('%Y%m%d-%H%M%S')}", 1
        q = p.with_name(at + ".json")
        while q.exists():
            k += 1
            q = p.with_name(f"{at}-{k}.json")
        os.rename(p, q)
        log(root, f"settings.json was damaged and is kept as {q.name}: {e!r}")
        tell("Your settings file was damaged", f"The settings start again from their defaults. The damaged file is kept as .pixelhub/{q.name}.")
        return {}


def load_settings(root):
    """The stored settings over the defaults; a stored value that is not valid is left out (its default stays)."""
    out = dict(SETTINGS)
    try:
        with _SETLOCK:
            raw = _stored(root)
    except OSError as e:
        fault(f"settings.json can't be read, the defaults are in use: {e!r}", root)
        tell("Your settings could not be read", "The defaults are in use for now. Details are in .pixelhub/app.log.")
        raw = {}
    for k, v in raw.items():
        try:
            out[k] = _clean(k, v)
        except ValueError as e:
            fault(f"settings.json: {k} is not in use: {e}", root)
    return out


def save_settings(root, values):
    """Overarch's settings.set: every value is checked first, so a bad one saves nothing. Returns the settings."""
    if not isinstance(values, dict) or not values:
        raise ValueError("nothing to save")
    clean = {k: _clean(k, v) for k, v in values.items()}
    with _SETLOCK:
        p, raw = settings_file(root), _stored(root)
        raw.update(clean)
        tmp = p.with_suffix(".tmp")
        tmp.write_text(json.dumps(raw, indent=1), encoding="utf-8")
        os.replace(tmp, p)
    return load_settings(root)


def settings_get(root):
    return {"settings": load_settings(root), "env_theme": env_theme(), "stored": settings_file(root).is_file()}


def is_dark(root):
    return (env_theme() or load_settings(root)["theme"]) != "light"


def dress(html, root):
    """The settings applied before the first paint, as Overarch's app.py does: the theme and reduce-motion classes and
    the beta flag on <html>, and the settings themselves for the page's script. With a window: also its own choices."""
    g = settings_get(root)
    cls = " ".join(c for c in ("" if is_dark(root) else "light", "oa-reduced" if g["settings"]["reduce_motion"] else "") if c)
    attrs = (f' class="{cls}"' if cls else "") + (' data-beta="1"' if BETA else "")
    html = html.replace('<html lang="en"', '<html lang="en"' + attrs, 1)
    if _CHROME["win"]:
        from easelwin.window import head_script
        try:
            html = html.replace("<head>", "<head><script>" + head_script(_CHROME["win"].page.start()) + "</script>", 1)
        except Exception:
            log(root, "the page's choices not given to it\n" + traceback.format_exc())
    return html.replace("/*__SETTINGS__*/null", json.dumps(g).replace("<", "\\u003c"), 1)


_OPENING = threading.Lock()


def open_beta(root):
    """Overarch's beta.open: start the beta build's launcher in its own window."""
    pv = _ver()
    if BETA:
        return {"error": "This is the beta build already."}
    base = pv.beta_dir(root)
    if not pv.build(base):
        return {"error": "There is no beta build right now."}
    if pv.running(base):
        return {"error": "The beta is already open. Look for it in the taskbar."}
    launcher = next(iter(sorted(base.glob("*.pyw"))), None)
    if not launcher:
        return {"error": "The beta build has no launcher (.pyw): make it again."}
    if not _OPENING.acquire(blocking=False):
        return {"error": "The beta is opening already."}
    try:
        env = {k: v for k, v in os.environ.items()
               if k not in ("PYTHONPATH", "PYTHONHOME", "PIXELHUB_ROOT", "PIXELHUB_FALLBACK")}
        pr = subprocess.Popen([str(_pythonw()), str(launcher)], cwd=str(root), env=env, stdin=subprocess.DEVNULL,
                              stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        return {"ok": True, "pid": pr.pid}
    finally:
        _OPENING.release()


def _more():
    """pixelmore.py: notes, marks and feedback."""
    import pixelmore
    pixelmore.LOG, pixelmore.TELL = log, tell
    return pixelmore


def _draw():
    """pixeldraw.py: the tab "Draw"."""
    import pixeldraw
    pixeldraw.LOG = log
    return pixeldraw


def scan(root, ignore, join=False):
    """What the page shows. One at a time; join: a caller that had to wait takes the result it waited for (the page's
    first request while the start's own scan still runs)."""
    waited = not _SCANLOCK.acquire(blocking=False)
    if waited:
        _SCANLOCK.acquire()
    try:
        if waited and join and scan.last and scan.last[0] == str(root):
            return scan.last[1]
        HOME["root"] = root
        s = _scan(root, ignore)
        scan.last = (str(root), s)
        save_info(root)
        return s
    finally:
        _SCANLOCK.release()


scan.last = None


def _scan(root, ignore):
    LOST.clear()
    LEFT.clear()

    def failed(what):
        log(root, f"{what}\n" + traceback.format_exc())
        tell(what[0].upper() + what[1:])

    def busy(e):
        fault(f"notes and marks not read: {e}", root)
        tell("Notes and marks not read", f"{e} Press Refresh to read them again.")
    with LOCK:
        was = list(STATE.get("watch") or [])
    before = _fingerprint(root, ignore, was)
    files, prompts, images, watch = {}, {}, {}, []
    try:
        _more().setup(root, sys.modules[__name__])
    except _more().Busy as e:
        busy(e)
    except Exception:
        failed("characters not read")
    every = scan_animations(root, ignore, files)
    anims, tests = [a for a in every if not a.get("test")], [a for a in every if a.get("test")]   # Animations / Testing
    groups = scan_requests(root, files, prompts, images, watch)
    fixes = [r for g in groups if g["file"].lower() == FIX_FILE for r in g["requests"]]   # its own view (Fixes)
    groups = [g for g in groups if g["file"].lower() != FIX_FILE]
    with LOCK:
        STATE["files"], STATE["prompts"], STATE["images"], STATE["watch"] = files, prompts, images, watch
    # In this order: a file written after `after` was taken is not in it, so the page sees a difference and asks again;
    # one written before it is found by `same`. The other way round would miss a file written between the two.
    after = _fingerprint(root, ignore, watch)
    same = _fingerprint(root, ignore, was) == before  # (with the old attachment list: a new attachment is no change)
    same = same and all(_now(q) == st for q, st in _SEEN.items() if q not in was)      # but one that changed since it was read is
    versions = None
    pv = _ver() if VER["on"] else None
    if pv:
        try:
            damaged = []
            pv.versions(root, damaged)
            if damaged:
                tell("Saved versions that can't be read", ", ".join(damaged) + ". They are missing from Settings, Older versions.")
            versions = pv.listing(root, VERSION_FILES)
            run = VER["id"] or os.environ.get("PIXELHUB_FALLBACK", "")
            for v in versions:                       # the code this window runs, which an edit on disk does not change
                v["running"] = v["id"] == run
        except Exception:
            failed("versions not listed")
    beta = bk = None
    try:
        beta = _ver().beta_info(root, BETA)
    except Exception:
        failed("the beta build can't be read")
    try:
        bk = None if BETA else _ver().backups(root)
    except Exception:
        failed("backups not listed")
    chars = []                                       # the launcher's order first, then whoever else turns up
    for c in [n for n, _ in CHARACTERS] + ([CHARACTER] if CHARACTER else []):
        if c not in chars:
            chars.append(c)
    have = {a["char"] for a in every} | {r["char"] for g in groups for r in g["requests"]} | {r["char"] for r in fixes}
    chars = [c for c in chars if c in have] + sorted(have - set(chars))
    out = {"project": root.name, "root": str(root), "time": datetime.now().strftime("%H:%M"), "chars": chars,
            "animations": anims, "tests": tests, "groups": groups, "fixes": fixes, "sig": after if same else "",
            "versions": versions, "fallback": VER["fallback"], "beta": beta, "backups": bk,
            "broken": BROKEN[:20], "nbroken": len(BROKEN), "unread": UNREAD[:20]}
    try:
        out["more"] = _more().state(root, out, files, sys.modules[__name__])
    except _more().Busy as e:
        busy(e)
    except Exception:
        failed("notes and marks not read")
    if LOST:
        tell("Folders that can't be read", ", ".join(sorted(LOST)))
    if LEFT:
        tell("Files that can't be read", ", ".join(LEFT[:10]) + (f" and {len(LEFT) - 10} more" if len(LEFT) > 10 else "") + ". They are left out. Press Refresh to read them again.")
    if BADPIC:
        tell("Pictures of requests that can't be read", ", ".join(BADPIC[:10]) + (f" and {len(BADPIC) - 10} more" if len(BADPIC) > 10 else ""))
    return out


# ---------------------------------------------------------------- clipboard (Windows)
PS_PRE = r'''
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms
function Retry($b) { for ($i = 0; $i -lt 8; $i++) { try { & $b; return } catch { Start-Sleep -Milliseconds 150 } }; & $b }
'''
PS_FILES = PS_PRE + r'''
$l = New-Object System.Collections.Specialized.StringCollection
foreach ($p in ([IO.File]::ReadAllText($env:HUB_LIST, [Text.Encoding]::UTF8) -split "`n")) { if ($p.Trim()) { [void]$l.Add($p.Trim()) } }
Retry { [System.Windows.Forms.Clipboard]::SetFileDropList($l) }
'''
PS_TEXT = PS_PRE + r'''
$t = [IO.File]::ReadAllText($env:HUB_LIST, [Text.Encoding]::UTF8)
Retry { [System.Windows.Forms.Clipboard]::SetText($t) }
'''


def _clipboard(*items):
    """Put something on the clipboard directly, as one or more (format, bytes). Raises OSError when another program keeps it open."""
    import ctypes
    from ctypes import wintypes as W
    u, k = ctypes.WinDLL("user32", use_last_error=True), ctypes.WinDLL("kernel32", use_last_error=True)
    for f, args, res in ((k.GlobalAlloc, [W.UINT, ctypes.c_size_t], W.HGLOBAL), (k.GlobalLock, [W.HGLOBAL], ctypes.c_void_p),
                         (k.GlobalUnlock, [W.HGLOBAL], W.BOOL), (k.GlobalFree, [W.HGLOBAL], W.HGLOBAL),
                         (u.OpenClipboard, [W.HWND], W.BOOL), (u.EmptyClipboard, [], W.BOOL), (u.CloseClipboard, [], W.BOOL),
                         (u.SetClipboardData, [W.UINT, W.HANDLE], W.HANDLE)):
        f.argtypes, f.restype = args, res
    mems = []
    try:
        for fmt, data in items:
            mem = k.GlobalAlloc(0x0002, len(data))   # GMEM_MOVEABLE; Windows owns it once it is on the clipboard
            at = k.GlobalLock(mem) if mem else None
            if not at:
                raise ctypes.WinError(ctypes.get_last_error())
            mems.append((fmt, mem))
            ctypes.memmove(at, data, len(data))
            k.GlobalUnlock(mem)
        for i in range(30):                          # a clipboard manager may hold it for a moment
            if u.OpenClipboard(None):
                break
            time.sleep(0.04)
        else:
            raise OSError("another program is using the clipboard")
        try:
            if not u.EmptyClipboard():
                raise ctypes.WinError(ctypes.get_last_error())
            while mems:
                if not u.SetClipboardData(*mems[0]):
                    raise ctypes.WinError(ctypes.get_last_error())
                mems.pop(0)
        finally:
            u.CloseClipboard()
    finally:
        for _, mem in mems:
            k.GlobalFree(mem)


def copy_text(text):
    try:
        _clipboard((13, text.encode("utf-16-le", "surrogatepass") + b"\0\0"))               # CF_UNICODETEXT
    except OSError as e:
        fault(f"clipboard: the direct way failed, PowerShell takes it: {e!r}")
        _powershell(PS_TEXT, text)


def picture_formats(im):
    """An RGBA picture as (PNG, CF_DIBV5): every pixel as it is, with what is clear, in both. Browsers, chats and painting
    programs read the PNG; older programs the other one."""
    import io
    import struct
    out = io.BytesIO()
    im.save(out, "PNG")
    w, h = im.size
    head = struct.pack("<IiiHHIIiiII4I4s36s3I4I", 124, w, h, 1, 32, 3, w * h * 4, 2835, 2835, 0, 0,          # BI_BITFIELDS, bottom row first
                       0xFF0000, 0xFF00, 0xFF, 0xFF000000, b"BGRs", b"", 0, 0, 0, 4, 0, 0, 0)
    return out.getvalue(), head + im.tobytes("raw", "BGRA", 0, -1)


def copy_picture(im):
    """A picture on the clipboard as a picture, not as a file."""
    import ctypes
    u = ctypes.WinDLL("user32")
    u.RegisterClipboardFormatW.argtypes, u.RegisterClipboardFormatW.restype = [ctypes.c_wchar_p], ctypes.c_uint
    png, dib = picture_formats(im)
    _clipboard((u.RegisterClipboardFormatW("PNG"), png), (17, dib))                          # CF_DIBV5


def copy_files(paths):
    import struct
    names = "".join(str(p) + "\0" for p in paths) + "\0"
    try:
        _clipboard((15, struct.pack("<IiiII", 20, 0, 0, 0, 1) + names.encode("utf-16-le")))  # CF_HDROP, a DROPFILES
    except OSError as e:
        fault(f"clipboard: the direct way failed, PowerShell takes it: {e!r}")
        _powershell(PS_FILES, "\n".join(str(p) for p in paths))


def _powershell(script, payload):
    fd, tmp = tempfile.mkstemp(suffix=".txt", prefix="hub-")
    try:
        with os.fdopen(fd, "w", encoding="utf-8", newline="") as fh:
            fh.write(payload)
        env = dict(os.environ, HUB_LIST=tmp)
        r = subprocess.run(
            ["powershell", "-STA", "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", script],
            env=env, capture_output=True, text=True, timeout=40,
            creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
        if r.returncode != 0:
            raise RuntimeError((r.stderr or r.stdout or "powershell failed").strip()[:300])
    finally:
        try:
            os.unlink(tmp)
        except OSError as e:
            fault(f"{tmp} could not be removed: {e!r}")


# ---------------------------------------------------------------- page (Overarch's look and motion)
# Style: Overarch's tokens, its page-drawn title bar (three lights on the right, logo and name centred on the
# window), Liquid Glass on controls only (tabs, pills, buttons), solid cards. Motion, after Overarch's
# page/95-motion.js: ONE curve (EASE) and one duration (T.warp, closings T.exit); every change of the screen is
# shapes that morph in place (morph()): a shell draws each card's box, rim and shadow from the old outline to the new
# one, the old content stays where it was inside the shell and the new content is uncovered by the moving outline;
# nothing travels more than TRAVEL px (a longer trip opens out of a thin bar where it lands); a leaving card squeezes
# into its neighbour's edge; only the selection pills glide; no fades, no bounce. Reduced motion = instant.
PAGE = r'''<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Easel</title><link rel="icon" href="__FAVICON__">
<style>
:root{color-scheme:dark;--canvas:#111115;--card:#1a1a20;--ink:#f1f1f5;--ink2:#c8c8d2;--mute:#90909d;--line:#2a2a33;--soft:#22222a;--tagbg:#3a3a48;--tagline:#6a6a7e;--tagfg:var(--ink);--fill:rgba(255,255,255,.07);--seg:#33333d;
 --blue:#4b76ff;--bluefill:#3a69ff;--green:#16a34a;--orange:#f59e2c;--red:#e5484d;--okbg:#14351f;--okfg:#6fdc93;--badbg:#3d1719;--badfg:#ff8a8e;--warnbg:#3a2a10;--warnfg:#f3b65a;
 --bar:rgba(6,6,8,.82);--pop:rgba(30,30,38,.9);--glow:rgba(47,91,255,.5);--rim:rgba(255,255,255,.06);
 --shadow:0 0 0 1px var(--rim),0 1px 2px rgba(0,0,0,.3),0 8px 28px rgba(0,0,0,.35);--r:16px;--ease:cubic-bezier(.25,.1,.25,1);--spring:cubic-bezier(.22,1,.36,1);
 --sans:-apple-system,BlinkMacSystemFont,"SF Pro Text","Inter","Segoe UI Variable Text","Segoe UI",system-ui,sans-serif;
 --disp:-apple-system,BlinkMacSystemFont,"SF Pro Display","Inter Display","Inter","Segoe UI Variable Display","Segoe UI",system-ui,sans-serif;--z:2;
 --lgf:rgba(255,255,255,.055);--lgb:blur(16px) saturate(180%) brightness(1.18);
 --lgsh:inset 0 1px 0 rgba(255,255,255,.30),inset 0 -1px 0 rgba(255,255,255,.07),inset 0 0 0 1px rgba(255,255,255,.08),inset 0 -12px 20px -14px rgba(255,255,255,.22);
 --lgsheen:linear-gradient(135deg,rgba(255,255,255,.12),rgba(255,255,255,.02) 38%,rgba(255,255,255,0) 62%,rgba(255,255,255,.045));
 --lgspot:rgba(255,255,255,.14);--lgdrop:0 10px 30px rgba(0,0,0,.42);
 --ctl:rgba(255,255,255,.075);--ctlh:rgba(255,255,255,.13);--ctlsh:inset 0 1px 0 rgba(255,255,255,.20),inset 0 0 0 1px rgba(255,255,255,.08);
 --menu:rgba(30,30,36,.74);--menuink:#f2f2f5;--menuact:rgba(255,255,255,.12);--menush:0 0 0 .5px rgba(255,255,255,.16),inset 0 1px 0 rgba(255,255,255,.12),0 18px 50px rgba(0,0,0,.45);
 /* Lucide (https://lucide.dev, ISC License, Copyright (c) Lucide Icons and Contributors; some shapes from Feather, MIT License, Copyright (c) Cole Bemis), unchanged shapes on a 24 x 24 field */
 --ic-updown:url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' width='14' height='14' fill='none' stroke='%238e8e93' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='m7 15l5 5l5-5M7 9l5-5l5 5'/%3E%3C/svg%3E");
 --ic-check:url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' width='14' height='14' fill='none' stroke='%23fff' stroke-width='3' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='M20 6L9 17l-5-5'/%3E%3C/svg%3E");
 --ic-plus:url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' width='14' height='14' fill='none' stroke='%238e8e93' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='M5 12h14m-7-7v14'/%3E%3C/svg%3E");--ic-minus:url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' width='14' height='14' fill='none' stroke='%238e8e93' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='M5 12h14'/%3E%3C/svg%3E");
 --ic-clear:url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' width='14' height='14' fill='none' stroke='%238e8e93' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='M2 12a10 10 0 1 0 20 0a10 10 0 1 0-20 0'/%3E%3Cpath d='m15 9l-6 6m0-6l6 6'/%3E%3C/svg%3E")}
*{box-sizing:border-box}html,body{margin:0;height:100%;overflow:hidden}
:root{--sb:rgba(255,255,255,.18);--sbh:rgba(255,255,255,.36)}
::-webkit-scrollbar{width:10px;height:10px;background:transparent}::-webkit-scrollbar-track,::-webkit-scrollbar-corner{background:transparent}
::-webkit-scrollbar-button{display:none;width:0;height:0}
::-webkit-scrollbar-thumb{background:var(--sb);border-radius:99px;min-height:36px;border:2px solid transparent;background-clip:padding-box;box-shadow:inset 0 0 0 1px rgba(255,255,255,.12)}
::-webkit-scrollbar-thumb:hover{background:var(--sbh);background-clip:padding-box}
body{background:var(--canvas);color:var(--ink);font:14px/1.45 var(--sans);letter-spacing:-.006em;-webkit-font-smoothing:antialiased;display:flex;flex-direction:column}
button,input{font:inherit;color:inherit}
/* window chrome: in the app the page draws the title bar (body.chrome); a browser keeps its own */
.chromebar{position:relative;flex:none;z-index:40;background-color:var(--bar);-webkit-backdrop-filter:var(--lgb);backdrop-filter:var(--lgb);
 box-shadow:inset 0 1px 0 rgba(255,255,255,.08),inset 0 -1px 0 rgba(255,255,255,.05),0 10px 30px rgba(0,0,0,.35)}
.tbar{display:none;position:relative;height:42px;align-items:center;justify-content:flex-end;padding:0 14px;user-select:none;-webkit-user-select:none}body.chrome .tbar{display:flex}
.lights{display:flex;gap:8px;width:70px;flex:none;justify-content:center;border-radius:99px;padding:4px 8px;--lgdrop:0 2px 8px rgba(0,0,0,.3)}
.lights button{width:12px;height:12px;border-radius:50%;border:.5px solid rgba(0,0,0,.14);padding:0;display:grid;place-items:center;cursor:default;position:relative;z-index:1}
.lights .c{background:#ff5f57}.lights .m{background:#febc2e}.lights .z{background:#28c840}
.lights svg{width:8px;height:8px;opacity:0;fill:none;stroke:rgba(0,0,0,.55);stroke-width:1.1;stroke-linecap:round}.lights .f{fill:rgba(0,0,0,.55);stroke:none}.lights:hover svg{opacity:1}
body.inactive .lights button{background:var(--fill);border-color:transparent}
.wtitle{position:absolute;inset:0;width:max-content;max-width:calc(100% - 300px);margin:0 auto;pointer-events:none;display:flex;align-items:center;justify-content:center;gap:7px;font:600 13px var(--sans);color:var(--ink2);overflow:hidden;white-space:nowrap}
body.inactive .wtitle{color:var(--mute)}.wtitle svg{width:auto;height:19.69px;flex:none;color:var(--ink)}:root.light svg.lockup circle{fill:#2F5BFF}:is(.wtitle,.brand)>span:empty{display:contents}
body:not(.chrome) .fsbtn{display:none}.tbar .fsbtn{width:26px;height:26px;margin:0 8px 0 0}.ic{width:14px;height:14px;flex:none;fill:none;stroke:currentColor;stroke-width:2;stroke-linecap:round;stroke-linejoin:round}.iconbtn .ic{width:15px;height:15px}.fsbtn .ic{width:14px;height:14px}.fsbtn .co,body.fs .fsbtn .ex{display:none}body.fs .fsbtn .co{display:inline}
.rz{display:none;position:fixed;z-index:210;top:0}body.chrome:not(.fs) .rz{display:block}
.rz.n{left:10px;right:10px;height:4px;cursor:ns-resize}.rz.nw{left:0;width:10px;height:10px;cursor:nwse-resize}.rz.ne{right:0;width:10px;height:10px;cursor:nesw-resize}
.top{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,auto) minmax(auto,1fr);align-items:center;gap:14px;box-sizing:border-box;padding:8px 16px;max-width:1560px;margin:0 auto}
.tleft{display:flex;align-items:center;gap:12px;min-width:0}
.brand{display:flex;align-items:center;gap:9px;flex:none;font-size:15px;font-weight:600;letter-spacing:-.01em;white-space:nowrap}body.chrome .brand{display:none}
.brand svg{width:auto;height:24px;flex:none}
body.chrome #proj{display:none}@media (max-width:1000px){.tleft .pill{display:none}}
/* Liquid Glass: controls and navigation only (cards stay solid) */
:is(.tabs,.pill,.lights,.iconbtn){background-color:var(--lgf);background-image:var(--lgsheen);-webkit-backdrop-filter:var(--lgb);backdrop-filter:var(--lgb);box-shadow:var(--lgsh),var(--lgdrop);border:0}
:is(.tabs,.pill,.lights,.iconbtn)::after{content:"";position:absolute;inset:0;border-radius:inherit;pointer-events:none;opacity:0;transition:opacity .3s var(--ease);
 background:radial-gradient(120px circle at var(--mx,50%) var(--my,50%),var(--lgspot),transparent 65%)}
:is(.tabs,.pill,.lights,.iconbtn):hover::after{opacity:1}
:is(.pill,.lights,.iconbtn){position:relative}
/* the settings button and its view (Overarch's gear, rows and switch) */
.iconbtn{width:30px;height:30px;border-radius:50%;color:var(--ink);display:inline-flex;align-items:center;justify-content:center;padding:0;cursor:pointer;flex:none}
.iconbtn:hover{background-color:rgba(255,255,255,.12)}
#oagear.on{color:var(--blue);background-color:var(--fill)}
.setgrid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:18px;align-items:stretch}.setgrid .wide{grid-column:1/-1}
@media (max-width:1000px){.setgrid{grid-template-columns:minmax(0,1fr)}}
.srow{display:flex;align-items:center;justify-content:space-between;gap:16px;padding:10px 0;border-top:1px solid var(--line)}
.chead+.srow,.srow:first-child{border-top:0;padding-top:0}.srow:last-child{padding-bottom:0}
.slab{font-weight:500;display:flex;align-items:center;gap:8px;flex-wrap:wrap}.shint{font-size:12.5px;margin-top:2px;max-width:520px}
.sctl{display:flex;align-items:center;gap:8px;flex:none}
.gsw2{position:relative;width:30px;height:18px;border-radius:9px;background:var(--fill);border:0;padding:0;cursor:pointer;flex:none;transition:background .2s var(--ease)}
.gsw2::after{content:"";position:absolute;top:2px;left:2px;width:14px;height:14px;border-radius:50%;background:#fff;box-shadow:0 1px 3px rgba(0,0,0,.25);transition:transform .2s cubic-bezier(.22,1,.36,1)}
.gsw2.on{background:var(--green)}.gsw2.on::after{transform:translateX(12px)}
.pill{display:inline-block;padding:5px 12px;border-radius:99px;color:var(--ink2);font-size:13px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:100%}.pill:empty{display:none}
.tabs{position:relative;margin:0 auto;display:flex;flex-wrap:nowrap;border-radius:99px;padding:3px}
/* too narrow for the tabs: they scroll sideways and fade at both ends (Keystone's) */
#tabs{min-width:0;max-width:100%;overflow-x:auto;overflow-y:hidden;scroll-behavior:smooth;scrollbar-width:none}#tabs::-webkit-scrollbar{width:0;height:0}#tabs button{flex:none}
#tabs.ovf{-webkit-mask-image:linear-gradient(90deg,transparent,#000 22px,#000 calc(100% - 22px),transparent);mask-image:linear-gradient(90deg,transparent,#000 22px,#000 calc(100% - 22px),transparent)}
.tabs button{position:relative;z-index:1;border:0;background:none;color:var(--ink2);font-size:13px;font-weight:500;padding:5px 12px;white-space:nowrap;border-radius:99px;cursor:pointer}
.tabs button:hover{background:rgba(255,255,255,.06)}.tabs button.on{background:none;color:var(--ink);-webkit-text-stroke:.35px currentColor}
.tabs button .n{color:var(--mute);font-weight:500;margin-left:6px;font-variant-numeric:tabular-nums;-webkit-text-stroke:0}
.tabs [hidden]{display:none!important}
/* the character menu at the left of the tabs (Overarch's "All novels"), and the requests' animation tabs: a second pill
   in the title row, under the main one. It is in the page, not in the header: a header that changes height would move
   every card and cut the old title off at the click */
.tabs .charbtn{display:inline-flex;align-items:center;gap:7px;color:var(--ink)}.charbtn .ic{width:13px;height:13px}
.charbtn .chev{width:14px;height:14px;color:var(--mute)}
.tabs .sep{flex:none;align-self:center;width:1px;height:16px;margin:0 5px;background:var(--line)}
.oamenu{position:fixed;z-index:310;display:flex;flex-direction:column;gap:1px;box-sizing:border-box;padding:5px;border-radius:13px;overflow-y:auto;overflow-x:hidden;overscroll-behavior:contain;outline:0;
 background:var(--menu);color:var(--menuink);-webkit-backdrop-filter:blur(24px) saturate(180%);backdrop-filter:blur(24px) saturate(180%);box-shadow:var(--menush);font:13px/1.35 var(--sans)}
.oamenu>*{flex:none}
.oamenu button{position:relative;z-index:1;display:flex;align-items:center;gap:8px;border:0;background:none;color:inherit;font:inherit;padding:6px 10px 6px 8px;border-radius:8px;cursor:default;text-align:left;white-space:nowrap}
.oamenu button::before{content:"";width:14px;height:14px;flex:none;background:var(--blue);-webkit-mask:var(--ic-check) center/12px no-repeat;mask:var(--ic-check) center/12px no-repeat;opacity:0}.oamenu button.on::before{opacity:1}
.oamenu button>span:first-child{flex:1;overflow:hidden;text-overflow:ellipsis;min-width:0}.oamenu .n{color:var(--mute);font-variant-numeric:tabular-nums;margin-left:10px}
.oamenu button:not(#_):focus-visible{outline:0}.oamenu button.on{background:color-mix(in srgb,var(--blue) 22%,transparent)}.oamenu button.act{background:var(--menuact)}.oamenu button.on.act{background:color-mix(in srgb,var(--blue) 34%,transparent)}:root.light .oamenu button.on.act{background:var(--menuact)}
.oamenu button:disabled,.oamenu button:disabled .n{color:var(--mute);opacity:.6}
.oamenu.oa-glide button.act:not(.on){background:none}
.oamenu .oa-ddglide{position:absolute;z-index:0;left:0;top:0;width:0;height:0;border-radius:8px;pointer-events:none;background:var(--menuact);transition:transform .44s cubic-bezier(.35,0,.15,1)}
.oamenu hr{border:0;border-top:1px solid var(--line);margin:4px 8px;width:auto}
.oa-fix,.oa-ddshape{position:fixed;pointer-events:none;box-sizing:border-box}.oa-fix{z-index:auto}
.tabs[hidden]{display:none}.tabs.sub{max-width:100%;flex-wrap:wrap;justify-content:center;margin:0 auto}.tabs.sub:not([hidden])+.ctrls{margin-left:0}
.tabs.sub button.fin{color:var(--mute)}
.tabs .lens{position:absolute;z-index:0;left:0;top:3px;bottom:3px;width:0;border-radius:99px;pointer-events:none;opacity:0;
 background:linear-gradient(180deg,rgba(255,255,255,.20),rgba(255,255,255,.08));box-shadow:inset 0 1px 0 rgba(255,255,255,.55),inset 0 -1px 1px rgba(255,255,255,.12),inset 0 0 0 .5px rgba(255,255,255,.18),0 2px 10px rgba(0,0,0,.35),0 0 18px rgba(120,150,255,.18)}
.seg2{position:relative;display:inline-flex;background:var(--fill);border-radius:99px;padding:2px;box-shadow:var(--ctlsh)}
.seg2 button{position:relative;z-index:1;border:0;background:none;border-radius:99px;padding:4px 12px;font-size:12.5px;font-weight:500;cursor:pointer;color:var(--ink2);white-space:nowrap}
.seg2 button.on{color:var(--ink)}
.seg2 .lens{position:absolute;z-index:0;left:0;top:2px;bottom:2px;width:0;border-radius:99px;pointer-events:none;opacity:0;background:var(--seg);box-shadow:0 1px 3px rgba(0,0,0,.12),0 0 0 .5px rgba(0,0,0,.04)}
.tright{display:flex;align-items:center;justify-content:flex-end;gap:8px}
.cmp{color:var(--mute);font-size:12.5px;padding:0 2px;white-space:nowrap}
.pbtn{display:inline-flex;align-items:center;justify-content:center;gap:7px;border:0;border-radius:99px;padding:6px 14px;min-height:31px;cursor:pointer;font-size:13px;font-weight:500;color:var(--ink);white-space:nowrap;overflow:hidden;
 background-color:var(--ctl);background-image:var(--lgsheen);box-shadow:var(--ctlsh)}
.pbtn:hover:not(:disabled){background-color:var(--ctlh)}
.pbtn.pri{background:var(--bluefill);color:#fff;box-shadow:0 0 14px var(--glow)}:root.light .pbtn.pri:hover:not(:disabled){background:color-mix(in srgb,var(--bluefill) 88%,#000)}
.pbtn.danger:not(#_){background:var(--red);color:#fff;box-shadow:none}:root.light .pbtn.danger:not(#_):hover:not(:disabled){background:color-mix(in srgb,var(--red) 88%,#000)}
.pbtn.ok:not(#_){background:var(--okbg);color:var(--okfg);box-shadow:var(--ctlsh)}.pbtn.bad:not(#_){background:var(--badbg);color:var(--badfg);box-shadow:var(--ctlsh)}
:is(button,input,select,textarea):disabled{opacity:.45;cursor:default}
:is(.pbtn,.iconbtn).spin svg{animation:spin .7s linear infinite}@keyframes spin{to{transform:rotate(360deg)}}
:is(.iconbtn,.pill,.tabs button,.pbtn,.mbtn,.vbtn,.seg2 button,.spd button){transition:transform .35s var(--spring),background-color .2s var(--ease)}
:is(.iconbtn,.tabs button,.pbtn,.mbtn,.vbtn,.seg2 button,.spd button):active:not(:disabled){transform:scale(.96)}.pill:active{transform:scale(.98)}
/* the focus ring: inside the control, for the keyboard only (class bym: the mouse was used last) */
:is(button,select,input,textarea,summary,[tabindex]:not([tabindex="-1"])):focus-visible{outline:2px solid color-mix(in srgb,var(--blue) 80%,transparent);outline-offset:-2px}
/* on a blue button the ring lies outside it with a gap: inside blue it cannot be seen (Keystone 1.1.0) */
:root:not(.bym) :is(.pbtn.pri,.mbtn.on,.fdone.on):not(#_):focus-visible{outline:2px solid color-mix(in srgb,var(--blue) 80%,transparent);outline-offset:2px}
:root.bym :is(button,select,summary,[tabindex],input:is([type=checkbox],[type=radio],[type=range])):not(#_):focus-visible,:is(.oambody,.scroller,.rvstage,.rvstage canvas):not(#_):focus-visible{outline:0}
input[type=search]{-webkit-appearance:none;appearance:none}input[type=search]::-webkit-search-decoration{-webkit-appearance:none}
input[type=search]::-webkit-search-cancel-button{-webkit-appearance:none;width:14px;height:14px;border-radius:50%;cursor:pointer;background:var(--ic-clear) center/contain no-repeat}
.scroller{flex:1;min-height:0;overflow-y:auto;overflow-x:hidden;scrollbar-gutter:stable;overscroll-behavior:contain;outline:0}
.shell{max-width:1560px;margin:0 auto;padding:54.2px 28px 170px}
.view{display:none}.view.on{display:block}.view .card.late{display:none}   /* late: far below the window, drawn when the change of screen is over */
.titlerow{position:relative;display:flex;align-items:center;gap:14px;margin:6px 0 18px;flex-wrap:wrap}
.titlerow h1{font:700 34px/1.1 var(--disp);letter-spacing:-.022em;margin:0 4px 0 0}
.titlerow>.iconbtn{-webkit-backdrop-filter:none;backdrop-filter:none}   /* nothing behind it to blur */
.titlerow h1.oa-ghost{position:absolute;margin:0;white-space:nowrap;pointer-events:none}
.ctrls{margin-left:auto;display:flex;flex-wrap:wrap;align-items:center;gap:8px}
/* the zoom stays on screen at every scroll position: it sticks under the title bar for the whole view (so it is a child of the view, not of the
   short title row), and its bottom margin takes back its own height, so nothing below it moves */
.ctrls.stay{position:sticky;top:10px;z-index:30;box-sizing:border-box;width:max-content;height:36px;margin:6px 0 -42px auto;flex-wrap:nowrap;padding:0 4px 0 12px;
 border-radius:99px;background:var(--card);box-shadow:var(--shadow),0 0 0 .5px var(--line)}.ctrls.stay+.titlerow{padding-right:240px}
.tag,.chip,.files a{display:inline-flex;align-items:center;gap:6px;background:var(--soft);border:1px solid var(--line);border-radius:99px;padding:2px 10px;font-size:12px;color:var(--ink2);white-space:nowrap;text-decoration:none}
/* the read-only information tags (frames / fps / seconds, "new chat"): a lighter fill, a visible border and the main text colour, so they stand off the card in both themes */
.tag:not(.ok):not(.bad):not(.warn){background:var(--tagbg);border-color:var(--tagline);color:var(--tagfg);font-weight:600}
.tag.ok,.chip.saved{background:var(--okbg);color:var(--okfg);border-color:transparent}.tag.bad,.chip.rejected{background:var(--badbg);color:var(--badfg);border-color:transparent}.tag.warn{background:var(--warnbg);color:var(--warnfg);border-color:transparent}
.files a:hover{color:var(--ink);background:var(--fill)}
.card{background:var(--card);border-radius:var(--r);padding:22px 24px;box-shadow:var(--shadow);border:0;position:relative;min-width:0}
.chead{display:flex;align-items:center;justify-content:space-between;gap:10px;margin-bottom:14px;flex-wrap:wrap}
.chead h3{margin:0;font-size:17px;font-weight:600;letter-spacing:-.015em}.chead .tags{display:flex;gap:6px;flex-wrap:wrap}
.mute{color:var(--mute)}.small{font-size:12.5px}
.empty.card{color:var(--mute)}.empty .pbtn{display:flex;margin-top:12px}
.anims{display:flex;flex-wrap:wrap;gap:18px;align-items:flex-start}
.anim{padding:16px 18px 18px;flex:none;width:min-content;max-width:100%}   /* the card is as wide as its media box (set from the native size x zoom); chips, pills and menus wrap inside it, never widen it */
.stage{background:var(--soft);border-radius:12px;padding:12px;margin-bottom:14px;display:flex;overflow-x:auto;overflow-y:hidden;min-width:0}
.mbox{position:relative}.mbox canvas.still{position:absolute;left:0;top:0;z-index:0}.mbox video{position:relative;z-index:1}
.stage .mbox{margin:0 auto}   /* centred when it fits; when even 1x is wider than the card the stage scrolls (a centred overflow would cut the left edge off) */
.stage.snug{padding-left:10px;padding-right:10px}.stage.pan .mbox{cursor:grab}.stage.drag,.stage.drag .mbox{cursor:grabbing;user-select:none}
.stage img,.stage video,.stage canvas{display:block;image-rendering:crisp-edges;image-rendering:pixelated;max-width:none}
.mbox{cursor:pointer}
/* playback row under the media: Play/Pause, speeds, one frame back / forward, frame readout; a fixed height, wraps in a narrow card */
.ctl{display:flex;flex-wrap:wrap;align-items:center;gap:4px;margin:-6px 0 8px;min-height:26px}
.ctl button{display:inline-flex;align-items:center;justify-content:center;min-width:26px;height:24px;border:0;border-radius:99px;padding:0 8px;font-size:12px;font-weight:500;cursor:pointer;color:var(--ink2);white-space:nowrap;
 background-color:var(--ctl);background-image:var(--lgsheen);box-shadow:var(--ctlsh);transition:background-color .2s var(--ease)}
.ctl button:hover{background-color:var(--ctlh)}.ctl button.on{background-color:var(--bluefill);background-image:none;color:#fff}
.ctl button svg{width:13px;height:13px}.ctl .ic.fill{width:12px;height:12px;fill:currentColor}.ctl .sp{display:inline-flex;gap:3px}
.ctl .rd{margin-left:auto;font-size:12px;color:var(--mute);font-variant-numeric:tabular-nums;white-space:nowrap}
.ctl.off{opacity:.45;pointer-events:none}
.spd{display:inline-flex;gap:2px;background:var(--fill);border-radius:99px;padding:2px}
.spd button{border:0;background:none;border-radius:99px;padding:4px 12px;font-size:12.5px;font-weight:500;color:var(--ink2);cursor:pointer;white-space:nowrap}.spd button.on{background:var(--seg);color:var(--ink);font-weight:600;box-shadow:var(--ctlsh)}
.anim .chead{margin-bottom:4px}.files{display:flex;flex-wrap:wrap;gap:6px;margin-top:10px}
/* a card's media box: the size of the version shown, the picked part or test centred in it */
.mbox{display:flex;align-items:center;justify-content:center;max-width:none;flex:none}
/* the Version and Part menus of a card: pills in a row under the title; a choice changes only their labels */
.picks{display:flex;flex-wrap:wrap;gap:6px;margin:6px 0 6px}
.fdone.on:not(#_){background:var(--bluefill);color:#fff;box-shadow:0 0 14px var(--glow)}.fdone[hidden]{display:none}
.vbtn{display:inline-flex;align-items:center;gap:6px;max-width:100%;border:0;border-radius:99px;padding:6px 11px 6px 13px;min-height:31px;font-size:13px;font-weight:500;cursor:pointer;color:var(--ink);white-space:nowrap;
 background-color:var(--ctl);background-image:var(--lgsheen);box-shadow:var(--ctlsh)}
.vbtn:hover{background-color:var(--ctlh)}.vbtn .k{color:color-mix(in srgb,var(--mute) 55%,var(--ink2))}.vbtn .v{overflow:hidden;text-overflow:ellipsis;max-width:180px}
.vbtn svg{width:14px;height:14px;stroke:var(--mute)}
.pickmenu .lab{font-size:11px;font-weight:600;letter-spacing:.04em;text-transform:uppercase;color:var(--mute);padding:6px 10px 2px}
.sect{font-size:12px;font-weight:600;letter-spacing:.04em;text-transform:uppercase;color:var(--mute);margin:28px 4px 10px;display:flex;gap:10px;align-items:center}
[data-file]:first-child>.sect{margin-top:4px}
.reqs{display:flex;flex-direction:column;gap:14px}
.req h3 .num{display:inline-grid;place-items:center;min-width:26px;height:26px;padding:0 6px;margin-right:10px;border-radius:8px;background:var(--fill);font-size:13.5px;font-variant-numeric:tabular-nums;color:var(--ink2)}
.req.done>*{opacity:.62}
.thumbs{display:flex;gap:12px;flex-wrap:wrap;margin:2px 0 14px}
.thumb{margin:0;width:max-content}.thumb .pic{position:relative;height:132px;border-radius:12px;overflow:hidden;background:var(--soft)}
.thumb img{height:132px;width:auto;display:block;image-rendering:pixelated}.thumb .ord{position:absolute;left:6px;top:6px;min-width:20px;height:20px;padding:0 5px;border-radius:99px;background:rgba(0,0,0,.6);color:#fff;font-size:11.5px;font-weight:600;display:grid;place-items:center}
.thumb figcaption{font-size:12px;color:var(--mute);margin-top:5px;max-width:160px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.thumb .miss{height:132px;width:100px;display:grid;place-items:center;color:var(--badfg);font-size:12px}
.actions{display:flex;gap:8px;align-items:center;flex-wrap:wrap}
.sent{margin-left:auto;display:inline-flex;align-items:center;gap:8px;font-size:12.5px;color:var(--ink2);cursor:pointer;user-select:none}
input[type=checkbox]{-webkit-appearance:none;appearance:none;flex:none;width:17px;height:17px;margin:0;border:0;border-radius:5px;background:var(--fill) center/12px no-repeat;box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--ink) 22%,transparent);cursor:pointer}
input[type=checkbox]:checked{background-color:var(--blue);box-shadow:none;background-image:var(--ic-check)}
.wfh{font-size:12px;font-weight:600;letter-spacing:.04em;text-transform:uppercase;color:var(--mute);margin:18px 0 8px}
.chips{display:flex;gap:6px;flex-wrap:wrap}
.chip i{font-style:normal;width:7px;height:7px;border-radius:50%;background:var(--mute)}
.chip.saved i{background:var(--okfg)}.chip.rejected i{background:var(--badfg)}.chip.redo{border-style:dashed}
details.fold{border-top:1px solid var(--line);margin-top:14px;padding-top:10px}
details.fold summary{cursor:pointer;font-size:13px;color:var(--ink2);list-style:none;display:flex;justify-content:space-between;border-radius:6px}
details.fold summary::-webkit-details-marker{display:none}details.fold summary::after{content:"";flex:none;align-self:center;width:14px;height:14px;background:var(--mute);-webkit-mask:var(--ic-plus) center/14px no-repeat;mask:var(--ic-plus) center/14px no-repeat}details.fold[open] summary::after{-webkit-mask-image:var(--ic-minus);mask-image:var(--ic-minus)}
details.fold pre{margin:10px 0 0;padding:14px 16px;background:var(--soft);border-radius:12px;white-space:pre-wrap;font:12.5px/1.5 ui-monospace,"Cascadia Mono",Consolas,monospace;color:var(--ink2);max-height:340px;overflow:auto;user-select:text}
#toasts{position:fixed;right:16px;top:calc(var(--hdr,52px) + 12px);z-index:300;display:flex;flex-direction:column;gap:8px;align-items:flex-end;pointer-events:none}
.toast{pointer-events:auto;max-width:420px;padding:9px 14px;border-radius:12px;font-size:13px;background:var(--pop);color:var(--ink);-webkit-backdrop-filter:blur(20px);backdrop-filter:blur(20px);
 box-shadow:0 0 0 1px var(--rim),0 8px 24px rgba(0,0,0,.3);border-left:3px solid var(--blue)}
.toast.ok{border-left-color:var(--green)}.toast.warn{border-left-color:var(--orange)}.toast.error{border-left-color:var(--red)}
.toast .mbtn{display:flex;margin-top:7px;padding:4px 12px;min-height:26px;font-size:12.5px;pointer-events:auto}.toast b{font-weight:600}.toast .sub{color:var(--ink2);font-size:12.5px;margin-top:2px}
.howto{color:var(--ink2);font-size:13px;margin:-8px 2px 18px}.howto b{color:var(--ink);font-weight:600}
kbd{font:11px ui-monospace,"SF Mono",Consolas,monospace;color:var(--mute);background:var(--fill);border:0;border-radius:5px;padding:2px 6px;white-space:nowrap}
/* the shapes of a screen change: a fixed layer under the page, cut to the scrolling area by the script; a shell
   draws a card's fill, rim and shadow while its outline morphs, with the old card's content held still inside */
#oa-shapes{position:fixed;left:0;top:0;width:0;height:0;z-index:-1;pointer-events:none;overflow:hidden;contain:strict}
.oa-layer{position:absolute;inset:0}
.oa-rim,.oa-shell{position:absolute;border-radius:var(--r)}.oa-rim{box-shadow:var(--shadow)}
.oa-shell{background:var(--card);overflow:hidden}
.oa-shell>.oa-old:not(#_){position:absolute;margin:0;box-shadow:none;background:none;pointer-events:none;clip-path:none;translate:none}
.oa-layer>.oa-old:not(#_){position:absolute;margin:0;pointer-events:none;box-sizing:border-box}
.oa-shelled:not(#_){box-shadow:none!important}
.oa-back:not(#_){background-color:var(--canvas)!important;position:relative}.oa-back.stay:not(#_){background-color:var(--card)!important;position:sticky}
/* Light theme (Settings > Look), Overarch's values: class "light" on <html>; dark stays the default */
:root.light{color-scheme:light;--canvas:#f5f5f7;--card:#fff;--ink:#1d1d1f;--ink2:#424245;--mute:#67676c;--line:rgba(60,60,67,.14);--soft:rgba(118,118,128,.10);--tagbg:#e3e3ec;--tagline:#8a8a99;--tagfg:var(--ink);--fill:rgba(118,118,128,.12);--seg:#fff;
 --blue:#2f5bff;--bluefill:#2f5bff;--green:#16a34a;--orange:#f59e2c;--red:#e5484d;--okbg:#e2f6e9;--okfg:#116d33;--badbg:#fde8e9;--badfg:#c62a30;--warnbg:#fff1dc;--warnfg:#a55704;
 --bar:rgba(245,245,247,.72);--pop:rgba(255,255,255,.78);--glow:rgba(47,91,255,.32);--rim:rgba(0,0,0,.06);
 --shadow:0 0 0 .5px rgba(0,0,0,.06),0 1px 2px rgba(0,0,0,.04),0 6px 20px rgba(0,0,0,.05);
 --lgf:rgba(255,255,255,.42);--lgb:blur(16px) saturate(180%);
 --lgsh:inset 0 1px 0 rgba(255,255,255,.95),inset 0 -1px 0 rgba(255,255,255,.45),inset 0 0 0 1px rgba(0,0,0,.06),inset 0 -12px 20px -14px rgba(255,255,255,.8);
 --lgsheen:linear-gradient(135deg,rgba(255,255,255,.5),rgba(255,255,255,.1) 40%,rgba(255,255,255,0) 62%,rgba(255,255,255,.25));
 --lgspot:rgba(255,255,255,.55);--lgdrop:0 8px 24px rgba(0,0,0,.12);
 --ctl:rgba(60,60,90,.085);--ctlh:rgba(60,60,90,.14);--ctlsh:inset 0 0 0 1px rgba(40,40,70,.2),inset 0 2px 0 -1px rgba(255,255,255,.75);
 --sb:rgba(20,20,40,.22);--sbh:rgba(20,20,40,.42);
 --menu:rgba(255,255,255,.8);--menuink:#1d1d1f;--menuact:rgba(0,0,0,.07);--menush:0 0 0 .5px rgba(0,0,0,.12),inset 0 1px 0 #fff,0 14px 40px rgba(0,0,0,.18)}
:root.light .chromebar{box-shadow:inset 0 1px 0 #fff,inset 0 -1px 0 rgba(0,0,0,.08)}
:root.light .iconbtn:hover{background-color:rgba(255,255,255,.7)}:root.light .tabs button:hover{background:rgba(0,0,0,.05)}
:root.light .tabs .lens{background:linear-gradient(180deg,#fff,rgba(255,255,255,.75));box-shadow:inset 0 1px 0 #fff,0 0 0 .5px rgba(0,0,0,.06),0 2px 8px rgba(0,0,0,.12)}
:root.light .toast{box-shadow:0 0 0 .5px rgba(0,0,0,.08),0 8px 24px rgba(0,0,0,.12)}
:root.light ::-webkit-scrollbar-thumb{box-shadow:none}
/* Reduce motion (Settings > Look), as Overarch's 95-motion.css */
html.oa-reduced *,html.oa-reduced *::before,html.oa-reduced *::after{animation:none!important;transition:none!important}
/* Settings rows Overarch draws: versions, backups, the diff, notes */
.note{color:var(--mute);font-size:13px;margin:0 0 12px}
.empty{color:var(--mute);padding:26px 4px}.card.empty{padding:22px 24px}
.oasver{display:flex;justify-content:space-between;align-items:center;gap:12px;padding:8px 0;border-top:1px solid var(--line);font-size:13px}
.oasver:first-child{border-top:0}.oasver .tag{margin-left:6px}.oasver .acts{display:flex;gap:8px;flex:none}
.oasver.gone b,.oasver.gone .tag{opacity:.5}
.oasbk{display:flex;justify-content:space-between;gap:12px;padding:6px 0;border-top:1px solid var(--line);font-size:13px}.oasbk:first-child{border-top:0}
.oasbk .pill,.slab .pill{padding:1px 8px;font-size:11.5px;margin-left:6px}
.oadiff{margin:0;font:12px/1.5 ui-monospace,"Cascadia Mono",Consolas,monospace;white-space:pre-wrap;overflow-wrap:anywhere;background:var(--soft);border-radius:10px;padding:10px 12px;user-select:text}
.oadiff .a{color:var(--okfg);background:var(--okbg);display:inline-block;width:100%}
.oadiff .d{color:var(--badfg);background:var(--badbg);display:inline-block;width:100%}
.oadiff .h{color:var(--mute)}
/* dialogs: Keystone's modal and confirm; while one opens or closes a veil of its own fades the page (oa-veil) */
.oamodal{position:fixed;inset:0;z-index:200;background:rgba(0,0,0,.55);-webkit-backdrop-filter:blur(6px);backdrop-filter:blur(6px);
 display:flex;align-items:flex-start;justify-content:center;padding:9vh 20px 20px;overflow:auto}
.oa-veil{position:fixed;inset:0;z-index:200;pointer-events:none;background:rgba(0,0,0,.55);-webkit-backdrop-filter:blur(6px);backdrop-filter:blur(6px)}
.oamodal.oa-veiled:not(#_){background:transparent;-webkit-backdrop-filter:none;backdrop-filter:none}
.oa-foldout{position:fixed;inset:0;z-index:200;pointer-events:none;display:block}
.oampanel{width:min(560px,100%);max-height:82vh;display:flex;flex-direction:column}
.oampanel.wide{width:min(1000px,100%)}
.oambody{overflow:auto;min-height:0;outline:0;margin:-6px;padding:6px}   /* 6 px of room, so that the ring round a blue button is not cut */
.oaq{margin:0 0 18px;font-size:14.5px;line-height:1.5;white-space:pre-wrap}
.oabtns{display:flex;justify-content:flex-end;gap:8px;margin-top:6px}
/* the beta build says so next to the name in the title bar */
html[data-beta] :is(#wtitle,.brand)>span::after{content:"Beta";margin-left:8px;padding:1px 7px;border-radius:99px;font-size:11px;font-weight:600;color:var(--ink);background:var(--fill);box-shadow:inset 0 0 0 1px var(--rim)}
@media (prefers-reduced-transparency:reduce){:is(.chromebar,.tabs,.pill,.lights,.toast){-webkit-backdrop-filter:none!important;backdrop-filter:none!important;background:var(--card)!important}.oamenu{-webkit-backdrop-filter:none!important;backdrop-filter:none!important;background:var(--card)!important;color:var(--ink)}}
@media (prefers-reduced-motion:reduce){*{transition:none!important;animation:none!important}}
/*__MORE_CSS__*/
</style></head><body>
<script>window.__errs=[];
/* what goes wrong in the page is written into .pixelhub/app.log, each thing once; after NOTES different ones a last line says that it stopped */
const oaNoted=new Set(),NOTES=60;
function oaNote(what,e){const t=what+': '+(e&&e.name?e.name+': '+e.message:String(e))+(e&&e.stack?' | '+e.stack.split('\n').slice(1,4).join(' ').replace(/https?:\/\/[^\/]+/g,''):'');console.error(t);
 if(oaNoted.has(t)||oaNoted.size>NOTES)return;oaNoted.add(t);
 const text=oaNoted.size>NOTES?`stopped writing: ${NOTES} different errors since this page opened. Further ones are not in this log. The next was: ${t}`:t;
 fetch('/api/note',{method:'POST',headers:{'X-Hub':'1','Content-Type':'application/json'},body:JSON.stringify({text:text.slice(0,1500)})}).catch(x=>console.error(x))}
/* a video that is paused or taken away while it starts ends its play() with an AbortError */
function oaPlay(v){v.play().catch(e=>{if(e.name!=='AbortError')oaNote('video '+v.currentSrc.replace(/^.*\/f\//,''),e)})}
addEventListener('error',e=>{const m=String(e.message||e);__errs.push(m);oaNote('page error',e.error||m)});addEventListener('unhandledrejection',e=>{const m=String(e.reason&&e.reason.message||e.reason);__errs.push(m);oaNote('page error',e.reason)});
if(window.pywebview||/[?&]chrome=1/.test(location.search))document.body.classList.add('chrome')</script>
<div class="chromebar" id="chromebar">
 <div class="tbar" id="tbar"><button id="wfull" class="iconbtn fsbtn" title="Full screen (F11)" aria-label="Full screen" tabindex="-1"><svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path class="ex" d="M8 3H5a2 2 0 0 0-2 2v3m18 0V5a2 2 0 0 0-2-2h-3M3 16v3a2 2 0 0 0 2 2h3m8 0h3a2 2 0 0 0 2-2v-3"/><path class="co" d="M8 3v3a2 2 0 0 1-2 2H3m18 0h-3a2 2 0 0 1-2-2V3M3 16h3a2 2 0 0 1 2 2v3m8 0v-3a2 2 0 0 1 2-2h3"/></svg></button><div class="lights">
  <button id="wmin" class="m" title="Minimize" tabindex="-1"><svg viewBox="0 0 8 8"><path d="M1.3 4h5.4"/></svg></button>
  <button id="wzoom" class="z" title="Maximize" tabindex="-1"><svg viewBox="0 0 8 8"><path class="f" d="M2 2h3.2L2 5.2zM6 6H2.8L6 2.8z"/></svg></button>
  <button id="wclose" class="c" title="Close" tabindex="-1"><svg viewBox="0 0 8 8"><path d="M1.6 1.6l4.8 4.8M6.4 1.6L1.6 6.4"/></svg></button></div>
  <div class="wtitle" id="wtitle">__TITLE__<span></span></div></div>
 <header class="top">
  <div class="tleft"><div class="brand">__TITLE__<span></span></div><span class="pill" id="proj" title="The project folder Easel shows"></span></div>
  <nav class="tabs" id="tabs"><i class="lens"></i>
   <button class="charbtn" id="charbtn" hidden aria-haspopup="menu" aria-expanded="false" title="Show one character, or all of them"><svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 3h5a1 1 0 0 1 1 1v5a1 1 0 0 1 -1 1h-5a1 1 0 0 1 -1 -1v-5a1 1 0 0 1 1 -1z"/><path d="M15 3h5a1 1 0 0 1 1 1v5a1 1 0 0 1 -1 1h-5a1 1 0 0 1 -1 -1v-5a1 1 0 0 1 1 -1z"/><path d="M15 14h5a1 1 0 0 1 1 1v5a1 1 0 0 1 -1 1h-5a1 1 0 0 1 -1 -1v-5a1 1 0 0 1 1 -1z"/><path d="M4 14h5a1 1 0 0 1 1 1v5a1 1 0 0 1 -1 1h-5a1 1 0 0 1 -1 -1v-5a1 1 0 0 1 1 -1z"/></svg><span id="charlab">All animations</span><svg class="ic chev" viewBox="0 0 24 24" aria-hidden="true"><path d="m7 15l5 5l5-5M7 9l5-5l5 5"/></svg></button><i class="sep" id="charsep" hidden></i>
   <button data-v="anims">Animations<span class="n" id="na"></span></button><button data-v="tests" title="Tests: lab folders and exports of single parts">Testing<span class="n" id="nt"></span></button><button data-v="reqs">Gemini requests<span class="n" id="nr"></span></button><button data-v="fixes">Fixes<span class="n" id="nf"></span></button><button data-v="draw" title="New drawings, and copies of animations to change (Alt+6)">Draw</button></nav>
  <div class="tright"><button class="iconbtn" id="oagear" title="Settings" aria-pressed="false"><svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M9.671 4.136a2.34 2.34 0 0 1 4.659 0a2.34 2.34 0 0 0 3.319 1.915a2.34 2.34 0 0 1 2.33 4.033a2.34 2.34 0 0 0 0 3.831a2.34 2.34 0 0 1-2.33 4.033a2.34 2.34 0 0 0-3.319 1.915a2.34 2.34 0 0 1-4.659 0a2.34 2.34 0 0 0-3.32-1.915a2.34 2.34 0 0 1-2.33-4.033a2.34 2.34 0 0 0 0-3.831A2.34 2.34 0 0 1 6.35 6.051a2.34 2.34 0 0 0 3.319-1.915"/><path d="M9 12a3 3 0 1 0 6 0a3 3 0 1 0-6 0"/></svg></button></div>
 </header></div>
<div class="rz n" data-rz="n"></div><div class="rz nw" data-rz="nw"></div><div class="rz ne" data-rz="ne"></div>
<div class="scroller" id="scroller"><main class="shell">
 <section class="view" id="v-anims">
  <div class="ctrls stay"><span class="cmp">Zoom</span><div class="seg2" id="zoom"><i class="lens"></i></div></div>
  <div class="titlerow"><h1>Animations</h1><button class="iconbtn" id="refresh" aria-label="Refresh" title="Read the folders again (F5). The app also does this by itself when a file changes."><svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M21 12a9 9 0 1 1-9-9c2.52 0 4.93 1 6.74 2.74L21 8"/><path d="M21 3v5h-5"/></svg></button><span class="cmp" id="acmp"></span><span class="cmp" id="upd"></span></div>
  <div class="anims" id="alist"></div>
 </section>
 <section class="view" id="v-tests">
  <div class="ctrls stay"><span class="cmp">Zoom</span><div class="seg2" id="tzoom"><i class="lens"></i></div></div>
  <div class="titlerow"><h1>Testing</h1><span class="cmp" id="tcmp"></span></div>
  <div id="tlist"></div>
 </section>
 <section class="view" id="v-reqs">
  <div class="titlerow"><h1>Gemini requests</h1><span class="cmp" id="rcmp"></span>
   <nav class="tabs sub" id="subtabs" hidden aria-label="Requests by animation"><i class="lens"></i></nav>
   <div class="ctrls"><div class="seg2" id="rfilter"><i class="lens"></i><button data-f="todo">To do</button><button data-f="all">All</button></div></div></div>
  <p class="howto">Per request: <b>Copy all images</b>, click in Gemini's message box, <kbd>Ctrl</kbd>+<kbd>V</kbd> and wait for the thumbnails.
   Then <b>Copy prompt</b>, <kbd>Ctrl</kbd>+<kbd>V</kbd>, send. Download Gemini's images in order.<span class="todrop" hidden> Then drop them on the card.</span></p>
  <div id="rlist"></div>
 </section>
 <section class="view" id="v-fixes">
  <div class="titlerow"><h1>Fixes</h1><span class="cmp" id="fcmp"></span><button class="pbtn fdone" id="fdone" type="button" hidden aria-pressed="false">Done (0)</button></div>
  <p class="howto">Per request: <b>Copy all images</b>, click in Gemini's message box, <kbd>Ctrl</kbd>+<kbd>V</kbd> and wait for the thumbnails.
   Then <b>Copy prompt</b>, <kbd>Ctrl</kbd>+<kbd>V</kbd>, send. Download Gemini's images in order.<span class="todrop" hidden> Then drop them on the card.</span></p>
  <div class="reqs" id="flist"></div>
 </section>
 <section class="view" id="v-draw"></section>
 <section class="view" id="v-set">
  <div class="titlerow"><h1>Settings</h1></div>
  <div class="setgrid">
   <section class="card"><div class="chead"><h3>Look</h3></div>
    <div class="srow"><div><div class="slab">Theme</div><div class="mute shint" id="sThemeHint">Dark is the default.</div></div>
     <div class="sctl"><div class="seg2" id="sTheme"><i class="lens"></i><button data-t="dark">Dark</button><button data-t="light">Light</button></div></div></div>
    <div class="srow"><div><div class="slab">Reduce motion</div><div class="mute shint">Cards and views change at once instead of morphing.</div></div>
     <div class="sctl"><button class="gsw2" id="sMotion" role="switch" title="Reduce motion, on or off"></button></div></div></section>
   <section class="card"><div class="chead"><h3>Updates</h3></div>
    <div class="srow"><div><div class="slab">Update by itself</div><div class="mute shint">New animations, requests and saved results show up within about two seconds of their files changing. Off: press Refresh or F5.</div></div>
     <div class="sctl"><button class="gsw2" id="sAuto" role="switch" title="Update by itself, on or off"></button></div></div>
    <div class="srow"><div><div class="slab">Say what changed</div><div class="mute shint">A short note in the corner names the animation or request that came in.</div></div>
     <div class="sctl"><button class="gsw2" id="sNote" role="switch" title="Notes about what changed, on or off"></button></div></div></section>
   <section class="card" id="bcard" hidden><div class="chead"><h3>Beta build</h3></div><div id="brows"></div></section>
   <section class="card wide" id="vcard" hidden><div class="chead"><h3>Older versions</h3><span class="cmp" id="vcmp"></span></div>
    <p class="note">The app's code is saved each time it opens changed. Restoring is safe: the code it replaces is kept as a version too.
     Only the app changes: drawings, animations and prompts stay. If a version cannot start, the newest one that opened fine starts instead.</p>
    <div id="vrows"></div></section>
   <section class="card wide" id="kcard" hidden><div class="chead"><h3>Backups</h3><span class="cmp" id="kcmp"></span></div>
    <p class="note" id="knote"></p><div id="krows"></div>
    <div style="margin-top:12px"><button class="pbtn" id="sBackup">Back up now</button></div></section>
  </div>
 </section>
</main></div>
<div id="toasts" aria-live="polite"></div>
<script>
/* motion constants, as Overarch's page/95-motion.js: one curve, one duration, closings shorter, 40 px of travel */
const EASE='cubic-bezier(.35,0,.15,1)',T={fast:160,small:220,mid:280,exit:220,warp:440,cap:480,fade:120},TRAVEL=40,MAXP=16;
const QS=new URLSearchParams(location.search),HOLD=+QS.get('hold')||0,FORCE=HOLD>0||QS.get('motion')==='full';   /* test hooks */
const RMQ=matchMedia('(prefers-reduced-motion: reduce)'),SET={auto:true,note:true,reduce:false,theme:'dark'},off=()=>!FORCE&&(document.hidden||RMQ.matches||SET.reduce);   /* SET: the Settings view */
const BOOT=/*__SETTINGS__*/null;let ENV=BOOT?BOOT.env_theme:'';   /* the server puts the settings here (dress) */
const ampm=s=>String(s==null?'':s).replace(/(^|[ T])([01]\d|2[0-3]):([0-5]\d)(?![\d:])/g,(m,a,H,M)=>a+(H%12||12)+':'+M+(H<12?' AM':' PM'));   /* times are kept as 24-hour text and shown as 1:07 PM */
const $=s=>document.querySelector(s);
function h(t,a,...c){const e=document.createElement(t);for(const k in a||{}){const v=a[k];if(v==null||v===false)continue;if(k==='class')e.className=v;else if(k.startsWith('on'))e[k]=v;else e.setAttribute(k,v)}
 for(const x of c.flat())if(x!=null&&x!==false)e.append(x.nodeType?x:document.createTextNode(x));return e}
async function api(p,body){let r;try{r=await fetch(p,{method:body===undefined?'GET':'POST',headers:{'X-Hub':'1','Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)})}catch(x){const e=Error('Easel does not answer. Open it again.');e.gone=true;throw e}
 const j=await r.json().catch(()=>({}));if(!r.ok)throw Object.assign(new Error(j.error||('HTTP '+r.status)),{folder:j.folder===true});return j}
/* Lucide (https://lucide.dev, ISC License, Copyright (c) Lucide Icons and Contributors; some shapes from Feather,
   MIT License, Copyright (c) Cole Bemis), unchanged shapes on a 24 x 24 field (as the suite's kit; --ic-* in the style sheet and the icons in the page's own markup too) */
const ICONS={play:["M5 5a2 2 0 0 1 3.008-1.728l11.997 6.998a2 2 0 0 1 .003 3.458l-12 7A2 2 0 0 1 5 19z"],
 pause:["M15 3h3a1 1 0 0 1 1 1v16a1 1 0 0 1 -1 1h-3a1 1 0 0 1 -1 -1v-16a1 1 0 0 1 1 -1z", "M6 3h3a1 1 0 0 1 1 1v16a1 1 0 0 1 -1 1h-3a1 1 0 0 1 -1 -1v-16a1 1 0 0 1 1 -1z"],
 updown:["m7 15l5 5l5-5M7 9l5-5l5 5"],
 back:["m15 18l-6-6l6-6"],
 next:["m9 18l6-6l-6-6"],
 more:["M11 12a1 1 0 1 0 2 0a1 1 0 1 0-2 0", "M18 12a1 1 0 1 0 2 0a1 1 0 1 0-2 0", "M4 12a1 1 0 1 0 2 0a1 1 0 1 0-2 0"],
 plus:["M5 12h14m-7-7v14"],
 minus:["M5 12h14"],
 left:["m12 19l-7-7l7-7m7 7H5"],
 right:["M5 12h14m-7-7l7 7l-7 7"],
 both:["m18 8l4 4l-4 4", "M2 12h20", "m6 8l-4 4l4 4"],
 check:["M20 6L9 17l-5-5"]},
 ic=(n,cls)=>`<svg class="ic${cls?' '+cls:''}" viewBox="0 0 24 24" aria-hidden="true">${ICONS[n].map(d=>`<path d="${d}"/>`).join('')}</svg>`,
 PLAYSVG=ic('play','fill'),PAUSESVG=ic('pause','fill'),CHEV=ic('updown');   /* CHEV: the arrow of a control that opens a menu; folding uses --ic-plus and --ic-minus */
/* a button's icon as a node: before its text, if it has one */
const icon=n=>{const t=document.createElement('template');t.innerHTML=ic(n);return t.content.firstChild};
/* the page's own choices: in the app's window kept by the app (easelwin/kept.py, .pixelhub/page.json), in a browser by the browser */
const store=window.EaselStore||{get:(k,d)=>{try{const v=localStorage.getItem('pah-'+k);return v==null?d:v}catch(e){oaNote('choices not read',e);return d}},set:(k,v)=>{try{localStorage.setItem('pah-'+k,v)}catch(e){oaNote('choices not kept',e)}}};
/* Overarch's applySettings: theme and reduce motion as classes on <html> (the server sets them too, before the first paint) */
function applySettings(st){if(!st)return;SET.theme=st.theme;SET.auto=!!st.auto_update;SET.note=!!st.change_notes;SET.reduce=!!st.reduce_motion;
 document.documentElement.classList.toggle('light',(ENV||st.theme)==='light');document.documentElement.classList.toggle('oa-reduced',SET.reduce);syncVideos()}
applySettings(BOOT&&BOOT.settings);
const px=v=>(Math.round(v*100)/100)+'px';
function run(el,kf,dur,fill){return el.animate(kf,{duration:Math.min(T.cap,dur||T.warp),easing:EASE,fill:fill||'backwards'})}

/* ---- a change of the screen: shapes that merge, divide and morph in place (ported from Overarch's page/95-motion.js) ----
   One clock, one curve, one duration for every shape of a change. A group of cards side by side (a row) opens out of the
   shape it replaces as one joined shape and divides into its cards sideways after JOIN, the seams fanning out from the
   row's middle; a row that leaves closes its seams until LEAVEJ and merges into the near edge of the nearest new shape;
   a shape with nothing to come from buds out of its neighbour's edge (edgeLine). Content never rides more than TRAVEL px
   (and never sideways on a screen change); old content shows below a line that runs down its shape, the new above it.
   Layers, bottom to top: old loose text, leaving rims, leaving fills (with their old content), rims, fills (with the old
   content of the cards they become), then the page: so old text is never drawn over a new panel. A rim (the card's
   shadow) and a fill (its colour) are the card's own look, so nothing changes brightness at the hand-over. */
const clampv=(v,lo,hi)=>Math.max(lo,Math.min(hi,v));
/* Overarch core, as in 95-motion.js: */
const centre=r=>[r.left+r.width/2,r.top+Math.min(r.height,400)/2];
function pull(F,G,cap){if(!F||!G)return F;cap=cap==null?TRAVEL:cap;
 const fit=(f,fw,g,gw)=>{const lo=g-cap,hi=g+gw+cap;return fw>=hi-lo?g+gw/2-fw/2:Math.min(Math.max(f,lo),hi-fw)};
 return{left:+fit(F.left,F.width,G.left,G.width).toFixed(2),top:+fit(F.top,F.height,G.top,G.height).toFixed(2),width:F.width,height:F.height}}
function inCol(F,col){if(!F||!col)return F;const W=Math.max(1,col.right-col.left),w=Math.min(F.width,W),l=clampv(F.left+(F.width-w)/2,col.left,col.right-w);
 return{left:+l.toFixed(2),top:F.top,width:+w.toFixed(2),height:F.height}}
const MAXG=8;
const unionOf=rs=>{let l=1e9,t=1e9,r=-1e9,b=-1e9;for(const q of rs){l=Math.min(l,q.left);t=Math.min(t,q.top);r=Math.max(r,q.left+q.width);b=Math.max(b,q.top+q.height)}return{left:l,top:t,width:Math.max(0,r-l),height:Math.max(0,b-t)}};
const lerpR=(A,B,p)=>({left:A.left+(B.left-A.left)*p,top:A.top+(B.top-A.top)*p,width:A.width+(B.width-A.width)*p,height:A.height+(B.height-A.height)*p});
const mapTo=(u,U,F)=>({left:F.left+(u.left-U.left)/Math.max(1,U.width)*F.width,top:F.top+(u.top-U.top)/Math.max(1,U.height)*F.height,width:u.width/Math.max(1,U.width)*F.width,height:u.height/Math.max(1,U.height)*F.height});
function groupsOf(list){const gs=[];
 list.forEach((a,i)=>{const g=gs[gs.length-1];if(g&&g.last===i-1&&Math.abs(g.top-a.r.top)<=6&&Math.abs(g.h-a.r.height)<=Math.max(24,.3*g.h))g.m.push(i),g.last=i;else gs.push({m:[i],top:a.r.top,h:a.r.height,last:i})});
 while(gs.length>MAXG){let best=0,bc=1e18;for(let k=0;k+1<gs.length;k++){const c=gs[k].m.length+gs[k+1].m.length;if(c<bc){bc=c;best=k}}const b=gs.splice(best+1,1)[0];gs[best].m.push(...b.m);gs[best].last=b.last}
 for(const g of gs){g.r=unionOf(g.m.map(i=>list[i].r));const ks=g.m.map(i=>list[i].key);g.key=ks.every(k=>k!=null)?ks.join("+"):null}return gs}
function closeGaps(rs){return rs.map((a,i)=>{const ar=a.left+a.width,ab=a.top+a.height;let l=a.left,t=a.top,r=ar,b=ab;
 rs.forEach((q,j)=>{if(j===i)return;const qr=q.left+q.width,qb=q.top+q.height,vo=Math.min(ab,qb)-Math.max(a.top,q.top)>0,ho=Math.min(ar,qr)-Math.max(a.left,q.left)>0;
  if(vo){if(qr<=a.left+.5&&a.left-qr<48)l=Math.min(l,(qr+a.left)/2);if(q.left>=ar-.5&&q.left-ar<48)r=Math.max(r,(q.left+ar)/2)}
  if(ho){if(qb<=a.top+.5&&a.top-qb<48)t=Math.min(t,(qb+a.top)/2);if(q.top>=ab-.5&&q.top-ab<48)b=Math.max(b,(q.top+ab)/2)}});
 return{left:l,top:t,width:r-l,height:b-t}})}
const BUD=.65;
function edgeLine(o,N,col){const L=edgeLine_(o,N,col);if(!L)return L;
 if(L.height<.5&&L.width>1){const w=L.width*BUD;return{left:+(L.left+(L.width-w)/2).toFixed(2),top:L.top,width:+w.toFixed(2),height:0}}
 if(L.width<.5&&L.height>1){const h=L.height*BUD;return{left:L.left,top:+(L.top+(L.height-h)/2).toFixed(2),width:0,height:+h.toFixed(2)}}return L}
function edgeLine_(o,N,col){let flat=o.height<=o.width;if(!N)return inCol(flat?{left:o.left,top:o.top,width:o.width,height:0}:{left:o.left,top:o.top,width:0,height:o.height},col);
 const cx=N.left+N.width/2-(o.left+o.width/2),cy=N.top+N.height/2-(o.top+o.height/2);
 {const vo=Math.min(o.top+o.height,N.top+N.height)-Math.max(o.top,N.top),ho=Math.min(o.left+o.width,N.left+N.width)-Math.max(o.left,N.left);
  flat=!(vo>0&&ho<=0?true:ho>0&&vo<=0?false:Math.abs(cx)/Math.max(1,o.width)>Math.abs(cy)/Math.max(1,o.height))}
 if(flat){const into=N.top<o.top+o.height&&N.top+N.height>o.top,y=into?clampv(N.top+N.height/2,o.top,o.top+o.height):clampv(cy>0?N.top:N.top+N.height,o.top-TRAVEL,o.top+o.height+TRAVEL);
  return inCol({left:o.left,top:+y.toFixed(2),width:o.width,height:0},col)}
 const into=N.left<o.left+o.width&&N.left+N.width>o.left,x=into?clampv(N.left+N.width/2,o.left,o.left+o.width):clampv(cx>0?N.left:N.left+N.width,o.left-TRAVEL,o.left+o.width+TRAVEL);
 return inCol({left:+x.toFixed(2),top:o.top,width:0,height:o.height},col)}
function sideMap(ot,nt){const take=nt.map((q,k)=>{let best=-1,bo=0;ot.forEach((r,j)=>{const ov=Math.min(r.left+r.width,q.left+q.width)-Math.max(r.left,q.left);if(ov>bo+.5){bo=ov;best=j}});
  return best>=0?best:Math.min(ot.length-1,Math.floor((k+.5)*ot.length/Math.max(1,nt.length)))});
 const from=nt.map(()=>null);let splits=0;
 ot.forEach((r,j)=>{const ks=nt.map((q,k)=>k).filter(k=>take[k]===j).sort((a,b)=>nt[a].left-nt[b].left);if(ks.length>1)splits++;const W=ks.reduce((a,k)=>a+nt[k].width,0)||1;let x=r.left;
  for(const k of ks){const w=r.width*nt[k].width/W;from[k]={left:x,top:r.top,width:w,height:r.height};x+=w}});
 return{from,take,free:ot.map((r,j)=>j).filter(j=>!take.includes(j)),splits}}
const exOf=(F,G)=>{const ex=(c0,w0,c1,w1)=>{const d=c0-c1,k=Math.abs(w0-w1)/2;return Math.sign(d)*Math.max(0,Math.abs(d)-k)};
 return{dx:ex(F.left+F.width/2,F.width,G.left+G.width/2,G.width),dy:ex(F.top+F.height/2,F.height,G.top+G.height/2,G.height)}};
function rideOf(F,G){const{dx,dy}=exOf(F,G),k=Math.min(1,TRAVEL/Math.max(1e-9,Math.hypot(dx,dy)));return{dx:+(dx*k).toFixed(2),dy:+(dy*k).toFixed(2)}}
const nearestTo=(r,rs,skip)=>{let k=-1,bd=1e18;const[a,b]=centre(r);rs.forEach((q,i)=>{if(i===skip||!q)return;const[c,d]=centre(q),dd=(a-c)**2+(b-d)**2;if(dd<bd){bd=dd;k=i}});return k};
const JOIN=.55,LEAVEJ=.81,FAN=36;
const fanX=(x,U,c)=>{const M=U.left+U.width/2,h=U.width/2,a=Math.abs(x-M);return x-Math.sign(x-M)*Math.max(0,Math.min(c==null?FAN:c,a/2,(h-a)/2))};
const fanR=(r,U,c)=>{const l=fanX(r.left,U,c),q=fanX(r.left+r.width,U,c);return{left:l,top:r.top,width:Math.max(0,q-l),height:r.height}};
function pillFrames(x0,w0,x1,w1,y){y=y||0;const f=(x,w)=>({transform:`translate(${+x.toFixed(1)}px,${y}px)`,width:`${+w.toFixed(1)}px`});
 const right=x1>x0,l0=x0,r0=x0+w0,l1=x1,r1=x1+w1;
 const lm=right?l0+(l1-l0)*.38:l0+(l1-l0)*.72,rm=right?r0+(r1-r0)*.72:r0+(r1-r0)*.38;
 return[f(x0,w0),Object.assign(f(lm,Math.max(4,rm-lm)),{offset:.45}),f(x1,w1)]}
/* Easel's side: a whole shape's move capped at TRAVEL (pull caps each axis; this caps the diagonal too) */
/* an old shape a new one can come from: its move (not its change of size) is at most TRAVEL; a longer trip is a
   morph at the destination (Overarch's rule 1): the new spot buds, the old spot merges away. Never a jump */
const near=(F,G)=>{const{dx,dy}=exOf(F,G);return Math.hypot(dx,dy)<=TRAVEL+.5?F:null};

const SH=h('div',{id:'oa-shapes','aria-hidden':'true'});document.body.prepend(SH);
const RAD=16,R=r=>({left:r.left,top:r.top,width:r.width,height:r.height});
const ov=(a,b)=>Math.max(0,Math.min(a.left+a.width,b.left+b.width)-Math.max(a.left,b.left))*Math.max(0,Math.min(a.top+a.height,b.top+b.height)-Math.max(a.top,b.top));
const grow=(r,d)=>({left:r.left-d,top:r.top-d,width:r.width+2*d,height:r.height+2*d});
const sameR=(a,b)=>Math.abs(a.left-b.left)<.5&&Math.abs(a.top-b.top)<.5&&Math.abs(a.width-b.width)<.5&&Math.abs(a.height-b.height)<.5;
let MO=null;
function stopMorph(){const m=MO;if(!m)return;MO=null;clearTimeout(m.wd);m.clean.forEach(f=>{try{f()}catch(e){oaNote('end of a morph',e)}});m.anims.forEach(a=>a.cancel())}
/* where a card is drawn now: its shape while a change runs (a new change continues from there) */
const drawn=el=>{const s=MO&&MO.shellOf.get(el);return R((s||el).getBoundingClientRect())};
function pieces(){const S=$('#scroller').getBoundingClientRect(),out=[];
 for(const el of document.querySelectorAll('.view.on .card')){const r=drawn(el);if(!r.width||r.top+r.height<S.top-TRAVEL||r.top>S.bottom+TRAVEL)continue;out.push({el,r});if(out.length>=MAXP)break}return out}
const LOOSE='.view.on :is(.titlerow>h1,.titlerow>.cmp,.titlerow>.iconbtn,.ctrls,.howto,.sect)';
function loose(){const S=$('#scroller').getBoundingClientRect(),out=[];
 for(const el of document.querySelectorAll(LOOSE)){const r=R(el.getBoundingClientRect());if(!r.width||!r.height||r.top+r.height<S.top||r.top>S.bottom)continue;out.push({el,r,t:el.textContent})}return out}
/* corner radii [tl,tr,br,bl]: a side joined to a neighbour has square corners (k = 0) that round off as it divides */
function radOf(inn,k){const a=RAD*k;return[inn.l||inn.t?a:RAD,inn.r||inn.t?a:RAD,inn.r||inn.b?a:RAD,inn.l||inn.b?a:RAD]}
const innerOf=(u,U)=>({l:u.left>U.left+.5,t:u.top>U.top+.5,r:u.left+u.width<U.left+U.width-.5,b:u.top+u.height<U.top+U.height-.5});
const ALLR=[RAD,RAD,RAD,RAD],P2=[0,1],PN=[...new Set([0,.1,.2,.3,.4,.5,JOIN,.6,.7,.8,LEAVEJ,.9,1])].sort((a,b)=>a-b);
function morph(change,o){o=o||{};
 if(off()){stopMorph();lateNow();change();return}
 const sc=$('#scroller'),before=o.from||pieces(),lb=o.from?[]:loose(),h0=document.querySelector('.view.on h1'),t0=h0&&!o.from?h0.textContent:null;
 for(const x of lb)x.c=x.el.cloneNode(true);
 if(o.screen&&!LATE.length){const v=$('.view.on');if(v)VH[v.id]=v.offsetHeight}
 stopMorph();lateNow();
 change();
 const after=pieces(),la=loose(),S=sc.getBoundingClientRect(),D=o.duration||T.warp;
 /* old shapes as they were seen: cut to the scrolling area (the shapes layer is), so nothing jumps at the click */
 const seen=r=>{const l=Math.max(r.left,S.left),t=Math.max(r.top,S.top),q=Math.min(r.left+r.width,S.right),b=Math.min(r.top+r.height,S.bottom);return{left:l,top:t,width:q-l,height:b-t}};
 const olds0=before.map(b=>({el:b.el,r:seen(b.r),full:b.r})).filter(b=>b.r.width>1&&b.r.height>1);
 const m=MO={anims:[],clean:[],st:sc.scrollTop,shellOf:new Map()};
 Object.assign(SH.style,{left:px(S.left),top:px(S.top),width:px(sc.clientWidth),height:px(S.height)});
 const go=(el,kf)=>{const a=el.animate(kf,{duration:D,easing:EASE,fill:'both'});m.anims.push(a);return a};
 const L=[0,1,2,3,4].map(()=>{const d=h('div',{class:'oa-layer'});SH.append(d);return d});m.clean.push(()=>L.forEach(d=>d.remove()));
 const box=r=>({left:px(r.left-S.left),top:px(r.top-S.top),width:px(Math.max(0,r.width)),height:px(Math.max(0,r.height))});
 const vr=($('.view.on')||sc).getBoundingClientRect(),col={left:vr.left,right:vr.right},lockX=!!o.screen;
 const clone=el=>{const c=el.cloneNode(true);stillify(el,c);c.classList.add('oa-old');c.classList.remove('oa-shelled','oa-back');c.inert=true;c.removeAttribute('data-key');c.removeAttribute('id');return c};
 let budget=40;   /* old-content copies at most */
 /* one shape: at(p) = its outline and corners at progress p along EASE; n = the card it becomes (its content rides at
    most TRAVEL and shows inside the outline, above the line when old content shows below it); olds = old content */
 function shape(at,P,{n,olds,leave,g,ride}){
  const fs=P.map(p=>Object.assign({p},at(p))),rim=h('div',{class:'oa-rim'}),fill=h('div',{class:'oa-shell'+(leave?' oa-leave':'')});
  if(g!=null)fill.dataset.g=g;
  const kf=fs.map(s=>Object.assign(box(s.r),{borderRadius:s.rad.map(px).join(' '),offset:s.p}));
  go(rim,kf);go(fill,kf.map(k=>Object.assign({},k)));(leave?L[1]:L[3]).append(rim);(leave?L[2]:L[4]).append(fill);
  const wipe=!!(olds&&olds.length),line=s=>s.r.top+s.r.height*s.p;
  for(const b0 of olds||[]){if(budget--<=0)break;const b={el:b0.el,r:b0.full||b0.r},c=clone(b.el);c.style.width=px(b.r.width);c.style.height=px(b.r.height);fill.append(c);
   go(c,fs.map(s=>({left:px(b.r.left-s.r.left),top:px(b.r.top-s.r.top),clipPath:leave?'none':`inset(${px(Math.max(0,line(s)-b.r.top))} 0px 0px 0px)`,offset:s.p})))}
  if(n){const Z=n.r,d=ride?{dx:lockX?0:ride.dx,dy:ride.dy}:{dx:0,dy:0};fill._oaPiece=n.el;m.shellOf.set(n.el,fill);n.el.classList.add('oa-shelled');
   go(n.el,fs.map(s=>{const k=1-s.p,dx=d.dx*k,dy=d.dy*k,l=Z.left+dx,t=Z.top+dy,bot=wipe?line(s):s.r.top+s.r.height,[a,b,c,e]=s.rad;
    return{translate:`${px(dx)} ${px(dy)}`,clipPath:`inset(${px(s.r.top-t)} ${px(l+Z.width-s.r.left-s.r.width)} ${px(t+Z.height-bot)} ${px(s.r.left-l)} round ${px(a)} ${px(b)} ${px(wipe?c*s.p:c)} ${px(wipe?e*s.p:e)})`,offset:s.p}}))}
  m.clean.push(()=>{if(n)n.el.classList.remove('oa-shelled')});return fill}
 const simple=(F,Z)=>p=>({r:lerpR(F,Z,p),rad:ALLR});
 /* a new row out of one shape F: joined (gaps closed, inner corners square) until JOIN, then it divides, seams fanning */
 function joinedNew(F,G,Zs){const C=closeGaps(Zs);return Zs.map((Z,k)=>{const inn=innerOf(Z,G);
  return p=>{const U=lerpR(F,G,p);if(p<=JOIN)return{r:mapTo(C[k],G,U),rad:radOf(inn,0)};const q=(p-JOIN)/(1-JOIN);
   return{r:fanR(lerpR(mapTo(C[k],G,U),mapTo(Z,G,U),q),U,FAN*4*q*(1-q)),rad:radOf(inn,q)}}})}
 /* a leaving row: its seams close until LEAVEJ, then it merges into the line Ln as one */
 function joinedLeave(Os,Ln){const U=unionOf(Os),C=closeGaps(Os);return Os.map((O,k)=>{const inn=innerOf(O,U);
  return p=>{const V=lerpR(U,Ln,p);if(p>=LEAVEJ)return{r:mapTo(C[k],U,V),rad:radOf(inn,0)};const q=p/LEAVEJ;
   return{r:lerpR(mapTo(O,U,V),mapTo(C[k],U,V),q),rad:radOf(inn,1-q)}}})}
 const nowEl=new Set(after.map(a=>a.el)),oldOf=new Map(olds0.map(b=>[b.el,b]));
 const og=groupsOf(olds0).map(g=>({r:g.r,tiles:g.m.map(i=>olds0[i])})),ng=groupsOf(after).map(g=>({r:g.r,tiles:g.m.map(i=>after[i])}));
 const used=new Set(),leaving=[],ngR=ng.map(g=>g.r);let gid=0;
 for(const[gi,G]of ng.entries()){const kept=G.tiles.filter(t=>oldOf.has(t.el)),fresh=G.tiles.filter(t=>!oldOf.has(t.el));
  for(const t of kept){const w=oldOf.get(t.el);used.add(w);if(sameR(w.full,t.r))continue;const F=near(w.r,t.r);
   if(F){shape(simple(F,t.r),P2,{n:t,ride:rideOf(F,t.r),g:gid++});continue}
   const k=nearestTo(t.r,after.map(a=>a.el===t.el?null:a.r));shape(simple(edgeLine(t.r,k<0?null:after[k].r,col),t.r),P2,{n:t,g:gid++});
   leaving.push({tiles:[w],N:null})}   /* too far: it buds where it lands, its old spot merges away */
  if(!fresh.length)continue;
  if(kept.length){for(const t of fresh){const k=nearestTo(t.r,kept.map(x=>x.r)),F=edgeLine(t.r,k<0?null:kept[k].r,col);shape(simple(F,t.r),P2,{n:t,g:gid++})}continue}
  let best=null,bs=0;for(const g of og){if(g.paired||g.tiles.some(t=>nowEl.has(t.el)))continue;const s=ov(g.r,grow(G.r,TRAVEL));if(s>bs&&(near(g.r,G.r)||G.tiles.length<g.tiles.length)){bs=s;best=g}}
  const Zs=G.tiles.map(t=>t.r),gg=gid++;
  if(best&&G.tiles.length<best.tiles.length){best.paired=1;   /* fewer cards than before: each comes from the old card under it, the others merge into it sideways */
   const sm=sideMap(best.tiles.map(t=>t.r),Zs);
   G.tiles.forEach((t,k)=>{const w=best.tiles[sm.take[k]],F=near(sm.from[k],t.r);
    if(F){used.add(w);shape(simple(F,t.r),P2,{n:t,olds:[w],ride:rideOf(F,t.r),g:gid++})}
    else{const j=nearestTo(t.r,ngR,gi);shape(simple(edgeLine(t.r,j<0?null:ngR[j],col),t.r),P2,{n:t,g:gid++})}});
   for(const j of sm.free){const w=best.tiles[j];used.add(w);const k=nearestTo(w.r,Zs);leaving.push({tiles:[w],N:Zs[k]})}continue}
  let F,olds=null;
  if(best){best.paired=1;best.tiles.forEach(w=>used.add(w));olds=best.tiles;F=best.r}
  else{const k=nearestTo(G.r,ngR,gi);F=edgeLine(G.r,k<0?null:ngR[k],col)}
  const ats=G.tiles.length>1?joinedNew(F,G.r,Zs):[simple(F,G.r)];
  G.tiles.forEach((t,k)=>shape(ats[k],G.tiles.length>1?PN:P2,{n:t,olds,ride:rideOf(G.tiles.length>1?mapTo(closeGaps(Zs)[k],G.r,F):F,t.r),g:gg}))}
 /* old cards with nothing to become: a row merges as one into the near edge of the nearest new shape */
 for(const g of og){const rest=g.tiles.filter(t=>!used.has(t)&&!nowEl.has(t.el));if(rest.length)leaving.push({tiles:rest,N:null})}
 for(const lv of leaving.slice(0,12)){const Os=lv.tiles.map(t=>t.r),U=unionOf(Os),k=lv.N?0:nearestTo(U,ngR),N=lv.N||(k<0?null:ngR[k]),Ln=edgeLine(U,N,col);
  const ats=Os.length>1?joinedLeave(Os,Ln):[simple(U,Ln)],gg=gid++;lv.tiles.forEach((t,i)=>shape(ats[i],Os.length>1?PN:P2,{olds:[t],leave:1,g:gg}))}
 /* loose text (titles, counts, controls, how-to lines, section heads): kept text rides at most TRAVEL; new or changed
    text is uncovered top-down over a backing of the canvas colour (so nothing old shows through it); old text is
    covered top-down, under every shape */
 const lbm=new Map(lb.map(x=>[x.el,x]));
 for(const x of la){let w=lbm.get(x.el);
  if(!w)for(const y of lbm.values())if(y.el.className===x.el.className&&y.t===x.t&&sameR(y.r,x.r)){w=y;break}
  /* a new screen: the refresh button and the time wait until the old title has closed, then open where they stand */
  const head=o.screen&&x.el.matches('.titlerow>:is(#refresh,#upd)');
  if(head&&!(w&&sameR(w.r,x.r)&&w.t===x.t)){if(w)lbm.delete(w.el);if(x.el.id==='upd'){x.el.classList.add('oa-back');m.clean.push(()=>x.el.classList.remove('oa-back'))}
   const c0='inset(-30px -30px calc(100% + 30px) -30px)';go(x.el,[{clipPath:c0},{clipPath:c0,offset:.46},{clipPath:'inset(-30px -30px -30px -30px)'}]);if(w)lbm.set(w.el,w);continue}
  if(w&&w.t===x.t){lbm.delete(w.el);const dx=w.r.left-x.r.left,dy=w.r.top-x.r.top,d=Math.hypot(dx,dy);if(d<.5)continue;const k=Math.min(1,TRAVEL/d);
   go(x.el,[{translate:`${px(dx*k)} ${px(dy*k)}`},{translate:'0px 0px'}]);continue}
  if(w)lbm.delete(w.el);
  x.el.classList.add('oa-back');m.clean.push(()=>x.el.classList.remove('oa-back'));
  if(x.el.tagName==='H1'&&o.screen)continue;          /* the title opens sideways (below) */
  go(x.el,[{clipPath:'inset(-30px -30px calc(100% + 30px) -30px)'},{clipPath:'inset(-30px -30px -30px -30px)'}]);
  if(w&&w.el===x.el)lbm.set(w.el,w)}                  /* changed text: its old words are covered where they stood */
 for(const w of lbm.values()){if(o.screen&&w.el.tagName==='H1')continue;const c=w.c;c.classList.add('oa-old');c.removeAttribute('id');c.inert=true;
  Object.assign(c.style,box(w.r));L[0].append(c);go(c,[{clipPath:'inset(0px 0px 0px 0px)'},{clipPath:'inset(100% 0px 0px 0px)'}])}
 if(o.screen){   /* a new screen: its title opens sideways after the old one has squeezed shut */
  const h1=document.querySelector('.view.on h1'),shut='inset(-8px 100% -8px 0px)',open='inset(-8px 0% -8px 0px)';
  if(h1&&t0!=null&&t0!==h1.textContent){const g=h('h1',{class:'oa-ghost','aria-hidden':'true'},t0);g.style.left=px(h1.offsetLeft);g.style.top=px(h1.offsetTop);h1.parentElement.prepend(g);m.clean.push(()=>g.remove());
   go(g,[{clipPath:open},{clipPath:shut,offset:.46},{clipPath:shut}]);go(h1,[{clipPath:shut},{clipPath:shut,offset:.46},{clipPath:open}])}
  else if(h1&&t0==null)go(h1,[{clipPath:shut},{clipPath:open}])}
 if(HOLD)m.anims.forEach(a=>{a.pause();a.currentTime=Math.min(HOLD,D-1)});
 m.wd=setTimeout(()=>{if(MO===m&&!HOLD)stopMorph()},D+600);   /* a watchdog: nothing is left running */
 Promise.all(m.anims.map(a=>a.finished)).then(()=>{if(MO===m)stopMorph()},()=>{})}
$('#scroller').addEventListener('scroll',()=>{const t=$('#scroller').scrollTop;if(MO&&Math.abs(t-MO.st)>1)stopMorph();if(LATE.length&&!MO&&t>1)lateFit(lateNow())},{passive:true});
/* A screen that opens lays out only the cards that can be seen; those far below follow in small groups when the change is over, or at once with
   the first turn of the wheel or key. Laying out all of them took longer than the click may take before something moves. */
const LATEN=8,VH={};let LATE=[],LTW=0,LVW=null;
const lateFit=L=>{if(L.length)fitCards(L)};
function lateNow(n){clearTimeout(LTW);LTW=0;const L=LATE.splice(0,n||LATE.length);L.forEach(c=>c.classList.remove('late'));if(!LATE.length&&LVW){LVW.style.minHeight='';LVW=null}return L}
function lateNext(){LTW=0;if(MO){LTW=setTimeout(lateNext,40);return}lateFit(lateNow(LATEN));if(LATE.length)LTW=setTimeout(lateNext,16)}
/* the view that opens: how many cards are needed until one starts below the reach of the change (then every row above it is whole) */
function lateSet(vw){const L=[...vw.querySelectorAll('.card.anim')];if(L.length<=LATEN||off())return;
 let n=LATEN;for(const c of L.slice(n))c.classList.add('late');$('#scroller').scrollTop=0;   /* only now: it lays the page out */
 const end=$('#scroller').getBoundingClientRect().bottom+TRAVEL;
 while(n<L.length&&L[n-1].getBoundingClientRect().top<=end){for(const c of L.slice(n,n+LATEN))c.classList.remove('late');n+=LATEN}
 LATE=L.slice(n);if(!LATE.length)return;LVW=vw;if(VH[vw.id])vw.style.minHeight=VH[vw.id]+'px';LTW=setTimeout(lateNext,40)}   /* its height of the last time: the scrollbar keeps its length */
for(const t of['wheel','keydown'])addEventListener(t,()=>{if(LATE.length)lateFit(lateNow())},{passive:true,capture:true});

/* one line of plain text ("Not saved: the reason"), as in Keystone; a second line only for a second piece of information,
   mostly what to do next: toast('Copied',['Press Ctrl+V.'],'ok') */
/* toasts open where they stand out of a thin bar at their right end and squeeze back into it (no slide, no fade) */
/* act: {label, go}, a button in the message. The same message again: the one that is there stays longer */
function toast(title,sub,kind,act){const box=$('#toasts'),two=Array.isArray(sub),key=JSON.stringify([title,sub||'',kind||'']),was=box.lastElementChild;if(was&&was._key===key){was._stay();return}
 while(box.children.length>=4)box.firstElementChild.remove();let end=0;
 const t=h('div',{class:'toast '+(kind||''),role:'status'},two?h('b',{},title):sub?title+': '+sub:title,two?h('div',{class:'sub'},sub[0]):null,act?h('button',{class:'mbtn',type:'button',onclick:()=>{clearTimeout(end);leave();act.go()}},act.label):null);t._key=key;box.append(t);
 const bar='inset(30% 0px 30% calc(100% - 6px) round 3px)',box0='inset(0px 0px 0px 0px round 12px)',out='inset(-30px -30px -30px -30px round 42px)';
 if(!off())run(t,[{clipPath:bar},{clipPath:box0,offset:.88},{clipPath:out}]);
 const leave=()=>{t._key=null;const gone=()=>{const rest=[...box.children].filter(x=>x!==t).map(x=>[x,x.getBoundingClientRect().top]);t.remove();
   if(!off())for(const[x,y]of rest){const d=Math.max(-TRAVEL,Math.min(TRAVEL,y-x.getBoundingClientRect().top));if(d)run(x,[{translate:'0 '+px(d)},{translate:'0 0'}],T.small)}};
  if(off()){gone();return}run(t,[{clipPath:out},{clipPath:box0,offset:.12},{clipPath:bar}],T.exit,'both').finished.then(gone,gone)};
 t._stay=()=>{clearTimeout(end);end=setTimeout(leave,kind==='error'||act?6500:3400)};t._stay()}
/* ---- menus and dialogs open out of the control they belong to and go back into it (Keystone's dropdown and dialog motion):
   440 ms open, 220 ms closed, solid from the first frame. The element itself is there, or gone, at once; what still moves
   after a closing is a stand-in that takes no clicks. While an outline grows, its shadow is drawn by a rim behind it. */
const inset=(F,G,r)=>`inset(${px(Math.max(0,F.top-G.top))} ${px(Math.max(0,G.left+G.width-F.left-F.width))} ${px(Math.max(0,G.top+G.height-F.top-F.height))} ${px(Math.max(0,F.left-G.left))} round ${px(r)})`;
const boxOf=(r,rad,more)=>Object.assign({left:px(r.left),top:px(r.top),width:px(r.width),height:px(r.height),borderRadius:px(rad)},more);
/* the control as an outline inside the panel G: at most TRAVEL away, its near edge when it lies outside; none known: a bar at the top */
function srcIn(s,G){if(!s||!s.width||!s.height)return{left:G.left+G.width*.35,top:G.top,width:G.width*.3,height:Math.min(10,G.height)};
 const F=pull(R(s),G,TRAVEL),l=clampv(F.left,G.left,G.left+G.width),t=clampv(F.top,G.top,G.top+G.height);
 return{left:l,top:t,width:clampv(F.left+F.width,l,G.left+G.width)-l,height:clampv(F.top+F.height,t,G.top+G.height)-t}}
const cornerOf=el=>parseFloat(getComputedStyle(el).borderTopLeftRadius)||0,small=(F,r)=>Math.min(r,F.width/2,F.height/2);
const rectOf=el=>el&&el.isConnected&&el!==document.body?el.getBoundingClientRect():null;
function rimOf(el,cs){const b=h('div',{class:'oa-fix','aria-hidden':'true'});b.style.boxShadow=cs.boxShadow;if(+cs.zIndex>0)b.style.zIndex=cs.zIndex;return b}
function openOut(el,src){if(off())return;const G=R(el.getBoundingClientRect());if(G.width<2||G.height<2)return;
 const F=srcIn(src,G),r=cornerOf(el),r0=small(F,r),rim=rimOf(el,getComputedStyle(el));el.before(rim);
 const as=[run(el,[{clipPath:inset(F,G,r0)},{clipPath:inset(G,G,r)}]),run(rim,[boxOf(F,r0),boxOf(G,r)],T.warp,'both')];let wd=0;
 el._rim=rim;el._end=()=>{el._end=el._rim=null;clearTimeout(wd);as.forEach(a=>a.cancel());rim.remove()};
 wd=setTimeout(()=>el._end&&el._end(),T.warp+400);as[0].finished.then(()=>el._end&&el._end(),()=>{})}
const seenOf=el=>R((el._rim||el).getBoundingClientRect());   /* the outline on screen now, also half way through its opening */
function goneAfter(b,a){const x=()=>b.remove();a.finished.then(x,x);setTimeout(x,T.exit+400)}
/* a closed menu: an empty shape in its look squeezes back into the control */
function foldInto(el,src){if(off())return;const P=seenOf(el),G=R(el.getBoundingClientRect()),cs=getComputedStyle(el),F=srcIn(src,G),r=cornerOf(el),b=h('div',{class:'oa-ddshape','aria-hidden':'true'});
 b.style.cssText=`background:${cs.backgroundColor};box-shadow:${cs.boxShadow};backdrop-filter:${cs.backdropFilter};z-index:${cs.zIndex}`;document.body.append(b);
 goneAfter(b,run(b,[boxOf(P,small(P,r),{opacity:1}),{opacity:1,offset:.8},boxOf(F,small(F,r),{opacity:0})],T.exit,'both'))}
/* a whole screen (Review, the Stage), just hidden: it keeps showing (class closing; no clicks, no keys) while it squeezes solid
   back into its button. The screen itself, not a copy: a copied canvas is empty. quiet: gone at once */
function foldScreen(el,src,quiet){if(quiet||off()){if(el._end)el._end();return}el.classList.add('closing');el.inert=true;
 const G=R(el.getBoundingClientRect()),P=seenOf(el),F=srcIn(src,G),r=cornerOf(el);if(el._end)el._end();
 const as=[run(el,[{clipPath:inset(P,G,small(P,r))},{clipPath:inset(F,G,small(F,r))}],T.exit,'both'),run(el,[{opacity:1},{opacity:1,offset:.8},{opacity:0}],T.exit,'both')];let wd=0;
 el._fold=()=>{el._fold=null;clearTimeout(wd);el.classList.remove('closing');el.inert=false;as.forEach(a=>a.cancel())};
 wd=setTimeout(()=>el._fold&&el._fold(),T.exit+400);as[0].finished.then(()=>el._fold&&el._fold(),()=>{})}
/* one look and one place for every menu, as Keystone's: centred under its button, 4 px away, 8 px from the window's edges,
   above the button when there is more room; it closes again on its button, a click beside it, Escape, Tab */
function placeMenu(m,btn){const r=btn.getBoundingClientRect(),vw=innerWidth,vh=innerHeight,pad=8;
 m.style.minWidth=px(Math.min(Math.max(r.width,160),vw-2*pad));m.style.maxWidth=px(Math.min(460,vw-2*pad));
 const full=m.scrollHeight,below=vh-r.bottom-pad-4,above=r.top-pad-4,up=full>below&&above>below,mh=Math.max(80,up?above:below);
 m.style.maxHeight=px(mh);const w=m.offsetWidth,hh=Math.min(full,mh);
 m.style.left=px(clampv(btn._spot?r.left:r.left+r.width/2-w/2,pad,Math.max(pad,vw-w-pad)));m.style.top=px(up?Math.max(pad,r.top-4-hh):r.bottom+4)}
function showMenu(m,btn,close){m._btn=btn;document.body.append(m);btn.setAttribute('aria-expanded',true);placeMenu(m,btn);menuKeys(m,btn,close);openOut(m,rectOf(btn))}
function dropMenu(m,quiet){if(quiet!==true)foldInto(m,rectOf(m._btn));if(m._end)m._end();m.remove();if(m._btn)m._btn.setAttribute('aria-expanded',false)}
/* the page's own style sheet for a closed dialog's copy, which lives in a shadow root (nothing in the page finds it) */
let SHEET=null;
function shadowSheet(){if(SHEET)return SHEET;SHEET=new CSSStyleSheet();
 SHEET.replaceSync(document.querySelector('style').textContent.replace(/(?:html|:root)\.light(?=[\s{,:])/g,':host-context(.light)').replace(/body\.chrome(?=\s)/g,':host-context(.chrome)'));return SHEET}
function veilOf(wrap){const v=h('div',{class:'oa-veil','aria-hidden':'true'});wrap.classList.add('oa-veiled');return v}
function veilIn(wrap){if(off())return;const v=veilOf(wrap);wrap.before(v);const a=run(v,[{opacity:0},{opacity:1}],T.warp,'both');let wd=0;
 wrap._veil=v;wrap._unveil=()=>{wrap._veil=wrap._unveil=null;clearTimeout(wd);a.cancel();v.remove();wrap.classList.remove('oa-veiled')};
 wd=setTimeout(()=>wrap._unveil&&wrap._unveil(),T.warp+400);a.finished.then(()=>wrap._unveil&&wrap._unveil(),()=>{})}
/* a closed dialog: its copy closes into the button it came from while the page brightens */
function foldDialog(wrap,panel,src){if(off())return;try{
 const P=seenOf(panel),G=R(panel.getBoundingClientRect()),F=srcIn(src,G),r=cornerOf(panel),o=wrap._veil?+getComputedStyle(wrap._veil).opacity:1;
 const c=wrap.cloneNode(true),a=[...wrap.querySelectorAll('*')],b=[...c.querySelectorAll('*')],st=[];
 a.forEach((x,i)=>{if(x.scrollTop||x.scrollLeft)st.push([b[i],x.scrollLeft,x.scrollTop]);if('value' in x&&x.tagName!=='BUTTON'&&x.tagName!=='LI'){b[i].value=x.value;if(x.checked!=null)b[i].checked=x.checked}});
 stillify(wrap,c);c.querySelectorAll('.oacap,.oa-fix').forEach(x=>x.remove());
 const host=h('div',{class:'oa-foldout','aria-hidden':'true'});host.inert=true;const sh=host.attachShadow({mode:'closed'});sh.adoptedStyleSheets=[shadowSheet()];
 const v=veilOf(c),p=c.querySelector('.oampanel'),rim=rimOf(panel,getComputedStyle(panel));p.before(rim);sh.append(v,c);document.body.append(host);
 c.scrollTop=wrap.scrollTop;for(const[x,l,t]of st){x.scrollLeft=l;x.scrollTop=t}
 run(v,[{opacity:o},{opacity:0}],T.exit,'both');const last=[{opacity:1},{opacity:1,offset:.8},{opacity:0}];
 run(rim,[boxOf(P,small(P,r)),boxOf(F,small(F,r))],T.exit,'both');run(rim,last,T.exit,'both');run(p,last,T.exit,'both');
 goneAfter(host,run(p,[{clipPath:inset(P,G,small(P,r))},{clipPath:inset(F,G,small(F,r))}],T.exit,'both'))}catch(e){oaNote('closing of a window',e)}}
/* dialogs, Keystone's modal(html,{title,wide,sticky}) and confirm(text,{ok,cancel,danger}): Escape, a click beside it and Close
   close them. Escape and the click ask first when something typed would be lost (quick: never ask) */
const MODALS=[];
function modal(body,o){o=o||{};const wrap=h('div',{class:'oamodal'}),bx=h('div',{class:'oambody'},body);
 const panel=h('div',{class:'oampanel card'+(o.wide?' wide':''),role:'dialog','aria-modal':'true'},
  o.title?h('div',{class:'chead'},h('h3',{},o.title),h('button',{class:'pbtn','data-oaclose':''},'Close')):null,bx);
 const from=o.from||document.activeElement;   /* the button that opened it: it gets the focus back */
 if(o.title)panel.setAttribute('aria-label',o.title);if(o.wide)bx.tabIndex=0;   /* a long text scrolls with the arrow keys */
 wrap.append(panel);document.body.append(wrap);let res,shut=false,asking=false;const done=new Promise(r=>res=r),typed=new Set();
 bx.addEventListener('input',e=>{const t=e.target;if(t.matches&&t.matches('textarea,input:not([type=search],[type=checkbox],[type=radio])'))typed.add(t)});
 const lost=()=>!o.quick&&[...typed].some(t=>t.isConnected&&t.value.trim()&&t.value!==t.defaultValue);
 const m={root:wrap,el:bx,done,close(v){if(shut)return;shut=true;foldDialog(wrap,panel,rectOf(from));if(panel._end)panel._end();if(wrap._unveil)wrap._unveil();
   wrap.remove();const i=MODALS.indexOf(m);if(i>=0)MODALS.splice(i,1);if(from&&from.isConnected)from.focus({preventScroll:true});res(v===undefined?null:v)},
  lost,leave(){if(shut||asking)return;if(!lost()){m.close(null);return}asking=true;
   confirm_('Close this and lose what you typed?',{title:'Close without saving',ok:'Close it',cancel:'Keep writing',danger:true}).then(y=>{asking=false;if(y)m.close(null)})}};
 wrap.addEventListener('mousedown',e=>{if(e.target===wrap&&!o.sticky&&e.detail<2)m.leave()});   /* not the second press of the double click that opened it */
 if(document.body.classList.contains('chrome')){const at=q=>{const b=$(q).getBoundingClientRect();return`position:fixed;left:${b.left}px;top:${b.top}px;width:${b.width}px;height:${b.height}px`};   /* the title bar stays usable under the backdrop */
  const cap=h('div',{class:'oacap','aria-hidden':'true',style:`position:fixed;left:0;top:0;width:100%;height:${$('#tbar')?$('#tbar').offsetHeight:42}px`});
  cap.addEventListener('mousedown',e=>{if(e.button===0&&e.target===cap)pywebview.api.win_drag('move')});
  for(const q of['#wfull','#wclose','#wmin','#wzoom']){const k=h('div',{style:at(q),title:$(q).title});k.onclick=e=>$(q).dispatchEvent(new MouseEvent('click',{altKey:e.altKey,bubbles:true}));cap.append(k)}wrap.append(cap)}
 wrap.addEventListener('click',e=>{const c=e.target.closest('[data-oaclose]');if(c)m.close(c.dataset.oaclose||null)});
 MODALS.push(m);const f=bx.querySelector('[autofocus],textarea,input:not([type=checkbox],[type=radio])')||wrap.querySelector('.oaprimary')||(o.wide?bx:wrap.querySelector('button'));if(f)f.focus({preventScroll:true});
 veilIn(wrap);openOut(panel,rectOf(from));return m}
function confirm_(text,o){o=o||{};const m=modal([h('p',{class:'oaq'},text),h('div',{class:'oabtns'},h('button',{class:'pbtn','data-oaclose':'no',autofocus:o.danger?'':null},o.cancel||'Cancel'),
  h('button',{class:'pbtn pri oaprimary'+(o.danger?' danger':''),'data-oaclose':'yes'},o.ok||'OK'))],{title:o.title});return m.done.then(v=>v==='yes')}
addEventListener('keydown',e=>{if(e.key==='Enter'&&e.repeat&&MODALS.length){e.preventDefault();e.stopImmediatePropagation()}   /* a held Enter must not also answer the question it opened */
 else if($('#pickmenu,#charmenu'))return;   /* a menu over the dialog has its own keys */
 else if(e.key==='Escape'&&MODALS.length){e.preventDefault();e.stopImmediatePropagation();MODALS[MODALS.length-1].leave()}
 else if(e.key==='Tab'&&MODALS.length){const fs=[...MODALS[MODALS.length-1].root.querySelectorAll('button:not(:disabled),input:not(:disabled),select:not(:disabled),textarea:not(:disabled),summary,a[href],[tabindex="0"]')].filter(x=>x.tabIndex>=0&&x.getClientRects().length);if(!fs.length)return;   /* Tab stays in the dialog */
  const i=fs.indexOf(document.activeElement),n=e.shiftKey?(i<=0?fs.length-1:i-1):(i+1)%fs.length;e.preventDefault();fs[n].focus()}},true);
/* the focus ring shows for the keyboard only: a press of the mouse puts it away (Keystone's bym) */
addEventListener('pointerdown',()=>document.documentElement.classList.add('bym'),true);
addEventListener('keydown',e=>{if(e.key==='Tab'||e.key.startsWith('Arrow'))document.documentElement.classList.remove('bym')},true);
/* a button that answers: its width changes on the curve, the label changes at once */
function press(b,text,cls){const o=b.dataset.o||(b.dataset.o=b.innerHTML);const set=(f)=>{const w0=b.offsetWidth;f();const w1=b.offsetWidth;
  if(!off()&&Math.abs(w1-w0)>.5)run(b,[{width:px(w0)},{width:px(w1)}],T.small)};
 set(()=>{b.textContent=text;if(cls==='ok')b.append(' ',icon('check'));b.classList.remove('ok','bad');b.classList.add(cls)});clearTimeout(b._t);b._t=setTimeout(()=>set(()=>{b.innerHTML=o;b.classList.remove('ok','bad')}),1800)}

/* selection pills: the lens glides from the old choice to the new one and changes width on the way */
function lens(seg,btn,glide){const l=seg.querySelector('.lens');if(!btn){l.style.opacity=0;return}
 const cs=getComputedStyle(l),x0=new DOMMatrix(cs.transform==='none'?'':cs.transform).m41,w0=parseFloat(cs.width)||0,was=+cs.opacity>0;
 if(seg._a){seg._a.cancel();seg._a=null}
 if(seg.id==='tabs')tabsFit(btn,glide);
 const x=btn.offsetLeft,w=btn.offsetWidth;l.style.transform=`translateX(${x}px)`;l.style.width=w+'px';l.style.opacity=1;
 seg.querySelectorAll('button').forEach(b=>{b.classList.toggle('on',b===btn);b.setAttribute('aria-pressed',b===btn)});
 if(glide&&was&&w0&&!off()&&(Math.abs(x0-x)>.5||Math.abs(w0-w)>.5))seg._a=run(l,pillFrames(x0,w0,x,w))}   /* its leading edge runs ahead */

/* tabs wider than their place scroll sideways, with the picked one in sight */
function tabsFit(btn,glide){const t=$('#tabs'),o=t.scrollWidth>t.clientWidth+1;t.classList.toggle('ovf',o);if(!o||!btn)return;
 t.scrollTo({left:btn.offsetLeft+btn.offsetWidth/2-t.clientWidth/2,behavior:glide&&!off()?'smooth':'instant'})}
let view=store.get('view','anims'),zoom=+store.get('zoom','2')||2,rf=store.get('filter','todo'),last=null;
let ch=store.get('char',''),ra=store.get('anim','');   /* the character shown ('' = all) and the picked animation tab of the requests */
/* the refresh button and the time of the last read stand in the title row of the view that is open */
function headTools(v){const t=v==='set'?null:$('#v-'+v+' .titlerow');if(!t)return;const h1=t.querySelector('h1:not(.oa-ghost)'),c=t.querySelector('.cmp:not(#upd)');if($('#refresh').previousElementSibling!==h1)h1.after($('#refresh'));c.after($('#upd'))}
function showView(v,all){view=v;store.set('view',v);document.querySelectorAll('.view').forEach(s=>s.classList.toggle('on',s.id==='v-'+v));headTools(v);if(!all)lateSet($('#v-'+v));$('#scroller').scrollTop=0;fitCards();subShow();
 for(const s of document.querySelectorAll('.view.on .seg2'))lens(s,s.querySelector('button.on'))}
function setView(v,first){if(!first&&drOn())return drLeave(()=>setView(v));closePick();if(MORE.chosen)MORE.chosen(v);if(!first&&v===view){$('#scroller').scrollTo({top:0,behavior:off()?'auto':'smooth'});return}
 const tb=$(`#tabs button[data-v="${v}"]`),g=$('#oagear'),was=view==='set';
 if(!tb)$('#tabs').querySelectorAll('button').forEach(b=>{b.classList.remove('on');b.setAttribute('aria-pressed',false)});
 lens($('#tabs'),tb,!first);g.classList.toggle('on',v==='set');g.setAttribute('aria-pressed',v==='set');
 if(!first&&(v==='set'||was)&&!off())run(g.firstElementChild,[{rotate:v==='set'?'-90deg':'90deg'},{rotate:'0deg'}]);   /* the gear turns in and out */
 if(first)showView(v,true);else morph(()=>showView(v),{screen:true})}
$('#oagear').onclick=()=>setView('set');
/* Overarch's save(): the server checks and stores the values (.pixelhub/settings.json), the page applies what it returns */
async function saveSet(values,quiet){try{const r=await api('/api/settings.set',{values});applySettings(r.settings);if(!quiet)toast('Saved','','ok');return r.settings}
 catch(e){toast('Not saved',e.message,'error');return null}}
const SKEY={auto:'auto_update',note:'change_notes',reduce:'reduce_motion'};
function sw(id,key,after){const b=$(id);const paint=()=>{b.classList.toggle('on',SET[key]);b.setAttribute('aria-checked',SET[key])};paint();b._paint=paint;
 b.onclick=async()=>{b.disabled=true;const st=await saveSet({[SKEY[key]]:!SET[key]},key==='reduce');b.disabled=false;if(!st)return;paint();
  if(key==='reduce')toast(SET.reduce?'Less motion':'Full motion','','ok');if(after)after()}}
sw('#sAuto','auto',()=>{if(SET.auto)triedSig=''});sw('#sNote','note');sw('#sMotion','reduce',()=>{if(SET.reduce)stopMorph()});
/* settings from the page's own storage move to the server once */
if(BOOT&&!BOOT.stored){const old={};for(const[k,n]of Object.entries(SKEY)){const v=store.get(k,null);if(v==='1'||v==='0')old[n]=v==='1'}
 if(Object.keys(old).length)saveSet(old,true).then(()=>document.querySelectorAll('.gsw2').forEach(b=>b._paint&&b._paint()))}
const thm=$('#sTheme');function paintTheme(glide){lens(thm,thm.querySelector(`[data-t="${SET.theme}"]`),glide);
 $('#sThemeHint').innerHTML=ENV?`<code>PIXELHUB_THEME=${ENV}</code> is set, so the app uses the ${ENV} theme whatever you pick here.`:'Dark is the default.'}
thm.addEventListener('click',async e=>{const b=e.target.closest('button');if(!b||b.dataset.t===SET.theme)return;if(await saveSet({theme:b.dataset.t},true))paintTheme(true)});
$('#tabs').addEventListener('click',e=>{const b=e.target.closest('button');if(b&&b.dataset.v)setView(b.dataset.v)});
/* a menu's keys: the arrows, Home, End and Page Up and Down move, a letter goes to the next line that starts with what was typed,
   Escape and Tab close it and give the focus back to its button. The line in use follows the mouse too; its fill glides there */
function menuKeys(m,btn,close){const its=()=>[...m.querySelectorAll('button:not(:disabled)')],name=b=>(b.firstElementChild||b).textContent.trim().toLowerCase();let buf='',at=0,gl=null;
 const act=b=>{m.querySelectorAll('button.act').forEach(x=>x.classList.remove('act'));b.classList.add('act');const fresh=!gl;
  if(fresh){gl=h('b',{class:'oa-ddglide','aria-hidden':'true'});gl.style.transition='none';m.prepend(gl);m.classList.add('oa-glide')}
  gl.style.width=b.offsetWidth+'px';gl.style.height=b.offsetHeight+'px';gl.style.transform=`translate(${b.offsetLeft}px,${b.offsetTop}px)`;if(fresh){void gl.offsetWidth;gl.style.transition=''}};
 const go=(b,still)=>{if(!b)return;b.focus({preventScroll:!!still});act(b)};
 m.addEventListener('mousemove',e=>{const b=e.target.closest('button');if(b&&!b.classList.contains('act'))go(b,true)});
 m.addEventListener('mousedown',e=>e.preventDefault());
 m.addEventListener('keydown',e=>{const a=its(),i=a.indexOf(document.activeElement),k=e.key,to={ArrowDown:(i+1)%a.length,ArrowUp:(i<=0?a.length:i)-1,Home:0,End:a.length-1,PageDown:Math.min(a.length-1,i+8),PageUp:Math.max(0,i-8)}[k];
  if(to!=null){e.preventDefault();go(a[to])}else if(k==='Tab'||k==='Escape'){e.preventDefault();e.stopPropagation();close();btn.focus({preventScroll:true})}
  else if(k.length===1&&!e.ctrlKey&&!e.altKey&&!e.metaKey&&(k!==' '||buf&&Date.now()-at<800)){e.preventDefault();e.stopPropagation();const t=Date.now();buf=t-at<800?buf+k.toLowerCase():k.toLowerCase();at=t;
   const s=buf.length>1?Math.max(0,i):i+1;go([...a.slice(s),...a.slice(0,s)].find(b=>name(b).startsWith(buf)))}});
 go(m.querySelector('button.on')||its()[0])}
/* a select opens this menu instead of Windows' list (Keystone's) */
function openSelect(s){if(s.disabled||typeof popMenu!=='function')return;popMenu(s,[...s.options].map((o,i)=>({k:i,label:o.textContent,on:o.selected})),i=>{if(s.selectedIndex===i)return;s.selectedIndex=i;
 for(const t of['input','change'])s.dispatchEvent(new Event(t,{bubbles:true}))})}
addEventListener('mousedown',e=>{const s=e.target.closest&&e.target.closest('select');if(!s)return;e.preventDefault();if(e.button)return;s.focus({preventScroll:true});openSelect(s)},true);
addEventListener('keydown',e=>{const s=e.target;if(s&&s.tagName==='SELECT'&&['ArrowDown','ArrowUp','Enter',' ','F4'].includes(e.key)){e.preventDefault();e.stopPropagation();openSelect(s)}},true);
/* the character menu: All animations, then one line per character */
const cb=$('#charbtn');
function closeCharMenu(q){const m=$('#charmenu');if(m)dropMenu(m,q);for(const b of document.querySelectorAll('.charbtn'))b.setAttribute('aria-expanded',false)}
function setChar(c){closeCharMenu();if(c===ch)return;ch=c;store.set('char',c);if(last)relist()}
/* draw the lists again after a choice; under the Review screen nothing is seen of it, so nothing moves */
function relist(){if(MORE&&MORE.quiet){stopMorph();render(last);MORE.relist()}else morph(()=>render(last))}
/* btn: the button it hangs on, the one of the tabs or the Review screen's */
function openCharMenu(btn){if($('#charmenu')){closeCharMenu();return}if(!last)return;const rq=reqsOfAll(last);
 const item=(v,label)=>{const na=last.animations.filter(a=>!v||a.char===v).length,nq=rq.filter(x=>(!v||x.char===v)&&!counts(x).all).length;
  return h('button',{class:v===ch?'on':'',role:'menuitemradio','aria-checked':v===ch,'data-c':v,title:`${na} animation${na===1?'':'s'}${nq?`, ${nq} request${nq===1?'':'s'} to do`:''}`},h('span',{},label),h('span',{class:'n'},na))};
 const m=h('div',{class:'oamenu',id:'charmenu',role:'menu'},item('','All animations'),h('hr'),...(last.chars||[]).map(c=>item(c,c)));
 m.addEventListener('click',e=>{const b=e.target.closest('button');if(b){setChar(b.dataset.c);btn.focus({preventScroll:true})}});showMenu(m,btn,closeCharMenu)}
cb.addEventListener('click',()=>openCharMenu(cb));
addEventListener('mousedown',e=>{const m=$('#charmenu');if(m&&!m.contains(e.target)&&!m._btn.contains(e.target))closeCharMenu()},true);
addEventListener('keydown',e=>{if(e.key==='Escape'&&$('#charmenu')){e.preventDefault();closeCharMenu()}});
addEventListener('blur',closeCharMenu);
function paintChar(s){const cs=s.chars||[],many=cs.length>1;if(ch&&!cs.includes(ch))ch='';if(!many)ch='';
 cb.hidden=!many;$('#charsep').hidden=!many;$('#charlab').textContent=ch||'All animations';cb.classList.toggle('one',!!ch);cb.title=(ch?`Only ${ch} is shown. `:'')+'Show one character, or all of them';if(!many)closeCharMenu()}
/* the requests' second row: one tab per animation that still has a request to do. A tab goes when the animation's
   last result is saved; with All picked, a last tab "Finished" keeps the animations that are done */
const reqsOfAll=s=>s.groups.flatMap(g=>g.requests);
function reqTabs(s){const m=new Map();
 for(const g of s.groups)for(const r of g.requests){if(ch&&r.char!==ch||MORE&&!MORE.hit(r))continue;let t=m.get(r.anim);if(!t)m.set(r.anim,t={k:'a:'+r.anim,name:r.anim,files:new Map(),todo:0,n:0});
  let f=t.files.get(g.file);if(!f)t.files.set(g.file,f=[]);f.push(r);t.n++;if(!counts(r).all)t.todo++}
 const all=[...m.values()],open=all.filter(t=>t.todo),done=all.filter(t=>!t.todo);
 const tabs=open.map(t=>({k:t.k,label:t.name,n:t.todo,t})).concat(rf==='all'&&done.length?[{k:'#done',label:'Finished',n:done.length,done}]:[]);
 return{tabs,cur:tabs.find(t=>t.k===ra)||tabs[0]||null,total:all.length}}
let subGlide=false;
function subShow(){const sb=$('#subtabs'),show=sb.querySelectorAll('button').length>0;sb.hidden=!show;
 if(show&&view==='reqs')lens(sb,sb.querySelector('button.on'),subGlide);subGlide=false}
function paintSub(R){const sb=$('#subtabs'),sig=JSON.stringify(R.tabs.map(t=>[t.k,t.label,t.n]));
 if(sb.dataset.sig!==sig){sb.dataset.sig=sig;subGlide=false;
  sb.replaceChildren(sb.querySelector('.lens'),...R.tabs.map(t=>h('button',{'data-a':t.k,class:t.k==='#done'?'fin':'',title:t.k==='#done'?`${t.n} animation${t.n===1?'':'s'} with every result saved`:`${t.n} request${t.n===1?'':'s'} to do`},t.label,t.k==='#done'?null:h('span',{class:'n'},t.n))))}
 sb.querySelectorAll('button').forEach(b=>b.classList.toggle('on',!!R.cur&&b.dataset.a===R.cur.k));subShow()}
$('#subtabs').addEventListener('click',e=>{const b=e.target.closest('button');if(!b||!last)return;if(b.classList.contains('on')){$('#scroller').scrollTo({top:0,behavior:off()?'auto':'smooth'});return}
 ra=b.dataset.a;store.set('anim',ra);subGlide=true;morph(()=>{renderReqs(last);$('#scroller').scrollTop=0})});
const zbs=[$('#zoom'),$('#tzoom')];for(const zb of zbs)for(const z of[1,2,3,4])zb.append(h('button',{'data-z':z},z+'\u00d7'));   /* one zoom for Animations and Testing */
/* --zp: CSS pixels per art pixel. The chosen zoom, but at a screen scale that is not a whole number (125 %, 150 %) it is snapped so each art
   pixel covers a whole number of DEVICE pixels (zoom x dpr rounded, / dpr): otherwise the browser resamples the blocks and blurs their borders. */
function setZp(){const d=window.devicePixelRatio||1,k=document.documentElement.classList.contains('compact')?1:zoom,z=Math.abs(d-Math.round(d))<.001?k:Math.max(1,Math.round(k*d))/d;
 document.documentElement.style.setProperty('--zp',String(Math.round(z*100000)/100000))}
{let rt=0;addEventListener('resize',()=>{clearTimeout(rt);rt=setTimeout(()=>{setZp();fitCards()},100)})}
function setZoom(z,first){const set=()=>{zoom=z;store.set('zoom',z);document.documentElement.style.setProperty('--z',z);setZp();fitCards()};if(first)set();else morph(set);
 for(const zb of zbs){const b=zb.querySelector(`[data-z="${z}"]`);zb.querySelectorAll('button').forEach(x=>x.classList.toggle('on',x===b));lens(zb,b,!first&&!!zb.closest('.view.on'))}}
for(const zb of zbs)zb.addEventListener('click',e=>{const b=e.target.closest('button');if(b&&+b.dataset.z!==zoom)setZoom(+b.dataset.z)});
$('#rfilter').addEventListener('click',e=>{const b=e.target.closest('button');if(!b||b.dataset.f===rf)return;rf=b.dataset.f;store.set('filter',rf);lens($('#rfilter'),b,true);if(last)morph(()=>renderReqs(last))});
/* a fold opens and closes as one change of the screen: its card grows or closes, the cards below re-form where they land */
document.addEventListener('click',e=>{const s=e.target.closest('details.fold>summary');if(!s)return;e.preventDefault();const d=s.parentElement,open=!d.open;
 morph(()=>{d.open=open});
 if(open&&!off())for(const c of d.children)if(c!==s)run(c,[{clipPath:'inset(0px 0px calc(100% - 3px) 0px round 3px)'},{clipPath:'inset(0px 0px 0px 0px round 12px)'}])});
document.addEventListener('change',e=>{if(e.target.matches('input[type=checkbox]')&&!off())run(e.target,[{scale:'.8'},{scale:'1'}],T.small)});
/* the specular highlight follows the pointer over glass (one rAF per frame at most) */
{let pe=null,raf=0;document.addEventListener('pointermove',ev=>{pe=ev;if(!raf)raf=requestAnimationFrame(()=>{raf=0;const g=pe.target&&pe.target.closest&&pe.target.closest('.tabs,.pill,.lights,.iconbtn');if(!g)return;
  const r=g.getBoundingClientRect();g.style.setProperty('--mx',Math.round(pe.clientX-r.left)+'px');g.style.setProperty('--my',Math.round(pe.clientY-r.top)+'px')})},{passive:true})}

/* cards, keyed: a refresh keeps every card that did not change (its animation keeps playing) */
function animSig(a){const v=a.video||{};return a.sig||[a.id,a.v,a.frames,a.w,a.h,v.mp4?v.mp4.id+v.mp4.v:'',v.webm?v.webm.id+v.webm.v:''].join(':')}   /* sig: the server's, with versions, parts and tests */
/* The video of a card (mkvideo.py): the .mp4 (flat #24242c, the same as the dark card); in the light theme the transparent
   _alpha.webm when there is one, so no dark box sits on a light card. Sized from the native w x h times --z, never from the
   video's own size (it is 4x). An error shows the animated image again. */
function vidSrc(a){const v=a.video||{},w=v.webm&&document.documentElement.classList.contains('light')?v.webm:v.mp4||v.webm;return w?`/f/${w.id}?v=${w.v}`:''}

const PST=new Map(),PLAYERS=new Set();let RAF=0;
const pst=id=>{let t=PST.get(id);if(!t)PST.set(id,t={sp:1,held:false,fr:0});return t};
const IO=window.IntersectionObserver?new IntersectionObserver(es=>{for(const x of es){x.target.__vis=x.isIntersecting;applyVis(x.target)}},{rootMargin:'120px'}):null;
function applyVis(e){if(e.tagName==='VIDEO'){const run=e.__vis!==false&&!e.dataset.held;if(run&&e.paused)oaPlay(e);else if(!run&&!e.paused)e.pause()}
 else if(e.tagName==='IMG'&&e.__vis&&e.__want)e.__want();kick()}
let NAP=0;
const kick=()=>{if(NAP){clearTimeout(NAP);NAP=0}if(!RAF)RAF=requestAnimationFrame(tick)};
/* A canvas player draws STORED frames (a WebP / GIF keeps one frame for identical neighbours and gives it their delay); its readout counts the
   animation's real frames (p.unit ms each): lf[i] = the real frame stored frame i starts at, p.n = the real frame count. */
function lgOf(p){if(!p.lf)return p.fr;const f=p.fr,span=(f+1<p.lf.length?p.lf[f+1]:p.n)-p.lf[f];return p.lf[f]+Math.max(0,Math.min(span-1,Math.floor(p.acc/p.unit)))}
function frameOf(p){if(p.kind==='video'){const d=p.el.duration;return d>0?Math.min(p.n-1,Math.floor(p.el.currentTime/d*p.n)):0}return lgOf(p)}
function readout(p){if(p.rd){const s=p.n&&p.live?`${frameOf(p)+1} / ${p.n}`:'';if(p.rt!==s){p.rt=s;p.rd.textContent=s}}   /* asked every screen frame: written only when it changed */
 if(p.kind==='canvas')pst(p.id).fr=p.fr}
/* the first and the last frame of a strip, cut out off the main thread: reading them from the <img> decodes the whole strip on it, and nothing moves meanwhile */
async function endsOf(u,a,n){if(n<3)return null;try{const b=await(await fetch(u)).blob(),c=Math.min(n,8);return await Promise.all([0,n-1].map(f=>createImageBitmap(b,(f%c)*a.w,Math.floor(f/c)*a.h,a.w,a.h)))}catch(e){oaNote('first and last frame of '+a.name,e);return null}}
function sameEnds(ends,a){if(!ends)return false;try{const k=document.createElement('canvas');k.width=a.w;k.height=a.h;const x=k.getContext('2d',{willReadFrequently:true});
 const rd=b=>{x.clearRect(0,0,a.w,a.h);x.drawImage(b,0,0);b.close();return x.getImageData(0,0,a.w,a.h).data},[A,B]=ends.map(rd);
 for(let i=0;i<A.length;i++)if(A[i]!==B[i])return false;return true}catch(e){oaNote('first and last frame of '+a.name,e);return false}}
/* cards whose strip has come get their player one at a time, and none while shapes move: work in the middle of a morph holds its shapes still */
const SWAPS=[];let SWT=0;
function swapSoon(f){SWAPS.push(f);if(!SWT)SWT=setTimeout(swapNext,0)}
function swapNext(){SWT=0;if(MO&&!HOLD){SWT=setTimeout(swapNext,40);return}const f=SWAPS.shift();if(f)try{f()}catch(e){oaNote('a card\'s player',e)}if(SWAPS.length)SWT=setTimeout(swapNext,20)}
const nextF=(p,f)=>{const n=(f+1)%p.ns;return p.skip&&n===p.ns-1?0:n}   /* a last frame equal to the first is not shown twice at the wrap */
function draw(p,f){if(window.__dl)window.__dl.push([p.m.name,f]);p.fr=f;const c=p.cx,w=p.el.width,h=p.el.height,cols=Math.min(p.ns,8);c.drawImage(p.strip,(f%cols)*w,Math.floor(f/cols)*h,w,h,0,0,w,h);readout(p)}
/* ms until a canvas player has something new to show (its next frame, or the next number of its readout) */
const dueOf=(p,sp)=>{const d=p.durs[p.fr]-p.acc;return(p.lf?Math.min(d,p.unit-p.acc%p.unit):d)/sp};
function tick(ts){RAF=0;let live=false,due=1e9;
 for(const p of PLAYERS){if(!p.el.isConnected){PLAYERS.delete(p);continue}if(p.el.__vis===false||MORE&&MORE.quiet){p.last=0;continue}   /* unseen time is not caught up: a player carries on from the frame it held */
 
  if(p.kind==='canvas'){if(p.el.dataset.held){p.last=0;continue}live=true;if(!p.last)p.last=ts;const sp=pst(p.id).sp;p.acc+=Math.min(Math.max(0,ts-p.last),250)*sp;p.last=ts;
   let f=p.fr,g=0;while(p.acc>=p.durs[f]&&g++<p.ns){p.acc-=p.durs[f];f=nextF(p,f)}if(f!==p.fr)draw(p,f);else if(p.lf)readout(p);due=Math.min(due,dueOf(p,sp))}
  else if(p.kind==='video'&&!p.el.paused){live=true;due=0;readout(p)}}
 /* art at 12 fps needs no 60 looks a second: rest until shortly before the next frame is due (at most 150 ms: time over 250 ms is dropped above),
    then follow the screen's own frames again, so a frame changes on the same screen frame as before */
 if(live){if(due>50)NAP=setTimeout(()=>{NAP=0;kick()},Math.min(150,due-26));else RAF=requestAnimationFrame(tick)}}
function hold(p,on){const e=p.el,t=pst(p.id);t.held=on;if(on){e.dataset.held='1';if(p.kind==='video')e.pause()}else{delete e.dataset.held;p.last=0;if(p.kind==='video'&&e.__vis!==false)oaPlay(e)}
 p.card.classList.toggle('held',on);syncCtl(p);kick()}
function setSpeed(p,sp){if(p.kind==='canvas'&&p.last&&!p.el.dataset.held){const now=performance.now();p.acc+=Math.min(Math.max(0,now-p.last),250)*pst(p.id).sp;p.last=now}   /* the time until now ran at the old speed */
 pst(p.id).sp=sp;if(p.kind==='video')p.el.playbackRate=sp;syncCtl(p);kick()}
function stepBy(p,d){hold(p,true);if(p.kind==='canvas'){const L=(lgOf(p)+d+p.n)%p.n;let f=p.fr;if(p.lf){f=0;while(f+1<p.lf.length&&p.lf[f+1]<=L)f++;p.acc=(L-p.lf[f])*p.unit+1}else{f=L;p.acc=0}draw(p,f)}else{const e=p.el,dur=e.duration||0;if(!dur)return;const f=(frameOf(p)+d+p.n)%p.n;
  e.currentTime=Math.min(dur-.001,(f+.5)/p.n*dur);e.addEventListener('seeked',()=>readout(p),{once:true})}}

function syncCtl(p){const c=p.ctl,t=pst(p.id);if(!c)return;c.classList.toggle('off',!p.live);
 for(const b of c.querySelectorAll('[data-sp]'))b.classList.toggle('on',+b.dataset.sp===t.sp);
 const pb=c.querySelector('[data-act="play"]'),nh=t.held?PLAYSVG:PAUSESVG;if(pb.dataset.s!==nh){pb.dataset.s=nh;pb.innerHTML=nh}pb.title=t.held?'Play':'Pause';pb.setAttribute('aria-label',pb.title);readout(p)}
function ctlRow(){const b=(a,t,x)=>h('button',{type:'button','data-act':a,title:t,'aria-label':t},x);
 return h('div',{class:'ctl off'},b('play','Pause'),h('span',{class:'sp'},...[.25,.5,1,2].map(v=>h('button',{type:'button','data-sp':v,title:'Speed '+v+'x'},v+'\u00d7'))),
  b('back','One frame back',icon('back')),b('fwd','One frame forward',icon('next')),h('span',{class:'rd'}))}
/* The chosen zoom always applies: the media is native size x zoom on every card. A card grows with its media up to the full width of the
   cards area (CSS: max-width 100%); beyond that the stage scrolls sideways inside the card (drag to pan, Shift+wheel). `pan` marks a stage that does. */
const fitCards=box=>{const gs=Array.isArray(box)?box.flatMap(c=>[...c.querySelectorAll('.stage')]):[...(box||document).querySelectorAll(box?'.stage':'.view.on .card:not(.late) .stage')].map(g=>[g,`${g.clientWidth} ${g.firstElementChild?g.firstElementChild.offsetWidth:0} ${zoom}`]).filter(([g,k])=>{const same=g._fit===k;g._fit=k;return!same||box&&!Array.isArray(box)}).map(x=>x[0]);gs.forEach(g=>g.classList.remove('snug'));const over=gs.map(g=>g.scrollWidth-g.clientWidth);gs.forEach((g,i)=>{g.classList.toggle('pan',over[i]>4);g.classList.toggle('snug',over[i]>0&&over[i]<=4)})};   /* all reads, then all writes. snug: 1 to 4 px too wide, the side padding gives way instead of a scrollbar. A card whose sizes are those of the last time is left alone (that would lay the page out twice more), unless it is the one asked for: it may have a new picture */
/* drag the stage to pan it when the media is wider than the card; the click that ends a drag must not toggle pause */
function panStage(el){const g=el.querySelector('.stage');g.addEventListener('dragstart',e=>e.preventDefault());
 g.addEventListener('pointerdown',e=>{const q=g.getBoundingClientRect(),y=e.clientY;if(e.button!==0||g.scrollWidth<=g.clientWidth+1||y>=q.top+g.clientTop+g.clientHeight&&y<=q.bottom)return;   /* not on its scrollbar */
  const x=e.clientX,sl=g.scrollLeft;let moved=false;
  const mv=ev=>{if(!ev.buttons){up();return}const dx=ev.clientX-x;if(!moved&&Math.abs(dx)>4){moved=true;g.classList.add('drag')}if(moved)g.scrollLeft=sl-dx};
  const up=()=>{removeEventListener('pointermove',mv);removeEventListener('pointerup',up);removeEventListener('pointercancel',up);g.classList.remove('drag');
   if(moved){el.__drag=1;setTimeout(()=>{el.__drag=0},60)}};
  addEventListener('pointermove',mv);addEventListener('pointerup',up);addEventListener('pointercancel',up)})}
function ctlClick(e,card){if(MORE&&card._a&&e.target.closest('.mbox')){rvOpen(card._a);return true}const p=card._pl,b=e.target.closest('.ctl button');if(!b||!p||!p.live)return false;
 if(b.dataset.act==='play')hold(p,!pst(p.id).held);else if(b.dataset.sp)setSpeed(p,+b.dataset.sp);else if(b.dataset.act==='back')stepBy(p,-1);else if(b.dataset.act==='fwd')stepBy(p,1);return true}
/* WHICH PATH A CARD PLAYS, decided here and nowhere else: true = the canvas player (frames drawn from the export's own strip with its own
   delays, so the loop is a plain draw of frame 0 over the last frame: no decoder seek), false = its <video>. Every card that has a frame strip
   (a GIF / WebP of several frames: its sheet delays) plays on the canvas, also when it has an mp4; the <video> is only for an mp4 with no strip. */
const useCanvas=a=>!!(a.pdurs&&a.pdurs.length>1&&window.Image)||!vidSrc(a);
/* a card's media element and its player; the card's own control row is wired to it */
function animMedia(a,card){const sz=`width:calc(${a.w}px * var(--zp));height:calc(${a.h}px * var(--zp))`,id=card.dataset.pid,t=pst(id),src=vidSrc(a),
  p={id,card,ctl:card.querySelector('.ctl'),rd:card.querySelector('.rd'),m:a,live:false,kind:'img',n:a.frames||0,fr:t.fr||0,acc:0,last:0};
 const wire=el=>{p.el=el;card._pl=p;PLAYERS.add(p);if(IO){el.__vis=el.__vis!==false;IO.observe(el)}if(t.held)el.dataset.held='1';card.classList.toggle('held',!!t.held);syncCtl(p);kick();return el};
 const img=()=>{const e=h('img',{loading:'lazy',src:`/f/${a.id}?v=${a.v}`,alt:a.name,style:sz}),still=!!(t.held&&a.pdurs&&a.pdurs.length>1);let d=a.pdurs,pu=a.punit;if(still)e.style.opacity=0;   /* a paused card shows no running image */
  if(d&&d.length>1&&window.Image){let go=false;e.__want=async()=>{if(go)return;go=true;const st=new Image(),
   fail=()=>{bare();if(t.held&&card._pl===p&&!p.live){t.held=false;delete e.dataset.held;card.classList.remove('held');syncCtl(p)}},bare=()=>{e.style.opacity='';const k=e.parentNode&&e.parentNode.querySelector('canvas.still');if(k)k.remove()};
   /* an old version's sheet counts every frame, its file keeps one for identical neighbours: the file's own delays are asked for when it is shown */
   if(a.lazy){try{d=(await api('/durs/'+a.id)).durs}catch(x){oaNote('the times of '+a.name,x);d=[]}if(d.length<2){fail();return}if(a.frames&&a.ms&&d.length<a.frames)pu=a.ms/a.frames}
   const swap=ends=>{if(!e.isConnected||card._pl.m!==a)return;const c=Math.min(d.length,8);
    if(st.naturalWidth!==c*a.w||st.naturalHeight!==Math.ceil(d.length/8)*a.h){fail();return}bare();   /* a strip of another length: the plain image is right */
    const cv=h('canvas',{width:a.w,height:a.h,style:sz,'aria-label':a.name,'data-nw':a.w,'data-nh':a.h});Object.assign(p,{kind:'canvas',el:cv,cx:cv.getContext('2d'),strip:st,durs:d,ns:d.length,n:d.length,live:true,fr:Math.min(pst(id).fr||0,d.length-1),acc:0});
    if(pu){let c=0;p.unit=pu;p.lf=d.map(x=>{const r=Math.round(c/pu);c+=x;return r});p.n=Math.round(c/pu)}
    p.skip=d[d.length-1]<=1.5*(p.unit||Math.min(...d))&&sameEnds(ends,a);   /* decided once; a last frame held longer than one frame is a pause: it plays in full */
    p.cx.imageSmoothingEnabled=false;p.cx.globalCompositeOperation='copy';if(IO)IO.unobserve(e);e.replaceWith(cv);cv.__vis=e.__vis;if(IO)IO.observe(cv);if(pst(id).held)cv.dataset.held='1';draw(p,p.fr);syncCtl(p);kick()};
    const u=`/strip/${a.id}?w=${a.w}&h=${a.h}&v=${a.v}`;st.onload=()=>Promise.all([endsOf(u,a,d.length),st.decode().catch(e=>oaNote('the frames of '+a.name,e))]).then(([ends])=>swapSoon(()=>swap(ends)));st.onerror=fail;st.src=u};if(!IO)e.__want()}
  return e};
 if(useCanvas(a)||!src)return wire(img());
 const v=a.video||{},e=h('video',{loop:'',muted:'',playsinline:'',preload:'auto','data-vid':a.id,style:sz,'aria-label':a.name,src,'data-nw':a.w,'data-nh':a.h});
 e.muted=true;e.loop=true;
 /* a still of frame 0 under the video (same box, drawn once): a frame the decoder drops at the loop seek shows the pose, not the stage colour */
 e.addEventListener('loadeddata',()=>{if(!e.isConnected||!e.videoWidth||(v.webm&&e.getAttribute('src')===e.dataset.s2))return;let k=e.parentNode&&e.parentNode.querySelector('canvas.still');
  if(!k&&e.parentNode){k=h('canvas',{class:'still',width:e.videoWidth,height:e.videoHeight,style:sz,'data-nw':a.w,'data-nh':a.h,'aria-hidden':'true'});e.after(k)}
  if(k)try{k.getContext('2d').drawImage(e,0,0)}catch(x){oaNote('the still of '+a.name,x)}},{once:true});
 if(v.mp4&&v.webm){e.dataset.s1=`/f/${v.mp4.id}?v=${v.mp4.v}`;e.dataset.s2=`/f/${v.webm.id}?v=${v.webm.v}`}
 e.addEventListener('error',()=>{if(e.isConnected){p.kind='img';p.live=false;const only=[v.mp4,v.webm].some(x=>x&&x.id===a.id);
  e.replaceWith(wire(only?h('div',{class:'mute',style:sz+';display:grid;place-items:center'},'not playable'):img()))}},{once:true});
 e.addEventListener('loadedmetadata',()=>{e.playbackRate=t.sp;if(t.fr&&e.duration)e.currentTime=Math.min(e.duration-.001,(t.fr+.5)/(p.n||1)*e.duration);readout(p)},{once:true});
 Object.assign(p,{kind:'video',live:true});if(!t.held){e.autoplay=true;oaPlay(e)}return wire(e)}
/* morph's copies of the old cards are stills: a cloned <video> would load its file again (a blank flash and a decoder each);
   it and a player <canvas> become a <canvas> of the frame the source shows now, at the same size */
function stillify(src,c){const sv=[...src.querySelectorAll('video,canvas')],cv=[...c.querySelectorAll('video,canvas')];
 cv.forEach((x,i)=>{const o=sv[i];if(!o)return;if(x.tagName==='VIDEO'){x.removeAttribute('src');x.removeAttribute('autoplay');x.load()}
  const k=document.createElement('canvas');k.width=+o.dataset.nw||o.width||1;k.height=+o.dataset.nh||o.height||1;k.className=o.className;k.style.cssText=o.style.cssText;
  try{k.getContext('2d').drawImage(o,0,0,k.width,k.height)}catch(e){oaNote('the still of a closing card',e)}x.replaceWith(k)})}
function syncVideos(){for(const e of document.querySelectorAll('video[data-vid]')){const s=e.dataset.s2;if(!s)continue;const want=document.documentElement.classList.contains('light')?e.dataset.s2:e.dataset.s1;
  if(!want||e.getAttribute('src')===want)continue;if(want===e.dataset.s2)e.parentNode.querySelectorAll('canvas.still').forEach(x=>x.remove());const t=e.currentTime,was=!e.paused&&!e.dataset.held,rate=e.playbackRate;e.setAttribute('src',want);
  e.addEventListener('loadedmetadata',()=>{e.currentTime=t;e.playbackRate=rate;if(was&&e.__vis!==false)oaPlay(e)},{once:true})}}
document.addEventListener('visibilitychange',()=>{for(const p of PLAYERS)p.last=0;kick()});
/* A card's Version menu (Current, then each export of the same name in a prev folder of its own, newest first) and Part menu
   (Whole, each solo part of the version shown, then the tests a PART_OF file attaches). Choices are per card and per
   session (CHOICE, by the card's key), so a re-scan that rebuilds nothing, or rebuilds the card, keeps them. A choice
   swaps the media, pills, size line and files of the card (through morph); the media box keeps the version's size. */
const CHOICE=new Map();
function shownOf(a){const c=CHOICE.get(a.id)||{},vv=(a.variants||[]).find(x=>x.suffix===c.sp),v=(c.ver&&(a.versions||[]).find(x=>x.key===c.ver))||vv||a;let m=null;
 if(c.part&&c.part.startsWith('p:'))m=(v.parts||[]).find(p=>'p:'+p.name===c.part);else if(c.part)m=(a.tests||[]).find(t=>'t:'+t.id===c.part);
 return{v,m:m||v,ver:v===a||v===vv?'':v.key,sp:v===vv?c.sp:'',part:m?c.part:''}}
const hasParts=a=>!!((a.parts||[]).length||(a.versions||[]).some(v=>(v.parts||[]).length)||(a.tests||[]).length);
function fillCard(el,a,old){const{v,m,ver,part,sp}=shownOf(a),sec=m.ms?(m.ms/1000).toFixed(1)+' s':'? s',tag=t=>h('span',{class:'tag'},t);
 const box=el.querySelector('.mbox');box.style.cssText=`width:calc(${Math.max(v.w,m.w)}px * var(--zp));height:calc(${Math.max(v.h,m.h)}px * var(--zp))`;
 for(const q of PLAYERS)if(q.card===el)PLAYERS.delete(q);
 /* the frame shown until now stays until the new strip is there, so a re-export or a picked version never blinks */
 const o=(old||el).querySelector('.mbox canvas:not(.still)'),k=o&&o.width===m.w&&o.height===m.h&&useCanvas(m)&&m.pdurs&&m.pdurs.length>1?h('canvas',{class:'still',width:m.w,height:m.h,style:o.style.cssText,'data-nw':m.w,'data-nh':m.h,'aria-hidden':'true'}):null;
 if(k)k.getContext('2d').drawImage(o,0,0);
 const me=animMedia(m,el);box.replaceChildren(me);if(k){me.style.opacity=0;box.append(k)}if(el.isConnected)fitCards(el);
 for(const b of el.querySelectorAll('.spd button'))b.classList.toggle('on',!ver&&(b.dataset.sp||'')===sp);
 el.querySelector('.tags').replaceChildren(tag(`${m.frames||'?'} frames`),tag(`${m.fps||'?'} fps`),tag(sec));
 el.querySelector('.szl').textContent=`${m.w}\u00d7${m.h} px \u00b7 ${ampm(m.date)}`;el.querySelector('.szl').title=`output/${m.where||m.folder}/`;
 el.querySelector('.files').replaceChildren(...m.links.map(l=>h('a',{href:`/f/${l.id}?v=${l.v||m.v}`,target:'_blank',title:'Open in the browser'},`${l.name} \u00b7 ${l.kb>=1024?(l.kb/1024).toFixed(1)+' MB':l.kb+' KB'}`)));
 const vb=el.querySelector('.vbtn[data-k="ver"] .v'),pb=el.querySelector('.vbtn[data-k="part"] .v');
 if(vb)vb.textContent=ver||'Current';if(pb)pb.textContent=part?m.name:'Whole'}
function animCard(a,old){const vs=(a.versions||[]).length,ps=hasParts(a);
 const btn=(k,label,title)=>{const b=h('button',{class:'vbtn','data-k':k,'aria-haspopup':'menu','aria-expanded':'false',title},h('span',{class:'k'},label),h('span',{class:'v'}));b.insertAdjacentHTML('beforeend',CHEV);return b};
 const vr=a.variants||[],fl=x=>`${x.fps||'?'} fps`,
  spd=vr.length?h('div',{class:'spd',role:'group','aria-label':'Speed variants'},h('button',{type:'button','data-sp':'',title:'output/'+a.where+'/'},fl(a)),...vr.map(x=>h('button',{type:'button','data-sp':x.suffix,title:'output/'+x.where+'/'+x.name},`${x.suffix} \u00b7 ${fl(x)}`))):null;
 const el=h('div',{class:'card anim','data-sig':animSig(a),'data-pid':a.id},
  h('div',{class:'stage'},h('div',{class:'mbox',title:'Open in Review'})),ctlRow(),
  h('div',{class:'chead'},h('h3',{},a.name),h('div',{class:'tags'})),
  vs||ps||spd?h('div',{class:'picks'},spd,vs?btn('ver','Round',`${vs} older round${vs===1?'':'s'} in output/${a.folder}/prev*/`):null,ps?btn('part','Part','Each part of the animation on its own, and tests of it'):null):null,
  h('div',{class:'mute small szl'}),h('div',{class:'files'}));
 panStage(el);el.addEventListener('click',e=>{if(el.__drag)return;if(ctlClick(e,el))return;const sb=e.target.closest('.spd button');if(sb){pick(el,a,'sp',sb.dataset.sp);return}const b=e.target.closest('.vbtn');if(b)openPick(b,el,a,b.dataset.k)});if(MORE)MORE.card(el,a);fillCard(el,a,old);return el}
function closePick(q){const m=$('#pickmenu');if(m)dropMenu(m,q)}
function openPick(btn,el,a,kind){const was=$('#pickmenu'),same=!!was&&was._btn===btn;closePick(!same);if(same)return;
 const s=shownOf(a),cur=kind==='ver'?s.ver:s.part;
 const item=(k,label,n,title)=>h('button',{class:k===cur?'on':'',role:'menuitemradio','aria-checked':k===cur,'data-k':k,title:title||null},h('span',{},label),n?h('span',{class:'n'},n):null);
 const its=kind==='ver'?[item('','Current',ampm(a.date)),h('hr'),...a.versions.map(x=>item(x.key,x.key,ampm(x.date),`output/${x.where}/`))]
  :[item('','Whole'),...(s.v.parts||[]).map(p=>item('p:'+p.name,p.name,null,`output/${p.where}/`)),
    ...((a.tests||[]).length?[h('hr'),h('div',{class:'lab'},'Tests'),...a.tests.map(t=>item('t:'+t.id,t.name,t.folder,`A test in output/${t.folder}/`))]:[])];
 const m=h('div',{class:'oamenu pickmenu',id:'pickmenu',role:'menu'},...its);
 m.addEventListener('click',e=>{const b=e.target.closest('button');if(b){closePick();pick(el,a,kind,b.dataset.k);btn.focus({preventScroll:true})}});showMenu(m,btn,closePick)}
function pick(el,a,kind,k){const s=shownOf(a),c=Object.assign({},CHOICE.get(a.id)||{});
 if(kind==='sp'){if(s.sp===k&&!s.ver)return;c.sp=k;c.ver=''}
 else if(kind==='ver'){if(s.ver===k)return;c.ver=k;c.sp='';const v=(k&&(a.versions||[]).find(x=>x.key===k))||a;if(c.part&&c.part.startsWith('p:')&&!(v.parts||[]).some(p=>'p:'+p.name===c.part))c.part=''}
 else{if(s.part===k)return;c.part=k}
 CHOICE.set(a.id,c);pst(a.id).fr=0;morph(()=>fillCard(el,a))}
addEventListener('mousedown',e=>{const m=$('#pickmenu');if(m&&!m.contains(e.target)&&!m._btn.contains(e.target))closePick()},true);
addEventListener('keydown',e=>{if(e.key==='Escape'&&$('#pickmenu')){e.preventDefault();closePick()}});
addEventListener('blur',()=>closePick());$('#scroller').addEventListener('scroll',()=>closePick(),{passive:true});
function reqSig(r){return JSON.stringify([r.title,r.same,r.same_as,r.done,r.prompt,r.attach.map(a=>[a.name,a.id,a.v,a.ok]),r.results.map(x=>[x.name,x.state])])}
function counts(r){const s=r.results.filter(x=>x.state==='saved').length,j=r.results.filter(x=>x.state==='rejected').length;return{s,j,n:r.results.length,all:!!r.done,full:r.results.length>0&&s===r.results.length}}
function reqCard(r,old){
 const k=r.attach.length,c=counts(r),okImgs=k>0&&r.attach.every(a=>a.ok);
 const sent=h('input',{type:'checkbox'});sent.checked=store.get('sent:'+r.id,'0')==='1';sent.onchange=()=>store.set('sent:'+r.id,sent.checked?'1':'0');
 const bi=h('button',{class:'pbtn pri'},k>1?`Copy all ${k} images`:'Copy the image');bi.disabled=!okImgs;if(!okImgs)bi.title=k?'Not found: '+r.attach.filter(a=>!a.ok).map(a=>a.name).join(', '):'This request has no image';
 bi.onclick=async()=>{bi.disabled=true;try{const j=await api('/api/copy-images',{id:r.id});press(bi,'Copied','ok');
   toast(`${j.count} image${j.count>1?'s':''} on the clipboard`,[`${j.names.join(', ')}. Click in Gemini and press Ctrl+V.`],'ok')}
  catch(e){press(bi,'Not copied','bad');toast('Could not copy the images',e.message,'error')}finally{bi.disabled=!okImgs}};
 const bp=h('button',{class:'pbtn'},'Copy prompt');
 bp.onclick=async()=>{try{const j=await api('/api/copy-prompt',{id:r.id});press(bp,'Copied','ok');toast('Prompt on the clipboard',[`${j.chars} characters. Press Ctrl+V in Gemini and send.`],'ok')}
  catch(e){press(bp,'Not copied','bad');toast('Could not copy the prompt',e.message,'error')}};
 const state=c.all?h('span',{class:'tag ok'},c.full?'all saved':'done'):c.j?h('span',{class:'tag bad'},`${c.j} rejected`):c.s?h('span',{class:'tag'},`${c.s} of ${c.n} saved`):null;
 const el=h('div',{class:'card req'+(c.all?' done':''),'data-sig':reqSig(r),'data-id':r.id},
  h('div',{class:'chead'},h('h3',{},h('span',{class:'num'},r.n),r.title),
   h('div',{class:'tags'},h('span',{class:'tag'+(r.same?' warn':'')},r.same?(r.same_as?'same chat as request '+r.same_as:'same chat as the request before'):'new chat'),state)),
  h('div',{class:'thumbs'},r.attach.map((a,i)=>h('figure',{class:'thumb'},h('div',{class:'pic'},a.ok?h('img',{src:`/f/${a.id}?v=${a.v}`,alt:a.name,width:a.size&&a.size[0],height:a.size&&a.size[1]}):h('div',{class:'miss'},'missing'),h('span',{class:'ord'},i+1)),h('figcaption',{title:a.name},a.name)))),
  h('div',{class:'actions'},bi,bp,h('label',{class:'sent'},sent,'Sent to Gemini')),
  c.n?h('div',{class:'wfh'},(()=>{const v=r.results.filter(x=>/\.(mp4|webm|mov)$/i.test(x.name)).length,i=c.n-v,w=(n,t)=>n?`${n} ${t}${n===1?'':'s'}`:'';return'Gemini gives back '+[w(i,'image'),w(v,'video')].filter(Boolean).join(' and ')})()):null,
  h('div',{class:'chips'},r.results.map(x=>h('span',{class:'chip '+x.state,title:{saved:'in source/',rejected:'failed the check: in source/rejected/',missing:'not saved yet',redo:'a drawing with this name is in source/, but the card asks for a new one'}[x.state]},h('i'),x.name+(x.state==='redo'?' \u00b7 redo wanted':'')))),
  h('details',{class:'fold',open:old&&old.querySelector('details.fold[open]')?'':null},h('summary',{},`Prompt text \u00b7 ${r.chars} characters`),h('pre',{},r.prompt)));
 if(MORE)MORE.req(el,r,sent);return el}
/* put the children in this order, touching only those that are new, gone or moved: a card taken out and put back loses its focus and its place */
function place(box,out){const keep=new Set(out);for(const e of[...box.children])if(!keep.has(e))e.remove();
 out.forEach((e,i)=>{if(box.children[i]!==e)box.insertBefore(e,box.children[i]||null)})}
const CTRLS='button,summary,input,a';
function keyed(box,items,sig,make,key){
 const old=new Map([...box.children].filter(e=>e.dataset.key).map(e=>[e.dataset.key,e])),out=[],act=document.activeElement,after=[];
 for(const it of items){const k=key(it),e=old.get(k);if(e&&e.dataset.sig===sig(it)){out.push(e);continue}
  const n=make(it,e);n.dataset.key=k;out.push(n);if(!e)continue;   /* rebuilt: the focused control and the sideways scroll carry over */
  const i=e.contains(act)?[...e.querySelectorAll(CTRLS)].indexOf(act):-1,g=e.querySelector('.stage'),sl=g?g.scrollLeft:0;
  if(i>=0||sl)after.push(()=>{const c=n.querySelectorAll(CTRLS)[i];if(c)c.focus({preventScroll:true});if(sl)n.querySelector('.stage').scrollLeft=sl})}
 place(box,out);after.forEach(f=>f())}
/* the cards of Animations and the sections of Testing, in the order they stand there. The Review screen lists them and steps through them with the same two (q: its own search instead of the page's) */
function animsOf(s,q){const x=s.animations.filter(a=>!ch||a.char===ch);return MORE?MORE.list('anims',x,q):x}
function testsOf(s,q){let ts=(s.tests||[]).filter(a=>!ch||a.char===ch);if(MORE)ts=MORE.list('tests',ts,q);
 const by=new Map();for(const a of ts){let g=by.get(a.folder);if(!g)by.set(a.folder,g={folder:a.folder,t:0,items:[]});g.items.push(a);g.t=Math.max(g.t,a.mtime)}
 return[...by.values()].sort((x,y)=>y.t-x.t)}
function renderAnims(s){const al=$('#alist'),an=animsOf(s);
 if(!an.length){const why=MORE&&MORE.none()||(ch&&s.animations.length?`No finished animation of ${ch} yet. Pick All animations (left of the tabs) to see the others.`:'');
  al.replaceChildren(h('div',{class:'empty card'},why||'No animation here yet. Put a GIF or WebP into a folder of its own inside output, for example output/walk/walk.gif, and it shows up here by itself.',!why&&s.groups.length?h('button',{class:'pbtn',onclick:()=>setView('reqs')},'See the requests'):null))}
 else{if(al.querySelector('.empty'))al.replaceChildren();keyed(al,an,animSig,animCard,a=>a.id)}
 $('#na').textContent=an.length;const br=s.broken||[],nb=s.nbroken||br.length,ac=$('#acmp');
 ac.textContent=[an.length?`${ch?ch+' \u00b7 ':''}${an.length} finished \u00b7 ${MORE?MORE.order():'newest first'}`:'',nb?`${nb} not readable`:''].filter(Boolean).join(' \u00b7 ');
 ac.title=br.length?'These exports could not be read (broken, or still being written): '+br.join(', ')+(nb>br.length?` and ${nb-br.length} more`:''):''}
/* Testing: the exports of the TESTING folders (lab-*) and part-sized exports, one section per folder, newest first */
function renderTests(s){const tl=$('#tlist'),gs=testsOf(s),nt=gs.reduce((n,g)=>n+g.items.length,0);
 $('#nt').textContent=nt;$('#tcmp').textContent=nt?`${ch?ch+' \u00b7 ':''}${nt} test${nt===1?'':'s'} \u00b7 newest folder first`:'';
 if(!nt){tl.replaceChildren(h('div',{class:'empty card'},MORE&&MORE.none()||(ch&&(s.tests||[]).length?`No test of ${ch}. Pick All animations (left of the tabs) to see the others.`:'No tests yet. They appear here by themselves as soon as Claude has made one.')));return}
 const secs=new Map([...tl.children].filter(e=>e.dataset.file).map(e=>[e.dataset.file,e]));const out=[];
 for(const g of gs){let sec=secs.get(g.folder);if(!sec)sec=h('div',{'data-file':g.folder},h('div',{class:'sect'}),h('div',{class:'anims'}));
  sec.querySelector('.sect').textContent=`output/${g.folder}/ \u00b7 ${g.items.length} test${g.items.length===1?'':'s'}`;keyed(sec.querySelector('.anims'),g.items,animSig,animCard,a=>a.id);out.push(sec)}
 place(tl,out)}
function renderReqs(s){const rl=$('#rlist');const all=reqsOfAll(s).filter(r=>(!ch||r.char===ch)&&(!MORE||MORE.hit(r)));
 $('#nr').textContent=all.length;const todo=all.filter(r=>!counts(r).all).length,R=reqTabs(s),cur=R.cur;paintSub(R);
 $('#rcmp').textContent=`${all.length} request${all.length===1?'':'s'} \u00b7 ${todo} to do`;const ur=s.unread||[];$('#rcmp').title=ur.length?'No prompt text found for: '+ur.join(', '):'';
 if(!all.length){rl.replaceChildren(h('div',{class:'empty card'},MORE&&MORE.none()||(ch&&s.groups.length?`No request for ${ch}. Pick All animations (left of the tabs) to see the others.`:'No requests yet. They appear here by themselves as soon as Claude needs a drawing from Gemini.')));return}
 if(!cur){rl.replaceChildren(h('div',{class:'empty card'},'Every request has all its results saved. Pick All to see them.'));return}
 /* the picked tab: its requests under the name of the file they are in (To do leaves the saved ones out) */
 const want=[];for(const t of cur.done||[cur.t])for(const[file,fr]of t.files){const rs=cur.done?fr:fr.filter(r=>rf==='all'||!counts(r).all);
  if(rs.length)want.push({key:t.name+'|'+file,label:(cur.done?t.name+' \u00b7 ':'')+file,rs})}
 const secs=new Map([...rl.children].filter(e=>e.dataset.file).map(e=>[e.dataset.file,e]));const out=[];
 for(const {key,label,rs} of want){let sec=secs.get(key);if(!sec){sec=h('div',{'data-file':key},h('div',{class:'sect'},label),h('div',{class:'reqs'}))}
  sec.querySelector('.sect').textContent=`${label} \u00b7 ${rs.length} request${rs.length===1?'':'s'}`;keyed(sec.querySelector('.reqs'),rs,reqSig,reqCard,r=>r.id);out.push(sec)}
 place(rl,out)}
/* Fixes: the requests of prompts/fix-requests.md (the server lists them apart), all shown, done ones dimmed */
let showDone=false;   /* the "Done (n)" toggle of the Fixes title row: off by default, not remembered */
function renderFixes(s){const fl=$('#flist'),all=(s.fixes||[]).filter(r=>!ch||r.char===ch),open=all.filter(r=>!r.done),nd=all.length-open.length,fx=showDone?all:open;
 $('#nf').textContent=open.length;$('#fcmp').textContent=open.length?`${open.length} open`:'';
 const db=$('#fdone');db.textContent=`Done (${nd})`;db.hidden=!nd;db.classList.toggle('on',showDone);db.setAttribute('aria-pressed',showDone);if(!nd)showDone=false;
 if(!fx.length){fl.replaceChildren(h('div',{class:'empty card'},ch&&(s.fixes||[]).some(r=>!r.done&&r.char!==ch)?`No open fixes for ${ch}. Pick All animations (left of the tabs) to see the others.`:'No open fixes.'));return}
 if(fl.querySelector('.empty'))fl.replaceChildren();keyed(fl,fx,reqSig,reqCard,r=>r.id)}
$('#fdone').addEventListener('click',()=>{showDone=!showDone;morph(()=>renderFixes(last))});
/* Version history (Overarch's): the app's saved code (pixelver.py). Show changes: a diff to the code now; Restore asks,
   keeps the code it replaces as a version and restarts the app. Shown only when the hub keeps versions. */
const kb=n=>n<1024?n+' B':n<1048576?(n/1024).toFixed(1)+' KB':n<1073741824?(n/1048576).toFixed(1)+' MB':(n/1073741824).toFixed(1)+' GB';
function diffBody(r){if(!r.lines.length)return h('p',{class:'mute'},'No differences: this version matches the code as it is now.');
 return[h('p',{class:'mute',style:'margin:0 0 8px'},`${r.added} line${r.added===1?'':'s'} added and ${r.removed} removed since this version${r.cut?' (long diff cut)':''}.`),
  h('pre',{class:'oadiff'},...r.lines.flatMap((l,i)=>[i?'\n':'',h('span',{class:l.startsWith('@@')?'h':l.startsWith('+')&&!l.startsWith('+++')?'a':l.startsWith('-')&&!l.startsWith('---')?'d':''},l)]))]}
/* v.old: a version before 1.3.0. Its window needs WebView2 (Microsoft's), which Easel no longer uses: shown greyed out, never put back. */
function verRow(v){const same=v.current&&v.running!==false,bd=h('button',{class:'pbtn','data-oas-diff':v.id},'Show changes'),br=h('button',{class:'pbtn'+(same?'':' pri'),'data-oas-restore':v.id},same?'In use now':v.old?'Too old':'Restore');br.disabled=same||!!v.old;if(v.old&&!same)br.classList.remove('pri');
 bd.onclick=async()=>{bd.disabled=true;try{const x=await api('/api/history.diff',{id:v.id});modal(diffBody(x),{title:'Changes since '+ampm(v.date),wide:true,from:bd})}
  catch(e){toast('No changes shown',e.message,'error')}finally{bd.disabled=false}};
 br.onclick=async()=>{if(!await confirm_(`Put back the version from ${ampm(v.date)}? The code now is kept as a version, so you can undo this.`,{title:'Restore version',ok:'Restore'}))return;
  br.disabled=true;try{const j=await api('/api/history.restore',{id:v.id});press(br,'Restored','ok');
   toast('Restored. The code it replaced is saved as a version.',[j.window?'The app restarts now on the version of '+ampm(j.date)+'.':'Close Easel and open it again to use it.'],'ok');
   if(j.window&&window.pywebview&&pywebview.api&&pywebview.api.win_close)setTimeout(()=>pywebview.api.win_close(),1500)}
  catch(e){br.disabled=false;press(br,'Not restored','bad');toast('Not restored',e.message,'error')}};
 return h('div',{class:'oasver'+(v.old?' gone':''),'data-id':v.id},
  h('div',{},h('b',{},ampm(v.date)),(v.running===undefined?v.current:v.running)?h('span',{class:'tag ok'},'in use now'):null,v.good?h('span',{class:'tag'},'opened fine'):h('span',{class:'tag warn'},'not opened yet'),
   h('div',{class:'mute'},(ampm(v.label)||'Saved automatically')+' \u00b7 '+v.files+' file'+(v.files===1?'':'s')),
   v.old?h('div',{class:'mute'},v.old):null),
  h('div',{class:'acts'},bd,br))}
function renderVers(s){const vs=s.versions,card=$('#vcard'),box=$('#vrows');card.hidden=!vs;if(!vs)return;
 const sig=JSON.stringify(vs.map(v=>[v.id,v.label,v.good,v.current,v.running,v.old]));if(box.dataset.sig===sig)return;box.dataset.sig=sig;
 $('#vcmp').textContent=vs.length?`${vs.length} saved \u00b7 newest first`:'';
 box.replaceChildren(...(vs.length?vs.map(verRow):[h('div',{class:'empty'},'No saved versions yet. The app saves its code each time it opens changed, and it can be put back here.')]))}
/* Beta build (Overarch's): in the main app a button that opens it; in the beta itself, a row that says so */
function renderBeta(s){const be=s.beta,card=$('#bcard'),box=$('#brows');card.hidden=!be;if(!be)return;
 const sig=JSON.stringify(be);if(box.dataset.sig===sig)return;box.dataset.sig=sig;const when=be.built?`Built ${ampm(be.built)}.`:'';
 const row=(label,ctl,hint)=>h('div',{class:'srow'},h('div',{},h('div',{class:'slab'},label),hint?h('div',{class:'mute shint'},hint):null),h('div',{class:'sctl'},ctl));
 if(be.here){box.replaceChildren(row('This is the beta',h('span',{class:'pill'},'Beta'),`${when} ${be.note||''} It shows your real files and changes none of them (the settings here are the main app's too); it keeps no versions and makes no backups (the main app does).`));return}
 const bt=h('button',{class:'pbtn',id:'sBeta'},'Open beta build');bt.disabled=!be.available;
 bt.onclick=async()=>{bt.disabled=true;bt.textContent='Opening\u2026';let r;try{r=await api('/api/beta.open',{})}catch(e){r={error:e.message}}
  if(r.error)toast(r.error,'','warn');else toast('The beta is opening in its own window','','ok');
  setTimeout(()=>{bt.disabled=false;bt.textContent='Open beta build'},r.error?0:3000)};
 box.replaceChildren(row('Newest version',bt,be.available?`${when} ${be.note||''}`:'There is no beta build right now.'),
  ...(be.available?[h('p',{class:'note',style:'margin:10px 0 0'},'Not finished, so expect rough edges. It opens in its own window on your real files, changes none of them, and keeps no versions or backups.')]:[]))}
/* Backups (Overarch's): the project's own work zipped once a day at the start, and with Back up now */
function renderBackups(s){const b=s.backups,card=$('#kcard'),box=$('#krows');card.hidden=!b;if(!b)return;
 const sig=JSON.stringify([b.keep,b.keep_manual,b.folder,b.backups.length,b.backups.slice(0,14)]);if(box.dataset.sig===sig)return;box.dataset.sig=sig;
 $('#knote').innerHTML='';$('#knote').append('The app zips your drawings, prompts and scripts once a day when it starts (not renders and layers: the scripts make those again). It keeps every backup from the last '+b.keep+' days that have one, plus the '+b.keep_manual+' newest made with Back up now, in ',h('code',{},b.folder),'. Zips it did not make are never deleted.');
 $('#kcmp').textContent=b.backups.length?`${b.backups.length} zip${b.backups.length===1?'':'s'}${b.backups.length>14?' \u00b7 showing the newest 14':''}`:'';
 box.replaceChildren(...(b.backups.length?b.backups.slice(0,14).map(z=>h('div',{class:'oasbk'},h('span',{},z.name,z.kind==='manual'?h('span',{class:'pill'},'manual'):null),h('span',{class:'mute'},ampm(z.at)+' \u00b7 '+kb(z.size))))
  :[h('div',{class:'empty'},'No backups yet.')]))}
$('#sBackup').onclick=async()=>{const bb=$('#sBackup');bb.disabled=true;bb.textContent='Backing up\u2026';
 try{const r=await api('/api/backup.now',{});toast(r.made?'Backed up '+(+r.files)+' file'+(+r.files===1?'':'s'):'Nothing backed up',r.made?(r.note||''):(r.why||''),r.made&&!r.note?'ok':'warn')}
 catch(e){toast('Backup failed',e.message,'error')}finally{bb.disabled=false;bb.textContent='Back up now';refresh(false,true,true)}};
function render(s){if(MORE)MORE.before(s);$('#proj').textContent=s.project;paintChar(s);renderAnims(s);renderTests(s);renderReqs(s);renderFixes(s);renderVers(s);renderBeta(s);renderBackups(s);$('#upd').textContent='Updated '+ampm(s.time);fitCards();relens();if(MORE)MORE.after(s);
 const m=$('#pickmenu');if(m&&!m._btn.isConnected)closePick()}   /* its card was rebuilt: a choice would go nowhere */
/* first: the page's first state. auto: a file changed (see ping below), so it says something only when there is news. */
let busy=false,again=false,drew=false,seenSig='',triedSig='';
async function refresh(first,auto,more){let ok=true;const b=$('#refresh');if(busy){if(!first&&(!auto||more)){again=true;b.disabled=true;b.classList.add('spin')}return}   /* pressed during a scan: once more after it */
 busy=true;if(!auto){b.disabled=true;b.classList.add('spin')}
 try{const s=first?await api('/api/state'):await api('/api/scan',{});
  const reqsOf=x=>x.groups.flatMap(g=>g.requests).concat(x.fixes||[]);
  const allA=x=>x.animations.concat(x.tests||[]),oa=last?new Set(allA(last).map(animSig)):null,orq=last?new Set(reqsOf(last).map(r=>r.id+reqSig(r))):null;
  const newA=oa?allA(s).filter(a=>!oa.has(animSig(a))).map(a=>a.name):[],newR=orq?reqsOf(s).filter(r=>!orq.has(r.id+reqSig(r))).map(r=>(r.id.startsWith('fix-requests:')?'fix ':'')+r.n):[];
  const ids=x=>allA(x).map(a=>a.id).concat(reqsOf(x).map(r=>r.id)),has=new Set(ids(s)),out=last?ids(last).filter(i=>!has.has(i)).length:0;
  last=s;morph(()=>render(s),first?{from:[],screen:true}:{});drew=true;
  if(first&&s.fallback)toast('An earlier version is running',['The newest version did not start. This is the one saved '+ampm(s.fallback)+'. To keep it: the gear (Settings), Older versions, Restore.'],'error');
  if(!first&&!drOn()){if(newA.length||newR.length||out)(auto&&!SET.note)||toast((auto?'Updated. ':'Refreshed. ')+[newA.length?`New or changed: ${few(newA)}`:'',newR.length?`Requests changed: ${few(newR)}`:'',out?`${out} removed`:''].filter(Boolean).join(' \u00b7 '),'','ok');else if(!auto)toast('Up to date. No new animation or prompt change.')}}
 catch(e){ok=false;said=e.folder===true;const gone=!!e.gone,why=e.message;
  if(!last)wait_(`${/^The folders/.test(why)?'':'The folders could not be read. '}${why.replace(/\.?$/,'.')} The page tries again by itself.`);
  if(first?!auto:!gone||!auto)toast(first?'Not loaded':'Refresh failed',why,'error')}
 finally{busy=false;b.disabled=false;b.classList.remove('spin');if(again){again=false;refresh(false)}}return ok}
const few=a=>a.length>6?a.slice(0,5).join(', ')+` and ${a.length-5} more`:a.join(', ');
/* a line in every list until the first state is there (reading many new exports takes a few seconds) */
function wait_(t){for(const q of['#alist','#tlist','#rlist','#flist'])$(q).replaceChildren(h('div',{class:'empty card'},t))}
setTimeout(()=>{if(!last&&busy)wait_('Reading the folders\u2026')},600);
$('#refresh').onclick=()=>refresh(false);
addEventListener('keydown',e=>{if(e.key==='F5'||((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='r')){e.preventDefault();if(!e.repeat){refresh(false);if(view==='draw')drShow()}}
 if(e.altKey&&!MODALS.length&&['1','2','3','4','6'].includes(e.key)){e.preventDefault();if(MORE)MORE.leave();setView({'1':'anims','2':'tests','3':'reqs','4':'fixes','6':'draw'}[e.key])}});   /* in the order of the tabs */
function hdr(){document.documentElement.style.setProperty('--hdr',$('#chromebar').offsetHeight+'px')}
function relens(){lens($('#tabs'),$('#tabs button.on'));if(view==='reqs'&&!$('#subtabs').hidden)lens($('#subtabs'),$('#subtabs button.on'));for(const s of document.querySelectorAll('.view.on .seg2'))lens(s,s.querySelector('button.on'))}
addEventListener('resize',()=>{stopMorph();closeCharMenu(true);closePick(true);hdr();relens()});
/*__MORE_JS__*/
hdr();$(`#rfilter button[data-f="${rf==='all'?'all':'todo'}"]`).classList.add('on');setZoom(zoom,true);paintTheme(false);setView(QS.get('view')==='set'?'set':['reqs','tests','fixes','draw'].includes(view)?view:'anims',true);   /* ?view=set: a test hook, for stills of Settings */
if(document.fonts&&document.fonts.ready)document.fonts.ready.then(relens);
refresh(true);
/* the heartbeat also carries the folders' fingerprint: when it differs from the state on screen and has stayed the same
   for two pings (so nothing is still being written), the page re-scans by itself. One try per fingerprint, up to five
   more when the scan failed or a file changed under it. */
let said=false,failSig='',fails=0,pinging=false,lost=0,retryAt=Date.now()+5000;const told=new Set();   /* told: what the server had to say (SAY); each scan says again what still holds, and this page shows it once */
async function ping(){if(pinging)return;pinging=true;try{const r=await fetch('/api/ping'+(drew?'?ok=1':said?'?said=1':''),{method:'POST'}),j=await r.json();const sig=j.sig||'';for(const[t,x]of j.say||[])if(!told.has(t+x)){told.add(t+x);toast(t,[x],'error')}if(lost>2){toast('Connected again','','ok');triedSig='';if(last)$('#upd').textContent='Updated '+ampm(last.time)}lost=0;if(!last&&!busy&&Date.now()>retryAt){retryAt=Date.now()+5000;refresh(true,true)}
  if(SET.auto&&sig&&last&&sig!==last.sig&&sig===seenSig&&sig!==triedSig&&!busy){triedSig=sig;if(sig!==failSig){failSig=sig;fails=0}refresh(false,true).then(ok=>{if((ok===false||ok&&!last.sig)&&++fails<=5)setTimeout(()=>{triedSig=''},5000)})}seenSig=sig}
 catch(e){if(++lost===3){$('#upd').textContent='Not connected';toast('Easel has stopped',['The page shows its last state. Open Easel again.'],'error')}}finally{pinging=false}}
let pingAt=0,unseenEvery=5;setInterval(()=>{const now=Date.now();if(!document.hidden||now-pingAt>=unseenEvery*1000-500){pingAt=now;ping()}},1000);ping();document.addEventListener('visibilitychange',()=>{if(!document.hidden)ping()});   /* unseen: every 5 s by the clock (a browser slows the timer of a hidden tab to once a minute, and the hub stops after 90 s) */
addEventListener('pagehide',()=>navigator.sendBeacon('/api/bye'));

/* full screen (F11, the button at the right of the title bar, Alt and the green light; Escape leaves it), as Keystone's */
let fsWant=null,fsT=0;
function fsPaint(on){document.body.classList.toggle('fs',on);const b=$('#wfull');b.title=on?'Exit full screen (F11)':'Full screen (F11)';b.setAttribute('aria-pressed',on)}
async function refreshFs(){try{const s=await pywebview.api.win_state();$('#wfull').style.display=s.canFull?'':'none';fsPaint(!!s.fullscreen)}catch(e){oaNote('full screen state',e)}}
async function toggleFs(){if(fsWant!=null||!document.body.classList.contains('chrome'))return;fsWant=!document.body.classList.contains('fs');
 try{const r=await pywebview.api.win_fullscreen();window.easelFrame&&easelFrame();if(r&&!r.ok&&!r.off)toast(fsWant?'The window did not go to full screen':'The window did not leave full screen',null,'error');if(r&&r.ok)await new Promise(ok=>{const t=setTimeout(ok,800);addEventListener('resize',()=>{clearTimeout(t);ok()},{once:true})})}catch(e){toast('Full screen did not work',e.message,'error')}
 fsWant=null;refreshFs()}
function fsKeys(){addEventListener('keydown',e=>{if(e.key==='F11'){e.preventDefault();if(!e.repeat)toggleFs();return}
  if(e.key!=='Escape'||e.repeat||e.defaultPrevented||!document.body.classList.contains('fs')||MODALS.length||$('#pickmenu,#charmenu,#rvpick,#rv:not([hidden]),#st:not([hidden])'))return;
  if(e.target.matches&&e.target.matches('input:not([type=checkbox]),textarea,select'))return;e.preventDefault();toggleFs()});
 $('#wfull').onclick=()=>toggleFs();
 /* the bar changes its look in the first frame at the new size, so the picture of the morph already has it */
 addEventListener('resize',()=>{if(fsWant!=null)fsPaint(fsWant);clearTimeout(fsT);fsT=setTimeout(()=>{if(fsWant==null)refreshFs()},250)},true);refreshFs()}
/* the page-drawn title bar (only when the app replaced the native caption: win_state().chrome) */
async function initChrome(){let s=null;try{s=await pywebview.api.win_state()}catch(e){toast('The window did not answer',e.message,'error')}
 if(!s||!s.chrome){document.body.classList.remove('chrome');hdr();return}
 document.body.classList.add('chrome');hdr();let down=null;const bar=$('#chromebar'),free=t=>!t.closest('button,select,input,a,label,.tabs');
 bar.addEventListener('mousedown',e=>{if(e.button===0&&free(e.target))down=[e.screenX,e.screenY]});
 addEventListener('mousemove',e=>{if(down&&Math.abs(e.screenX-down[0])+Math.abs(e.screenY-down[1])>3){down=null;pywebview.api.win_drag('move')}});
 addEventListener('mouseup',()=>{down=null});
 bar.addEventListener('dblclick',e=>{if(free(e.target))$('#wzoom').click()});
 $('#wclose').onclick=()=>pywebview.api.win_close();$('#wmin').onclick=()=>pywebview.api.win_min();$('#wzoom').onclick=e=>{if(e.altKey||document.body.classList.contains('fs'))toggleFs();else pywebview.api.win_zoom().then(r=>{if(window.easelFrame)easelFrame();if(r&&!r.ok&&!r.off)toast('The window did not change its size',null,'error')})};fsKeys();
 document.querySelectorAll('.rz').forEach(g=>g.addEventListener('mousedown',e=>{if(e.button===0){e.preventDefault();pywebview.api.win_drag(g.dataset.rz)}}));
 const act=()=>document.body.classList.toggle('inactive',!document.hasFocus());addEventListener('focus',act);addEventListener('blur',act);act()}
if(window.pywebview&&pywebview.api&&pywebview.api.win_state)initChrome();
else if(window.pywebview){addEventListener('pywebviewready',initChrome,{once:true});setTimeout(()=>{if(!window.pywebview)initChrome()},4000)}
</script></body></html>'''


def page():
    import base64
    svg = icon_svg()
    fav = "data:image/svg+xml;base64," + base64.b64encode(svg.encode()).decode()
    from easelwin.window import FRAME_JS
    css, js = _more().page_parts()
    out = PAGE.replace("__TITLE__", TITLE_SVG).replace("__FAVICON__", fav).replace("/*__MORE_CSS__*/", css).replace("/*__MORE_JS__*/", js)
    return out.replace("</body>", "<script>" + FRAME_JS + "</script></body>", 1)      # the window morph's page side: it reports each drawn size


# ---------------------------------------------------------------- the pass
# In app mode the server answers only who shows this start's random pass. The window's page asks its own window for it and
# trades it for a cookie; a second start reads it from a file in the person's own AppData, which other accounts on this PC
# cannot open. It is never in an address, a title, a program's arguments or a log. Browser mode (started by hand, without
# --app) has no pass: there is no window that could hand it to the page.
def pass_file(port):
    return Path(os.environ.get("LOCALAPPDATA") or tempfile.gettempdir()) / "Easel" / f"pass-{port}.txt"


def pass_new(port):
    PASS["now"] = secrets.token_urlsafe(32)
    try:
        pass_file(port).parent.mkdir(exist_ok=True)
        pass_file(port).write_text(PASS["now"], encoding="ascii")
    except OSError as e:
        fault(f"the pass can't be kept, so a second start opens its own window: {e!r}")
    return PASS["now"]


def pass_read(port):
    try:
        return pass_file(port).read_text(encoding="ascii").strip()
    except FileNotFoundError:
        return ""
    except (OSError, ValueError) as e:
        fault(f"the pass of the open window can't be read, so this start opens its own: {e!r}")
        return ""


def pass_gone(port):
    """Only this start's own file: a start that took the port over has written a new one."""
    if PASS["now"] and same(pass_read(port), PASS["now"]):
        try:
            pass_file(port).unlink()
        except OSError as e:
            fault(f"the pass file could not be removed: {e!r}")


def same(a, b):
    """Compared in constant time."""
    return hmac.compare_digest(str(a or "").encode("utf-8", "replace"), str(b).encode("utf-8"))


def file_key(secret, i):
    """Opens one picture or video, and nothing else: for "Open in the browser", which has no cookie."""
    return hmac.new(secret.encode("ascii"), b"file " + str(i).encode("ascii", "replace"), "sha256").hexdigest()


def outside(url):
    """The address of a file of this server with its key, for the person's own browser. Any other address as it is."""
    m = re.fullmatch(r"(http://127\.0\.0\.1:\d+/f/([0-9a-f]{12}))(\?[\w=.&-]*)?", url)
    return f"{m[1]}{m[3] + '&' if m[3] else '?'}k={file_key(PASS['now'], m[2])}" if m and PASS["now"] else url


GATE = """<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Easel</title><style>html{background:__BACK__;color:#8a8a92;font:15px system-ui}</style></head><body><p></p><script>
(async()=>{const say=t=>{document.querySelector('p').textContent=t},w=window.pywebview;if(!w)return say('Easel opens in its own window.');
try{const p=await w.api.page_pass(),r=await fetch('/api/enter',{method:'POST',headers:{'X-Hub':'1','X-Hub-Pass':p}});if(!r.ok)throw 0;location.replace('/')}catch(e){say('Easel could not open. Close it and open it again.')}})()</script>
"""


# ---------------------------------------------------------------- server
class Server(ThreadingHTTPServer):
    """One hub per port: Windows lets SO_REUSEADDR sockets share a port, so bind exclusively instead."""
    allow_reuse_address = False
    daemon_threads = True

    def server_bind(self):
        import socket
        if hasattr(socket, "SO_EXCLUSIVEADDRUSE"):
            self.socket.setsockopt(socket.SOL_SOCKET, socket.SO_EXCLUSIVEADDRUSE, 1)
        super().server_bind()

    def handle_error(self, request, client_address):
        if not isinstance(sys.exc_info()[1], ConnectionError):       # the page went away
            log(self.ctx["root"], "an answer failed\n" + traceback.format_exc())


NOTE_MAX = 16384                                     # bytes of a note of the page: 1500 characters, each at most 6 bytes in JSON


class Handler(BaseHTTPRequestHandler):
    server_version = "pixelhub"
    protocol_version = "HTTP/1.0"

    def log_message(self, *a):
        pass

    def _send(self, code, body, ctype="application/json", extra=None):
        """Send one answer. False: the page went away before it was out."""
        if isinstance(body, (dict, list)):
            body = json.dumps(body).encode("utf-8")
        elif isinstance(body, str):
            body = body.encode("utf-8")
        try:
            self._answer(code, body, ctype, extra)
        except ConnectionError:                      # the page went away mid-answer (its goodbye beacon on close)
            return False
        return True

    def _answer(self, code, body, ctype, extra):
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        for k, v in (extra or {}).items():
            self.send_header(k, v)
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(body)

    def _send_range(self, p, ctype):
        """A video file, with HTTP Range (206, Content-Range, Accept-Ranges): without it a <video> cannot seek or loop."""
        try:
            size = p.stat().st_size
        except FileNotFoundError:
            return self._send(404, {"error": "not found"})
        a, b, code = 0, size - 1, 200
        rng = self.headers.get("Range")
        if rng:
            m = re.fullmatch(r"\s*bytes=(\d*)-(\d*)\s*", rng)
            if not m or (not m.group(1) and not m.group(2)):
                return self._send(416, {"error": "bad range"}, extra={"Content-Range": f"bytes */{size}"})
            if m.group(1):
                a = int(m.group(1))
                b = min(int(m.group(2)), size - 1) if m.group(2) else size - 1
            else:                                    # the last N bytes
                a, b = max(0, size - int(m.group(2))), size - 1
            if a >= size or a > b:
                return self._send(416, {"error": "bad range"}, extra={"Content-Range": f"bytes */{size}"})
            code = 206
        try:
            with open(p, "rb") as fh:
                fh.seek(a)
                body = fh.read(b - a + 1)
        except OSError as e:
            if not isinstance(e, FileNotFoundError):
                fault(f"file not shown: {e!r}")
            return self._send(404, {"error": "not found"})
        extra = {"Cache-Control": "max-age=3600", "Accept-Ranges": "bytes"}
        if code == 206:
            extra["Content-Range"] = f"bytes {a}-{b}/{size}"
        return self._send(code, body, ctype, extra)

    def _scan(self, join):
        ctx = self.server.ctx
        try:
            return self._send(200, scan(ctx["root"], ctx["ignore"], join))
        except Exception as e:                       # say it: without an answer the page only knows "Failed to fetch"
            log(ctx["root"], "scan failed\n" + traceback.format_exc())
            # folder: the disk refused, this code is fine. Any other error is the code's, and must_draw may go back a version
            return self._send(500, {"error": "The folders could not be read. Details are in .pixelhub/app.log.",
                                    "folder": isinstance(e, OSError)})

    def _host_ok(self):
        host = (self.headers.get("Host") or "").lower()
        port = self.server.server_address[1]
        if host not in (f"127.0.0.1:{port}", f"localhost:{port}"):
            return False
        origin = self.headers.get("Origin")
        return not origin or origin.lower() in (f"http://127.0.0.1:{port}", f"http://localhost:{port}")

    def _pass_ok(self):
        """The pass of this start, as a header or as the page's cookie. A server without one (browser mode) asks for none."""
        want = self.server.ctx.get("pass")
        if not want or same(self.headers.get("X-Hub-Pass"), want):
            return True
        return any(same(c.partition("=")[2], want) for c in (self.headers.get("Cookie") or "").split("; ") if c.startswith("easel="))

    def _gate(self):
        """The page before the page: it fetches the pass. It stays unfinished until the real one is asked for, so that the
        window counts only that one as loaded."""
        ctx = self.server.ctx
        ev = ctx["in"] = threading.Event()
        from easelwin.suitewin import BACK
        body = GATE.replace("__BACK__", BACK["dark" if is_dark(ctx["root"]) else "light"]).encode("utf-8")
        try:
            self.send_response(200)
            for k, v in (("Content-Type", "text/html; charset=utf-8"), ("Cache-Control", "no-store"), ("X-Content-Type-Options", "nosniff"), ("X-Frame-Options", "DENY")):
                self.send_header(k, v)
            self.end_headers()
            if self.command != "HEAD":
                self.wfile.write(body)
                self.wfile.flush()
                ev.wait(10)
        except ConnectionError:
            pass

    def do_GET(self):
        if not self._host_ok():
            return self._send(403, {"error": "bad host"})
        path = self.path.split("?", 1)[0]
        ctx = self.server.ctx
        if not self._pass_ok():
            if path == "/":
                return self._gate()
            if path == "/api/hello":                 # that this is Easel, and no more
                return self._send(200, {"hub": "pixelhub"})
            m = re.fullmatch(r"/f/([0-9a-f]{12})", path)
            key = urllib.parse.parse_qs(self.path.partition("?")[2]).get("k", [""])[0]
            if not m or not same(key, file_key(ctx["pass"], m.group(1))):
                return self._send(403, {"error": "no pass"})
        if path.startswith(("/draw/", "/api/draw/")):
            return _draw().get(self, path)
        if path == "/":
            if ctx.get("in"):
                ctx["in"].set()
            try:
                return self._send(200, dress(page(), ctx["root"]), "text/html; charset=utf-8")
            except Exception:                        # the window closes after DRAW_WAIT, and the launcher starts an earlier version
                log(ctx["root"], "the page could not be made\n" + traceback.format_exc())
                return self._send(500, "Easel could not make its page. Details are in .pixelhub/app.log.", "text/plain; charset=utf-8")
        if path == "/api/hello":
            return self._send(200, {"hub": "pixelhub", "root": str(ctx["root"]), "window": bool(ctx.get("focus") or ctx.get("app")),
                                    "beta": bool(BETA)})
        if path == "/api/state":
            if self.headers.get("X-Hub") != "1":
                return self._send(403, {"error": "missing header"})
            return self._scan(True)
        m = re.fullmatch(r"/strip/([0-9a-f]{12})", path)
        if m:                                        # every frame of a GIF / WebP in one PNG, for the page's player
            with LOCK:
                p = STATE["files"].get(m.group(1))
            q = urllib.parse.parse_qs(self.path.partition("?")[2])
            try:
                w, h = int(q["w"][0]), int(q["h"][0])
            except (KeyError, ValueError):
                return self._send(404, {"error": "no strip"})
            if not p or not p.is_file() or p.suffix.lower() not in ANIM_EXT or not (0 < w <= 4096 and 0 < h <= 4096):
                return self._send(404, {"error": "no strip"})
            try:
                strip = strip_png(p, w, h, store=data_dir(ctx["root"]) / "strips")
            except Exception as e:                   # Pillow raises many kinds for a broken file; the page shows the file itself
                fault(f"the frames of {p} can't be read: {e!r}")
                return self._send(404, {"error": "no strip"})
            return self._send(200, strip, "image/png", {"Cache-Control": "max-age=3600"})
        m = re.fullmatch(r"/durs/([0-9a-f]{12})", path)
        if m:                                        # an old version's own frame delays, read when it is first shown
            with LOCK:
                p = STATE["files"].get(m.group(1))
            if not p or p.suffix.lower() not in ANIM_EXT or not p.is_file():
                return self._send(404, {"error": "not found"})
            try:
                st = p.stat()
                with _INFO_LOCK:
                    _ST[str(p)] = st
            except FileNotFoundError:
                return self._send(404, {"error": "not found"})
            return self._send(200, {"durs": [int(x) for x in _media_info(p, True).get("durs") or []]})
        m = re.fullmatch(r"/f/([0-9a-f]{12})", path)
        if m:
            with LOCK:
                p = STATE["files"].get(m.group(1))
            if not p or not p.is_file():
                return self._send(404, {"error": "not found"})
            ctype = MIME.get(p.suffix.lower(), "application/octet-stream")
            if p.suffix.lower() in VIDEO_EXT:
                return self._send_range(p, ctype)
            try:
                body = p.read_bytes()
            except OSError as e:
                if not isinstance(e, FileNotFoundError):
                    fault(f"file not shown: {e!r}")
                return self._send(404, {"error": "not found"})
            return self._send(200, body, ctype, {"Cache-Control": "max-age=3600"})
        return self._send(404, {"error": "not found"})

    def do_POST(self):
        if not self._host_ok():
            return self._send(403, {"error": "bad host"})
        ctx = self.server.ctx
        path = self.path.split("?", 1)[0]
        try:
            n = int(self.headers.get("Content-Length") or 0)
        except ValueError:
            n = 0
        if not self._pass_ok():
            if 0 < n <= 4096:
                self.rfile.read(n)
            return self._send(403, {"error": "no pass"})
        if path.startswith("/api/draw/"):
            return _draw().post(self, path, n)
        more = path.startswith("/api/more/")         # notes, and pictures the page made (one frame, a contact sheet)
        most = 48 << 20 if more and self.headers.get("X-Hub") == "1" else NOTE_MAX if path == "/api/note" else 4096
        raw = self.rfile.read(min(n, most)) if n else b""
        if path == "/api/enter":                     # the window's page has shown the pass: from here on its cookie does
            return self._send(200, {"ok": True}, extra={"Set-Cookie": f"easel={ctx.get('pass') or ''}; Path=/; HttpOnly; SameSite=Strict"})
        if path == "/api/ping":
            PING["last"] = time.time()
            if "said=1" in self.path:                # the disk refused a folder: not a broken version, not a good one either
                PING["said"] = True
            if "ok=1" in self.path:                  # the page has drawn its first state
                PING["ok"] += 1
                if PING["ok"] == 2 and VER["id"]:    # this start's code works: a version to fall back to
                    try:
                        _ver().mark_good(ctx["root"], VER["id"])
                    except Exception:
                        log(ctx["root"], "version not marked good\n" + traceback.format_exc())
            try:
                sig = fingerprint(ctx["root"], ctx["ignore"])
                PING["sigbad"] = 0
            except Exception as e:
                sig = ""
                fault(f"changes can't be seen: {e!r}\n" + traceback.format_exc(), ctx["root"])
                PING["sigbad"] += 1
                if PING["sigbad"] >= 3:              # three in a row: not a file that was just being written
                    tell("Easel does not see changes any more", "Press Refresh to look again. Details are in .pixelhub/app.log.")
            with _SAYLOCK:
                say = SAY[:]
                SAY.clear()
            if not self._send(200, {"ok": True, "sig": sig, "say": say}):
                with _SAYLOCK:                       # for the next ping
                    SAY[:0] = say
            return
        if path == "/api/bye":
            PING["bye"] = time.time()
            return self._send(200, {"ok": True})
        if self.headers.get("X-Hub") != "1" or "json" not in (self.headers.get("Content-Type") or ""):
            return self._send(403, {"error": "missing header"})
        try:
            body = json.loads(raw.decode("utf-8") or "{}")
        except Exception:
            return self._send(400, {"error": "bad json"})
        PING["last"] = time.time()
        if path == "/api/scan":
            return self._scan(False)
        if path == "/api/note":                      # what went wrong in the page
            t = body.get("text") if isinstance(body, dict) else None
            if not isinstance(t, str) or not t.strip():
                return self._send(400, {"error": "nothing to note"})
            log(ctx["root"], "page: " + " ".join(t.split())[:1500])
            return self._send(200, {"ok": True})
        if path == "/api/focus":
            f = ctx.get("focus")
            if f:
                try:
                    f = f()                          # False: the window is closing, so the new start opens its own
                except Exception:
                    f = None
                    log(ctx["root"], "focus failed\n" + traceback.format_exc())
            return self._send(200, {"ok": True, "window": bool(f)})
        if more:
            try:
                return self._send(*_more().handle(path[len("/api/more/"):], body, ctx["root"], sys.modules[__name__]))
            except Exception:
                log(ctx["root"], f"{path} failed\n" + traceback.format_exc())
                return self._send(500, {"error": "That did not work. Details are in .pixelhub/app.log."})
        rid = body.get("id") if isinstance(body, dict) else None
        if path == "/api/settings.get":
            return self._send(200, settings_get(ctx["root"]))
        if path == "/api/settings.set":
            vals = body.get("values") if isinstance(body, dict) else None
            try:
                st = save_settings(ctx["root"], vals)
            except ValueError as e:
                return self._send(400, {"error": str(e)})
            except Exception:
                log(ctx["root"], "settings not saved\n" + traceback.format_exc())
                return self._send(500, {"error": "The settings file could not be written."})
            window_look(ctx["root"])
            return self._send(200, {"ok": True, "settings": st})
        if path in ("/api/beta.info", "/api/beta.open", "/api/backup.list", "/api/backup.now", "/api/history.diff"):
            pv = _ver()
            try:
                if path == "/api/beta.info":
                    return self._send(200, pv.beta_info(ctx["root"], BETA))
                if path == "/api/beta.open":
                    return self._send(200, open_beta(ctx["root"]))
                if path == "/api/backup.list":
                    return self._send(200, pv.backups(ctx["root"]))
                if path == "/api/backup.now":
                    if BETA:
                        return self._send(400, {"error": "the beta makes no backups: the main app does"})
                    return self._send(200, pv.backup(ctx["root"], BACKUP_ITEMS or pv.BACKUP_ITEMS, force=True))
                if not VER["on"]:
                    return self._send(404, {"error": "this hub keeps no versions"})
                return self._send(200, pv.diff(ctx["root"], rid, VERSION_FILES))
            except ValueError as e:
                return self._send(400, {"error": str(e)})
            except Exception:
                log(ctx["root"], f"{path} failed\n" + traceback.format_exc())
                return self._send(500, {"error": {"/api/backup.now": "The backup could not be written to backups/auto.",
                                                  "/api/beta.open": "The beta build could not be started."}.get(
                                                      path, "It could not be read. Details are in .pixelhub/app.log.")})
        if path in ("/api/revert", "/api/history.restore"):   # a version id (never a path): pixelver checks its form
            pv = _ver() if VER["on"] else None
            if not pv:
                return self._send(404, {"error": "this hub keeps no versions"})
            try:
                r = pv.restore(ctx["root"], rid, VERSION_FILES)
            except ValueError as e:
                return self._send(400, {"error": str(e)})
            except Exception:
                log(ctx["root"], "revert failed\n" + traceback.format_exc())
                return self._send(500, {"error": "A file could not be replaced, so the app's code is as it was."})
            ctx["restart"] = True                    # main() starts the app again once this window has closed
            log(ctx["root"], f"went back to version {r['restored']['id']}; replaced code kept as {r['replaced']['id']}")
            return self._send(200, {"ok": True, "window": bool(ctx.get("focus")), "date": r["restored"]["date"]})
        if path == "/api/copy-images":
            with LOCK:
                paths = STATE["images"].get(rid) if isinstance(rid, str) else None
            if not paths:
                return self._send(404, {"error": "unknown request or it has no images"})
            missing = [p.name for p in paths if not p.is_file()]
            if missing:
                return self._send(404, {"error": "image missing: " + ", ".join(missing)})
            try:
                copy_files(paths)
            except Exception:
                log(ctx["root"], "clipboard failed\n" + traceback.format_exc())
                return self._send(500, {"error": "The clipboard is in use by another app. Try again."})
            print(f"  copied {len(paths)} image(s) of request {rid}", flush=True)
            return self._send(200, {"ok": True, "count": len(paths), "names": [p.name for p in paths]})
        if path == "/api/copy-prompt":
            with LOCK:
                text = STATE["prompts"].get(rid) if isinstance(rid, str) else None
            if text is None:
                return self._send(404, {"error": "unknown request"})
            try:
                copy_text(text)
            except Exception:
                log(ctx["root"], "clipboard failed\n" + traceback.format_exc())
                return self._send(500, {"error": "The clipboard is in use by another app. Try again."})
            print(f"  copied the prompt of request {rid} ({len(text)} characters)", flush=True)
            return self._send(200, {"ok": True, "chars": len(text)})
        return self._send(404, {"error": "not found"})


def _get(port, path, post=False):
    import http.client
    import urllib.request
    req = urllib.request.Request(f"http://127.0.0.1:{port}{path}", data=b"{}" if post else None,
                                 headers={"X-Hub": "1", "Content-Type": "application/json", "X-Hub-Pass": pass_read(port)})
    try:
        with urllib.request.urlopen(req, timeout=3) as r:
            return json.loads(r.read().decode("utf-8"))
    except (OSError, ValueError, http.client.HTTPException):       # nobody there, or somebody else
        return None


# ---------------------------------------------------------------- the window (the family's shared Electron window)
# easelwin/ opens it round this server's page: frame, full screen, morphs, place, taskbar button and the page's own choices.
_CHROME = {"on": False, "hwnd": 0, "win": None}      # win: easelwin's App, set before the page is asked for


def _u32():
    """user32 with full 64-bit signatures, for the self-tests."""
    u = getattr(_u32, "dll", None)
    if u is not None:
        return u
    import ctypes
    from ctypes import wintypes as W
    u = ctypes.WinDLL("user32", use_last_error=True)
    vp, lr = ctypes.c_void_p, ctypes.c_ssize_t
    for name, args, res in (
            ("GetWindowLongPtrW", [W.HWND, ctypes.c_int], vp),
            ("SetWindowLongPtrW", [W.HWND, ctypes.c_int, vp], vp),
            ("CallWindowProcW", [vp, W.HWND, W.UINT, W.WPARAM, W.LPARAM], lr),
            ("SetWindowPos", [W.HWND, W.HWND, ctypes.c_int, ctypes.c_int, ctypes.c_int, ctypes.c_int, W.UINT], W.BOOL),
            ("PostMessageW", [W.HWND, W.UINT, W.WPARAM, W.LPARAM], W.BOOL),
            ("IsZoomed", [W.HWND], W.BOOL),
            ("IsIconic", [W.HWND], W.BOOL),
            ("GetDpiForWindow", [W.HWND], W.UINT),
            ("GetSystemMetricsForDpi", [ctypes.c_int, W.UINT], ctypes.c_int),
            ("GetSystemMetrics", [ctypes.c_int], ctypes.c_int),
            ("GetCursorPos", [ctypes.POINTER(W.POINT)], W.BOOL),
            ("GetAsyncKeyState", [ctypes.c_int], ctypes.c_short),
            ("ReleaseCapture", [], W.BOOL),
            ("GetWindowRect", [W.HWND, ctypes.POINTER(W.RECT)], W.BOOL),
            ("GetClientRect", [W.HWND, ctypes.POINTER(W.RECT)], W.BOOL),
            ("ClientToScreen", [W.HWND, ctypes.POINTER(W.POINT)], W.BOOL)):
        f = getattr(u, name)
        f.argtypes, f.restype = args, res
    _u32.dll = u
    return u


def window_look(root):
    """The window's caption, border and morphs follow the settings."""
    win = _CHROME["win"]
    if win:
        try:
            win.look("dark" if is_dark(root) else "light", load_settings(root)["reduce_motion"])
        except Exception:
            log(root, "the window's look not changed\n" + traceback.format_exc())


class _TestWindow:
    """What the self-tests use of the window."""

    def __init__(self, app):
        self.app, self.closed, app.sure = app, app.shell.gone, True      # sure: closes without the question about typed text

    def evaluate_js(self, code):
        """The value of the code's last line. A promise is started, not waited for."""
        return self.app.shell.js("(()=>{const r=(0,eval)(" + json.dumps(code) + ");return r instanceof Promise||r===undefined?null:r})()", timeout=60)

    def destroy(self):
        self.app.shell.post("close")


def _selftest_controls(win):
    """The page's three lights on the real window, kept unseen: maximize fills the work area exactly, restore
    gives the same rectangle back (twice), minimize and restore too, close closes."""
    import ctypes
    from ctypes import wintypes as W
    u, h, res = _u32(), _CHROME["hwnd"], {"ok": False}
    x = ctypes.WinDLL("user32")

    class MI(ctypes.Structure):
        _fields_ = [("cb", W.DWORD), ("mon", W.RECT), ("work", W.RECT), ("flags", W.DWORD)]
    x.MonitorFromWindow.argtypes, x.MonitorFromWindow.restype = [W.HWND, W.DWORD], ctypes.c_void_p
    x.GetMonitorInfoW.argtypes = [ctypes.c_void_p, ctypes.POINTER(MI)]

    def until(f, t=4.0):
        end = time.time() + t
        while time.time() < end:
            if f():
                time.sleep(0.4)                      # let the frame settle
                return True
            time.sleep(0.05)
        return False

    def rect():
        r = W.RECT()
        u.GetWindowRect(h, ctypes.byref(r))
        return [r.left, r.top, r.right, r.bottom]

    def click(i):
        win.evaluate_js("document.getElementById('%s').click()" % i)
    r0 = rect()
    res["rect"] = r0
    rounds = []
    for _ in range(2):
        click("wzoom")
        mx = until(lambda: u.IsZoomed(h))
        mi, pt, cr = MI(), W.POINT(0, 0), W.RECT()
        mi.cb = ctypes.sizeof(MI)
        x.GetMonitorInfoW(x.MonitorFromWindow(h, 2), ctypes.byref(mi))
        u.ClientToScreen(h, ctypes.byref(pt))
        u.GetClientRect(h, ctypes.byref(cr))
        work = [mi.work.left, mi.work.top, mi.work.right, mi.work.bottom]
        page = [pt.x, pt.y, pt.x + cr.right, pt.y + cr.bottom]
        state = win.evaluate_js("document.body.className")
        click("wzoom")
        back = until(lambda: not u.IsZoomed(h))
        rounds.append({"max": mx, "work": work, "page": page, "fills": page == work, "bodyClass": state,
                       "restored": back, "rectBack": rect() == r0})
    res["zoom"] = rounds
    x.EnableWindow(W.HWND(h), True)                  # a test's window is switched off, and Windows gives such a one no commands
    click("wmin")
    mn = until(lambda: u.IsIconic(h))
    x.EnableWindow(W.HWND(h), False)
    x.ShowWindow(W.HWND(h), 4)                       # as a click on the taskbar button, without taking the focus
    up = until(lambda: not u.IsIconic(h))
    res["min"] = {"min": mn, "restored": up, "rectBack": rect() == r0}
    res["dragNeedsButton"] = win.app.api.win_drag("move").get("ok") is False
    win.evaluate_js("setTimeout(function(){document.getElementById('wclose').click()},60)")   # returns before it closes
    res["closed"] = win.closed.wait(20)
    res["ok"] = bool(all(z["max"] and z["fills"] and z["restored"] and z["rectBack"] for z in rounds)
                     and mn and up and res["min"]["rectBack"] and res["dragNeedsButton"] and res["closed"])
    return res


def _until(f, t=12.0):
    """True once f() is true. What f raises on the way (the page is just being drawn anew) is printed if it never gets there."""
    end, err = time.time() + t, ""
    while time.time() < end:
        try:
            if f():
                return True
            err = ""
        except Exception:
            err = traceback.format_exc()
        time.sleep(0.2)
    if err:
        print(err, file=sys.stderr, flush=True)
    return False


def _gone(*paths):
    """Delete a self-test's own files and folders; what stays is printed."""
    import shutil
    for p in map(Path, paths):
        try:
            if p.is_dir():
                shutil.rmtree(p)
            else:
                p.unlink()
        except FileNotFoundError:
            pass
        except OSError:
            print(traceback.format_exc(), file=sys.stderr, flush=True)


def _selftest_store():
    """pixelver's Overarch parts on a temp folder: Show changes, the beta build (make, lock, promote) and backups
    (a zip of the chosen items, pruned to 14 days + 5 made by hand, other zips kept, once a day)."""
    import zipfile
    pv, out = _ver(), {}
    tmp = Path(tempfile.mkdtemp(prefix="arthub-store-"))
    try:
        (tmp / "tools" / "pipeline").mkdir(parents=True)
        f = tmp / "tools" / "pipeline" / "pixelhub.py"
        f.write_text("a\nb\n", encoding="utf-8")
        (tmp / "App.pyw").write_text("# PIXELHUB_ROOT\n", encoding="utf-8")
        v1 = pv.save(tmp, label="one")
        f.write_text("a\nc\nd\n", encoding="utf-8")
        d = pv.diff(tmp, v1["id"])
        out["diff"] = [d["added"], d["removed"]]
        pv.make_beta(tmp, "try")
        base = pv.beta_dir(tmp)
        out["beta"] = bool(pv.beta_info(tmp)["available"]
                           and (base / "tools" / "pipeline" / "pixelhub.py").read_text(encoding="utf-8") == "a\nc\nd\n")
        out["held"] = bool(pv.hold(base) and pv.running(base))
        for fh in pv._HELD:
            fh.close()
        pv._HELD.clear()
        out["released"] = not pv.running(base)
        (base / "tools" / "pipeline" / "pixelhub.py").write_text("beta\n", encoding="utf-8")
        before = pv.promote_beta(tmp)
        out["promoted"] = bool(f.read_text(encoding="utf-8") == "beta\n" and not base.exists() and before["hash"] != v1["hash"])
        # a restore that fails half-way puts every file back and leaves no temp file
        r2 = tmp / "atomic"
        (r2 / "tools" / "pipeline").mkdir(parents=True)
        three = [r2 / n for n in pv.DEFAULT]
        for q in three:
            q.parent.mkdir(parents=True, exist_ok=True)
            q.write_text("old", encoding="utf-8")
        vo = pv.save(r2)["id"]
        for q in three:
            q.write_text("new", encoding="utf-8")
        real, calls = os.replace, []

        def fail(src, dst):
            if str(src).endswith("restore-tmp"):
                calls.append(dst)
                if len(calls) == 2:
                    raise OSError("self-test")
            return real(src, dst)
        try:
            pv.os.replace = fail
            pv.restore(r2, vo)
        except OSError:
            pass
        finally:
            pv.os.replace = real
        out["atomic"] = bool(len(calls) == 2 and all(q.read_text(encoding="utf-8") == "new" for q in three)
                             and not list(r2.rglob("*restore-tmp")))
        pv.restore(r2, vo)
        out["restored"] = all(q.read_text(encoding="utf-8") == "old" for q in three)
        # versions from before 1.3.0: never the default, refused by id, in the list with the reason, and pruning leaves them
        r3 = tmp / "before"
        (r3 / "tools" / "pipeline").mkdir(parents=True)
        g = r3 / "tools" / "pipeline" / "pixelhub.py"
        before13 = []
        for i in range(3):
            g.write_text(f"n = {i}", encoding="utf-8")
            before13.append(pv.save(r3, ["tools/pipeline/pixelhub.py"], good=True)["id"])
        (r3 / pv.WINDOW).parent.mkdir(parents=True)
        for i in range(3, 6):
            (r3 / pv.WINDOW).write_text(f"n = {i}", encoding="utf-8")
            pv.save(r3)
        said = []
        for vid in (None, before13[0]):
            try:
                pv.restore(r3, vid)
                said.append("restored")
            except ValueError as e:
                said.append(str(e))
        pv.prune(r3, keep=1)
        rows = pv.listing(r3)
        out["before13"] = [said == ["no earlier version that opened fine", pv.TOO_OLD], g.read_text(encoding="utf-8") == "n = 2",
                           sorted(x["id"] for x in rows if x.get("old") == pv.TOO_OLD) == sorted(before13), len(rows)]
        (tmp / "work").mkdir()
        (tmp / "work" / "x.txt").write_text("x" * 50, encoding="utf-8")
        bd = pv.bdir(tmp)
        bd.mkdir(parents=True)
        for n in ([f"project-2026-11-{i:02d}.zip" for i in range(1, 21)] + [f"project-2026-10-{i:02d}-120000.zip" for i in range(1, 8)]
                  + ["mine.zip"]):
            zipfile.ZipFile(bd / n, "w").close()
        r = pv.backup(tmp, items=("work",))
        names = {z.name for z in bd.glob("*.zip")}
        out["backup"] = [r.get("files"), len(names), "mine.zip" in names, "project-2026-11-07.zip" in names,
                         "project-2026-10-02-120000.zip" in names, "project-2026-10-03-120000.zip" in names]
        out["again"] = pv.backup(tmp, items=("work",)).get("why")
    except Exception as e:
        out["error"] = repr(e)
    finally:
        _gone(tmp)
    out["ok"] = bool(out.get("diff") == [2, 1] and out.get("beta") and out.get("held") and out.get("released")
                     and out.get("promoted") and out.get("atomic") and out.get("restored")
                     and out.get("before13") == [True, True, True, 4] and out.get("backup") == [1, 20, True, False, False, True]
                     and out.get("again") == "already backed up today")
    return out


def _selftest_auto(win, root):
    """No Refresh: a request file written into prompts/ shows up on the page by itself and goes again when it is
    deleted. The gear opens Settings (no tab lit): Overarch's cards Look, Updates, Beta build, Version history and
    Backups; the theme, reduce motion and a switch are stored by the server (.pixelhub/settings.json) and applied at
    once; Show changes opens a dialog that Escape closes; Restore asks first (Cancel restores nothing); Back up now
    makes a zip that the list shows; a tab leads back. Plus pixelver's parts on a temp folder (_selftest_store)."""
    def num(i):
        return int(win.evaluate_js("document.getElementById('%s').textContent" % i) or 0)

    until = _until

    def js(code):
        return win.evaluate_js(code)
    res, n0, md = {"ok": False}, num("nr"), root / "prompts" / "zz-selftest.md"
    was = bool(js("document.getElementById('charbtn').hidden"))      # one character: no menu; the project's launcher names two
    t0 = time.time()
    md.write_text("## 1. Self-test request\n\n**Attach:** none\n\n```\nself-test\n```\n\n**Save as:** `zz-selftest.png`\n",
                  encoding="utf-8")
    res["appeared"] = until(lambda: num("nr") == n0 + 1)
    res["appearedAfterS"] = round(time.time() - t0, 1)
    md.unlink()
    res["gone"] = until(lambda: num("nr") == n0)
    # The requests' animation tabs and the character menu: a request file of another character's animation brings a
    # tab in the row under the header and the menu left of the tabs; the menu shows that character alone and all
    # again; the tab goes when the request's result is saved (To do is picked), the menu when the file goes.
    if not (n0 > 0 or num("na") > 0):
        md.unlink(missing_ok=True)
        res["error"] = "this project shows nothing, so the character menu can't be checked"
        return res
    js("""document.querySelector('#tabs button[data-v="reqs"]').click()""")
    has = "[...document.querySelectorAll('#subtabs button')].some(b=>b.dataset.a==='a:Zz wave')"
    md.write_text("# Self-test\n\n**Animation:** Zz wave\n**Character:** Zz tester\n\n## 1. Self-test request\n\n"
                  "**Attach:** none\n\n```\nself-test\n```\n\n**Save as:** `zz-selftest.png`\n", encoding="utf-8")
    t = {"tab": until(lambda: js(has))}
    t["row"] = bool(js("(document.querySelector('.view.on')||{}).id==='v-reqs'&&!document.getElementById('subtabs').hidden"))
    t["menuShown"] = bool(js("!document.getElementById('charbtn').hidden"))
    # opened, read and picked in one call: the menu closes when the window loses the focus, which may come in between
    t["items"] = js("""(()=>{document.getElementById('charbtn').click();const b=[...document.querySelectorAll('#charmenu button')],
          r=b.map(x=>x.dataset.c),z=b.find(x=>x.dataset.c==='Zz tester');if(z)z.click();return r})()""") or []
    t["one"] = until(lambda: num("nr") == 1 and num("na") == 0
                     and js("document.getElementById('charlab').textContent") == "Zz tester", 5)
    js("""document.getElementById('charbtn').click();document.querySelector('#charmenu button[data-c=""]').click()""")
    t["all"] = until(lambda: num("nr") == n0 + 1 and not js("!!document.getElementById('charmenu')"), 5)
    (root / "source").mkdir(exist_ok=True)
    done = root / "source" / "zz-selftest.png"
    done.touch()
    t["tabGone"] = until(lambda: not js(has))
    done.unlink()
    md.unlink()
    t["menuGone"] = until(lambda: num("nr") == n0 and bool(js("document.getElementById('charbtn').hidden")) == was and js("!last.chars.includes('Zz tester')"))
    res["tabs"] = t
    js("document.getElementById('oagear').click()")
    res["gearStill"] = until(lambda: js("!MO&&document.querySelector('.view.on').id==='v-set'"))
    v = json.loads(js("""JSON.stringify({view:(document.querySelector('.view.on')||{}).id||'',
      gearOn:document.getElementById('oagear').classList.contains('on'),tabsOn:document.querySelectorAll('#tabs button.on').length,
      heads:[...document.querySelectorAll('.view.on .card:not([hidden]) .chead h3')].map(x=>x.textContent),
      switches:document.querySelectorAll('.view.on .gsw2').length,autoOn:document.getElementById('sAuto').classList.contains('on'),
      rows:document.querySelectorAll('#vrows .oasver').length,inUse:document.querySelectorAll('#vrows .tag.ok').length,
      beta:document.getElementById('brows').textContent,betaOff:!!(document.getElementById('sBeta')||{}).disabled,
      themeOn:(document.querySelector('#sTheme button.on')||{}).textContent||'',errors:window.__errs||[]})""") or "{}")
    st = lambda: load_settings(root)
    js("""document.querySelector('#sTheme [data-t="light"]').click()""")
    v["light"] = until(lambda: js("document.documentElement.classList.contains('light')") and st()["theme"] == "light", 5)
    js("""document.querySelector('#sTheme [data-t="dark"]').click()""")
    v["dark"] = until(lambda: not js("document.documentElement.classList.contains('light')") and st()["theme"] == "dark", 5)
    js("document.getElementById('sMotion').click()")
    v["reduceOn"] = until(lambda: js("document.documentElement.classList.contains('oa-reduced')") and st()["reduce_motion"], 5)
    js("document.getElementById('sMotion').click()")
    v["reduceOff"] = until(lambda: not js("document.documentElement.classList.contains('oa-reduced')") and not st()["reduce_motion"], 5)
    js("document.querySelector('#vrows [data-oas-diff]').click()")
    v["diff"] = until(lambda: "No differences" in (js("(document.querySelector('.oamodal')||{}).textContent||''") or ""), 5)
    js("dispatchEvent(new KeyboardEvent('keydown',{key:'Escape'}))")
    v["diffClosed"] = until(lambda: not js("!!document.querySelector('.oamodal')"), 3)
    pv = _ver()                                      # an older version (other code), so its Restore can be pressed;
    tmpf = root / "zz-old-code.txt"                  # its file is gone again, so it is not the code in use
    tmpf.write_text("old", encoding="utf-8")
    gone = pv.save(root, files=[tmpf.name], label="self-test, before 1.3.0", good=True)      # no window it could open
    had = (root / pv.WINDOW).is_file()
    if not had:
        (root / pv.WINDOW).parent.mkdir(parents=True, exist_ok=True)
        (root / pv.WINDOW).write_text("old", encoding="utf-8")
    old = pv.save(root, files=[tmpf.name, pv.WINDOW], label="self-test")
    if not had:
        (root / pv.WINDOW).unlink()
    tmpf.unlink()
    js("document.getElementById('refresh').click()")
    sel = "#vrows [data-oas-restore='%s']" % old["id"]
    if until(lambda: js("!!document.querySelector(\"%s\")" % sel), 5):
        js("document.querySelector(\"%s\").click()" % sel)
        v["asks"] = until(lambda: (js("(document.querySelector('.oamodal .oaq')||{}).textContent||''") or "").startswith("Put back the version"), 3)
        js("document.querySelector('.oamodal [data-oaclose=\"no\"]').click()")
        time.sleep(0.4)
        v["cancelled"] = bool(not js("!!document.querySelector('.oamodal')") and VER["id"] and pv.current(root) is not None)
    v["tooOld"] = json.loads(js("""(function(i){var r=document.querySelector('#vrows [data-id="'+i+'"]'),b=r&&r.querySelector('[data-oas-restore]');
      return JSON.stringify(r?{grey:+getComputedStyle(r.querySelector('b')).opacity<1,off:b.disabled,says:b.textContent,why:r.textContent.indexOf('Made before 1.3.0')>=0,
       diff:!r.querySelector('[data-oas-diff]').disabled}:null)})('%s')""" % gone["id"]) or "null")
    v["tooOldAnswer"] = js("""window.__old=null;fetch('/api/history.restore',{method:'POST',headers:{'X-Hub':'1','Content-Type':'application/json'},
      body:JSON.stringify({id:'%s'})}).then(function(r){return r.json().then(function(j){window.__old=[r.status,j.error||'']})});0""" % gone["id"])
    until(lambda: js("window.__old"), 5)
    v["tooOldAnswer"] = js("window.__old")
    v["tooOldStays"] = (pv.vdir(root) / gone["id"]).is_dir() and not tmpf.exists()
    _gone(*(pv.vdir(root) / x["id"] for x in (old, gone)))
    js("document.getElementById('sBackup').click()")
    v["backup"] = until(lambda: (js("document.querySelectorAll('#krows .oasbk').length") or 0) >= 1, 15)
    v["zip"] = len(list(pv.bdir(root).glob("project-*.zip")))
    js("""document.querySelector('#tabs button[data-v="reqs"]').click()""")
    until(lambda: js("!MO"))
    v["back"] = js("(document.querySelector('.view.on')||{}).id+'|'+document.getElementById('oagear').classList.contains('on')")
    v["errors"] = js("window.__errs||[]") or []
    res["settings"] = v
    res["store"] = _selftest_store()
    res["cards"] = _selftest_cards(win, root)
    res["ok"] = bool(res["cards"].get("ok") and res["appeared"] and res["gone"] and t["tab"] and t["row"] and t["menuShown"] and t["one"] and t["all"]
                     and t["items"][:1] == [""] and "Zz tester" in t["items"] and t["tabGone"] and t["menuGone"]
                     and res["gearStill"] and v.get("view") == "v-set" and v.get("gearOn") and v.get("tabsOn") == 0
                     and v.get("heads") == ["Look", "Updates", "Beta build", "Signals", "Your set", "Older versions", "Backups"]
                     and v.get("switches") == 5 and v.get("autoOn") and v.get("rows", 0) >= 1 and v.get("inUse") == 1
                     and "no beta build" in v.get("beta", "") and v.get("betaOff") and v.get("themeOn") == "Dark"
                     and v["light"] and v["dark"] and v["reduceOn"] and v["reduceOff"] and v["diff"] and v["diffClosed"]
                     and v.get("asks") and v.get("cancelled")
                     and v["tooOld"] == {"grey": True, "off": True, "says": "Too old", "why": True, "diff": True}
                     and v["tooOldAnswer"] == [400, pv.TOO_OLD] and v["tooOldStays"] and v["backup"] and v["zip"] == 1
                     and v["back"] == "v-reqs|false" and not v["errors"] and res["store"]["ok"])
    return res


def _selftest_cards(win, root):
    """The cards block, on fixture folders in the temp copy: a lab-* test folder and a part-sized export show under
    Testing only; an animation with a prev1/ export has the Version button, and picking prev1 changes the media's src
    (and Current puts it back), also through a re-scan of another card; parts/head.webp gives the Part button, which
    swaps the src too, and lists the PART_OF test; every card has frames, fps and seconds pills, 12 fps for an 80-80-90
    sheet, 25 fps for a GIF with 40 ms delays and no sheet, 12-25 fps for a mixed GIF."""
    from PIL import Image
    js = win.evaluate_js
    o = root / "output"
    made = [o / n for n in ("zz-anim", "zz-gif", "zz-mixed", "zz-small", "lab-zz")]
    res = {"ok": False}

    until = _until

    def anim(p, size, durs, base=0):
        p.parent.mkdir(parents=True, exist_ok=True)
        fr = [Image.new("RGB", size, ((base + 50 * i) % 256, 90, 160)) for i in range(len(durs))]
        kw = {"lossless": True} if p.suffix == ".webp" else {}
        fr[0].save(p, save_all=True, append_images=fr[1:], duration=durs, loop=0, **kw)
    card = "[...document.querySelectorAll('%s .card.anim')].find(c=>c.querySelector('h3').textContent==='%s')"
    src = "((%s||{querySelector:()=>null}).querySelector('.mbox img,.mbox video')||{getAttribute:()=>''}).getAttribute('src')"
    try:
        big = [0, 0]                                 # the largest canvas there is: never part-sized
        with _SCANLOCK:
            listed = scan_animations(root, [], {})
        for a in listed:
            if not a["testdir"] and a["char"] == char_of("zz-anim"):
                big = [max(big[0], a["w"]), max(big[1], a["h"])]
        big = (max(big[0], 64), max(big[1], 64))
        anim(o / "zz-anim" / "zz-anim.gif", big, [80, 80, 90])
        (o / "zz-anim" / "zz-anim_sheet.json").write_text(json.dumps(
            {"frames": 3, "frame_w": big[0], "frame_h": big[1], "scale": 1, "duration_ms": [80, 80, 90]}), encoding="utf-8")
        anim(o / "zz-anim" / "prev1" / "zz-anim.gif", big, [40, 40, 40], 100)
        anim(o / "zz-anim" / "parts" / "head.webp", big, [80, 80, 90], 200)
        anim(o / "zz-gif" / "zz-gif.gif", big, [40, 40, 40, 40])
        anim(o / "zz-mixed" / "zz-mixed.gif", big, [40, 40, 80, 80, 90])
        anim(o / "zz-small" / "zz-small.gif", (40, 40), [40, 40])
        anim(o / "lab-zz" / "zz-test.gif", (60, 60), [40, 40])
        (o / "lab-zz" / "PART_OF").write_text("zz-anim\n", encoding="utf-8")
        A, T = card % ("#alist", "zz-anim"), "#tlist"
        res["appeared"] = until(lambda: js("!!(%s)&&!!(%s)" % (A, card % (T, "zz-test"))), 12)
        res["where"] = json.loads(js("""JSON.stringify({a:[...document.querySelectorAll('#alist .card.anim h3')].map(h=>h.textContent),
          t:[...document.querySelectorAll('#tlist .card.anim h3')].map(h=>h.textContent),nt:+document.getElementById('nt').textContent,
          sects:[...document.querySelectorAll('#tlist .sect')].map(s=>s.textContent)})""") or "{}")
        w = res["where"]
        res["testsOnly"] = ("zz-test" in w["t"] and "zz-small" in w["t"] and "zz-test" not in w["a"]
                            and "zz-small" not in w["a"] and "zz-anim" in w["a"] and w["nt"] == len(w["t"])
                            and any(s.startswith("output/lab-zz/") for s in w["sects"]))
        js("""document.querySelector('#tabs button[data-v="anims"]').click()""")
        time.sleep(0.6)
        s0 = js(src % A)
        res["verBtn"] = bool(js("!!(%s).querySelector('.vbtn[data-k=\"ver\"]')" % A))
        js("(%s).querySelector('.vbtn[data-k=\"ver\"]').click()" % A)
        res["verItems"] = js("[...document.querySelectorAll('#pickmenu button')].map(b=>b.dataset.k)") or []
        js("document.querySelector('#pickmenu button[data-k=\"prev1\"]').click()")
        res["verSwap"] = until(lambda: js(src % A) not in (s0, "") and not js("!!document.getElementById('pickmenu')"), 4)
        res["verLabel"] = js("(%s).querySelector('.vbtn[data-k=\"ver\"] .v').textContent" % A)
        res["verPills"] = js("[...(%s).querySelectorAll('.tags .tag')].map(t=>t.textContent)" % A)
        js("(%s).__keep=1" % A)                      # a re-scan that changes another card keeps this one and its choice
        (o / "zz-gif" / "zz-gif_sheet.json").write_text(json.dumps({"frames": 4, "scale": 1, "duration_ms": 40}), encoding="utf-8")
        until(lambda: False, 4.5)
        res["kept"] = bool(js("!!((%s)||{}).__keep" % A)) and js(src % A) != s0
        js("(%s).querySelector('.vbtn[data-k=\"ver\"]').click()" % A)
        js("document.querySelector('#pickmenu button[data-k=\"\"]').click()")
        res["verBack"] = until(lambda: js(src % A) == s0, 4)
        res["partBtn"] = bool(js("!!(%s).querySelector('.vbtn[data-k=\"part\"]')" % A))
        js("(%s).querySelector('.vbtn[data-k=\"part\"]').click()" % A)
        res["partItems"] = js("[...document.querySelectorAll('#pickmenu button')].map(b=>b.textContent)") or []
        js("dispatchEvent(new KeyboardEvent('keydown',{key:'Escape'}))")
        res["escape"] = not js("!!document.getElementById('pickmenu')")
        js("(%s).querySelector('.vbtn[data-k=\"part\"]').click()" % A)
        js("document.querySelector('#pickmenu button[data-k=\"p:head\"]').click()")
        res["partSwap"] = until(lambda: js(src % A) not in (s0, ""), 4)
        js("(%s).querySelector('.vbtn[data-k=\"part\"]').click()" % A)
        js("[...document.querySelectorAll('#pickmenu button')].find(b=>b.textContent.startsWith('zz-test')).click()")
        res["testSwap"] = until(lambda: js(src % A) not in (s0, "") and js("(%s).querySelector('.vbtn[data-k=\"part\"] .v').textContent" % A) == "zz-test", 4)
        js("(%s).querySelector('.vbtn[data-k=\"part\"]').click()" % A)
        js("document.querySelector('#pickmenu button[data-k=\"\"]').click()")
        res["partBack"] = until(lambda: js(src % A) == s0, 4)
        res["noBtn"] = not js("!!(%s).querySelector('.vbtn')" % (card % ("#alist", "zz-gif")))
        pills = json.loads(js("""JSON.stringify([...document.querySelectorAll('#alist .card.anim,#tlist .card.anim')].map(c=>[c.querySelector('h3').textContent,
          [...c.querySelectorAll('.tags .tag')].map(t=>t.textContent)]))""") or "[]")
        by = {n: t for n, t in pills}
        res["fps"] = {n: by.get(n) for n in ("zz-anim", "zz-gif", "zz-mixed", "zz-test")}
        res["allPills"] = bool(pills) and all(len(t) == 3 and t[0].endswith(" frames") and t[1].endswith(" fps")
                                              and t[2].endswith(" s") for _, t in pills)
        res["errors"] = js("window.__errs||[]") or []
        js("""document.querySelector('#tabs button[data-v="reqs"]').click()""")
        time.sleep(0.6)
        # information pills: text 7:1 on the pill fill, and the fill or the border clear of the card, in both themes
        res["pills"] = json.loads(js("""JSON.stringify((function(){var de=document.documentElement,was=de.classList.contains('light'),out={};
          var P=s=>{var m=s.match(/[\\d.]+/g).map(Number);return{r:m[0],g:m[1],b:m[2],a:m.length>3?m[3]:1}},
              C=(f,b)=>({r:f.r*f.a+b.r*(1-f.a),g:f.g*f.a+b.g*(1-f.a),b:f.b*f.a+b.b*(1-f.a),a:1}),
              L=c=>{var v=[c.r,c.g,c.b].map(x=>{x/=255;return x<=.03928?x/12.92:Math.pow((x+.055)/1.055,2.4)});return .2126*v[0]+.7152*v[1]+.0722*v[2]},
              R=(a,b)=>{var x=L(a),y=L(b);return (Math.max(x,y)+.05)/(Math.min(x,y)+.05)};
          var tag=document.querySelector('#alist .card.anim .tags .tag'),card=tag&&tag.closest('.card');if(!tag)return {};
          for(const th of ['dark','light']){de.classList.toggle('light',th==='light');var cs=getComputedStyle(tag),bg=C(P(getComputedStyle(card).backgroundColor),{r:0,g:0,b:0,a:1}),
            fill=C(P(cs.backgroundColor),bg),bd=C(P(cs.borderTopColor),bg),tx=C(P(cs.color),fill);
            out[th]={text:+R(tx,fill).toFixed(2),fill:+R(fill,bg).toFixed(2),border:+R(bd,bg).toFixed(2),weight:cs.fontWeight,fg:cs.color,bg:cs.backgroundColor,line:cs.borderTopColor,card:getComputedStyle(card).backgroundColor}}
          de.classList.toggle('light',was);return out})())""") or "{}")
        res["pillOk"] = bool(res["pills"]) and all(v["text"] >= 7 and (v["fill"] >= 1.25 or v["border"] >= 2) for v in res["pills"].values())
        res["ok"] = bool(res["appeared"] and res["pillOk"] and res["testsOnly"] and res["verBtn"] and res["verItems"][:2] == ["", "prev1"]
                         and res["verSwap"] and res["verLabel"] == "prev1" and "25 fps" in (res["verPills"] or [])
                         and res["kept"] and res["verBack"] and res["partBtn"]
                         and [x for x in res["partItems"]][:2] == ["Whole", "head"]
                         and any(x.startswith("zz-test") for x in res["partItems"]) and res["escape"]
                         and res["partSwap"] and res["testSwap"] and res["partBack"] and res["noBtn"]
                         and "12 fps" in (by.get("zz-anim") or []) and "25 fps" in (by.get("zz-gif") or [])
                         and "25 fps" in (by.get("zz-test") or [])          # a GIF of 40 ms delays, no sheet
                         and "12-25 fps" in (by.get("zz-mixed") or []) and res["allPills"] and not res["errors"])
    except Exception:
        res["error"] = traceback.format_exc()
    finally:
        _gone(*made)
        until(lambda: not js("[...document.querySelectorAll('.card.anim h3')].some(h=>h.textContent.startsWith('zz-'))"), 8)
    return res


def _selftest_video(win, root):
    """The video block: an output folder with a GIF, its sheet (delays 80, 80, 90 = 12 fps) and an mp4 (ffmpeg makes a
    4 s test clip in the temp copy) gives a card with a <video> that plays (currentTime advances), is sized from the native
    size times the zoom, and stays the same element through a re-scan; a Range request answers 206; an unknown file 404.
    Also: a request whose Save as names an .mp4 ticks off once source/ holds that file. Needs ffmpeg on PATH."""
    import shutil
    import http.client
    res = {"ok": False}
    d = root / "output" / "zz-video"
    md, ref = root / "prompts" / "zz-vidreq.md", root / "source" / "zz-ref.mp4"
    js = win.evaluate_js

    until = _until

    def get(port, path, headers=None):
        c = http.client.HTTPConnection("127.0.0.1", int(port), timeout=5)
        c.request("GET", path, headers={"X-Hub-Pass": PASS["now"], **(headers or {})})
        r = c.getresponse()
        body = r.read()
        out = (r.status, r.getheader("Content-Range"), r.getheader("Accept-Ranges"), body)
        c.close()
        return out
    ff = shutil.which("ffmpeg")
    if not ff:
        res["error"] = "ffmpeg not on PATH"
        return res
    try:
        from PIL import Image
        port = js("location.port")
        js("unseenEvery=1;SET.auto=false;0")         # no re-scan of the half-made folders
        d.mkdir(parents=True, exist_ok=True)
        fr = [Image.new("RGB", (8, 8), (70 * i, 20, 90)) for i in range(3)]       # frames that differ: identical neighbours would be merged
        fr[0].save(d / "zz-video.gif", save_all=True, append_images=fr[1:], duration=[80, 80, 90], loop=0)
        sheet = d / "zz-video_sheet.json"
        sheet.write_text(json.dumps({"frames": 3, "frame_w": 8, "frame_h": 8, "scale": 1, "duration_ms": [80, 80, 90]}),
                         encoding="utf-8")
        r = subprocess.run([ff, "-v", "error", "-y", "-f", "lavfi", "-i", "testsrc=size=32x32:rate=12", "-t", "4",
                            "-c:v", "libx264", "-pix_fmt", "yuv420p", str(d / "zz-video.mp4")],
                           capture_output=True, timeout=60)
        if r.returncode:
            res["error"] = "ffmpeg: " + r.stderr.decode("utf-8", "replace")[-300:]
            return res
        # six file chips, a video and both menus must not widen the card: it keeps the width of a plain one
        for extra in ("zz-video_1x.gif", "zz-video.webp", "zz-video_8x.webp", "zz-video_alpha.webm"):
            shutil.copy(d / ("zz-video.mp4" if extra.endswith("webm") else "zz-video.gif"), d / extra)
        (d / "parts").mkdir(exist_ok=True)
        shutil.copy(d / "zz-video.mp4", d / "parts" / "head.mp4")      # a part with an mp4 and no frames: the one card that plays on a <video>
        dp = root / "output" / "zz-plain"
        dp.mkdir(parents=True, exist_ok=True)
        for fn in ("zz-video.gif",) + ("zz-video_1x.gif", "zz-video.webp", "zz-video_8x.webp"):   # the same chips, no video and no menus
            shutil.copy(d / fn, dp / fn.replace("zz-video", "zz-plain"))
        shutil.copy(sheet, dp / "zz-plain_sheet.json")
        md.write_text("# Self-test\n\n## 1. Video request\n\n**Attach:** none\n\n```\nself-test\n```\n\n"
                      "**Save as:** `zz-ref.mp4`\n", encoding="utf-8")
        js("SET.auto=true;0")
        sel = ("[...document.querySelectorAll('.card.anim:not(.oa-old)')].filter(c=>c.querySelector('h3').textContent==='zz-video')"
               ".map(c=>c.querySelector('video[data-vid]'))[0]")
        whole = "[...document.querySelectorAll('.card.anim:not(.oa-old)')].find(c=>c.querySelector('h3').textContent==='zz-video')"
        res["wholeCanvas"] = until(lambda: js("(function(c){return !!c&&!c.querySelector('video')})(" + whole + ")"), 8)
        res["fps"] = until(lambda: js("[...document.querySelectorAll('.card.anim:not(.oa-old)')].some(c=>c.querySelector('h3').textContent==='zz-video'"
                                      "&&[...c.querySelectorAll('.tag')].some(t=>t.textContent==='12 fps'))"), 3)
        cw = lambda n: ("(function(c){if(!c)return null;var f=c.querySelector('.files'),m=c.querySelector('.mbox');return [c.offsetWidth,"
                        "m.offsetWidth,f.scrollWidth,f.clientWidth,f.children.length]})([...document.querySelectorAll('.card.anim:not(.oa-old)')]"
                        ".find(c=>c.querySelector('h3').textContent==='%s'))" % n)
        was_view = js("(document.querySelector('.view.on')||{id:'v-reqs'}).id.slice(2)")
        want_view = js("([...document.querySelectorAll('.card.anim:not(.oa-old)')].find(c=>c.querySelector('h3').textContent==='zz-video')||document.body).closest('.view').id.slice(2)")
        js("document.querySelector('#tabs button[data-v=\"%s\"]').click()" % want_view)
        until(lambda: (js(cw("zz-plain")) or [0])[0] > 0 and (js(cw("zz-video")) or [0, 0, 0, 0, 0])[4] >= 6 and js(cw("zz-video"))[0] > 0, 8)
        res["wide"] = [js(cw("zz-video")), js(cw("zz-plain"))]
        w6, wp = res["wide"]
        res["widthOk"] = bool(w6 and wp and abs(w6[0] - wp[0]) <= 40 and w6[0] <= 260 and w6[4] >= 6 and w6[2] <= w6[3] and wp[2] <= wp[3])   # an 8 px clip: both cards are only as wide as their longest chip
        js("document.querySelector('#tabs button[data-v=\"%s\"]').click()" % was_view)
        # the part menu: head = mp4 only, the one card that plays on a <video>
        res["partMenu"] = until(lambda: js("!!(" + whole + ").querySelector('.vbtn[data-k=part]')"), 8)
        js("(" + whole + ").querySelector('.vbtn[data-k=part]').click()")
        until(lambda: js("!!document.querySelector('#pickmenu button[data-k=\"p:head\"]')"), 4)
        js("document.querySelector('#pickmenu button[data-k=\"p:head\"]').click()")
        res["card"] = until(lambda: js("!!(" + sel + ")"))
        if not res["card"]:
            return res
        js(sel + ".__keep=1")
        # the playback row of a video card: the speed buttons set playbackRate, the toggle pauses and plays
        cq = "([...document.querySelectorAll('.card.anim:not(.oa-old)')].find(c=>c.querySelector('h3').textContent==='zz-video'))"
        js("document.querySelector('#tabs button[data-v=\"%s\"]').click()" % want_view)
        js(cq + ".scrollIntoView({block:'center'})")
        time.sleep(1.0)
        vid = cq + ".querySelector('video')"
        c1 = lambda q: js(cq + ".querySelector(%s).click()" % json.dumps(q))
        c1("[data-sp='0.5']")
        v1 = js(vid + ".playbackRate")
        c1("[data-act=play]")
        time.sleep(0.3)
        v2 = js(vid + ".paused")
        c1("[data-act=play]")
        until(lambda: not js(vid + ".paused"), 4)
        v3 = js(vid + ".paused")
        c1("[data-sp='2']")
        v4 = js(vid + ".playbackRate")
        c1("[data-sp='1']")
        res["vctl"] = bool(v1 == 0.5 and v2 is True and v3 is False and v4 == 2)
        t0 = js("(%s).currentTime" % sel) or 0
        res["hidden"] = bool(js("document.hidden"))
        res["plays"] = until(lambda: (js("(%s).currentTime" % sel) or 0) > t0 + 0.3 and not js("(%s).paused" % sel), 8)
        res["t"] = [t0, js("(%s).currentTime" % sel)]
        res["media"] = js("(function(e){return [e.readyState,e.networkState,e.error&&e.error.code,e.paused,document.hidden,e.currentSrc]})(%s)" % sel)
        res["size"] = js("""(function(){var e=%s,z=parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--zp'))||1,
          r=getComputedStyle(e);return [Math.round(parseFloat(r.width)),Math.round(parseFloat(r.height)),8*z,8*z,e.videoWidth]})()""" % sel)
        res["sizeOk"] = res["size"][0] == res["size"][2] and res["size"][1] == res["size"][3] and res["size"][4] == 32
        src = js("(%s).getAttribute('src')" % sel)
        st, cr, ar, body = get(port, src, {"Range": "bytes=0-99"})
        res["range"] = [st, cr, ar, len(body)]
        res["range416"] = get(port, src, {"Range": "bytes=99999999-"})[0]
        res["unknown"] = get(port, "/f/000000000000", {"Range": "bytes=0-9"})[0]
        # the request that wants an .mp4: missing, then saved once the file is in source/
        def chip():
            c = http.client.HTTPConnection("127.0.0.1", int(port), timeout=5)
            c.request("GET", "/api/state", headers={"X-Hub": "1", "X-Hub-Pass": PASS["now"]})
            j = json.loads(c.getresponse().read())
            c.close()
            for g in j.get("groups", []):
                for q in g["requests"]:
                    if q["id"] == "zz-vidreq:1":
                        return [x["state"] for x in q["results"]]
        res["reqBefore"] = until(lambda: chip() == ["missing"], 6)
        ref.parent.mkdir(exist_ok=True)
        ref.touch()
        res["reqSaved"] = until(lambda: chip() == ["saved"], 8)
        sheet.write_text(sheet.read_text(encoding="utf-8") + " ", encoding="utf-8")     # a re-scan: the card must be kept
        time.sleep(4.5)
        res["kept"] = bool(js("!!((%s)||{}).__keep" % sel))
        res["errors"] = js("window.__errs||[]") or []
        js("document.querySelector('#tabs button[data-v=\"%s\"]').click()" % was_view)
        res["ok"] = bool(res["card"] and res["wholeCanvas"] and res["fps"] and res["plays"] and res["sizeOk"] and res["widthOk"] and res["vctl"] and res["kept"]
                         and res["range"][0] == 206 and res["range"][1] == f"bytes 0-99/{(d / 'zz-video.mp4').stat().st_size}"
                         and res["range"][2] == "bytes" and res["range"][3] == 100 and res["range416"] == 416
                         and res["unknown"] == 404 and res["reqBefore"] and res["reqSaved"] and not res["errors"])
    except Exception:
        res["error"] = traceback.format_exc()
    finally:
        _gone(d, root / "output" / "zz-plain", md, ref)
        until(lambda: not js("[...document.querySelectorAll('.card.anim h3')].some(h=>h.textContent==='zz-video')"), 8)
    return res


def _selftest_launcher(win, root):
    """What a self-test start leaves out: the launcher's with_extra wrappers. One real scan of a small folder with the
    wrapper of saved older launchers (exactly two arguments), and with this launcher's own with_extra when there is one:
    the scan works and the wrapper's stamp counts. And a scan that always fails must not pass for a working page."""
    import ast
    import shutil
    import types
    g, js, out = globals(), win.evaluate_js, {"ok": False}
    names = ("fingerprint", "scan_animations", "scan_requests")
    real, path = {n: g[n] for n in names}, list(sys.path)
    was_mod = sys.modules.get("extra_code")
    d = Path(tempfile.mkdtemp(prefix="arthub-launch-")).resolve()
    with LOCK:
        state = dict(STATE)
    stamp = ["1"]
    end = time.time() + 60                           # the page's own first state comes first
    while not js("!!last&&!busy") and time.time() < end:
        time.sleep(0.25)
    try:
        from PIL import Image
        (d / "output" / "one").mkdir(parents=True)
        (d / "prompts").mkdir()
        ims = [Image.new("RGB", (8, 8), (i * 60, 0, 0)) for i in range(4)]
        ims[0].save(d / "output" / "one" / "one_4x.gif", save_all=True, append_images=ims[1:], duration=80)
        (d / "prompts" / "r.md").write_text("# T\n\n## 1. T\n\n**Attach:** `x.png`\n\n```\nt\n```\n\n**Save as:** `y.png`\n", encoding="utf-8")

        def two(_mod):
            fp = g["fingerprint"]

            def fingerprint(root, ignore):
                return hashlib.sha1((fp(root, ignore) + stamp[0]).encode("utf-8")).hexdigest()[:16]
            g["fingerprint"] = fingerprint
        ways = {"older": two}
        fake = types.ModuleType("extra_code")       # nothing is copied; the stamp is the test's
        fake.sync, fake.stamp = (lambda *a, **k: []), (lambda *a, **k: stamp[0])
        for f in sorted(root.glob("*.pyw")):
            for n in ast.parse(f.read_text(encoding="utf-8")).body:
                if isinstance(n, ast.FunctionDef) and n.name == "with_extra":
                    ns = {"sys": sys, "CODE": d, "HERE": d}
                    exec(compile(ast.Module([n], []), f.name, "exec"), ns)
                    ways[f.name] = ns["with_extra"]
        sys.modules["extra_code"] = fake
        for name, wrap in ways.items():
            try:
                with _SCANLOCK:
                    wrap(sys.modules[__name__])
                    try:
                        s = _scan(d, [])
                        same = g["fingerprint"](d, []) == s["sig"] != ""
                        stamp[0] += "x"
                        out[name] = bool(len(s["animations"]) == 1 and len(s["groups"]) == 1 and same
                                         and g["fingerprint"](d, []) != s["sig"])
                    finally:
                        g.update(real)
                        with LOCK:
                            STATE.clear()
                            STATE.update(state)
            except Exception:
                out[name], out["error"] = False, traceback.format_exc()
        # a file written at any moment of a scan: what the scan did not show must not pass as shown (its sig differs from
        # the ping's, or is empty)
        lost, n = [], 0
        for kind in ("animation", "attachment"):
            for at in range(1, 6):                   # the scan's fingerprint calls, and 5: while the requests are read
                n += 1
                calls, name = [0], f"r{n}"
                gif, pic = d / "output" / "one" / f"{name}_4x.gif", d / f"{name}.png"
                if kind == "attachment":             # a new request names a picture that arrives during the scan
                    (d / "prompts" / f"{name}.md").write_text(
                        f"# T\n\n## 1. T\n\n**Attach:** `{name}.png`\n\n```\nt\n```\n\n**Save as:** `y.png`\n", encoding="utf-8")

                def write(gif=gif, pic=pic, kind=kind):
                    if kind == "animation":
                        shutil.copy(d / "output" / "one" / "one_4x.gif", gif)
                    else:
                        ims[0].save(pic)

                def spy(root, ignore, *a, calls=calls, at=at, write=write):
                    v = real["fingerprint"](root, ignore, *a)
                    calls[0] += 1
                    if calls[0] == at:
                        write()
                    return v

                def reqs(*a, at=at, write=write, **k):
                    v = real["scan_requests"](*a, **k)
                    if at == 5:
                        write()
                    return v
                with _SCANLOCK:
                    g["fingerprint"], g["scan_requests"] = spy, reqs
                    try:
                        s = _scan(d, [])
                        g.update(real)
                        shown = (any(a["name"] == name for a in s["animations"]) if kind == "animation" else
                                 any(x["ok"] for q in s["groups"] for r in q["requests"] for x in r["attach"] if x["name"] == pic.name))
                        there = gif.is_file() or pic.is_file()
                        if there and not shown and s["sig"] == fingerprint(d, []):
                            lost.append([kind, at])
                    finally:
                        g.update(real)
                        with LOCK:
                            STATE.clear()
                            STATE.update(state)
        out["lost"] = lost
        # the page: a scan a file changed under, after which the folders look as before, is tried again
        js("SET.auto=false;0")
        end = time.time() + 30
        while js("busy") and time.time() < end:
            time.sleep(0.25)
        real_scan, faked = g["scan"], []

        def once(*a, **k):
            s = real_scan(*a, **k)
            if faked:
                return s
            faked.append(1)
            return dict(s, sig="")
        once.last = None
        try:
            once.last = real_scan.last
            g["scan"] = once
            js("unseenEvery=1;last.sig='x';triedSig='';SET.auto=true;0")
            end = time.time() + 60
            while time.time() < end and not (faked and js("!busy&&!!last.sig&&last.sig!=='x'")):
                time.sleep(0.25)
            out["again"] = bool(faked and js("!busy&&!!last.sig&&last.sig!=='x'"))
        finally:
            g["scan"] = real_scan
        # code error: not "said"; the disk refuses: "said"
        said = {}
        js("SET.auto=false;0")
        for kind, exc in (("code", TypeError("self-test")), ("disk", PermissionError("self-test"))):
            def fail(*_a, **_k):
                raise exc
            js("said=null;0")
            with _SCANLOCK:
                g["scan_requests"] = fail
            js("refresh(false,true);0")
            end = time.time() + 30
            while js("said===null||busy") and time.time() < end:
                time.sleep(0.25)
            said[kind] = js("said")
            with _SCANLOCK:
                g.update(real)
        out["said"] = said
        out["ok"] = bool(all(out[n] for n in ways) and not lost and out["again"] and said == {"code": False, "disk": True})
        js("said=false;0")
    except Exception:
        out["error"] = traceback.format_exc()
    finally:
        g.update(real)
        sys.path[:] = path
        sys.modules.pop("extra_code", None)
        if was_mod:
            sys.modules["extra_code"] = was_mod
        js("SET.auto=true;triedSig='';0")
        shutil.rmtree(d, ignore_errors=True)
    return out


def _selftest_fixes(win, root):
    """The Fixes view lists open fixes only: a card is done when every Save as result is saved in source/ (a rejected file
    newer than it reopens the card); "**Status:** open|done" in the card wins. Done cards sit behind the "Done (n)" toggle."""
    global FIX_FILE
    res = {"ok": False}
    real, FIX_FILE = FIX_FILE, "zz-fix-requests.md"   # the real fix-requests.md is never touched: the view reads this one meanwhile
    md = root / "prompts" / FIX_FILE
    sa, sb, sc = (root / "source" / f"zz-fix-{x}.png" for x in "abc")
    js = win.evaluate_js

    until = _until

    def card(n, name, status=""):
        return (f"## {n}. zz fix {n}\n\n**Animation:** Idle\n" + (f"**Status:** {status}\n" if status else "") +
                f"**Attach:** none\n**Save as:** `source\\{name}`\n\n```\nzz\n```\n\n")
    view = ("JSON.stringify({n:document.querySelectorAll('#flist .card.req').length,nf:document.getElementById('nf').textContent,"
            "empty:(document.querySelector('#flist .empty')||{}).textContent||'',done:document.getElementById('fdone').textContent,"
            "hid:document.getElementById('fdone').hidden})")
    st = lambda: json.loads(js(view) or "{}")
    try:
        sa.parent.mkdir(exist_ok=True)
        sa.write_bytes(b"x")
        md.write_text("# fixes\n\n" + card(1, sa.name) + card(2, sb.name), encoding="utf-8")
        res["one"] = until(lambda: st()["n"] == 1 and st()["nf"] == "1", 10) and st()
        sb.write_bytes(b"x")
        res["none"] = until(lambda: st()["n"] == 0 and st()["nf"] == "0" and st()["empty"] == "No open fixes.", 12) and st()
        res["doneBtn"] = st().get("done") == "Done (2)" and not st().get("hid")
        sc.write_bytes(b"x")
        md.write_text("# fixes\n\n" + card(1, sa.name) + card(2, sb.name) + card(3, sc.name, "open"), encoding="utf-8")
        res["status"] = until(lambda: st()["n"] == 1 and st()["nf"] == "1", 12) and st()
        # "**Status:** open" over a file that already exists in source/: its chip says "redo wanted", not saved
        res["redoChip"] = until(lambda: "redo wanted" in (js("document.querySelector('#flist .chip.redo')&&document.querySelector('#flist .chip.redo').textContent") or ""), 6)
        js("document.getElementById('fdone').click()")
        res["toggle"] = until(lambda: st()["n"] == 3, 6) and st()
        js("document.getElementById('fdone').click()")
        res["back"] = until(lambda: st()["n"] == 1, 6)
        res["ok"] = bool(res["one"] and res["none"] and res["doneBtn"] and res["status"] and res["redoChip"] and res["toggle"] and res["back"])
    except Exception:
        res["error"] = traceback.format_exc()
    finally:
        _gone(sa, sb, sc, md)
        FIX_FILE = real
    return res


def _selftest_player(win, root):
    """The playback controls: every animation card has the control row; a <name>_slow export on the same canvas is one card
    with a speed switch (picking it swaps the media and the fps pill); pause stops the frame readout and
    play moves it, 0.5x moves about half as many frames as 1x, one step is exactly 1 frame, a re-scan keeps a paused card
    paused, nothing plays in a view that is not shown, and a morph leaves no <video> copy."""
    from PIL import Image
    res = {"ok": False}
    o = root / "output"
    made = [o / "zz-pl", o / "zz-plg", o / "zz-plm", o / "zz-pls", o / "zz-plh", o / "zz-plq"]
    js = win.evaluate_js

    until = _until

    def gif(p, size, base):
        p.parent.mkdir(parents=True, exist_ok=True)
        fr = [Image.new("RGB", size, ((base + 11 * i) % 256, 90, 160)) for i in range(20)]
        fr[0].save(p, save_all=True, append_images=fr[1:], duration=[80] * 20, loop=0)

    def sheet(p, ms):
        p.write_text(json.dumps({"frames": 20, "frame_w": size[0], "frame_h": size[1], "scale": 1, "duration_ms": [ms] * 20}), encoding="utf-8")
    card = "([...document.querySelectorAll('.card.anim:not(.oa-old)')].find(c=>c.querySelector('h3').textContent==='%s'))"
    rd = lambda n: js("(%s.querySelector('.rd')||{}).textContent" % (card % n)) or ""
    frame = lambda n: int((rd(n) or "0 / 0").split("/")[0])
    click = lambda n, sel: js("%s.querySelector(%s).click()" % (card % n, json.dumps(sel)))
    try:
        size = (64, 64)
        with _SCANLOCK:
            listed = scan_animations(root, [], {})
        for a in listed:
            if not a["testdir"] and a["char"] == char_of("zz-pl"):
                size = (max(size[0], a["w"]), max(size[1], a["h"]))
        gif(o / "zz-pl" / "zz-pl.gif", size, 0)
        sheet(o / "zz-pl" / "zz-pl_sheet.json", 80)
        gif(o / "zz-pl" / "zz-pl_slow.gif", size, 30)
        sheet(o / "zz-pl" / "zz-pl_slow_sheet.json", 320)
        gif(o / "zz-plg" / "zz-plg.gif", size, 60)                       # a GIF with no sheet
        # a WebP stores one frame for identical neighbours: 12 real frames, fewer stored; the card must still say 12 frames
        fr = [Image.new("RGB", size, (20 * k, 90, 160)) for k in (0, 0, 1, 1, 1, 2, 3, 3, 4, 5, 5, 6)]
        mp = o / "zz-plm" / "zz-plm.webp"
        mp.parent.mkdir(parents=True, exist_ok=True)
        fr[0].save(mp, save_all=True, append_images=fr[1:], duration=80, loop=0, lossless=True)
        with Image.open(mp) as im:
            res["storedFrames"] = getattr(im, "n_frames", 1)
        # a loop whose last frame is its first (an animation that ends on the rest frame): 6 frames, frame 5 == frame 0
        ps = o / "zz-pls" / "zz-pls.gif"
        ps.parent.mkdir(parents=True, exist_ok=True)
        fr = [Image.new("RGB", size, (30 * k, 90, 160)) for k in (0, 1, 2, 3, 4, 0)]
        fr[0].save(ps, save_all=True, append_images=fr[1:], duration=[80] * 6, loop=0)
        # the same loop with a pause on that last frame: it plays in full
        ph = o / "zz-plh" / "zz-plh.gif"
        ph.parent.mkdir(parents=True, exist_ok=True)
        fr[0].save(ph, save_all=True, append_images=fr[1:], duration=[80] * 5 + [800], loop=0)
        # old versions: the delays their player gets are one per stored frame of the file itself
        with LOCK:
            known = dict(STATE["files"])
        res["versionDurs"], seen = [], 0
        for a in listed:
            for v in a.get("versions", []):
                q = known.get(v["id"])
                if v.get("pdurs") and q and q.is_file() and seen < 12:
                    seen += 1
                    with Image.open(q) as im:
                        n = getattr(im, "n_frames", 1)
                    got = (_get(int(js("location.port")), "/durs/" + v["id"]) or {}).get("durs") if v.get("lazy") else v["pdurs"]
                    if len(got or []) != n:
                        res["versionDurs"].append([a["name"], v["key"], len(got or []), n])
        res["versionsSeen"] = seen
        # exact pixels: the strip the canvas player draws from keeps the export's colours exactly (4 colours + transparent, no blending)
        pq = o / "zz-plq" / "zz-plq.gif"
        pq.parent.mkdir(parents=True, exist_ok=True)
        pal = [(220, 40, 40, 255), (40, 200, 60, 255), (30, 60, 230, 255), (240, 220, 40, 255), (0, 0, 0, 0)]
        qf = []
        for f in range(3):
            im = Image.new("RGBA", size, (0, 0, 0, 0))
            for yy in range(size[1]):
                for xx in range(size[0]):
                    im.putpixel((xx, yy), pal[(xx // 3 + yy // 3 + f) % 5])
            qf.append(im)
        qf[0].save(pq, save_all=True, append_images=qf[1:], duration=[80] * 3, loop=0, disposal=2)
        res["cards"] = until(lambda: js("!!%s&&!!%s&&!!%s&&!!%s&&!!%s" % (card % "zz-pl", card % "zz-plg", card % "zz-plm", card % "zz-pls", card % "zz-plq")), 12)
        try:
            import http.client
            import io
            src = js("%s.querySelector('.mbox').firstElementChild.getAttribute('src')||''" % (card % "zz-plq")) or ""
            sid = src.split("/f/")[-1].split("?")[0]
            conn = http.client.HTTPConnection("127.0.0.1", int(js("location.port")), timeout=10)
            conn.request("GET", "/strip/%s?w=%d&h=%d&v=1" % (sid, size[0], size[1]), headers={"X-Hub-Pass": PASS["now"]})
            r = conn.getresponse()
            body = r.read()
            conn.close()
            sp = Image.open(io.BytesIO(body)).convert("RGBA")
            want = set()
            with Image.open(pq) as g:
                for i in range(g.n_frames):
                    g.seek(i)
                    want |= {tuple(c) if c[3] else (0, 0, 0, 0) for c in set(g.convert("RGBA").getdata())}
            got = {tuple(c) if c[3] else (0, 0, 0, 0) for c in sp.getdata()}
            res["strip"] = [r.status, sp.size, len(got), len(want)]
            res["stripOk"] = bool(r.status == 200 and got == want and sp.size == (size[0] * 3, size[1]))
        except Exception:
            res["strip"] = traceback.format_exc()[-200:]
            res["stripOk"] = False
        mpills = lambda: js("[...%s.querySelectorAll('.tag')].map(t=>t.textContent).join('|')" % (card % "zz-plm")) or ""
        res["mergedPills"] = mpills()
        res["mergedOk"] = res["storedFrames"] < 12 and ("12 frames" in res["mergedPills"] and "12.5 fps" in res["mergedPills"])
        st = json.loads(js("""JSON.stringify({ctl:[...document.querySelectorAll('.card.anim:not(.oa-old)')].filter(c=>/^zz-pl/.test(c.querySelector('h3').textContent)).map(c=>!!c.querySelector('.ctl')),
          slowCard:!![...document.querySelectorAll('.card.anim:not(.oa-old)')].find(c=>c.querySelector('h3').textContent==='zz-pl_slow'),
          spd:[...(%s.querySelectorAll('.spd button')||[])].map(b=>b.textContent),noSpd:!%s.querySelector('.spd')})""" % (card % "zz-pl", card % "zz-plg")) or "{}")
        res["struct"] = st
        res["structOk"] = bool(len(st.get("ctl", [])) >= 4 and all(st["ctl"]) and not st.get("slowCard") and len(st.get("spd", [])) == 2 and st.get("noSpd"))
        res["hidden"] = bool(js("document.hidden"))
        pills = lambda n: js("[...%s.querySelectorAll('.tag')].map(t=>t.textContent).join('|')" % (card % n)) or ""
        shows = lambda: js("%s._pl.m.id" % (card % "zz-pl"))
        base = shows()
        click("zz-pl", ".spd button[data-sp=slow]")
        res["variant"] = until(lambda: "3 fps" in pills("zz-pl") and "12.5 fps" not in pills("zz-pl") and shows() != base, 8)
        click("zz-pl", ".spd button[data-sp='']")
        res["variantBack"] = until(lambda: "12.5 fps" in pills("zz-pl") and shows() == base, 8)
        res["variantOk"] = bool(res["variant"] and res["variantBack"])
        view = js("%s.closest('.view').id.slice(2)" % (card % "zz-pl"))
        was = js("(document.querySelector('.view.on')||{id:'v-reqs'}).id.slice(2)")
        js("document.querySelector('#tabs button[data-v=\"%s\"]').click()" % view)
        time.sleep(1.0)
        for n in ("zz-pl", "zz-plg"):
            js("%s.scrollIntoView({block:'center'})" % (card % n))
            res["ready_" + n] = until(lambda: "/" in rd(n) and js("%s.querySelector('canvas')!==null" % (card % n)), 10)
        t = {}
        js("%s.scrollIntoView({block:'center'})" % (card % "zz-plm"))
        until(lambda: "/ 12" in rd("zz-plm"), 10)                       # the readout counts real frames, not stored ones
        click("zz-plm", "[data-act=play]")
        time.sleep(0.3)
        f0 = frame("zz-plm")
        click("zz-plm", "[data-act=fwd]")
        res["mergedStep"] = (frame("zz-plm") - f0) % 12 == 1 and rd("zz-plm").endswith("/ 12")
        click("zz-plm", "[data-act=play]")
        # the wrap skips the last frame when it equals the first: drawn indexes ..., 4, 0, 1 and never 5; by hand 4 -> 5 is a step
        js("%s.scrollIntoView({block:'center'})" % (card % "zz-pls"))
        until(lambda: "/ 6" in rd("zz-pls"), 10)
        js("window.__dl=[]")
        time.sleep(2.4)
        seq = [f for nm, f in (js("window.__dl") or []) if nm == "zz-pls"]
        js("window.__dl=null")
        res["skipSeq"] = seq[:14]
        click("zz-pls", "[data-act=play]")
        wraps = [i for i in range(1, len(seq)) if seq[i] == 0]
        res["skipOk"] = bool(len(wraps) >= 2 and 5 not in seq and all(seq[i - 1] == 4 and seq[i + 1:i + 2] in ([1], []) for i in wraps if i < len(seq)))
        end = 0
        while frame("zz-pls") != 5 and end < 8:                    # step to frame index 4 (readout 5 / 6)
            click("zz-pls", "[data-act=fwd]")
            end += 1
        click("zz-pls", "[data-act=fwd]")
        res["skipStep"] = frame("zz-pls") == 6
        click("zz-pls", "[data-act=play]")
        js("%s.scrollIntoView({block:'center'})" % (card % "zz-plh"))
        until(lambda: "/ " in rd("zz-plh") and js("%s._pl.kind" % (card % "zz-plh")) == "canvas", 10)
        res["pauseKept"] = js("(p=>p.skip===false&&p.durs[p.ns-1]===800)(%s._pl)" % (card % "zz-plh")) is True
        for n in ("zz-pl", "zz-plg"):
            js("%s.scrollIntoView({block:'center'})" % (card % n))
            time.sleep(0.5)
            click(n, "[data-sp='1']")
            a = frame(n)
            time.sleep(0.5)
            t[n + "_play"] = frame(n) != a
            click(n, "[data-act=play]")                              # pause
            time.sleep(0.2)
            a = rd(n)
            time.sleep(0.3)
            t[n + "_hold"] = rd(n) == a and bool(js("!!%s.querySelector('.mbox').firstElementChild.dataset.held" % (card % n)))
            f0 = frame(n)
            click(n, "[data-act=fwd]")
            t[n + "_step"] = (frame(n) - f0) % 20 == 1
            click(n, "[data-act=play]")                              # play again
            for sp, key in (("1", "d1"), ("0.5", "d05")):
                click(n, "[data-sp='%s']" % sp)
                time.sleep(0.2)
                a = frame(n)
                time.sleep(0.64)
                t[n + key] = (frame(n) - a) % 20
            click(n, "[data-sp='1']")
            t[n + "_half"] = abs(t[n + "d1"] - 2 * t[n + "d05"]) <= 2 and t[n + "d1"] >= 5
        res["t"] = t
        res["timingOk"] = all(v for k, v in t.items() if not (k.endswith("d1") or k.endswith("d05"))) and res["mergedStep"]
        # a held card stays held through a view change and a re-scan; nothing plays in a view that is not shown
        click("zz-pl", "[data-act=play]")
        js("%s.__keep=1" % (card % "zz-pl"))
        other = "tests" if view == "anims" else "anims"
        js("window.__oldv=0;new MutationObserver(()=>{window.__oldv=Math.max(window.__oldv,document.querySelectorAll('.oa-old video').length)}).observe(document.body,{subtree:true,childList:true})")
        js("document.querySelector('#tabs button[data-v=\"%s\"]').click()" % other)
        time.sleep(1.2)
        res["offPaused"] = bool(js("[...PLAYERS].filter(p=>p.card.closest('#v-%s')).every(p=>p.el.__vis===false&&(p.el.tagName!=='VIDEO'||p.el.paused))" % view))
        js("document.querySelector('#tabs button[data-v=\"%s\"]').click()" % view)
        time.sleep(1.2)
        sheet(o / "zz-plg" / "zz-plg_sheet.json", 80)
        time.sleep(4.5)
        res["heldKept"] = bool(js("!!%s.__keep&&!!%s.querySelector('.mbox').firstElementChild.dataset.held" % (card % "zz-pl", card % "zz-pl")))
        res["noOldVideo"] = js("window.__oldv") == 0
        click("zz-pl", "[data-act=play]")
        js("document.querySelector('#tabs button[data-v=\"%s\"]').click()" % was)
        res["errors"] = js("window.__errs||[]") or []
        res["ok"] = bool(res["cards"] and res["structOk"] and res["variantOk"] and res["timingOk"] and res["mergedOk"] and res["stripOk"] and not res["errors"] and res["skipOk"] and res["skipStep"] and res["pauseKept"]
                         and res["versionsSeen"] and not res["versionDurs"] and res["offPaused"] and res["heldKept"] and res["noOldVideo"])
    except Exception:
        res["error"] = traceback.format_exc()
    finally:
        _gone(*made)
        until(lambda: not js("[...document.querySelectorAll('.card.anim h3')].some(h=>/^zz-pl/.test(h.textContent))"), 8)
    return res


def _selftest_fit(win, root):
    """A wide export (900 x 200, with and without an mp4) and a small plain one: at every zoom step and at shell widths 1400 and
    1000 the media is drawn at exactly native width x zoom (no cap), the card lies inside the cards area, the visible media inside
    the card; when the media is wider than the row the stage scrolls (its right end shows the last pixel column inside the card),
    dragging pans it without toggling pause, and the plain card keeps its plain width. Needs ffmpeg on PATH."""
    import shutil
    from PIL import Image
    res = {"ok": False}
    o = root / "output"
    made = [o / "zz-wd", o / "zz-wdv", o / "zz-wp"]
    js = win.evaluate_js

    until = _until
    TESTING.append("zz-w*")                          # all three under Testing, whatever sizes this project's own exports have
    try:
        for d, size in zip(made, ((900, 200), (900, 200), (60, 40))):
            d.mkdir(parents=True, exist_ok=True)
            fr = [Image.new("RGB", size, (40 * i, 90, 160)) for i in range(3)]
            fr[0].save(d / (d.name + ".gif"), save_all=True, append_images=fr[1:], duration=[80] * 3, loop=0)
        subprocess.run([shutil.which("ffmpeg") or "ffmpeg", "-v", "error", "-y", "-f", "lavfi", "-i", "testsrc=size=900x200:rate=12", "-t", "1",
                        "-c:v", "libx264", "-pix_fmt", "yuv420p", str(o / "zz-wdv" / "zz-wdv.mp4")], check=True, capture_output=True, timeout=60)
        card = "([...document.querySelectorAll('.card.anim:not(.oa-old)')].find(c=>c.querySelector('h3').textContent==='%s'))"
        res["cards"] = until(lambda: js("!!%s&&!!%s&&!!%s" % (card % "zz-wd", card % "zz-wdv", card % "zz-wp")), 12)
        res["hidden"] = bool(js("document.hidden"))
        view = js("%s.closest('.view').id.slice(2)" % (card % "zz-wd"))
        was = js("(document.querySelector('.view.on')||{id:'v-reqs'}).id.slice(2)")
        zbtn = "#zoom" if view == "anims" else "#tzoom"
        zoom0 = js("zoom")
        js("document.querySelector('#tabs button[data-v=\"%s\"]').click()" % view)
        time.sleep(1.0)
        measure = """JSON.stringify(['zz-wd','zz-wdv','zz-wp'].map(n=>{const c=[...document.querySelectorAll('.card.anim:not(.oa-old)')].find(x=>x.querySelector('h3').textContent===n),
          list=c.parentElement.getBoundingClientRect(),st=c.querySelector('.stage'),sr=st.getBoundingClientRect(),cr=c.getBoundingClientRect(),
          m=c.querySelector('.mbox').firstElementChild,mr=m.getBoundingClientRect(),vl=Math.max(mr.left,sr.left),vr=Math.min(mr.right,sr.right),
          end=(st.scrollLeft=st.scrollWidth,st.getBoundingClientRect(),m.getBoundingClientRect().right),
          out={n,cw:cr.width,list:[list.left,list.right],card:[cr.left,cr.right],mw:m.offsetWidth,vis:[vl,vr],sw:st.scrollWidth,cw2:st.clientWidth,
            end:end,endIn:end<=cr.right+.5&&end<=st.getBoundingClientRect().right+.5,mbox:c.querySelector('.mbox').offsetWidth,ir:getComputedStyle(m).imageRendering,bw:m.tagName==='CANVAS'?m.width:0,sm:m.tagName==='CANVAS'?m.getContext('2d').imageSmoothingEnabled:false};st.scrollLeft=0;return out}))"""
        rows, ok = [], True
        old = js("(document.querySelector('.shell').style.maxWidth||'')")
        for shell in (1400, 1000):
            js("document.querySelector('.shell').style.maxWidth='%dpx';dispatchEvent(new Event('resize'))" % shell)
            for z in (1, 2, 3):
                js("document.querySelector('%s [data-z=\"%d\"]').click()" % (zbtn, z))
                time.sleep(1.3)
                got = json.loads(js(measure) or "[]")
                zp = float(js("getComputedStyle(document.documentElement).getPropertyValue('--zp')") or z)
                dpr = float(js("devicePixelRatio") or 1)
                ok = ok and abs(zp * dpr - round(zp * dpr)) < 0.01 and (abs(dpr - round(dpr)) > 0.001 or zp == z)   # whole device pixels per art pixel
                row = [shell, z, zp, dpr]
                for g in got:
                    wide = g["n"] != "zz-wp"
                    nat = 900 if wide else 60
                    good = (abs(g["mw"] - nat * zp) < 0.5 and g["card"][0] >= g["list"][0] - .5 and g["card"][1] <= g["list"][1] + .5
                            and g["vis"][0] >= g["card"][0] - .5 and g["vis"][1] <= g["card"][1] + .5)
                    good = good and g["ir"] == "pixelated" and g["bw"] in (0, nat) and not g["sm"]     # crisp: pixelated scaling, native backing store, no smoothing
                    if wide and nat * zp + 60 > g["list"][1] - g["list"][0]:
                        good = good and g["sw"] > g["cw2"] and g["endIn"]
                    if not wide:
                        good = good and g["cw"] <= max(g["mbox"] + 60, 260) + 1 and g["cw"] < 400
                    ok = ok and good
                    row.append([g["n"], round(g["mw"]), round(g["cw"]), good])
                rows.append(row)
        # the zoom buttons can be reached at every scroll position: at each zoom, at the top, middle and bottom, each button is what a
        # click at its centre hits, and a click there (at the very bottom) sets that zoom
        js("document.querySelector('.shell').style.maxWidth='%s';dispatchEvent(new Event('resize'))" % old)
        reach = []
        hit = ("(()=>{const s=document.querySelector('#scroller');s.scrollTop=(s.scrollHeight-s.clientHeight)*%s;"
               "return JSON.stringify([Math.round(s.scrollTop),[...document.querySelectorAll('" + zbtn + " button')].every(b=>{const r=b.getBoundingClientRect();"
               "return r.width>0&&document.elementFromPoint(r.left+r.width/2,r.top+r.height/2)===b})])})()")
        for z in (1, 2, 3, 4):
            json.loads(js(hit % 1))
            js("(()=>{const r=document.querySelector('%s [data-z=\"%d\"]').getBoundingClientRect(),e=document.elementFromPoint(r.left+r.width/2,r.top+r.height/2);if(e)e.click()})()" % (zbtn, z))
            time.sleep(1.2)
            got = [json.loads(js(hit % f)) for f in ("0", ".5", "1")]
            reach.append([z, js("zoom") == z] + got)
        res["zoomReach"] = reach
        ok = ok and all(r[1] and all(g[1] for g in r[2:]) for r in reach) and any(r[4][0] > 200 for r in reach)
        js("document.querySelector('#scroller').scrollTop=0")
        # drag pans and opens nothing; a plain click opens Review
        drag = """(function(){var c=%s,g=c.querySelector('.stage'),mb=c.querySelector('.mbox'),h0=RW.on,x=500;
          g.dispatchEvent(new PointerEvent('pointerdown',{clientX:x,clientY:300,button:0,bubbles:true}));
          dispatchEvent(new PointerEvent('pointermove',{clientX:x-120,clientY:300,buttons:1,bubbles:true}));   /* as a mouse sends it: the button is down */
          dispatchEvent(new PointerEvent('pointerup',{clientX:x-120,clientY:300,bubbles:true}));mb.click();
          var h1=RW.on,sl=g.scrollLeft;return JSON.stringify({h0:h0,h1:h1,sl:sl})})()"""
        js("document.querySelector('%s [data-z=\"3\"]').click()" % zbtn)
        time.sleep(1.2)
        js("%s.scrollIntoView({block:'center'})" % (card % "zz-wd"))
        until(lambda: js("!!%s.querySelector('.rd')&&%s.querySelector('.rd').textContent!==''" % (card % "zz-wd", card % "zz-wd")), 10)
        dg = json.loads(js(drag % (card % "zz-wd")) or "{}")
        time.sleep(0.2)
        js("%s.querySelector('.mbox').click()" % (card % "zz-wd"))
        opened = js("RW.on&&RW.a.name")
        js("rvClose()")
        res["drag"] = [dg, opened]
        ok = ok and dg.get("sl", 0) > 20 and dg["h0"] is False and dg["h1"] is False and opened == "zz-wd"
        js("document.querySelector('.shell').style.maxWidth='%s';dispatchEvent(new Event('resize'))" % old)
        js("document.querySelector('%s [data-z=\"%d\"]').click()" % (zbtn, zoom0))
        js("document.querySelector('#tabs button[data-v=\"%s\"]').click()" % was)
        res["rows"] = rows
        res["ok"] = bool(ok and res["cards"])
    except Exception:
        res["error"] = traceback.format_exc()
    finally:
        _gone(*made)
        TESTING.remove("zz-w*")
        until(lambda: not js("[...document.querySelectorAll('.card.anim h3')].some(h=>/^zz-w[dp]/.test(h.textContent))"), 8)
    return res


AUDIT_PROBE = r"""(async()=>{const o={},wait=ms=>new Promise(r=>setTimeout(r,ms)),V=view,key=(k,e)=>(e||document.activeElement).dispatchEvent(new KeyboardEvent('keydown',{key:k,bubbles:true,cancelable:true}));
 const till=async(f,ms)=>{const t=performance.now();while(performance.now()-t<ms){if(f())return true;await wait(30)}return false};
 try{
  /* character menu and a card's menu: the arrows move, Escape gives the focus back */
  {const s=last,had=s.chars;if((had||[]).length<2)s.chars=['one','two'];paintChar(s);cb.focus();cb.click();const a=document.activeElement;key('ArrowDown');const b=document.activeElement;key('Escape');
   o.menu=!!a.closest&&b!==a&&b.getAttribute('role')==='menuitemradio'&&!$('#charmenu')&&document.activeElement===cb;s.chars=had;paintChar(s)}
  /* a dialog: focus goes in, Tab stays in, Escape gives it back */
  $('#oagear').focus();const m=modal('text',{title:'Test',wide:true});const inn=()=>m.root.contains(document.activeElement);o.modal=inn();key('Tab');key('Tab');o.modal=o.modal&&inn();key('Escape');
  o.modal=o.modal&&!MODALS.length&&document.activeElement===$('#oagear');
  /* thumbnails: 132 px high in their own shape, known before the picture is there */
  setView('reqs');await wait(700);const im=$('#v-reqs .thumb img');o.thumb=!!im&&(await till(()=>im.naturalWidth,4000),Math.abs(im.offsetWidth-132*im.naturalWidth/im.naturalHeight)<1.5&&+im.getAttribute('width')===im.naturalWidth);
  /* a rebuilt request card keeps its open prompt and the focus */
  const c=$('.view.on .card.req');if(c){c.querySelector('details').open=true;c.querySelector('summary').focus();const s=JSON.parse(JSON.stringify(last)),r=reqsOfAll(s).find(x=>x.id===c.dataset.id);r.title+=' x';render(s);
   const n=[...document.querySelectorAll('.view.on .card.req')].find(x=>x.dataset.id===r.id);o.fold=n!==c&&n.querySelector('details').open&&document.activeElement===n.querySelector('summary');render(last)}else o.fold=false;
  /* a rebuilt animation card shows its last frame until the new strip is there, and is a live canvas after; a menu of the old card closes */
  setView('anims');await till(()=>{const q=$('.view.on .card.anim');return q&&q._pl&&q._pl.kind==='canvas'},9000);const q=$('.view.on .card.anim'),mb=q&&q.querySelector('.vbtn');
  if(q&&q._pl.kind==='canvas'){if(mb)mb.click();const s=JSON.parse(JSON.stringify(last)),a=s.animations.find(x=>x.id===q.dataset.pid);a.sig='x'+a.sig;render(s);const n=[...document.querySelectorAll('.view.on .card.anim')].find(x=>x.dataset.pid===a.id),k=n.querySelector('canvas.still');
   let ink=0;if(k){const d=k.getContext('2d').getImageData(0,0,k.width,k.height).data;for(let i=3;i<d.length;i+=4)if(d[i])ink++}
   o.noBlink=n!==q&&ink>50&&!$('#pickmenu');await till(()=>n._pl.kind==='canvas',9000);o.stillGone=n._pl.kind==='canvas'&&!n.querySelector('canvas.still,img');render(last)}else o.noBlink=o.stillGone=false;
  /* a card whose strip comes during a change of the screen gets its player after it */
  {const z=zoom;setZoom(z===3?1:3);const on=!!MO;let at=null;swapSoon(()=>{at=!MO});await wait(120);const held=at===null;await till(()=>at!==null,3000);o.swapWaits=on&&held&&at===true;setZoom(z);await wait(700)}
  /* muted text is readable in both themes on the page, a card and a key cap: 4.5 : 1 or more */
  const L=document.documentElement.classList,was=L.contains('light'),num=c=>c.match(/[\d.]+/g).map(Number),lum=v=>{v=v.slice(0,3).map(x=>{x/=255;return x<=.03928?x/12.92:((x+.055)/1.055)**2.4});return .2126*v[0]+.7152*v[1]+.0722*v[2]};
  const pr=h('span',{class:'mute',style:'transition:none'},'x'),bg=c=>{pr.style.background=c;return num(getComputedStyle(pr).backgroundColor)};document.body.append(pr);o.contrast=[];
  for(const lt of [true,false]){L.toggle('light',lt);const fg=lum(num(getComputedStyle(pr).color)),cap=bg('var(--fill)');
   for(const b of [bg('var(--canvas)'),bg('var(--card)')])for(const c of [b,b.slice(0,3).map((x,k)=>cap[k]*cap[3]+x*(1-cap[3]))]){const l=lum(c);o.contrast.push(+((Math.max(l,fg)+.05)/(Math.min(l,fg)+.05)).toFixed(2))}}
  pr.remove();L.toggle('light',was);
  /* the title bar and the native-frame header hold the flat lockup, as sent (first paint) and now: no tile, no typed name */
  const lg=(d,live)=>['.wtitle','.brand'].every(q=>{const b=d.querySelector(q),v=b?[...b.querySelectorAll('svg')]:[];return v.length===1&&v[0].classList.contains('lockup')&&v[0].getAttribute('aria-label')==='Easel'&&
    !b.querySelector('rect,img,image')&&!b.textContent.trim()&&(!live||getComputedStyle(b).display==='none'||(v[0].getBoundingClientRect().height>=19&&v[0].getBoundingClientRect().width<=b.clientWidth+1))});
  o.logoFirst=lg(new DOMParser().parseFromString(await(await fetch('/')).text(),'text/html'));o.logo=lg(document,1);
 }catch(e){o.error=String(e.stack||e)}
 setView(V);o.ok=!!(o.menu&&o.logoFirst&&o.logo&&o.modal&&o.thumb&&o.fold&&o.noBlink&&o.stillGone&&o.swapWaits&&Math.min(...o.contrast)>=4.5&&!o.error);window.__auditResult=JSON.stringify(o)})()"""


def _selftest_audit(win):
    """Keys and focus, no blink and no lost state when a card is rebuilt
    (AUDIT_PROBE in the page); the scan, the fingerprint and the backups on a small folder of their own."""
    from PIL import Image
    out = {"ok": False}
    d = Path(tempfile.mkdtemp(prefix="arthub-audit-")).resolve()
    try:
        win.evaluate_js("window.__auditResult=null;" + AUDIT_PROBE)
        for _ in range(160):
            time.sleep(0.25)
            r = win.evaluate_js("window.__auditResult")
            if r:
                out["page"] = json.loads(r)
                break
        with _SCANLOCK:                              # the listings (_ST) are the running scan's
            o = d / "output" / "one"
            o.mkdir(parents=True)
            ims = [Image.new("RGB", (8, 8), (i * 60, 0, 0)) for i in range(4)]
            g = o / "one_4x.gif"
            ims[0].save(g, save_all=True, append_images=ims[1:], duration=80)
            (o / "torn.webp").write_bytes(b"RIFF1234WEBPjunk")
            a1 = scan_animations(d, [], {})
            out["broken"] = [a["name"] for a in a1] == ["one"] and BROKEN == ["one/torn"]
            f1, st = fingerprint(d, []), g.stat()
            out["stable"] = fingerprint(d, []) == f1
            os.utime(g, ns=(st.st_atime_ns, st.st_mtime_ns + 1000000))       # written again within the same second
            a2 = scan_animations(d, [], {})
            out["sameSecond"] = fingerprint(d, []) != f1 and a2[0]["v"] != a1[0]["v"]
            save_info(d)
            with _INFO_LOCK:
                _INFO.pop(str(g), None)
            load_info(d)
            scan_animations(d, [], {})
            out["kept"] = str(g) in _INFO and str(g) not in _INFO_NEW        # read from the last start's record, not decoded
            s1 = strip_png(g, 8, 8, store=d / "strips")
            with _INFO_LOCK:
                _STRIPS.clear()
            out["strip"] = s1 == strip_png(g, 8, 8, store=d / "strips") == strip_png(g, 8, 8) and len(_ls(d / "strips")) == 1
        pv = _ver()
        for n in ("tools/a.py", "tools/lab/env/pyvenv.cfg", "tools/lab/env/Lib/big.py"):
            (d / n).parent.mkdir(parents=True, exist_ok=True)
            (d / n).write_text("x")
        out["backup"] = [r for _p, r in pv._backup_files(d, ["tools"], {})] == ["tools/a.py"]
        ids = []
        (d / pv.WINDOW).parent.mkdir(parents=True, exist_ok=True)
        (d / pv.WINDOW).write_text("x")
        for i in range(5):
            (d / "tools" / "a.py").write_text(f"n = {i}")
            ids.append(pv.save(d, ["tools/a.py", pv.WINDOW], good=(i == 0) or None)["id"])
        for v in pv.versions(d):                 # only the oldest opened fine: pruning must leave it
            m = pv.vdir(d) / v["id"] / "meta.json"
            j = json.loads(m.read_text(encoding="utf-8"))
            j["good"], j["runnable"] = v["id"] == ids[0], True
            m.write_text(json.dumps(j), encoding="utf-8")
        pv.prune(d, keep=2, spare=ids[1])
        out["prune"] = sorted(v["id"] for v in pv.versions(d)) == sorted({ids[0], ids[1], *ids[-2:]})
        out["ok"] = bool((out.get("page") or {}).get("ok") and all(v for k, v in out.items() if k not in ("ok", "page")))
    except Exception:
        out["error"] = traceback.format_exc()
    finally:
        _gone(d)
    return out


def _selftest(win, root, relaunch=None, ico=None):
    """--selftest: the real window, never shown. Checks the chrome and that the page drew, prints JSON, closes."""
    try:
        _selftest_run(win, root, relaunch, ico)
    finally:
        _selftest.done.set()


def _selftest_notes(win):
    """Errors of the page in the log: each once, and after the last one that is written a line that says so."""
    got = json.loads(win.evaluate_js("""(()=>{const was=[...oaNoted],real=window.fetch,say=console.error,sent=[];oaNoted.clear();console.error=()=>{};
      window.fetch=(u,o)=>{sent.push(u+' '+JSON.parse(o.body).text);return Promise.resolve()};
      try{for(let i=0;i<NOTES+9;i++)for(let k=0;k<2;k++)oaNote('made up '+i,'x')}finally{window.fetch=real;console.error=say;oaNoted.clear();was.forEach(t=>oaNoted.add(t))}
      return JSON.stringify({most:NOTES,sent})})()""") or "{}")
    sent, most = got.get("sent") or [], got.get("most")
    ok = (len(sent) == (most or 0) + 1 and sent[:-1] == [f"/api/note made up {i}: x" for i in range(most)]
          and sent[-1].startswith(f"/api/note stopped writing: {most} different errors") and f"made up {most}: x" in sent[-1])
    return {"ok": ok, "sent": len(sent), "last": sent[-1] if sent else None}


def _selftest_run(win, root, relaunch=None, ico=None):
    import ctypes
    from ctypes import wintypes as W
    out = {"ok": False}
    try:
        js = """(function(){var q=function(s){return document.querySelector(s)},cs=function(s,p){var e=q(s);return e?getComputedStyle(e)[p]:null};
          return JSON.stringify({chrome:document.body.classList.contains('chrome'),tbar:q('#tbar').offsetHeight,lights:document.querySelectorAll('.lights button').length,
           api:!!(window.pywebview&&pywebview.api&&pywebview.api.win_state),cards:document.querySelectorAll('.view.on .card').length,view:(q('.view.on')||{}).id||'',
           lens:parseFloat(cs('#tabs .lens','width'))||0,tabsRadius:cs('#tabs','borderRadius'),glass:(cs('#tabs','backdropFilter')||'').indexOf('blur')>=0,
           moving:!!MO,shapes:!!q('#oa-shapes'),leftover:document.querySelectorAll('.oa-shell,.oa-shelled,.oa-ghost').length,errors:window.__errs||[]})})()"""
        deadline = time.time() + 20
        page = {}
        while time.time() < deadline:
            time.sleep(0.5)
            try:
                page = json.loads(win.evaluate_js(js) or "{}")
            except Exception:
                page = {}
            if page.get("api") and page.get("cards") and not page.get("moving"):    # read in the same moment
                break
        u, h = _u32(), _CHROME["hwnd"]
        wr, cr, pt = W.RECT(), W.RECT(), W.POINT(0, 0)
        u.GetWindowRect(h, ctypes.byref(wr))
        u.GetClientRect(h, ctypes.byref(cr))
        u.ClientToScreen(h, ctypes.byref(pt))
        out.update(page=page, chrome=bool(_CHROME["on"]), captionPx=pt.y - wr.top, sidePx=pt.x - wr.left,
                   window=[wr.right - wr.left, wr.bottom - wr.top], client=[cr.right, cr.bottom])
        out["ok"] = bool(page.get("cards") and page.get("api") and page.get("shapes") and not page.get("leftover") and not page.get("moving")
                         and not page.get("errors") and page.get("glass") and page.get("lights") == 3
                         and out["chrome"] and page.get("chrome") and page.get("tbar") == 42 and out["captionPx"] == 0)
        if out["ok"] and relaunch:                   # what the window program is told for the taskbar button and its pin
            told = out["identity"] = win.app.told
            out["ok"] = bool(told == {"app_id": f"{APP_ID}.Test{os.getpid()}", "title": APP_NAME, "icon": str(ico or ""),
                                      "relaunch": subprocess.list2cmdline(relaunch)} and (not ico or Path(ico).is_file()))
        if out["ok"]:
            win.evaluate_js("unseenEvery=1;0")       # this window is never shown: it asks as often as one that is
            # nor does it ever have the focus, so opening a menu can send it a blur, which closes the menu again
            win.evaluate_js("addEventListener('blur',e=>{if(e.target===window)e.stopImmediatePropagation()},true);0")
            out["launcher"] = _selftest_launcher(win, root)
            out["ok"] = bool(out["launcher"].get("ok"))
        if out["ok"]:
            out["notes"] = _selftest_notes(win)
            out["ok"] = bool(out["notes"]["ok"])
        if out["ok"]:
            out["auto"] = _selftest_auto(win, root)
            out["ok"] = bool(out["auto"].get("ok"))
        if out["ok"]:
            out["video"] = _selftest_video(win, root)
            out["ok"] = bool(out["video"].get("ok"))
            out["fixes"] = _selftest_fixes(win, root)
            out["player"] = _selftest_player(win, root)
            out["fit"] = _selftest_fit(win, root)
            out["ok"] = bool(out["ok"] and out["fixes"].get("ok") and out["player"].get("ok") and out["fit"].get("ok"))
        if out["ok"] and out["chrome"]:
            out["controls"] = _selftest_controls(win)
            out["ok"] = bool(out["controls"].get("ok"))
    except Exception:
        out["ok"] = False
        out["error"] = traceback.format_exc()
    _selftest.result = out
    if (out.get("controls") or {}).get("closed"):
        return                                       # the close light already closed it: nothing left to destroy
    try:
        win.destroy()
    except Exception:
        print(traceback.format_exc(), file=sys.stderr, flush=True)


# ---------------------------------------------------------------- the motion self-test (--selftest motion)
# The real window, hidden as the kit hides it (nothing to see, never activated, no taskbar button), on a temp
# copy of the project's prompts and exports. The probe clicks through the page's changes twice and measures the second
# (warm) round every animation frame: the first moved frame after the click, how far any shape or content travels, the
# step at the hand-over (last animated frame to rest, every card's box and title line), old text drawn over a new panel
# or under new text, the look of the shapes against the cards at rest (no brightness change), and leftovers.
MOTION_GATES = {"firstMovedMs": 50, "travelPx": 41, "handoverPx": 1.0, "overlayPx2": 60}
MOTION_PROBE = r'''(async function(){
const raf=()=>new Promise(r=>requestAnimationFrame(r)),sleep=ms=>new Promise(r=>setTimeout(r,ms)),$=s=>document.querySelector(s);
const live=()=>document.getAnimations().some(a=>a.pending||a.playState==="running");
const R=r=>({l:r.left,t:r.top,r:r.right,b:r.bottom});
const cut=(a,b)=>a&&b?{l:Math.max(a.l,b.l),t:Math.max(a.t,b.t),r:Math.min(a.r,b.r),b:Math.min(a.b,b.b)}:null;
const area=a=>a?Math.max(0,a.r-a.l)*Math.max(0,a.b-a.t):0;
function clipOf(el){const cp=getComputedStyle(el).clipPath,m=/inset\(\s*([-\d.]+)px(?:\s+([-\d.]+)px)?(?:\s+([-\d.]+)px)?(?:\s+([-\d.]+)px)?/.exec(cp||"");
 const r=R(el.getBoundingClientRect());if(!m)return r;const t=+m[1],ri=m[2]!=null?+m[2]:t,b=m[3]!=null?+m[3]:t,l=m[4]!=null?+m[4]:ri;
 return{l:r.l+l,t:r.t+t,r:r.r-ri,b:r.b-b}}
/* what of el shows: its own clip, its ancestors' clips and overflow:hidden boxes, the scroller */
function shown(el){let v=clipOf(el);for(let p=el.parentElement;p&&p!==document.body;p=p.parentElement){const cs=getComputedStyle(p);
  if(cs.display==="none"||cs.visibility==="hidden")return null;if(cs.clipPath&&cs.clipPath!=="none")v=cut(v,clipOf(p));if(cs.overflow!=="visible"&&cs.overflow!=="")v=cut(v,R(p.getBoundingClientRect()))}
 return v&&v.r>v.l&&v.b>v.t?v:null}
const SC=()=>R($("#scroller").getBoundingClientRect());
const TXT="h1,h3,.tag,.chip,.mute,.howto,.sect,.cmp,figcaption,.pbtn,summary,label";
const oldTexts=()=>[...document.querySelectorAll(".oa-old,.oa-ghost")].flatMap(o=>(o.matches(TXT)?[o]:[]).concat([...o.querySelectorAll(TXT)]));
/* new loose text with no backing: old text under it would show through (mixed words) */
const bare=e=>{const c=getComputedStyle(e).backgroundColor;return!c||c==='transparent'||/rgba\([^)]*,\s*0\)$/.test(c)};
const newTexts=()=>[...document.querySelectorAll(".view.on :is(h1,.howto,.sect,.titlerow>.cmp,.ctrls)")].filter(e=>!e.closest(".oa-old,.oa-ghost")&&bare(e));
const shellsNow=()=>[...document.querySelectorAll("#oa-shapes .oa-shell,#oa-shapes>.oa-shell")].filter(e=>!e.closest(".oa-old"));
const LOOSE_=".view.on :is(.titlerow>h1,.titlerow>.cmp,.titlerow>.iconbtn,.ctrls,.howto,.sect)";
const cards=()=>[...document.querySelectorAll(".view.on .card")];
const trOf=el=>{const t=getComputedStyle(el).translate;if(!t||t==="none")return 0;const p=t.split(/\s+/).map(parseFloat);return Math.hypot(p[0]||0,p[1]||0)};
/* the look: a shape that stands for a card has that card's fill, and the rims a card's shadow, as at rest */
const fills=new Map(),rims=new Set();
const lineOf=c=>{const h=c.querySelector("h3")||c;const r=h.getBoundingClientRect();return[r.left,r.top]};
function frame(t){const sc=SC(),sh=shellsNow(),f={t,shells:new Map(),cards:[],olap:0,ride:0,wa:0,why:""};
 sh.forEach(s=>{f.shells.set(s,R(s.getBoundingClientRect()));if(s._oaPiece&&s._oaPiece.matches('.card:not(.empty)'))fills.set(s._oaPiece,getComputedStyle(s).backgroundColor)});
 document.querySelectorAll('#oa-shapes .oa-rim').forEach(s=>rims.add(getComputedStyle(s).boxShadow));
 for(const c of cards()){const v=shown(c);f.cards.push({el:c,box:v,line:lineOf(c)});f.ride=Math.max(f.ride,trOf(c))}
 for(const e of document.querySelectorAll(LOOSE_))f.ride=Math.max(f.ride,trOf(e));
 f.groups=new Map();for(const[s,r]of f.shells){const g=s.dataset.g;if(g==null)continue;const u=f.groups.get(g);f.groups.set(g,u?{l:Math.min(u.l,r.l),t:Math.min(u.t,r.t),r:Math.max(u.r,r.r),b:Math.max(u.b,r.b)}:r)}
 /* old text over a new shape painted under it (another shape than its own), or under new loose text */
 const nt=newTexts().map(e=>({e,v:shown(e)})).filter(x=>x.v),idx=new Map(sh.map((s,i)=>[s,i]));
 for(const o of oldTexts()){const v=cut(shown(o),sc);if(!v)continue;const own=o.closest(".oa-shell")||o.closest("#oa-shapes>*");if(own&&own.classList.contains("oa-layer"))continue;/* the lowest layer: under every shape */const oi=own?idx.get(own):-1;
  for(const[s,r]of f.shells){const si=idx.get(s);if(s===own||(own&&s.contains(o))||(oi>=0&&si>oi)||s.classList.contains("oa-leave"))continue;const a=area(cut(v,r));if(a>f.wa){f.wa=a;f.why="old "+(o.className||o.tagName)+" in "+(own?own.className:"page")+" over shape "+si+" "+JSON.stringify([v,r].map(q=>[q.l,q.t,q.r,q.b].map(Math.round)))}f.olap+=a}
  for(const n of nt){const a=area(cut(v,n.v));if(a>f.wa){f.wa=a;f.why="old "+(o.className||o.tagName)+" under new "+n.e.className+n.e.tagName}f.olap+=a}}
 return f}
async function measure(act,name){await sleep(140);fills.clear();rims.clear();const t0=performance.now();act();const fr=[];let first=null;
 while(performance.now()-t0<2500){await raf();const now=performance.now();if(!live()&&now-t0>60){break}
  if(first==null&&document.getAnimations().some(a=>a.playState==="running"&&(a.currentTime||0)>0))first=now-t0;fr.push(frame(now-t0))}
 await raf();await raf();const rest=frame(performance.now()-t0),last=fr[fr.length-1];
 /* hand-over: each card's drawn box (its shell while it has one) and title line, last animated frame vs rest */
 let ho=0,hoWhat="";if(last)for(const c of rest.cards){const was=last.cards.find(x=>x.el===c.el);if(!was||!c.box)continue;
  const sh=[...last.shells.keys()].find(s=>s._oaPiece===c.el),b0=sh?cut(last.shells.get(sh),SC()):was.box;
  for(const k of["l","t","r","b"]){const d=b0?Math.abs(b0[k]-c.box[k]):0;if(d>ho){ho=d;hoWhat="box "+k}}
  for(const k of[0,1]){const d=Math.abs(was.line[k]-c.line[k]);if(d>ho){ho=d;hoWhat="title line"}}}
 /* travel: a shape's move that is not a change of size (Overarch's rideOf.raw), first to last frame; content rides */
 let tr=0;const seen=new Map(),gs=new Map();for(const f of fr){for(const[s,r]of f.shells){if(!seen.has(s))seen.set(s,[r,r]);seen.get(s)[1]=r}
  for(const[g,r]of f.groups){if(!gs.has(g))gs.set(g,[r,r]);gs.get(g)[1]=r}}
 const ex=(c0,w0,c1,w1)=>{const d=c0-c1,k=Math.abs(w0-w1)/2;return Math.max(0,Math.abs(d)-k)};
 /* a joined row is one shape: its union travels, its seams divide in place */
 let side=0,raw=0;for(const[s,[a,b]]of seen)side=Math.max(side,Math.abs(a.l-b.l),Math.abs(a.r-b.r));for(const f of fr)raw=Math.max(raw,f.shells.size);
 for(const[s,ab]of seen)if(s.dataset.g!=null)seen.delete(s);for(const[g,ab]of gs)seen.set(g,ab);
 for(const[a,b]of seen.values()){const dx=ex((a.l+a.r)/2,a.r-a.l,(b.l+b.r)/2,b.r-b.l),dy=ex((a.t+a.b)/2,a.b-a.t,(b.t+b.b)/2,b.b-b.t);tr=Math.max(tr,Math.hypot(dx,dy))}
 const ride=Math.max(0,...fr.map(f=>f.ride));
 const c0=$(".view.on .card:not(.empty)"),odd=[];for(const[e,c]of fills)if(e.isConnected&&getComputedStyle(e).backgroundColor!==c)odd.push(c+" for "+getComputedStyle(e).backgroundColor);
 if(c0)for(const c of rims)if(getComputedStyle(c0).boxShadow!==c)odd.push(c+" for "+getComputedStyle(c0).boxShadow);
 const left=document.querySelectorAll(".oa-shell,.oa-rim,.oa-layer,.oa-shelled,.oa-old,.oa-ghost,.oa-leave,.oa-back").length+cards().filter(c=>c.style.clipPath||c.style.translate||c.getAnimations().length).length;
 const olap=Math.max(0,...fr.map(f=>f.olap)),wf=fr.reduce((a,f)=>f.olap>(a?a.olap:0)?f:a,null);
 return{name,raw,sideways:Math.round(side),frames:fr.length,firstMoved:first==null?null:+first.toFixed(1),shapes:seen.size,travel:+tr.toFixed(1),ride:+ride.toFixed(1),
  handover:+ho.toFixed(2),hoWhat,overlay:Math.round(olap),look:odd,looked:fills.size,why:wf?wf.why+" @"+Math.round(wf.t)+"ms":"",leftover:left,ms:Math.round(last?last.t:0)}}
const click=s=>()=>{const e=$(s);if(e)e.click()};
const fold=()=>{const s=$(".view.on details.fold>summary");if(s)s.click()};
const steps=[["requests > animations",click('#tabs button[data-v="anims"]')],["zoom 2 > 3",click('#zoom [data-z="3"]')],["zoom 3 > 1",click('#zoom [data-z="1"]')],
 ["row 1x > requests",click('#tabs button[data-v="reqs"]')],["requests > row 1x",click('#tabs button[data-v="anims"]')],["zoom 1 > 2",click('#zoom [data-z="2"]')],["animations > requests",click('#tabs button[data-v="reqs"]')],["filter all",click('#rfilter [data-f="all"]')],
 ["fold open",fold],["fold close",fold],["filter to do",click('#rfilter [data-f="todo"]')],["requests > fixes",click('#tabs button[data-v="fixes"]')],
 ["fixes > animations",click('#tabs button[data-v="anims"]')],["animations > testing",click('#tabs button[data-v="tests"]')],["testing > zoom 3",click('#tzoom [data-z="3"]')],
 ["testing > zoom 2",click('#tzoom [data-z="2"]')],["testing > requests",click('#tabs button[data-v="reqs"]')],["requests > testing",click('#tabs button[data-v="tests"]')],
 ["testing > animations",click('#tabs button[data-v="anims"]')],["animations > requests 2",click('#tabs button[data-v="reqs"]')]];
const out={rounds:[],steps:steps.length};try{
 for(let i=0;i<60&&!document.querySelector(".view.on .card");i++)await sleep(100);await sleep(600);
 if(!$("#tabs button.on")||$("#tabs button.on").dataset.v!=="reqs"){click('#tabs button[data-v="reqs"]')();await sleep(900)}
 for(let round=0;round<2;round++){const res=[];for(const[n,a]of steps)res.push(await measure(a,n));out.rounds.push(res)}
 out.ok=true}catch(e){out.ok=false;out.error=String(e&&e.stack||e)}
window.__motionResult=JSON.stringify(out)})();'''


def _motion_fixture(root, ignore):
    """A temp copy of what the hub shows: the export files it lists, the request files and their attachments, and empty
    stand-ins for the saved and rejected results (only their names count). A file or folder that a running build takes
    away mid-copy is skipped and counted."""
    import shutil
    gone = []                                        # what vanished (or was being deleted) while it was copied

    def tried(path, fn, default=None):
        try:
            return fn()
        except FileNotFoundError:
            gone.append(path)
            return default

    def listed(d):
        def run():
            with os.scandir(d) as it:
                return [Path(e.path) for e in it]
        return tried(d, run, [])

    tmp = Path(tempfile.mkdtemp(prefix="arthub-motion-"))
    files, prompts, images = {}, {}, {}
    scan_animations(root, ignore, files)
    groups = scan_requests(root, files, prompts, images)
    keep = set()                                     # old versions: the two newest of each folder
    extra = []
    out = root / "output"
    for d in listed(out) if out.is_dir() else []:    # not glob: it raises when a folder goes while it is being listed
        if not tried(d, d.is_dir, False):
            continue
        inside, pv = listed(d), []
        for p in inside:
            if fnmatch.fnmatch(p.name, "prev*") and tried(p, p.is_dir, False):
                mt = tried(p, lambda: p.stat().st_mtime)
                if mt is not None:
                    pv.append((-mt, p))
        keep.update(p for _, p in sorted(pv, key=lambda x: x[0])[:2])
        extra += [p for p in inside if fnmatch.fnmatch(p.name, "*_sheet.json") or fnmatch.fnmatch(p.name, "PART_OF")]
    for p in list(files.values()):
        sh = p.parent / f"{re.sub(r'_alpha$', '', _group_name(p.stem))}_sheet.json"
        if tried(sh, sh.is_file, False):
            extra.append(sh)
    for p in list(files.values()) + extra:
        p = Path(os.path.abspath(p))                 # not resolve(): a file going meanwhile comes back as \\?\... on Windows
        rel = p.relative_to(os.path.abspath(root))
        if rel.parts[0] == "output" and any(fnmatch.fnmatch(rel.parts[1], g) for g in ignore):
            continue
        pv = next((q for q in p.parents if q.name.lower().startswith("prev")), None)
        if pv is not None and pv not in keep:
            continue
        (tmp / rel).parent.mkdir(parents=True, exist_ok=True)
        tried(p, lambda: shutil.copy2(p, tmp / rel))  # a build replaced it meanwhile
    (tmp / "prompts").mkdir(exist_ok=True)
    for md in (root / "prompts").glob("*.md"):
        tried(md, lambda: shutil.copy2(md, tmp / "prompts" / md.name))
    for sub in ("source", "source/rejected"):
        (tmp / sub).mkdir(parents=True, exist_ok=True)
        if (root / sub).is_dir():
            for f in listed(root / sub):
                if tried(f, f.is_file, False) and f.suffix.lower() in IMG_EXT | VIDEO_EXT:
                    (tmp / sub / f.name).touch()
    if gone:
        print(f"fixture: skipped {len(gone)} vanished files", flush=True)
    return tmp, sum(len(g["requests"]) for g in groups)


def _motion_check(rounds, steps):
    """The gates, on the warm (second) round."""
    G, bad = MOTION_GATES, []
    if not steps or [len(x) for x in rounds] != [steps, steps]:
        return [f"{[len(x) for x in rounds]} of twice {steps} steps measured"]
    if not any(s["looked"] for s in rounds[-1]):
        bad.append("no card's shape was seen")
    for s in rounds[-1]:
        n = s["name"]
        if s["firstMoved"] is None:
            bad.append(f"{n}: nothing moved")
        elif s["firstMoved"] > G["firstMovedMs"]:
            bad.append(f"{n}: first moved frame {s['firstMoved']} ms")
        if max(s["travel"], s["ride"]) > G["travelPx"]:
            bad.append(f"{n}: travel {s['travel']} / ride {s['ride']} px")
        if s["handover"] > G["handoverPx"]:
            bad.append(f"{n}: hand-over {s['handover']} px ({s['hoWhat']})")
        if s["overlay"] > G["overlayPx2"]:
            bad.append(f"{n}: old text over new {s['overlay']} px2")
        if s["leftover"]:
            bad.append(f"{n}: {s['leftover']} leftovers")
        if s["look"]:
            bad.append(f"{n}: look {s['look'][:3]}")
    return bad


def _forced_probe():
    """The zoom changes again, each right after every card was rebuilt, so frame strips arrive in the middle of the morph
    (decoding them there held the shapes still, and the cards then jumped by up to 120 px). Only the hand-over is gated."""
    p = MOTION_PROBE
    a, b = p.index("const steps=["), p.index("const out={rounds")
    p = p[:a] + '''const redo=()=>{const s=JSON.parse(JSON.stringify(last));s.animations.concat(s.tests).forEach(a=>a.sig='x'+Math.random()+a.sig);last=s;renderAnims(s);renderTests(s)};
const rz=z=>()=>{redo();$('#zoom [data-z="'+z+'"]').click()};const steps=[];click('#tabs button[data-v="anims"]')();await sleep(2500);
for(const z of[3,1,3,1,2,1])steps.push(["forced zoom > "+z,rz(z)],["rest",()=>{}]);
''' + p[b:]
    return (p.replace('if(!$("#tabs button.on")||$("#tabs button.on").dataset.v!=="reqs")', "if(false)")
            .replace("await sleep(140);const t0", 'await sleep(name==="rest"?2500:140);const t0'))


def _selftest_motion(win, root):
    try:
        out = {"ok": False}
        try:
            for _ in range(100):
                if win.evaluate_js("!!document.querySelector('.view.on .card')"):
                    break
                time.sleep(0.2)
            win.evaluate_js("window.__motionResult=null;" + MOTION_PROBE)
            res = None
            for _ in range(600):
                time.sleep(0.25)
                r = win.evaluate_js("window.__motionResult")
                if r:
                    res = json.loads(r)
                    break
            out["probe"] = res or {"ok": False, "error": "no result in 150 s"}
            bad = ["probe: " + str((res or {}).get("error"))] if not (res and res.get("ok")) else _motion_check(res["rounds"], res["steps"])
            win.evaluate_js("window.__motionResult=null;" + _forced_probe())
            res = None
            for _ in range(480):
                time.sleep(0.25)
                f = win.evaluate_js("window.__motionResult")
                if f:
                    res = json.loads(f)
                    break
            fz = [s for q in (res or {}).get("rounds") or [] for s in q if s["name"].startswith("forced")]
            out["forced"] = [s["handover"] for s in fz]
            if len(fz) != 12:
                bad.append(f"forced zooms: {len(fz)} of 12 measured")
            bad += [f"{s['name']}: hand-over {s['handover']} px" for s in fz if s["handover"] > MOTION_GATES["handoverPx"]]
            out["video"] = _selftest_video(win, root)
            if not out["video"].get("ok"):
                bad.append("video: " + json.dumps(out["video"])[:300])
            out["fixes"] = _selftest_fixes(win, root)
            if not out["fixes"].get("ok"):
                bad.append("fixes: " + json.dumps(out["fixes"])[:300])
            out["player"] = _selftest_player(win, root)
            if not out["player"].get("ok"):
                bad.append("player: " + json.dumps(out["player"])[:600])
            out["fit"] = _selftest_fit(win, root)
            if not out["fit"].get("ok"):
                bad.append("fit: " + json.dumps(out["fit"])[:600])
            out["audit"] = _selftest_audit(win)
            if not out["audit"].get("ok"):
                bad.append("audit: " + json.dumps(out["audit"])[:900])
            out["fails"], out["ok"] = bad, not bad
            out["page"] = win.evaluate_js("JSON.stringify({w:innerWidth,h:innerHeight,hidden:document.hidden,errors:window.__errs||[]})")
        except Exception:
            out["error"] = traceback.format_exc()
        _selftest.result = out
        try:
            win.destroy()
        except Exception:
            print(traceback.format_exc(), file=sys.stderr, flush=True)
    finally:
        _selftest.done.set()


def _selftest_window(win):
    """--selftest window: maximize, restore, full screen and minimize morph (easelwin/morphtest.py), the window hidden."""
    try:
        try:
            from easelwin import morphtest
            _selftest.result = morphtest.selftest(win)
        except Exception:
            _selftest.result = {"ok": False, "error": traceback.format_exc()}
        try:
            win.destroy()
        except Exception:
            print(traceback.format_exc(), file=sys.stderr, flush=True)
    finally:
        _selftest.done.set()


def other_open(root):
    """True while the beta and the app are both open: the drawings of the other one are not left over."""
    if not BETA:
        return _ver().running(_ver().beta_dir(root))
    from easelwin import window as easel
    return easel.is_open(APP_ID.removesuffix(".Beta"))


def run_window(root, url, ctx, relaunch=None, selftest=False):
    """The app's window on the page at url; returns when it is closed (with selftest: the result). ctx: the server's, None
    when another process serves the page."""
    from easelwin import window as easel
    try:
        ico = make_icon(root)
    except Exception:
        ico = None
        log(root, "icon not made\n" + traceback.format_exc())
    d = data_dir(root)
    win = easel.App(d, lambda t: log(root, t), name=APP_NAME, app_id=APP_ID, old=d / ("webview-beta" if BETA else "webview"),
                    beta=bool(BETA), hidden=bool(selftest))
    win.secret, win.outside = PASS["now"], outside
    if ctx is not None:
        win.draw = _draw().Waiting(root, lambda: other_open(root))
    _CHROME["win"] = win
    window_look(root)
    win.lock()

    def focus():
        """A second start brings this window forward. False: it is closing."""
        if win.leaving or win.shell.gone.is_set():
            return False
        win.forward()
        return True

    def then(_):
        """Its own thread, as soon as the window program runs."""
        end = time.time() + 30
        while not win.hwnd and time.time() < end and not win.shell.gone.is_set():
            time.sleep(0.02)
        _CHROME["hwnd"], _CHROME["on"] = win.hwnd, True
        if selftest:
            test = _TestWindow(win)
            if selftest == "motion":
                _selftest_motion(test, root)
            elif selftest == "window":
                _selftest_window(test)
            else:
                _selftest(test, root, relaunch, ico)
            return
        if ctx is None:
            return
        win.ready.wait(20)
        ctx["focus"] = focus
        if DRAW_WAIT > 0:
            must_draw()
        if not ctx.get("failed"):
            win.drawings_left()

    def must_draw():                                 # DRAW_WAIT: a page that never draws is a broken version
        if ctx.get("scanned"):                       # reading the folders is not the page's fault
            ctx["scanned"].wait(600)
        end = time.time() + DRAW_WAIT
        while time.time() < end:
            if PING["ok"] or PING["said"] or win.leaving or win.shell.gone.is_set():
                return
            time.sleep(0.5)
        ctx["failed"] = True
        log(root, f"the page did not draw in {DRAW_WAIT} s: closing the window")
        win.shell.post("close")

    if selftest:
        _selftest.done = threading.Event()
    lost = win.run(url, icon=ico, relaunch=relaunch, then=then, size=(1280, 860), min_size=(800, 500))
    if selftest:
        _selftest.done.wait(15)                      # the window may close before the checking thread has its result
        return getattr(_selftest, "result", {"ok": False})
    if lost and ctx is not None and not PING["ok"]:
        ctx["failed"] = True                         # it ended before the page had drawn
    elif lost:
        win.unlock()
        easel.message_box(f"The window of {APP_NAME} ended by itself.\n\nWhat you saved is still there. Open {APP_NAME} again.", APP_NAME)


def main(argv=None):
    ap = argparse.ArgumentParser(description="Easel: finished animations and Gemini requests on one page.")
    ap.add_argument("root", nargs="?", default=".", help="project root (has output/, prompts/, source/)")
    ap.add_argument("--ignore", nargs="*", default=[], help="folders under output/ to leave out (globs ok); prev* is always out")
    ap.add_argument("--character", action="append", default=[], metavar="NAME=GLOB[,GLOB]",
                    help="a character and the output/ folders that are theirs (repeat per character)")
    ap.add_argument("--default-character", default="", help="the character of every other folder and request file")
    ap.add_argument("--testing", nargs="+", default=None, metavar="GLOB",
                    help="output/ folders that hold tests, shown under Testing (default: lab-*)")
    ap.add_argument("--port", type=int, default=8765)
    ap.add_argument("--app", action="store_true", help="open in a window of its own instead of the browser")
    ap.add_argument("--no-browser", action="store_true", help="server only (for tests)")
    ap.add_argument("--timeout", type=float, default=90, help="browser mode: seconds without a page ping before the server exits")
    ap.add_argument("--bye-grace", type=float, default=15, help="browser mode: seconds after the page was closed before the server exits")
    ap.add_argument("--selftest", nargs="?", const="all", choices=["all", "motion", "window"],
                    help="open the real window unseen, check it, print JSON, exit 0/1 (motion: the page's animations "
                         "on a temp copy of the project; window: maximize, restore and minimize)")
    ap.add_argument("--make-shortcut", action="store_true", help="make the Desktop shortcut and icon, then exit")
    ap.add_argument("--launcher", default="PixelArtHub.pyw", help="with --make-shortcut: the .pyw in the root it opens")
    a = ap.parse_args(argv)
    global CHARACTER, TESTING
    if a.testing:
        TESTING = list(a.testing)
    for c in a.character:
        name, _, globs = c.partition("=")
        if name.strip() and globs.strip():
            CHARACTERS.append((name.strip(), [g.strip() for g in globs.split(",") if g.strip()]))
    CHARACTER = a.default_character or CHARACTER
    root = HOME["root"] = Path(a.root).resolve()
    if a.make_shortcut:
        print(make_shortcut(root, a.launcher))
        return 0
    # What a taskbar pin of the window starts: the .pyw launcher that called main(), else this script with full paths.
    relaunch = [str(_pythonw())] + ([str(Path(sys.argv[0]).resolve()), *sys.argv[1:]] if argv is not None else
                                    [str(Path(__file__).resolve()), str(root), "--app", "--port", str(a.port),
                                     "--ignore", *a.ignore] + (["--testing", *a.testing] if a.testing else []))
    if argv is None:                                       # no launcher: the project's own logo all the same
        use_logo(root)
    if a.selftest:
        a.app = True
    fixture = None
    if a.selftest:                                         # every self-test runs on a temp copy of the project
        fixture, _n = _motion_fixture(root, a.ignore + ["prev*"])
        root = HOME["root"] = fixture                      # never the real data: a temp copy, removed afterwards

    def thread_ended(e):
        log(root, f"a thread ended with an error ({e.thread.name if e.thread else '?'})\n"
            + "".join(traceback.format_exception(e.exc_type, e.exc_value, e.exc_traceback)))
        threading.__excepthook__(e)
    threading.excepthook = thread_ended
    srv = None
    first = a.port + 10 if BETA else a.port                # the beta never takes the main app's port
    for port in range(first, first + 10):
        try:
            srv = Server(("127.0.0.1", port), Handler)
            break
        except OSError:
            if a.selftest:
                continue                                   # never borrows or raises a running hub
            j = _get(port, "/api/hello")
            for _ in range(8):                             # an Easel that keeps its folder to itself: it may just have started
                if not j or j.get("hub") != "pixelhub" or j.get("root"):
                    break
                time.sleep(0.25)
                j = _get(port, "/api/hello")
            if (j and j.get("hub") == "pixelhub" and j.get("root") and Path(j["root"]).resolve() == root
                    and bool(j.get("beta")) == bool(BETA)):
                url = f"http://127.0.0.1:{port}/"
                if a.app:
                    import ctypes
                    ctypes.windll.user32.AllowSetForegroundWindow(-1)
                    from easelwin.suitewin import StillClosing
                    end = time.time() + SECOND_WAIT
                    with StillClosing(APP_NAME, APP_ID) as note:   # after 2 s a small box says what this start waits for
                        while j and (j.get("window") or not j.get("root")) and time.time() < end:    # it may still be opening, or closing
                            if (_get(port, "/api/focus", post=True) or {}).get("window"):
                                return 0                   # the running window came forward
                            note.look()
                            time.sleep(0.25)
                            j = _get(port, "/api/hello")
                            if not j:                      # it has just closed: this start takes its place
                                try:
                                    srv = Server(("127.0.0.1", port), Handler)
                                    break
                                except OSError:
                                    j = {"window": True}
                    if srv:
                        break
                    run_window(root, url, None, relaunch)  # a browser-mode hub is running: give it a window
                    _CHROME["win"].unlock()
                    return 0
                print(f"The hub for {root.name} is already running: {url}")
                if not a.no_browser:
                    webbrowser.open(url)
                return 0
    if srv is None:
        print("No free port between", first, "and", first + 9)
        return 1
    srv.ctx = {"root": root, "ignore": a.ignore, "app": bool(a.app and not a.selftest)}
    if a.app:
        srv.ctx["pass"] = pass_new(srv.server_address[1])
    url = f"http://127.0.0.1:{srv.server_address[1]}/"
    pv = _ver() if a.selftest in (None, "all") and not BETA else None   # self-test: in its temp copy; beta: none
    if pv:
        try:
            VER["on"] = True
            fb = os.environ.get("PIXELHUB_FALLBACK", "")
            if fb:                                   # a launcher started this earlier version: the code in the root is
                VER["fallback"] = next((v.get("date", fb) for v in pv.versions(root) if v["id"] == fb), fb)   # broken
            else:
                VER["id"] = pv.save(root, pv.app_files(root, VERSION_FILES))["id"]
        except Exception:
            log(root, "version not saved\n" + traceback.format_exc())
            tell("This version of Easel was not saved", "It will be missing from Settings, Older versions. Details are in .pixelhub/app.log.")
        if not a.selftest:                           # Overarch's daily backup, on its own thread
            pv.backup_async(root, BACKUP_ITEMS or pv.BACKUP_ITEMS, log=lambda t: log(root, t), tell=tell)
    load_info(root)
    scanned = threading.Event()

    def first_scan():
        try:
            s = scan(root, a.ignore)
            print(f"{APP_NAME} for {root.name}: {url}")
            print(f"  {len(s['animations'])} animations, {sum(len(g['requests']) for g in s['groups'])} requests, "
                  f"{len(s['fixes'])} fixes.", flush=True)
        except Exception:
            log(root, "first scan failed\n" + traceback.format_exc())
        finally:
            scanned.set()
    if a.app and not a.selftest:                     # the window opens at once; the page's first request joins this scan
        srv.ctx["scanned"] = scanned
        threading.Thread(target=first_scan, daemon=True).start()
    else:
        first_scan()

    if a.app:
        t = threading.Thread(target=srv.serve_forever, daemon=True)
        t.start()
        try:
            res = run_window(root, url, srv.ctx, relaunch, a.selftest)   # returns when the window is closed
        finally:
            srv.shutdown()
            srv.server_close()
            pass_gone(srv.server_address[1])
            if _CHROME["win"]:
                _CHROME["win"].unlock()
            if not a.selftest:                       # a backup still being zipped is finished first (the window is gone already)
                bp = _ver()
                if bp._BACKING.acquire(timeout=120):
                    bp._BACKING.release()
                else:
                    log(root, "closed before the backup was finished")
            if fixture:                                        # the window's processes let go of its profile a moment late
                import shutil
                for i in range(40):
                    try:
                        shutil.rmtree(fixture)
                        break
                    except OSError as e:
                        if i == 39:
                            print(f"the self-test's folder is left: {e!r}", file=sys.stderr, flush=True)
                        time.sleep(0.25)
        if srv.ctx.get("failed"):
            raise RuntimeError("the page did not draw")      # the launcher starts an earlier version
        if srv.ctx.get("restart") and relaunch:      # a version was put back: open the app again on that code
            env = {k: v for k, v in os.environ.items() if k not in ("PIXELHUB_ROOT", "PIXELHUB_FALLBACK")}
            subprocess.Popen(relaunch, env=env, cwd=str(root))
            return 0
        if a.selftest:
            print(json.dumps(res, indent=1))
            return 0 if res and res.get("ok") else 1
        return 0

    print("  It stops by itself about a minute after the page is closed. Closing this window stops it too.", flush=True)
    PING["last"] = time.time() + 30          # extra time for the browser to start

    def watchdog():
        while True:
            time.sleep(1)
            now = time.time()
            closed = PING["bye"] and PING["bye"] > PING["last"] and now - PING["bye"] > a.bye_grace
            if closed or now - PING["last"] > a.timeout:
                print("Page closed: stopping the hub.", flush=True)
                srv.shutdown()
                return
    threading.Thread(target=watchdog, daemon=True).start()
    if not a.no_browser:
        webbrowser.open(url)
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        pass
    srv.server_close()
    return 0


if __name__ == "__main__":
    sys.exit(main())
