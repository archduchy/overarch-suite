"""Notes that Claude really opened the link: written by link/server.py once Claude has taken its answer, read by
Overarch's window. One small file per Claude app in data/link/seen, with the time and nothing about the chat."""
from __future__ import annotations

import ctypes
import hashlib
import json
import os
import re
import sys
import time
from ctypes import wintypes as W
from pathlib import Path

from hub import winapi

DESKTOP = re.compile(r"\\(WindowsApps\\Claude_[^\\]+\\app|AnthropicClaude(\\app-[^\\]+)?)\\claude\.exe$", re.I)
CODE = "code"
DIR = "--user-data-dir="


class ENTRY(ctypes.Structure):
    _fields_ = [("dwSize", W.DWORD), ("cntUsage", W.DWORD), ("pid", W.DWORD), ("heap", ctypes.c_size_t), ("module", W.DWORD),
                ("threads", W.DWORD), ("parent", W.DWORD), ("base", W.LONG), ("flags", W.DWORD), ("exe", W.WCHAR * 260)]


def parents() -> dict[int, int]:
    k = ctypes.WinDLL("kernel32", use_last_error=True)
    k.CreateToolhelp32Snapshot.restype = W.HANDLE
    k.CreateToolhelp32Snapshot.argtypes = [W.DWORD, W.DWORD]
    k.Process32FirstW.argtypes = k.Process32NextW.argtypes = [W.HANDLE, ctypes.POINTER(ENTRY)]
    k.CloseHandle.argtypes = [W.HANDLE]
    snap = k.CreateToolhelp32Snapshot(2, 0)
    if snap == W.HANDLE(-1).value:
        raise OSError("the process list could not be read")
    out, e = {}, ENTRY()
    e.dwSize = ctypes.sizeof(e)
    try:
        ok = k.Process32FirstW(snap, ctypes.byref(e))
        while ok:
            out[e.pid] = e.parent
            ok = k.Process32NextW(snap, ctypes.byref(e))
    finally:
        k.CloseHandle(snap)
    return out


def data_dir(argv: list[str]) -> str:
    return next((a[len(DIR):].strip('"') for a in argv[1:] if a.lower().startswith(DIR)), "")


def key(exe: str, folder: str) -> str:
    """One name per Claude app: which build it is, and its data folder ("main" for the usual app, which names none)."""
    return ("store:" if "\\windowsapps\\" in exe.lower() else "installer:") + (os.path.normcase(os.path.normpath(folder)) if folder else "main")


def who(pid: int | None = None) -> str:
    """Which Claude started this program: a desktop app's key, "code" for Claude Code, or "" for something else."""
    up, now = parents(), pid or os.getpid()
    child = winapi.process(now)
    for _ in range(8):
        now = up.get(now, 0)
        p = winapi.process(now) if now else None
        if not p or (child and p["born"] > child["born"] + 1):  # a new program with an old one's number is no parent
            return ""
        child = p
        if os.path.basename(p["exe"]).lower() == "claude.exe":
            if not DESKTOP.search(p["exe"]):
                return CODE
            if not any(a.startswith("--type=") for a in p["argv"]):
                return key(p["exe"], data_dir(p["argv"]))
    return ""


def folder(data: Path) -> Path:
    return data / "link" / "seen"


def note(data: Path, client: str) -> None:
    name = CODE if "claude-code" in client.lower() else who()
    if not name:
        return
    f = folder(data) / (hashlib.sha256(name.encode("utf-8")).hexdigest()[:16] + ".json")
    f.parent.mkdir(parents=True, exist_ok=True)
    tmp = f.with_name(f"{f.name}.{os.getpid()}.new")
    tmp.write_text(json.dumps({"app": name, "at": time.time()}), encoding="utf-8")
    for left in range(20, -1, -1):
        try:
            return os.replace(tmp, f)
        except PermissionError:  # Overarch reads it just now
            if not left:
                tmp.unlink(missing_ok=True)
                raise
            time.sleep(0.05)


def last(data: Path) -> dict[str, float]:
    """{app: when it last answered}"""
    out = {}
    for f in folder(data).glob("*.json"):
        for left in range(10, -1, -1):
            try:
                d = json.loads(f.read_text(encoding="utf-8"))
                out[str(d["app"])] = float(d["at"])
                break
            except FileNotFoundError:
                break
            except (ValueError, KeyError, TypeError) as e:  # damaged: Claude's next answer writes it anew
                print(f"{f}: {e!r}", file=sys.stderr)
                break
            except PermissionError:
                if not left:
                    raise
                time.sleep(0.05)
    return out


def forget(data: Path) -> None:
    for f in folder(data).glob("*.json"):
        f.unlink(missing_ok=True)
