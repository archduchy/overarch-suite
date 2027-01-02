"""The app's window, hidden (nothing to see, never active, no taskbar button), with a host and folders of its own in the temp folder.
Run: node tests/home-lock.mjs python -B tests/window_test.py      Ends with 0 and WORKS, or 1 and what failed."""
import ctypes
import json
import shutil
import subprocess
import sys
import tempfile
import threading
import time
import traceback
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
from app import window as w  # noqa: E402

TMP = Path(tempfile.mkdtemp(prefix="commons-window-"))
ok, bad, pids = [], [], {}


def check(name, good, more=""):
    (ok if good else bad).append(name)
    print(("ok  " if good else "BAD ") + name + ("" if good and not more else f"   {more}"), flush=True)
    return good


def until(f, limit=15.0):
    end = time.time() + limit
    while time.time() < end:
        v = f()
        if v:
            return v
        time.sleep(0.08)
    return None


def alive(pid):
    k = ctypes.windll.kernel32
    h = k.OpenProcess(0x1000, False, pid)
    if not h:
        return False
    code = ctypes.c_ulong()
    k.GetExitCodeProcess(h, ctypes.byref(code))
    k.CloseHandle(h)
    return code.value == 259


def drive(app):
    js = app.js
    key = lambda: app.url.split("#host=")[1]

    def api(what, body=None):
        q = urllib.request.Request(app.origin + "/api/host/" + what, headers={"x-key": key()}, data=None if body is None else json.dumps(body).encode())
        with urllib.request.build_opener(urllib.request.ProxyHandler({})).open(q, timeout=5) as a:
            return json.load(a)

    def later(expr):  # the value of a promise
        js(f"window.__r=null;Promise.resolve({expr}).then(v=>window.__r=JSON.stringify(v===undefined?null:v),e=>window.__r=JSON.stringify('error: '+e));0")
        r = until(lambda: js("window.__r"), 6)
        return json.loads(r) if r else None
    shown = lambda t: until(lambda: js(f"document.body.innerText.includes({json.dumps(t)})"))
    press = lambda t: js(f"(()=>{{const b=[...document.querySelectorAll('.dialog button,button')].find(b=>b.textContent.trim()==={json.dumps(t)}&&!b.closest('.leaving'));if(b)b.click();return !!b}})()")
    home = lambda: until(lambda: js("location.pathname==='/'&&!!document.querySelector('#wclose')&&!document.querySelector('.tabs').hidden"), 20)

    guest = None
    try:
        began = time.time()
        check("start: the host runs and the home page is there with the window's buttons", home(), f"{time.time() - began:.1f} s after the first page")
        pids["host"] = app.host.proc.pid
        pids["engine"] = app.shell.pid
        check("the key is not in the address and is kept for the board page", js("location.hash===''&&(localStorage.getItem('hostkey')||'').length>20"))
        with urllib.request.urlopen(app.origin + "/", timeout=5) as a:
            policy = a.headers["Content-Security-Policy"]
        check("the policy is the strict one", "script-src 'self';" in policy and "unsafe-eval" not in policy)
        check("the page itself still may not make scripts from text", js("(()=>{const s=document.createElement('script');s.textContent='window.__evil=1';document.body.append(s);s.remove();return !window.__evil})()"))
        st = later("Suite.call('win_state')")
        check("bridge: the page calls the window and gets an answer", isinstance(st, dict) and "max" in st, st)
        js("Look.set('light');0")
        check("bridge: the look reaches the window", until(lambda: app.theme == "light"))
        js("Look.set('dark');0")
        until(lambda: app.theme == "dark")
        n = app.refused
        said = [later(f"pywebview.api.{call}") for call in ("win_theme('evil')", "page_keep({hostkey:'x'})", "page_keep({'link:abc':'x'})", "save_begin('../x')", "host_again(1)")]
        check("bridge: anything else is refused", app.refused == n + 5 and all(str(x).startswith("error: ") for x in said), f"{app.refused - n} {said}")
        check("bridge: a name it does not have is not there", js("Object.keys(pywebview.api).filter(k=>!/^(win_|host_again$|end_now$|page_start$|page_keep$|save_begin$|save_part$|save_end$|save_show$)/.test(k)).join()+typeof pywebview.api.run_anything") == "undefined")
        js("location.href='http://127.0.0.1:9/elsewhere';0")
        check("the window goes to no other page", until(lambda: app.blocked) and js("location.origin") == app.origin, app.blocked)
        r = later("Suite.call('win_zoom')")
        check("maximise: the page is shown again afterwards", r and until(lambda: js("document.body.classList.contains('maxed')")) and until(lambda: not app.full.hidden))
        later("Suite.call('win_zoom')")

        board = api("boards", {"name": "Window test"})["id"]
        links = api(f"boards/{board}/links")["links"]
        shown("Window test")
        app.saving.to = TMP
        js("document.querySelector('#boards .iconbtn').click();0")
        time.sleep(0.4)
        js("[...document.querySelectorAll('.menu .item')].find(n=>n.textContent==='Save as a file').click();0")
        f = until(lambda: app.saving.done)
        check("save as a file goes through the window", f and json.loads(Path(f[0]).read_text(encoding="utf-8"))["name"] == "Window test", f)

        js("[...document.querySelectorAll('.toast button')].find(n=>n.textContent==='Show in folder').click();0")
        check("show in folder: the saved file, and nothing else", until(lambda: app.saving.shown == f) and later("pywebview.api.save_show('../x')") == {"ok": False} and app.saving.shown == f, app.saving.shown)

        if (ROOT / "app" / "page" / "board.html").is_file():
            app.go(app.origin + "/b/" + board)
            got = until(lambda: js("location.pathname.startsWith('/b/')&&document.readyState==='complete'"), 15)
            check("the board page is there with the window's buttons, and the bridge works on it", got and until(lambda: js("!!document.querySelector('#wclose')&&!document.querySelector('#gear')")) and isinstance(later("Suite.call('win_state')"), dict))
            app.go(app.origin + "/")
            home()

        second = w.App(boards=TMP / "boards", data=TMP / "second", hidden=True, port=0)
        check("a second start only brings the first one forward", second.first() is False and until(lambda: app.brought > 0))

        old, port = app.host.proc.pid, app.origin
        app.host.proc.kill()
        check("a host that dies is started again once, at the same address, and that is said", until(lambda: app.restarts == 1, 25) and app.origin == port and app.host.proc.pid != old and shown("The host had stopped"))
        check("the board is still there", any(b["id"] == board for b in api("state")["boards"]))
        app.host.proc.kill()
        check("the second time it is said and not hidden", until(lambda: app.local == "problem", 15) and shown("The boards stopped again"))
        check("Try again starts it", press("Try again") and until(lambda: app.host.alive(), 20) and home())
        pids["host2"] = app.host.proc.pid

        guest = subprocess.Popen([w.find_node(), str(ROOT / "tests" / "window_guest.mjs"), str(app.origin.rsplit(":", 1)[1]), board, links["edit"]],
                                 stdin=subprocess.PIPE, stdout=subprocess.PIPE, creationflags=0x08000000)
        guest.stdout.readline()
        check("a guest on a board is counted, the host is not", app.guests() == 1, app.guests())
        later("Suite.call('win_close')")
        check("closing asks first while a guest is on", shown("Close for everybody?") and app.host.alive())
        time.sleep(0.6)
        check("Keep open keeps it open", press("Keep open") and not until(lambda: app.ending, 1.5))
        time.sleep(0.6)
        later("Suite.call('win_close')")
        shown("Close for everybody?")
        time.sleep(0.6)
        check("Close the app closes it, and the host ends", press("Close the app") is not False and until(lambda: app.ending, 10))
    except Exception:
        bad.append("the test itself")
        traceback.print_exc()
    finally:
        if guest:
            guest.stdin.close()
            try:
                guest.wait(5)
            except subprocess.TimeoutExpired:
                guest.kill()
        app.end_now()


def main():
    app = w.App(boards=TMP / "boards", data=TMP / "window", hidden=True, port=0)
    stuck = threading.Timer(240, lambda: (print("BAD the window did not end in 4 minutes", flush=True), app.host and app.host.proc.kill(), __import__("os")._exit(1)))
    stuck.daemon = True
    stuck.start()
    front = ctypes.windll.user32.GetForegroundWindow
    app.run(then=drive)
    check("this window was never the active one", front() != app.hwnd)
    check("the lock file of the host is gone: it ended cleanly", not (TMP / "boards" / "host.lock").exists())
    left = {k: p for k, p in pids.items() if p and p is not True and not until(lambda: not alive(p), 8)}
    check("no process is left", not left and len(pids) == 3, left or pids)
    log = (TMP / "window" / "app.log").read_text(encoding="utf-8") if (TMP / "window" / "app.log").is_file() else ""
    check("no key and no error in the log", "Traceback" not in log and not __import__("re").search(r"#host=\w", log), log[-1500:] if "Traceback" in log else "")
    for _ in range(10):
        shutil.rmtree(TMP, ignore_errors=True)
        if not TMP.exists():
            break
        time.sleep(0.5)
    print(f"{'BROKEN' if bad else 'WORKS'}: {len(ok)} of {len(ok) + len(bad)}" + (f", bad: {bad}" if bad else ""), flush=True)
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main())
