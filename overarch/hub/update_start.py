"""The first thing Overarch does: is the installer replacing its files just now? Python's own library only, because nothing
else may be whole at that moment. Whatever goes wrong in here, Overarch starts as usual: Overarch.pyw logs it and goes on."""
from __future__ import annotations

import ctypes
import json
import time
from pathlib import Path

WAIT = 20.0  # an installer that opens Overarch at its end is gone by then
AT_WORK = "The Overarch installer is still at work. You can open Overarch when it's done."
ON_DESKTOP = "The update didn't finish. Open \"Finish the Overarch update\" on your Desktop."
BY_HAND = "The last setup didn't finish. Open the installer file again."


def patient(step, seconds: float = 2.0):
    """Does it again for a moment while Windows says no: a virus scanner or the installer may hold a file that is new."""
    end = time.monotonic() + seconds
    while True:
        try:
            return step()
        except PermissionError:
            if time.monotonic() >= end:
                raise
            time.sleep(0.05)


def unfinished(root: Path) -> dict | None:
    """What the installer notes before its first change and takes out with its last. OSError, ValueError: no list that can be read."""
    d = json.loads(patient(lambda: (Path(root) / "Setup files" / "installed.json").read_text(encoding="utf-8-sig")))
    u = d.get("unfinished") if type(d) is dict else None
    return u if type(u) is dict else None


def at_work(mutex: str) -> bool:
    """Whether an installer runs."""
    k = ctypes.WinDLL("kernel32", use_last_error=True)
    k.OpenMutexW.restype, k.CloseHandle.argtypes = ctypes.c_void_p, [ctypes.c_void_p]
    h = k.OpenMutexW(0x00100000, False, ctypes.c_wchar_p(mutex))  # SYNCHRONIZE
    if h:
        k.CloseHandle(h)
    return bool(h) or ctypes.get_last_error() == 5  # it is there, but belongs to somebody else


def box(text: str) -> None:
    ctypes.WinDLL("user32").MessageBoxW(None, ctypes.c_wchar_p(text), ctypes.c_wchar_p("Overarch"), 0x10040)


def may_start(root: Path, trust=None, say=box, wait: float = WAIT) -> bool:
    """root: the folder with all the apps. False: the person has been told that the installer is still at work.
    trust: update_trust.py. It is loaded only here, because error_line has to work also when that file is damaged."""
    if trust is None:
        from . import update_trust as trust
    try:
        end = time.monotonic() + wait
        while unfinished(root) and at_work(trust.MUTEX):
            if time.monotonic() >= end:
                say(AT_WORK)
                return False
            time.sleep(0.5)
    except Exception:  # no list, a damaged one, Windows refuses: none of that may keep Overarch shut
        return True
    return True


def error_line(root: Path, shortcut: Path | None = None) -> str:
    """One more line for Overarch's own error box when a cut-short update may be the reason, else ""."""
    try:
        if not unfinished(root):
            return ""
        if shortcut is None:
            from . import update_link
            shortcut = update_link.place()
        return ON_DESKTOP if Path(shortcut).is_file() else BY_HAND
    except Exception:  # the box is about another error; this line is only a hint
        return ""
