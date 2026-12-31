"""The few Windows calls the hub needs, on private DLL handles.

Reads the process list, a process's exact exe path and argument list, its windows, and who owns a local port.
It never opens a process with the right to end it: nothing here can kill anything."""
from __future__ import annotations

import ctypes
import os
import struct
import time
from ctypes import wintypes as W

WM_CLOSE = 0x0010
QUERY = 0x1000  # PROCESS_QUERY_LIMITED_INFORMATION, the only right ever asked for
HWND_MESSAGE = -3

_u = ctypes.WinDLL("user32", use_last_error=True)
_k = ctypes.WinDLL("kernel32", use_last_error=True)
_nt = ctypes.WinDLL("ntdll")
_sh = ctypes.WinDLL("shell32")
_ip = ctypes.WinDLL("iphlpapi")
_ue = ctypes.WinDLL("userenv", use_last_error=True)
_adv = ctypes.WinDLL("advapi32", use_last_error=True)
ENUMPROC = ctypes.WINFUNCTYPE(W.BOOL, W.HWND, W.LPARAM)


class PROCESSENTRY32W(ctypes.Structure):
    _fields_ = [("dwSize", W.DWORD), ("cntUsage", W.DWORD), ("th32ProcessID", W.DWORD),
                ("th32DefaultHeapID", ctypes.c_size_t), ("th32ModuleID", W.DWORD), ("cntThreads", W.DWORD),
                ("th32ParentProcessID", W.DWORD), ("pcPriClassBase", W.LONG), ("dwFlags", W.DWORD),
                ("szExeFile", W.WCHAR * 260)]


BASIC = struct.Struct("@IPPQHHP")  # SYSTEM_BASICPROCESS_INFORMATION: to the next one, pid, its parent's, number, name (UNICODE_STRING)


def _sig(dll, name, args, res):
    f = getattr(dll, name)
    f.argtypes, f.restype = args, res


for _n, _a, _r in (
        ("EnumWindows", [ENUMPROC, W.LPARAM], W.BOOL),
        ("GetWindowThreadProcessId", [W.HWND, ctypes.POINTER(W.DWORD)], W.DWORD),
        ("GetClassNameW", [W.HWND, W.LPWSTR, ctypes.c_int], ctypes.c_int),
        ("InternalGetWindowText", [W.HWND, W.LPWSTR, ctypes.c_int], ctypes.c_int),
        ("IsWindowVisible", [W.HWND], W.BOOL), ("IsWindowEnabled", [W.HWND], W.BOOL),
        ("IsIconic", [W.HWND], W.BOOL), ("IsHungAppWindow", [W.HWND], W.BOOL),
        ("GetWindow", [W.HWND, W.UINT], W.HWND), ("GetLastActivePopup", [W.HWND], W.HWND),
        ("FindWindowExW", [W.HWND, W.HWND, W.LPCWSTR, W.LPCWSTR], W.HWND),
        ("PostMessageW", [W.HWND, W.UINT, W.WPARAM, W.LPARAM], W.BOOL),
        ("ShowWindowAsync", [W.HWND, ctypes.c_int], W.BOOL),
        ("SetForegroundWindow", [W.HWND], W.BOOL), ("GetWindowLongW", [W.HWND, ctypes.c_int], W.LONG),
        ("SetWindowPos", [W.HWND, W.HWND] + [ctypes.c_int] * 4 + [W.UINT], W.BOOL), ("GetForegroundWindow", [], W.HWND),
        ("GetPropW", [W.HWND, W.LPCWSTR], W.HANDLE), ("FlashWindow", [W.HWND, W.BOOL], W.BOOL)):
    _sig(_u, _n, _a, _r)
for _n, _a, _r in (
        ("CreateToolhelp32Snapshot", [W.DWORD, W.DWORD], W.HANDLE),
        ("Process32FirstW", [W.HANDLE, ctypes.POINTER(PROCESSENTRY32W)], W.BOOL),
        ("Process32NextW", [W.HANDLE, ctypes.POINTER(PROCESSENTRY32W)], W.BOOL),
        ("OpenProcess", [W.DWORD, W.BOOL, W.DWORD], W.HANDLE), ("CloseHandle", [W.HANDLE], W.BOOL),
        ("GetProcessTimes", [W.HANDLE] + [ctypes.POINTER(W.FILETIME)] * 4, W.BOOL),
        ("QueryFullProcessImageNameW", [W.HANDLE, W.DWORD, W.LPWSTR, ctypes.POINTER(W.DWORD)], W.BOOL),
        ("GetCurrentProcess", [], W.HANDLE), ("LocalFree", [ctypes.c_void_p], ctypes.c_void_p)):
    _sig(_k, _n, _a, _r)
_sig(_nt, "NtQuerySystemInformation", [ctypes.c_int, ctypes.c_void_p, W.ULONG, ctypes.POINTER(W.ULONG)], W.ULONG)
_sig(_nt, "NtQueryInformationProcess", [W.HANDLE, ctypes.c_int, ctypes.c_void_p, W.ULONG, ctypes.POINTER(W.ULONG)],
     ctypes.c_long)
_sig(_sh, "CommandLineToArgvW", [W.LPCWSTR, ctypes.POINTER(ctypes.c_int)], ctypes.POINTER(W.LPWSTR))
_sig(_ip, "GetExtendedTcpTable", [ctypes.c_void_p, ctypes.POINTER(W.DWORD), W.BOOL, W.ULONG, ctypes.c_int, W.ULONG],
     W.DWORD)
_sig(_ue, "CreateEnvironmentBlock", [ctypes.POINTER(ctypes.c_void_p), W.HANDLE, W.BOOL], W.BOOL)
_sig(_ue, "DestroyEnvironmentBlock", [ctypes.c_void_p], W.BOOL)
_sig(_adv, "OpenProcessToken", [W.HANDLE, W.DWORD, ctypes.POINTER(W.HANDLE)], W.BOOL)


# ---- processes -------------------------------------------------------------------------------------------------------
def process_names() -> dict[int, str]:
    """{pid: exe file name in lower case} of every process."""
    return {pid: name for pid, (name, _, _) in programs().items()}


def processes() -> dict[int, tuple[str, int]]:
    """{pid: (exe file name in lower case, the pid of what started it)} of every process. That one may be gone and its number used again."""
    return {pid: (name, by) for pid, (name, by, _) in programs().items()}


def programs() -> dict[int, tuple[str, int, int]]:
    """The same with a third thing, the process's own number: Windows gives it once and never again until the next start of
    the PC, so a reused pid has another one. 0 on an older Windows, which doesn't tell it."""
    size, need = 1 << 18, W.ULONG()
    while True:
        buf = ctypes.create_string_buffer(size)
        r = _nt.NtQuerySystemInformation(252, buf, size, ctypes.byref(need))  # SystemBasicProcessInformation
        if r != 0xC0000004:  # STATUS_INFO_LENGTH_MISMATCH
            break
        size = need.value + (1 << 16)  # some more may start before the next try
    if r:
        return _toolhelp()
    out, at = {}, 0
    while True:
        step, pid, by, number, length, _, name = BASIC.unpack_from(buf, at)
        out[pid] = ctypes.wstring_at(name, length // 2).lower() if name else "", by, number
        if not step:
            return out
        at += step


def _toolhelp() -> dict[int, tuple[str, int, int]]:
    """programs() for an older Windows: the same list, for about thirty times the work."""
    snap = _k.CreateToolhelp32Snapshot(2, 0)  # TH32CS_SNAPPROCESS
    if not snap or snap == W.HANDLE(-1).value:
        raise OSError("the process list could not be read")
    out = {}
    try:
        e = PROCESSENTRY32W()
        e.dwSize = ctypes.sizeof(e)
        ok = _k.Process32FirstW(snap, ctypes.byref(e))
        while ok:
            out[e.th32ProcessID] = e.szExeFile.lower(), e.th32ParentProcessID, 0
            ok = _k.Process32NextW(snap, ctypes.byref(e))
    finally:
        _k.CloseHandle(snap)
    return out


def split_command_line(text: str) -> list[str]:
    if not text.strip():
        return []
    n = ctypes.c_int()
    p = _sh.CommandLineToArgvW(text, ctypes.byref(n))
    if not p:
        return []
    try:
        return [p[i] for i in range(n.value)]
    finally:
        _k.LocalFree(ctypes.cast(p, ctypes.c_void_p))


def _command_line(h) -> str:
    size = W.ULONG(0)
    _nt.NtQueryInformationProcess(h, 60, None, 0, ctypes.byref(size))  # ProcessCommandLineInformation
    if not size.value:
        return ""
    buf = ctypes.create_string_buffer(size.value + 16)
    if _nt.NtQueryInformationProcess(h, 60, buf, size.value, ctypes.byref(size)) != 0:
        return ""
    length = struct.unpack_from("H", buf.raw, 0)[0]  # UNICODE_STRING: Length, MaximumLength, (pad), Buffer
    at = struct.unpack_from("P", buf.raw, ctypes.sizeof(ctypes.c_void_p))[0]
    return ctypes.wstring_at(at, length // 2) if at and length else ""


_seen: dict[tuple[int, int], tuple[str, list[str]]] = {}
_room = 600


def _forget() -> None:
    """Out of _seen with those that are gone; more room when that many really run."""
    global _room
    here = programs()
    for key in list(_seen):
        if key[0] not in here:
            _seen.pop(key, None)
    _room = max(600, 2 * len(_seen))


def process(pid: int) -> dict | None:
    """{pid, born (seconds since 1970), key, exe, argv}, or None when it is gone or not ours to look at."""
    h = _k.OpenProcess(QUERY, False, pid)
    if not h:
        return None
    try:
        t = [W.FILETIME() for _ in range(4)]
        if not _k.GetProcessTimes(h, *[ctypes.byref(x) for x in t]):
            return None
        if t[1].dwHighDateTime or t[1].dwLowDateTime:  # it has an exit time: ended, only a handle keeps it
            return None
        raw = (t[0].dwHighDateTime << 32) | t[0].dwLowDateTime
        key = (pid, raw)  # a reused pid has another birth time
        got = _seen.get(key)
        if not got:
            size = W.DWORD(32768)
            buf = ctypes.create_unicode_buffer(size.value)
            exe = buf.value if _k.QueryFullProcessImageNameW(h, 0, buf, ctypes.byref(size)) else ""
            argv = split_command_line(_command_line(h))
            if not exe or not argv:
                return None  # still being built; the next look has it
            if len(_seen) >= _room:
                _forget()
            got = _seen[key] = (exe, argv)
        exe, argv = got
        return {"pid": pid, "key": key, "born": raw / 1e7 - 11644473600, "exe": exe, "argv": argv}
    finally:
        _k.CloseHandle(h)


# ---- windows ---------------------------------------------------------------------------------------------------------
def _text(fn, h) -> str:
    b = ctypes.create_unicode_buffer(260)
    fn(h, b, 260)
    return b.value


def top_windows() -> list[dict]:
    """Every visible top-level window that no other window owns: hwnd, pid, cls, title. Never sends a message, so a
    program that hangs cannot hold the hub up. A window drawn by the family's shared window program belongs to a child
    of the app; the kit writes the app's own process id on it ("Overarch.App"): then pid is that one, and shell True."""
    out = []

    def each(h, _lp):
        if _u.IsWindowVisible(h) and not _u.GetWindow(h, 4):  # GW_OWNER
            pid = W.DWORD()
            _u.GetWindowThreadProcessId(h, ctypes.byref(pid))
            app = _u.GetPropW(h, "Overarch.App")
            out.append({"hwnd": int(h), "pid": int(app or pid.value), "shell": bool(app), "cls": _text(_u.GetClassNameW, h),
                        "title": _text(_u.InternalGetWindowText, h)})
        return True
    _u.EnumWindows(ENUMPROC(each), 0)
    return out


def profile_owner(folder: str) -> int:
    """The browser process that has this profile folder open, or 0. Each profile has one process and one hidden window
    that names the folder: Chrome, Edge and their relatives in its title, Firefox and its relatives in its class."""
    pid = W.DWORD()
    h = _u.FindWindowExW(HWND_MESSAGE, None, "Chrome_MessageWindow", folder)
    if h:
        _u.GetWindowThreadProcessId(h, ctypes.byref(pid))
    if pid.value:
        return pid.value
    end = f"_{folder}_RemoteWindow".lower()

    def each(w, _lp):
        cls = _text(_u.GetClassNameW, w)
        if not (cls.startswith("Mozilla_") and cls.lower().endswith(end)):
            return True
        _u.GetWindowThreadProcessId(w, ctypes.byref(pid))
        return not pid.value
    _u.EnumWindows(ENUMPROC(each), 0)
    return pid.value


def is_hung(h: int) -> bool:
    return bool(_u.IsHungAppWindow(h))


def is_enabled(h: int) -> bool:
    """False while the window has a dialog of its own open (its X does nothing then)."""
    return bool(_u.IsWindowEnabled(h))


def ask_close(h: int) -> bool:
    """What a click on the window's X ends in: the app decides, and may ask first."""
    return bool(_u.PostMessageW(h, WM_CLOSE, 0, 0))


def bring_forward(h: int, hub: int = 0, let_go=None) -> bool:
    'In front with the keyboard, where Windows allows it.'
    mine = foreground_is_mine()
    if _u.IsIconic(h):
        _u.ShowWindowAsync(h, 9)  # SW_RESTORE: a window minimized while maximized comes back maximized
    top = _u.GetLastActivePopup(h) or h  # its open dialog, if there is one
    ok = bool(_u.SetForegroundWindow(top))
    if not ok and mine:
        ok = bool(let_go) and hand_over(h, hub, let_go)
        if not ok:
            put_on_top(h)
    elif not ok:
        _u.FlashWindow(h, True)
    return ok


def hand_over(h: int, hub: int, let_go, limit: float = 0.3) -> bool:
    """The window program gives the keyboard away: win.blur(), in Chromium SetForegroundWindow on the next visible window
    BELOW its own. So this one goes right under the hub's first, and nothing is asked unless it is the next one. let_go(until)
    asks; the window program does nothing after that time, so a late answer can't bring another window forward."""
    top = _u.GetLastActivePopup(h) or h
    if _u.GetForegroundWindow() != hub or any(_u.GetWindowLongW(w, -20) & 8 for w in (h, top, hub)) or is_hung(h) or is_hung(top):
        return False  # an "always on top" window would lose that; one that hangs can't take the keyboard
    end = time.time() + limit
    for w in dict.fromkeys((h, top)):  # its dialog last, so that is the next one under the hub
        _u.SetWindowPos(w, hub, 0, 0, 0, 0, 0x4213)
    while _u.IsIconic(h) or next_below(hub) != top:
        if time.time() > end - 0.1:
            return False
        time.sleep(0.01)
    if _u.GetForegroundWindow() != hub:
        return False
    let_go(end)
    while time.time() < end + 0.05:
        if _u.GetForegroundWindow() in (top, h):
            return True
        time.sleep(0.01)
    return False


def next_below(h: int) -> int:
    """The next visible window under this one."""
    while h := _u.GetWindow(h, 2):  # GW_HWNDNEXT
        if _u.IsWindowVisible(h):
            return int(h)
    return 0


def put_on_top(h: int) -> None:
    """Above every window that is not "always on top", its own dialogs with it, without making it active or waiting for it."""
    if not _u.GetWindowLongW(h, -20) & 8:  # WS_EX_TOPMOST: there already
        for after in (-1, -2):  # on top, and at once no longer always on top
            _u.SetWindowPos(h, after, 0, 0, 0, 0, 0x4013)  # no size, no move, not active; a program that hangs holds nobody up


def foreground_is_mine() -> bool:
    """The window in front is this program's: its own, or the one its window program draws for it."""
    h, pid = _u.GetForegroundWindow(), W.DWORD()
    if h:
        _u.GetWindowThreadProcessId(h, ctypes.byref(pid))
    return bool(h) and os.getpid() in (pid.value, _u.GetPropW(h, "Overarch.App"))


# ---- ports and environment -------------------------------------------------------------------------------------------
def port_owner(port: int) -> int:
    """The process listening on this IPv4 port, or 0."""
    size = W.DWORD(0)
    _ip.GetExtendedTcpTable(None, ctypes.byref(size), False, 2, 3, 0)  # AF_INET, TCP_TABLE_OWNER_PID_LISTENER
    for _ in range(4):
        buf = ctypes.create_string_buffer(size.value + 1024)
        size = W.DWORD(len(buf))
        r = _ip.GetExtendedTcpTable(buf, ctypes.byref(size), False, 2, 3, 0)
        if r == 0:
            n = struct.unpack_from("I", buf, 0)[0]
            for i in range(n):
                _state, _addr, lport, _ra, _rp, pid = struct.unpack_from("6I", buf, 4 + i * 24)
                if ((lport & 0xFF) << 8 | (lport >> 8) & 0xFF) == port:
                    return pid
            return 0
        if r != 122:  # ERROR_INSUFFICIENT_BUFFER
            return 0
    return 0


def user_environment() -> dict[str, str]:
    """The environment a double-click on the Desktop would give a program: nothing that the hub, its window program or
    whatever started the hub has set may reach the apps. Falls back to the hub's own."""
    token, block = W.HANDLE(), ctypes.c_void_p()
    if not _adv.OpenProcessToken(_k.GetCurrentProcess(), 0x000A, ctypes.byref(token)):  # TOKEN_QUERY | TOKEN_DUPLICATE
        return dict(os.environ)
    try:
        if not _ue.CreateEnvironmentBlock(ctypes.byref(block), token, False):
            return dict(os.environ)
        try:
            env, at = {}, block.value
            while True:
                s = ctypes.wstring_at(at)
                if not s:
                    break
                name, eq, value = s[1:].partition("=")
                if eq and not s.startswith("="):
                    env[s[0] + name] = value
                at += (len(s) + 1) * 2
            return env if env.get("SystemRoot") or env.get("SYSTEMROOT") else dict(os.environ)
        finally:
            _ue.DestroyEnvironmentBlock(block)
    finally:
        _k.CloseHandle(token)
