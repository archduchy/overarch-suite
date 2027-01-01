"""The app's window from its first start to every way it can end: hidden, never active, each part in a program of its own with
made-up boards in the temp folder and a free port. What is kept, saved, copied, opened and closed, and what is there afterwards.
Run: node tests/home-lock.mjs python -B tests/window_parts.py [part ...]      Ends with 0 and "all ok", or 1 and what failed."""
import ctypes
import hashlib
import json
import os
import re
import shutil
import socket
import subprocess
import sys
import tempfile
import threading
import time
import urllib.request
from ctypes import wintypes as W
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
sys.dont_write_bytecode = True
sys.stdout.reconfigure(encoding="utf-8")
from app import savedialog  # noqa: E402
from app import window as w  # noqa: E402

u, k = ctypes.WinDLL("user32"), ctypes.WinDLL("kernel32", use_last_error=True)
u.GetForegroundWindow.restype = u.GetWindow.restype = W.HWND
u.GetWindowThreadProcessId.argtypes, u.GetClassNameW.argtypes = [W.HWND, ctypes.POINTER(W.DWORD)], [W.HWND, W.LPWSTR, ctypes.c_int]
u.SendMessageTimeoutW.argtypes = [W.HWND, W.UINT, W.WPARAM, W.LPARAM, W.UINT, W.UINT, ctypes.POINTER(ctypes.c_size_t)]
u.PostMessageW.argtypes = [W.HWND, W.UINT, W.WPARAM, W.LPARAM]
k.CreateFileW.argtypes, k.CreateFileW.restype = [W.LPCWSTR, W.DWORD, W.DWORD, ctypes.c_void_p, W.DWORD, W.DWORD, W.HANDLE], W.HANDLE
k.CloseHandle.argtypes = [W.HANDLE]
CLOSE, SYSCOMMAND, SC_CLOSE = 0x0010, 0x0112, 0xF060
bad, last = [], ["the start"]
CHANGING = ("Render frame was disposed before WebFrameMain could be accessed",)


def check(name, good, more=""):
    last[0] = name
    if not good:
        bad.append(name)
    print(("ok  " if good else "BAD ") + name + ("" if good and not more else f"   {more}"), flush=True)
    return good


OVER = 45  # seconds until everything of a closed window is gone


def until(f, limit=15.0):
    end = time.monotonic() + limit
    while time.monotonic() < end:
        v = f()
        if v:
            return v
        time.sleep(0.05)
    return None


def out_window():
    'Details left out.'
    found, pid, name = [], W.DWORD(), ctypes.create_unicode_buffer(64)

    def each(h, _l):
        u.GetWindowThreadProcessId(W.HWND(h), ctypes.byref(pid))
        u.GetClassNameW(W.HWND(h), name, 64)
        if pid.value == os.getpid() and name.value == "Overarch.SignOut":
            found.append(h)
        return True
    u.EnumWindows(ctypes.WINFUNCTYPE(W.BOOL, W.HWND, W.LPARAM)(each), 0)
    return W.HWND(found[0]) if len(found) == 1 else None


def end_session(h, msg, really):
    """Windows' sign-out message to one of this test's own windows; its answer."""
    got = ctypes.c_size_t(9)
    return got.value if h and u.SendMessageTimeoutW(h, msg, really, 0, 2, 8000, ctypes.byref(got)) else "none"


class Hand:
    """One run of the window, and what a test does to it."""

    def __init__(self, tmp):
        at = tmp / "port"
        if not at.exists():
            with socket.socket() as s:
                s.bind(("127.0.0.1", 0))
                at.write_text(str(s.getsockname()[1]))
        self.app = w.App(boards=tmp / "boards", data=tmp / "window", hidden=True, port=int(at.read_text()))
        self.over, self.said = threading.Event(), []
        self.app.say_lost = lambda: self.said.append(self.app.mutex)  # stands in for the box
        self.thread = threading.Thread(target=self._run, daemon=True)

    def _run(self):
        try:
            self.app.run()
        finally:
            self.over.set()

    def open(self):
        self.thread.start()
        until(lambda: self.app.hwnd, 40)
        self.h = W.HWND(self.app.hwnd)
        return self

    def js(self, code, limit=15.0):
        return self.app.shell.js(code, timeout=limit)

    def ask(self, code):
        """As js, for a page that may just be changing: None when it went away with the question."""
        try:
            return self.app.shell.js(code, timeout=15)
        except w.ShellError as e:
            if str(e) not in CHANGING:
                check("an answer from the page", False, e)
            return None

    def home(self, limit=30):
        return until(lambda: self.app.origin and not self.app.local and self.ask("location.pathname==='/'&&!!document.querySelector('#wclose')&&!document.querySelector('.tabs').hidden"), limit)

    def api(self, what, body=None):
        q = urllib.request.Request(self.app.origin + "/api/host/" + what, headers={"x-key": self.app.url.split("#host=")[1]}, data=None if body is None else json.dumps(body).encode())
        with urllib.request.build_opener(urllib.request.ProxyHandler({})).open(q, timeout=5) as a:
            return json.load(a)

    def board(self, name="Made up"):
        self.id = self.api("boards", {"name": name})["id"]
        return self.show(self.id)

    def show(self, id):
        self.id = id
        self.app.go(self.app.origin + "/b/" + id)
        return self.live()

    def live(self, limit=25):
        return until(lambda: self.ask(f"location.pathname==='/b/{self.id}'&&!!window.board&&!!board.sync&&board.sync.state==='live'&&!!document.querySelector('#wclose')"), limit)

    def draw(self, text):
        """A note put on the board by the page itself, as a tool does it."""
        return self.js(f"board.sync.edit([['+',{{id:'n'+Math.random().toString(36).slice(2,12).padEnd(10,'0'),t:'note',x:0,y:0,w:200,h:200,tx:{json.dumps(text)}}}]])&&1")

    def notes(self):
        return self.js("board.objects.filter(o=>o.t==='note').map(o=>o.tx)")

    def there(self):
        return bool(u.IsWindow(self.h) and u.IsWindowVisible(self.h))

    def close(self):
        u.PostMessageW(self.h, CLOSE, 0, 0)

    def taskbar(self):
        """What Alt+F4 and the taskbar send. A test's window is switched off, so that it can never take the keyboard, and Windows
        gives such a window no commands: it is on for that moment."""
        u.EnableWindow(self.h, True)
        got = ctypes.c_size_t()
        u.SendMessageTimeoutW(self.h, SYSCOMMAND, SC_CLOSE, 0, 2, 5000, ctypes.byref(got))
        u.EnableWindow(self.h, False)

    def gone(self, limit=12):
        return until(lambda: not self.there(), limit) and self.over.wait(OVER)

    def lose_host(self):
        """The host dies and does not come back."""
        self.app.start_host = lambda: None
        self.app._watch = lambda host: None
        self.app.host.proc.kill()
        self.app.host.proc.wait(10)
        return until(lambda: self.js("board.sync.state!=='live'"), 15)


def kept(tmp, name="page.json"):
    f = tmp / "window" / name
    for left in range(20, -1, -1):
        try:
            return json.loads(f.read_text(encoding="utf-8")) if f.is_file() else {"n": 0, "v": {}}
        except PermissionError:  # Windows lets nobody read it while the app puts a new one in its place
            if not left:
                raise
            time.sleep(0.05)


def first(tmp):
    """The first start after the change of the window: look, place, name and colours come along, though its browser storage is empty."""
    a = Hand(tmp).open()
    a.home()
    a.js("localStorage.setItem('name','\"Ada\"');localStorage.setItem('color','7');localStorage.setItem('ownColor','1')")
    check("a board used by the owner", a.board())
    until(lambda: any(m.get("name") == "Ada" for m in (a.api("me"),)), 10)
    me = a.api("me")
    check("the host knows the owner's name and colour from it", me.get("name") == "Ada" and me.get("color") == 7, me)
    a.close()
    check("closes", a.gone())
    data = tmp / "window"
    until(lambda: shutil.rmtree(data, ignore_errors=True) or not data.exists(), 15)
    data.mkdir()  # as the version before left it: its own two files, and a browser storage nobody can read any more
    (data / "profile").mkdir()
    (data / "profile" / "old").write_text("x")
    old = {"window.json": {"rect": [120, 90, 1280, 860], "max": False}, "look.json": {"theme": "light", "reduce_motion": True}}
    for n, d in old.items():
        (data / n).write_text(json.dumps(d), encoding="utf-8")
    b = Hand(tmp).open()
    check("the start page", b.home())
    check("the look is the owner's, not the PC's", b.js("[localStorage.getItem('look'),localStorage.getItem('calm'),document.documentElement.classList.contains('light')].join()") == "light,1,true",
          b.js("[localStorage.getItem('look'),localStorage.getItem('calm'),document.documentElement.className].join()"))
    r = W.RECT()
    u.GetWindowRect(b.h, ctypes.byref(r))
    check("the window's place", [r.left, r.top, r.right, r.bottom] == old["window.json"]["rect"], [r.left, r.top, r.right, r.bottom])
    check("name and colour", b.js("[localStorage.getItem('name'),localStorage.getItem('color')].join()") == '"Ada",7', b.js("[localStorage.getItem('name'),localStorage.getItem('color')].join()"))
    check("the board opens with them", b.show(a.id) and not until(lambda: (b.api("me").get("name"), b.api("me").get("color")) != ("Ada", 7), 1.5), b.api("me"))
    b.close()
    check("closes too", b.gone())
    check("the saved look is as it was", json.loads((data / "look.json").read_text(encoding="utf-8")) == old["look.json"], (data / "look.json").read_text(encoding="utf-8"))
    check("the old window's folder is left alone", (data / "profile" / "old").read_text() == "x")


def hard(tmp):
    """Everything ends from one moment to the next: choices and strokes from just before are there again."""
    a = Hand(tmp).open()
    a.home()
    check("a board", a.board() and a.draw("sent"))
    until(lambda: a.js("!board.sync.unsaved"), 10)
    check("the host is gone", a.lose_host())
    a.draw("drawn with the host away")
    a.js("localStorage.setItem('style','{\"made\":\"up\"}')")
    t0 = time.monotonic()
    got = until(lambda: "drawn with the host away" in json.dumps(kept(tmp)["v"]) and kept(tmp)["v"].get("style"), 10)
    check("both are in the window's own file at once", got == '{"made":"up"}' and time.monotonic() - t0 < 2, f"{time.monotonic() - t0:.2f} s")
    a.app.shell.proc.kill()
    check("the window program is ended", a.over.wait(OVER) and a.said == [None])
    until(lambda: shutil.rmtree(tmp / "window" / ".window", ignore_errors=True) or not (tmp / "window" / ".window").exists(), 20)  # the worst case: nothing of the browser storage reached the disk
    check("its storage is taken away", not (tmp / "window" / ".window").exists())
    b = Hand(tmp).open()
    check("the choice is there", b.home() and b.js("localStorage.getItem('style')") == '{"made":"up"}')
    check("the stroke is there and sent", b.show(a.id) and until(lambda: sorted(b.notes()) == ["drawn with the host away", "sent"] and b.js("!board.sync.unsaved"), 15), b.notes())
    b.close()
    b.gone()
    c = Hand(tmp).open()
    check("and only once", c.home() and c.show(a.id) and sorted(c.notes()) == ["drawn with the host away", "sent"], c.notes())
    c.close()
    c.gone()
    v = kept(tmp)["v"]
    check("no key in the file", not re.search("hostkey|link:", json.dumps(v)) and c.app.url.split("#host=")[1] not in json.dumps(v), list(v))


def unreadable(tmp):
    """page.json can't be read for a while: it never counts as empty, and it is whole afterwards."""
    a = Hand(tmp).open()
    a.home()
    a.js("localStorage.setItem('style','\"old\"');localStorage.setItem('home','\"mine\"')")
    until(lambda: kept(tmp)["v"].get("home"), 5)
    a.close()
    a.gone()
    f, before = tmp / "window" / "page.json", kept(tmp)["v"]
    h = k.CreateFileW(str(f), 0x80000000, 0, None, 3, 0, None)  # nobody else may open it
    b = Hand(tmp).open()
    t0 = time.monotonic()
    check("the start page comes all the same", b.home(40), f"{time.monotonic() - t0:.1f} s")
    b.js("localStorage.setItem('style','\"new\"')")
    time.sleep(2.5)
    k.CloseHandle(W.HANDLE(h))
    check("it was not written over", kept(tmp)["v"] == before)
    check("what changed meanwhile is saved as soon as it can be", until(lambda: kept(tmp)["v"].get("style") == '"new"', 10) and kept(tmp)["v"].get("home") == '"mine"', list(kept(tmp)["v"]))
    b.close()
    b.gone()
    f.write_text('{"n": 5, "v": {"style"', encoding="utf-8")
    c = Hand(tmp).open()
    check("a damaged file: the page's own storage still has it, and it is written anew", c.home() and c.js("localStorage.getItem('style')") == '"new"'
          and until(lambda: kept(tmp)["v"].get("style") == '"new"' and kept(tmp)["v"].get("home") == '"mine"', 10), kept(tmp))
    check("the damaged one is kept", (tmp / "window" / "page.json.damaged").is_file())
    c.close()
    c.gone()


def files(tmp):
    """Files out and in: saved in pieces, called off, refused by the disk; dropped and chosen ones."""
    a = Hand(tmp).open()
    a.home()
    check("a board", a.board())
    until(lambda: a.js("Suite.busy()"), 4)  # what a new board offers first
    a.js("document.activeElement.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true}));1")
    check("nothing stands over the board", until(lambda: not a.js("Suite.busy()"), 5))
    to = a.app.saving.to = tmp / "out"
    to.mkdir()
    make = "const a=new Uint8Array(10_000_019);for(let i=0;i<a.length;i+=65536)crypto.getRandomValues(a.subarray(i,i+65536));const b=new Blob([a]),hex=[...new Uint8Array(await crypto.subtle.digest('SHA-256',a))].map(x=>x.toString(16).padStart(2,'0')).join('');"
    t0 = time.monotonic()
    got = a.js(f"(async()=>{{{make}return [await saveFile('Big: one/two?.bin',b),hex]}})()", 60)
    f = to / "Big one two .bin"
    check("10 MB in pieces, the same to the last byte", got and got[0] is True and f.is_file() and hashlib.sha256(f.read_bytes()).hexdigest() == got[1], f"{time.monotonic() - t0:.1f} s {[x.name for x in to.iterdir()]}")
    check("an empty one", a.js("saveFile('empty.txt',new Blob([]))") is True and (to / "empty.txt").read_bytes() == b"")
    (to / "keep.txt").write_text("before")
    real = a.app.saving.part
    a.app.saving.part = lambda t, x: (a.app.saving._drop(t), {"ok": False})[1]  # the disk is full in the middle of it
    check("a full disk: said, and the file from before is as it was", a.js("saveFile('keep.txt',new Blob(['new']))") is False and (to / "keep.txt").read_text() == "before" and a.js("document.body.innerText.includes('The file could not be saved')") is True)
    a.app.saving.part = real
    a.app.saving.to = tmp / "not there"
    check("a place that is not there: the same", a.js("saveFile('x.txt',new Blob(['new']))") is False)
    a.app.saving.to = None
    n = a.js("document.querySelectorAll('.toast').length")
    check("called off: nothing is said or left", a.js("saveFile('x.txt',new Blob(['new']))") is False and a.js("document.querySelectorAll('.toast').length") <= n and sorted(x.name for x in to.iterdir()) == ["Big one two .bin", "empty.txt", "keep.txt"], [x.name for x in to.iterdir()])
    a.app.saving.to = to
    a.draw("for the picture")
    check("a file the page makes goes the same way", a.js("import('/p/js/core.js').then(c=>{c.download('from the page.txt',new Blob(['hello']));return 1})") == 1 and until(lambda: (to / "from the page.txt").is_file() and (to / "from the page.txt").read_text() == "hello", 10))
    shot = "const c=document.createElement('canvas');c.width=60;c.height=40;c.getContext('2d').fillRect(0,0,60,40);const p=await new Promise(r=>c.toBlob(r)),d=new DataTransfer();d.items.add(new File([p],'dot.png',{type:'image/png'}));"
    pictures = lambda n: until(lambda: a.js("board.objects.filter(o=>o.t==='img').length") == n, 15)
    a.js(f"(async()=>{{{shot}document.querySelector('#stage').dispatchEvent(new DragEvent('drop',{{dataTransfer:d,clientX:400,clientY:300,bubbles:true,cancelable:true}}));return 1}})()")
    check("a dropped picture is on the board", pictures(1))
    a.js(f"(async()=>{{{shot}document.dispatchEvent(new ClipboardEvent('paste',{{clipboardData:d,bubbles:true,cancelable:true}}));return 1}})()")
    check("a pasted one too", pictures(2))
    a.js("window.opened=0;HTMLInputElement.prototype.click=function(){window.input=this;window.opened++};1")
    a.js("import('/p/js/core.js').then(c=>{c.say('pick');return 1})")
    check("choosing a file asks with the page's own file field", until(lambda: a.js("window.opened&&input.type==='file'"), 5))
    a.js(f"(async()=>{{{shot}input.files=d.files;input.dispatchEvent(new Event('change',{{bubbles:true}}));return 1}})()")
    check("and the chosen one arrives", pictures(3))
    seen = {}

    def look(dlg, owner):  # Windows' save window, built as it would open, not opened
        name = ctypes.c_void_p()
        savedialog._call(dlg, savedialog.GET_NAME, ctypes.byref(name), types=[ctypes.c_void_p])
        seen[ctypes.wstring_at(name.value)] = owner
        savedialog._ole.CoTaskMemFree(name)
        return savedialog.CANCELLED
    check("Windows' save window can be built for any file", [savedialog.pick(7, n, show=look) for n in ("A board 2026-12-28.json", "Frame 1.png", "no ending")] == ["", "", ""] and set(seen) == {"A board 2026-12-28.json", "Frame 1.png", "no ending"} and set(seen.values()) == {7}, seen)
    a.close()
    check("closes", a.gone())


def copying(tmp):
    "Text and pictures out of the page and in again, up to the call that would reach Windows' clipboard:"
    a = Hand(tmp).open()
    a.home()
    check("a board", a.board())
    until(lambda: a.js("Suite.busy()"), 4)  # what a new board offers first
    a.js("document.activeElement.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true}));1")
    check("nothing stands over the board", until(lambda: not a.js("Suite.busy()"), 5))
    check("the window lets the page copy and paste", a.js("Promise.all(['clipboard-read','clipboard-write'].map(n=>navigator.permissions.query({name:n}).then(p=>p.state)))") == ["granted", "granted"])
    a.js((Path(__file__).with_name("clipboard.js")).read_text(encoding="utf-8") + ";1")
    check("the stand-in is in place", a.js("navigator.clipboard.writeText.toString().includes('had')&&document.execCommand!==Document.prototype.execCommand") is True)
    check("text", a.js("import('/p/js/core.js').then(c=>c.toClipboard('from the board \u00e9')).then(ok=>navigator.clipboard.readText().then(t=>[ok,t]))") == [True, "from the board \u00e9"])
    a.js("window.keepWrite=navigator.clipboard.writeText;navigator.clipboard.writeText=async()=>{throw new Error('no')};1")
    check("the old way too, where a page has no clipboard object", a.js("import('/p/js/core.js').then(c=>c.toClipboard('the old way')).then(ok=>navigator.clipboard.readText().then(t=>[ok,t]))") == [True, "the old way"])
    a.js("navigator.clipboard.writeText=keepWrite;1")
    a.draw("copied")
    a.js("board.select([board.objects.find(o=>o.t==='note').id]);1")
    a.js("import('/p/js/actions.js').then(m=>{m.ACTIONS.copyPicture.run();return 1})")
    until(lambda: a.js("testClip.types().includes('image/png')"), 10)
    got = a.js("(async()=>{const i=await navigator.clipboard.read(),b=await createImageBitmap(await i[0].getType('image/png'));return [i[0].types,b.width>=200,b.height>=200]})()")
    check("a picture of a note", got == [["image/png"], True, True], got)
    a.js("import('/p/js/actions.js').then(m=>{m.ACTIONS.copy.run();return 1})")
    check("the note itself", a.js("testClip.types().includes('application/x-commons-board')&&navigator.clipboard.readText()") == "copied", a.js("testClip.types()"))
    a.js("document.execCommand('paste');1")
    check("pasted", until(lambda: a.notes() == ["copied", "copied"], 10), a.notes())
    check("the real clipboard was not reached", a.js("testClip.reached") == 0)
    a.close()
    check("closes", a.gone())


def links(tmp):
    """Links, new tabs and full screen."""
    a = Hand(tmp).open()
    a.home()
    check("a board", a.board())
    got, real = [], a.app.open_link
    a.app.open_link = lambda m: got.append(m) or True
    a.js("window.open('https://example.com/a?b=1','_blank','noopener,noreferrer');1")
    check("another site goes to the owner's browser, the window stays", until(lambda: got, 5) and got[0]["url"] == "https://example.com/a?b=1" and a.js("location.pathname") == f"/b/{a.id}", got)
    a.app.open_link = real
    check("but only after a real press", real({"url": "https://example.com/", "gesture": False}) is False and real({"url": "https://example.com/", "gesture": True}) is True)
    check("and never another kind of address", not any(real({"url": x, "gesture": True}) for x in ("file:///C:/x.exe", "javascript:1", "ms-settings:", "https://a@b.c/", "")))
    n = len(a.app.blocked)
    check("a blank tab is not opened, and the page hears so", a.js("window.open('','_blank')===null") is True and until(lambda: len(a.app.blocked) > n, 5))
    v = a.api(f"boards/{a.id}/versions", {"keep": "First"})
    r = a.js("(async()=>{const m=await import('/p/js/actions.js');m.ACTIONS.versions.run();return 1})()")
    item = lambda where, t: a.js(f"(()=>{{const b=[...document.querySelectorAll('{where}')].find(b=>b.textContent.trim()==={json.dumps(t)});if(b)b.click();return !!b}})()")
    until(lambda: a.js("(()=>{const b=document.querySelector('#side .prow [data-k]');if(b)b.click();return !!b})()"), 8)
    check("a version opens as a board of its own: with nothing blank, by its button", v and r and until(lambda: item(".menu .item", "Open as a new board"), 5) and until(lambda: item(".toast button", "Open"), 8)
          and until(lambda: (a.ask("location.pathname") or "").startswith("/b/") and a.ask("location.pathname") != f"/b/{a.id}", 10), a.ask("location.pathname"))
    was = a.js("location.pathname")
    until(lambda: a.ask("!!window.board&&!!document.querySelector('#wclose')"), 15)
    a.js(f"window.open('/b/{a.id}','_blank','noopener');1")
    check("a board in a new tab opens here", was != f"/b/{a.id}" and a.live())
    # The page hears each change once, a moment after the state has changed: every one is counted from the start and waited for
    a.js("window.heard=0;document.addEventListener('fullscreenchange',()=>heard++);import('/p/js/actions.js').then(m=>{m.fullScreen();return 1})")
    check("full screen from the page's button is the window's", until(lambda: a.app.full.on and a.js("heard===1&&document.fullscreenElement===document.documentElement&&document.body.classList.contains('fs')"), 10), a.js("heard"))
    a.js("import('/p/js/actions.js').then(m=>{m.fullScreen();return 1})")
    check("and back", until(lambda: not a.app.full.on and a.js("heard===2&&document.fullscreenElement===null&&!document.body.classList.contains('fs')"), 10), a.js("heard"))
    a.js("import('/p/js/actions.js').then(m=>{m.fullScreen();return 1})")
    until(lambda: a.js("heard===3"), 10)
    a.js("Suite.fullscreen();1")
    check("left with F11: the page hears it", until(lambda: a.js("heard===4&&document.fullscreenElement===null"), 10), a.js("heard"))
    time.sleep(0.5)
    check("and nothing twice", a.js("heard") == 4, a.js("heard"))
    a.close()
    check("closes", a.gone())


def strokes(tmp):
    """Closed right after a stroke, in every way the window can be closed: the stroke is on the board."""
    want, id = [], None
    for how in ("close", "taskbar", "red"):
        a = Hand(tmp).open()
        a.home()
        check("the board" if not id else "the board again, with every stroke so far", (a.show(id) if id else a.board()) and until(lambda: sorted(a.notes()) == sorted(want), 5), a.notes())
        id = a.id
        want.append("stroke " + how)
        if how == "red":
            a.js(f"board.sync.edit([['+',{{id:'nred0000001',t:'note',x:0,y:0,w:200,h:200,tx:'stroke red'}}]]);setTimeout(()=>document.querySelector('#wclose').click(),0);1")
        else:
            a.draw("stroke " + how)
            getattr(a, how)()
        t0 = time.monotonic()
        check(f"{how}: closes", a.gone(), f"{time.monotonic() - t0:.1f} s with the host")
        check("the host ended by itself", a.app.host.proc.returncode == 0 and not (tmp / "boards" / "host.lock").exists())
    a = Hand(tmp).open()
    a.home()
    check("all three are there", a.show(id) and until(lambda: sorted(a.notes()) == sorted(want), 5), a.notes())
    a.close()
    a.gone()


def away(tmp):
    """The host is gone and something is unsent: another page asks first, closing does not, and nothing is lost."""
    a = Hand(tmp).open()
    a.home()
    check("a board", a.board() and a.lose_host())
    a.draw("unsent")
    a.app.shell.js("location.href='/';1", gesture=True)  # the engine holds a page only when somebody has worked in it
    check("leaving is held, and said", until(lambda: a.js("document.body.innerText.includes('have not reached the host yet')"), 5) and a.js("location.pathname") == f"/b/{a.id}")
    a.app.show_problem = lambda *x: None
    a.js("[...document.querySelectorAll('.toast button')].find(b=>b.textContent==='Leave anyway').click();1")
    check("Leave anyway leaves", until(lambda: any("load-failed" in x for x in log(tmp)), 10), log(tmp)[-3:])
    t0 = time.monotonic()
    a.close()
    ok, took = until(lambda: not a.there(), 12), time.monotonic() - t0
    check("closing is not held", ok and took < 8, f"{took:.1f} s")
    check("then all of it goes", a.gone(), f"{time.monotonic() - t0:.1f} s")
    b = Hand(tmp).open()
    b.home()
    check("it is on the board the next time", b.show(a.id) and until(lambda: b.notes() == ["unsent"] and b.js("!board.sync.unsaved"), 10), b.notes())
    b.app.host.proc.kill()  # closed in the moment the host dies
    b.close()
    check("closes while the host is dying", b.gone(30))


def early(tmp):
    """Closed while the boards are still opening."""
    a = Hand(tmp).open()
    until(a.there, 20)
    a.close()
    check("closes", until(lambda: not a.there(), 8) and a.over.wait(OVER))
    check("no host is left", a.app.host is None or not a.app.host.alive())


def stuck(tmp):
    """The page does not answer: the window closes all the same, and what was drawn before is saved."""
    a = Hand(tmp).open()
    a.home()
    a.board()
    a.draw("before it hung")
    until(lambda: a.js("!board.sync.unsaved"), 10)
    a.js("setTimeout(()=>{const t=Date.now();while(Date.now()-t<40000);},100);1")
    time.sleep(0.5)
    t0 = time.monotonic()
    a.close()
    ok, took = until(lambda: not a.there(), 15), time.monotonic() - t0
    check("closes after a short wait", ok and took < 8, f"{took:.1f} s")
    check("then all of it goes", a.over.wait(OVER), f"{time.monotonic() - t0:.1f} s")
    b = Hand(tmp).open()
    b.home()
    check("the stroke is there", b.show(a.id) and until(lambda: b.notes() == ["before it hung"], 5))
    b.close()
    b.gone()


def crashed(tmp):
    """The page crashes: the start page comes back by itself; and a crashed one never holds the window."""
    a = Hand(tmp).open()
    a.home()
    a.board()
    check("the page crashed", end_page(a.app) == 1 and until(lambda: any("page-gone" in x for x in log(tmp)), 15))
    check("the start page is back", a.home())
    a.app._redraw = lambda: None  # stays crashed
    n = sum("page-gone" in x for x in log(tmp))
    check("crashed again", end_page(a.app) == 1 and until(lambda: sum("page-gone" in x for x in log(tmp)) > n, 15))
    t0 = time.monotonic()
    a.close()
    check("closes", until(lambda: not a.there(), 7), f"{time.monotonic() - t0:.1f} s")
    check("then all of it goes", a.over.wait(OVER), f"{time.monotonic() - t0:.1f} s")


def end_page(app):
    """Ends the process that draws this test's own page, as a crash would. Only one that names this test's own profile folder:
    Windows uses process ids again, so a child of the window program's id alone could be somebody else's."""
    ask = f"ConvertTo-Json -Compress @(Get-CimInstance Win32_Process -Filter 'ParentProcessId={app.shell.pid}' | Select-Object ProcessId, Name, CommandLine)"
    r = subprocess.run(["powershell", "-NoProfile", "-Command", ask], capture_output=True, text=True, timeout=60, creationflags=0x08000000)
    own, n = f"--user-data-dir={(app.data / '.window').resolve()} ".lower(), 0
    for p in json.loads(r.stdout or "[]"):
        line = (p["CommandLine"] or "").replace('"', "").lower() + " "
        if p["Name"].lower() == "electron.exe" and own in line and "--type=renderer " in line:
            n += 1
            subprocess.run(["taskkill", "/PID", str(p["ProcessId"]), "/F"], capture_output=True, timeout=60, creationflags=0x08000000)
    return n


def lost(tmp):
    """The window's program dies: said once, the host ends in order, and by then nothing holds up a new start."""
    a = Hand(tmp).open()
    a.home()
    a.board()
    a.draw("just before")
    other = w.App(boards=tmp / "boards", data=tmp / "other", hidden=True, port=0)
    other.app_id = a.app.app_id
    time.sleep(0.4)
    a.app.shell.proc.kill()
    check("noticed, and the host ended in order", a.over.wait(OVER) and a.app.host.proc.returncode == 0)
    check("said once, when a new start gets its turn", a.said == [None] and other.first() is True, a.said)
    k.CloseHandle(other.mutex)
    b = Hand(tmp).open()
    b.home()
    check("the stroke is there", b.show(a.id) and until(lambda: b.notes() == ["just before"], 10), b.notes())
    b.close()
    b.gone()


def unsaved(tmp):
    """A board of which the disk doesn't take everything: named when the app has closed, and never called saved."""
    a = Hand(tmp).open()
    told = []
    a.app.say_unsaved = lambda: told.append((a.app.unsaved, a.app.mutex))  # stands in for the box
    a.home()
    check("a board", a.board("Pears"))
    f = tmp / "boards" / "boards" / a.id / "door.json"
    until(lambda: a.api("state")["boards"][0]["guests"] == 0 and f.is_file(), 10)
    time.sleep(1)
    f.unlink()
    (f / "x").mkdir(parents=True)  # a folder in its place: nothing can be written there
    a.close()
    check("closes", a.gone())
    check("said once, with its name, when a new start gets its turn", told == [("Not everything could be saved on: “Pears”.", None)], told)
    check("the host's own last word", a.app.host.last == {"ended": True, "saved": False, "lost": ["Pears"]}, a.app.host.last)


def second(tmp):
    """A start while the old program is still ending waits for it; one beside an open window only brings that forward."""
    one, two = (w.App(boards=tmp / "boards", data=tmp / x, hidden=True, port=0) for x in ("one", "two"))
    one.first()
    threading.Timer(3, lambda: k.CloseHandle(one.mutex)).start()
    t0 = time.monotonic()
    check("waits for its turn", two.first() is True and 2.5 < time.monotonic() - t0 < 6, f"{time.monotonic() - t0:.1f} s")
    k.CloseHandle(two.mutex)
    check("as long as the old one may take: its window program, stopped at last, and its host", w.CLOSING > w.shellwin.END_LIMIT + w.shellwin.KILL_LIMIT + w.END_LIMIT and w.CLOSING > 40, w.CLOSING)


def joined(tmp):
    """A friend's board in this window: joined with its link, worked on, left again. Its secret is in no file of the window and in no log."""
    friend = w.Host(tmp / "friend", 0, lambda t: None)
    there, key = re.fullmatch(r"(http://127\.0\.0\.1:\d+)/.*#host=([\w-]+)", friend.ready()["url"]).groups()
    def ask(what, body=None):
        q = urllib.request.Request(f"{there}/api/host/{what}", headers={"x-key": key}, data=None if body is None else json.dumps(body).encode())
        with urllib.request.build_opener(urllib.request.ProxyHandler({})).open(q, timeout=5) as r:
            return json.load(r)
    board = ask("boards", {"name": "From a friend"})["id"]
    edit = ask(f"boards/{board}/links")["links"]["edit"]
    a = Hand(tmp).open()
    a.home()
    press = lambda what: a.js(f"(()=>{{const b=document.querySelector({json.dumps(what)});if(b)b.click();return !!b}})()")
    check("the start page has the button", until(lambda: a.ask("!!document.querySelector('.joinbtn')?.onclick"), 10) and press(".joinbtn"))
    until(lambda: a.js("!!document.querySelector('.joinform input')"), 5)
    a.js(f"(()=>{{document.querySelector('.joinform input').value={json.dumps(f'{there}/b/{board}#{edit}')};document.querySelector('.joinform').requestSubmit();return 1}})()")
    check("the link leads to the page of this app", until(lambda: (a.ask("location.pathname") or "").startswith("/j/") and a.ask("location.origin") == a.app.origin, 15), a.ask("location.href"))
    until(lambda: a.ask("!!document.querySelector('#screen input')"), 10)
    a.js("(()=>{const i=document.querySelector('#screen input');i.value='Jo';i.dispatchEvent(new Event('input',{bubbles:true}));i.form.requestSubmit();return 1})()")
    on = lambda: until(lambda: a.ask("location.pathname.startsWith('/j/')&&!!window.board&&board.sync?.state==='live'&&!!document.querySelector('#wclose')"), 20)
    check("the friend's board is open in the window", on() and a.js("document.querySelector('#title').textContent") == "From a friend", a.ask("document.body.innerText.slice(0,300)"))
    a.draw("made in the window")
    check("work is saved over there", until(lambda: a.js("!board.sync.unsaved"), 10) and any("made in the window" in json.dumps(b) for b in ask("search", {"q": "made window"})["boards"]))
    press("#home")
    check("home leads to the own boards, with the friend's in its own list", until(lambda: a.ask("location.pathname==='/'&&document.querySelector('#joined .nm')?.textContent==='From a friend'"), 15))
    press("#joined .nm")
    check("and it opens again without a question", on())
    a.close()
    check("closes", a.gone())
    friend.end()
    hits = [str(f.relative_to(tmp)) for d in ("window", "boards") for f in (tmp / d).rglob("*") if f.is_file() and edit.encode() in f.read_bytes()]
    check("the link's secret is only where the links are kept", hits and all(h.replace("\\", "/").startswith("boards/joined") for h in hits), hits)


def stranger(tmp):
    """The host is gone and another program answers at its address: it never hears from the window, so it gets no key."""
    a = Hand(tmp).open()
    a.home()
    check("a board", a.board() and a.lose_host())
    heard, s = [], socket.socket()
    until(lambda: bind(s, int(a.app.origin.rsplit(":", 1)[1])), 10)
    s.listen(5)
    s.settimeout(0.2)
    stop = time.monotonic() + 8
    a.js("fetch('/api/host/state',{headers:{'x-key':'made-up'}}).catch(()=>{});new Image().src='/p/icon.svg?1';1")
    while time.monotonic() < stop:
        try:
            c, _ = s.accept()
        except TimeoutError:
            continue
        heard.append("somebody called")
        c.settimeout(2)
        try:
            heard.append(c.recv(300)[:60])
        except (TimeoutError, ConnectionError) as e:
            heard.append(repr(e))
        c.close()
    s.close()
    check("it hears nothing", not heard, heard)
    a.close()
    check("closes", a.gone())


def bind(s, port):
    try:
        s.bind(("127.0.0.1", port))
        return True
    except OSError:
        return False


def ports(tmp):
    """The host's address: the port from its settings, and a free one when that is taken."""
    (tmp / "boards").mkdir(parents=True)
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        free = s.getsockname()[1]
        (tmp / "boards" / "host.json").write_text(json.dumps({"port": free}))
        app = w.App(boards=tmp / "boards", data=tmp / "window", hidden=True)
        app.plan()
        check("taken: another one", app.origin != f"http://127.0.0.1:{free}")
    app.plan()
    check("free: the one from the settings", app.origin == f"http://127.0.0.1:{free}")
    check("without one it is 4390, as the host takes it", w.PORT == 4390 and "settings.port || 4390" in (ROOT / "host" / "main.mjs").read_text(encoding="utf-8"))


def signout(tmp):
    """Windows signs out right after a stroke: not held up, and the stroke, the choices and the place are saved."""
    a = Hand(tmp).open()
    a.home()
    a.board()
    (tmp / "window" / "window.json").unlink(missing_ok=True)
    a.js("localStorage.setItem('style','\"last\"')")
    a.draw("the last one")
    asks = [end_session(h, 0x0011, 0) for h in (a.h, out_window())]
    t0 = time.monotonic()
    end_session(out_window(), 0x0016, 1)
    took = time.monotonic() - t0
    check("not held up", asks == [1, 1] and took < 4, f"{asks}, {took:.1f} s")
    check("place, choice and host", (tmp / "window" / "window.json").is_file() and kept(tmp)["v"].get("style") == '"last"' and not (tmp / "boards" / "host.lock").exists())
    print("board", a.id, a.app.hwnd, flush=True)
    os._exit(1 if bad else 0)  # Windows ends this program now; the next part looks for what is left


def after(tmp):
    """The start after the sign-out."""
    id, h = (tmp / "board.txt").read_text().split()
    check("the window went with its program", until(lambda: not u.IsWindow(W.HWND(int(h))), 10))
    a = Hand(tmp).open()
    check("the stroke is there", a.home() and a.show(id) and until(lambda: a.notes() == ["the last one"], 10), a.notes())
    a.close()
    a.gone()


def log(tmp):
    f = tmp / "window" / "app.log"
    return [x for x in (f.read_text(encoding="utf-8").splitlines() if f.is_file() else []) if x.strip() and not x.startswith("---")]


def words(tmp):
    """Right-click in text and red lines under misspelled words, on a board with a guest: he sees the right words, and nothing of the marks."""
    marked, event = [], w.App.window_event

    def heard(self, m):
        if m.get("ev") == "marked":  # Chromium's own answer to a right-click: the misspelled word under the mouse, or nothing
            marked.append(m["word"])
        return event(self, m)
    w.App.window_event = heard
    a = Hand(tmp).open()
    a.home()
    a.js("localStorage.setItem('set',JSON.stringify({...JSON.parse(localStorage.getItem('set')||'{}'),picker:false}));0")  # no templates over the new board
    check("a board", a.board("Words") and a.draw("I definately walked to the end and recieve Zorvath."))
    a.js("board.sync.edit([['=',board.objects[0].id,{x:-260}]]);board.jumpTo({x:-300,y:-120,z:1});0")  # beside the guest's
    until(lambda: a.js("!board.sync.unsaved"), 10)
    links = a.api(f"boards/{a.id}/links")["links"]
    g = subprocess.Popen([w.find_node(), str(ROOT / "tests" / "window_guest.mjs"), a.app.origin.rsplit(":", 1)[1], a.id, links["edit"]], stdin=subprocess.PIPE, stdout=subprocess.PIPE, creationflags=0x08000000)
    g.stdout.readline()

    def guest(say="say"):
        g.stdin.write((say + "\n").encode())
        g.stdin.flush()
        return json.loads(g.stdout.readline()) if say == "say" else None

    def stand(what, **more):
        return a.app.shell.do("stand", what=what, **more)

    def mouse(at, button="left", n=1):
        for kind in ("mouseDown", "mouseUp"):
            stand("input", event={"type": kind, "button": button, "x": round(at[0]), "y": round(at[1]), "clickCount": n})

    def keys(*all_):
        for c in all_:
            for kind in ("keyDown", "char", "keyUp"):
                stand("input", event={"type": kind, "keyCode": c})

    def place(word, sel="div.write"):
        return a.js(f"""(()=>{{const w=document.createTreeWalker(document.querySelector('{sel}'),4);let n;while(n=w.nextNode()){{const i=n.data.indexOf({json.dumps(word)});if(i>=0){{const r=document.createRange();r.setStart(n,i);r.setEnd(n,i+{len(word)});
          const b=r.getBoundingClientRect();return [b.left+b.width/2,b.top+b.height/2]}}}}return null}})()""")

    rows = lambda: a.js("[...document.querySelectorAll('.menu:not(.leaving) .item')].map(n=>(n.disabled?'-':'')+n.textContent)")
    menus = lambda: a.js("document.querySelectorAll('.menu:not(.leaving)').length")

    def shut():
        a.js("for(const m of document.querySelectorAll('.menu:not(.leaving)'))dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',cancelable:true}));0")
        until(lambda: a.js("!document.querySelector('.menu')"), 5)

    def mark(word):
        """Is this word marked? For the answer no menu of the page may come first."""
        shut()
        n, at = len(marked), place(word)
        a.js("window.raw=1")
        mouse(at, "right")
        until(lambda: len(marked) > n, 5)
        a.js("window.raw=0")
        return marked[-1] if len(marked) > n else "no click"

    def right(word, sel="div.write"):
        shut()
        mouse(place(word, sel), "right")
        until(lambda: menus(), 5)
        return rows()

    def choose(text):
        a.js(f"[...document.querySelectorAll('.menu:not(.leaving) .item')].find(n=>n.textContent==={json.dumps(text)}).click()")
        until(lambda: a.js("!document.querySelector('.menu')"), 5)

    def edit():
        at = a.js("(()=>{const o=board.objects.find(o=>o.t==='note'&&o.tx.startsWith('I ')),r=document.querySelector('#stage').getBoundingClientRect(),c=board.cam;return [r.left+(o.x+o.w/2-c.x)*c.z,r.top+(o.y+o.h-30-c.y)*c.z]})()")
        mouse(at)
        mouse(at, n=2)
        return until(lambda: a.js("!!board.B.editing"), 5)
    text_ = lambda: a.js("import('/p/js/text.js').then(m=>(m.writtenNow()||{}).tx)")
    a.js("addEventListener('contextmenu',e=>{if(window.raw)e.stopImmediatePropagation()},true);0")
    try:
        check("the note is being written, with red lines on", edit() and a.js("document.querySelector('div.write').spellcheck") is True)
        a.js("(()=>{const e=document.querySelector('div.write');getSelection().selectAllChildren(e);getSelection().collapseToEnd()})()")
        time.sleep(0.3)
        keys("Space", "s", "o", "Space")  # in a field that the page itself gave the focus, Chromium looks from the first word typed on
        time.sleep(2)  # it looks when the typing rests; a click before that puts it off to the next word
        check("a wrong word is marked, also one that was there before", until(lambda: mark("definately") == "definately", 8), marked[-3:])
        check("a right one is not", mark("walked") == "", marked[-1:])
        got = right("definately")
        check("the menu begins with what was meant, then the kit's rows, and it is the only one", got[:1] == ["definitely"] and "Add to my words" in got and got[-4:] == ["Cut", "Copy", "Paste", "Select all"] and menus() == 1, got)
        choose("definitely")
        check("a click puts it in, the note is still being written", until(lambda: text_() == "I definitely walked to the end and recieve Zorvath. so ", 5) and a.js("!!board.B.editing&&document.activeElement===document.querySelector('div.write')"), text_())
        check("the guest sees it", until(lambda: any(x.startswith("I definitely") for x in guest()), 8), guest())
        guest("hers")
        until(lambda: "hers" in a.notes(), 8)
        a.js("document.querySelector('div.write').dispatchEvent(new KeyboardEvent('keydown',{key:'z',ctrlKey:true,bubbles:true,cancelable:true}))")
        check("one undo takes back only that", until(lambda: sorted(guest()) == ["I definately walked to the end and recieve Zorvath. so ", "from the guest", "hers"], 8), guest())
        a.js("(()=>{const e=document.querySelector('div.write');getSelection().selectAllChildren(e);getSelection().collapseToEnd()})()")
        time.sleep(0.3)
        keys("n", "o", "Space")
        time.sleep(2)
        check("the mark is there again with the next word", until(lambda: mark("definately") == "definately", 8), marked[-3:])
        rev = a.js("board.sync.rev")
        right("Zorvath")
        choose("Add to my words")
        check("a word of my own is kept on this PC", until(lambda: (tmp / "window" / "words.json").is_file(), 5) and kept(tmp, "words.json") == {"words": ["Zorvath"]})
        time.sleep(1)
        check("nothing of it went to the board", a.js("board.sync.rev") == rev and not [p for p in (tmp / "boards").rglob("*") if p.is_file() and b'"words"' in p.read_bytes()])
        a.js("(()=>{const e=document.querySelector('div.write');getSelection().selectAllChildren(e);getSelection().collapseToEnd()})()")
        time.sleep(0.3)
        keys("a", "Space")
        time.sleep(2)
        check("it loses its mark with the next word, the others keep theirs", until(lambda: mark("Zorvath") == "", 8) and mark("recieve") == "recieve", marked[-3:])
        shut()
        a.js("(()=>{const e=document.querySelector('div.write');getSelection().selectAllChildren(e);getSelection().collapseToEnd()})()")
        time.sleep(0.3)
        keys("t", "e", "h", "Space")
        time.sleep(2)
        keys("o", "k")
        t0 = time.monotonic()
        still = mark("recieve")
        check("the marks stay while more is typed", still == "recieve", f"{still}, {time.monotonic() - t0:.2f} s")
        check("and a new wrong word gets one", until(lambda: mark("teh") == "teh", 8), marked[-3:])
        right("teh")
        choose("Select all")
        check("Select all takes the note's words only", until(lambda: a.js("String(getSelection()).length") > 40, 5) and right("walked")[-4:] == ["Cut", "Copy", "Paste", "Select all"])
        choose("Cut")
        check("Cut", until(lambda: text_() == "", 5) and "definately" in stand_board(a), text_())
        mouse(a.js("(r=>[r.left+r.width/2,r.top+r.height/2])(document.querySelector('div.write').getBoundingClientRect())"), "right")
        until(lambda: menus(), 5)
        choose("Paste")
        check("Paste brings it back, for the guest too", until(lambda: any((y := " ".join(x.split())).startswith("I definately") and y.endswith("teh ok") for x in guest()), 8), guest())
        right("walked")
        a.js("dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',cancelable:true}))")
        check("Escape closes the menu, not the note", until(lambda: not menus(), 5) and a.js("!!board.B.editing"))
        a.js("import('/p/js/text.js').then(m=>{m.finish()})")
        at = a.js("(()=>{const r=document.querySelector('#stage').getBoundingClientRect(),c=board.cam,o=board.objects.find(o=>o.tx==='hers');return [r.left+(o.x+o.w/2-c.x)*c.z,r.top+(o.y+o.h/2-c.y)*c.z]})()")
        mouse(at, "right")
        until(lambda: menus(), 5)
        check("on a thing the board's own menu, one only", menus() == 1 and "Duplicate" in "".join(rows()) and "Select all" not in rows()[-1:], rows())
        shut()
        a.js("import('/p/js/extras.js').then(m=>{m.settings()})")
        flip = "document.querySelector('[aria-label=\"Mark misspelled words\"]')"
        check("Settings has the switch, and it is on", until(lambda: a.js(f"!!{flip}&&{flip}.getAttribute('aria-checked')==='true'"), 5))
        a.js(flip + ".click()")
        check("switched off it is kept", until(lambda: json.loads((tmp / "window" / "look.json").read_text(encoding="utf-8")).get("spelling") is False if (tmp / "window" / "look.json").is_file() else False, 5))
        a.js("dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true}))")
        until(lambda: a.js("!document.querySelector('.dialog')"), 5)
        edit()
        a.js("(()=>{const e=document.querySelector('div.write');getSelection().selectAllChildren(e);getSelection().collapseToEnd()})()")
        time.sleep(0.3)
        keys("Space", "g", "o", "Space")
        time.sleep(2)
        check("and no word is marked any more; the menu still helps", mark("recieve") == "" and right("recieve") == ["-Cut", "-Copy", "Paste", "Select all"] or rows()[-1:] == ["Select all"] and "receive" not in rows(), (marked[-1:], rows()))
        shut()
        a.js("import('/p/js/text.js').then(m=>{m.finish()})")
    finally:
        g.stdin.close()
        g.wait(10)
    a.home()
    a.js("0")
    a.app.sure = True
    a.close()
    check("everything ends", a.gone())


def stand_board(a):
    """What the window's stand-in for the clipboard holds."""
    return a.app.shell.do("board") or ""


PARTS = {f.__name__: f for f in (first, hard, unreadable, files, copying, links, strokes, away, early, stuck, crashed, lost, unsaved, second, joined, stranger, ports, words, signout)}
DIED, GONE = r"the host stopped by itself \(code 1\)", r"the window is gone: its program ended \(exit code (?:None|\d+)\)"
KILLED = r"window: its program had not ended after 1 s and was stopped"
SAYS = {  # what a part causes on purpose may stand in the log, these whole lines and no other
    "hard": [DIED, GONE, KILLED], "lost": [GONE, KILLED], "stranger": [DIED], "crashed": [r"window: \{'ev': 'page-gone', 'reason': 'killed'\}"],
    "stuck": [r"the page did not do it: The window did not answer \(js\)\.", "closed without an answer from the page"],
    "away": [DIED, r"window: \{'ev': 'load-failed', 'code': -20, 'text': 'ERR_BLOCKED_BY_CLIENT'\}", r"the host did not say how many guests there are: (?:ConnectionResetError\(10054, .*\)|URLError\(ConnectionRefusedError\(10061, .*\)\))"],
    "unsaved": ["closed: Not everything could be saved on: “Pears”\\."],
    "ports": [r"port \d+ can't be used: OSError\(10048, .*\)"],
    "unreadable": ["window: page_start failed: PermissionError 13", r"the page's choices were not saved, page\.json can't be read just now: PermissionError\(13, 'Permission denied'\)", r"page\.json was damaged and is kept as page\.json\.damaged: JSONDecodeError"],
    "files": [r"Traceback \(most recent call last\):\n  File \".*kept\.py\", line \d+, in begin\n    f = open\(beside, \"xb\"\)\nFileNotFoundError: .*\\\\not there\\\\x\.txt\..*\.part'"]}


def one(name, tmp):
    done = threading.Event()

    def watch():
        end = time.monotonic() + 280
        while not done.wait(0.1):
            front = u.GetForegroundWindow()
            pid = W.DWORD()
            u.GetWindowThreadProcessId(front, ctypes.byref(pid))
            if pid.value == os.getpid() or time.monotonic() > end:
                print("BAD " + ("took the focus" if pid.value == os.getpid() else "took too long") + ", stopped after: " + last[0], flush=True)
                os._exit(1)
    threading.Thread(target=watch, daemon=True).start()
    try:
        (after if name == "after" else PARTS[name])(tmp)
    except Exception as e:
        import traceback
        check("the check itself", False, traceback.format_exc() + repr(e))
    rest = "\n".join(log(tmp))
    for s in SAYS.get(name, []):
        rest = re.sub(rf"(?m)^(?:{s})$\n?", "", rest)
    check("nothing else in the log", not rest, rest[-3000:])
    f = tmp / "window" / "app.log"
    check("no key in the log", not f.is_file() or not re.search(r"#host=\w", f.read_text(encoding="utf-8")))
    done.set()
    sys.stdout.flush()
    os._exit(1 if bad else 0)


def main():
    if len(sys.argv) == 3 and Path(sys.argv[2]).is_dir():
        one(sys.argv[1], Path(sys.argv[2]))
    failed, count, base = [], [0, 0], Path(tempfile.mkdtemp(prefix="commons-parts-"))

    def part(name, tmp):
        r = subprocess.run([sys.executable, "-B", str(Path(__file__).resolve()), name, str(tmp)], timeout=320, creationflags=0x08000000, stdout=subprocess.PIPE, stderr=subprocess.STDOUT)
        said = r.stdout.decode("utf-8", "replace").replace("\r", "")
        print(f"== {name}\n{said}", end="", flush=True)
        count[0] += len(re.findall(r"(?m)^ok  ", said))
        count[1] += len(re.findall(r"(?m)^BAD ", said))
        if r.returncode:
            failed.append(name)
        return said
    try:
        for name in sys.argv[1:] or PARTS:
            tmp = base / name
            tmp.mkdir()
            said = part(name, tmp)
            if name == "signout" and (m := re.search(r"(?m)^board (\S+ \d+)", said)):
                (tmp / "board.txt").write_text(m[1])
                part("after", tmp)
    finally:
        until(lambda: shutil.rmtree(base, ignore_errors=True) or not base.exists(), 20)
    print(f"{count[0]} ok, {count[1]} bad" + (", failed: " + ", ".join(failed) if failed else ", all ok"))
    return 1 if failed or count[1] else 0


if __name__ == "__main__":
    sys.exit(main())
