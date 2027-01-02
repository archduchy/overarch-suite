"""The Desktop shortcut "Finish the Overarch update": it starts the kept installer, also when Overarch and its Python are
half replaced and can't start. Written with Windows' Unicode calls: the usual script way fails on letters outside the PC's
own code page."""
from __future__ import annotations

import contextlib
import ctypes
import uuid
from ctypes import wintypes as W
from pathlib import Path

NAME = "Finish the Overarch update.lnk"
_vp = ctypes.c_void_p
LINK, I_LINK, I_FILE = "00021401-0000-0000-c000-000000000046", "000214f9-0000-0000-c000-000000000046", "0000010b-0000-0000-c000-000000000046"
DESKTOP = "b4bfcc3a-db2c-424c-b029-7fe99a87c641"


def _id(text: str):
    return ctypes.byref((ctypes.c_byte * 16)(*uuid.UUID(text).bytes_le))


def _call(obj, index: int, types: tuple, *args) -> None:
    table = ctypes.cast(obj, ctypes.POINTER(ctypes.POINTER(_vp))).contents
    hr = ctypes.WINFUNCTYPE(ctypes.c_long, _vp, *types)(table[index])(obj, *args)
    if hr < 0:
        raise OSError(f"Windows refused a step of the shortcut ({hr & 0xFFFFFFFF:#010x})")


@contextlib.contextmanager
def _link():
    """(the link, its file side), let go of again afterwards."""
    ole = ctypes.WinDLL("ole32")
    ready = ole.CoInitialize(None) >= 0
    link, file = _vp(), _vp()
    try:
        hr = ole.CoCreateInstance(_id(LINK), None, 1, _id(I_LINK), ctypes.byref(link))
        if hr < 0:
            raise OSError(f"Windows can't make shortcuts here ({hr & 0xFFFFFFFF:#010x})")
        _call(link, 0, (_vp, _vp), _id(I_FILE), ctypes.byref(file))
        yield link, file
    finally:
        for o in (file, link):
            if o:
                _call(o, 2, ())
        if ready:
            ole.CoUninitialize()


def make(file: Path, target: Path, arguments: str, start_in: Path, about: str) -> None:
    with _link() as (link, side):
        text = (ctypes.c_wchar_p,)
        _call(link, 20, text, str(target))
        _call(link, 11, text, arguments)
        _call(link, 9, text, str(start_in))
        _call(link, 7, text, about)
        _call(link, 17, (ctypes.c_wchar_p, ctypes.c_int), str(target), 0)
        _call(side, 6, (ctypes.c_wchar_p, W.BOOL), str(file), True)


def read(file: Path) -> dict:
    """{target, arguments} of a shortcut."""
    with _link() as (link, side):
        _call(side, 5, (ctypes.c_wchar_p, W.DWORD), str(file), 0)
        a, b = ctypes.create_unicode_buffer(1024), ctypes.create_unicode_buffer(4096)
        _call(link, 3, (_vp, ctypes.c_int, _vp, W.DWORD), a, 1024, None, 4)
        _call(link, 10, (_vp, ctypes.c_int), b, 4096)
        return {"target": a.value, "arguments": b.value}


def desktop() -> Path:
    shell = ctypes.WinDLL("shell32")
    shell.SHGetKnownFolderPath.argtypes = [_vp, W.DWORD, W.HANDLE, ctypes.POINTER(_vp)]
    out = _vp()
    hr = shell.SHGetKnownFolderPath(_id(DESKTOP), 0, None, ctypes.byref(out))
    try:
        if hr < 0 or not out:
            raise OSError("Windows did not say where the Desktop is")
        return Path(ctypes.wstring_at(out.value))
    finally:
        ctypes.WinDLL("ole32").CoTaskMemFree(out)


def place(folder: Path | None = None) -> Path:
    return Path(folder or desktop()) / NAME


def ours(file: Path, folder: Path) -> bool:
    """Whether the shortcut is there and starts something in this folder."""
    return file.is_file() and Path(folder).resolve() in Path(read(file)["target"]).resolve().parents
