"Windows' own window for saving a file, opened by this program and not by the window program:"
from __future__ import annotations

import ctypes
import os
import uuid
from ctypes import wintypes as W

_vp, _hr = ctypes.c_void_p, ctypes.c_long
_ole, _shell = ctypes.WinDLL("ole32"), ctypes.WinDLL("shell32")
_u = ctypes.WinDLL("user32")
_ole.CoInitializeEx.argtypes, _ole.CoInitializeEx.restype = [_vp, W.DWORD], _hr
_ole.CoCreateInstance.argtypes, _ole.CoCreateInstance.restype = [_vp, _vp, W.DWORD, _vp, ctypes.POINTER(_vp)], _hr
_ole.CoTaskMemFree.argtypes, _ole.CoTaskMemFree.restype = [_vp], None
_shell.SHCreateItemFromParsingName.argtypes, _shell.SHCreateItemFromParsingName.restype = [W.LPCWSTR, _vp, _vp, ctypes.POINTER(_vp)], _hr
_u.GetWindow.argtypes, _u.GetWindow.restype = [W.HWND, W.UINT], W.HWND
_u.GetWindowThreadProcessId.argtypes, _u.GetWindowThreadProcessId.restype = [W.HWND, ctypes.POINTER(W.DWORD)], W.DWORD
_u.PostMessageW.argtypes, _u.PostMessageW.restype = [W.HWND, W.UINT, W.WPARAM, W.LPARAM], W.BOOL

CLASS, IFACE = "c0b4e2f3-ba21-4773-8dba-335ec946eb8b", "84bccd23-5fde-4cdb-aea4-af64b83d78ab"  # FileSaveDialog, IFileSaveDialog
ITEM = "43826d1e-e718-42ee-bc55-a1e261c37bfe"  # IShellItem
ASK, STAY, REAL = 0x02, 0x08, 0x40  # asks before it replaces a file, this program's own folder stays as it is, only what is on a drive
CANCELLED = 0x800704C7
# places in the tables of IFileDialog and IShellItem
RELEASE, SHOW, SET_TYPES, SET_OPTIONS, GET_OPTIONS, SET_FOLDER, SET_NAME, GET_NAME, GET_RESULT, SET_ENDING, NAME = 2, 3, 4, 9, 10, 12, 15, 16, 20, 22, 5


class KIND(ctypes.Structure):  # COMDLG_FILTERSPEC
    _fields_ = [("name", W.LPCWSTR), ("spec", W.LPCWSTR)]


def _id(s: str):
    return ctypes.create_string_buffer(uuid.UUID(s).bytes_le, 16)


def _call(obj, place: int, *args, types=()):
    table = ctypes.cast(obj, ctypes.POINTER(ctypes.POINTER(_vp))).contents
    return ctypes.WINFUNCTYPE(_hr, _vp, *types)(table[place])(obj, *args) & 0xFFFFFFFF


def _must(code: int) -> None:
    if code & 0x80000000:
        raise OSError(f"the save window did not open (0x{code & 0xFFFFFFFF:08X})")


def _show(dlg, owner: int) -> int:
    return _call(dlg, SHOW, owner or None, types=[W.HWND])


def pick(owner: int, name: str, start: str = "", show=_show) -> str:
    'Details left out.'
    ending = os.path.splitext(name)[1].lstrip(".")
    began = _ole.CoInitializeEx(None, 2)  # this thread, on its own
    _must(began)
    dlg, item, first, path = _vp(), _vp(), _vp(), _vp()
    try:
        _must(_ole.CoCreateInstance(_id(CLASS), None, 1, _id(IFACE), ctypes.byref(dlg)))
        opt = W.DWORD()
        _must(_call(dlg, GET_OPTIONS, ctypes.byref(opt), types=[_vp]))
        _must(_call(dlg, SET_OPTIONS, opt.value | ASK | STAY | REAL, types=[W.DWORD]))
        choice = ([KIND(f"{ending.upper()} (*.{ending})", f"*.{ending}")] if ending else []) + [KIND("All files (*.*)", "*.*")]
        _must(_call(dlg, SET_TYPES, len(choice), (KIND * len(choice))(*choice), types=[W.UINT, _vp]))
        if ending:
            _must(_call(dlg, SET_ENDING, ending, types=[W.LPCWSTR]))
        _must(_call(dlg, SET_NAME, name, types=[W.LPCWSTR]))
        if start and not _shell.SHCreateItemFromParsingName(start, None, _id(ITEM), ctypes.byref(first)) & 0x80000000:
            _must(_call(dlg, SET_FOLDER, first, types=[_vp]))
        code = show(dlg, owner) & 0xFFFFFFFF
        if code == CANCELLED:
            return ""
        _must(code)
        _must(_call(dlg, GET_RESULT, ctypes.byref(item), types=[_vp]))
        _must(_call(item, NAME, 0x80058000, ctypes.byref(path), types=[W.DWORD, _vp]))  # its full path
        return ctypes.wstring_at(path.value)
    finally:
        if path.value:
            _ole.CoTaskMemFree(path)
        for x in (item, first, dlg):
            if x.value:
                _call(x, RELEASE)
        _ole.CoUninitialize()


def close(owner: int) -> bool:
    'Details left out.'
    h, pid = _u.GetWindow(owner, 6) if owner else 0, W.DWORD()  # GW_ENABLEDPOPUP
    if not h or h == owner or not _u.GetWindowThreadProcessId(h, ctypes.byref(pid)) or pid.value != os.getpid():
        return False
    return bool(_u.PostMessageW(h, 0x0111, 2, 0))  # Cancel
