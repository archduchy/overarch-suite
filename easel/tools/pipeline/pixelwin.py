"""pixelwin: maximize and restore that morph instead of blinking (Easel; ported from Overarch's winmotion.py, 2026-12-20).

Standard library only. pixelhub.py calls attach(hwnd) on the UI thread right after its own _install_chrome(), so the
chrome's WM_NCCALCSIZE subclass is already in place; this module subclasses on top of it and chains to it.

A size switch (the green light, a title-bar double-click, Win+Up/Down, the system menu: all WM_SYSCOMMAND
SC_MAXIMIZE / SC_RESTORE) does this:
  1. A picture of the app is taken (PrintWindow, PW_RENDERFULLCONTENT) and put on a *stage*: a click-eating, topmost,
     never-activated window with no surface of its own (WS_EX_NOREDIRECTIONBITMAP) that shows pictures through two
     DWM thumbnails. Then the real window is DWM-cloaked, so a stretched or old-size frame never reaches the screen.
  2. Windows resizes the window (the chained wndproc). The old picture warps from the old client rect to the new one
     on the hub's curve, cubic-bezier(.35,0,.15,1) over 440 ms.
  3. The page reports each drawn frame's device-pixel size (PAGE_JS -> win_frame). Once a frame matches the new
     client size, a picture of the new layout is taken two compositions later and fades in over the old one during
     the last 40 % of the clock, while the shape still moves.
  4. At the end the new picture sits on exactly the new client rect at scale 1, the UI thread uncloaks the real window
     under it, and two compositions later the stage goes.
Full screen (F11) goes the same way: see _fs_toggle. Minimize during a morph cancels it (the real window is shown, the stage goes at once). A second click during a morph
re-aims it from where the picture is now. Everything fails safe: any error means the plain behaviour (or the cloak
alone), and timer nets always uncloak the window. With Windows' "animation effects" off the switch is one frame.

PIXELWIN=0 turns it all off (the hub's old behaviour), PIXELWIN=cloak keeps the cloak without the stage. hidden=True is
the self-test mode: the window, the stage and the pictures are DWM-cloaked for their whole life and never activated.
"""
from __future__ import annotations

import collections
import json
import os
import threading
import time
import traceback

EASE_PTS = (0.35, 0.0, 0.15, 1.0)  # the hub's curve (pixelhub.py's page: cubic-bezier(.35,0,.15,1))
DUR_MS = 440.0          # the hub's morph clock
CROSS_FROM = 0.6        # the cross-over to the new layout starts at 60 % of the clock (the last 40 %)
CROSS_MIN = 0.25        # and lasts at least a quarter of the clock, even when the page is late
READY_FLUSHES = 2       # compositions between the page's matching frame and the new picture (Chromium's swap is in DWM)
HAND_FLUSHES = 2        # compositions between the uncloak and the stage going away
LATE_LIMIT_MS = 1200    # past the clock: no matching frame by then, the real window is shown anyway
HAND_LIMIT_MS = 500     # the UI thread did not take the hand-over in time: the stage goes anyway
REVEAL_TIMEOUT = 1.0    # s after the resize: the window is shown even if the page never reports a frame
WM_STAGE_END = 0x8000 + 0x5A  # WM_APP + 0x5A: the stage's morph has ended (wParam: seq) -> uncloak under it
WM_FULLSCREEN = 0x8000 + 0x5B  # full screen on or off
WM_FS_SHOWN = 0x8000 + 0x5C   # the window is on screen again: above the taskbar or not


# ---------------------------------------------------------------------------------------------- the curve (pure)
def bezier(x1: float, y1: float, x2: float, y2: float):
    """CSS cubic-bezier(x1, y1, x2, y2) as a function of progress 0..1 (Newton steps, bisection when they stall)."""
    def coord(t, a, b):
        return 3 * a * t * (1 - t) ** 2 + 3 * b * t * t * (1 - t) + t ** 3

    def slope(t, a, b):
        return 3 * a * (1 - t) ** 2 + 6 * (b - a) * t * (1 - t) + 3 * (1 - b) * t * t

    def f(x: float) -> float:
        if x <= 0:
            return 0.0
        if x >= 1:
            return 1.0
        t = x
        for _ in range(8):
            err = coord(t, x1, x2) - x
            if abs(err) < 1e-7:
                return coord(t, y1, y2)
            d = slope(t, x1, x2)
            if abs(d) < 1e-6:
                break
            t -= err / d
        lo, hi, t = 0.0, 1.0, x
        for _ in range(60):
            v = coord(t, x1, x2)
            if abs(v - x) < 1e-7:
                break
            lo, hi = (t, hi) if v < x else (lo, t)
            t = (lo + hi) / 2
        return coord(t, y1, y2)
    return f


EASE = bezier(*EASE_PTS)


def lerp_rect(r0, r1, e: float) -> tuple:
    """The rect at progress e (0..1) between r0 and r1, [left, top, right, bottom] in whole pixels; ends exactly on r1."""
    if e >= 1:
        return tuple(int(v) for v in r1)
    return tuple(int(round(a + (b - a) * e)) for a, b in zip(r0, r1))


def frame_plan(t_ms: float, dur: float, ready_at: float | None, have_new: bool, anim: bool = True) -> dict:
    """What the stage shows t_ms after the switch moved the window.
    e: progress of the shape (0..1); a: opacity of the new picture (0..1); done: the hand-over may start.
    ready_at: when the new picture was taken (ms on the same clock), None while the page has not drawn at the new size.
    have_new: False when that picture could not be taken (blank): the old one is held to the end, no cross-over.
    anim False (Windows' animation effects off): the old picture stays put until ready, then one frame."""
    if not anim:
        ready = ready_at is not None
        return {"e": 1.0 if ready else 0.0, "a": 1.0 if (ready and have_new) else 0.0, "done": ready}
    e = EASE(min(1.0, max(0.0, t_ms / dur))) if dur > 0 else 1.0
    if ready_at is None:
        return {"e": e, "a": 0.0, "done": False}
    if not have_new:
        return {"e": e, "a": 0.0, "done": t_ms >= dur}
    ts = max(CROSS_FROM * dur, ready_at)
    te = max(dur, ts + CROSS_MIN * dur)
    a = min(1.0, max(0.0, (t_ms - ts) / (te - ts)))
    return {"e": e, "a": a, "done": t_ms >= dur and a >= 1.0}


class Run:
    """The state of one switch (pure bookkeeping; the stage thread drives it). seq ties it to _W["seq"]."""

    def __init__(self, seq: int, r0, anim: bool = True, now: float | None = None):
        self.seq, self.r0, self.r1, self.anim = seq, tuple(r0), None, anim
        self.t_begin = time.perf_counter() if now is None else now
        self.t0 = None             # perf_counter at the move (the clock starts when the window has its new size)
        self.ready_seen = None     # perf_counter when the page's frame matched
        self.ready_flushes = 0     # compositions since then
        self.ready_at = None       # ms on the run's clock when the new picture was taken
        self.have_new = False
        self.phase = "hold"        # hold (stage up, window not moved yet) -> morph
        self.cur = tuple(r0)       # where the old picture is now
        self.a = 0.0
        self.snapping, self.snapped = False, None  # the new picture: being taken / (ok, info) once taken

    def moved(self, r1, now: float) -> None:
        self.r1, self.t0 = tuple(r1), now
        self.phase = "morph"

    def retarget(self, seq: int, r0_now, now: float) -> None:
        """A second click during the run: the picture goes on from where it is now, toward the next target."""
        self.seq, self.r0, self.cur, self.r1, self.t0, self.t_begin = seq, tuple(r0_now), tuple(r0_now), None, None, now
        self.ready_seen, self.ready_flushes, self.ready_at, self.have_new, self.a = None, 0, None, False, 0.0
        self.snapping, self.snapped = False, None
        self.phase = "hold"

    def ready(self, now: float) -> None:
        if self.ready_seen is None:
            self.ready_seen, self.ready_flushes = now, 0

    def wants_picture(self) -> bool:
        """The new picture is taken READY_FLUSHES compositions after the page's matching frame."""
        return self.ready_seen is not None and self.ready_at is None and self.ready_flushes >= READY_FLUSHES

    def step(self, now: float) -> dict:
        """One composition: the rect of the old picture, the opacity of the new one, and whether to hand over."""
        if self.phase != "morph" or self.t0 is None:
            stuck = (now - self.t_begin) * 1000 > DUR_MS + LATE_LIMIT_MS
            return {"rect": self.cur, "a": self.a, "done": False, "late": stuck}
        t = (now - self.t0) * 1000
        p = frame_plan(t, DUR_MS, self.ready_at, self.have_new, self.anim)
        self.cur, self.a = lerp_rect(self.r0, self.r1, p["e"]), p["a"]
        late = not p["done"] and t > DUR_MS + LATE_LIMIT_MS
        return {"rect": self.cur, "a": self.a, "done": p["done"], "late": late, "t": t, "e": p["e"]}


# ---------------------------------------------------------------------------------------------- Win32
def _api():
    """Private user32/gdi32/dwmapi handles with full signatures (never the shared windll ones: pywebview uses those)."""
    a = getattr(_api, "ns", None)
    if a is not None:
        return a
    import ctypes
    from ctypes import wintypes as W

    class NS:
        pass
    a = NS()
    vp = ctypes.c_void_p
    a.ctypes, a.W = ctypes, W
    a.WNDPROC = ctypes.WINFUNCTYPE(ctypes.c_ssize_t, W.HWND, W.UINT, W.WPARAM, W.LPARAM)
    a.ENUMPROC = ctypes.WINFUNCTYPE(W.BOOL, W.HWND, W.LPARAM)

    class WNDCLASSW(ctypes.Structure):
        _fields_ = [("style", W.UINT), ("lpfnWndProc", a.WNDPROC), ("cbClsExtra", ctypes.c_int), ("cbWndExtra", ctypes.c_int),
                    ("hInstance", vp), ("hIcon", vp), ("hCursor", vp), ("hbrBackground", vp),
                    ("lpszMenuName", W.LPCWSTR), ("lpszClassName", W.LPCWSTR)]

    class TNP(ctypes.Structure):  # DWM_THUMBNAIL_PROPERTIES: #include <pshpack1.h> in dwmapi.h, 45 bytes
        _pack_ = 1
        _fields_ = [("dwFlags", W.DWORD), ("rcDestination", W.RECT), ("rcSource", W.RECT), ("opacity", ctypes.c_ubyte),
                    ("fVisible", W.BOOL), ("fSourceClientAreaOnly", W.BOOL)]

    class BMIH(ctypes.Structure):
        _fields_ = [("biSize", W.DWORD), ("biWidth", W.LONG), ("biHeight", W.LONG), ("biPlanes", W.WORD), ("biBitCount", W.WORD),
                    ("biCompression", W.DWORD), ("biSizeImage", W.DWORD), ("biXPelsPerMeter", W.LONG), ("biYPelsPerMeter", W.LONG),
                    ("biClrUsed", W.DWORD), ("biClrImportant", W.DWORD)]

    class PAINTSTRUCT(ctypes.Structure):
        _fields_ = [("hdc", vp), ("fErase", W.BOOL), ("rcPaint", W.RECT), ("fRestore", W.BOOL), ("fIncUpdate", W.BOOL),
                    ("rgbReserved", ctypes.c_byte * 32)]

    class ANIMATIONINFO(ctypes.Structure):
        _fields_ = [("cbSize", W.UINT), ("iMinAnimate", ctypes.c_int)]

    class WINDOWPOS(ctypes.Structure):
        _fields_ = [("hwnd", W.HWND), ("after", W.HWND), ("x", ctypes.c_int), ("y", ctypes.c_int),
                    ("cx", ctypes.c_int), ("cy", ctypes.c_int), ("flags", W.UINT)]

    class WINDOWPLACEMENT(ctypes.Structure):
        _fields_ = [("length", W.UINT), ("flags", W.UINT), ("showCmd", W.UINT), ("ptMin", W.POINT), ("ptMax", W.POINT),
                    ("rcNormal", W.RECT)]

    class MONITORINFO(ctypes.Structure):
        _fields_ = [("cbSize", W.DWORD), ("rcMonitor", W.RECT), ("rcWork", W.RECT), ("dwFlags", W.DWORD)]

    a.WNDCLASSW, a.TNP, a.BMIH, a.PAINTSTRUCT, a.ANIMATIONINFO = WNDCLASSW, TNP, BMIH, PAINTSTRUCT, ANIMATIONINFO
    a.WINDOWPOS, a.WINDOWPLACEMENT, a.MONITORINFO = WINDOWPOS, WINDOWPLACEMENT, MONITORINFO
    u = ctypes.WinDLL("user32", use_last_error=True)
    g = ctypes.WinDLL("gdi32")
    d = ctypes.WinDLL("dwmapi")
    k = ctypes.WinDLL("kernel32")
    sigs = [
        (u, "DefWindowProcW", [W.HWND, W.UINT, W.WPARAM, W.LPARAM], ctypes.c_ssize_t),
        (u, "CallWindowProcW", [vp, W.HWND, W.UINT, W.WPARAM, W.LPARAM], ctypes.c_ssize_t),
        (u, "GetWindowLongPtrW", [W.HWND, ctypes.c_int], ctypes.c_ssize_t),
        (u, "SetWindowLongPtrW", [W.HWND, ctypes.c_int, vp], vp),
        (u, "CreateWindowExW", [W.DWORD, W.LPCWSTR, W.LPCWSTR, W.DWORD, ctypes.c_int, ctypes.c_int, ctypes.c_int, ctypes.c_int, W.HWND, vp, vp, vp], W.HWND),
        (u, "RegisterClassW", [ctypes.POINTER(WNDCLASSW)], W.ATOM),
        (u, "SetWindowPos", [W.HWND, W.HWND, ctypes.c_int, ctypes.c_int, ctypes.c_int, ctypes.c_int, W.UINT], W.BOOL),
        (u, "ShowWindow", [W.HWND, ctypes.c_int], W.BOOL),
        (u, "IsZoomed", [W.HWND], W.BOOL),
        (u, "IsIconic", [W.HWND], W.BOOL),
        (u, "IsWindowVisible", [W.HWND], W.BOOL),
        (u, "PostMessageW", [W.HWND, W.UINT, W.WPARAM, W.LPARAM], W.BOOL),
        (u, "PrintWindow", [W.HWND, vp, W.UINT], W.BOOL),
        (u, "GetDC", [W.HWND], vp),
        (u, "ReleaseDC", [W.HWND, vp], ctypes.c_int),
        (u, "BeginPaint", [W.HWND, ctypes.POINTER(PAINTSTRUCT)], vp),
        (u, "EndPaint", [W.HWND, ctypes.POINTER(PAINTSTRUCT)], W.BOOL),
        (u, "RedrawWindow", [W.HWND, vp, vp, W.UINT], W.BOOL),
        (u, "SetLayeredWindowAttributes", [W.HWND, W.DWORD, ctypes.c_ubyte, W.DWORD], W.BOOL),
        (u, "GetClientRect", [W.HWND, ctypes.POINTER(W.RECT)], W.BOOL),
        (u, "GetWindowRect", [W.HWND, ctypes.POINTER(W.RECT)], W.BOOL),
        (u, "ClientToScreen", [W.HWND, ctypes.POINTER(W.POINT)], W.BOOL),
        (u, "GetSystemMetrics", [ctypes.c_int], ctypes.c_int),
        (u, "SystemParametersInfoW", [W.UINT, W.UINT, vp, W.UINT], W.BOOL),
        (u, "PeekMessageW", [ctypes.POINTER(W.MSG), W.HWND, W.UINT, W.UINT, W.UINT], W.BOOL),
        (u, "GetMessageW", [ctypes.POINTER(W.MSG), W.HWND, W.UINT, W.UINT], W.BOOL),
        (u, "TranslateMessage", [ctypes.POINTER(W.MSG)], W.BOOL),
        (u, "DispatchMessageW", [ctypes.POINTER(W.MSG)], ctypes.c_ssize_t),
        (u, "PostThreadMessageW", [W.DWORD, W.UINT, W.WPARAM, W.LPARAM], W.BOOL),
        (u, "SendMessageW", [W.HWND, W.UINT, W.WPARAM, W.LPARAM], ctypes.c_ssize_t),
        (u, "SetWindowRgn", [W.HWND, vp, W.BOOL], ctypes.c_int),
        (u, "MonitorFromWindow", [W.HWND, W.DWORD], vp),
        (u, "MonitorFromRect", [ctypes.POINTER(W.RECT), W.DWORD], vp),
        (u, "GetMonitorInfoW", [vp, ctypes.POINTER(MONITORINFO)], W.BOOL),
        (u, "GetWindowPlacement", [W.HWND, ctypes.POINTER(WINDOWPLACEMENT)], W.BOOL),
        (u, "SetWindowPlacement", [W.HWND, ctypes.POINTER(WINDOWPLACEMENT)], W.BOOL),
        (u, "SetWinEventHook", [W.DWORD, W.DWORD, vp, vp, W.DWORD, W.DWORD, W.UINT], vp),
        (u, "UnhookWinEvent", [vp], W.BOOL),
        (u, "GetAncestor", [W.HWND, W.UINT], W.HWND),
        (u, "EnumWindows", [a.ENUMPROC, W.LPARAM], W.BOOL),
        (u, "GetWindowThreadProcessId", [W.HWND, ctypes.POINTER(W.DWORD)], W.DWORD),
        (u, "GetClassNameW", [W.HWND, W.LPWSTR, ctypes.c_int], ctypes.c_int),
        (g, "CreateRectRgn", [ctypes.c_int, ctypes.c_int, ctypes.c_int, ctypes.c_int], vp),
        (g, "CreateCompatibleDC", [vp], vp),
        (g, "CreateDIBSection", [vp, vp, W.UINT, ctypes.POINTER(vp), vp, W.DWORD], vp),
        (g, "SelectObject", [vp, vp], vp),
        (g, "DeleteObject", [vp], W.BOOL),
        (g, "DeleteDC", [vp], W.BOOL),
        (g, "BitBlt", [vp, ctypes.c_int, ctypes.c_int, ctypes.c_int, ctypes.c_int, vp, ctypes.c_int, ctypes.c_int, W.DWORD], W.BOOL),
        (g, "GetStockObject", [ctypes.c_int], vp),
        (g, "GetDeviceCaps", [vp, ctypes.c_int], ctypes.c_int),
        (d, "DwmSetWindowAttribute", [W.HWND, W.DWORD, vp, W.DWORD], ctypes.c_long),
        (d, "DwmGetWindowAttribute", [W.HWND, W.DWORD, vp, W.DWORD], ctypes.c_long),
        (d, "DwmRegisterThumbnail", [W.HWND, W.HWND, ctypes.POINTER(vp)], ctypes.c_long),
        (d, "DwmUpdateThumbnailProperties", [vp, ctypes.POINTER(TNP)], ctypes.c_long),
        (d, "DwmFlush", [], ctypes.c_long),
        (k, "GetCurrentThreadId", [], W.DWORD),
        (k, "GetCurrentProcessId", [], W.DWORD),
        (k, "GetModuleHandleW", [W.LPCWSTR], vp),
    ]
    for lib, name, args, res in sigs:
        f = getattr(lib, name)
        f.argtypes, f.restype = args, res
    a.dpi = None
    try:  # Windows 10 1607+: the monitors' own DPI (the process itself is only system-DPI-aware)
        sh = ctypes.WinDLL("shcore")
        sh.GetDpiForMonitor.argtypes, sh.GetDpiForMonitor.restype = [vp, ctypes.c_int, ctypes.POINTER(W.UINT), ctypes.POINTER(W.UINT)], ctypes.c_long
        u.GetDpiForSystem.argtypes, u.GetDpiForSystem.restype = [], W.UINT
        u.SetThreadDpiAwarenessContext.argtypes, u.SetThreadDpiAwarenessContext.restype = [vp], vp
        a.dpi = sh
    except (OSError, AttributeError):
        pass
    a.u, a.g, a.d, a.k = u, g, d, k
    _api.ns = a
    return a


def mode() -> str:
    """'stage' (the morph), 'cloak' (PIXELWIN=cloak: the cloak alone, no picture) or 'off' (PIXELWIN=0: as before)."""
    v = os.environ.get("PIXELWIN", "1").strip().lower()
    return "off" if v in ("0", "off", "no") else "cloak" if v == "cloak" else "stage"


def enabled() -> bool:
    return mode() != "off"


def anim_settings() -> dict:
    """Windows' own switches: client-area animations (SPI_GETCLIENTAREAANIMATION, Settings > Accessibility > Visual
    effects > Animation effects) and the minimize/restore animation. Off: the switch is one frame (still no hole)."""
    try:
        a = _api()
        ca = a.W.BOOL(1)
        a.u.SystemParametersInfoW(0x1042, 0, a.ctypes.byref(ca), 0)
        ai = a.ANIMATIONINFO()
        ai.cbSize = a.ctypes.sizeof(ai)
        a.u.SystemParametersInfoW(0x0048, ai.cbSize, a.ctypes.byref(ai), 0)
        out = {"clientArea": bool(ca.value), "minimize": bool(ai.iMinAnimate)}
    except Exception:  # noqa: BLE001
        out = {"clientArea": True, "minimize": True}
    if _W.get("animOff") or _W.get("reduced") or os.environ.get("PIXELWIN_ANIM") == "0":  # the self-test's "animations off" round
        out["clientArea"] = False
    return out


def union_rect(a, b) -> tuple | None:
    """The smallest rect (left, top, right, bottom) holding both (either may be None)."""
    if not a:
        return tuple(b) if b else None
    if not b:
        return tuple(a)
    return (min(a[0], b[0]), min(a[1], b[1]), max(a[2], b[2]), max(a[3], b[3]))


def dpi_path(system: int, monitors) -> str:
    """pywebview is only system-DPI-aware, so on a monitor whose scaling differs from the system's the pictures would be
    mis-sized; then the cloak alone. 'stage', or 'cloak: ...' with the reason."""
    ms = [int(m) for m in (monitors or []) if m]
    if not system or not ms:
        return "stage"
    other = sorted({m for m in ms if m != int(system)})
    return "stage" if not other else f"cloak: mixed dpi (system {int(system)}, monitor {', '.join(map(str, other))})"


def monitor_dpis(h: int, rects=()) -> dict:
    """The system DPI and the effective DPI of the window's monitor and of the monitors of rects (screen pixels), read on
    a per-monitor-aware thread context that is put back right after."""
    a = _api()
    c = a.ctypes
    if a.dpi is None:
        return {"system": 0, "monitors": []}
    mons = [a.u.MonitorFromWindow(h, 2)]
    for r in rects:
        if r:
            rc = a.W.RECT(*[int(x) for x in r])
            mons.append(a.u.MonitorFromRect(c.byref(rc), 2))
    system = int(a.u.GetDpiForSystem())
    out = []
    old = a.u.SetThreadDpiAwarenessContext(c.c_void_p(-4 & ((1 << (8 * c.sizeof(c.c_void_p))) - 1)))  # PER_MONITOR_AWARE_V2
    try:
        for m in dict.fromkeys(x for x in mons if x):
            x, y = a.W.UINT(0), a.W.UINT(0)
            if a.dpi.GetDpiForMonitor(m, 0, c.byref(x), c.byref(y)) == 0:  # MDT_EFFECTIVE_DPI
                out.append(int(x.value))
    finally:
        if old:
            a.u.SetThreadDpiAwarenessContext(old)
    return {"system": system, "monitors": out}


def client_rect(h: int) -> tuple | None:
    """The window's client area in screen pixels (left, top, right, bottom): the area the pictures cover."""
    a = _api()
    rc, pt = a.W.RECT(), a.W.POINT(0, 0)
    if not (a.u.GetClientRect(h, a.ctypes.byref(rc)) and a.u.ClientToScreen(h, a.ctypes.byref(pt))):
        return None
    return (pt.x, pt.y, pt.x + rc.right - rc.left, pt.y + rc.bottom - rc.top)


def _client_size(h: int) -> tuple:
    a = _api()
    rc = a.W.RECT()
    a.u.GetClientRect(h, a.ctypes.byref(rc))
    return rc.right - rc.left, rc.bottom - rc.top


def _window_rect(h: int) -> list:
    a = _api()
    rc = a.W.RECT()
    a.u.GetWindowRect(h, a.ctypes.byref(rc))
    return [rc.left, rc.top, rc.right, rc.bottom]


class Picture:
    """A top-down 32-bit DIB section holding a picture."""

    def __init__(self, bmp, bits, w: int, h: int):
        self.bmp, self.bits, self.w, self.h = bmp, bits, w, h

    def stats(self, rect=None) -> dict:
        """64 pixels on a grid (inside rect, picture pixels): blank when they are all one colour (black, or nothing)."""
        a = _api()
        x0, y0, x1, y1 = rect or (0, 0, self.w, self.h)
        x0, y0, x1, y1 = max(0, x0), max(0, y0), min(self.w, x1), min(self.h, y1)
        if x1 <= x0 or y1 <= y0:
            return {"distinct": 0, "black": 0, "blank": True}
        px = (a.ctypes.c_uint32 * (self.w * self.h)).from_address(self.bits)
        vals = [px[(y0 + min(y1 - y0 - 1, int((j + .5) * (y1 - y0) / 8))) * self.w + x0 + min(x1 - x0 - 1, int((i + .5) * (x1 - x0) / 8))] & 0xFFFFFF
                for j in range(8) for i in range(8)]
        return {"distinct": len(set(vals)), "black": sum(1 for v in vals if v == 0), "blank": len(set(vals)) <= 1}

    def free(self) -> None:
        if self.bmp:
            _api().g.DeleteObject(self.bmp)
            self.bmp = None


def snapshot(h: int, client: bool = True, size=None) -> tuple:
    """A picture of window h (its client area, or the whole window) and how long it took (ms). Called on the UI
    thread before a switch (PrintWindow may send the window a message, so it never runs while that thread waits)."""
    a = _api()
    c = a.ctypes
    if size is None:
        rc = a.W.RECT()
        if not a.u.GetClientRect(h, c.byref(rc)) or rc.right <= 0 or rc.bottom <= 0:
            return None, 0.0
        size = (rc.right, rc.bottom)
    w, hh = size
    sdc = a.u.GetDC(None)
    mdc = a.g.CreateCompatibleDC(sdc)
    bi = a.BMIH()
    bi.biSize, bi.biWidth, bi.biHeight, bi.biPlanes, bi.biBitCount = c.sizeof(a.BMIH), w, -hh, 1, 32
    bits = c.c_void_p()
    bmp = a.g.CreateDIBSection(sdc, c.byref(bi), 0, c.byref(bits), None, 0)
    t = time.perf_counter()
    ok = False
    if bmp:
        old = a.g.SelectObject(mdc, bmp)
        ok = bool(a.u.PrintWindow(h, mdc, 3 if client else 2))  # PW_CLIENTONLY | PW_RENDERFULLCONTENT
        a.g.SelectObject(mdc, old)
    ms = (time.perf_counter() - t) * 1000
    a.g.DeleteDC(mdc)
    a.u.ReleaseDC(None, sdc)
    if not ok:
        if bmp:
            a.g.DeleteObject(bmp)
        return None, ms
    return Picture(bmp, bits.value, w, hh), ms


class Stage:
    """The stage thread: owns the stage window S, the two picture windows and their thumbnails, and runs the morph.
    on_end(seq): called on the stage thread when the hand-over picture covers the new rect at scale 1; it posts
    WM_STAGE_END to the app's UI thread, which uncloaks the window and calls handed(seq).
    reveal(seq, why): show the real window now; called when the hand-over is not taken in time, so a busy UI thread
    never leaves the app invisible after the stage has gone.
    One thread owns the run's state: the stage thread changes it inside self.lock (an RLock), and a click during a run
    is re-aimed through _call, between two compositions."""

    WM_CALL = 0x8000 + 0x61

    def __init__(self, hidden: bool, on_end, reveal=None):
        self.hidden, self.on_end, self.reveal = hidden, on_end, reveal
        self.lock = threading.RLock()
        self._cl = threading.Lock()   # a _call's box: started on the stage thread / given up by its caller
        self.cover = None             # the rect the stage covers and takes clicks on (old and new rects of the run)
        self.calls: collections.deque = collections.deque()
        self.run: Run | None = None
        self.app = 0
        self.tid = 0
        self.ok = False
        self.error = ""
        self.S = self.P_old = self.P_new = 0
        self.T_old = self.T_new = None
        self.pics: dict = {}          # picture window -> [mem DC, Picture]
        self.shown = False            # the stage shows a picture of the app (logical, also in hidden mode)
        self.vs = (0, 0, 0, 0)
        self.log: collections.deque = collections.deque(maxlen=48)   # one entry per finished run
        self.cur: dict | None = None  # the log entry of the run in progress
        self.hand = None              # (seq, perf_counter) once on_end was called
        self.handed_at = None         # perf_counter when the UI thread uncloaked
        self.hand_flushes = 0
        self.check_pixels = hidden    # the self-test reads the stage's own picture back at the hand-over
        self.started = threading.Event()
        self._keep: list = []
        threading.Thread(target=self._thread, name="arthub-stage", daemon=True).start()
        self.started.wait(3)

    # ---- the stage thread
    def _thread(self):
        a = _api()
        c = a.ctypes
        try:
            self.tid = a.k.GetCurrentThreadId()
            hinst = a.k.GetModuleHandleW(None)

            def stage_proc(h, msg, wp, lp):
                # Clicks on the stage are taken and dropped: the app is cloaked under it, so a click-through stage
                # would let a second click fall onto whatever window lies under the hub. The stage's window region is
                # the run's old and new rects, so nothing else on screen is covered.
                if msg == 0x0084:  # WM_NCHITTEST
                    return 1       # HTCLIENT
                if msg == 0x0021:  # WM_MOUSEACTIVATE
                    return 4       # MA_NOACTIVATEANDEAT
                if msg == 0x0020:  # WM_SETCURSOR: the arrow, never a busy or resize cursor from below
                    return 1
                return a.u.DefWindowProcW(h, msg, wp, lp)

            def pic_proc(h, msg, wp, lp):
                if msg == 0x000F:  # WM_PAINT: the picture, 1:1
                    ps = a.PAINTSTRUCT()
                    hdc = a.u.BeginPaint(h, c.byref(ps))
                    p = self.pics.get(int(h or 0))
                    if hdc and p and p[1]:
                        a.g.BitBlt(hdc, 0, 0, p[1].w, p[1].h, p[0], 0, 0, 0x00CC0020)  # SRCCOPY
                    a.u.EndPaint(h, c.byref(ps))
                    return 0
                if msg == 0x0014:  # WM_ERASEBKGND: never a background colour under the picture
                    return 1
                if msg == 0x0021:
                    return 3
                return a.u.DefWindowProcW(h, msg, wp, lp)

            sp, pp = a.WNDPROC(stage_proc), a.WNDPROC(pic_proc)
            self._keep += [sp, pp]
            for name, proc in (("ArtHubStage", sp), ("ArtHubStagePic", pp)):
                wc = a.WNDCLASSW()
                wc.lpfnWndProc, wc.hInstance, wc.lpszClassName = proc, hinst, name
                a.u.RegisterClassW(c.byref(wc))
            self.vs = vx, vy, _, _ = self._vscreen()
            vw, vh = self.vs[2] - vx, self.vs[3] - vy
            # S: no surface (only its thumbnails are seen), topmost, never active, no taskbar button. It takes the
            # clicks on its region (the app's rects) while up; the hidden self-test's stage stays click-through.
            ex = 0x00200000 | 0x80000 | 0x80 | 0x08000000 | 0x8 | (0x20 if self.hidden else 0)
            self.S = a.u.CreateWindowExW(ex, "ArtHubStage", "Easel stage", 0x80000000, vx, vy, vw, vh, None, None, hinst, None)
            if not self.S:
                raise OSError("stage window not created")
            pics = []
            for _ in range(2):
                # Cloaked for life in every mode, and ON the virtual screen: DWM draws a thumbnail of a cloaked window,
                # but a source parked off the screen gave a black thumbnail (Overarch, 2026-12-20).
                h = a.u.CreateWindowExW(0x80 | 0x08000000 | 0x20, "ArtHubStagePic", "Easel picture", 0x80000000 | 0x08000000,
                                        vx, vy, 1, 1, None, None, hinst, None)
                if not h:
                    raise OSError("picture window not created")
                self.pics[int(h)] = [a.g.CreateCompatibleDC(None), None]
                pics.append(h)
            self.P_old, self.P_new = pics
            for h in (self.S, *pics):
                if self.hidden or h != self.S:  # pictures always; the stage too in the self-test: before the first show, for life
                    if a.d.DwmSetWindowAttribute(h, 13, c.byref(c.c_int(1)), 4) != 0:
                        raise OSError("cloak refused")
                a.d.DwmSetWindowAttribute(h, 3, c.byref(c.c_int(1)), 4)  # no DWM show/hide animation of our own windows
            a.u.SetLayeredWindowAttributes(self.S, 0, 255, 2)  # LWA_ALPHA: a layered window shows only once this is set
            for h in pics:  # shown (a thumbnail needs a visible source), cloaked
                a.u.SetWindowPos(h, None, 0, 0, 0, 0, 0x0001 | 0x0002 | 0x0004 | 0x0010 | 0x0040)
            ths = []
            for src in pics:  # registered in this order: the second draws on top
                th = c.c_void_p()
                hr = a.d.DwmRegisterThumbnail(self.S, src, c.byref(th))
                if hr != 0:
                    raise OSError(f"DwmRegisterThumbnail {hr & 0xFFFFFFFF:#x}")
                ths.append(th)
            self.T_old, self.T_new = ths
            self._thumb(self.T_old, None, 0)
            self._thumb(self.T_new, None, 0)
            self.ok = True
        except Exception as exc:  # noqa: BLE001
            self.error = f"{type(exc).__name__}: {exc}"
        finally:
            self.started.set()
        msg = a.W.MSG()
        while True:
            try:
                if not self._loop_once(a, c, msg):
                    return
            except Exception as exc:  # noqa: BLE001  the thread lives on; a run in progress ends with the real window shown
                self.error = f"loop: {type(exc).__name__}: {exc}"
                try:
                    self._abort("error")
                except Exception:  # noqa: BLE001
                    pass

    @staticmethod
    def _vscreen() -> tuple:
        a = _api()
        vx, vy = a.u.GetSystemMetrics(76), a.u.GetSystemMetrics(77)
        return (vx, vy, vx + a.u.GetSystemMetrics(78), vy + a.u.GetSystemMetrics(79))

    def _set_cover(self, rect) -> None:
        """Stage thread: the stage's window region (what it shows and takes clicks on) becomes rect (screen pixels)."""
        if not rect or rect == self.cover:
            return
        a = _api()
        vx, vy = self.vs[0], self.vs[1]
        rg = a.g.CreateRectRgn(int(rect[0] - vx), int(rect[1] - vy), int(rect[2] - vx), int(rect[3] - vy))
        if rg and a.u.SetWindowRgn(self.S, rg, True):  # the system owns rg from here
            self.cover = tuple(rect)
            if self.cur is not None:
                cx, cy = int((rect[0] + rect[2]) / 2 - vx), int((rect[1] + rect[3]) / 2 - vy)
                self.cur["input"] = {"cover": list(rect), "hit": int(a.u.SendMessageW(self.S, 0x0084, 0, ((cy & 0xFFFF) << 16) | (cx & 0xFFFF))),
                                     "eats": int(a.u.SendMessageW(self.S, 0x0021, 0, 0)) == 4,
                                     "clickThrough": bool(a.u.GetWindowLongPtrW(self.S, -20) & 0x20)}
        elif rg:
            a.g.DeleteObject(rg)

    def _loop_once(self, a, c, msg) -> bool:
        if self.run is not None or self.hand is not None:
            while a.u.PeekMessageW(c.byref(msg), None, 0, 0, 1):  # PM_REMOVE
                if msg.message == 0x0012:
                    return False
                self._dispatch(msg)
            self._drain()
            try:
                self._frame()
            except Exception as exc:  # noqa: BLE001  never leave a stage on screen
                self.error = f"frame: {type(exc).__name__}: {exc}"
                self._abort("error")
            return True
        r = a.u.GetMessageW(c.byref(msg), None, 0, 0)
        if r <= 0:
            return False
        self._dispatch(msg)
        self._drain()
        return True

    def _dispatch(self, msg):
        a = _api()
        if msg.hWnd or msg.message != self.WM_CALL:
            a.u.TranslateMessage(a.ctypes.byref(msg))
            a.u.DispatchMessageW(a.ctypes.byref(msg))

    def _drain(self):
        while self.calls:
            fn, ev, box = self.calls.popleft()
            with self._cl:
                gone = box.get("gone")
                box["started"] = True
            if gone:  # the caller gave up waiting: never run it late (it would act on a newer state)
                ev.set()
                continue
            try:
                box["v"] = fn()
            except Exception as exc:  # noqa: BLE001
                box["e"] = exc
            ev.set()

    def _call(self, fn, timeout: float = 0.25):
        """Run fn on the stage thread, between two compositions, and wait for it. On a timeout it never runs."""
        ev, box = threading.Event(), {}
        self.calls.append((fn, ev, box))
        _api().u.PostThreadMessageW(self.tid, self.WM_CALL, 0, 0)
        if not ev.wait(timeout):
            with self._cl:
                started = box.get("started")
                if not started:
                    box["gone"] = True
            if not started:
                raise TimeoutError("stage thread busy")
            ev.wait()  # already running on the stage thread: it ends within a composition
        if "e" in box:
            raise box["e"]
        return box.get("v")

    def _wake(self):
        if self.tid:
            _api().u.PostThreadMessageW(self.tid, self.WM_CALL, 0, 0)

    def _thumb(self, th, rect, opacity: float):
        """Show a thumbnail on screen rect (screen pixels) at opacity 0..255, or hide it (rect None or opacity 0)."""
        a = _api()
        p = a.TNP()
        p.dwFlags = 0x1 | 0x4 | 0x8 | 0x10  # RECTDESTINATION | OPACITY | VISIBLE | SOURCECLIENTAREAONLY
        p.fSourceClientAreaOnly = 1
        op = max(0, min(255, int(round(opacity))))
        if rect is None or op <= 0:
            p.fVisible, p.rcDestination = 0, a.W.RECT(0, 0, 1, 1)
        else:
            vx, vy = self.vs[0], self.vs[1]
            p.rcDestination = a.W.RECT(rect[0] - vx, rect[1] - vy, rect[2] - vx, rect[3] - vy)
            p.opacity, p.fVisible = op, 1
        return a.d.DwmUpdateThumbnailProperties(th, a.ctypes.byref(p))

    def _set_pic(self, win, pic: Picture | None, at=None):
        """Put a picture into a picture window (stage thread) and paint it now. at: the screen rect it was taken from.
        The (cloaked) picture window is parked exactly there: DWM leaves the part of a source window that lies off every
        monitor black in its thumbnail (Art Hub 2026-12-20: parked at the virtual screen's corner, the bottom-left
        1920 x 312 of a maximized picture was off the 1080-high left monitor and showed black). The app's own rect is
        on screen wherever the app is."""
        a = _api()
        slot = self.pics[int(win)]
        if slot[1] is not None and slot[1] is not pic:
            a.g.SelectObject(slot[0], a.g.GetStockObject(21))  # DEFAULT_BITMAP: unselect before freeing
            slot[1].free()
        slot[1] = pic
        if pic is None:
            a.u.SetWindowPos(win, None, 0, 0, 1, 1, 0x0002 | 0x0004 | 0x0010)
            return
        a.g.SelectObject(slot[0], pic.bmp)
        self._park(win, pic, at)
        a.u.RedrawWindow(win, None, None, 0x0001 | 0x0100)  # RDW_INVALIDATE | RDW_UPDATENOW

    @staticmethod
    def _park(win, pic: Picture, at=None) -> None:
        """Size a picture window to its picture and move it onto rect at (screen pixels) when given."""
        a = _api()
        if at:
            a.u.SetWindowPos(win, None, int(at[0]), int(at[1]), pic.w, pic.h, 0x0004 | 0x0010)  # NOZORDER | NOACTIVATE
        else:
            a.u.SetWindowPos(win, None, 0, 0, pic.w, pic.h, 0x0002 | 0x0004 | 0x0010)  # NOMOVE | NOZORDER | NOACTIVATE

    def _show(self, on: bool):
        a = _api()
        if on:
            x0, y0, x1, y1 = self.vs
            # HWND_TOPMOST; SHOWWINDOW | NOACTIVATE | NOOWNERZORDER
            a.u.SetWindowPos(self.S, -1, x0, y0, x1 - x0, y1 - y0, 0x0040 | 0x0010 | 0x0200)
        else:
            a.u.SetWindowPos(self.S, None, 0, 0, 0, 0, 0x0080 | 0x0001 | 0x0002 | 0x0004 | 0x0010)  # HIDEWINDOW
        self.shown = on

    def _ev(self, name: str, **kw):
        if self.cur is not None:
            self.cur["ev"].append([name, round(time.time() * 1000, 1), *([kw] if kw else [])])

    def _readback(self, rect, src: Picture | None = None) -> dict:
        """The self-test's proof that the stage shows the hand-over picture on exactly rect: PrintWindow
        (PW_RENDERFULLCONTENT) of the stage returns its thumbnails, also while cloaked. On a 16 x 16 grid the read-back
        must equal the picture itself, pixel for pixel (scale 1), and hold no black the picture does not have: a picture
        that is off-centre, stretched or partly missing (nothing under a thumbnail reads as black) fails."""
        x0, y0, x1, y1 = self.vs
        pic, ms = snapshot(self.S, client=False, size=(x1 - x0, y1 - y0))
        if pic is None:
            return {"ok": False}
        try:
            a = _api()
            r = (rect[0] - x0, rect[1] - y0, rect[2] - x0, rect[3] - y0)
            st = pic.stats(r)
            st["ms"] = round(ms, 1)
            n, rw, rh = 16, r[2] - r[0], r[3] - r[1]
            rx0, ry0 = max(0, r[0]), max(0, r[1])
            back = (a.ctypes.c_uint32 * (pic.w * pic.h)).from_address(pic.bits)
            pts = [(min(rw - 1, int((i + .5) * rw / n)), min(rh - 1, int((j + .5) * rh / n))) for j in range(n) for i in range(n)]
            rb = [back[(ry0 + y) * pic.w + rx0 + x] & 0xFFFFFF if (0 <= ry0 + y < pic.h and 0 <= rx0 + x < pic.w) else 0 for x, y in pts]
            st["grid"] = n * n
            st["blackBack"] = sum(1 for v in rb if v == 0)
            if src is not None and src.bmp and (src.w, src.h) == (rw, rh):
                sp = (a.ctypes.c_uint32 * (src.w * src.h)).from_address(src.bits)
                sv = [sp[y * src.w + x] & 0xFFFFFF for x, y in pts]
                st["blackPicture"] = sum(1 for v in sv if v == 0)
                st["match"] = round(sum(1 for p, q in zip(rb, sv) if p == q) / len(pts), 3)
                st["ok"] = not st["blank"] and st["blackBack"] <= st["blackPicture"] and st["match"] >= 0.9
            else:
                st["ok"] = not st["blank"] and st["blackBack"] == 0
            return st
        finally:
            pic.free()

    def _frame(self):
        """One composition of a run, then DwmFlush (the pace is the display's own: no sleeps)."""
        t0 = time.perf_counter()
        with self.lock:
            flush = self._frame_locked(t0)
            cur = self.cur if (self.run is not None and self.run.phase == "morph") else None
        t1 = time.perf_counter()
        if flush:
            _api().d.DwmFlush()
        if cur is not None:  # the pace breakdown: our own code against the wait for the composition
            cur.setdefault("steps", []).append([round((t1 - t0) * 1000, 3), round((time.perf_counter() - t1) * 1000, 3)])

    def _frame_locked(self, now: float) -> bool:
        a = _api()
        if self.hand is not None:  # waiting for the uncloak, then HAND_FLUSHES compositions, then the stage goes
            seq, since = self.hand
            if self.handed_at is not None:
                self.hand_flushes += 1
                if self.hand_flushes > HAND_FLUSHES:
                    self._finish("handed")
                    return False
            elif (now - since) * 1000 > HAND_LIMIT_MS:
                # the UI thread did not take the hand-over (busy): the real window is shown before the picture goes
                self._reveal(seq, "hand-timeout")
                self._finish("hand-timeout")
                return False
            return True
        r = self.run
        if r is None:
            return False
        if r.wants_picture() and not r.snapping:
            r.snapping = True  # taken on a helper thread, so the morph keeps every composition (PrintWindow: 5-30 ms)
            threading.Thread(target=self._snap_new, args=(r,), name="arthub-stage-snap", daemon=True).start()
        done = r.snapped
        if done is not None and r.ready_at is None and self.run is r:
            ok, info = done
            r.ready_at = ((now - r.t0) * 1000) if r.t0 is not None else 0.0
            r.have_new = ok
            self._ev("newPicture", **info)
        st = r.step(now)
        if r.ready_seen is not None and r.ready_at is None:
            r.ready_flushes += 1
        if r.phase == "morph":
            if r.r1:  # the stage covers (and takes clicks on) the old and the new rect
                self._set_cover(union_rect(self.cover, r.r1))
            self._thumb(self.T_old, st["rect"], 255)
            self._thumb(self.T_new, st["rect"] if r.have_new else None, 255 * st["a"])
            if self.cur is not None:
                self.cur["frames"].append([round(time.time() * 1000, 2), round(st.get("t", 0), 2), *st["rect"], round(st["a"], 3)])
        if st["done"] or st["late"]:
            # the new picture (or, without one, the old) on exactly the new rect at scale 1, then the hand-over
            end = r.r1 or r.cur
            if r.have_new:
                self._thumb(self.T_new, end, 255)
                self._thumb(self.T_old, None, 0)
            else:
                self._thumb(self.T_old, end, 255)
                self._thumb(self.T_new, None, 0)
            a.d.DwmFlush()
            if self.cur is not None:
                self.cur["handRect"] = list(end)
                self.cur["handWith"] = "new" if r.have_new else "old"
                self.cur["handT"] = round(st.get("t", 0), 1)
                if self.check_pixels:
                    src = self.pics.get(int(self.P_new if r.have_new else self.P_old), [None, None])[1]
                    self.cur["handPixels"] = self._readback(end, src)
            self._ev("handOver", late=st["late"])
            self.hand, self.handed_at, self.hand_flushes = (r.seq, time.perf_counter()), None, 0
            self.run = None
            try:
                self.on_end(r.seq)
            except Exception as exc:  # noqa: BLE001
                self.error = f"on_end: {exc}"
            return False
        return True

    def _reveal(self, seq: int, why: str) -> None:
        if self.reveal is not None:
            try:
                self.reveal(seq, why)
            except Exception as exc:  # noqa: BLE001
                self.error = f"reveal: {exc}"

    def _snap_new(self, r: Run):
        """Helper thread: the picture of the app at its new size into P_new (drawn straight into its window), then
        r.snapped tells the stage thread. Never waits on the UI thread; waits at most a frame for the stage thread."""
        a = _api()
        info: dict = {}
        ok = False
        gen = r.seq
        try:
            pic, ms = snapshot(self.app)
            st = pic.stats() if pic else {"blank": True}
            info = {"ms": round(ms, 1), "distinct": st.get("distinct"), "size": [pic.w, pic.h] if pic else None}
            ok = bool(pic) and not st["blank"] and r.r1 is not None and (pic.w, pic.h) == (r.r1[2] - r.r1[0], r.r1[3] - r.r1[1])
            if ok and self.run is r and r.seq == gen:
                win = self.P_new
                slot = self.pics[int(win)]

                def put():
                    if slot[1] is not None:
                        a.g.SelectObject(slot[0], a.g.GetStockObject(21))
                        slot[1].free()
                    slot[1] = pic
                    a.g.SelectObject(slot[0], pic.bmp)
                    self._park(win, pic, r.r1)
                self._call(put, 0.5)
                dc = a.u.GetDC(win)
                try:
                    t = time.perf_counter()
                    a.g.BitBlt(dc, 0, 0, pic.w, pic.h, slot[0], 0, 0, 0x00CC0020)
                    info["blitMs"] = round((time.perf_counter() - t) * 1000, 1)
                finally:
                    a.u.ReleaseDC(win, dc)
            elif pic:
                pic.free()
                ok = False
        except Exception as exc:  # noqa: BLE001
            info["error"] = f"{type(exc).__name__}: {exc}"
            ok = False
        info["ok"] = ok
        if r.seq == gen:
            r.snapped = (ok, info)
        self._wake()

    def _finish(self, why: str, **kw):
        a = _api()
        self._thumb(self.T_old, None, 0)
        self._thumb(self.T_new, None, 0)
        self._show(False)
        self._set_pic(self.P_old, None)
        self._set_pic(self.P_new, None)
        if self.app:
            a.d.DwmSetWindowAttribute(self.app, 3, a.ctypes.byref(a.ctypes.c_int(0)), 4)  # DWM's own transitions back
        if self.cur is not None:
            self._ev("gone", why=why, **kw)
            self.cur["end"] = why
            self.log.append(self.cur)
            self.cur = None
        self.run, self.hand, self.handed_at = None, None, None

    def _abort(self, why: str):
        """Last resort: the real window is shown and the stage goes, whatever state it is in."""
        if self.run is not None and self.hand is None:
            seq = self.run.seq
            self.hand, self.handed_at, self.hand_flushes = (seq, time.perf_counter()), None, 0
            self.run = None
            self._ev("abort", why=why)
            try:
                self.on_end(seq)  # the UI thread reveals; handed() follows
            except Exception:  # noqa: BLE001
                self._finish(why)
            return
        self._finish(why)

    def _swap(self):
        """The new picture becomes the old one (what is on screen keeps its place in the thumbnails' order)."""
        self.P_old, self.P_new = self.P_new, self.P_old
        self.T_old, self.T_new = self.T_new, self.T_old

    # ---- called from the window's side
    def begin(self, app: int, seq: int, why: str) -> bool:
        """UI thread, just before the cloak. Fresh: picture of the app now, stage up on the old rect, one composition.
        During a run: re-aim it (no waiting). False: no stage (the cloak alone)."""
        if not self.ok:
            return False
        self.app = app
        anim = anim_settings()["clientArea"]

        def again():
            """Stage thread, between compositions: a click during a run (or its hand-over) re-aims it."""
            with self.lock:
                r, now = self.run, time.perf_counter()
                if r is None and self.hand is None:
                    return False
                if r is None:  # handing over the previous switch: go on from the hand-over picture
                    prev = tuple(self.cur["handRect"]) if self.cur and self.cur.get("handRect") else client_rect(app)
                    if self.cur is not None and self.cur.get("handWith") == "new":
                        self._swap()
                    self.run = Run(seq, prev, anim, now)
                    self.hand, self.handed_at, self.hand_flushes = None, None, 0
                    if prev:
                        self._set_cover(union_rect(self.cover, prev))
                else:
                    if r.have_new and r.a >= 0.5:  # most of what is seen is the new picture: it carries on
                        self._swap()
                    r.retarget(seq, r.cur, now)
                    r.anim = anim
                if self.cur is not None:
                    self._ev("retarget", seq=seq, why=why)
                    self.cur["seqs"].append(seq)
                return True
        if self.run is not None or self.hand is not None:
            try:
                if self._call(again):
                    return True
            except Exception as exc:  # noqa: BLE001  the stage thread is stuck: the cloak alone
                self.error = f"retarget: {type(exc).__name__}: {exc}"
                return False
        r0 = client_rect(app)
        pic, ms = snapshot(app)
        if pic is None or r0 is None:
            return False
        st = pic.stats()
        if st["blank"] or (pic.w, pic.h) != (r0[2] - r0[0], r0[3] - r0[1]):
            pic.free()
            self.log.append({"seq": seq, "seqs": [seq], "why": why, "end": "blank-snapshot", "snapMs": round(ms, 1), "snap": st, "ev": []})
            return False
        a = _api()

        def up():
            with self.lock:
                return up_locked()

        def up_locked():
            if self.run is not None or self.hand is not None:  # a run started in between (never from the UI thread)
                pic.free()
                return False
            vs = self._vscreen()  # a monitor added or the resolution changed since the last switch
            if vs != self.vs:
                self.vs, self.cover = vs, None
                for h in (self.P_old, self.P_new):
                    a.u.SetWindowPos(h, None, vs[0], vs[1], 0, 0, 0x0001 | 0x0004 | 0x0010)  # NOSIZE | NOZORDER | NOACTIVATE
            self.cur = {"seq": seq, "seqs": [seq], "why": why, "r0": list(r0), "anim": anim, "snapMs": round(ms, 1), "snap": st,
                        "ev": [], "frames": [], "dur": DUR_MS, "vs": list(self.vs)}
            self.cover = None
            self._set_cover(r0)  # before the stage shows: it never covers more than the app's rects
            self._set_pic(self.P_old, pic, r0)
            self._thumb(self.T_new, None, 0)
            self._thumb(self.T_old, r0, 255)
            self._show(True)
            a.d.DwmFlush()  # the stage covers the app before the cloak
            a.d.DwmSetWindowAttribute(app, 3, a.ctypes.byref(a.ctypes.c_int(1)), 4)  # no DWM transition under ours
            self._ev("stage")
            self.run = Run(seq, r0, anim)
            return True
        try:
            if not self._call(up):
                return False
        except Exception as exc:  # noqa: BLE001
            self.error = f"begin: {type(exc).__name__}: {exc}"
            try:
                self._call(lambda: self._finish("begin-failed"), 0.5)
            except Exception:  # noqa: BLE001
                pass
            return False
        return True

    def moved(self, seq: int, r1) -> None:
        """UI thread: the switch has given the window its new size (r1, client rect in screen pixels)."""
        with self.lock:
            r = self.run
            if r is not None and r.seq == seq and r1:
                r.moved(r1, time.perf_counter())
                if self.cur is not None:
                    self.cur["r1"] = list(r1)
                    self._ev("moved")
        self._wake()

    def ready(self, seq: int) -> bool:
        """Any thread: the page has drawn a frame at the new size. True when a run of this seq takes it."""
        with self.lock:
            r = self.run
            if r is None and self.hand is not None and self.hand[0] == seq:
                return True  # already handing over (the page asks again while still cloaked): the stage reveals it
            if r is None or r.seq != seq or r.t0 is None:
                return False
            if r.ready_seen is None:
                r.ready(time.perf_counter())
                self._ev("ready")
            return True

    def engaged(self, seq: int) -> bool:
        r, h = self.run, self.hand
        return bool((r is not None and r.seq == seq) or (h is not None and h[0] == seq))

    def active(self) -> bool:
        return self.run is not None or self.hand is not None

    def handed(self, seq: int) -> None:
        """UI thread: the real window is uncloaked; the stage goes after HAND_FLUSHES compositions."""
        with self.lock:
            h = self.hand
            if h is not None and h[0] == seq and self.handed_at is None:
                self.handed_at = time.perf_counter()
                self._ev("handed")
        self._wake()

    def revealed(self, seq: int, why: str) -> None:
        """Any thread: the window was shown by something else (a timer): the stage goes two compositions later."""
        if why == "stage":
            return
        with self.lock:
            r = self.run
            if r is not None and r.seq == seq:
                self.run = None
                self.hand, self.handed_at, self.hand_flushes = (seq, time.perf_counter()), time.perf_counter(), 0
                self._ev("revealedBy", why=why)
        self._wake()

    def report(self) -> dict:
        return {"ok": self.ok, "error": self.error, "hidden": self.hidden, "dur": DUR_MS, "ease": list(EASE_PTS),
                "runs": list(self.log), "active": self.active()}

    def cancel(self, why: str) -> bool:
        """UI thread: the stage goes now, whatever state it is in (minimize or close during a morph). The real window is
        shown first by the caller. True when a run or hand-over was ended."""
        if not (self.ok and self.tid) or (self.run is None and self.hand is None and not self.shown):
            return False

        def end():
            with self.lock:
                busy = self.run is not None or self.hand is not None or self.shown
                if busy:
                    self._ev("cancel", why=why)
                    self._finish(why)
                return busy
        try:
            return bool(self._call(end, 0.3))
        except Exception:  # noqa: BLE001
            return False

    def close(self) -> None:
        """The app's window is going away: the stage goes first (never a picture left on screen), then its thread."""
        self.cancel("closed")
        if self.tid:
            _api().u.PostThreadMessageW(self.tid, 0x0012, 0, 0)


# ---------------------------------------------------------------------------------------------- the window's side
# hwnd: the hub's window. test: the self-test mode (cloaked for life, never activated). cloaked: the LOGICAL cloak of a
# size switch (the real one is also on in test mode). seq/moved: the switch in progress and whether Windows has resized
# the window for it. log: cloak/moved/reveal events with times (ms since the epoch), read by the self-test.
_W: dict = {"hwnd": 0, "test": False, "cloaked": False, "seq": 0, "moved": 0, "stage": None, "path": "", "old": None,
            "keep": [], "logf": None, "activations": 0, "animOff": False, "lastCancel": None, "size0": None,
            "log": collections.deque(maxlen=96), "error": ""}
_LOCK = threading.Lock()


def _log(text: str = "") -> None:
    text = text or traceback.format_exc()
    _W["error"] = text.strip().splitlines()[-1] if text.strip() else ""
    f = _W.get("logf")
    if f:
        try:
            f("pixelwin: " + text)
        except Exception:  # noqa: BLE001
            pass


def _cloak(h: int, on: bool) -> None:
    """DWMWA_CLOAK: hide the window from the screen while DWM keeps composing it (the WebView keeps drawing). In test
    mode the window stays cloaked for its whole life; the logical state is kept for the checks."""
    a = _api()
    _W["cloaked"] = bool(on)
    a.d.DwmSetWindowAttribute(h, 13, a.ctypes.byref(a.ctypes.c_int(int(on or _W["test"]))), 4)


def _really_cloaked(h: int) -> bool:
    a = _api()
    v = a.ctypes.c_int(0)
    a.d.DwmGetWindowAttribute(h, 14, a.ctypes.byref(v), 4)  # DWMWA_CLOAKED
    return bool(v.value)


def _stage_path(h: int) -> str:
    """'stage', or 'cloak: ...' when a monitor the switch starts or ends on has another DPI than the system's."""
    a = _api()
    rects = []
    try:
        wp = a.WINDOWPLACEMENT()
        wp.length = a.ctypes.sizeof(wp)
        if a.u.GetWindowPlacement(h, a.ctypes.byref(wp)):  # where a restore goes
            n = wp.rcNormal
            rects.append((n.left, n.top, n.right, n.bottom))
        if _FS["on"] and _FS["place"] is not None:  # leaving full screen: the place it had before
            n = _FS["place"].rcNormal
            rects.append((n.left, n.top, n.right, n.bottom))
        d = monitor_dpis(h, rects)
    except Exception:  # noqa: BLE001
        _log()
        return "stage"
    return dpi_path(d["system"], d["monitors"])


def _stage_begin(h: int, seq: int, why: str) -> bool:
    st = _W.get("stage")
    if not (st and st.ok):
        _W["path"] = "cloak: stage off" if mode() != "stage" else f"cloak: stage failed ({st.error if st else 'none'})"
        return False
    path = os.environ.get("PIXELWIN_PATH") if _W["test"] else None  # the self-test's mixed-DPI round
    path = path or _stage_path(h)
    _W["path"] = path
    if path != "stage":
        _log(f"window switch {why}: {path}")
        st.cancel("mixed-dpi")  # a stage still up from the last switch goes too
        return False
    try:
        return st.begin(h, seq, why)
    except Exception:  # noqa: BLE001
        _log()
        return False


def _stage_end(seq: int) -> None:
    """Stage thread: its hand-over picture covers the new rect at scale 1; the UI thread uncloaks under it."""
    h = _W["hwnd"]
    if not (h and _api().u.PostMessageW(h, WM_STAGE_END, int(seq), 0)):
        _reveal(seq, "stage")
        st = _W.get("stage")
        if st:
            st.handed(seq)


def _stage_cancel(why: str) -> bool:
    """Minimize (or close) during a switch: the real window is shown and the stage goes at once, so Windows' minimize
    animation plays on the real window and no picture stays up."""
    st = _W.get("stage")
    busy = bool(st and (st.run is not None or st.hand is not None or st.shown))
    if not (busy or _W["cloaked"]):
        return False
    rec = {"t": round(time.time() * 1000, 1), "why": why, "activeBefore": busy, "cloakedBefore": bool(_W["cloaked"])}
    try:
        _reveal(_W["seq"], why)
        rec["cancelled"] = bool(st.cancel(why)) if (st and busy) else False
    except Exception:  # noqa: BLE001
        _log()
        rec["cancelled"] = False
    rec["activeAfter"] = bool(st and (st.run is not None or st.hand is not None or st.shown))
    rec["cloakedAfter"] = bool(_W["cloaked"])
    _W["lastCancel"] = rec
    return True


def _size_cloak(h: int, why: str) -> int:
    """Cloak the window for a size switch; returns its seq. With the stage, the app's picture is put on screen first,
    on the window's exact client rect."""
    with _LOCK:
        _W["seq"] += 1
        seq = _W["seq"]
    _W["size0"] = _client_size(h)
    staged = _stage_begin(h, seq, why) if mode() == "stage" else False
    if mode() != "stage":
        _W["path"] = "cloak: PIXELWIN=cloak"
    try:
        _cloak(h, True)
    except Exception:  # noqa: BLE001
        _log()
    _W["log"].append({"ev": "cloak", "t": time.time() * 1000, "seq": seq, "why": why, "stage": staged, "path": _W["path"]})
    # the last net: whatever happens next, this switch never leaves the window cloaked
    t = threading.Timer(REVEAL_TIMEOUT + (DUR_MS + LATE_LIMIT_MS + HAND_LIMIT_MS) / 1000 + 1.0, _reveal, (seq, "net"))
    t.daemon = True
    t.start()
    return seq


def _size_moved(h: int, seq: int) -> None:
    """The switch has resized the window: from now a matching page frame (win_frame) uncloaks it (or, with the stage,
    starts the end of its morph), or the timer does."""
    st = _W.get("stage")
    wait = REVEAL_TIMEOUT
    staged = bool(st and st.engaged(seq))
    if staged:  # before _W["moved"]: a page frame that comes in between must find the run already moved
        st.moved(seq, client_rect(h))
    _W["moved"] = seq
    size = _client_size(h)
    _W["log"].append({"ev": "moved", "t": time.time() * 1000, "seq": seq, "client": list(size)})
    if size == _W.get("size0"):
        # the client size did not change (already that size): the page draws no new frame and its last one is right
        if staged:
            st.ready(seq)
        else:
            _reveal(seq, "same-size")
    if staged:
        wait += (DUR_MS + LATE_LIMIT_MS + HAND_LIMIT_MS) / 1000  # the stage's own nets first
    t = threading.Timer(wait, _reveal, (seq, "timeout"))
    t.daemon = True
    t.start()


def _reveal(seq: int, why: str, inline: bool = False) -> bool:
    """Show the window again after a size switch (any thread), unless a newer switch has started."""
    with _LOCK:
        if not _W["cloaked"] or seq != _W["seq"]:
            return False
        _W["cloaked"] = False
    h = _W["hwnd"]
    try:
        _cloak(h, False)
    except Exception:  # noqa: BLE001
        _log()
    e = {"ev": "reveal", "t": time.time() * 1000, "why": why, "seq": seq}
    try:
        e["client"] = list(client_rect(h) or [])
    except Exception:  # noqa: BLE001
        pass
    _W["log"].append(e)
    if inline:  # UI thread: the taskbar is dealt with while the stage still covers the screen
        try:
            _fs_shown(h)
        except Exception:  # noqa: BLE001
            _log()
    elif h and _FS["ready"]:
        _api().u.PostMessageW(h, WM_FS_SHOWN, 0, 0)
    st = _W.get("stage")
    if st:
        st.revealed(seq, why)
    return True


# ---------------------------------------------------------------------------------------------- full screen
# F11, the button in the title bar, Alt and the green light: the window covers its whole monitor, the taskbar included,
# through the same stage and cloak as maximize; leaving gives back the exact place it had (ported from Keystone's app.py).
# ready: the window can do it (the subclass is on). own: our own moves, not held to the monitor. place, style, exstyle:
# what leaving puts back. In the self-test the window never goes topmost and the taskbar is told nothing.
_FS: dict = {"on": False, "ready": False, "own": False, "place": None, "style": 0, "exstyle": 0, "hook": None,
             "wasMin": False, "held": 0, "tint": None}


def _monitor_rect(h: int):
    a = _api()
    mi = a.MONITORINFO()
    mi.cbSize = a.ctypes.sizeof(mi)
    return mi.rcMonitor if a.u.GetMonitorInfoW(a.u.MonitorFromWindow(h, 2), a.ctypes.byref(mi)) else None


def _dwm_int(h: int, attr: int, val: int) -> None:
    a = _api()
    a.d.DwmSetWindowAttribute(h, attr, a.ctypes.byref(a.ctypes.c_int(val)), 4)


def _fs_look(h: int, on: bool) -> None:
    """Full screen: square corners, no border and no shadow (DWM draws no non-client parts). Off: the app's own again."""
    _dwm_int(h, 2, 1 if on else 0)            # DWMWA_NCRENDERING_POLICY: disabled / by the window's style
    if on:
        _dwm_int(h, 34, 0xFFFFFFFE - (1 << 32))  # DWMWA_BORDER_COLOR: none
        _dwm_int(h, 33, 1)                    # DWMWA_WINDOW_CORNER_PREFERENCE: square
    elif _FS["tint"]:
        _FS["tint"]()                         # the theme's border and the round corners


def retint() -> None:
    """The theme was changed: a full-screen window stays without a border."""
    if _FS["on"] and _W["hwnd"]:
        _fs_look(_W["hwnd"], True)


def _fs_watch(h: int, on: bool) -> None:
    """While full screen, follow which window is in use (UI thread only: the callback needs its message loop)."""
    a = _api()
    if _FS["hook"]:
        a.u.UnhookWinEvent(_FS["hook"][0])
        _FS["hook"] = None
    if not on or _W["test"]:
        return

    def changed(_hook, _event, fg, *_):
        try:
            if _FS["on"] and fg:
                _fs_level(h, fg)
        except Exception:  # noqa: BLE001
            _log()

    c, W = a.ctypes, a.W
    cb = c.WINFUNCTYPE(None, c.c_void_p, W.DWORD, W.HWND, W.LONG, W.LONG, W.DWORD, W.DWORD)(changed)
    hook = a.u.SetWinEventHook(3, 3, None, c.cast(cb, c.c_void_p), 0, 0, 0)  # EVENT_SYSTEM_FOREGROUND
    if hook:
        _FS["hook"] = (hook, cb)  # the callback must outlive the hook


def _fs_level(h: int, fg: int) -> None:
    """Above the taskbar while the app (or its own dialog) is in use or the work is on another monitor; right behind the
    window in use when that one is on the same monitor, so Alt+Tab and the Start menu behave as usual."""
    if _W["test"]:
        return
    u = _api().u
    if u.GetAncestor(fg, 3) == h or u.MonitorFromWindow(fg, 2) != u.MonitorFromWindow(h, 2):  # GA_ROOTOWNER
        after = -1  # HWND_TOPMOST
    elif (u.GetWindowLongPtrW(fg, -20) or 0) & 8:
        after = -2  # HWND_NOTOPMOST: the window in use is topmost itself
    else:
        after = fg
    u.SetWindowPos(h, after, 0, 0, 0, 0, 0x0002 | 0x0001 | 0x0010 | 0x0200)  # NOMOVE | NOSIZE | NOACTIVATE | NOOWNERZORDER


def _mark_fullscreen(h: int, on: bool) -> bool:
    """Tell the taskbar that this window is (no longer) full screen: ITaskbarList2::MarkFullscreenWindow. Windows works it
    out by itself only for a window it can see change size, and ours is cloaked while it does. Call it once uncloaked."""
    if _W["test"]:
        return False
    import ctypes
    try:
        ole = ctypes.WinDLL("ole32")
        guid = ctypes.c_ubyte * 16
        clsid, iid = guid(), guid()
        ole.CLSIDFromString(ctypes.c_wchar_p("{56FDF344-FD6D-11d0-958A-006097C9A090}"), clsid)  # TaskbarList
        ole.CLSIDFromString(ctypes.c_wchar_p("{602D4995-B13A-429b-A66E-1935E44F4317}"), iid)  # ITaskbarList2
        hr0 = ole.CoInitializeEx(None, 2)
        obj = ctypes.c_void_p()
        try:
            if ole.CoCreateInstance(clsid, None, 1, iid, ctypes.byref(obj)) or not obj.value:
                return False
            vt = ctypes.cast(ctypes.cast(obj, ctypes.POINTER(ctypes.c_void_p))[0], ctypes.POINTER(ctypes.c_void_p))

            def call(i, *types):
                return ctypes.WINFUNCTYPE(ctypes.c_long, ctypes.c_void_p, *types)(vt[i])
            try:
                return call(3)(obj) == 0 and call(8, ctypes.c_void_p, ctypes.c_int)(obj, h, int(bool(on))) == 0
            finally:
                call(2)(obj)  # Release
        finally:
            if hr0 in (0, 1):
                ole.CoUninitialize()
    except Exception:  # noqa: BLE001
        _log()
        return False


def _fs_shown(h: int) -> None:
    """The window is on screen again after a switch: above the taskbar (raising it while cloaked can leave it under)."""
    if _FS["on"]:
        _fs_level(h, h)
    _mark_fullscreen(h, _FS["on"])


def _fs_toggle(h: int) -> None:
    """UI thread. In: drop the frame styles and cover the monitor. Out: the styles and the exact placement (normal rect
    and maximized state) of the moment it went in, so a round trip never moves or grows the window."""
    a = _api()
    c, u, test = a.ctypes, a.u, _W["test"]
    if u.IsIconic(h):
        return
    scr = None
    if not _FS["on"]:
        scr = _monitor_rect(h)
        if scr is None:
            return
    seq = _size_cloak(h, "fs-out" if _FS["on"] else "fs-in") if mode() != "off" else 0
    _FS["own"] = True
    try:
        if not _FS["on"]:
            wp = a.WINDOWPLACEMENT()
            wp.length = c.sizeof(wp)
            u.GetWindowPlacement(h, c.byref(wp))
            _FS.update(place=wp, style=u.GetWindowLongPtrW(h, -16) or 0, exstyle=u.GetWindowLongPtrW(h, -20) or 0, on=True)
            # WS_CAPTION stays (Windows animates a minimize only with it), WS_THICKFRAME goes: no snapping or sizing
            u.SetWindowLongPtrW(h, -16, c.c_void_p(_FS["style"] & ~0x00040000 & 0xFFFFFFFF))
            u.SetWindowLongPtrW(h, -20, c.c_void_p(_FS["exstyle"] & ~0x00020301 & 0xFFFFFFFF))
            _fs_look(h, True)
            if u.IsZoomed(h):
                u.ShowWindow(h, 4 if test else 9)  # restored first, or WinForms keeps its layout; under the stage
            # FRAMECHANGED | SHOWWINDOW | NOCOPYBITS; topmost: above the taskbar
            u.SetWindowPos(h, None if test else -1, scr.left, scr.top, scr.right - scr.left, scr.bottom - scr.top,
                           0x0020 | 0x0040 | 0x0100 | (0x0010 | 0x0004 if test else 0))
            _fs_watch(h, True)
        else:
            _FS["on"] = False
            _fs_watch(h, False)
            if not test:
                u.SetWindowPos(h, -2, 0, 0, 0, 0, 0x0002 | 0x0001 | 0x0010)  # HWND_NOTOPMOST
            u.SetWindowLongPtrW(h, -16, c.c_void_p(_FS["style"] & 0xFFFFFFFF))
            u.SetWindowLongPtrW(h, -20, c.c_void_p(_FS["exstyle"] & 0xFFFFFFFF))
            _dwm_int(h, 2, 0)
            if _FS["place"] is not None:
                if test and _FS["place"].showCmd == 1:
                    _FS["place"].showCmd = 4  # SW_SHOWNOACTIVATE
                u.SetWindowPlacement(h, c.byref(_FS["place"]))
            u.SetWindowPos(h, None, 0, 0, 0, 0, 0x0020 | 0x0002 | 0x0001 | 0x0004 | 0x0010 | 0x0100)
            _fs_look(h, False)
    finally:
        _FS["own"] = False
        if seq:
            _size_moved(h, seq)
        else:
            u.PostMessageW(h, WM_FS_SHOWN, 0, 0)


def win_fullscreen() -> dict:
    """Any thread: ask the window's own thread for full screen on or off."""
    h = _W["hwnd"]
    return {"ok": bool(h and _FS["ready"] and _api().u.PostMessageW(h, WM_FULLSCREEN, 0, 0))}


def fs_place():
    """The place a full-screen window goes back to: (x, y, width, height, maximized); None when it is not full screen."""
    p = _FS["place"]
    if not (_FS["on"] and p is not None):
        return None
    r = p.rcNormal
    return r.left, r.top, r.right - r.left, r.bottom - r.top, p.showCmd == 3


def _fs_msg(h: int, msg: int, wp: int, lp: int):
    """The messages of a full-screen window that must not reach the chrome's proc; None: pass it on."""
    a = _api()
    u = a.u
    if msg == WM_FULLSCREEN:
        _fs_toggle(h)
        return 0
    if msg == WM_FS_SHOWN:
        _fs_shown(h)
        return 0
    if not _FS["on"]:
        return None
    if msg == 0x0046 and lp and not _FS["own"] and not u.IsIconic(h):
        # the window stays on its monitor (no snap, keyboard move or other app's move); minimizing goes through
        pos, scr = a.WINDOWPOS.from_address(lp), _monitor_rect(h)
        if scr is not None and (pos.flags & 0x0003) != 0x0003 and pos.x > -32000:
            r = _window_rect(h)
            x, y = (r[0], r[1]) if pos.flags & 0x0002 else (pos.x, pos.y)
            w, t = (r[2] - r[0], r[3] - r[1]) if pos.flags & 0x0001 else (pos.cx, pos.cy)
            if (x, y, w, t) != (scr.left, scr.top, scr.right - scr.left, scr.bottom - scr.top):
                pos.flags |= 0x0003
                _FS["held"] += 1
    elif msg == 0x0083 and wp and not u.IsIconic(h):  # WM_NCCALCSIZE: the whole window is the page
        return 0
    elif msg == 0x0005:  # WM_SIZE: back from minimized, above the taskbar again
        if wp == 1:
            _FS["wasMin"] = True
        elif _FS["wasMin"]:
            _FS["wasMin"] = False
            if not _W["cloaked"]:
                u.PostMessageW(h, WM_FS_SHOWN, 0, 0)
    elif msg == 0x0084:  # WM_NCHITTEST: no edges to pull
        return 1
    elif msg == 0x0112 and (wp & 0xFFF0) in (0xF030, 0xF120, 0xF010, 0xF000) and not u.IsIconic(h):
        return 0  # maximize, restore, move, size (Win+Up, the system menu)
    return None


def attach(hwnd, log=None, hidden: bool = False, tint=None) -> bool:
    """UI thread, right after pixelhub's _install_chrome(hwnd, root): start the stage and subclass the window on top of
    the chrome's subclass. hidden: the self-test mode (cloaked for life, never activated). False: nothing installed
    (PIXELWIN=0 outside the self-test, or an error, which is logged); the window then behaves as before (and has no full
    screen). tint: puts the theme's border and corners back when full screen ends."""
    _W["logf"] = log
    _FS["tint"] = tint
    try:
        h = int(hwnd or 0)
        if not h:
            return False
        a = _api()
        c, W = a.ctypes, a.W
        _W["hwnd"], _W["test"] = h, bool(hidden)
        if hidden:  # before the first show: never on screen
            if a.d.DwmSetWindowAttribute(h, 13, c.byref(c.c_int(1)), 4) != 0:
                raise OSError("cloak refused")
            # Windows' own maximize and restore now and then activate the window, whatever the flags (and once took the
            # foreground from the app in use for a moment): a hook on this thread refuses that. The gate stays: none may arrive.
            CBT = c.WINFUNCTYPE(c.c_ssize_t, c.c_int, c.c_size_t, c.c_ssize_t)
            u2 = c.WinDLL("user32", use_last_error=True)
            u2.SetWindowsHookExW.argtypes, u2.SetWindowsHookExW.restype = [c.c_int, CBT, c.c_void_p, W.DWORD], c.c_void_p
            u2.CallNextHookEx.argtypes, u2.CallNextHookEx.restype = [c.c_void_p, c.c_int, c.c_size_t, c.c_ssize_t], c.c_ssize_t

            def cbt(code, wp, lp):
                if code == 5 and wp == h:            # HCBT_ACTIVATE
                    _W["blocked"] = _W.get("blocked", 0) + 1
                    return 1
                return u2.CallNextHookEx(None, code, wp, lp)
            hook = CBT(cbt)
            _W["keep"].append(hook)
            if not u2.SetWindowsHookExW(5, hook, None, u2.GetWindowThreadProcessId(W.HWND(h), None)):
                _log("no activation hook")
        m = mode()
        if m == "off" and not hidden:
            return False
        if m == "stage" and _W["stage"] is None:
            try:
                st = Stage(hidden=bool(hidden), on_end=_stage_end, reveal=lambda seq, why: _reveal(seq, why))
                _W["stage"] = st
                if not st.ok:
                    _log(f"stage off: {st.error}")
            except Exception:  # noqa: BLE001
                _log()
        old = a.u.GetWindowLongPtrW(h, -4)  # GWLP_WNDPROC: pixelhub's chrome proc
        if not old:
            raise OSError("GetWindowLongPtrW(GWLP_WNDPROC) failed")
        _W["old"] = old

        def chain(hh, msg, wp, lp):
            return a.u.CallWindowProcW(old, hh, msg, wp, lp)

        def proc(hh, msg, wp, lp):
            try:
                if _W["test"]:
                    # The hidden self-test window never activates: every window-position change gets SWP_NOACTIVATE
                    # (maximize/restore activate through one), a click never activates, and an activation is counted.
                    if msg == 0x0046 and lp:  # WM_WINDOWPOSCHANGING
                        a.WINDOWPOS.from_address(lp).flags |= 0x0010
                    elif msg == 0x0021:  # WM_MOUSEACTIVATE
                        return 3  # MA_NOACTIVATE
                    elif msg == 0x0006 and (wp & 0xFFFF):  # WM_ACTIVATE
                        _W["activations"] += 1
                r = _fs_msg(hh, msg, wp, lp)
                if r is not None:
                    return r
                if msg == 0x0112:  # WM_SYSCOMMAND
                    cmd = wp & 0xFFF0
                    if cmd == 0xF020:  # SC_MINIMIZE during a morph: the real window, no picture left
                        _stage_cancel("minimize")
                        if _W["test"]:  # SW_SHOWMINNOACTIVE: SC_MINIMIZE's own ShowWindow activates the next window
                            a.u.ShowWindow(hh, 7)
                            return 0
                    elif cmd in (0xF030, 0xF120) and m != "off":
                        if _W["test"] and cmd == 0xF120 and a.u.IsIconic(hh):
                            a.u.ShowWindow(hh, 4)  # back from minimized without activating (SW_SHOWNOACTIVATE)
                            return 0
                        # The green light, a title-bar double-click, Win+Up/Down and the system menu all come here.
                        seq = 0
                        try:
                            if not a.u.IsIconic(hh) and bool(a.u.IsZoomed(hh)) == (cmd == 0xF120):
                                seq = _size_cloak(hh, "maximize" if cmd == 0xF030 else "restore")
                        except Exception:  # noqa: BLE001
                            _log()
                        try:
                            return chain(hh, msg, wp, lp)
                        finally:
                            if seq:
                                try:
                                    _size_moved(hh, seq)
                                except Exception:  # noqa: BLE001
                                    _log()
                                    _reveal(seq, "error")
                    elif cmd == 0xF120 and _W["test"] and a.u.IsIconic(hh):
                        a.u.ShowWindow(hh, 4)
                        return 0
                elif msg == WM_STAGE_END:  # the stage's hand-over picture covers the new rect: uncloak under it
                    try:
                        _reveal(int(wp), "stage", inline=True)
                    except Exception:  # noqa: BLE001
                        _log()
                    st = _W.get("stage")
                    if st:
                        st.handed(int(wp))
                    return 0
                elif msg == 0x0082:  # WM_NCDESTROY: unhook (the chrome's proc is back on top), the stage goes too
                    a.u.SetWindowLongPtrW(hh, -4, c.c_void_p(old))
                    _fs_watch(hh, False)
                    _FS["on"] = _FS["ready"] = False
                    st = _W.get("stage")
                    _W["stage"] = None
                    if st:
                        st.close()
                    _W["hwnd"] = 0
            except Exception:  # noqa: BLE001
                _log()
            return chain(hh, msg, wp, lp)

        cb = a.WNDPROC(proc)
        _W["keep"].append(cb)  # referenced forever: a collected callback would crash the app on the next message
        a.u.SetWindowLongPtrW(h, -4, c.cast(cb, c.c_void_p))
        _FS["ready"] = True
        return True
    except Exception:  # noqa: BLE001
        _log()
        return False


def win_frame(w, h) -> dict:
    """The page drew a frame of w x h device pixels. During a size switch this ends the cloak once that frame matches
    the window's new client size: through the stage (it reveals at the end of its morph) or at once without it."""
    hwnd, seq = _W["hwnd"], _W["seq"]
    shown = staged = False
    try:
        if hwnd and _W["cloaked"] and _W["moved"] == seq:  # never before the switch has resized the window
            cw, ch = _client_size(hwnd)
            if abs(int(w) - cw) <= 2 and abs(int(h) - ch) <= 2:
                st = _W.get("stage")
                if st and st.ready(seq):
                    staged = True
                else:
                    shown = _reveal(seq, "frame")
    except Exception:  # noqa: BLE001
        _log()
    # staged: the stage has the matching frame, so the page stops asking
    return {"hidden": bool(_W["cloaked"]), "shown": shown, "staged": staged}


def state() -> dict:
    """For pixelhub's win_state: the morph's curve and clock, Windows' animation switches, and whether the stage is up."""
    st = _W.get("stage")
    return {"hidden": bool(_W["cloaked"]), "mode": mode(), "fullscreen": bool(_FS["on"]), "canFull": bool(_FS["ready"]),
            "motion": {"ease": list(EASE_PTS), "ms": DUR_MS, **anim_settings()},
            "stage": {"ok": bool(st and st.ok), "active": bool(st and st.active()),
                      "error": (st.error if st else "off") or _W["error"], "path": _W["path"]}}


# The page side: after a resize, report each drawn frame's device-pixel size (two rAFs: the frame is on its way to
# DWM) to win_frame for up to 1 s, until the answer says the window is shown or the stage has the frame.
PAGE_JS = r"""(function(){if(window.__pwFrame)return;var busy=0,at=0;
function api(){return window.pywebview&&pywebview.api&&pywebview.api.win_frame?pywebview.api:null}
function rep(){if(busy){busy=2;return}busy=1;
 requestAnimationFrame(function(){requestAnimationFrame(function(){var p=api();if(!p){busy=0;return}
  var q;try{q=Promise.resolve(p.win_frame(Math.round(innerWidth*devicePixelRatio),Math.round(innerHeight*devicePixelRatio)))}catch(e){q=Promise.resolve(null)}
  q.then(null,function(){return null}).then(function(s){var again=busy===2;busy=0;
   if(s&&s.hidden&&!s.staged&&!s.shown&&performance.now()-at<1000)rep();else if(again)rep()})})})}
window.__pwFrame=rep;
addEventListener('resize',function(){at=performance.now();rep()})})();"""


# ---------------------------------------------------------------------------------------------- the self-test
def _hz() -> float:
    a = _api()
    dc = a.u.GetDC(None)
    try:
        v = a.g.GetDeviceCaps(dc, 116)  # VREFRESH
    finally:
        a.u.ReleaseDC(None, dc)
    return float(v) if v and v > 1 else 60.0


def _visible_windows() -> list:
    """Top-level windows of this process that are on screen: visible and not cloaked (the hidden test wants none)."""
    a = _api()
    c = a.ctypes
    me, out = a.k.GetCurrentProcessId(), []

    def cb(h, _lp):
        pid = a.W.DWORD(0)
        a.u.GetWindowThreadProcessId(h, c.byref(pid))
        if pid.value == me and a.u.IsWindowVisible(h) and not _really_cloaked(h):
            buf = c.create_unicode_buffer(64)
            a.u.GetClassNameW(h, buf, 64)
            out.append(buf.value)
        return True
    a.u.EnumWindows(a.ENUMPROC(cb), 0)
    return out


def _work_area(h: int) -> list:
    a = _api()
    mi = a.MONITORINFO()
    mi.cbSize = a.ctypes.sizeof(mi)
    a.u.GetMonitorInfoW(a.u.MonitorFromWindow(h, 2), a.ctypes.byref(mi))
    return [mi.rcWork.left, mi.rcWork.top, mi.rcWork.right, mi.rcWork.bottom]


def selftest(win, hwnd) -> dict:
    """The hidden window-morph test (Overarch's --selftest window pattern), on pywebview's checking thread. The window,
    the stage and the pictures are DWM-cloaked for their whole life and never activated; every command is a
    PostMessage. Rounds: maximize -> restore twice, a second click 120 ms into a morph (re-aim), the same with Windows'
    animations off, minimize -> restore, and minimize 150 ms into a morph. Per switch, 1 ms samples of the logical
    cloak, the client size and the stage, against the page's own frames (rAF, device px)."""
    a = _api()
    h = int(hwnd or _W["hwnd"])
    out: dict = {"ok": False, "mode": mode(), "dur": DUR_MS, "ease": list(EASE_PTS)}
    staged = mode() == "stage"
    try:
        deadline = time.time() + 20
        while time.time() < deadline:
            try:
                if win.evaluate_js("!!(window.__pwFrame&&window.pywebview&&pywebview.api&&pywebview.api.win_frame&&document.querySelectorAll('.card').length)"):
                    break
            except Exception:  # noqa: BLE001
                pass
            time.sleep(0.3)
        else:
            out["error"] = "page not ready (PAGE_JS or the api missing)"
            return out
        h = int(h or _W["hwnd"])  # the form exists only once the page is up (the checking thread starts first)
        if not (_W["test"] and h and h == _W["hwnd"]):
            out["error"] = "not attached in hidden mode: refused (the test never shows a window)"
            return out
        if not _really_cloaked(h):
            out["error"] = "window not cloaked: refused"
            return out
        a.u.ShowWindow(h, 4)  # SW_SHOWNOACTIVATE (cloaked: on screen for Windows, never for the eye)
        time.sleep(0.8)
        hz = _hz()
        per = 1000.0 / hz
        out["hz"] = hz
        r0 = _window_rect(h)
        out["rect"] = r0
        out["anim"] = anim_settings()
        act0 = _W["activations"]
        stage = _W.get("stage")
        out["stageOk"] = bool(stage and stage.ok)
        if staged and not out["stageOk"]:
            out["error"] = f"stage not started: {stage.error if stage else 'none'}"

        def post(cmd):
            a.u.PostMessageW(h, 0x0112, cmd, 0)

        def until(f, t=4.0):
            end = time.time() + t
            while time.time() < end:
                if f():
                    return True
                time.sleep(0.02)
            return False

        def idle():
            st = _W.get("stage")
            return not _W["cloaked"] and not (st and st.active())

        def watch(fn, kind, want=None) -> dict:
            win.evaluate_js("window.__pwRec=[];window.__pwRecOn=1;(function f(){if(!window.__pwRecOn)return;"
                            "__pwRec.push([performance.timeOrigin+performance.now(),Math.round(innerWidth*devicePixelRatio),"
                            "Math.round(innerHeight*devicePixelRatio)]);requestAnimationFrame(f)})();0")
            seq0 = _W["seq"]
            st = _W.get("stage")
            nruns0 = len(st.log) if st else 0
            rows, stop = [], threading.Event()
            winmm = a.ctypes.WinDLL("winmm")

            def probe():
                winmm.timeBeginPeriod(1)
                try:
                    nxt, k, vis = time.perf_counter(), 0, 0
                    while not stop.is_set():
                        if k % 50 == 0:
                            vis = len(_visible_windows())
                        k += 1
                        cw, ch = _client_size(h)
                        rows.append([time.time() * 1000, int(_W["cloaked"]), cw, ch, int(bool(st and st.shown)), vis])
                        nxt += 0.001
                        while time.perf_counter() < nxt and not stop.is_set():
                            time.sleep(0)
                finally:
                    winmm.timeEndPeriod(1)
            th = threading.Thread(target=probe, daemon=True)
            th.start()
            time.sleep(0.06)
            t0 = time.time() * 1000
            fn()
            if want is not None:
                until(want)
            until(lambda: _W["seq"] > seq0 or mode() == "off", 1.0)
            # idle() alone is also true between a switch's number and its cloak (the picture is taken in between: long on a
            # busy PC), and the watch then ended before the morph did: wait for the newest switch to be revealed
            until(lambda: idle() and (mode() == "off" or any(e["ev"] == "reveal" and e["seq"] == _W["seq"] for e in list(_W["log"]))), 4.0)
            time.sleep(0.32)
            stop.set()
            th.join(2)
            fr = json.loads(win.evaluate_js("window.__pwRecOn=0;JSON.stringify(window.__pwRec||[])") or "[]")
            j, bad, bad_ms, cloaked, hole, stage_ms, pt, vis_max = -1, 0, 0.0, 0, 0.0, 0.0, None, 0
            for t, cl, w, hh, sg, vis in rows:
                while j + 1 < len(fr) and fr[j + 1][0] <= t:
                    j += 1
                dt = 0.0 if pt is None else t - pt
                pt = t
                vis_max = max(vis_max, vis)
                if cl:
                    cloaked += 1
                    if not sg:
                        hole += dt
                elif not sg and j >= 0 and (abs(fr[j][1] - w) > 2 or abs(fr[j][2] - hh) > 2):
                    bad += 1
                    bad_ms += dt
                if sg:
                    stage_ms += dt
            ev = [e for e in list(_W["log"]) if e["seq"] > seq0]
            rv = [e for e in ev if e["ev"] == "reveal"]
            o = {"kind": kind, "samples": len(rows), "frames": len(fr), "bad": bad, "badMs": round(bad_ms), "cloaked": cloaked,
                 "holeMs": round(hole), "stageMs": round(stage_ms), "visibleMax": vis_max,
                 "events": [e["ev"] + (":" + e["why"] if e.get("why") else "") for e in ev],
                 "sizes": len({(x[1], x[2]) for x in fr if x[0] >= t0}),
                 "clickToShownMs": round(rv[0]["t"] - t0) if rv else None}
            runs = [r for r in (list(st.log)[nruns0:] if st else []) if r.get("seq", 0) > seq0]
            o["runs"] = len(runs)
            sr = next((r for r in runs if r.get("r1")), runs[0] if runs else None)
            if sr:
                evs = {e[0]: e[1] for e in sr.get("ev", [])}
                cl = rv[-1].get("client") if rv else None
                hr = sr.get("handRect")
                o["hand"] = {"rect": hr, "client": cl, "px": max(abs(x - y) for x, y in zip(cl, hr)) if (cl and hr) else None,
                             "with": sr.get("handWith"), "pixels": sr.get("handPixels"), "end": sr.get("end"),
                             "morphMs": sr.get("handT"), "seqs": sr.get("seqs"), "snapMs": sr.get("snapMs"), "anim": sr.get("anim"),
                             "input": sr.get("input"), "newPicture": next((e[2] for e in sr.get("ev", []) if e[0] == "newPicture" and len(e) > 2), None)}
                o["clickToStageMs"] = round(evs["stage"] - t0, 1) if "stage" in evs else None
                o["handOverMs"] = round(evs["gone"] - evs["handOver"], 1) if ("gone" in evs and "handOver" in evs) else None
                o["uncloakAfterHandMs"] = round(evs["handed"] - evs["handOver"], 1) if ("handed" in evs and "handOver" in evs) else None
                frs = sr.get("frames") or []
                gaps = sorted(frs[i][0] - frs[i - 1][0] for i in range(1, len(frs)))
                if gaps:
                    o["pace"] = {"frames": len(frs), "median": round(gaps[len(gaps) // 2], 2), "p95": round(gaps[int(len(gaps) * .95)], 2),
                                 "maxGap": round(gaps[-1], 2)}
                if sr.get("r1") and frs and sr.get("anim") and len(sr.get("seqs") or []) == 1:
                    err = 0.0
                    for fm in frs:
                        e = EASE(min(1.0, max(0.0, fm[1] / DUR_MS)))
                        for i in range(4):
                            err = max(err, abs(fm[2 + i] - (sr["r0"][i] + (sr["r1"][i] - sr["r0"][i]) * e)))
                    o["path"] = {"errPx": round(err, 2), "endsOnTarget": hr == sr["r1"],
                                 "crossFromMs": next((round(fm[1]) for fm in frs if 0 < fm[6] < 1), None)}
            # one frame budget: the stage's own pace (p95 gap between its compositions), at least the display's period
            o["frameBudgetMs"] = round(max(per, (o.get("pace") or {}).get("p95", per)) + 1, 2)
            o["stageOk"] = (not staged) or bool(
                sr and o["hand"]["px"] == 0 and o["hand"]["end"] == "handed" and (o["hand"]["pixels"] or {}).get("ok")
                and rv and rv[0]["why"] == "stage" and o["hand"]["morphMs"] is not None
                and (not sr.get("anim") or len(sr.get("seqs") or []) > 1 or (
                    abs(o["hand"]["morphMs"] - DUR_MS) <= o["frameBudgetMs"] and o.get("path", {}).get("errPx", 99) <= 1
                    and o["path"]["endsOnTarget"])))
            o["ok"] = bool(o["bad"] == 0 and o["holeMs"] == 0 and o["visibleMax"] == 0 and len(rows) >= 100
                           and (mode() == "off" or (any(e["ev"] == "cloak" for e in ev) and len(rv) == 1)) and o["stageOk"] and idle())
            return o

        switches = []
        rounds = []
        for _ in range(2):
            r = {}
            z = watch(lambda: post(0xF030), "maximize", lambda: a.u.IsZoomed(h))
            cr = list(client_rect(h) or [])
            z["fills"] = cr == _work_area(h)
            z["max"] = bool(a.u.IsZoomed(h))
            z2 = watch(lambda: post(0xF120), "restore", lambda: not a.u.IsZoomed(h))
            z2["rectBack"] = _window_rect(h) == r0
            r.update(maximize=z, restore=z2, ok=bool(z["ok"] and z["fills"] and z["max"] and z2["ok"] and z2["rectBack"]))
            rounds.append(r)
            switches += [z, z2]
        out["rounds"] = rounds

        def double():
            post(0xF030)
            time.sleep(0.12)
            post(0xF120)
        d = watch(double, "re-aim (second click 120 ms in)")
        until(lambda: not a.u.IsZoomed(h), 1.0)
        until(idle, 3.0)
        d["rectBack"] = _window_rect(h) == r0 and not a.u.IsZoomed(h)
        d["ok"] = bool(d["ok"] and d["rectBack"] and (not staged or (d.get("hand") and len(d["hand"]["seqs"] or []) >= 2)))
        out["reaim"] = d
        switches.append(d)

        # full screen: covers the monitor exactly, refuses maximize and other moves, gives the same place back; the same
        # out of a maximized window
        def full():
            a.u.PostMessageW(h, WM_FULLSCREEN, 0, 0)
        sr_ = _monitor_rect(h)
        screen = [sr_.left, sr_.top, sr_.right, sr_.bottom]
        f = {"in": watch(full, "full screen", lambda: _FS["on"] and _window_rect(h) == screen)}
        f["covers"] = _window_rect(h) == screen and list(client_rect(h) or []) == screen
        try:
            f["page"] = json.loads(win.evaluate_js("JSON.stringify([innerWidth*devicePixelRatio,innerHeight*devicePixelRatio].map(Math.round))"))
        except Exception:  # noqa: BLE001
            f["page"] = None
        post(0xF030)
        a.u.SetWindowPos(h, None, 40, 40, 700, 600, 0x0004 | 0x0010)
        time.sleep(0.3)
        f["held"] = _window_rect(h) == screen and not a.u.IsZoomed(h)
        f["out"] = watch(full, "full screen off", lambda: not _FS["on"])
        f["rectBack"] = _window_rect(h) == r0 and not a.u.IsZoomed(h)
        z = watch(lambda: post(0xF030), "maximize before full screen", lambda: a.u.IsZoomed(h))
        f["in2"] = watch(full, "full screen from maximized", lambda: _FS["on"] and _window_rect(h) == screen)
        f["covers2"] = _window_rect(h) == screen
        f["out2"] = watch(full, "full screen off to maximized", lambda: not _FS["on"])
        f["maxBack"] = bool(a.u.IsZoomed(h)) and list(client_rect(h) or []) == _work_area(h)
        z2 = watch(lambda: post(0xF120), "restore after full screen", lambda: not a.u.IsZoomed(h))
        f["rectBack2"] = _window_rect(h) == r0
        f["ok"] = bool(f["covers"] and f["page"] == [screen[2] - screen[0], screen[3] - screen[1]] and f["held"] and f["rectBack"]
                       and f["covers2"] and f["maxBack"] and f["rectBack2"]
                       and all(x["ok"] for x in (f["in"], f["out"], z, f["in2"], f["out2"], z2)))
        out["full"] = f
        switches += [f["in"], f["out"], z, f["in2"], f["out2"], z2]

        _W["animOff"] = True
        try:
            a1 = watch(lambda: post(0xF030), "maximize, animations off", lambda: a.u.IsZoomed(h))
            a2 = watch(lambda: post(0xF120), "restore, animations off", lambda: not a.u.IsZoomed(h))
        finally:
            _W["animOff"] = False
        out["animOff"] = {"maximize": a1, "restore": a2, "rectBack": _window_rect(h) == r0,
                          "ok": bool(a1["ok"] and a2["ok"] and _window_rect(h) == r0 and (not staged or (a1.get("hand") or {}).get("anim") is False))}
        switches += [a1, a2]

        mn = {}
        post(0xF020)
        mn["min"] = until(lambda: a.u.IsIconic(h))
        time.sleep(0.3)
        post(0xF120)
        mn["restored"] = until(lambda: not a.u.IsIconic(h))
        time.sleep(0.4)
        mn["rectBack"] = _window_rect(h) == r0
        mn["ok"] = bool(mn["min"] and mn["restored"] and mn["rectBack"] and idle())
        out["minimize"] = mn

        mm = {}
        _W["lastCancel"] = None
        post(0xF030)
        time.sleep(0.15)
        st = _W.get("stage")
        mm["activeAt150ms"] = bool(st and st.active())
        post(0xF020)
        mm["min"] = until(lambda: a.u.IsIconic(h))
        time.sleep(0.15)
        mm["cancel"] = _W["lastCancel"]
        mm["stageGone"] = not (st and (st.active() or st.shown))
        mm["cloakedWhileMin"] = bool(_W["cloaked"])
        post(0xF120)
        mm["restored"] = until(lambda: not a.u.IsIconic(h))
        time.sleep(0.5)
        if a.u.IsZoomed(h):
            mm["after"] = watch(lambda: post(0xF120), "restore after the mid-morph minimize", lambda: not a.u.IsZoomed(h))
        mm["rectBack"] = _window_rect(h) == r0
        c_ = mm["cancel"] or {}
        mm["ok"] = bool(mm["min"] and mm["restored"] and mm["stageGone"] and not mm["cloakedWhileMin"] and mm["rectBack"] and idle()
                        and (not staged or (mm["activeAt150ms"] and c_.get("activeBefore") and c_.get("cancelled") and not c_.get("activeAfter")))
                        and (mm.get("after") or {"ok": True})["ok"])
        out["midMorphMinimize"] = mm

        time.sleep(0.2)
        st = _W.get("stage")
        left = {"stageActive": bool(st and st.active()), "stageShown": bool(st and st.shown),
                "stageWindowVisible": bool(st and st.S and a.u.IsWindowVisible(st.S)), "cloaked": bool(_W["cloaked"]),
                "visibleWindows": _visible_windows(), "activations": _W["activations"] - act0, "refused": _W.get("blocked", 0), "stillReallyCloaked": _really_cloaked(h),
                "stageError": st.error if st else None, "rect": _window_rect(h)}
        left["ok"] = bool(not left["stageActive"] and not left["stageShown"] and not left["stageWindowVisible"] and not left["cloaked"]
                          and not left["visibleWindows"] and left["activations"] == 0 and left["stillReallyCloaked"] and left["rect"] == r0)
        out["left"] = left

        def mx(k, sub=None):
            v = [(s.get(sub) or {}).get(k) if sub else s.get(k) for s in switches]
            v = [x for x in v if isinstance(x, (int, float))]
            return max(v) if v else None
        out["summary"] = {
            "switches": len(switches), "failed": [s["kind"] for s in switches if not s["ok"]],
            "holeMsMax": mx("holeMs"), "badMsMax": mx("badMs"), "badMsSum": round(sum(s["badMs"] for s in switches)),
            "clickToStageMsMax": mx("clickToStageMs"), "clickToShownMsMax": mx("clickToShownMs"),
            "morphMs": [(s.get("hand") or {}).get("morphMs") for s in switches],
            "handOverMsMax": mx("handOverMs"), "maxFrameGapMs": mx("maxGap", "pace"), "paceP95Max": mx("p95", "pace"),
            "pathErrPxMax": mx("errPx", "path"), "handPxMax": mx("px", "hand"), "framePeriodMs": round(per, 2)}
        out["ok"] = bool(all(r["ok"] for r in rounds) and f["ok"] and d["ok"] and out["animOff"]["ok"] and mn["ok"] and mm["ok"] and left["ok"]
                         and (not staged or out["stageOk"]))
    except Exception:  # noqa: BLE001
        out["ok"] = False
        out["error"] = traceback.format_exc()
    return out
