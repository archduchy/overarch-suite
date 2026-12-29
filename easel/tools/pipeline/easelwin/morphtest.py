"""--selftest window: the window's size switches on Easel's own page, hidden and never activated. Every switch is a press of the
page's own buttons. Rounds: maximize and restore twice, a second press 120 ms into a morph, full screen in and out (also from a
maximized window), the same with Windows' animations off, with Easel's Reduce motion, minimize and back, and minimize 150 ms
into a morph. Per switch, samples every millisecond of: window hidden or not, its inner size, the stage; against the page's own frames."""
from __future__ import annotations

import ctypes
import json
import os
import threading
import time
import traceback
from ctypes import wintypes as W

from . import winmotion

_u = ctypes.WinDLL("user32")
_g = ctypes.WinDLL("gdi32")
_d = ctypes.WinDLL("dwmapi")
_ENUM = ctypes.WINFUNCTYPE(W.BOOL, W.HWND, W.LPARAM)
_u.MonitorFromWindow.argtypes, _u.MonitorFromWindow.restype = [W.HWND, W.DWORD], ctypes.c_void_p


class _MI(ctypes.Structure):
    _fields_ = [("cb", W.DWORD), ("mon", W.RECT), ("work", W.RECT), ("flags", W.DWORD)]


def _r(r) -> list:
    return [r.left, r.top, r.right, r.bottom]


def _screen(h: int) -> tuple[list, list]:
    """The monitor and its work area."""
    mi = _MI()
    mi.cb = ctypes.sizeof(mi)
    _u.GetMonitorInfoW(ctypes.c_void_p(_u.MonitorFromWindow(W.HWND(h), 2)), ctypes.byref(mi))
    return _r(mi.mon), _r(mi.work)


def _rect(h: int) -> list:
    r = W.RECT()
    _u.GetWindowRect(W.HWND(h), ctypes.byref(r))
    return _r(r)


def _size(h: int) -> tuple:
    r = W.RECT()
    _u.GetClientRect(W.HWND(h), ctypes.byref(r))
    return r.right, r.bottom


def _hz() -> float:
    dc = _u.GetDC(None)
    try:
        v = _g.GetDeviceCaps(dc, 116)  # VREFRESH
    finally:
        _u.ReleaseDC(None, dc)
    return float(v) if v and v > 1 else 60.0


def _unseen(h: int) -> bool:
    """Cloaked, or with an opacity of nothing."""
    v = ctypes.c_int(0)
    _d.DwmGetWindowAttribute(W.HWND(h), 14, ctypes.byref(v), 4)  # DWMWA_CLOAKED
    if v.value:
        return True
    alpha, flags = ctypes.c_ubyte(255), W.DWORD(0)
    ok = _u.GetLayeredWindowAttributes(W.HWND(h), None, ctypes.byref(alpha), ctypes.byref(flags))
    return bool(ok and flags.value & 2 and alpha.value == 0)


def _to_be_seen(pids: set) -> list:
    """Windows of these programs that are on the screen for the eye: there must be none."""
    out = []

    def cb(h, _):
        pid = W.DWORD(0)
        _u.GetWindowThreadProcessId(W.HWND(h), ctypes.byref(pid))
        if pid.value in pids and _u.IsWindowVisible(W.HWND(h)) and not _unseen(h) and _size(h) != (0, 0):
            name = ctypes.create_unicode_buffer(64)
            _u.GetClassNameW(W.HWND(h), name, 64)
            out.append(name.value)
        return True
    _u.EnumWindows(_ENUM(cb), 0)
    return out


def selftest(win) -> dict:
    """win: what the self-tests use of the window (evaluate_js, app)."""
    app = win.app
    fs, h, js = app.full, app.hwnd, win.evaluate_js
    dur, ease = winmotion.DUR_MS, winmotion.EASE
    out: dict = {"ok": False, "dur": dur}
    front = [0]
    stop_watch = threading.Event()

    def in_front():  # never the active window
        while not stop_watch.is_set():
            f = _u.GetForegroundWindow()
            if f and f == h:
                front[0] += 1
            time.sleep(0.01)

    def until(f, t=4.0):
        end = time.time() + t
        while time.time() < end:
            if f():
                return True
            time.sleep(0.02)
        return False

    def zoomed():
        return bool(_u.IsZoomed(W.HWND(h)))

    def iconic():
        return bool(_u.IsIconic(W.HWND(h)))
    try:
        if not until(lambda: js("!!(window.easelFrame&&window.pywebview&&pywebview.api.win_frame&&document.querySelectorAll('.card').length)"), 20):
            out["error"] = "page not ready"
            return out
        if not app.hidden or not _unseen(h):
            out["error"] = "the window is not hidden: refused"
            return out
        until(lambda: fs.stage, 5)
        stage = fs.stage
        if not (stage and stage.ok):
            out["error"] = f"stage not started: {stage.error if stage else 'none'}"
            return out
        # the kit hides a window as a tool window, and Windows maximizes those over the taskbar: here it is an ordinary one again
        _u.SetWindowLongW(W.HWND(h), -20, _u.GetWindowLongW(W.HWND(h), -20) & ~0x80)
        threading.Thread(target=in_front, daemon=True).start()
        time.sleep(0.8)
        hz, pids = _hz(), {os.getpid(), app.shell.pid}
        per = 1000.0 / hz
        out["hz"], out["anim"] = hz, winmotion.anim_settings()
        r0 = _rect(h)
        out["rect"] = r0
        monitor, work = _screen(h)

        # is the window itself to be seen? The kit hides it once the stage covers it, not when the switch begins
        seen, real = [True], (app.shell.do, app.shell.post)

        def told(send, what, k, *a):
            if what == "see" and not k["on"]:
                seen[0] = False
            r = send(what, *a, **k)
            if what == "see" and k["on"]:
                seen[0] = True
            return r
        app.shell.do = lambda what, *a, **k: told(real[0], what, k, *a)
        app.shell.post = lambda what, *a, **k: told(real[1], what, k, *a)

        first = []  # a window that was never to be seen has no picture of itself yet: when does the first one come?
        t0 = time.time()
        while time.time() < t0 + 10:
            pic, _ms = winmotion.snapshot(h)
            first.append([round((time.time() - t0) * 1000), pic.stats() if pic else None])
            if pic:
                pic.free()
            if first[-1][1] and not first[-1][1]["blank"]:
                break
            time.sleep(0.25)
        out["firstPicture"] = [first[0], first[-1], len(first)]

        def press(i):
            js(f"document.getElementById('{i}').click();0")

        def idle():
            return seen[0] and not fs.hidden and not (stage.run or stage.hand or stage.shown)

        def watch(fn, kind, want=None, staged=True) -> dict:
            js("window.__rec=[];window.__recOn=1;(function f(){if(!window.__recOn)return;"
               "__rec.push([performance.timeOrigin+performance.now(),Math.round(innerWidth*devicePixelRatio),"
               "Math.round(innerHeight*devicePixelRatio)]);requestAnimationFrame(f)})();0")
            seq0, runs0 = fs.seq, len(stage.log)
            rows, stop, winmm = [], threading.Event(), ctypes.WinDLL("winmm")

            def probe():
                winmm.timeBeginPeriod(1)
                try:
                    nxt, k, vis = time.perf_counter(), 0, 0
                    while not stop.is_set():
                        if k % 50 == 0:
                            vis = len(_to_be_seen(pids))
                        k += 1
                        w, hh = _size(h)
                        rows.append([time.time() * 1000, int(not seen[0]), w, hh, int(stage.shown), vis])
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
            until(lambda: fs.seq > seq0, 1.0)
            until(lambda: idle() and any(e["ev"] == "reveal" and e["seq"] == fs.seq for e in list(fs.log)), 4.0)
            time.sleep(0.32)
            stop.set()
            th.join(2)
            fr = json.loads(js("window.__recOn=0;JSON.stringify(window.__rec||[])") or "[]")
            j, bad, bad_ms, hidden, hole, stage_ms, pt, vis_max = -1, 0, 0.0, 0, 0.0, 0.0, None, 0
            for t, cl, w, hh, sg, vis in rows:
                while j + 1 < len(fr) and fr[j + 1][0] <= t:
                    j += 1
                dt = 0.0 if pt is None else t - pt
                pt, vis_max = t, max(vis_max, vis)
                if cl:
                    hidden += 1
                    if not sg:
                        hole += dt
                elif not sg and j >= 0 and (abs(fr[j][1] - w) > 2 or abs(fr[j][2] - hh) > 2):
                    bad += 1
                    bad_ms += dt
                if sg:
                    stage_ms += dt
            ev = [e for e in list(fs.log) if e["seq"] > seq0]
            rv = [e for e in ev if e["ev"] == "reveal"]
            o = {"kind": kind, "samples": len(rows), "frames": len(fr), "bad": bad, "badMs": round(bad_ms), "hidden": hidden,
                 "holeMs": round(hole), "stageMs": round(stage_ms), "visibleMax": vis_max,
                 "events": [f"{e['ev']}:{e['why']}" for e in ev], "path": fs.path,
                 "sizes": len({(x[1], x[2]) for x in fr if x[0] >= t0}), "clickToShownMs": round(rv[0]["t"] - t0) if rv else None}
            runs = [r for r in list(stage.log)[runs0:] if r.get("seq", 0) > seq0]
            o["runs"] = len(runs)
            sr = next((r for r in runs if r.get("r1")), runs[0] if runs else None)
            if sr:
                evs, hr, cl = {e[0]: e[1] for e in sr.get("ev", [])}, sr.get("handRect"), winmotion.client_rect(h)
                o["hand"] = {"rect": hr, "client": cl, "px": max(abs(x - y) for x, y in zip(cl, hr)) if (cl and hr) else None,
                             "with": sr.get("handWith"), "pixels": sr.get("handPixels"), "end": sr.get("end"), "morphMs": sr.get("handT"),
                             "seqs": sr.get("seqs"), "snapMs": sr.get("snapMs"), "anim": sr.get("anim")}
                o["clickToStageMs"] = round(evs["stage"] - t0, 1) if "stage" in evs else None
                frs = sr.get("frames") or []
                gaps = sorted(frs[i][0] - frs[i - 1][0] for i in range(1, len(frs)))
                if gaps:
                    o["pace"] = {"frames": len(frs), "median": round(gaps[len(gaps) // 2], 2), "p95": round(gaps[int(len(gaps) * .95)], 2),
                                 "maxGap": round(gaps[-1], 2)}
                if sr.get("r1") and frs and sr.get("anim") and len(sr.get("seqs") or []) == 1:
                    err = 0.0
                    for fm in frs:
                        e = ease(min(1.0, max(0.0, fm[1] / dur)))
                        for i in range(4):
                            err = max(err, abs(fm[2 + i] - (sr["r0"][i] + (sr["r1"][i] - sr["r0"][i]) * e)))
                    o["way"] = {"errPx": round(err, 2), "endsOnTarget": hr == list(sr["r1"])}
            # one frame budget: the stage's own pace (p95 gap between its compositions), at least the display's period
            o["frameBudgetMs"] = round(max(per, (o.get("pace") or {}).get("p95", per)) + 1, 2)
            if staged:
                o["stageOk"] = bool(
                    sr and o["hand"]["px"] == 0 and o["hand"]["end"] == "handed" and (o["hand"]["pixels"] or {}).get("ok")
                    and rv and rv[0]["why"] == "stage" and o["hand"]["morphMs"] is not None
                    and (not sr.get("anim") or len(sr.get("seqs") or []) > 1 or (
                        abs(o["hand"]["morphMs"] - dur) <= o["frameBudgetMs"] and o.get("way", {}).get("errPx", 99) <= 1
                        and o["way"]["endsOnTarget"])))
            else:  # the plain switch: no stage at all, the window shown again by the page's own frame
                o["stageOk"] = not runs and stage_ms == 0 and bool(rv) and rv[0]["why"] == "frame"
                hole = 0.0
            o["ok"] = bool(o["bad"] == 0 and round(hole) == 0 and o["visibleMax"] == 0 and len(rows) >= 100
                           and any(e["ev"] == "cloak" for e in ev) and len(rv) == 1 and o["stageOk"] and idle())
            return o

        switches, rounds = [], []
        for _ in range(2):
            z = watch(lambda: press("wzoom"), "maximize", zoomed)
            z["fills"], z["max"] = list(winmotion.client_rect(h) or []) == work, zoomed()
            z2 = watch(lambda: press("wzoom"), "restore", lambda: not zoomed())
            z2["rectBack"] = _rect(h) == r0
            rounds.append({"maximize": z, "restore": z2, "ok": bool(z["ok"] and z["fills"] and z["max"] and z2["ok"] and z2["rectBack"])})
            switches += [z, z2]
        out["rounds"], out["firstMaximizeSettled"] = rounds, app.settling

        def double():
            press("wzoom")
            until(zoomed, 2)
            time.sleep(0.12)
            press("wzoom")
        d = watch(double, "second press 120 ms into a morph")
        until(lambda: not zoomed(), 1.0)
        until(idle, 3.0)
        d["rectBack"] = _rect(h) == r0 and not zoomed()
        d["ok"] = bool(d["ok"] and d["rectBack"] and d.get("hand") and len(d["hand"]["seqs"] or []) >= 2)
        out["reaim"] = d
        switches.append(d)

        # full screen: covers the monitor exactly and gives the same place back; the same out of a maximized window
        def bar(on):  # the page's button only answers again once its bar knows the new state
            return until(lambda: js("document.body.classList.contains('fs')") is on, 3)
        f = {"in": watch(lambda: press("wfull"), "full screen", lambda: fs.on and _rect(h) == monitor)}
        f["covers"] = _rect(h) == monitor and list(winmotion.client_rect(h) or []) == monitor
        f["page"] = json.loads(js("JSON.stringify([innerWidth*devicePixelRatio,innerHeight*devicePixelRatio].map(Math.round))"))
        f["barOn"] = bar(True)
        f["noDrag"] = app.api.win_drag("move").get("ok") is False
        f["out"] = watch(lambda: press("wfull"), "full screen off", lambda: not fs.on)
        f["barOff"] = bar(False)
        f["rectBack"] = _rect(h) == r0 and not zoomed()
        z = watch(lambda: press("wzoom"), "maximize before full screen", zoomed)
        f["in2"] = watch(lambda: press("wfull"), "full screen from maximized", lambda: fs.on and _rect(h) == monitor)
        f["covers2"] = _rect(h) == monitor
        bar(True)
        f["out2"] = watch(lambda: press("wfull"), "full screen off to maximized", lambda: not fs.on)
        f["maxBack"] = zoomed() and list(winmotion.client_rect(h) or []) == work
        bar(False)
        z2 = watch(lambda: press("wzoom"), "restore after full screen", lambda: not zoomed())
        f["rectBack2"] = _rect(h) == r0
        f["ok"] = bool(f["covers"] and f["page"] == [monitor[2] - monitor[0], monitor[3] - monitor[1]] and f["barOn"] and f["barOff"]
                       and f["noDrag"] and f["rectBack"] and f["covers2"] and f["maxBack"] and f["rectBack2"]
                       and all(x["ok"] for x in (f["in"], f["out"], z, f["in2"], f["out2"], z2)))
        out["full"] = f
        switches += [f["in"], f["out"], z, f["in2"], f["out2"], z2]

        os.environ["SUITE_STAGE_ANIM"] = "0"
        try:
            a1 = watch(lambda: press("wzoom"), "maximize, Windows' animations off", zoomed)
            a2 = watch(lambda: press("wzoom"), "restore, Windows' animations off", lambda: not zoomed())
        finally:
            os.environ.pop("SUITE_STAGE_ANIM")
        out["animOff"] = {"maximize": a1, "restore": a2, "rectBack": _rect(h) == r0,
                          "ok": bool(a1["ok"] and a2["ok"] and _rect(h) == r0 and (a1.get("hand") or {}).get("anim") is False)}
        app.reduce_motion = True
        try:
            b1 = watch(lambda: press("wzoom"), "maximize, Reduce motion", zoomed, staged=False)
            b2 = watch(lambda: press("wzoom"), "restore, Reduce motion", lambda: not zoomed(), staged=False)
        finally:
            app.reduce_motion = False
        out["reduced"] = {"maximize": b1, "restore": b2, "rectBack": _rect(h) == r0, "ok": bool(b1["ok"] and b2["ok"] and _rect(h) == r0)}
        switches += [a1, a2, b1, b2]

        def minimize():
            _u.EnableWindow(W.HWND(h), True)  # a test's window is switched off, and Windows gives such a one no commands
            press("wmin")
            ok = until(iconic)
            _u.EnableWindow(W.HWND(h), False)
            return ok

        def back_up():
            _u.ShowWindow(W.HWND(h), 4)  # as a press on the taskbar button, without taking the focus
        mn = {}
        minimize()
        mn["min"] = until(iconic)
        time.sleep(0.3)
        back_up()
        mn["restored"] = until(lambda: not iconic())
        time.sleep(0.4)
        mn["rectBack"] = _rect(h) == r0
        mn["ok"] = bool(mn["min"] and mn["restored"] and mn["rectBack"] and idle())
        out["minimize"] = mn

        mm, runs0 = {}, len(stage.log)
        press("wzoom")
        until(lambda: stage.run, 2)
        time.sleep(0.15)
        mm["activeAt150ms"] = bool(stage.run or stage.hand)
        minimize()
        mm["min"] = until(iconic)
        until(idle, 1)
        mm["ends"] = [r.get("end") for r in list(stage.log)[runs0:]]
        mm["stageGone"], mm["hiddenWhileMin"] = not (stage.run or stage.hand or stage.shown), bool(fs.hidden)
        back_up()
        mm["restored"] = until(lambda: not iconic())
        time.sleep(0.5)
        if zoomed():
            mm["after"] = watch(lambda: press("wzoom"), "restore after the minimize", lambda: not zoomed())
        mm["rectBack"] = _rect(h) == r0
        mm["ok"] = bool(mm["activeAt150ms"] and mm["min"] and mm["ends"] == ["minimize"] and mm["restored"] and mm["stageGone"]
                        and not mm["hiddenWhileMin"] and mm["rectBack"] and idle() and (mm.get("after") or {"ok": True})["ok"])
        out["midMorphMinimize"] = mm

        time.sleep(0.2)
        left = {"stageActive": bool(stage.run or stage.hand), "stageShown": bool(stage.shown), "stageWindowVisible": bool(stage.S and _u.IsWindowVisible(W.HWND(stage.S)) and not _unseen(stage.S)),
                "hidden": fs.hidden, "visibleWindows": _to_be_seen(pids), "inFront": front[0], "stillUnseen": _unseen(h),
                "stageError": stage.error, "rect": _rect(h)}
        left["ok"] = bool(not left["stageActive"] and not left["stageShown"] and not left["stageWindowVisible"] and not left["hidden"]
                          and not left["visibleWindows"] and not front[0] and left["stillUnseen"] and left["rect"] == r0)
        out["left"] = left

        def mx(k, sub=None):
            v = [(s.get(sub) or {}).get(k) if sub else s.get(k) for s in switches]
            v = [x for x in v if isinstance(x, (int, float))]
            return max(v) if v else None
        out["summary"] = {"switches": len(switches), "failed": [s["kind"] for s in switches if not s["ok"]], "holeMsMax": mx("holeMs"),
                          "badMsMax": mx("badMs"), "clickToStageMsMax": mx("clickToStageMs"), "clickToShownMsMax": mx("clickToShownMs"),
                          "morphMs": [(s.get("hand") or {}).get("morphMs") for s in switches], "maxFrameGapMs": mx("maxGap", "pace"),
                          "wayErrPxMax": mx("errPx", "way"), "handPxMax": mx("px", "hand"), "framePeriodMs": round(per, 2)}
        out["ok"] = bool(all(r["ok"] for r in rounds) and all(out[k]["ok"] for k in ("full", "reaim", "animOff", "reduced", "minimize", "midMorphMinimize", "left")))
    except Exception:  # noqa: BLE001
        out["ok"], out["error"] = False, traceback.format_exc()
    finally:
        stop_watch.set()
    return out
