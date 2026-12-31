"""What the link asks Windows itself: is a Roblox Studio window open, how much memory do an app's programs hold, and which
network connections there are."""
from __future__ import annotations

import ctypes
import socket
import struct
from ctypes import wintypes as W

from hub import winapi

STUDIO = "robloxstudiobeta.exe"
LISTENS, CONNECTED = 2, 5  # MIB_TCP_STATE


class _Memory(ctypes.Structure):  # PROCESS_MEMORY_COUNTERS_EX
    _fields_ = [("cb", W.DWORD), ("faults", W.DWORD), *((n, ctypes.c_size_t) for n in (
        "peak", "working", "a", "b", "c", "d", "pagefile", "peak_pagefile", "private"))]


def studio_open() -> bool:
    """A minimised one counts too: it may be waited for."""
    try:
        pids = {pid for pid, name in winapi.process_names().items() if name == STUDIO}
        return bool(pids) and any(w["pid"] in pids for w in winapi.top_windows())
    except OSError:
        return True  # Windows won't say: rather ask once too often than cover it


def family(tops: set, up: dict[int, int]) -> set:
    """These programs and everything they started."""
    down: dict[int, list] = {}
    for pid, by in up.items():
        down.setdefault(by, []).append(pid)
    all_, todo = set(), list(tops)
    while todo:
        pid = todo.pop()
        if pid in all_ or not (p := winapi.process(pid)):
            continue
        all_.add(pid)
        todo += [c for c in down.get(pid, []) if c not in all_ and (q := winapi.process(c)) and q["born"] >= p["born"]]
    return all_


def memory(pids) -> int:
    """Bytes that only these programs hold."""
    k, total = ctypes.WinDLL("kernel32"), 0
    k.OpenProcess.restype = ctypes.c_void_p
    for pid in pids:
        h = k.OpenProcess(0x1000, False, pid)
        if not h:
            continue
        m = _Memory()
        m.cb = ctypes.sizeof(m)
        if k.K32GetProcessMemoryInfo(ctypes.c_void_p(h), ctypes.byref(m), m.cb):
            total += m.private
        k.CloseHandle(ctypes.c_void_p(h))
    return total


def tcp() -> list[tuple[int, str, int, str, int]]:
    """[(state, own address, own port, the other side's address, pid)] of every IPv4 connection and listening port. Asks only Windows."""
    ask, size = ctypes.WinDLL("iphlpapi").GetExtendedTcpTable, W.DWORD(1 << 16)
    for _ in range(6):
        buf = ctypes.create_string_buffer(size.value + 4096)  # some more may begin before the next try
        size = W.DWORD(len(buf))
        r = ask(buf, ctypes.byref(size), False, 2, 5, 0)  # AF_INET, TCP_TABLE_OWNER_PID_ALL
        if r == 0:
            rows = (struct.unpack_from("<I4sI4sII", buf, 4 + 24 * i) for i in range(struct.unpack_from("<I", buf)[0]))
            return [(state, socket.inet_ntoa(here), socket.ntohs(port & 0xFFFF), socket.inet_ntoa(there), pid) for state, here, port, there, _, pid in rows]
        if r != 122:  # ERROR_INSUFFICIENT_BUFFER
            raise OSError(r, "the network connections could not be read")
    raise OSError("the network connections could not be read")
