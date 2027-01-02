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
BETA_BAD = ""                                                       # what is wrong with that marker
try:
    BETA = json.loads((CODE / "beta-build.json").read_text(encoding="utf-8"))
    if not isinstance(BETA, dict) or not BETA:
        BETA, BETA_BAD = None, "not a beta's marker"
except FileNotFoundError:
    pass
except (OSError, ValueError) as e:
    BETA_BAD = repr(e)
HERE = Path(os.environ.get("PIXELHUB_ROOT") or (CODE.parent if BETA or BETA_BAD else CODE)).resolve()   # the project: differs
                                                                    # when an earlier version or the beta runs
FALLBACK = os.environ.get("PIXELHUB_FALLBACK", "") or ("beta" if BETA else "")   # set: never fall back from here
LAUNCHER = Path(__file__).name
WINDOW = "tools/pipeline/easelwin/shellwin.py"                     # the app's window (pixelver.WINDOW); a version without it can't open
PARTS = "tools/pipeline/easelwin/suiteparts.py"                    # versions saved without it can't open when their suitewin.py asks for it
sys.path.insert(0, str(CODE / "tools" / "pipeline"))

NAME = "Easel"

IGNORE = []

# Whose animations the hub shows (the menu left of the tabs: one character, or "All animations"). CHARACTERS: the
# output/ folders (globs) of each character; every other folder and every request file in prompts/ is CHARACTER's
# (a request file of somebody else says so with a "**Character:** Name" line in its head).
CHARACTER = ""
CHARACTERS = {}

# Test folders (globs of output/ folder names): their exports show under the Testing tab, never under Animations.
# Part-sized exports go there too.
TESTING = ["lab-*"]

# Code of this app outside tools/pipeline/ and the launcher: saved with every version.
VERSION_FILES = []

# The project's own work, zipped once a day (Settings > Backups): drawings, prompts, scripts, icon sources, notes.
# Not layers/ and output/ (made again by the scripts) and never .pixelhub/ or backups/.
BACKUP = ["source", "prompts", "tools", "logo", "*.md", "*.pyw"]

# Of these folders the backup takes only files with these endings. review_scratch is where the reviews of 2026-12-21
# worked: 1.2 GB of frames cut from the drawings and videos of that day, kept whole once in
# backups/review_scratch-2026-12-21.zip. Its scripts, notes and figures go into every backup.
BACKUP_TEXT = {"tools/lab/review_scratch": [".py", ".md", ".json"]}

# Seconds the page gets to draw before the window closes and an earlier version starts (only when there is one).
DRAW_WAIT = 30


# --selftest [all|motion|window]: the hub's hidden self-test through this launcher.
SELFTEST = "--selftest" in sys.argv


LOST = []                                    # notes the log didn't take: the message box says them


def note(text):
    try:
        d = HERE / ".pixelhub"
        d.mkdir(exist_ok=True)
        with open(d / "app.log", "a", encoding="utf-8") as f:
            f.write(f"--- {time.strftime('%Y-%m-%d %H:%M:%S')} [launcher] {text}\n")
    except OSError as e:
        LOST.append(f"{text} (not in the log: {e!r})")


def earlier():
    """The folder of the newest saved version that opened fine, can run from its folder and differs from the code
    here; None when there is none. Versions from before 1.3.0 are passed over: their window needs WebView2. Reads only meta.json and the files: it must work when everything else is broken."""
    try:
        metas = sorted((HERE / ".pixelhub" / "versions").glob("*/meta.json"), reverse=True)   # ids start with the date
    except OSError as e:
        note(f"the earlier versions can't be listed: {e!r}")
        return None
    for m in metas:
        try:
            info, d = json.loads(m.read_text(encoding="utf-8")), m.parent
            if not (info.get("good") and info.get("runnable") and (d / LAUNCHER).is_file() and WINDOW in info["files"]):
                continue
            if all((HERE / n).is_file() and (d / n).read_bytes() == (HERE / n).read_bytes() for n in info["files"]):
                continue                                             # the same code as here: it would fail the same way
            if not (d / PARTS).is_file() and "suiteparts" in (d / PARTS).with_name("suitewin.py").read_text(encoding="utf-8"):
                continue
            return d
        except Exception as e:                                       # one damaged version: the next one may do
            note(f"version {m.parent.name} can't be used: {e!r}")
    return None


def say(text):
    """Nothing opened: tell him so, with Windows' own box."""
    try:
        import ctypes
        ctypes.windll.user32.MessageBoxW(None, ctypes.c_wchar_p(text), ctypes.c_wchar_p(NAME), 0x10010)
    except Exception as e:
        note(f"no message box ({e!r}): {text}")


def fall_back(why):
    d = None if FALLBACK else earlier()
    if not d:
        note(f"no earlier version to start ({why})")
        say(f"{NAME} could not start.\n\n" + ("What went wrong:\n" + "\n".join(LOST)[-1500:] if LOST else f"What went wrong is written down in:\n{HERE / '.pixelhub' / 'app.log'}"))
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
    except (OSError, ValueError, KeyError, TypeError, AttributeError) as e:
        return note(f"logo/icons/current.json is not readable: using the built-in icon: {e!r}")
    if not ico.is_file() or not str(info.get("inline_svg")).startswith("<svg"):
        return note(f"logo/icons/{ico.name} or its picture is missing: using the built-in icon")
    pixelhub.make_icon = lambda root: ico
    pixelhub.icon_svg = lambda: info["inline_svg"]


def rename(pixelhub, name=NAME, window=None):
    """The hub's name: the window title (also how a second start finds the open window), the taskbar pin, the page.
    window: another name for the window and taskbar only (the beta's; its page says Beta in a pill instead)."""
    old = pixelhub.APP_NAME
    pixelhub.APP_NAME = window or name
    pixelhub.make_shortcut.__defaults__ = (name,)    # its default is bound when the function is made
    page = pixelhub.page
    pixelhub.page = lambda: page().replace(old, name)


def title_logo(pixelhub):
    """The title bar's logo: title_svg in logo/icons/current.json (logo/source/make_logo.py).
    pixelhub has the same lockup built in, so a missing or unreadable file never brings back the tile and typed name."""
    try:
        logo = json.loads((HERE / "logo" / "icons" / "current.json").read_text(encoding="utf-8")).get("title_svg", "")
    except FileNotFoundError:
        return
    except (OSError, ValueError, TypeError, AttributeError) as e:
        return note(f"title logo not read, the built-in one is in use: {e!r}")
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
    pixelhub._ver().BACKUP_TEXT = dict(BACKUP_TEXT)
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
