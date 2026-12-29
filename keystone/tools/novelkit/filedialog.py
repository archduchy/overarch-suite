"""Windows' own window for picking a file or a folder, opened by this program and not by the window program: what the user
starts from its right-click menu then stays open when Keystone is closed (the window program's children end with it)."""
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

CLASS, IFACE = "dc1c5a9c-e88a-4dde-a5a1-60f82a20aef7", "d57c7288-d4ad-4768-be02-9d969532d960"  # FileOpenDialog, IFileOpenDialog
ITEM = "43826d1e-e718-42ee-bc55-a1e261c37bfe"  # IShellItem
STAY, FOLDERS, REAL, THERE = 0x08, 0x20, 0x40, 0x1000  # this program's own folder stays, folders only, only what is on a drive, only a file that is there
CANCELLED = 0x800704C7
# places in the tables of IFileDialog and IShellItem
RELEASE, SHOW, SET_TYPES, SET_OPTIONS, GET_OPTIONS, SET_FOLDER, GET_RESULT, NAME = 2, 3, 4, 9, 10, 12, 20, 5


class KIND(ctypes.Structure):  # COMDLG_FILTERSPEC
    _fields_ = [("name", W.LPCWSTR), ("spec", W.LPCWSTR)]


def _id(s: str):
    return ctypes.create_string_buffer(uuid.UUID(s).bytes_le, 16)


def _call(obj, place: int, *args, types=()):
    table = ctypes.cast(obj, ctypes.POINTER(ctypes.POINTER(_vp))).contents
    return ctypes.WINFUNCTYPE(_hr, _vp, *types)(table[place])(obj, *args) & 0xFFFFFFFF


def _must(code: int) -> None:
    if code & 0x80000000:
        raise OSError(f"the window for picking did not open (0x{code & 0xFFFFFFFF:08X})")


def _show(dlg, owner: int) -> int:
    return _call(dlg, SHOW, owner or None, types=[W.HWND])


def pick(owner: int, start: str = "", kind: str = "", spec: str = "", show=_show) -> str:
    'Details left out.'
    began = _ole.CoInitializeEx(None, 2)  # this thread, on its own
    _must(began)
    dlg, item, first, path = _vp(), _vp(), _vp(), _vp()
    try:
        _must(_ole.CoCreateInstance(_id(CLASS), None, 1, _id(IFACE), ctypes.byref(dlg)))
        opt = W.DWORD()
        _must(_call(dlg, GET_OPTIONS, ctypes.byref(opt), types=[_vp]))
        _must(_call(dlg, SET_OPTIONS, opt.value | STAY | REAL | (THERE if spec else FOLDERS), types=[W.DWORD]))
        if spec:
            kinds = (KIND * 1)(KIND(f"{kind} ({spec})", spec))
            _must(_call(dlg, SET_TYPES, 1, kinds, types=[W.UINT, _vp]))
        if start and not _shell.SHCreateItemFromParsingName(os.path.normpath(start), None, _id(ITEM), ctypes.byref(first)) & 0x80000000:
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
