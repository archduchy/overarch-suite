"""Double-click launcher for the Easel desktop app (no console window). Errors go to .pixelhub/app.log.
The app itself is tools/pipeline/pixelhub.py. It saves its own code in .pixelhub/versions/ at every start with
changed code; when the code here fails to start, this launcher starts the newest version that worked."""
import json
import os
import subprocess
import sys
import time
import traceback
from pathlib import Path

CODE = Path(__file__).resolve().parent                              # this launcher and the code it runs
BETA = None                                                         # the marker when this launcher is the beta build
try:
    BETA = json.loads((CODE / "beta-build.json").read_text(encoding="utf-8"))
except (OSError, ValueError):
    pass
HERE = Path(os.environ.get("PIXELHUB_ROOT") or (CODE.parent if BETA else CODE)).resolve()   # the project: differs
                                                                    # when an earlier version or the beta runs
FALLBACK = os.environ.get("PIXELHUB_FALLBACK", "") or ("beta" if BETA else "")   # set: never fall back from here
LAUNCHER = Path(__file__).name
WINDOW = "tools/pipeline/easelwin/shellwin.py"                     # the app's window since 1.3.0 (pixelver.WINDOW)
sys.path.insert(0, str(CODE / "tools" / "pipeline"))

NAME = "Easel"

IGNORE = []

# Whose animations the hub shows (the menu left of the tabs: one character, or "All animations"). CHARACTERS: the
# output/ folders (globs) of each character; every other folder and every request file in prompts/ is CHARACTER's
# (a request file of somebody else says so with a "**Character:** Name" line in its head).
CHARACTER = ""
CHARACTERS = {}

TESTING = ["lab-*"]

# Code of this app outside tools/pipeline/ and the launcher: saved with every version.
VERSION_FILES = []

# The project's own work, zipped once a day (Settings > Backups): drawings, prompts, scripts, icon sources, notes.
# Not layers/ and output/ (224 MB and 1.1 GB, made again by the scripts) and never .pixelhub/ or backups/.
BACKUP = ["source", "prompts", "tools", "logo", "*.md", "*.pyw"]

# Seconds the page gets to draw before the window closes and an earlier version starts (only when there is one).
DRAW_WAIT = 30


# --selftest [all|motion|window]: the hub's hidden self-test through this launcher (it used to open a normal window).
SELFTEST = "--selftest" in sys.argv


def note(text):
    try:
        d = HERE / ".pixelhub"
        d.mkdir(exist_ok=True)
        with open(d / "app.log", "a", encoding="utf-8") as f:
            f.write(f"--- {time.strftime('%Y-%m-%d %H:%M:%S')} [launcher] {text}\n")
    except OSError:
        pass


def earlier():
    """The folder of the newest saved version that opened fine, can run from its folder and differs from the code
    here; None when there is none. Versions from before 1.3.0 are passed over: their window needs WebView2. Reads only meta.json and the files: it must work when everything else is broken."""
    try:
        metas = sorted((HERE / ".pixelhub" / "versions").glob("*/meta.json"), reverse=True)   # ids start with the date
    except OSError:
        return None
    for m in metas:
        try:
            info, d = json.loads(m.read_text(encoding="utf-8")), m.parent
            if not (info.get("good") and info.get("runnable") and (d / LAUNCHER).is_file() and WINDOW in info["files"]):
                continue
            if all((HERE / n).is_file() and (d / n).read_bytes() == (HERE / n).read_bytes() for n in info["files"]):
                continue                                             # the same code as here: it would fail the same way
            return d
        except Exception:
            continue
    return None


def say(text):
    """Nothing opened: tell him so, with Windows' own box."""
    try:
        import ctypes
        ctypes.windll.user32.MessageBoxW(None, ctypes.c_wchar_p(text), ctypes.c_wchar_p(NAME), 0x10010)
    except Exception:
        note(text)


def fall_back(why):
    d = None if FALLBACK else earlier()
    if not d:
        note(f"no earlier version to start ({why})")
        say(f"{NAME} could not start.\n\nWhat went wrong is written down in:\n{HERE / '.pixelhub' / 'app.log'}")
        return False
    note(f"starting the earlier version {d.name} ({why})")
    env = dict(os.environ, PIXELHUB_ROOT=str(HERE), PIXELHUB_FALLBACK=d.name)
    subprocess.Popen([sys.executable, str(d / LAUNCHER)], env=env, cwd=str(HERE))
    return True


def use_logo(pixelhub):
    """Point pixelhub's icon at logo/icons/<the chosen mark>.ico; without a built set it keeps its own icon."""
    cur = HERE / "logo" / "icons" / "current.json"
    if not cur.is_file():
        return
    try:
        info = json.loads(cur.read_text(encoding="utf-8"))
        ico = HERE / "logo" / "icons" / info["ico"]      # named after its mark: Windows caches taskbar icons by path
    except (OSError, ValueError, KeyError, TypeError, AttributeError):   # a damaged file costs the icon, not the start
        return note("logo/icons/current.json is not readable: using the built-in icon")
    if not ico.is_file() or not str(info.get("inline_svg")).startswith("<svg"):
        return
    pixelhub.make_icon = lambda root: ico
    pixelhub.icon_svg = lambda: info["inline_svg"]


def rename(pixelhub, name=NAME, window=None):
    """The hub's name: the window title (also how a second start finds the open window), the taskbar pin, the page.
    window: another name for the window and taskbar only (the beta's; its page says Beta in a pill instead)."""
    old = pixelhub.APP_NAME
    pixelhub.APP_NAME = window or name
    pixelhub.make_shortcut.__defaults__ = (name,)    # its default was bound to the old name
    page = pixelhub.page
    pixelhub.page = lambda: page().replace(old, name)


def title_logo(pixelhub):
    'Details left out.'
    try:
        logo = json.loads((HERE / "logo" / "icons" / "current.json").read_text(encoding="utf-8")).get("title_svg", "")
    except (OSError, ValueError, TypeError, AttributeError):
        return
    if isinstance(logo, str) and logo.startswith("<svg"):
        pixelhub.TITLE_SVG = logo


try:
    if FALLBACK and not BETA:
        sys.argv[0] = str(HERE / LAUNCHER)               # a taskbar pin of this window opens the project's launcher
    import pixelhub
    if BETA:
        import pixelver
        if not pixelver.hold(CODE):                   # a beta window is open already
            note("the beta is open already")
            sys.exit(0)
        pixelhub.BETA = BETA
        pixelhub.APP_ID = pixelhub.APP_ID + ".Beta"   # its own taskbar button
    use_logo(pixelhub)
    rename(pixelhub, NAME, NAME + " beta" if BETA else None)
    title_logo(pixelhub)
    pixelhub.VERSION_FILES = list(VERSION_FILES)
    pixelhub.BACKUP_ITEMS = list(BACKUP)
    pixelhub.CHARACTER = CHARACTER
    pixelhub.CHARACTERS = [(n, list(g)) for n, g in CHARACTERS.items()]
    pixelhub.TESTING = list(TESTING)
    if "--make-shortcut" in sys.argv:
        print(pixelhub.make_shortcut(HERE, LAUNCHER))
    else:
        pixelhub.DRAW_WAIT = DRAW_WAIT if not SELFTEST and not FALLBACK and earlier() else 0
        code = pixelhub.main([str(HERE), "--app", "--ignore", *IGNORE, *(sys.argv[1:] if SELFTEST else [])])
        if SELFTEST:
            sys.exit(code)
except Exception:
    note(traceback.format_exc())
    if SELFTEST:
        raise
    if "--make-shortcut" not in sys.argv:
        fall_back("the current version failed to start")
