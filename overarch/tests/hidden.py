"""Runs a test file again on its own hidden desktop, so that no window shows on the person's screen."""
import ctypes
import msvcrt
import os
import subprocess
import sys
import time
import winreg
from ctypes import wintypes as W
from pathlib import Path

NOW = 0x08000000


class Startup(ctypes.Structure):
    _fields_ = [("cb", W.DWORD), ("r1", W.LPWSTR), ("desktop", W.LPWSTR), ("title", W.LPWSTR), ("n", W.DWORD * 7), ("flags", W.DWORD),
                ("show", W.WORD), ("r2", W.WORD), ("r3", ctypes.c_void_p), ("h", W.HANDLE * 3)]


class Info(ctypes.Structure):
    _fields_ = [("process", W.HANDLE), ("thread", W.HANDLE), ("pid", W.DWORD), ("tid", W.DWORD)]


def forget_trial() -> None:
    """A trial that broke off leaves its entry in Windows' list, and the next one would go into the old folder. Only the trial's own."""
    try:
        winreg.DeleteKey(winreg.HKEY_CURRENT_USER, r"Software\Microsoft\Windows\CurrentVersion\Uninstall\OverarchAppsTrial_is1")
    except FileNotFoundError:
        pass


def my_turn(file: Path, seconds: int = 1200):
    """Waits until no other run holds this file. Keep what it returns; Windows lets go of it when this program ends."""
    f, end = open(file, "a+b"), time.time() + seconds
    while True:
        try:
            f.seek(0)
            msvcrt.locking(f.fileno(), msvcrt.LK_NBLCK, 1)
            return f
        except OSError:
            if time.time() > end:
                raise SystemExit(f"BAD: another run still holds {file.name}")
            time.sleep(2)


def run(file: Path, *args, seconds: int = 600) -> int:
    k, u = ctypes.WinDLL("kernel32", use_last_error=True), ctypes.WinDLL("user32", use_last_error=True)
    u.CreateDesktopW.restype = ctypes.c_void_p
    name = f"{file.stem}-{os.getpid()}"
    out = Path(os.environ["TEMP"]) / f"{name}.txt"
    if not u.CreateDesktopW(name, None, None, 0, 0x10000000, None):
        raise SystemExit("no hidden desktop")
    line = subprocess.list2cmdline([sys.executable, "-B", "-X", "utf8", "-u", str(file), *map(str, args), "--here"])
    si, pi = Startup(), Info()
    si.cb, si.desktop = ctypes.sizeof(si), "winsta0\\" + name
    if not k.CreateProcessW(None, ctypes.create_unicode_buffer(f'cmd.exe /d /s /c "{line} > "{out}" 2>&1"'), None, None, False, NOW, None,
                            str(file.parent), ctypes.byref(si), ctypes.byref(pi)):
        raise SystemExit(f"start failed: {ctypes.get_last_error()}")
    late = k.WaitForSingleObject(W.HANDLE(pi.process), seconds * 1000)
    if late:
        subprocess.run(["taskkill", "/PID", str(pi.pid), "/T", "/F"], capture_output=True, creationflags=NOW)  # started right above
    code = W.DWORD()
    k.GetExitCodeProcess(W.HANDLE(pi.process), ctypes.byref(code))
    print(out.read_text(encoding="utf-8", errors="replace"))
    out.unlink(missing_ok=True)
    return 1 if late else code.value
