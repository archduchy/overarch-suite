"""Puts files on the clipboard the way Explorer does, so Ctrl+V in Explorer, After Effects or a chat brings the files themselves.
Always a copy, never "cut": the originals stay where they are. Which files may go there is decided in window.py."""
from __future__ import annotations

import ctypes
import struct
import time
from ctypes import wintypes as W

CF_HDROP = 15       # a list of files
COPY = 1            # DROPEFFECT_COPY
MESSAGE_ONLY = -3   # HWND_MESSAGE: a parent for a window nobody sees
MOVEABLE = 0x0002

_k = ctypes.WinDLL("kernel32", use_last_error=True)
_k.GlobalAlloc.argtypes, _k.GlobalAlloc.restype = [W.UINT, ctypes.c_size_t], ctypes.c_void_p
_k.GlobalLock.argtypes, _k.GlobalLock.restype = [ctypes.c_void_p], ctypes.c_void_p
_k.GlobalUnlock.argtypes = [ctypes.c_void_p]
_k.GlobalFree.argtypes, _k.GlobalFree.restype = [ctypes.c_void_p], ctypes.c_void_p


class Busy(Exception):
    """Another program holds the clipboard."""


def windows():
    u = ctypes.WinDLL("user32", use_last_error=True)
    u.CreateWindowExW.argtypes = [W.DWORD, W.LPCWSTR, W.LPCWSTR, W.DWORD, *[ctypes.c_int] * 4, W.HWND, W.HMENU, W.HINSTANCE, ctypes.c_void_p]
    u.CreateWindowExW.restype = W.HWND
    u.DestroyWindow.argtypes = u.OpenClipboard.argtypes = [W.HWND]
    u.SetClipboardData.argtypes, u.SetClipboardData.restype = [W.UINT, ctypes.c_void_p], ctypes.c_void_p
    u.RegisterClipboardFormatW.argtypes, u.RegisterClipboardFormatW.restype = [W.LPCWSTR], W.UINT
    return u


def _memory(data: bytes) -> int:
    h = _k.GlobalAlloc(MOVEABLE, len(data))
    p = _k.GlobalLock(h) if h else None
    if not p:
        raise MemoryError("no room for the clipboard")
    ctypes.memmove(p, data, len(data))
    _k.GlobalUnlock(h)
    return h


def drop_list(files: list[str]) -> bytes:
    """DROPFILES: where the names begin, no point, wide letters; then each name with its end, and one more end."""
    return struct.pack("<IiiII", 20, 0, 0, 0, 1) + ("\0".join(files) + "\0\0").encode("utf-16-le")


def put(files: list[str], u=None, tries: int = 20) -> None:
    """u: user32, or a check's stand-in for it. Busy: nothing was changed."""
    u = u or windows()
    if not files or any("\0" in f for f in files):
        raise ValueError("files")
    own = u.CreateWindowExW(0, "STATIC", None, 0, 0, 0, 0, 0, MESSAGE_ONLY, None, None, None)
    if not own:
        raise ctypes.WinError(ctypes.get_last_error())
    try:
        while not u.OpenClipboard(own):
            tries -= 1
            if tries <= 0:
                raise Busy
            time.sleep(0.05)
        try:
            if not u.EmptyClipboard():
                raise ctypes.WinError(ctypes.get_last_error())
            for kind, data in ((u.RegisterClipboardFormatW("Preferred DropEffect"), struct.pack("<I", COPY)), (CF_HDROP, drop_list(files))):
                h = _memory(data)
                if not u.SetClipboardData(kind, h):  # taken: it belongs to Windows from here on
                    e = ctypes.get_last_error()
                    _k.GlobalFree(h)
                    raise ctypes.WinError(e)
        finally:
            u.CloseClipboard()
    finally:
        u.DestroyWindow(own)
