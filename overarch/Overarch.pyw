"""Double-click launcher of the Overarch hub (no console window). Problems go to data/app.log."""
import sys
import time
import traceback
from pathlib import Path

HERE = Path(__file__).resolve().parent
LOG = HERE / "data" / "app.log"
sys.path.insert(0, str(HERE))


def note() -> str:
    """Writes the error that is being dealt with into the log. Returns why that failed, or ""."""
    try:
        LOG.parent.mkdir(exist_ok=True)
        with open(LOG, "a", encoding="utf-8") as f:
            f.write(f"--- {time.strftime('%Y-%m-%d %H:%M:%S')} [launcher]\n{traceback.format_exc()}")
    except OSError as e:
        return str(e)
    return ""


def ask_setup(what: str, otherwise):
    """One question to hub/update_start.py about the folder with all the apps, where the installer keeps its list. A half update can have
    left that file damaged too: then it is logged, Overarch starts as usual, and its error box still comes."""
    try:
        from hub import update_start
        return getattr(update_start, what)(HERE.parent)
    except Exception:
        note()
        return otherwise


try:
    if ask_setup("may_start", True):  # before anything else of the hub is loaded: the installer may be replacing it just now
        from hub.window import main
        main()
except Exception as why:
    import ctypes
    detail = f"Details: {LOG}"
    unwritten = note()
    if unwritten:
        detail = f"{type(why).__name__}: {why}\n\nThe log could not be written: {unwritten}"
    line = ask_setup("error_line", "")
    ctypes.windll.user32.MessageBoxW(None, "\n\n".join(x for x in ("Overarch could not start.", line, detail) if x), "Overarch", 0x10010)
