"""A stand-in app for the tests: one invisible (cloaked), never active window without a taskbar button.
How it behaves comes from mode.json beside it, because the hub starts it without arguments.
Ends by itself after `life` seconds, whatever happens to the test."""
import ctypes
import json
import os
import sys
import time
from ctypes import wintypes as W
from pathlib import Path

HERE = Path(__file__).resolve().parent
T0 = time.time()
mode = json.loads((HERE / "mode.json").read_text())
with open(HERE / "pids.txt", "a") as f:
    f.write(f"{os.getpid()}\n")
(HERE / "env.json").write_text(json.dumps({"env": dict(os.environ), "cwd": os.getcwd()}))
if "exit" in mode:
    sys.exit(mode["exit"])
time.sleep(mode.get("delay", 0))
if mode.get("shell") and len(sys.argv) < 2:  # the window is a child's, as with the shared window program
    import subprocess
    sys.exit(subprocess.Popen([sys.executable, __file__, "window"]).wait())

u, k = ctypes.WinDLL("user32", use_last_error=True), ctypes.WinDLL("kernel32")
k.GetModuleHandleW.restype = W.HMODULE
PROC = ctypes.WINFUNCTYPE(ctypes.c_ssize_t, W.HWND, W.UINT, W.WPARAM, W.LPARAM)
u.DefWindowProcW.argtypes, u.DefWindowProcW.restype = [W.HWND, W.UINT, W.WPARAM, W.LPARAM], ctypes.c_ssize_t
u.CreateWindowExW.argtypes = [W.DWORD, W.LPCWSTR, W.LPCWSTR, W.DWORD] + [ctypes.c_int] * 4 + [W.HWND, W.HMENU,
                                                                                             W.HINSTANCE, W.LPVOID]
u.CreateWindowExW.restype = W.HWND
u.SetTimer.argtypes = [W.HWND, ctypes.c_size_t, W.UINT, ctypes.c_void_p]
u.DestroyWindow.argtypes = u.PostQuitMessage.argtypes = None
closes = []


class WNDCLASS(ctypes.Structure):
    _fields_ = [("style", W.UINT), ("proc", PROC), ("a", ctypes.c_int), ("b", ctypes.c_int), ("inst", W.HINSTANCE),
                ("icon", W.HICON), ("cur", W.HANDLE), ("bg", W.HBRUSH), ("menu", W.LPCWSTR), ("name", W.LPCWSTR)]


def proc(h, m, wp, lp):
    if m == 0x0010:  # WM_CLOSE
        closes.append(1)
        (HERE / "asked").write_text(str(len(closes)))
        if mode.get("refuse") and not (HERE / "answer").exists():
            return 0
    elif m == 0x0113:  # WM_TIMER
        if (HERE / "answer").exists() and closes or time.time() - T0 > mode.get("life", 90):
            u.DestroyWindow(W.HWND(h))
            return 0
    elif m == 0x0002 and int(h) == win:
        u.PostQuitMessage(0)
    return u.DefWindowProcW(h, m, wp, lp)


cb, inst = PROC(proc), k.GetModuleHandleW(None)
cls = mode.get("cls", "HubDummy")
remote = f"Mozilla_firefox_{mode['remote']}_RemoteWindow" if mode.get("remote") else ""  # Firefox's way to name its profile
for name in {cls, "Chrome_MessageWindow", remote} - {""}:
    u.RegisterClassW(ctypes.byref(WNDCLASS(0, cb, 0, 0, inst, None, None, None, None, name)))
win = 0
if mode.get("profile"):
    u.CreateWindowExW(0, "Chrome_MessageWindow", mode["profile"], 0, 0, 0, 0, 0, W.HWND(-3), None, inst, None)
if remote:
    u.CreateWindowExW(0, remote, None, 0, 0, 0, 0, 0, None, None, inst, None)  # top level, never shown
win = u.CreateWindowExW(0x08000080, cls, mode.get("title", "Dummy"), 0x00CF0000, 40, 40, 300, 200, None, None, inst, None)
if mode.get("shell"):
    u.SetPropW.argtypes = [W.HWND, W.LPCWSTR, W.HANDLE]
    u.SetPropW(win, "Overarch.App", os.getppid())
ctypes.WinDLL("dwmapi").DwmSetWindowAttribute(W.HWND(win), 13, ctypes.byref(ctypes.c_int(1)), 4)
u.ShowWindow(W.HWND(win), 4)  # shown without being made active
if mode.get("disabled"):
    u.EnableWindow(W.HWND(win), False)
u.SetTimer(W.HWND(win), 1, 200, None)
(HERE / "shown").write_text(str(win))
if mode.get("hang"):
    time.sleep(mode["hang"])
msg = W.MSG()
while u.GetMessageW(ctypes.byref(msg), None, 0, 0) > 0:
    u.DispatchMessageW(ctypes.byref(msg))
time.sleep(mode.get("linger", 0))
