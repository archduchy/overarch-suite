"""Keystone's real window, hidden (not to be seen, never active, no taskbar button), on copies of the demo book. What it would
open outside is only recorded, and the clipboard is a stand-in.
Run: python tools/tests/window_check.py [main|text|look|quick|lost|write]   one part, or all six (about five minutes)
  main  opens, calls, links, spelling marks, speech, dialogs, a second start          text  typed text survives closing, signing
  look  theme, place, full screen, morph, minimize                                          out, a crashed page and a killed window
  quick two quick clicks on full screen and on maximize right after the start
  lost  the window's program ends by itself      write  the reading keys, notes, places, the menu in text, own words
One line per check; ends with 1 if one failed. It stops at once when its window takes the focus."""
from __future__ import annotations

import ctypes
import json
import os
import shutil
import subprocess
import sys
import tempfile
import threading
import time
import traceback
from pathlib import Path
from unittest import mock

HERE = Path(__file__).resolve().parent
sys.path[:0] = [str(HERE.parent), str(HERE)]
import _log_guard  # noqa: E402,F401  (this run's app.log is a temp file)
from novelkit import app, filedialog, shellwin, window, winmotion  # noqa: E402
from novelkit.features import store  # noqa: E402

u = window._u
u.IsWindow.argtypes = u.SendMessageTimeoutW.argtypes = None
bad: list[str] = []
last = [""]


def read(p: Path) -> str:
    for _ in range(100):  # the app swaps the file in while it is read here: Windows says no for that moment
        try:
            return p.read_text(encoding="utf-8", errors="replace") if p.is_file() else ""
        except PermissionError:
            time.sleep(0.02)
    raise PermissionError(f"{p.name} stayed locked for 2 s")


def check(name: str, ok, more="") -> bool:
    last[0] = name
    print(("ok    " if ok else "FAIL  ") + name + (f"  {more}" if more != "" and not ok else ""), flush=True)
    if not ok:
        bad.append(name)
    return bool(ok)


def wait(fn, secs=10.0, step=0.05):
    end = time.time() + secs
    while True:
        try:
            r = fn()
        except shellwin.ShellError:
            r = None
        if r or time.time() > end:
            return r
        time.sleep(step)


def end_page(win) -> int:
    """Ends the process that draws this test's own page, as a crash would. Only one that names this test's own profile folder:
    Windows uses process ids again, so a child of the window program's id alone could be somebody else's."""
    ask = f"ConvertTo-Json -Compress @(Get-CimInstance Win32_Process -Filter 'ParentProcessId={win.shell.pid}' | Select-Object ProcessId, Name, CommandLine)"
    r = subprocess.run(["powershell", "-NoProfile", "-Command", ask], capture_output=True, text=True, timeout=60, creationflags=0x08000000)
    own, n = f"--user-data-dir={(win.data / 'profile').resolve()} ".lower(), 0
    for p in json.loads(r.stdout or "[]"):
        line = (p["CommandLine"] or "").replace('"', "").lower() + " "
        if p["Name"].lower() == "electron.exe" and own in line and "--type=renderer " in line:
            n += 1
            subprocess.run(["taskkill", "/PID", str(p["ProcessId"]), "/F"], capture_output=True, timeout=60, creationflags=0x08000000)
    return n


class Bench:
    """Made-up books and an app data folder of their own; one window after the other on them."""

    def __init__(self):
        self.tmp = Path(tempfile.mkdtemp(prefix="novelkit-selftest-")).resolve()
        self.old = store.configure(appdata=self.tmp / "appdata", backups=self.tmp / "backups", books=self.tmp)
        self.books = app._selftest_books(self.tmp)
        app._HIDDEN["on"] = True
        app._ST.update(tmp=self.tmp, books=self.books)
        self.opened: list[str] = []
        self.log: list[str] = []
        self.damaged = 0  # how often the log named the one damaged book among the test's books
        self.patches = [mock.patch.object(app, "list_books", return_value=self.books), mock.patch.object(os, "startfile", self.opened.append),
                        mock.patch.object(app, "_log", self.logged),
                        mock.patch.object(window, "message_box", lambda t, _title: self.log.append("BOX " + t))]
        for p in self.patches:
            p.start()

    def logged(self, m=None):
        if m and str(m).startswith("broken can't be opened: book.yaml: YAML error:"):
            self.damaged += 1
        else:
            self.log.append(str(m or traceback.format_exc()))

    def open(self, drive, dry=True, until="!!(window.OA&&OA.cur())"):
        """Runs one window; drive(win) works with it once the page says `until`; its end closes it when it is still there."""
        win = app._open_window("Keystone", app._TestWindow)
        app._ST["window"] = win
        api, done = app._SelftestApi(dry_scrape=dry), threading.Event()
        win.api = api

        def work(w):
            try:
                if check("window opens", w.ready.wait(60)):
                    wait(lambda: w.shell.js(until), 30)
                    drive(w)
            except Exception as e:
                check("the check itself", False, repr(e))
            finally:
                if w.shell.proc.poll() is None and w.shell.hwnd and u.IsWindow(w.hwnd):
                    try:
                        w.destroy()
                    except Exception:
                        w.shell.kill()

        def watch():
            while not done.wait(0.05):
                if win.hwnd and u.GetForegroundWindow() == win.hwnd:
                    print(f"FAIL  took the focus, stopped at once after: {last[0]}", flush=True)
                    win.shell.kill()
                    self.end()
                    os._exit(1)
        threading.Thread(target=watch, daemon=True).start()
        check("the first of its kind", win.first())
        try:
            win.code = win.run(api, then=work)
        finally:
            done.set()
        return win

    def end(self):
        for p in reversed(self.patches):
            p.stop()
        store.configure(**self.old)
        for _ in range(225):  # up to 45 s: Windows can take over 20 s to clear a window program away
            shutil.rmtree(self.tmp, ignore_errors=True)
            if not self.tmp.exists():
                return
            time.sleep(0.2)
        check("the test's own folder is gone", False, self.tmp)


EDIT = """(async()=>{const b=OA.cur();await OA.editor.show("chapter",b,1);return 1})();1"""
TA = "document.getElementById('oaedTa')"


def type_in(js, text: str) -> None:
    js(f"(()=>{{const t={TA};t.value={json.dumps(text)};t.dispatchEvent(new Event('input'))}})();1")


def open_editor(js) -> bool:
    js(EDIT)
    return bool(wait(lambda: js(f"!!{TA}"), 15))


def main(b: Bench):
    def drive(w):
        js, h = w.shell.js, w.hwnd
        check("not to be seen, tool window, never active", app.unseen(h) and u.GetWindowLongPtrW(h, -20) & 0x08000080 == 0x08000080)
        check("the page is Keystone's, with the title bar", js("[document.title,location.origin,APP].join()") == "Keystone,app://keystone,true"
              and wait(lambda: js("document.body.classList.contains('chrome')||getComputedStyle(document.getElementById('wclose')).display!=='none'"), 10))
        check("only the Api's own names are there", set(js("Object.keys(window.pywebview.api)")) == {
            n for n in dir(app._SelftestApi) if not n.startswith("_") and callable(getattr(app._SelftestApi, n))} | {"win_edit", "win_parts"})
        check("no way to the program from the page", js("[typeof require,typeof process,typeof module].join()") == "undefined,undefined,undefined")
        check("no error in the page", js("OA.errors().length") == 0, js("JSON.stringify(OA.errors())"))
        check("the app's own start ran once", js("OA.perf().bridge") is not None)
        # every reading action the app has answers through the pipe (a figure that is no number would break the line)
        js("window.got=null;pywebview.api.load(OA.cur()).then(r=>{window.got=Object.keys(r).length},e=>{window.got=String(e)});1")
        check("a whole book goes through", isinstance(wait(lambda: js("window.got"), 30), int), js("window.got"))
        js("window.no=0;for(const [n,a] of [['x',[]],['win_state',[1]],['win_drag',['s']],['win_frame',[1,-2,true]]])pywebview.api[n](...a).catch(()=>window.no++);1")
        check("odd calls are refused", wait(lambda: js("window.no") == 4, 10), js("window.no"))
        check("the one that got as far as Python is in the log", len(b.log) == 1 and "missing 1 required positional argument" in b.log[0], b.log)
        b.log.clear()
        js("window.len=0;OA.call('spell.wrong',{words:[]}).then(()=>pywebview.api.x('edit.card_check',{book:OA.cur(),id:'lin-feng',text:'word '.repeat(380000)})).then(r=>{window.len=1},e=>{window.len=String(e)});1")
        check("a message of a whole novel goes through", wait(lambda: js("window.len"), 60) == 1, js("window.len"))

        # links
        js("(()=>{const a=document.createElement('a');a.id='tl';a.href='https://example.com/x';a.textContent='x';document.body.append(a)})();1")
        for go in ("location.href='https://example.com/'", "window.open('https://example.com/')", "document.getElementById('tl').click()"):
            js(go + ";1")
            time.sleep(0.4)
        check("the page can't be led away, and nothing opens by itself", js("location.origin") == "app://keystone" and b.opened == [], b.opened)
        js("window.ou=null;pywebview.api.open_url('https://www.webnovel.com/book/x_1').then(r=>{window.ou=r});1")
        check("a listed link opens in the default browser", wait(lambda: js("window.ou&&window.ou.ok"), 8) is True and b.opened == ["https://www.webnovel.com/book/x_1"], b.opened)
        js("window.ou=null;pywebview.api.open_url('https://evil.example/').then(r=>{window.ou=r});1")
        check("another one is refused", wait(lambda: js("window.ou&&window.ou.error"), 8) and len(b.opened) == 1)
        check("no network", js("window.net=0;fetch('https://example.com/').then(()=>{window.net=1},()=>{window.net=2});1") == 1 and wait(lambda: js("window.net") == 2, 10))

        # what the page uses of the browser
        js("window.clip=[];Object.defineProperty(navigator,'clipboard',{configurable:true,value:{writeText:async t=>{window.clip.push(t)}}});1")
        js("navigator.clipboard.writeText('made up');1")
        check("copying (stand-in, the real clipboard is not touched)", js("window.clip.join()") == "made up")
        voices = wait(lambda: js("speechSynthesis.getVoices().length"), 10)
        check("read-aloud has this PC's voices", voices, voices)
        check("backdrop glass as before", js("document.documentElement.classList.contains('lgref')") is True)
        check("every place that starts by itself waited for the page", js("document.readyState") == "complete" and js("typeof OA.rescue.flush") == "function")

        # spelling marks
        if check("the chapter editor opens", open_editor(js)):
            base = js(TA + ".value")
            type_in(js, "Wrod one is wrogn. This line is fine.\n" + "A long line of plain words. " * 400 + "\nLast lien")
            marks = lambda: js("[...(CSS.highlights.get('oa-spell')||[])].map(r=>r.toString()).sort().join()")
            check("wrong words get a mark", wait(lambda: "Wrod" in (marks() or "") and "wrogn" in marks(), 15) and "fine" not in marks(), marks())
            check("the word being typed has none yet", js(f"{TA}.selectionStart") is not None)
            same = js("""(()=>{const t=document.getElementById('oaedTa'),m=t._sp.m,c=getComputedStyle(t),d=getComputedStyle(m);t.scrollTop=300;m.scrollTop=300;
              const r=t.getBoundingClientRect(),q=m.getBoundingClientRect();
              return {font:c.font===d.font,pad:c.padding===d.padding,left:Math.abs(q.left-r.left-t.clientLeft),top:Math.abs(q.top-r.top-t.clientTop),w:m.clientWidth-t.clientWidth,
               h:m.scrollHeight-t.scrollHeight,at:m.scrollTop-t.scrollTop,ev:d.pointerEvents,color:d.color}})()""")
            drift = js("(()=>{const t=document.getElementById('oaedTa'),m=t._sp.m,d=()=>m.scrollHeight-t.scrollHeight,a=d();t.value+='\\nmore words here. '.repeat(400);t.dispatchEvent(new Event('input'));return new Promise(r=>setTimeout(()=>r([a,d()]),1500))})()")
            check("and no line lies lower than its words, however long the text", drift[0] == drift[1] and abs(drift[0]) <= 2, drift)
            check("the marks lie exactly under the words", same["font"] and same["pad"] and max(same["left"], same["top"], abs(same["w"]), abs(same["at"])) <= 1
                  and same["ev"] == "none" and same["color"] == "rgba(0, 0, 0, 0)", same)
            js(f"{TA}.style.height='900px';1")
            check("and stay there when the box is made bigger", wait(lambda: js("(()=>{const t=document.getElementById('oaedTa');return Math.abs(t._sp.m.offsetHeight-t.clientHeight)<=1})()"), 5))
            ms = js("(()=>{const t=document.getElementById('oaedTa'),a=performance.now();for(let i=0;i<20;i++){t.value+='x';t.dispatchEvent(new Event('input'))}return performance.now()-a})()")
            check("typing stays quick", ms < 200, ms)
            type_in(js, base)
            js("OA.editor.close('chapter');1")

        # a dialog that waits holds nothing up, and closing the window ends it
        with mock.patch.object(filedialog, "pick", lambda *a, **k: (time.sleep(2), "")[1]), mock.patch.dict(w.api.__dict__, {"_dry": False}):
            js("window.dlg=null;window.sv=null;OA.call('safety.pick_folder',{}).then(r=>{window.dlg=r});OA.call('settings.set',{values:{daily_goal:777}}).then(r=>{window.sv=r});1")
            check("a save goes through while a dialog waits", wait(lambda: js("window.sv&&!window.dlg"), 1.5) is True)
            check("and the dialog's answer comes", wait(lambda: js("window.dlg&&window.dlg.folder===''"), 6) is True)
        js("window.o=[];for(let i=0;i<25;i++)OA.call('settings.set',{values:{daily_goal:i}}).then(()=>window.o.push(i));1")
        check("saves are written in the order they were sent", wait(lambda: js("window.o.length") == 25, 20) and js("window.o.join()") == ",".join(map(str, range(25)))
              and store.read(store.global_file("settings"), {}).get("daily_goal") == 24)

        code = (f"import sys;sys.path.insert(0,{str(HERE.parent)!r});from novelkit import window as w;from pathlib import Path;"
                f"h=w.Window(lambda:'',data=Path({str(w.data)!r}),app_id='x',log=print,hidden=True);h.app_id={w.app_id!r};print(h.first())")
        out = subprocess.run([sys.executable, "-B", "-c", code], capture_output=True, text=True, timeout=60, creationflags=0x08000000)
        check("a second start shows the first and ends", out.stdout.strip() == "False" and wait(lambda: w.brought == 1, 5), out.stdout + out.stderr)
        js("setTimeout(()=>document.getElementById('wclose').click(),100);1")
        check("closes from its own button", wait(lambda: not u.IsWindow(w.hwnd), 20))
    w = b.open(drive)
    check("ends cleanly", w.code == 0 and w.lost == "" and w.mutex is None, w.lost)
    check("the damaged book is in the log once", b.damaged == 1, b.damaged)
    check("nothing in the log", b.log == [], "\n".join(b.log)[:2000])


def text(b: Bench):
    """What is typed and not saved survives what it survived before."""

    kept = lambda what: any(what in read(p) for p in (b.tmp / "appdata").rglob("*"))
    chapter = lambda: "".join(read(p) for p in sorted((b.books[0] / "chapters").glob("*.md")))
    before = chapter()

    def asks(w):
        js = w.shell.js
        w.close_now = False
        if not check("the chapter editor opens", open_editor(js)):
            return
        type_in(js, "typed before Alt+F4")
        check("the window knows of it", wait(lambda: w.dirty(), 8))
        u.PostMessageW(w.hwnd, 0x0010, 0, 0)  # WM_CLOSE, as from Alt+F4 or the taskbar
        box = "[...document.querySelectorAll('.oamodal')].map(m=>m.textContent).join()"
        check("closing asks", wait(lambda: "unsaved edits" in (js(box) or ""), 10), js(box))
        time.sleep(1)
        check("and the window stays", u.IsWindow(w.hwnd) and js(TA + ".value") == "typed before Alt+F4")
        js("[...document.querySelectorAll('.oamodal button')].find(x=>x.textContent==='Keep editing').click();1")
        check("Keep editing keeps it", wait(lambda: "unsaved edits" not in (js(box) or ""), 5) and js(TA + ".value") == "typed before Alt+F4")
        u.PostMessageW(w.hwnd, 0x0010, 0, 0)
        wait(lambda: "unsaved edits" in (js(box) or ""), 10)
        js("setTimeout(()=>[...document.querySelectorAll('.oamodal button')].find(x=>x.textContent==='Close without saving').click(),100);1")
        check("Close without saving closes", wait(lambda: not u.IsWindow(w.hwnd), 20))
    w = b.open(asks)
    check("no question of the kit's own, no fault", w.lost == "" and b.log == [], b.log)
    check("nothing was written into the chapters", chapter() == before)

    def signs_out(w):
        js = w.shell.js
        if open_editor(js):
            type_in(js, "typed a moment before the sign-out")
            check("not in its rescue copy yet", not kept("typed a moment before the sign-out"))
            w.signing_out()
            check("a sign-out puts it there", kept("typed a moment before the sign-out"))
    b.open(signs_out)

    def offers(w):
        js = w.shell.js
        box = "[...document.querySelectorAll('.oamodal')].map(m=>m.textContent).join()"
        check("the next start offers it", wait(lambda: "Unsaved text" in (js(box) or ""), 15), js(box))
        js("[...document.querySelectorAll('.oamodal [data-a=open]')][0].click();1")
        check("Open it brings it back", wait(lambda: js(f"({TA}||{{}}).value") == "typed a moment before the sign-out", 15), js(f"({TA}||{{}}).value"))
        type_in(js, "typed before the crash")
        check("kept while typing", wait(lambda: kept("typed before the crash"), 6))
        js("window.was=1")
        check("the page's own process is ended", end_page(w) == 1)
        check("the page comes back by itself", wait(lambda: js("window.was===undefined&&!!(window.OA&&OA.cur())"), 40))
        check("and offers the text", wait(lambda: "Unsaved text" in (js(box) or ""), 15), js(box))
        js("[...document.querySelectorAll('.oamodal [data-a=open]')][0].click();1")
        check("which is the newest", wait(lambda: js(f"({TA}||{{}}).value") == "typed before the crash", 15), js(f"({TA}||{{}}).value"))
        type_in(js, "typed before the window was killed")
        wait(lambda: kept("typed before the window was killed"), 6)
        w.shell.proc.kill()
    b.log.clear()
    w = b.open(offers)
    check("the app notices, ends and says so", w.lost != "" and any(x.startswith("window lost") for x in b.log), b.log)
    check("the text is still there", kept("typed before the window was killed"))

    def last_one(w):
        js = w.shell.js
        box = "[...document.querySelectorAll('.oamodal')].map(m=>m.textContent).join()"
        check("offered again at the next start", wait(lambda: "Unsaved text" in (js(box) or ""), 15))
        js("[...document.querySelectorAll('.oamodal [data-a=open]')][0].click();1")
        wait(lambda: js(f"!!{TA}"), 15)
        js("document.getElementById('oaedSave').click();1")
        check("Save writes it", wait(lambda: "typed before the window was killed" in chapter(), 10))
        check("and the rescue copy is gone", wait(lambda: not w.dirty() and not kept("typed before the window was killed\""), 10))
    b.open(last_one)


def look(b: Bench):
    place = [140, 110, 1240, 860]

    def drive(w):
        js, h = w.shell.js, w.hwnd
        rect = lambda: window.rects(h)["rect"]
        check("opens where it was", rect() == place, rect())
        check("dark, as the setting says", js("document.documentElement.className.includes('light')") is False and window.attr(h, 20) == 1)
        js("OA.call('settings.set',{values:{theme:'light'}}).then(()=>{window.th=1});1")
        check("the light theme reaches the frame", wait(lambda: js("window.th") == 1 and w.theme == "light" and window.attr(h, 20) == 0, 10), w.theme)
        shown = lambda: wait(lambda: not w.full.hidden and not (w.full.stage and w.full.stage.shown), 8)
        for start in ("usual size", "maximized"):
            if start == "maximized":
                js("document.getElementById('wzoom').click();1")
                check("maximizes", wait(lambda: u.IsZoomed(h), 8) and shown())
                last = lambda: (list(w.full.stage.log) or [{}])[-1]  # written a moment after the stage is gone
                wait(lambda: last().get("why") == "max", 5)
                r = last()
                check("the very first maximize morphs to the size the page ends with, and into its new picture",
                      r.get("why") == "max" and r.get("handWith") == "new" and list(r["handRect"]) == list(window.winmotion.client_rect(h)),
                      {k: r.get(k) for k in ("why", "end", "handWith", "handRect")})
                time.sleep(0.6)
            was = rect()
            w.full.log.clear()
            js("document.getElementById('wfull').click();1")
            check(f"full screen from {start}", wait(lambda: w.full.on and rect() == window.rects(h)["monitor"], 8) and shown(), rect())
            time.sleep(0.5)
            hold = w.api.selftest_fs_hold()
            check("it holds the whole monitor, keeps its caption, has no frame to size it by and draws no edge",
                  hold["ok"] and hold["rect"] == hold["monitor"] and hold["caption"] and not hold["thickframe"] and not hold["ncRendering"], hold)
            c = window.client_size(h)
            m = hold["monitor"]
            check("the page fills it", c == (m[2] - m[0], m[3] - m[1]) and js("[Math.round(innerWidth*devicePixelRatio),Math.round(innerHeight*devicePixelRatio)]") == list(c), c)
            check("the taskbar is not over it", not window.taskbar_over(h))
            js("document.getElementById('wfull').click();1")
            check("and back to the same place", wait(lambda: not w.full.on and rect() == was, 8) and shown(), f"{was} {rect()}")
            time.sleep(0.5)
            check("no longer above the others", not u.GetWindowLongPtrW(h, -20) & window.TOPMOST)
            check("its frame is back", u.GetWindowLongPtrW(h, -16) & window.THICKFRAME == window.THICKFRAME)
            why = [e["why"] for e in w.full.log if e["ev"] == "reveal"]
            check("both were shown by the page or the morph, not by the clock", len(why) == 2 and set(why) <= {"frame", "stage"}, why)
        js("document.getElementById('wzoom').click();1")
        check("restores", wait(lambda: not u.IsZoomed(h) and rect() == place, 8) and shown(), rect())
        u.SetWindowPos(h, None, 200, 150, 1000, 700, 0x0004 | 0x0010)
    b.tmp.joinpath("window").mkdir(exist_ok=True)
    (b.tmp / "window" / "window.json").write_text(json.dumps({"rect": place, "max": False}), encoding="utf-8")
    w = b.open(drive)
    check("the new place is kept", w._read("window.json") == {"rect": [200, 150, 1200, 850], "max": False}, w._read("window.json"))
    check("nothing in the log", b.log == [], b.log)

    def again(w):
        js = w.shell.js
        check("the next start is light at once", js("document.documentElement.classList.contains('light')") is True and window.attr(w.hwnd, 20) == 0)
        check("and at the new place", window.rects(w.hwnd)["rect"] == [200, 150, 1200, 850], window.rects(w.hwnd))
    b.open(again)


def morphs(w) -> tuple:
    """(every size switch so far ran with the morph, what the window's own records say). A first picture may be blank: the window takes
    another one before it switches. "stage" is what came of it; `seqs` are the switches one run of the morph took, "handed" its proper end."""
    wait(lambda: not w.full.stage.report()["active"], 5)
    switches = [(e["seq"], e["stage"]) for e in list(w.full.log) if e["ev"] == "cloak"]
    runs = [(r["seqs"], r["end"]) for r in w.full.stage.report()["runs"] if r["end"] != "blank-snapshot"]
    ok = bool(switches) and all(staged is True for _, staged in switches) and w.full.drawn and w.full.path == "stage" \
        and [n for seqs, _ in runs for n in seqs] == [n for n, _ in switches] and all(end == "handed" for _, end in runs)
    return ok, {"switches": switches, "runs": runs, "drawn": w.full.drawn, "path": w.full.path}


def quick(b: Bench):
    """The clicks come as soon as the buttons work, before the page has drawn its first frame."""
    for name, button, whys, back in (("full screen", "wfull", ["fs-in", "fs-out"], lambda w: not w.full.on),
                                     ("maximize", "wzoom", ["max", "restore"], lambda w: not u.IsZoomed(w.hwnd))):
        was = []

        def twice(w):
            js, rect = w.shell.js, lambda: window.rects(w.hwnd)["rect"]
            was.append(rect())
            js(f"(()=>{{const b=document.getElementById('{button}');b.click();b.click()}})();1")
            did = lambda ev: [e["why"] for e in list(w.full.log) if e["ev"] == ev]
            wait(lambda: len(did("cloak")) == 2 and w.full.log[-1]["ev"] == "reveal" and not w.full.hidden, 15)
            check(f"two quick clicks on {name} right after the start go there and back",
                  did("cloak") == whys and back(w) and wait(lambda: rect() == was[0], 5), (did("cloak"), was[0], rect()))
            check(f"and the page knows after {name}", wait(lambda: js("!document.body.classList.contains('fs')"), 5)
                  and wait(lambda: js("document.getElementById('wfull').title") == "Full screen (F11)", 5))
            check(f"both switches of {name} ran with the morph", *morphs(w))
        b.open(twice, until=f"!!(window.pywebview&&document.getElementById('{button}')&&document.getElementById('{button}').onclick)")
    check("nothing in the log", b.log == [], "\n".join(b.log)[:2000])

    real = winmotion.snapshot

    def blank(*a, **kw):
        pic, ms = real(*a, **kw)
        if pic:
            ctypes.memset(pic.bits, 0, pic.w * pic.h * 4)
        return pic, ms

    def bare(w):
        with mock.patch.object(winmotion, "snapshot", blank):
            w.shell.js("document.getElementById('wzoom').click();1")
            wait(lambda: w.full.log and w.full.log[-1]["ev"] == "reveal", 15)
            ran, seen = morphs(w)
        check("with only blank pictures the window switches without the morph, and morphs() sees that", bool(u.IsZoomed(w.hwnd)) and not ran, seen)
        check("and the log says why", any("old picture: it was blank" in x for x in b.log), b.log)
        print("      the window's records: " + str(seen), flush=True)
    b.open(bare)


def lost(b: Bench):
    said = []

    def drive(w):
        w.say_lost = lambda: said.append((w.mutex, w.shell.proc.poll() is not None))
        t = time.time()
        w.shell.proc.kill()
        w.shell.gone.wait(10)
        check("noticed at once", time.time() - t < 4)
    w = b.open(drive)
    check("the box comes once, when a new start would get through", said == [(None, True)] and w.code == 0, said)
    with mock.patch.object(shellwin, "runtime", side_effect=shellwin.ShellError("missing")), mock.patch.object(sys, "argv", ["x"]):
        app._HIDDEN["on"] = False
        try:
            with mock.patch.object(app, "WINDOW_DATA", b.tmp / "never"):
                n = len(b.opened)
                check("without the window program the book opens as a plain page", app.main([]) == 0 and b.opened[n:] == [str(b.books[0] / "bible.html")], b.opened)
        finally:
            app._HIDDEN["on"] = True


def write(b: Bench):
    """Reading and writing by key, the places that are kept, the menu in text, the novel's own words."""
    book = b.books[0]
    line = "Lin Feng walked along the river and counted every step he took that morning. "
    (book / "chapters" / "0001.md").write_text("---\ntitle: The Gate\n---\n" + "\n\n".join(f"Paragraph {i}. {line * 7}".strip() for i in range(40)) + "\n", encoding="utf-8")
    text_of = lambda n: read(book / "chapters" / f"{n:04d}.md")

    was_there = text_of(1)

    def drive(w):
        js = w.shell.js
        w.close_now = True

        def key(k, **m):
            """A key press where the focus is; true when the app took it."""
            return js(f"(()=>{{const a=document.activeElement||document.body;return !a.dispatchEvent(new KeyboardEvent('keydown',Object.assign({{key:{json.dumps(k)},bubbles:true,cancelable:true}},{json.dumps(m)})))}})()")

        def ask(action, **a):
            js(f"window.ans=null;OA.call({json.dumps(action)},{json.dumps({'book': str(book), **a})}).then(r=>{{window.ans=r}});1")
            return wait(lambda: js("window.ans"), 15) or {}
        shown = lambda n: wait(lambda: js(f"!!(OA.reader.isOpen()&&OA.readerPop.data()&&OA.readerPop.data().n==={n}&&!{TA}&&document.querySelector('#rbody [data-p]'))"), 15)
        mark = """(()=>{const p=document.querySelector('#rbody [data-p="%d"]'),r=document.createRange(),t=document.createTreeWalker(p,4).nextNode();r.setStart(t,0);r.setEnd(t,9);
          const s=getSelection();s.removeAllRanges();s.addRange(r);p.scrollIntoView();return s.toString()})()"""

        def mouse(button, at):
            for kind in ("mouseDown", "mouseUp"):
                w.shell.do("stand", what="input", event={"type": kind, "button": button, "x": round(at[0]), "y": round(at[1]), "clickCount": 1})
        press = lambda text: js(f"(()=>{{const x=[...document.querySelectorAll('.oamodal button')].find(b=>b.textContent==={json.dumps(text)});if(x)x.click();return !!x}})()")
        top = "(()=>{const p=OA.readerPop.place();return p?[p.line,p.off,p.text.slice(0,14)]:null})()"
        js(f"OA.books&&0;(async()=>{{if(OA.cur()!=={json.dumps(str(book))})await pick({json.dumps(str(book))})}})();1") if js("OA.cur()") != str(book) else None
        js("openChapter(1);1")
        if not check("a chapter opens to read", shown(1), js("JSON.stringify([OA.cur(),OA.reader.state()])")):
            return
        time.sleep(0.6)

        def edits():
            # E: edit where it was read, and read on where it was edited
            js("document.getElementById('rbody').scrollTop=1503;1")
            time.sleep(0.3)
            was = js(top)
            check("the place that is read is known", was and was[0] > 2 and was[2].startswith("Paragraph"), was)
            check("E opens the editor", key("e") and wait(lambda: js(f"!!{TA}"), 15))
            time.sleep(0.4)
            at = js(f"(()=>{{const t={TA},v=t.value.slice(0,t.selectionStart);return [v.split('\\n').length-1,v.length-v.lastIndexOf('\\n')-1,t.scrollTop,document.activeElement===t]}})()")
            check("at the line that was read, the caret there", at[:2] == was[:2] and at[2] > 200 and at[3], f"{was} {at}")
            check("in the text E is a letter, and Ctrl+Z the text's own", not key("e") and not key("z", ctrlKey=True) and not key("ArrowRight"))
            js(f"{TA}.scrollTop+=700;1")
            time.sleep(0.2)
            before = text_of(1)
            js("document.getElementById('oaedDone').click();1")
            check("Done goes back to reading", shown(1))
            time.sleep(0.6)
            now = js(top)
            check("further down, where the editor was", now and now[0] > was[0], f"{was} {now}")
            check("and nothing was written", text_of(1) == before)
            check("the reading place is not the editor's", 0.02 < js("OA.readerPop.data().frac") < 0.98, js("OA.readerPop.data().frac"))
            js("document.getElementById('rbody').scrollTop=0;1")
            time.sleep(0.3)
            key("e")
            wait(lambda: js(f"!!{TA}"), 15)
            time.sleep(0.3)
            check("from the very top it opens at the top", js(f"[{TA}.scrollTop,{TA}.selectionStart]") == [0, 0], js(f"[{TA}.scrollTop,{TA}.selectionStart]"))
            base = js(TA + ".value")
            type_in(js, "Typed and not saved.")
            js("setTimeout(()=>document.getElementById('oaedDone').click(),0);1")
            check("Done still asks when something is not saved", wait(lambda: js("document.querySelectorAll('.oamodal').length"), 8) and js(TA + ".value") == "Typed and not saved.")
            press("Keep editing")
            wait(lambda: not js("document.querySelectorAll('.oamodal').length"), 8)
            type_in(js, base)
            js("document.getElementById('oaedDone').click();1")
            check("back to reading", shown(1), js("[...document.querySelectorAll('.oamodal')].map(m=>m.textContent).join()"))

        def turns():
            # the line about a chapter, and the arrow keys
            js("(()=>{const i=document.getElementById('rdRText');i.value='A line nobody saved';i.dispatchEvent(new Event('input',{bubbles:true}));document.activeElement.blur()})();1")
            check("Right goes to the next chapter", key("ArrowRight") and shown(2), js("JSON.stringify(OA.reader.state())"))
            check("the typed line is saved by leaving", wait(lambda: (ask("reading.notes")["reactions"].get("1") or {}).get("text") == "A line nobody saved", 10), ask("reading.notes")["reactions"])
            check("and nothing counts as unsaved", wait(lambda: not w.dirty(), 5))
            check("Left goes back, the line is there", key("ArrowLeft") and shown(1) and js("document.getElementById('rdRText').value") == "A line nobody saved")

        def notes():
            # notes by key
            check("Alt+2 without a selection stays the browser's", not key("2", altKey=True))
            js(mark % 8)
            time.sleep(0.2)
            kind = "(document.querySelector('.rd-pop [data-rd-kind].on')||{dataset:{}}).dataset.rdKind"
            check("Alt+2 on a selection starts a Love it note", key("2", altKey=True) and js(kind) == "love" and js("document.activeElement.id") == "rdNText", js(kind))
            js("document.getElementById('rdNText').value='so good';1")
            check("Alt+4 changes its kind, the text and the focus stay", key("4", altKey=True) and js(kind) == "typo" and js("[document.activeElement.id,document.getElementById('rdNText').value].join()") == "rdNText,so good")
            check("Enter in another kind is a new line", not key("Enter"))
            key("2", altKey=True)
            check("Shift+Enter too", not key("Enter", shiftKey=True))
            check("Enter saves a Love it note", key("Enter") and wait(lambda: not js("!!document.querySelector('.rd-pop')"), 8))
            got = ask("reading.notes")["notes"]
            check("with its kind, its words and its place", [(x["kind"], x["text"], x["ch"]) for x in got] == [("love", "so good", 1)], got)
            js(mark % 30)
            key("1", altKey=True)
            key("Enter", ctrlKey=True)
            check("a second one", wait(lambda: len(ask("reading.notes")["notes"]) == 2, 8))
            ask("reading.note_add", n=3, start=0, end=5, kind="fix", text="third")
            js("getSelection().removeAllRanges();document.activeElement.blur();document.getElementById('rbody').scrollTop=0;1")
            time.sleep(0.3)
            flash = "(document.querySelector('.rd-flash')||{textContent:''}).textContent"
            place = lambda: js("(()=>{const e=document.querySelector('.rd-flash');return e?+e.closest('[data-p]').dataset.p:-1})()")
            check("N shows the first note", key("n") and wait(lambda: place() == 8, 5), place())
            time.sleep(1.8)
            check("N shows the next one", key("n") and wait(lambda: place() == 30, 5), place())
            time.sleep(1.8)
            check("Shift+N goes back", key("N", shiftKey=True) and wait(lambda: place() == 8, 5), place())
            time.sleep(1.8)
            key("n")
            time.sleep(1.8)
            check("past the last one into the next chapter with a note", key("n") and shown(3) and wait(lambda: js(flash) != "", 5), js("JSON.stringify(OA.reader.state())"))
            time.sleep(1.8)
            key("n")
            check("and it says when there is none", wait(lambda: "No open note after" in js("document.getElementById('oatoasts').textContent"), 5))
            js("openChapter(1);1")
            shown(1)

        def menus():
            # the menu in text
            open_editor(js)
            items = lambda: js("OA.textMenu.items()")
            menu = lambda sel, a, z: js(f"(()=>{{const t={sel};t.focus();t.setSelectionRange({a},{z});const r=t.getBoundingClientRect();return !t.dispatchEvent(new MouseEvent('contextmenu',{{bubbles:true,cancelable:true,clientX:r.left+60,clientY:r.top+40}}))}})()") and wait(items, 5)
            base = js(TA + ".value")
            type_in(js, "She will recieve the zhuvarin today.\nThe zhuvarin glows.")
            marks = lambda: js("[...(CSS.highlights.get('oa-spell')||[])].map(r=>r.toString()).sort().join()")
            check("two wrong words", wait(lambda: marks() == "recieve,zhuvarin,zhuvarin", 15), marks())
            got = menu(TA, 12, 12)
            check("a red word gets suggestions and the usual lines", got and "receive" in got and got[-5:] == ["Add to this novel's words", "Cut", "Copy", "Paste", "Select all"], got)
            check("the focus stays in the text", js(f"document.activeElement==={TA}"))
            check("the picture of the menu is over everything", js("(()=>{const m=document.getElementById('oatm'),r=m.getBoundingClientRect();return m.contains(document.elementFromPoint(r.left+20,r.top+20))&&r.right<=innerWidth&&r.bottom<=innerHeight})()"))
            key("ArrowDown")
            key("ArrowUp")
            key("Home")
            first = js("(document.querySelector('#oatm .act')||{textContent:''}).textContent")
            check("the arrow keys move in it, not in the text", first == got[0] and js(TA + ".selectionStart") == 12, first)
            key("Escape")
            check("Esc closes only the menu", not items() and js(f"!!{TA}") and not js("document.querySelectorAll('.oamodal').length"))
            menu(TA, 12, 12)
            js("OA.textMenu.pick('receive')")
            check("the picked word stands in the text", js(TA + ".value").startswith("She will receive the zhuvarin"), js(TA + ".value"))
            check("it counts as typed and goes into the rescue copy", wait(lambda: w.dirty(), 8) and wait(lambda: any("receive the zhuvarin" in read(p) for p in (b.tmp / "appdata").rglob("*.json")), 10))
            js(f"{TA}.focus();document.execCommand('undo');1")
            check("the text's own undo takes it back", js(TA + ".value").startswith("She will recieve"), js(TA + ".value"))
            listed = lambda: (store.read(book / "app" / "spelling.json", {}) or {}).get("words") or []
            at = js(TA + ".value.indexOf('zhuvarin')")
            menu(TA, at + 2, at + 2)
            js("OA.textMenu.pick(\"Add to this novel's words\")")
            check("a word of the novel's own is kept in its list", wait(lambda: listed() == ["zhuvarin"], 8), listed())
            check("its marks go, the others stay", wait(lambda: marks() == "recieve", 8), marks())
            js("(()=>{const x=document.querySelector('#oatoasts button');x&&x.click()})();1")
            check("Undo takes it off again", wait(lambda: listed() == [], 8) and wait(lambda: marks() == "recieve,zhuvarin,zhuvarin", 8), f"{listed()} {marks()}")
            menu(TA, at + 2, at + 2)
            js("OA.textMenu.pick(\"Add to this novel's words\")")
            wait(lambda: marks() == "recieve", 8)
            got = menu(TA, at + 2, at + 2)
            check("a word of the list can be taken off by its menu", got and got[0] == "Remove from this novel's words", got)
            js("OA.textMenu.pick(\"Remove from this novel's words\")")
            check("which does it", wait(lambda: listed() == [], 8), listed())
            got = menu(TA, 0, 3)
            check("a selection has no word lines", got == ["Cut", "Copy", "Paste", "Select all"], got)
            js("OA.textMenu.pick('Cut')")
            check("Cut (stand-in clipboard)", wait(lambda: js(TA + ".value").startswith(" will"), 5) and w.shell.do("board") == "She", js(TA + ".value")[:20])
            menu(TA, 0, 0)
            js("OA.textMenu.pick('Paste')")
            check("Paste puts it back at the caret", wait(lambda: js(TA + ".value").startswith("She will"), 5), js(TA + ".value")[:20])
            menu(TA, 0, 8)
            js("OA.textMenu.pick('Copy')")
            check("Copy changes nothing in the text", wait(lambda: w.shell.do("board") == "She will", 5) and js(TA + ".value").startswith("She will"), w.shell.do("board"))

            # with the mouse itself
            where = lambda what: js(f"(()=>{{const r={what}.getBoundingClientRect();return [r.left+r.width/2,r.top+r.height/2]}})()")
            red = "[...CSS.highlights.get('oa-spell')].find(r=>r.toString()==='recieve')"
            js(f"document.getElementById('q').focus();{TA}.setSelectionRange(0,0);{TA}.scrollIntoView();1")
            wait(lambda: "recieve" in marks(), 8)
            mouse("right", where(red))
            got = wait(items, 5)
            check("a right-click on a red word, from another field", got and "receive" in got and js(f"document.activeElement==={TA}"), got)
            mouse("left", where("[...document.querySelectorAll('#oatm .ddi')].find(x=>x.textContent==='receive')"))
            check("a click on the right word puts it there", wait(lambda: js(TA + ".value").startswith("She will receive"), 5) and js(f"document.activeElement==={TA}") and not items(), js(TA + ".value")[:30])
            mouse("right", where(TA))
            check("a right-click beside the words gives the usual menu", wait(items, 5) == ["Cut", "Copy", "Paste", "Select all"], items())
            mouse("left", where("document.getElementById('oaedDone')"))
            check("a click elsewhere closes it", wait(lambda: not items(), 5))
            wait(lambda: js("document.querySelectorAll('.oamodal').length"), 3)
            press("Keep editing")
            got = menu("document.getElementById('q')", 0, 0)
            check("an empty search field", got == ["Cut", "Copy", "Paste", "Select all"] and js("document.querySelectorAll('#oatm .off').length") == 3, got)
            js("document.dispatchEvent(new Event('scroll'));1")
            check("scrolling closes it", not items())
            check("nothing was written into the chapter", text_of(1) == was_there)
            type_in(js, base)
            js("document.getElementById('oaedDone').click();1")
            shown(1)
            js(mark % 0)
            key("1", altKey=True)
            js("document.getElementById('rdNText').value='half a note';1")
            mouse("right", where("document.getElementById('rdNText')"))
            wait(items, 5)
            mouse("left", where("document.querySelector('#oatm .ddi:last-child')"))
            time.sleep(0.4)
            check("in a note the menu leaves the note open, without a question", js("[!!document.querySelector('.rd-pop'),document.querySelectorAll('.oamodal').length,document.getElementById('rdNText').value,document.getElementById('rdNText').selectionEnd].join()") == "true,0,half a note,11")
            js("document.querySelector('.rd-pop [data-rd-x=cancel]').click();1")

        def undoes():
            # Ctrl+Z outside a text
            js("OA.undoToast('made up',{files:[{stamp:'1',created:true}],run:async()=>{window.undone=1}});document.getElementById('q').focus();1")
            check("Ctrl+Z in a field is the field's", not key("z", ctrlKey=True) and js("window.undone===undefined"))
            js("document.activeElement.blur();1")
            check("outside it takes the last change back", key("z", ctrlKey=True) and wait(lambda: js("window.undone") == 1, 5))

        def places():
            # every screen keeps its place
            js("document.getElementById('reader').classList.remove('on');1")
            sc = "document.getElementById('scroller')"
            go = lambda t: (js(f"tab={json.dumps(t)};render();1"), time.sleep(0.9))
            go("Overview")
            room = js(f"{sc}.scrollHeight-{sc}.clientHeight")
            y = min(260, int(room))
            check("the Overview is long enough to scroll", y > 40, room)
            js(f"{sc}.scrollTop={y};1")
            time.sleep(0.3)
            go("Notes")
            check("another screen starts at its top", js(f"{sc}.scrollTop") == 0, js(f"{sc}.scrollTop"))
            go("Overview")
            check("and the first one is where it was", abs(js(f"{sc}.scrollTop") - y) <= 2, js(f"{sc}.scrollTop"))
            js("q.value='lin';render();1")
            time.sleep(0.3)
            go("Characters")
            check("a search starts at the top", js(f"{sc}.scrollTop") == 0)
            js("q.value='';render();1")
            go("Overview")
            check("and leaves the kept place alone", abs(js(f"{sc}.scrollTop") - y) <= 2, js(f"{sc}.scrollTop"))

        for part in (edits, turns, notes, menus, undoes, places):  # one that breaks off doesn't hide the others
            try:
                part()
            except Exception as e:
                check(f"{part.__name__} ran to its end", False, repr(e))
                js("location.reload();1")
                time.sleep(2)
                wait(lambda: js("!!(window.OA&&OA.cur())"), 30)
                press("Discard")
                js("openChapter(1);1")
                shown(1)
        check("no error in the page", js("OA.errors().length") == 0, js("JSON.stringify(OA.errors())"))
    w = b.open(drive)
    check("ends cleanly", w.code == 0 and w.lost == "", w.lost)
    check("nothing in the log", b.log == [], "\n".join(b.log)[:2000])


def run(part) -> int:
    print(f"== {part.__name__}", flush=True)
    b = Bench()
    try:
        part(b)
    finally:
        b.end()
    return len(bad)


if __name__ == "__main__":
    os.environ.pop("NOVELKIT_WINDOW_DATA", None)
    want = sys.argv[1:] or ["main", "text", "look", "quick", "lost", "write"]
    for name in want:
        run({"main": main, "text": text, "look": look, "quick": quick, "lost": lost, "write": write}[name])
    print(f"{len(bad)} failed" if bad else "all ok")
    sys.exit(1 if bad else 0)
