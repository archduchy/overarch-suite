"""Opens and closes apps with Overarch's own code (hub/control.py). One thing differs: an app is started by Windows'
Explorer through a shortcut, because a program that Claude's desktop app starts sees a private copy of AppData and can end
together with Claude."""
from __future__ import annotations

import ctypes
import os
import subprocess
import uuid
from ctypes import wintypes as W
from pathlib import Path

from hub.control import Control

_vp = ctypes.c_void_p


def _guid(text: str):
    return (ctypes.c_byte * 16).from_buffer_copy(uuid.UUID(text).bytes_le)


SHELL_LINK, I_SHELL_LINK = "00021401-0000-0000-c000-000000000046", "000214f9-0000-0000-c000-000000000046"
I_PERSIST_FILE = "0000010b-0000-0000-c000-000000000046"


def _call(obj, index: int, types: tuple, *args) -> None:
    table = ctypes.cast(obj, ctypes.POINTER(ctypes.POINTER(_vp))).contents
    hr = ctypes.WINFUNCTYPE(ctypes.c_long, _vp, *types)(table[index])(obj, *args)
    if hr < 0:
        raise OSError(f"Windows refused a step of the shortcut ({hr & 0xFFFFFFFF:#010x})")


def shortcut(file: Path, target: Path, arguments: str, start_in: Path) -> None:
    """The Unicode calls: WScript.Shell fails on letters outside the PC's own code page."""
    ole = ctypes.WinDLL("ole32")
    ole.CoInitialize(None)
    link, persist = _vp(), _vp()
    hr = ole.CoCreateInstance(_guid(SHELL_LINK), None, 1, _guid(I_SHELL_LINK), ctypes.byref(link))
    if hr < 0:
        raise OSError("Windows cannot make shortcuts here")
    text = (ctypes.c_wchar_p,)
    _call(link, 20, text, str(target))
    _call(link, 11, text, arguments)
    _call(link, 9, text, str(start_in))
    _call(link, 0, (_vp, _vp), _guid(I_PERSIST_FILE), ctypes.byref(persist))
    file.parent.mkdir(parents=True, exist_ok=True)
    _call(persist, 6, (ctypes.c_wchar_p, W.BOOL), str(file), True)
    _call(persist, 2, ())
    _call(link, 2, ())


def explorer(file: Path) -> None:
    exe = Path(os.environ.get("SystemRoot", r"C:\Windows")) / "explorer.exe"
    subprocess.Popen([str(exe), str(file)], close_fds=True, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)


class LinkControl(Control):
    settle = 20.0  # nobody holds the new program's handle here, so it gets longer to appear

    def __init__(self, registry, links: Path, start=explorer, **more):
        super().__init__(registry, **more)
        self.links, self.start = links, start

    def _launch(self, app) -> None:
        if why := app.missing():
            self.say(app, "error", why)
            return
        by_hand = next((p for p in self.among(app, self.snapshot(True)) if app.may_be_mine(p)), None)
        if by_hand:
            self.say(app, "warn", f"{app.name} may already be running, started by hand. A second copy was not started.")
            return
        file = self.links / f"{app.id}.lnk"
        try:
            shortcut(file, app.exe, subprocess.list2cmdline(app.command[1:]), app.start_in)
            self.start(file)
        except OSError as e:
            self.log(repr(e))
            self.say(app, "error", f"{app.name} could not be started: {e.strerror or e}.")
            return
        self._await_window(app, None)
