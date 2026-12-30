"""Easel's window part, hidden, round a small made-up page: not Easel's own page.
Run under the lock: python -B window_test.py. One line per check, ends with 1 if one failed."""
import ctypes
import importlib
import json
import os
import shutil
import subprocess
import sys
import tempfile
import threading
import time
from ctypes import wintypes as W
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

sys.dont_write_bytecode = True
HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent.parent))
window = importlib.import_module("easelwin.window")
u = ctypes.WinDLL("user32")
bad, last, said = [], ["start"], []


def check(name, ok, more=""):
    last[0] = name
    print(("ok    " if ok else "FAIL  ") + name + (f"  {more}" if not ok else ""), flush=True)
    if not ok:
        bad.append(name)


def wait(f, s=10):
    end = time.monotonic() + s
    while time.monotonic() < end:
        if f():
            return True
        time.sleep(0.05)
    return False


def rect(h):
    r = W.RECT()
    u.GetWindowRect(W.HWND(h), ctypes.byref(r))
    return [r.left, r.top, r.right, r.bottom]


def end_page(app):
    """Ends only the process that draws this test's own page: it names this test's own profile folder."""
    ask = f"ConvertTo-Json -Compress @(Get-CimInstance Win32_Process -Filter 'ParentProcessId={app.shell.pid}' | Select-Object ProcessId, Name, CommandLine)"
    r = subprocess.run(["powershell", "-NoProfile", "-Command", ask], capture_output=True, text=True, timeout=60, creationflags=0x08000000)
    own, n = f"--user-data-dir={(app.data / '.window').resolve()} ".lower(), 0
    for p in json.loads(r.stdout or "[]"):
        line = (p["CommandLine"] or "").replace('"', "").lower() + " "
        if p["Name"].lower() == "electron.exe" and own in line and "--type=renderer " in line:
            n += 1
            subprocess.run(["taskkill", "/PID", str(p["ProcessId"]), "/F"], capture_output=True, timeout=60, creationflags=0x08000000)
    return n


def serve(app):
    class H(BaseHTTPRequestHandler):
        def do_GET(self):
            body = ("<!doctype html><html><head><meta charset=utf-8><title>made up</title><script>" + window.head_script(app.page.start())
                    + "</script><script>window.first=window.EaselStore&&EaselStore.get('view','none');" + window.FRAME_JS + "</script></head><body>hello</body></html>").encode()
            self.send_response(200)
            self.send_header("Content-Type", "text/html; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        def log_message(self, *a):
            pass
    s = ThreadingHTTPServer(("127.0.0.1", 0), H)
    threading.Thread(target=s.serve_forever, daemon=True).start()
    return s


def round_(data, drive, **more):
    app = window.App(data, said.append, hidden=True, **more)
    srv = serve(app)

    def go(app):
        try:
            check("window opens and shows the page", app.ready.wait(40))
            drive(app)
        except Exception as e:
            check(f"no error in the test after: {last[0]}", False, repr(e))
        finally:
            app.shell.post("close")

    def watch():
        while not (app.shell and app.shell.gone.is_set()):
            if app.hwnd and u.GetForegroundWindow() == app.hwnd:
                print("FAIL  took the focus, stopped at once after:", last[0], flush=True)
                os._exit(1)
            time.sleep(0.02)
    threading.Thread(target=watch, daemon=True).start()
    try:
        other = window.App(data, said.append, hidden=True)
        check("the lock is free, then held", app.lock() and not other.lock())
        app.unlock()
        check("a start that takes over holds it too", app.lock() is False)
        other.unlock()
        lost = app.run(f"http://127.0.0.1:{srv.server_port}/", then=go)
        check("ends cleanly", lost == "", lost)
    finally:
        app.unlock()
        srv.shutdown()
        srv.server_close()
    return app


def main():
    data = Path(tempfile.mkdtemp(prefix="easel-window-"))

    def keep():
        for left in range(20, -1, -1):
            try:
                return json.loads((data / "page.json").read_text(encoding="utf-8"))["v"]
            except PermissionError:  # just being replaced by the app: Windows refuses that for a moment
                if not left:
                    raise
                time.sleep(0.05)
    (data / "window.json").write_text(json.dumps({"x": 120, "y": 90, "width": 1100, "height": 700, "maximized": False}))
    (data / "settings.json").write_text(json.dumps({"theme": "light"}))
    sizes = iter([(0, 0, 9, 7), (0, 0, 9, 7), (0, 0, 9, 9)])
    check("a size that is corrected a moment later is waited for", window.settled(lambda: next(sizes), (0, 0, 9, 9), 5) is True and next(sizes, None) is None)
    t = time.monotonic()
    check("one that stays is not waited for long", window.settled(lambda: (0, 0, 9, 7), (0, 0, 9, 9)) is False and time.monotonic() - t < 1)
    own = HERE.parent
    kit = next((p / n for p in HERE.parents for n in ("kit", "claude app/kit") if (p / n / "shell/suiteparts.py").is_file()), None)
    if kit:
        apart = [n for n in ("shell/suitewin.py", "shell/shellwin.py", "shell/suiteparts.py", "winmotion.py") if (kit / n).read_bytes() != (own / Path(n).name).read_bytes()]
        check("the shared files are the kit's", not apart, apart)
    else:
        print("      NOT CHECKED: the shared files against the kit, which is not beside this folder")
    nasty = '</script><script>window.hacked=1</script>'

    def one(app):
        js = app.shell.js
        check("the old choices are there before the page's own script runs", js("first") == "anims", js("first"))
        check("text from a choice stays text", js("window.hacked===undefined&&EaselStore.get('rvlast')") == nasty)
        p = app.place()
        check("the place of 1.2.4 is taken over", p and list(p["rect"]) == [120, 90, 1220, 790] and app.theme == "light", p)
        js("EaselStore.set('zoom',2);EaselStore.set('zoom',3);EaselStore.drop('rvlast');1")
        check("a choice is on the disk", wait(lambda: keep().get("zoom") == "3" and "rvlast" not in keep(), 5), keep())
        n = app.refused
        check("other names are refused", js("pywebview.api.page_keep({secret:'1'}).then(()=>1,()=>2)") == 2 and js("pywebview.api.win_theme('dark').then(()=>1,()=>2)") == 2 and app.refused == n + 2)
        s = js("pywebview.api.win_state()")
        check("the page learns it has a window", s.get("chrome") is True and s.get("canFull") is True, s)
        # the text menu's messages; a hidden window has a stand-in for the clipboard
        js("document.body.innerHTML='<textarea id=t>one two</textarea>';t.focus();t.setSelectionRange(0,3);1")
        n = app.refused
        check("copy, then paste at the end", js("(async()=>{const e=pywebview.api.win_edit;await e('copy');t.setSelectionRange(7,7);await e('paste');return t.value})()") == "one twoone", js("t.value"))
        check("cut takes out what is marked", js("t.setSelectionRange(3,7);pywebview.api.win_edit('cut').then(()=>1)") == 1 and wait(lambda: js("t.value") == "oneone", 5), js("t.value"))  # the browser cuts a moment after it was asked to
        check("nothing else goes that way", js("pywebview.api.win_edit('reload').then(()=>1,()=>2)") == 2 and app.refused == n + 1)
        was, aims, moved = rect(app.hwnd), [], window.suitewin.Window._size_moved
        # stripes, so that there is a picture to morph from: one of a single colour counts as none, and the log says so
        js("document.body.style.cssText='margin:0;height:100vh;background:repeating-linear-gradient(90deg,#234 0 37px,#e85 37px 90px)';1")
        # what the kit reads as the morph's target
        window.suitewin.Window._size_moved = lambda w, seq: (aims.append(window.winmotion.client_rect(w.hwnd)), moved(w, seq))[1]
        for why, call, inside in (("maximize", "win_zoom", lambda: app.win_state()["max"]), ("full screen", "win_fullscreen", lambda: app.full.on)):
            js(f"pywebview.api.{call}().then(()=>easelFrame());1")
            check(why, wait(lambda: inside() and not app.full.hidden, 8), app.win_state())
            time.sleep(0.6)
            js(f"pywebview.api.{call}().then(()=>easelFrame());1")
            check(f"{why} and back to the same place", wait(lambda: not inside() and not app.full.hidden and rect(app.hwnd) == was, 8), [was, rect(app.hwnd)])
            time.sleep(0.6)
        window.suitewin.Window._size_moved = moved
        check("each of the four switches had its morph", [x["path"] for x in app.full.log if x["ev"] == "cloak"] == ["stage"] * 4, app.full.log)
        ok, area = app.settling or (None, None), window.work_area(app.hwnd)  # (ok False: this PC's taskbar hides itself)
        check("the first maximize aims at the place the page ends up at", ok[0] is not None and aims and area and (aims[0] == area) is ok[0], [ok, aims, area])
        print(f"      size settled: {app.settling}")
        app.look("dark", True)
        check("new settings reach the window", app.theme == "dark" and app.reduce_motion is True and json.loads((data / "settings.json").read_text()) == {"theme": "light"})
        js("window.stay=1;location.href='https://example.invalid/';1")
        check("the window goes nowhere else", wait(lambda: any("example.invalid" in b for b in app.blocked), 8) and js("stay") == 1, app.blocked)
        js("window.open('/f/abc');1")
        check("no window without a press", wait(lambda: any("/f/abc" in b for b in app.blocked), 8) and not app.links, [app.blocked, app.links])
        app.ready.clear()
        check("the page's process is ended", end_page(app) == 1)
        check("the page comes back with its choices", app.ready.wait(30) and wait(lambda: js("window.EaselStore&&EaselStore.get('zoom')") == "3", 10))
        js("for(let i=0;i<300;i++)EaselStore.set('sent:made-up:'+i,'1');EaselStore.set('view','reqs');1")  # and closed at once

    try:
        app = window.App(data, said.append, hidden=True)
        app._write("page.json", {"n": 1, "v": {"view": "anims", "rvlast": nasty}})
        round_(data, one)
        v = keep()
        check("what was chosen just before closing is kept", v.get("view") == "reqs" and sum(k.startswith("sent:") for k in v) == 300, len(v))
        w = json.loads((data / "window.json").read_text())
        check("the place is kept in the new form", w.get("rect") == [120, 90, 1220, 790] and w.get("max") is False, w)

        def two(app):
            check("the next start, on another port, shows it at once", app.shell.js("first") == "reqs")
            (data / "page.json").unlink()
            (data / "page.json").mkdir()  # can't be read or written now
            app.shell.js("EaselStore.set('sort','name');1")
            check("the disk really refuses it", wait(lambda: any("PermissionError" in s for s in said), 6))
            (data / "page.json").rmdir()
        round_(data, two)
        check("a choice that could not be saved is sent again until it is", keep().get("sort") == "name", keep())
        check("the log has the crash and the failed saves only", all("page-gone" in s or "PermissionError" in s for s in said), [s[-160:] for s in said])
    finally:
        for _ in range(20):
            shutil.rmtree(data, ignore_errors=True)
            if not data.exists():
                break
            time.sleep(0.25)
    check("nothing is left behind", not data.exists())
    print(f"{len(bad)} failed" if bad else "all ok")
    return 1 if bad else 0


sys.exit(main())
