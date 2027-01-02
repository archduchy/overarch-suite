'Details left out.'
import ctypes
import importlib.util
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import threading
import time
import traceback
import urllib.error
import urllib.request
from ctypes import wintypes as W
from pathlib import Path

sys.dont_write_bytecode = True
HERE = Path(__file__).resolve().parent
PIPE = HERE.parent.parent
CODE = PIPE.parent.parent
PORT = 9480
u = ctypes.WinDLL("user32")
CLOSE, SYSCOMMAND, SC_CLOSE = 0x0010, 0x0112, 0xF060


def until(f, s=10.0):
    end = time.monotonic() + s
    while time.monotonic() < end:
        if f():
            return True
        time.sleep(0.05)
    return False


# ---------------------------------------------------------------- one start of Easel, in a program of its own
def child(part, root, port):
    """Easel's main() with a hidden window; what the part finds goes to stdout, one JSON line each."""
    sys.path.insert(0, str(PIPE))
    import pixelhub as hub
    import pixelver
    from easelwin import window
    out = threading.Lock()

    def say(name, ok, more=None):
        with out:
            print(json.dumps([name, bool(ok), None if ok else repr(more)[:600]]), flush=True)
    boxes, made, tmp = [], [], Path(root)
    pixelver.backup_async = lambda *a, **k: None
    window.message_box = lambda text, name="": boxes.append(text)
    hub.webbrowser.open = lambda *a, **k: say("no browser is opened", False, a)

    class App(window.App):
        def __init__(self, *a, **k):
            super().__init__(*a, **{**k, "hidden": True})
            made.append(self)

        def run(self, *a, then=None, **k):
            def both(win):
                def drive():
                    try:
                        PARTS[part](Hand(win, hub, say, tmp, boxes))
                    except Exception:
                        say(f"no error in {part}", False, traceback.format_exc()[-500:])
                        win.sure = True
                        win.shell.post("close")
                threading.Thread(target=drive, daemon=True).start()
                threading.Thread(target=watch, args=(win,), daemon=True).start()
                then(win)
            return super().run(*a, then=both, **k)

    def watch(win):
        while not win.shell.gone.is_set():
            if win.hwnd and u.GetForegroundWindow() == win.hwnd:
                say("never takes the focus", False, part)
                os._exit(1)
            time.sleep(0.02)
    window.App = App
    suitewin, notes = window.suitewin, []

    class Note(suitewin.StillClosing):
        """The kit's box, not shown; the stand-in app of this test has a name of its own (App.app_id)."""
        def __init__(self, title, app_id, quiet=False):
            notes.append((title, app_id))
            super().__init__(title, (Path(root) / "app-id").read_text(), quiet)

        def _show(self):
            notes.append(self.text())
    suitewin.StillClosing = Note
    if part == "nodraw":
        hub.DRAW_WAIT = 3
        real = hub.page
        hub.page = lambda: re.sub(r"<script>.*?</script>", "", real(), flags=re.S)
    code = None
    try:
        code = hub.main([str(root), "--app", "--port", str(port)])
    except RuntimeError as e:
        say("a page that never draws ends this start, so that the launcher takes an earlier version", part == "nodraw" and "did not draw" in str(e), e)
    if part == "nodraw":
        say("and shows no message of its own", boxes == [] and code is None, [boxes, code])
    if part == "lost":
        say("the window ended by itself: Easel says so, once", len(boxes) == 1 and "ended by itself" in boxes[0], boxes)
    if part in ("second", "never"):
        say("a second start opens no window" if part == "second" else "opened once", len(made) == (0 if part == "second" else 1) and code == 0, [len(made), code])
    if part == "second":
        say("and no box: the first one is not closing", notes == [(hub.APP_NAME, hub.APP_ID)], notes)
    if part == "third":
        say("the wait for the closing one is said in a box, once", len(notes) == 2 and notes[0] == (hub.APP_NAME, hub.APP_ID) and "is still closing" in notes[1], notes)
    if made and part != "nodraw":
        say("the lock is given back", made[0].mutex is None)


class Hand:
    def __init__(self, app, hub, say, root, boxes):
        self.app, self.hub, self.check, self.root, self.boxes = app, hub, say, root, boxes
        until(lambda: app.hwnd, 40)
        self.h = W.HWND(app.hwnd)

    def js(self, code):
        return self.app.shell.js(code, timeout=30)

    def drawn(self):
        ok = self.app.ready.wait(60) and until(lambda: self.js("!!(window.EaselStore&&window.easelTyped&&document.querySelectorAll('.card').length)") is True, 60)
        self.check("the page draws its cards", ok)
        return ok

    def kept(self):
        try:
            return json.loads((self.root / ".pixelhub" / "page.json").read_text(encoding="utf-8"))["v"]
        except (FileNotFoundError, PermissionError):  # not there yet, or just being replaced
            return {}

    def there(self):
        return bool(u.IsWindow(self.h)) and not self.app.shell.gone.is_set()

    def post(self, msg, wp=0):
        u.PostMessageW(self.h, msg, wp, 0)

    def taskbar(self):
        """What Alt+F4 and the taskbar send. A hidden window is switched off, and Windows gives such a window no commands."""
        u.EnableWindow(self.h, True)
        got = ctypes.c_size_t()
        u.SendMessageTimeoutW(self.h, SYSCOMMAND, SC_CLOSE, 0, 2, 5000, ctypes.byref(got))
        u.EnableWindow(self.h, False)


def first(t):
    """The first start of 1.3.0: the choices of the old window's profile."""
    if not t.drawn():
        return
    t.check("the old window's choices are on the page", t.js("[EaselStore.get('view',''),EaselStore.get('q:anims',''),document.querySelector('.view.on').id]") == ["reqs", "", "v-reqs"],
            t.js("[EaselStore.get('view',''),document.querySelector('.view.on').id]"))
    t.check("they are kept in Easel's folder", until(lambda: t.kept().get("view") == "reqs", 5), t.kept())
    t.js("document.querySelector('[data-v=\"anims\"]').click()")
    t.check("a press on a tab is kept", until(lambda: t.kept().get("view") == "anims", 5), t.kept())
    t.check("nothing goes to the browser's own storage", t.js("Object.keys(localStorage).filter(k=>k.startsWith('pah')).length") == 0)
    # files from Explorer
    js = """(async()=>{const c=document.createElement('canvas');c.width=60;c.height=80;const x=c.getContext('2d');x.fillStyle='#00ff00';x.fillRect(0,0,60,80);
 x.fillStyle='#783c1e';x.fillRect(10,10,20,30);const f=new File([await new Promise(r=>c.toBlob(r,'image/png'))],'%s',{type:'image/png'}),d=new DataTransfer();d.items.add(f);
 const el=%s,over=new DragEvent('dragover',{bubbles:true,cancelable:true,dataTransfer:d}),drop=new DragEvent('drop',{bubbles:true,cancelable:true,dataTransfer:d});
 el.dispatchEvent(over);el.dispatchEvent(drop);await new Promise(r=>setTimeout(r,400));return [over.defaultPrevented,drop.defaultPrevented,document.querySelectorAll('.xdrow').length]})()"""
    t.js("window.stay=1;document.querySelector('[data-v=\"reqs\"]').click();1")
    until(lambda: t.js("!!document.querySelector('.view.on .card.req')") is True, 10)
    t.check("a file dropped beside the cards changes nothing", t.js(js % ("a.png", "document.body")) == [True, True, 0] and t.js("window.stay") == 1)
    if t.js("!!(MORE.s&&MORE.s.check)"):
        got = t.js(js % ("wave-arm-2.png", "[...document.querySelectorAll('.card.req')].find(c=>c._r.results.some(x=>x.name==='wave-arm-2.png'))"))
        t.check("a file dropped on its request is taken", got == [True, True, 1], got)
        t.js("[...document.querySelectorAll('button')].find(b=>b.textContent==='Check and file').click();1")
        f = t.root / "source" / "wave-arm-2.png"
        t.check("and filed", until(lambda: f.is_file() or t.js("[...document.querySelectorAll('.xsay')].some(x=>x.textContent&&!x.textContent.startsWith('Checking'))"), 40)
                and (f.is_file() or bool(t.js("document.querySelector('.xsay').textContent"))))
        t.js("MODALS.slice().forEach(m=>m.close(null));1")
    # links
    got, real = [], t.app.open_link
    t.app.open_link = lambda m: got.append(m) or True
    t.js("document.querySelector('[data-v=\"anims\"]').click();1")
    until(lambda: t.js("!!document.querySelector('.card .files a')") is True, 10)
    href = t.js("(()=>{const a=document.querySelector('.card .files a');a.click();return a.href})()")
    until(lambda: got, 5)
    t.app.open_link = real
    t.check("a file's link goes to the owner's own browser, the window stays", len(got) == 1 and got[0].get("url") == href and "/f/" in href and t.js("window.stay") == 1, [got, href])
    t.check("but only after a real press", real({"url": href, "gesture": False}) is False and real({"url": href, "gesture": True}) is True)
    # the server's pass
    port, secret = t.app.url.rsplit(":", 1)[1].strip("/"), t.app.secret

    def get(path, **head):
        try:
            with urllib.request.build_opener(urllib.request.ProxyHandler({})).open(urllib.request.Request(f"http://127.0.0.1:{port}{path}", headers=head), timeout=10) as r:
                return r.status, r.read()
        except urllib.error.HTTPError as e:
            return e.code, e.read()
    t.check("another program without the pass gets nothing", len(secret) >= 40 and get("/api/state", **{"X-Hub": "1"})[0] == 403 and get(href.split(port, 1)[1])[0] == 403
            and json.loads(get("/api/hello")[1]) == {"hub": "pixelhub"}, [get("/api/state", **{"X-Hub": "1"})[0], get("/api/hello")])
    mine = t.app.outside(href)
    t.check("the file that was clicked opens in the owner's browser all the same", get(mine.split(port, 1)[1])[0] == 200 and secret not in mine, mine.replace(secret, "PASS"))
    seen = t.js("[location.href,document.title,document.cookie,document.documentElement.outerHTML,JSON.stringify({...localStorage}),String(history.length)]")
    t.check("the pass is in no address, title or page text", not any(secret in x for x in seen) and seen[0] == t.app.url and seen[2] == "" and seen[5] == "1", [seen[0], seen[1], seen[2], seen[5]])
    line = subprocess.run(["powershell", "-NoProfile", "-Command", f"(Get-CimInstance Win32_Process -Filter 'ParentProcessId={os.getpid()} or ProcessId={os.getpid()}').CommandLine"],
                          capture_output=True, text=True, creationflags=0x08000000).stdout
    t.check("nor in a program's arguments", len(line) > 20 and secret not in line, len(line))
    log = t.root / ".pixelhub" / "app.log"
    t.check("nor in the log", not log.exists() or secret not in log.read_text(encoding="utf-8", errors="replace"))
    # what the old window left behind
    p = t.app.place()
    t.check("the window's place is taken over", p and list(p["rect"]) == [100, 80, 1200, 780], p)
    t.check("so is the look", t.app.theme == "light" and t.js("document.documentElement.classList.contains('light')") is True)
    t.js("EaselStore.set('rvbg','green');1")
    t.post(CLOSE)
    t.check("a close message closes it", until(lambda: not t.there(), 10))


def typed(t):
    """Closing with a review note that isn't saved."""
    if not t.drawn():
        return
    t.check("what was chosen just before closing is there again", t.js("EaselStore.get('rvbg','')") == "green")
    t.check("nothing typed: nothing to ask", t.js("easelTyped()") is False)
    said, real, answer = [], t.app.shell.do, [0]

    def do(what, *a, **k):
        if what == "ask":
            said.append(k["options"])
            r = real(what, *a, **k)  # the window program's own box; a hidden one answers with its cancel button
            return answer[0] if answer[0] else r
        return real(what, *a, **k)
    t.app.shell.do = do
    t.js("rvOpen(MORE.all.find(a=>a.name==='wave'));1")
    t.check("the review opens", until(lambda: t.js("!!(RW.on&&RW.A&&RW.A.m.name==='wave')") is True, 30))
    state = lambda: t.js("[RW.on,RW.a&&akey(RW.a),RW.draft,[...RW.why],RW.box,[...DRAFTS.entries()],MODALS.map(m=>m.lost()),easelTyped()]")
    t.js("RW.draft='The hand is cut off.';1")
    t.post(CLOSE)
    t.check("an unsaved note: Easel asks", until(lambda: said, 8) and said[0]["message"] == "You typed something that is not saved yet." and said[0]["buttons"] == ["Keep open", "Close anyway"], said)
    time.sleep(1)
    t.check("Keep open: the window and the note stay", t.there() and not t.app.leaving and t.js("RW.draft") == "The hand is cut off.", [t.there(), t.app.leaving, state()])
    t.taskbar()
    t.check("closing from the taskbar asks too", until(lambda: len(said) == 2, 8) and t.there(), len(said))
    t.js("RW.draft='';RW.why.clear();RW.box=null;1")
    t.check("no longer when it is empty again", t.js("easelTyped()") is False, state())
    t.js("RW.why.add('x');1")
    answer[0] = 1
    t.post(CLOSE)
    t.check("Close anyway closes it", until(lambda: not t.there(), 12) and len(said) == 3, len(said))


def stay(t):
    """The first of two starts: comes forward for the second, then closes slowly while a third one starts."""
    if not t.drawn():
        return
    (t.root / "app-id").write_text(t.app.app_id)
    (t.root / "up").write_text("1")
    t.check("a second start brings this window forward", until(lambda: t.app.brought, 60), t.app.brought)
    t.check("it stays open", t.there())
    real = t.app.page_done

    def slow(limit):
        (t.root / "closing").write_text("1")
        t.app.leaving = True
        time.sleep(5)
        real(limit)
    t.app.page_done = slow
    clear = t.app.shell.finish
    t.app.shell.finish = lambda: (time.sleep(3), clear())[1]  # Windows takes its time to clear the window program away
    t.js("EaselStore.set('rvbg','magenta');1")
    n = t.app.brought
    t.post(CLOSE)
    t.check("it closes", until(lambda: not t.there(), 20))
    t.check("a start meanwhile does not count on this window", t.app.brought == n)


def second(t):
    t.check("a second start opens no window of its own", False)
    t.app.sure = True
    t.app.shell.post("close")


def third(t):
    """Started while the first one was closing."""
    if t.drawn():
        t.check("a start during the closing gets its own window, on the same port", t.app.url.endswith(f":{int(os.environ['EASEL_PORT'])}/"), t.app.url)
        t.check("with the choices of the one that closed", t.js("EaselStore.get('rvbg','')") == "magenta")
    t.post(CLOSE)


def signout(t):
    """Windows signs out: the last choices are kept."""
    if not t.drawn():
        return
    t.js("RW.draft='typed';RW.on=1;1")
    found, pid, name = [], W.DWORD(), ctypes.create_unicode_buffer(64)

    def each(h, _):
        u.GetWindowThreadProcessId(W.HWND(h), ctypes.byref(pid))
        u.GetClassNameW(W.HWND(h), name, 64)
        if pid.value == os.getpid() and name.value == "Overarch.SignOut":
            found.append(h)
        return True
    u.EnumWindows(ctypes.WINFUNCTYPE(W.BOOL, W.HWND, W.LPARAM)(each), 0)
    t.check("Windows can ask Easel", len(found) == 1, found)

    def send(msg, wp):
        got = ctypes.c_size_t(9)
        return got.value if u.SendMessageTimeoutW(W.HWND(found[0]), msg, wp, 0, 2, 8000, ctypes.byref(got)) else "none"
    t.check("signing out is not held up, not even by a typed note", send(0x0011, 0) == 1)
    t.js("EaselStore.set('rvbg','sign-out');1")
    t0 = time.monotonic()
    send(0x0016, 1)
    took = time.monotonic() - t0
    t.check("the last choice is on the disk, in time", t.kept().get("rvbg") == "sign-out" and took < 3, [t.kept(), took])
    t.app.sure = True
    t.post(CLOSE)


def lost(t):
    """The window's program ends by itself (here: this test ends it)."""
    if not t.drawn():
        return
    t.hub.PING["ok"] = t.hub.PING["ok"] or 1
    t.app.shell.kill()


def nodraw(t):
    t.app.shell.gone.wait(60)


PARTS = {f.__name__: f for f in (first, typed, stay, second, third, signout, lost, nodraw)}


# ---------------------------------------------------------------- the tests
bad = []


def check(name, ok, more=""):
    print(("ok    " if ok else "FAIL  ") + name + (f"  {more}" if not ok else ""), flush=True)
    if not ok:
        bad.append(name)


def start(part, root, port):
    own = Path(root).parent / "local"
    own.mkdir(exist_ok=True)
    return subprocess.Popen([sys.executable, "-B", str(Path(__file__).resolve()), "--child", part, str(root), str(port)], text=True, encoding="utf-8",
                            stdout=subprocess.PIPE, stderr=subprocess.STDOUT, env={**os.environ, "EASEL_PORT": str(port), "LOCALAPPDATA": str(own)}, creationflags=0x08000000)


def end(p, part, limit=150):
    try:
        text, _ = p.communicate(timeout=limit)
    except subprocess.TimeoutExpired:
        subprocess.run(["taskkill", "/PID", str(p.pid), "/T", "/F"], capture_output=True, creationflags=0x08000000)  # this test's own start
        text, _ = p.communicate()
        check(f"{part} ends", False, text[-800:])
    n = 0
    for line in text.splitlines():
        if line.startswith("["):
            name, ok, more = json.loads(line)
            check(f"{part}: {name}", ok, more)
            n += 1
    check(f"{part}: was run", n > 0 and p.returncode == 0, [p.returncode, text[-900:]])


def project(tmp, name):
    """A made-up project with what 1.2.4 leaves behind: a place, a look, and a browser profile with choices in it."""
    sys.path.insert(0, str(PIPE))
    import pixelmore_test
    root = tmp / name
    root.mkdir()
    pixelmore_test.make_project(root)
    (root / "tools").mkdir(exist_ok=True)
    shutil.copy2(CODE / "tools" / "checkcut.py", root / "tools" / "checkcut.py")
    d = root / ".pixelhub"
    d.mkdir()
    (d / "window.json").write_text(json.dumps({"x": 100, "y": 80, "width": 1100, "height": 700, "maximized": False}))
    (d / "settings.json").write_text(json.dumps({"theme": "light"}))
    return root


def old_profile(root):
    spec = importlib.util.spec_from_file_location("choices_test", HERE / "choices_test.py")
    m = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(m)
    m.make_profile(root / ".pixelhub" / "webview", {"view": "reqs"})


def versions(tmp):
    """Versions from before 1.3.0: the launcher never starts one."""
    root = tmp / "launch"
    root.mkdir()
    code = (CODE / "PixelArtHub.pyw").read_text(encoding="utf-8")
    head = code[:code.index("\ntry:\n    if FALLBACK and not BETA:")]
    (root / "PixelArtHub.pyw").write_text(code, encoding="utf-8")

    def version(vid, files):
        d = root / ".pixelhub" / "versions" / vid
        for n in files:
            (d / n).parent.mkdir(parents=True, exist_ok=True)
            (d / n).write_text(vid, encoding="utf-8")
        (d / "meta.json").write_text(json.dumps({"id": vid, "good": True, "runnable": True, "files": files}))
        return d
    env = {"__name__": "launcher", "__file__": str(root / "PixelArtHub.pyw")}
    was = os.environ.pop("PIXELHUB_ROOT", None)
    exec(compile(head, "launcher", "exec"), env)
    if was is not None:
        os.environ["PIXELHUB_ROOT"] = was
    old = ["PixelArtHub.pyw", "tools/pipeline/pixelhub.py", "tools/pipeline/pixelwin.py"]
    version("20261220-100000-aaaaaaaa", old)
    version("20261221-100000-bbbbbbbb", old)
    check("launcher: no version from before 1.3.0 is started", env["earlier"]() is None)
    said, opened = [], []
    env["say"] = said.append
    env["subprocess"] = type("P", (), {"Popen": staticmethod(lambda *a, **k: opened.append(a))})
    check("launcher: it says that Easel could not start", env["fall_back"]("a test") is False and len(said) == 1 and "could not start" in said[0] and not opened, [said, opened])
    new = version("20261219-100000-cccccccc", old[:2] + [env["WINDOW"], env["PARTS"], "tools/pipeline/easelwin/suitewin.py"])  # older by date, and it has the window
    check("launcher: the newest one that has the window is", env["earlier"]() == new and env["fall_back"]("a test") is True and opened[0][0][1] == str(new / "PixelArtHub.pyw") and len(said) == 1, [opened, said])
    check("launcher: none was deleted", len(list((root / ".pixelhub" / "versions").iterdir())) == 3)


def nowhere(_):
    """Nothing in Easel loads the old window."""
    hits = []
    for p in [CODE / "PixelArtHub.pyw", *PIPE.glob("*.py"), *PIPE.glob("easelwin/*.py")]:
        for i, line in enumerate(p.read_text(encoding="utf-8").splitlines(), 1):
            if re.match(r"\s*(import|from)\s+(webview|clr|pixelwin)\b", line) or "msedgewebview2" in line or "WEBVIEW2_" in line:
                hits.append(f"{p.name}:{i}")
    check("no file loads WebView2", not hits, hits)
    check("the old window's file is gone", not (PIPE / "pixelwin.py").exists())
    said = re.search(r"^SECOND_WAIT = (\d+)", (PIPE / "pixelhub.py").read_text(encoding="utf-8"), re.M)
    sys.path.insert(0, str(PIPE))
    kit = importlib.import_module("easelwin.shellwin")
    ends = kit.CLOSE_WAIT + kit.CALL_LIMIT + kit.END_LIMIT + kit.KILL_LIMIT
    check("a second start waits longer than the first can take to end", said and int(said[1]) > ends, [said and said[1], ends])


def opening(tmp):
    root = project(tmp, "one")
    old_profile(root)
    before = {str(p): p.read_bytes() for p in (root / ".pixelhub" / "webview").rglob("*") if p.is_file()}
    end(start("first", root, PORT), "first")
    check("first: the old profile is as it was", before == {str(p): p.read_bytes() for p in (root / ".pixelhub" / "webview").rglob("*") if p.is_file()})
    end(start("typed", root, PORT), "typed")


def two(tmp):
    root = project(tmp, "two")
    a = start("stay", root, PORT + 10)
    if until(lambda: (root / "up").exists() or a.poll() is not None, 90):
        end(start("second", root, PORT + 10), "second", 60)
    if until(lambda: (root / "closing").exists() or a.poll() is not None, 60):
        c = start("third", root, PORT + 10)
        end(a, "stay")
        end(c, "third")
    else:
        end(a, "stay")


def ends(tmp):
    root = project(tmp, "three")
    for i, part in enumerate(("signout", "lost", "nodraw")):
        end(start(part, root, PORT + 20 + 10 * i), part)


TESTS = {f.__name__: f for f in (nowhere, versions, opening, two, ends)}


def main(names):
    tmp = Path(tempfile.mkdtemp(prefix="easel-app-"))
    try:
        for n in names or TESTS:
            try:
                TESTS[n](tmp)
            except Exception:
                check(f"no error in {n}", False, traceback.format_exc())
    finally:
        for _ in range(40):
            shutil.rmtree(tmp, ignore_errors=True)
            if not tmp.exists():
                break
            time.sleep(0.25)
    check("nothing is left behind", not tmp.exists())
    print(f"{len(bad)} failed" if bad else "all ok")
    return 1 if bad else 0


if __name__ == "__main__":
    if sys.argv[1:2] == ["--child"]:
        child(sys.argv[2], Path(sys.argv[3]), int(sys.argv[4]))
    else:
        sys.exit(main(sys.argv[1:]))
