"""The real Foley window, hidden (not to be seen, never active, no taskbar button), on a small made-up library.
Run: python tests/window_check.py [place|closing|listening|leaving|notes|long|looking|wording] (about two minutes). Prints one line per check, ends with 1 if one failed."""
import ctypes
import json
import os
import shutil
import sqlite3
import subprocess
import sys
import threading
import time
from ctypes import wintypes as W
from pathlib import Path

from common import HERE, Bench, pic, tone, wait
from app import folderdialog, window as fw
from app.check import KNOWN

u = ctypes.WinDLL("user32")
sys.stdout.reconfigure(errors="backslashreplace")  # the page has signs the console cannot show
bad, last = [], [""]
# no sound comes out while testing
SILENT = ("window.plays=0;window.errs=[];HTMLMediaElement.prototype.play=function(){window.plays++;window.au=this;this.fake=true;this.dispatchEvent(new Event('play'));return Promise.resolve()};"
          "Object.defineProperty(HTMLMediaElement.prototype,'paused',{get(){return !this.fake}});HTMLMediaElement.prototype.pause=function(){if(this.fake){this.fake=false;this.dispatchEvent(new Event('pause'))}};"
          "addEventListener('error',e=>errs.push(e.message));addEventListener('unhandledrejection',e=>errs.push(String(e.reason)));1")


def check(name, ok, more=""):
    last[0] = name
    print(("ok    " if ok else "FAIL  ") + name + (f"  {more}" if more and not ok else ""), flush=True)
    if not ok:
        bad.append(name)


def monitor(h):
    class Info(ctypes.Structure):
        _fields_ = [("size", W.DWORD), ("all", W.RECT), ("work", W.RECT), ("flags", W.DWORD)]
    mi = Info(size=ctypes.sizeof(Info))
    u.MonitorFromWindow.restype = W.HMONITOR
    u.GetMonitorInfoW(W.HMONITOR(u.MonitorFromWindow(W.HWND(h), 2)), ctypes.byref(mi))
    return mi.all


def watch(b, hwnd):
    'Details left out.'
    done = threading.Event()

    def look():
        while not done.wait(0.1):
            if hwnd() and u.GetForegroundWindow() == hwnd():
                print("FAIL  took the focus, stopped at once after:", last[0], flush=True)
                b.clean()
                os._exit(1)
    threading.Thread(target=look, daemon=True).start()
    return done


def end():
    print(f"{len(bad)} failed" if bad else "all ok")
    return 1 if bad else 0


def main():
    b = Bench()
    b.scan()
    tone(b.sounds / "later.wav", 0.3)
    before = b.everything()
    app = fw.App(b.settings, b.data, hidden=True)

    def drive(app):
        js = app.shell.js
        S = json.dumps
        text = lambda sel: js(f"(document.querySelector({S(sel)})||{{}}).textContent")
        count = lambda sel: js(f"document.querySelectorAll({S(sel)}).length")
        click = lambda sel, label="": js(f"(()=>{{const b=[...document.querySelectorAll({S(sel)})].find(b=>!{S(label)}||b.textContent.startsWith({S(label)})||b.title.startsWith({S(label)}));"
                                         "if(b)b.click();return !!b})()")
        key = lambda k, more="": js(f"document.activeElement.dispatchEvent(new KeyboardEvent('keydown',{{key:{S(k)},bubbles:true,cancelable:true{more}}}))")
        typed = lambda t: js(f"(()=>{{const q=document.getElementById('q');q.value={S(t)};q.dispatchEvent(new Event('input'))}})()")
        names = lambda: js("[...document.querySelectorAll('#rows .nm b,#rows .tile>b')].map(x=>x.textContent)")
        row = lambda t: js(f"(()=>{{const r=[...document.querySelectorAll('#rows>*')].find(r=>r.textContent.includes({S(t)}));if(r)r.click();return !!r}})()")
        api = lambda name, *a: js(f"window.r=undefined;window.pywebview.api.{name}(...{S(list(a))}).then(x=>window.r=JSON.stringify(x===undefined?null:x),e=>window.r=JSON.stringify('thrown: '+e));1") and wait(lambda: js("window.r!==undefined"), 25) and json.loads(js("window.r"))
        try:
            check("window opens", app.ready.wait(40))
            js(SILENT)
            total = 10
            check("everything is listed", wait(lambda: count("#rows>*") == total, 15), f"{count('#rows>*')} {names()}")
            check("the drawn name, no version number", count(".tbar .wtitle svg") > 0 and js("document.title") == app.title and not any(c.isdigit() for c in text(".chrome .tbar") or ""), text(".tbar"))
            check("the bar's buttons are there once", [count("#" + i) for i in ("gear", "wfull", "wmin", "wzoom", "wclose")] == [1] * 5)
            check("type counts", js("[...document.querySelectorAll('#types button')].map(b=>b.textContent).join()") == "All10,Sounds3,Music1,Icons1,Textures1,Models3,Effects1,Other0",
                  js("[...document.querySelectorAll('#types button')].map(b=>b.textContent).join()"))
            typed("creak")
            check("search finds it", wait(lambda: names() == ["Old door creak <img src=x onerror=window.pwned=1>"], 8), names())
            check("nothing plays by itself", js("window.plays") == 0)
            row("Old door")
            check("details show", wait(lambda: "CC0" in (text("#side .lic") or ""), 8), text("#side"))
            side = text("#side") or ""
            check("where it came from, where it is, who uses it", all(x in side for x in ("Anna", "creak_01.wav", "_manifest.csv", "Game One", "22.05 kHz")), side)
            check("text stays text", js("window.pwned===undefined&&!document.querySelector('#rows img[src=x],#side img[src=x]')") is True)
            check("still nothing plays", js("window.plays") == 0)
            js("document.getElementById('rows').focus()")
            key(" ")
            check("Space plays", wait(lambda: js("window.plays") == 1, 25))
            check("the browser can read the sound", wait(lambda: js("Math.round((window.au.duration||0)*10)") == 5, 8), js("window.au.duration"))
            check("row and button show it", count("#rows .playing") == 1 and js("document.querySelector('.big-play').title") == "Pause (Space)")
            check("waveform is drawn", js("(()=>{const c=document.querySelector('.wave'),d=c.getContext('2d').getImageData(0,0,c.width,c.height).data;let n=0;for(let i=3;i<d.length;i+=4)if(d[i])n++;return n/(d.length/4)})()") > 0.15)
            key(" ")
            check("Space pauses", wait(lambda: count("#rows .playing") == 0, 5))
            typed("")
            wait(lambda: count("#rows>*") == total, 8)
            js("(()=>{const r=[...document.querySelectorAll('#rows>*')].filter(r=>r.querySelector('button.lead'));r[0].querySelector('.lead').click();r[1].querySelector('.lead').click()})()")
            check("only one plays at a time", wait(lambda: js("window.plays") >= 2 and count("#rows .playing") == 1, 25), f"{js('window.plays')} {count('#rows .playing')}")
            row("barrel")
            check("another file stops the sound", wait(lambda: count("#rows .playing") == 0 and (text("#side h2") or "") == "barrel", 8), text("#side h2"))
            check("model picture and formats", wait(lambda: count("#side .stage img") == 1, 10) and all(x in text("#side") for x in ("GLB", "FBX", "OBJ")))
            row("tree")
            check("a model with no picture says so", wait(lambda: "whole pack" in (text("#side") or ""), 8), text("#side"))
            row("rock")
            check("two sources that disagree", wait(lambda: "Another source says" in (text("#side") or ""), 8))
            check("placeholder for a model with nothing", "No picture of this model yet" in text("#side"))
            click("#types button", "Effects")
            check("tiles for pictures", wait(lambda: count("#rows .tile") == 1 and count("#rows .tile img") == 1, 10))
            row("Smoke puff")
            wait(lambda: count("#side .filmbar button") == 1, 8)
            click("#side .filmbar button", "Play")
            check("flipbook runs", wait(lambda: count("#side canvas.film") == 1, 10) and "14 frames at 20" in text("#side .filmbar"))
            click("#types button", "All")
            wait(lambda: count("#rows>*") == total, 8)

            click("#pills .pill", "License")
            check("menu opens", count(".menu:not(.leaving) .item") > 2)
            check("its counts stand at the right", js("(()=>{const r=document.querySelectorAll('.menu:not(.leaving) .item')[1];return r.querySelector('span').textContent==='CC0, no credit needed'&&+r.querySelector('small').textContent>0&&r.scrollWidth<=r.clientWidth})()") is True, js("document.querySelector('.menu:not(.leaving)').textContent"))
            click(".menu:not(.leaving) .item", "Free, credit needed")
            check("license filter", wait(lambda: count("#rows>*") == 2, 8), names())
            click("#pills .pill", "Clear")
            wait(lambda: count("#rows>*") == total, 8)
            click("#pills .pill", "Source")
            click(".menu:not(.leaving) .item", "Packs")
            wait(lambda: count("#rows>*") == 6, 8)
            click("#pills .pill", "Folder")
            check("folders to walk", wait(lambda: count(".menu:not(.leaving) .item") == 5, 8), count(".menu:not(.leaving) .item"))
            click(".menu:not(.leaving) .item", "kit")
            check("folder filter", wait(lambda: names() == ["barrel", "colormap", "tree"], 8), names())
            check("the next folders open after the results, and stay", wait(lambda: "Back" in (text(".menu:not(.leaving)") or ""), 8) and (time.sleep(0.6) or count(".menu:not(.leaving)") == 1), text(".menu"))
            check("a picked folder shows like every filter", js("(b=>b.classList.contains('on')&&b.title==='Folder: kit'&&b.firstChild.textContent==='kit')(document.querySelector('#pills [data-p=folder]'))") is True, text("#pills"))
            key("Escape")
            wait(lambda: count(".menu:not(.leaving)") == 0, 3)
            click("#pills .pill", "Clear")
            wait(lambda: count("#rows>*") == total, 8)
            js("(()=>{const r=[...document.querySelectorAll('#rows>*')];r[0].querySelector('.ck').click();r[1].querySelector('.ck').click()})()")
            check("two chosen", text("#many span") == "2 chosen")
            click("#many button", "Star")
            check("starred", wait(lambda: count("#rows .st.on") == 2, 8))
            click("#many button", "Add to collection")
            click(".menu:not(.leaving) .item", "New collection")
            js("(()=>{const i=document.querySelector('.dialog input');i.value='First <b>x</b>'})()")
            click(".dialog button", "Create")
            check("a new collection holds them", wait(lambda: [c["n"] for c in (app.lib.collections())] == [2, 2], 8), app.lib.collections())
            wait(lambda: count(".toast") >= 1, 8)
            time.sleep(0.5)
            click("#pills .pill", "Collection")
            click(".menu:not(.leaving) .item", "First")
            check("collection filter", wait(lambda: count("#rows>*") == 2, 8) and count("#pills b") == 0)
            click("#pills .pill", "Clear")
            click("#many button", "Clear")

            typed("creak slam")
            wait(lambda: count("#rows>*") == 0, 8)
            check("says when nothing matches", "Nothing found for \u2018creak slam\u2019." in (text("#empty") or "") and text("#empty .btn") == "Clear search", text("#empty"))
            typed("creak")
            wait(lambda: count("#rows>*") == 1, 8)
            row("Old door")
            wait(lambda: "Old door" in (text("#side h2") or ""), 8)
            click("#side button", "Send to project")
            check("send dialog", wait(lambda: count(".dialog .drop") == 1, 8))
            check("the dialog's body does not scroll sideways", js("(b=>b.scrollWidth<=b.clientWidth)(document.querySelector('.dialog .body'))") is True)
            click(".dialog .drop")
            check("projects to pick", js("[...document.querySelectorAll('.menu:not(.leaving) .item')].map(b=>b.textContent).join()") == "Game One,Game Two,Pick another folder")
            click(".menu:not(.leaving) .item", "Game Two")
            js("(()=>{const s=document.getElementById('sub');s.value='../Game One';s.dispatchEvent(new Event('input'))})()")
            check("a way out is refused in words", wait(lambda: "cannot be a folder name" in (text(".plan") or ""), 8), text(".plan"))
            # a dialog that is still closing may stand before it in the page
            check("and Copy stays off", js("document.querySelector('.veil:not(.leaving) .btns .primary').disabled") is True, js("[...document.querySelectorAll('.dialog .btns')].map(b=>b.outerHTML).join(' ## ')"))
            js("(()=>{const s=document.getElementById('sub');s.value='assets/sounds';s.dispatchEvent(new Event('input'))})()")
            goal = str(b.projects / "Game Two" / "assets" / "sounds" / "creak_01.wav")
            check("the exact list", wait(lambda: goal in (text(".plan") or ""), 8), text(".plan"))
            check("nothing copied before the click", b.everything() == before)
            check("Copy is ready", wait(lambda: text(".dialog .btns .primary") == "Copy 1 file", 5), text(".dialog .btns .primary"))
            click(".dialog .btns button", "Copy")
            check("copied, with its credits", wait(lambda: "1 file copied into" in (text(".plan") or ""), 15) and Path(goal).is_file(), text(".plan"))
            now = b.everything()
            check("only new files, nothing else touched", {k: v for k, v in now.items() if k in before} == before and len(now) == len(before) + 2)
            click(".dialog .btns button", "Open folder")
            check("Open folder", wait(lambda: any("sounds" in str(x) for x in app.opened), 5), app.opened)
            click(".dialog .btns button", "Close")
            check("dialog gone", wait(lambda: count(".dialog") == 0 and count(".veil") == 0, 3))

            click("#scan")
            check("scan from the page", wait(lambda: app.scanner.state["end"] == "done" and text("#scan") == "Scan", 30), str(app.scanner.state))
            typed("later")
            check("the new file is found", wait(lambda: count("#rows>*") == 1, 8), names())
            typed("creak")
            row("Old door")
            with app.lib.lock, app.lib.db:
                app.lib.db.execute("INSERT OR REPLACE INTO meta VALUES('problems', ?)", (S(["Packs: a folder cannot be opened."]),))
            js("window.dispatchEvent(new Event('focus'))")
            check("a problem of the scan is said", wait(lambda: "a folder cannot be opened" in (text("#banner") or ""), 8), text("#banner"))
            with app.lib.lock, app.lib.db:
                app.lib.db.execute("UPDATE meta SET v='[]' WHERE k='problems'")
            js("window.dispatchEvent(new Event('focus'))")
            check("the copy shows as a use", wait(lambda: "Game Two" in (text("#side .uses") or ""), 10), text("#side .uses"))

            n = app.refused
            send = lambda ms: js("window.no=0;for(const [n,a] of " + ms + ")window.pywebview.api[n](...a).catch(()=>window.no++);1")
            send("""[['find',[{text:'a',where:'1=1'}]],['find',[{},1]],['reveal',['C:\\\\Windows']],['item',['1']],['item',[null]],['info',[{x:1}]],
                ['plan',[[1],'D:\\\\x']],['send',['x']],['star',[[],true]],['star',[[1],1]],['coll_put',[]],['thumbs',[Array(25).fill(1)]]]""")
            check("odd messages refused", wait(lambda: app.refused == n + 12 and js("window.no") == 12, 6), f"{app.refused - n} of 12")
            names_there = js("Object.keys(window.pywebview.api).sort().join()")
            check("only the named messages are there", names_there == ",".join(sorted(KNOWN | fw.WINDOW | {"win_edit", "win_size", "win_keep", "win_kept", "win_dragout", "win_parts"})), names_there)
            check("no way to the program from the page", js("[typeof require,typeof process,typeof module,typeof window.chrome?.webview].join()") == "undefined,undefined,undefined,undefined")
            check("no text runs as a program in the page", js("(()=>{try{return new Function('return 1')()}catch(e){return e.name}})()") == "EvalError")
            r = api("find", {"text": "x" * 9100})
            check("a message that is too long is refused", "too long" in str(r), str(r)[:80])
            r = api("find", {"text": "a\tb"})
            check("a refused call is answered", str(r).startswith("thrown: ") and "refused" in r, r)
            wait(lambda: count(".toast:not(.leaving)") == 0, 8)
            may = app.allowed
            app.allowed = lambda name, args: name != "find" and may(name, args)
            typed("yyy")
            check("and said in words on the page", wait(lambda: "something Foley does not know" in (text(".toasts") or ""), 8), text(".toasts"))
            app.allowed = may
            typed("creak")
            wait(lambda: count("#rows>*") == 1, 8)
            r = api("plan", [1], str(b.projects / "skipme"), "")
            check("a project that is not on the list is refused", r and r["ok"] is False and "from the list" in r["say"], r)
            app.dialog = str(b.sounds)
            check("a source cannot be picked as a goal", api("pick_folder")["ok"] is False)
            check("a made-up send token is refused", api("send", "0" * 24)["ok"] is False)
            js("window.here=1")
            for go in ("location.href='https://example.com/'", "window.open('https://example.com/')"):
                k = len(app.blocked)
                js(go)
                check("blocked: " + go, wait(lambda: len(app.blocked) > k, 6))
            js("location.href='file:///C:/Windows/win.ini'")
            time.sleep(1)
            check("goes nowhere", js("window.here") == 1)
            check("no network", js("fetch('https://example.com/').then(()=>{window.net=1},()=>{window.net=2});1") == 1 and wait(lambda: js("window.net") == 2, 6))
            n, kept = app.refused, app._read("window-settings.json")
            send("""[['win_theme',['blue']],['win_theme',[]],['win_motion',[1]],['win_motion',['true']],['win_frame',[1,2]],['win_frame',[1,-2,true]],
                ['win_frame',[1.5,2,true]],['win_frame',[1,2,0]],['win_drag',['s']],['win_fullscreen',[true]],['win_state',[1]],['win_close',['x']],
                ['win_min',[16]],['win_zoom',[null]]]""")
            check("odd window messages refused", wait(lambda: app.refused == n + 14, 6) and app.theme == "dark", f"{app.refused - n} of 14")

            seen = lambda sel: js(f"(n=>!!n&&n.offsetParent!==null)(document.querySelector({S(sel)}))") is True
            lit = lambda: js("[...document.querySelectorAll('#types .on')].map(b=>b.dataset.v).join()+(document.querySelector('#types .lens:not([hidden])')?'+':'')")
            was = lit()
            js("document.getElementById('gear').click()")
            check("no tab is lit then, only the gear", lit() == "" and js("document.getElementById('gear').classList.contains('on')") is True, lit())
            check("Settings opens over the library", wait(lambda: count(".rim") == 0 and not seen("#rows"), 3)
                  and js("[...document.querySelectorAll('.setgrid h3')].map(n=>n.textContent).join()") == "Look,Folders,Listening,Keys", js("[...document.querySelectorAll('.setgrid h3')].map(n=>n.textContent).join()"))
            js("document.querySelector('.setgrid .seg [data-v=light]').click()")
            check("theme is kept, beside what the app keeps", wait(lambda: app._read("window-settings.json") == {**kept, "theme": "light"}, 5) and js("document.documentElement.className") == "light", app._read("window-settings.json"))
            js("document.querySelector('.setgrid .switch').click()")
            check("reduce motion is kept", wait(lambda: app._read("window-settings.json").get("reduce_motion") is True, 5) and js("Suite.still()") is True)
            check("the next start draws it right at once", app.page().split('class="')[1].startswith('light oa-reduced"'))
            js("[...document.querySelectorAll('.setgrid .textbtn')].find(b=>b.textContent==='Edit the list as a file').click()")
            check("Edit opens the list of folders", wait(lambda: any("settings.json" in str(x) for x in app.opened), 5), app.opened)
            key("Escape")
            check("Esc closes Settings", wait(lambda: seen("#rows"), 2))
            check("the same tab is lit again", lit() == was and was.endswith("+"), f"{was} {lit()}")
            js("document.getElementById('gear').click();document.querySelector('.setgrid .switch').click();document.querySelector('#types button').click()")
            check("a type closes Settings too", wait(lambda: seen("#rows") and app._read("window-settings.json").get("reduce_motion") is False, 5))
            typed("creak")
            wait(lambda: count("#rows>*") == 1, 8)

            js("document.querySelector('#pills [data-p=source]').focus();document.querySelector('#pills [data-p=source]').click()")
            wait(lambda: count(".menu:not(.leaving)") == 1, 3)
            time.sleep(0.5)
            js("for(const key of ['ArrowDown','ArrowDown','Enter'])document.activeElement.dispatchEvent(new KeyboardEvent('keydown',{key,bubbles:true}))")
            check("a menu works by keys", wait(lambda: count("#pills .pill.on") == 1, 5) and wait(lambda: count(".menu") == 0, 3), text("#pills"))
            click("#pills .pill", "Clear")
            wait(lambda: count("#pills .pill.on") == 0, 5)
            click("#pills .pill", "Collection")
            click(".menu:not(.leaving) .item", "First")
            wait(lambda: count("#pills .pill.on") == 1, 5)
            click("#pills [data-p=more]")
            click(".menu:not(.leaving) .item", "Delete")
            check("deleting asks first", wait(lambda: "Only the collection goes" in (text(".dialog") or ""), 4) and count(".dialog .btns .danger") == 1, text(".dialog"))
            time.sleep(0.6)
            key("Escape")
            check("Esc is no", wait(lambda: count(".veil") == 0, 3) and len(app.lib.collections()) == 2, app.lib.collections())
            click("#pills [data-p=more]")
            click(".menu:not(.leaving) .item", "Delete")
            wait(lambda: count(".dialog .danger") == 1, 4)
            click(".dialog .btns .danger")
            check("a yes deletes it", wait(lambda: len(app.lib.collections()) == 1 and count("#pills .pill.on") == 0, 6), app.lib.collections())

            r = W.RECT()

            def rect():
                u.GetWindowRect(W.HWND(app.hwnd), ctypes.byref(r))
                return [r.left, r.top, r.right, r.bottom]
            has = lambda c: js(f"document.body.classList.contains('{c}')") is True
            screen = lambda: (lambda m: [m.left, m.top, m.right, m.bottom])(monitor(app.hwnd))
            shown = lambda: wait(lambda: not app.full.hidden, 6)
            usual = rect()
            for want in (1, 0):
                js("document.getElementById('wzoom').click()")
                check("maximize" if want else "restore", wait(lambda: bool(u.IsZoomed(W.HWND(app.hwnd))) == bool(want), 6))
                wait(lambda: js("document.body.classList.contains('maxed')") is bool(want), 5)
                time.sleep(0.5)
            check("same place after restore", rect() == usual, f"{usual} {rect()}")
            for big in (False, True):  # full screen from the usual size, then from maximized
                if big:
                    js("document.getElementById('wzoom').click()")
                    wait(lambda: bool(u.IsZoomed(W.HWND(app.hwnd))) and has("maxed"), 6)
                    shown()
                    time.sleep(0.5)
                was, name = rect(), "maximized" if big else "usual size"
                app.full.log.clear()
                js("document.getElementById('wfull').click()")
                check(f"full screen from {name}", wait(lambda: app.full.on and rect() == screen() and has("fs"), 6) and shown(), str(rect()))
                time.sleep(0.3)
                check("the page fills it", js("[Math.round(innerWidth*devicePixelRatio),Math.round(innerHeight*devicePixelRatio)]") == [r.right - r.left, r.bottom - r.top])
                app.save_place()
                check("the place kept is the one from before", app._read("window.json")["max"] is big, app._read("window.json"))
                js("document.activeElement.blur();document.dispatchEvent(new KeyboardEvent('keydown',{key:'F11',bubbles:true}))")
                check("F11 leaves it", wait(lambda: not app.full.on and not has("fs"), 6) and shown() and rect() == was, f"{was} {rect()}")
                time.sleep(0.5)
                why = [e["why"] for e in app.full.log if e["ev"] == "reveal"]
                check("both switches were shown by the page or the morph, not by the clock", len(why) == 2 and "timeout" not in why, str(list(app.full.log)))
            js("document.getElementById('wzoom').click()")
            wait(lambda: not u.IsZoomed(W.HWND(app.hwnd)) and not has("maxed"), 6)
            shown()
            time.sleep(0.5)
            check("the usual size again", rect() == usual, str(rect()))
            code = (f"import sys;sys.path.insert(0,{str(HERE.parent)!r});from app import window as w;from pathlib import Path;"
                    f"h=w.App(Path({str(b.settings)!r}),Path({str(b.data)!r}),hidden=True);h.app_id={app.app_id!r};print(h.run())")
            out = subprocess.run([sys.executable, "-c", code], capture_output=True, text=True, timeout=40)
            check("a second start shows the first and ends", out.stdout.strip() == "0" and wait(lambda: app.brought == 1, 5), out.stderr)
            b.settings.write_text("{ oops")
            js("window.dispatchEvent(new Event('focus'))")
            click("#scan")
            check("a broken settings file is said", wait(lambda: "settings.json" in (text(".toasts") or ""), 8), text(".toasts"))
            b.write()
            check("no script errors", js("window.errs") == [], js("window.errs"))
            app.redraw()
            check("page comes back after a crash", wait(lambda: js("window.here===undefined&&document.querySelectorAll('#rows>*').length") == total + 1, 15))
            shutil.copytree(b.sounds / "doors", b.sounds / "more")
            for i in range(300):
                tone(b.sounds / "many" / f"t{i}.wav", 0.02, 100 + i)
            click("#scan")
            check("a scan is running", wait(lambda: app.scanner.state["on"] and app.scanner.proc.poll() is None, 10))
            # the scan listens for "stop" once it has begun
            check("and has begun", wait(lambda: app.scanner.state["text"] != "Starting", 20), app.scanner.state)
        except Exception as e:
            check("the check itself", False, repr(e))
        finally:
            js("setTimeout(()=>document.getElementById('wclose').click(),200);1")
            closed = wait(lambda: not u.IsWindow(W.HWND(app.hwnd)), 20)
            check("closes from its own button", closed)
            if not closed:
                app.shell.kill()

    done = watch(b, lambda: app.hwnd)
    try:
        check("ends cleanly", app.run(drive) == 0)
        done.set()
        check("the scan ends with the window", wait(lambda: app.scanner.proc.poll() is not None, 10))
        check("by itself, not by force", wait(lambda: app.scanner.state["end"] in ("stopped", "done"), 5), app.scanner.state)
        log = b.data / "app.log"
        check("nothing in the log", not log.exists(), log.read_text("utf-8")[-1500:] if log.exists() else "")
    finally:
        done.set()
        b.clean()
    return end()


def shut(app):
    """WM_CLOSE from outside, as from Alt+F4 or the taskbar."""
    u.PostMessageW(W.HWND(app.hwnd), 0x0010, 0, 0)
    if not wait(lambda: not u.IsWindow(W.HWND(app.hwnd)), 20):
        check("closes", False)
        app.shell.kill()


def place():
    """Closed maximized, opens maximized, restoring gives back the place it had before. And what happens when its program dies."""
    b = Bench()
    b.scan()
    rect = [120, 90, 1160, 840]
    (b.data / "window.json").write_text(json.dumps({"rect": rect, "max": True}))  # as version 1.1.3 wrote it
    (b.data / "window-settings.json").write_text(json.dumps({"theme": "light", "picked": [str(b.projects / "skipme")], "last": {"project": "x", "sub": "y"}}))
    now = []
    open_app = lambda: fw.App(b.settings, b.data, hidden=True)
    done = watch(b, lambda: now[-1].hwnd if now else 0)

    def drive(app):
        up, h, js = app.ready.wait(40), W.HWND(app.hwnd), app.shell.js
        try:
            check("opens maximized", up and wait(lambda: u.IsZoomed(h), 5))
            check("theme, picked folders and last project moved along", js("document.documentElement.className") == "light"
                  and app.picked_folders() == [str(b.projects / "skipme")] and app.info()["last"] == {"project": "x", "sub": "y"}, app.info())
            js("setTimeout(()=>document.getElementById('wzoom').click(),200);1")
            r = W.RECT()
            wait(lambda: not u.IsZoomed(h), 8)
            time.sleep(0.5)
            u.GetWindowRect(h, ctypes.byref(r))
            check("restores to the old place", [r.left, r.top, r.right, r.bottom] == rect, str([r.left, r.top, r.right, r.bottom]))
            js("setTimeout(()=>document.getElementById('wzoom').click(),200);1")
            check("maximizes again", wait(lambda: u.IsZoomed(h), 8))
        finally:
            js("setTimeout(()=>document.getElementById('wclose').click(),100);1")
    try:
        app = open_app()
        now.append(app)
        app.run(drive)
        check("saved maximized with the old place", app._read("window.json") == {"rect": rect, "max": True}, str(app._read("window.json")))
        check("a usual close is no fault", app.lost == "" and not (b.data / "app.log").exists(), app.lost + ((b.data / "app.log").read_text("utf-8")[-800:] if (b.data / "app.log").exists() else ""))

        app, other, t, noticed, said = open_app(), open_app(), [], [], []
        now.append(app)

        def die(app):
            app.ready.wait(40)
            app.scanner.start()
            wait(lambda: app.scanner.proc and app.scanner.proc.poll() is None, 5)
            app.shell.proc.kill()
            t.append(time.time())
        lost = app.window_lost
        app.window_lost = lambda why: (noticed.append(time.time()), lost(why))
        other.app_id = app.app_id

        def box():  # stands in for the box "stopped working"
            said.append((app.mutex, app.shell.proc.poll() is not None, app.scanner.proc.poll() is not None, other.first()))
        app.say_lost = box
        code = app.run(die)
        took = noticed[0] - t[0] if noticed else 99
        check("the app notices at once when its window's program dies, and ends", code == 0 and took < 4, f"code {code}, {took:.1f} s")
        check("the box comes once, when everything has ended and a new start gets the lock", said == [(None, True, True, True)], said)
        if other.mutex:
            fw._k.CloseHandle(other.mutex)
        check("the reason is in the log", "the window is gone" in (b.data / "app.log").read_text())
    finally:
        done.set()
        b.clean()
    return end()


def folder_window_goes():
    """An open folder window is cancelled when the app closes. Two empty windows far off the screen stand in for both."""
    make = u.CreateWindowExW
    make.restype, make.argtypes = W.HWND, [W.DWORD, W.LPCWSTR, W.LPCWSTR, W.DWORD] + [ctypes.c_int] * 4 + [W.HWND, W.HMENU, W.HINSTANCE, W.LPVOID]
    new = lambda owner: make(0x08000080, "Static", "", 0x90000000, -32000, -32000, 5, 5, owner, None, None, None)  # popup, never active, no button
    m, own = W.MSG(), new(None)
    try:
        check("no folder window, nothing to close", folderdialog.close(own) is False and folderdialog.close(0) is False)
        box = new(own)
        check("an open folder window is cancelled", folderdialog.close(own) is True
              and u.PeekMessageW(ctypes.byref(m), W.HWND(box), 0x0111, 0x0111, 1) == 1 and (m.hWnd, m.wParam) == (box, 2), (m.hWnd, m.wParam))
    finally:
        u.DestroyWindow(W.HWND(own))  # and with it the one it owns


def closing():
    """Closed from outside or by a sign-out while something is on its way."""
    b = Bench()
    b.scan()
    now = []
    folder_window_goes()
    listed = [10]
    done = watch(b, lambda: now[-1].hwnd if now else 0)
    log = lambda: (b.data / "app.log").read_text("utf-8") if (b.data / "app.log").exists() else ""

    def once(then):
        app, took = fw.App(b.settings, b.data, hidden=True), []
        now.append(app)
        ask = app.on_close

        def timed():
            t = time.monotonic()
            yes = ask()
            took.append(time.monotonic() - t)
            return yes
        app.on_close = timed

        def drive(app):
            try:
                check("window opens", app.ready.wait(40) and wait(lambda: app.shell.js("document.querySelectorAll('#rows>*').length") == listed[0], 15))
                then(app, app.shell.js)
            except Exception as e:
                check("the check itself", False, repr(e))
            finally:
                shut(app)
        code = app.run(drive)
        return app, code == 0 and app.lost == "", took

    def stored():
        lib = b.lib()
        try:
            return {c["name"]: c["n"] for c in lib.collections()}
        finally:
            lib.close()

    def slow(app, name, seconds):
        fn = getattr(app.lib, name)

        def late(*a):
            time.sleep(seconds)
            return fn(*a)
        setattr(app.lib, name, late)
    try:
        def new(app, js, then=""):
            slow(app, "coll_new", 0.6)
            js("(()=>{const r=[...document.querySelectorAll('#rows>*')];r[0].querySelector('.ck').click();r[1].querySelector('.ck').click();"
               "[...document.querySelectorAll('#many button')].find(b=>b.textContent.startsWith('Add to')||b.title.startsWith('Add to')).click()})();1")
            js("[...document.querySelectorAll('.menu:not(.leaving) .item')].find(b=>b.textContent.startsWith('New')).click();1")
            check("asks for a name", wait(lambda: js("!!document.querySelector('.dialog input')"), 5))
            js("document.querySelector('.dialog input').value='Late';[...document.querySelectorAll('.dialog button')].find(b=>b.textContent==='Create').click();" + then + "1")
            time.sleep(0.2)
            check("not there yet", "Late" not in [c["name"] for c in app.lib.collections()])
        app, ok, took = once(new)
        check("closed while a new collection is on its way: it is there, with its files", ok and stored().get("Late") == 2, stored())
        check("the page was asked once, nothing in the log", len(took) == 1 and took[0] < 2 and log() == "", f"{took} {log()}")

        def stuck(app, js):
            """The page hangs from just after the click until long after the window has closed, as on a full PC."""
            app.lib.coll_delete(next(c["id"] for c in app.lib.collections() if c["name"] == "Late"))
            new(app, js, "setTimeout(()=>{const t=Date.now();while(Date.now()-t<15000);},50);")
        app, ok, took = once(stuck)
        check("closed while the page hangs: the new collection has its files", ok and stored().get("Late") == 2, stored())
        check("the page did hang", len(took) == 1 and took[0] > 1.9 and "did not hand over" in log(), f"{took} {log()}")
        (b.data / "app.log").unlink(missing_ok=True)

        def order(app, js):
            calls, real = [], app.lib.star
            app.lib.star = lambda ids, on: (time.sleep(0.3 if on else 0), calls.append(on), real(ids, on))[2]
            i = js("(()=>{const r=document.querySelector('#rows>*');r.click();return 1})()")
            first = app.lib.find({})["rows"][0]["id"]
            js(f"for(const on of [true,false,true,false])window.pywebview.api.star([{first}],on);{i}")
            check("stars are saved in the order they were clicked", wait(lambda: len(calls) == 4, 8) and calls == [True, False, True, False], calls)
            js(f"window.pywebview.api.star([{first}],true).catch(()=>0);1")
            app.signing_out()
        app, ok, took = once(order)
        lib = b.lib()
        check("closed right after a star: it is kept", ok and len(lib.find({"coll": "stars"})["rows"]) == 1, lib.find({"coll": "stars"}))
        lib.close()

        app, ok, took = once(lambda app, js: js("window.FOLEY_flush=()=>{throw new Error('made up')};1"))
        check("an error in the page does not hold the window", ok and len(took) == 1 and took[0] < 2 and "did not hand over" in log(), f"{took} {log()}")
        app, ok, took = once(lambda app, js: js("window.FOLEY_flush=()=>new Promise(()=>0);1"))
        check("a page that does not answer holds it for two seconds", ok and len(took) == 1 and 1.9 < took[0] < 3, took)

        big = b.sounds / "big.wav"
        tone(big, 0.2)
        with open(big, "ab") as f:
            f.truncate(700_000_000)
        b.scan()
        listed[0] = 11
        for how in ("closed", "signed out"):
            def copying(app, js):
                r = app.lib.find({"text": "big"})["rows"]
                plan = app.sender.plan(app.cfg, [r[0]["id"]], str(b.projects / "Game Two"), how)
                read, app.t = open, 0
                js(f"window.pywebview.api.send({json.dumps(plan['token'])}).catch(()=>0);1")
                check("a copy is running", wait(lambda: app.sender.busy["on"] and app.sender.busy["done"] > 0, 8), app.sender.busy)
                if how == "signed out":
                    t = time.monotonic()
                    app.signing_out()
                    app.t = time.monotonic() - t
                    check("a sign-out stops it in time", not app.sender.busy["on"] and app.t < 3, app.t)
            app, ok, took = once(copying)
            left = [p.name for p in (b.projects / "Game Two" / how).rglob("*")]
            check(f"{how} during a copy: it stops, no half file stays", ok and took[-1] < 2 and left == [], f"{took} {left}")
    finally:
        done.set()
        b.clean()
    return end()


def tools(app):
    js, S = app.shell.js, json.dumps
    t = type("Tools", (), {})()
    t.js = js
    t.count = lambda sel: js(f"document.querySelectorAll({S(sel)}).length")
    t.text = lambda sel: js(f"(document.querySelector({S(sel)})||{{}}).textContent") or ""
    t.key = lambda k, more="": js(f"document.activeElement.dispatchEvent(new KeyboardEvent('keydown',{{key:{S(k)},bubbles:true,cancelable:true{more}}}))")
    t.typed = lambda x: js(f"(()=>{{const q=document.getElementById('q');q.value={S(x)};q.dispatchEvent(new Event('input'))}})()")
    t.names = lambda: js("[...document.querySelectorAll('#rows .nm b,#rows .tile>b')].map(x=>x.textContent)")
    t.row = lambda x, more="": js(f"(()=>{{const r=[...document.querySelectorAll('#rows>*')].find(r=>r.textContent.includes({S(x)}));if(r)r.dispatchEvent(new MouseEvent('click',{{bubbles:true{more}}}));return !!r}})()")
    t.right = lambda x, at="": js(f"(()=>{{const r=[...document.querySelectorAll('#rows>*')].find(r=>r.textContent.includes({S(x)})),b=r.getBoundingClientRect();r.dispatchEvent(new MouseEvent('contextmenu',{{bubbles:true,cancelable:true,button:2,{at or 'clientX:b.left+90,clientY:b.top+20'}}}));return 1}})()")
    t.menu = lambda: js("[...document.querySelectorAll('.menu:not(.leaving) .item')].map(b=>b.textContent).join('|')")
    t.click = lambda sel, label="": js(f"(()=>{{const b=[...document.querySelectorAll({S(sel)})].find(b=>b.textContent.startsWith({S(label)}));if(b)b.click();return !!b}})()")
    t.pick = lambda label: t.click(".menu:not(.leaving) .item", label)
    t.plays = lambda: js("window.plays")
    t.playing = lambda: js("[...document.querySelectorAll('#rows .playing b')].map(x=>x.textContent).join()")
    t.sel = lambda: t.text("#rows .sel b")
    t.stars = lambda: [r["name"] for r in app.lib.find({"coll": "stars"})["rows"]]
    t.switch = lambda: js("document.querySelector('.setgrid .switch[aria-label=\"Play as I go\"]').click()")
    t.settings = lambda: (js("document.getElementById('gear').click()"), wait(lambda: t.count(".setgrid") == 1, 3))
    t.back = lambda: (t.key("Escape"), wait(lambda: js("(n=>!!n&&n.offsetParent!==null)(document.querySelector('#rows'))") is True, 3), time.sleep(0.4))
    t.shut = lambda: (t.key("Escape"), wait(lambda: t.count(".menu") == 0, 3))
    return t


def listening():
    """Play on select, volume, again and again, the right-click menu, Ctrl+D and what was played; then a second start with what was kept."""
    b = Bench()
    b.scan()
    now = []
    done = watch(b, lambda: now[-1].hwnd if now else 0)
    kept = lambda app: app._read("window-settings.json").get("listen")

    def drive(app):
        t = tools(app)
        js, key, ctrl = t.js, t.key, ",ctrlKey:true"
        try:
            check("opens", app.ready.wait(40))
            js(SILENT)
            js("document.execCommand=(c)=>{window.copied=c==='copy'?document.activeElement.value:null;return true};1")  # never the real clipboard
            check("everything is listed", wait(lambda: t.count("#rows>*") == 10, 15))
            check("as usual at first: full volume, once, nothing plays on select", app.listening() == {"volume": 100, "loop": False, "follow": False} and kept(app) is None, kept(app))
            t.click("#types button", "Sounds")
            check("three sounds", wait(lambda: t.names() == ["Heavy slam", "loose", "Old door creak <img src=x onerror=window.pwned=1>"], 8), t.names())

            # ---- play on select
            t.row("loose")
            time.sleep(0.6)
            check("off: a click only selects", t.plays() == 0 and t.sel() == "loose", t.plays())
            t.settings()
            t.switch()
            check("the switch is kept", wait(lambda: (kept(app) or {}).get("follow") is True, 5), kept(app))
            t.back()
            t.typed("o")
            time.sleep(0.8)
            t.typed("")
            check("a list that loads plays nothing", wait(lambda: t.count("#rows>*") == 3, 8) and (time.sleep(0.5) or t.plays() == 0), t.plays())
            js("document.getElementById('rows').focus()")
            key("ArrowUp")
            check("an arrow key plays the next one", wait(lambda: t.playing() == "Heavy slam", 25) and t.plays() == 1, f"{t.playing()} {t.plays()}")
            key("ArrowDown")
            check("and stops the one before", wait(lambda: t.playing() == "loose", 25) and t.plays() == 2, f"{t.playing()} {t.plays()}")
            n = t.plays()
            js("for(const key of ['ArrowDown','ArrowUp','ArrowUp'])document.activeElement.dispatchEvent(new KeyboardEvent('keydown',{key,bubbles:true}));1")
            check("running along the list plays only the last one", wait(lambda: t.playing() == "Heavy slam", 25) and (time.sleep(0.6) or t.plays() == n + 1), t.plays() - n)
            t.row("loose")
            check("a click plays", wait(lambda: t.playing() == "loose", 25))
            js("(()=>{const r=[...document.querySelectorAll('#rows>*')].find(r=>r.textContent.includes('Heavy'));const go=(e)=>r.dispatchEvent(new MouseEvent(e,{bubbles:true}));go('click');setTimeout(()=>{go('click');go('dblclick')},60)})()")
            check("a double click plays and does not stop it again", wait(lambda: t.playing() == "Heavy slam", 25) and (time.sleep(0.6) or t.playing() == "Heavy slam"), t.playing())
            n = t.plays()
            t.row("loose", ctrl)
            time.sleep(0.5)
            check("Ctrl and a click only chooses", t.plays() == n and t.playing() == "Heavy slam" and t.count("#rows .on") == 1, t.playing())
            t.click("#many button", "Clear")
            t.right("loose")
            time.sleep(0.6)
            check("a right click plays nothing", t.plays() == n and t.sel() == "loose", t.plays() - n)
            t.shut()
            t.row("Heavy")
            t.settings()
            time.sleep(0.6)
            check("nothing starts under Settings", t.plays() == n, t.plays() - n)
            t.switch()
            wait(lambda: kept(app)["follow"] is False, 5)
            t.back()
            t.row("loose")
            time.sleep(0.6)
            check("switched off again, a click only selects", t.plays() == n and kept(app)["follow"] is False, kept(app))

            # ---- volume and again and again
            slider = lambda: js("(s=>s?+s.value:null)(document.querySelector('#side .vol input'))")
            js("document.getElementById('rows').focus()")
            key(" ")
            wait(lambda: t.playing() == "loose", 25)
            check("the volume is by the player", slider() == 100 and js("window.au.volume") == 1, slider())
            for _ in range(3):
                key("ArrowDown", ctrl)
            check("Ctrl+Down is quieter", slider() == 85 and abs(js("window.au.volume") - 0.85) < 0.001 and t.sel() == "loose", f"{slider()} {t.sel()}")
            key("ArrowUp", ctrl + ",repeat:true")
            check("Ctrl+Up is louder, also when held", slider() == 90 and wait(lambda: kept(app)["volume"] == 90, 5), kept(app))
            js("(s=>{s.value=40;s.dispatchEvent(new Event('input',{bubbles:true}))})(document.querySelector('#side .vol input'))")
            check("the slider sets it, and it is kept", wait(lambda: kept(app)["volume"] == 40, 5) and abs(js("window.au.volume") - 0.4) < 0.001, kept(app))
            js("document.getElementById('q').focus()")
            key("ArrowUp", ctrl)
            key("d", ctrl)
            key("L", ctrl + ",shiftKey:true")
            key("F10", ",shiftKey:true")
            time.sleep(0.4)
            check("in the search field none of the new keys do anything", slider() == 40 and t.stars() == [] and js("window.au.loop") is False and t.count(".menu") == 0, f"{slider()} {t.stars()}")
            js("document.getElementById('rows').focus()")
            for _ in range(10):
                key("ArrowDown", ctrl)
            check("it ends at nothing, with its own sign", slider() == 0 and js("window.au.volume") == 0 and t.count("#side .vol [data-is=mute]") == 1, slider())
            for _ in range(5):
                key("ArrowUp", ctrl)
            key("L", ctrl + ",shiftKey:true")
            key("L", ctrl + ",shiftKey:true,repeat:true")
            check("Ctrl+Shift+L plays again and again, and the button shows it", js("window.au.loop") is True and js("document.querySelector('#side .again').getAttribute('aria-pressed')") == "true" and wait(lambda: kept(app)["loop"] is True, 5), kept(app))
            t.row("Heavy")
            wait(lambda: t.text("#side h2") == "Heavy slam", 8)
            check("it stays on for the next sound", js("window.au.loop") is True and t.count("#side .again.on") == 1)
            js("document.querySelector('#side .again').click()")
            check("the button switches it off", js("window.au.loop") is False and wait(lambda: kept(app)["loop"] is False, 5), kept(app))

            # ---- Ctrl+D
            js("document.getElementById('rows').focus()")
            key("d", ctrl)
            key("d", ctrl + ",repeat:true")
            check("Ctrl+D stars, a held key counts once", wait(lambda: t.stars() == ["SlamHeavy02.wav"], 5) and (time.sleep(0.4) or t.stars() == ["SlamHeavy02.wav"]) and t.count("#rows .st.on") == 1, t.stars())
            key("d", ctrl)
            check("and takes it away", wait(lambda: t.stars() == [], 5), t.stars())
            t.settings()
            key("d", ctrl)
            time.sleep(0.4)
            check("not under Settings", t.stars() == [], t.stars())
            t.back()

            # ---- the right-click menu
            t.right("loose")
            check("the menu of a sound", wait(lambda: t.menu() == "Play|Star|Add to collection|Send to project|Show in Explorer|Open this folder here|Copy file|Copy path", 3) and t.sel() == "loose", t.menu())
            t.shut()
            check("Escape closes it", t.count(".menu") == 0 and t.count("#rows>*") == 3)
            t.right("Old door", "clientX:innerWidth-3,clientY:innerHeight-3")
            check("at the window's edge it stays inside", wait(lambda: t.count(".menu") == 1, 3) and (time.sleep(0.5) or js("(b=>b.left>=0&&b.top>=0&&b.right<=innerWidth&&b.bottom<=innerHeight)(document.querySelector('.menu').getBoundingClientRect())") is True),
                  js("JSON.stringify(document.querySelector('.menu').getBoundingClientRect())"))
            t.shut()
            js("document.getElementById('rows').focus()")
            t.row("loose")
            for name, press in (("Shift+F10", lambda: key("F10", ",shiftKey:true")), ("the menu key", lambda: key("ContextMenu"))):
                press()
                check(f"{name} opens it at the selected row", wait(lambda: t.menu().startswith("Play|"), 3) and js("(()=>{const m=document.querySelector('.menu').getBoundingClientRect(),r=document.querySelector('#rows .sel').getBoundingClientRect();return m.left>=r.left&&m.left<r.right&&Math.min(Math.abs(m.top-r.bottom),Math.abs(m.bottom-r.top))<70})()") is True, t.menu())
                t.shut()
            t.right("loose")
            t.pick("Copy path")
            check("copies the path", wait(lambda: js("window.copied") == str(b.sounds / "loose.wav"), 5), js("window.copied"))
            t.right("loose")
            t.pick("Show in Explorer")
            check("shows it in Explorer", wait(lambda: str(b.sounds / "loose.wav") in app.opened, 5), app.opened)
            n = t.plays()
            t.right("loose")
            t.pick("Play")
            check("plays it", wait(lambda: t.playing() == "loose" and t.plays() == n + 1, 25), t.playing())
            t.right("loose")
            check("and says Pause then", t.menu().startswith("Pause|"), t.menu())
            t.pick("Pause")
            check("pauses it", wait(lambda: t.playing() == "", 5))
            t.row("Heavy", ctrl)
            t.row("loose", ctrl)
            t.right("Heavy")
            check("for two chosen files, only what counts for both", wait(lambda: t.menu() == "Star, 2 files|Add to collection|Send 2 files to project|Copy 2 files|Copy 2 paths", 3), t.menu())
            t.pick("Star, 2")
            check("stars both", wait(lambda: sorted(t.stars()) == ["SlamHeavy02.wav", "loose.wav"], 5) and wait(lambda: t.count("#rows .st.on") == 2, 5), t.stars())
            key("F10", ",shiftKey:true")
            check("by key it counts for both too", wait(lambda: t.menu().startswith("Remove star, 2 files|"), 3), t.menu())
            t.pick("Copy 2 paths")
            check("copies both paths", wait(lambda: sorted((js("window.copied") or "").split("\n")) == sorted([str(b.sounds / "loose.wav"), str(b.sounds / "doors" / "SlamHeavy02.wav")]), 5), js("window.copied"))
            t.right("Heavy")
            t.pick("Add to collection")
            check("then the collections", wait(lambda: "New collection" in t.menu(), 5), t.menu())
            t.shut()
            t.right("Old door")
            check("a file that is not chosen: only that one", wait(lambda: t.menu().startswith("Play|Star|"), 3), t.menu())
            t.shut()
            js("document.getElementById('rows').focus()")
            key("d", ctrl)
            check("Ctrl+D counts for both", wait(lambda: t.stars() == [], 5), t.stars())
            t.right("Heavy")
            t.pick("Send 2")
            check("sends both", wait(lambda: "Send 2 files" in t.text(".dialog"), 8), t.text(".dialog"))
            time.sleep(0.5)
            key("F10", ",shiftKey:true")
            key("d", ctrl)
            time.sleep(0.4)
            check("no menu and no star under a dialog", t.count(".menu") == 0 and t.stars() == [])
            t.click(".dialog button", "Cancel")
            wait(lambda: t.count(".veil") == 0, 4)
            t.click("#many button", "Clear")
            t.click("#types button", "Models")
            wait(lambda: t.count("#rows .tile") == 3, 8)
            t.right("rock")
            check("tiles have it too, without Play", wait(lambda: t.menu().startswith("Star|"), 3), t.menu())
            t.shut()
            t.click("#types button", "Sounds")
            wait(lambda: t.count("#rows>.r") == 3, 8)

            # ---- what was played
            check("what was played today looks quieter", js("[...document.querySelectorAll('#rows .heard b')].map(x=>x.textContent).join()") == "Heavy slam,loose", js("[...document.querySelectorAll('#rows .heard b')].map(x=>x.textContent).join()"))
            t.click("#pills .pill", "Played")
            t.pick("Played lately")
            check("Played lately, the last one first", wait(lambda: t.names() == ["loose", "Heavy slam"], 8) and "last played" in t.text("#pills [data-p=sort]"), t.names())
            t.typed("sl -loose")
            check("a word left out", wait(lambda: t.names() == ["Heavy slam"], 8), t.names())
            t.typed("")
            wait(lambda: t.count("#rows>*") == 2, 8)
            t.settings()
            t.click(".setgrid .btn", "Clear")
            check("Clear asks first", wait(lambda: t.count(".dialog .btns .primary") == 1, 4) and app.lib.find({"heard": "yes"})["rows"] != [])
            time.sleep(0.5)
            t.click(".dialog .btns .primary")
            check("then nothing is listed as played", wait(lambda: app.lib.find({"heard": "yes"})["rows"] == [], 5) and wait(lambda: t.count("#rows>*") == 0 and t.count("#rows .heard") == 0, 5) and "Nothing" in t.text("#empty"), t.text("#empty"))
            wait(lambda: t.count(".veil") == 0, 4)
            t.back()
            t.click("#pills .pill", "Clear")
            check("and all sounds are back in their usual order", wait(lambda: t.names()[:2] == ["Heavy slam", "loose"], 8) and "name" in t.text("#pills [data-p=sort]"), t.names())
            t.settings()
            t.switch()
            wait(lambda: kept(app)["follow"] is True, 5)
            t.back()
            t.row("loose")
            wait(lambda: t.playing() == "loose", 25)
            js("document.getElementById('rows').focus()")
            key("L", ctrl + ",shiftKey:true")
            wait(lambda: kept(app)["loop"] is True, 5)
            check("no script errors", js("window.errs") == [], js("window.errs"))
            js("document.activeElement.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowUp',ctrlKey:true,bubbles:true}));document.getElementById('wclose').click();1")  # closed before the moment is over
        except Exception as e:
            check("the check itself", False, repr(e))
            js("setTimeout(()=>document.getElementById('wclose').click(),100);1")

    def again(app):
        t = tools(app)
        try:
            check("opens again", app.ready.wait(40))
            t.js(SILENT)
            wait(lambda: t.count("#rows>*") == 10, 15)
            t.row("loose")
            check("volume, again and again and Play on select are as they were", wait(lambda: t.playing() == "loose", 25) and t.js("[Math.round(window.au.volume*100),window.au.loop,+document.querySelector('#side .vol input').value].join()") == "30,true,30",
                  t.js("window.au?[window.au.volume,window.au.loop].join():'nothing played'"))
        except Exception as e:
            check("the check itself", False, repr(e))
        finally:
            t.js("setTimeout(()=>document.getElementById('wclose').click(),100);1")
    try:
        for do in (drive, again):
            now.append(fw.App(b.settings, b.data, hidden=True))
            now[-1].run(do)
            check("a change just before closing is kept", kept(now[-1]) == {"volume": 30, "loop": True, "follow": True}, kept(now[-1]))
        log = b.data / "app.log"
        check("nothing in the log", not log.exists(), log.read_text("utf-8")[-1500:] if log.exists() else "")
    finally:
        done.set()
        b.clean()
    return end()


def leaving():
    """What goes out of the window (dragged, copied), the way back, the keys and the text size; then starts with what was left, with nonsense and at 150 %."""
    b = Bench()
    for i in range(140):
        tone(b.sounds / "steps" / f"step_{i:03}.wav", 0.02)
    b.scan()
    S, now, before = json.dumps, [], b.everything()
    done = watch(b, lambda: now[-1].hwnd if now else 0)
    alt = ",altKey:true"
    loose, slam, creak = (str(b.sounds / x) for x in ("loose.wav", "doors/SlamHeavy02.wav", "doors/creak_01.wav"))
    loose, slam, creak = (str(Path(x)) for x in (loose, slam, creak))

    def more(app):
        """The tools of listening(), and what only this needs."""
        t, js = tools(app), app.shell.js
        t.news = []
        old = app.window_event
        app.window_event = lambda m: (t.news.append(m), old(m))
        t.q = lambda: js("document.getElementById('q').value")
        t.toast = lambda: js("[...document.querySelectorAll('.toast:not(.leaving)>span')].map(x=>x.textContent).join('|')")
        t.quiet = lambda: (js("document.querySelectorAll('.toast').forEach(x=>x.remove());1"), time.sleep(0.75))  # the kit leaves out the same words said twice at once
        t.list = lambda: js("document.getElementById('rows').focus()")
        t.mouse = lambda kind, x, y: app.shell.do("stand", what="input", event={"type": kind, "button": "left", "x": round(x), "y": round(y), "clickCount": 0 if kind == "mouseMove" else 1,
                                                                                **({"modifiers": ["leftButtonDown"]} if kind == "mouseMove" else {})})
        t.at = lambda x: js(f"(()=>{{const r=[...document.querySelectorAll('#rows>*')].find(r=>r.textContent.includes({S(x)}));r.scrollIntoView({{block:'center'}});const b=r.getBoundingClientRect();return [b.left+110,b.top+b.height/2]}})()")

        def drag(name, lands=True):
            """A real press and move over a row; the last step, Windows' own drag, is a stand-in."""
            n, (x, y) = len(t.news), t.at(name)
            time.sleep(0.2)
            t.mouse("mouseDown", x, y)
            for d in (3, 8, 16, 30):
                time.sleep(0.03)
                t.mouse("mouseMove", x + d, y + d / 3)
            if lands:
                wait(lambda: any(m["ev"] == "drag-end" for m in t.news[n:]), 6)
            else:
                time.sleep(0.8)
            t.mouse("mouseUp", 3, 3)
            return [f for m in t.news[n:] if m["ev"] == "dragged" for f in m["files"]]
        t.drag = drag
        return t

    def drive(app):
        t = more(app)
        js, key, ctrl = t.js, t.key, ",ctrlKey:true"
        try:
            check("opens", app.ready.wait(40))
            js(SILENT)
            js("document.execCommand=(c)=>{window.copied=c==='copy'?document.activeElement.value:null;return true};1")  # never the real clipboard
            check("with nothing left from before: all types, by name, no file yet", wait(lambda: t.count("#rows>*") == 100, 15) and js("document.querySelector('#types .on').dataset.v") == "" and "name" in t.text("#pills [data-p=sort]") and not (b.data / "left.json").exists())

            # ---- dragged out
            t.typed("s")
            wait(lambda: t.count("#rows>*") > 0, 8)
            t.typed("")
            t.click("#types button", "Sounds")
            # the type is marked before its list is there, and the list before had 100 rows too: only the count is written after the new rows
            check("the sounds are listed", wait(lambda: js("document.getElementById('count').textContent") == "143 found", 8), js("document.getElementById('count').textContent"))
            check("a row goes out as its file", t.drag("loose") == [loose], [m for m in t.news if str(m["ev"]).startswith("drag")])
            check("and a word says that its license is unknown", wait(lambda: t.toast() == "No source states its license.", 4) and t.count(".toast button") == 0, t.toast())
            check("nothing was played or chosen by it", t.plays() == 0 and t.count("#rows .on") == 0)
            t.quiet()
            check("one that needs credit goes too", t.drag("Heavy slam") == [slam])
            check("with a word and the credit line at hand", wait(lambda: t.toast() == "Give credit when you use it." and js("document.querySelector('.toast button').textContent") == "Copy the credit", 4), t.toast())
            t.click(".toast button", "Copy the credit")
            check("which copies it", wait(lambda: str(js("window.copied")).startswith('"Heavy slam" by Bob'), 4), js("window.copied"))
            t.quiet()
            check("CC0: no word at all", t.drag("Old door") == [creak] and (time.sleep(0.6) or t.toast() == ""), t.toast())
            x, y = t.at("loose")
            time.sleep(0.2)
            js("window.lost=0;addEventListener('click',()=>window.lost++,true);1")
            for kind, d in (("mouseDown", 0), ("mouseMove", 7), ("mouseUp", 7)):
                t.mouse(kind, x + d, y)
            check("a click that slips a little still picks the row", wait(lambda: t.sel() == "loose", 4), (t.sel(), js("window.lost")))
            wait(lambda: not app.more._dragging.locked(), 4)
            time.sleep(0.5)
            t.quiet()
            t.row("loose", ctrl)
            t.row("Heavy", ctrl)
            check("of several chosen, all go", sorted(t.drag("Heavy slam")) == sorted([loose, slam]))
            check("one word for both", wait(lambda: t.toast() == "1 file needs credit. 1 file has no known license.", 4), t.toast())
            t.quiet()
            check("a row that is not chosen goes alone", t.drag("Old door") == [creak])
            t.click("#many button", "Clear")
            t.list()
            key("a", ctrl)
            wait(lambda: t.count("#rows .on") == 100, 5)
            check("more than 50 do not start, and it says so", t.drag("loose", lands=False) == [] and "50 files at a time" in t.toast(), t.toast())
            key("Escape")
            t.quiet()
            gone = b.sounds / "loose.wav"
            gone.rename(gone.with_suffix(".away"))
            check("a file that is gone does not start, and it says so", t.drag("loose", lands=False) == [] and "no longer there" in t.toast(), t.toast())
            t.quiet()

            # ---- copied
            t.row("loose")
            wait(lambda: t.text("#side h2") == "loose", 5)
            t.list()
            key("c", ctrl)
            check("Ctrl+C says so too, and leaves the clipboard alone", wait(lambda: "loose.wav is no longer there" in t.toast(), 5) and app.copied == [], (t.toast(), app.copied))
            gone.with_suffix(".away").rename(gone)
            t.quiet()
            key("c", ctrl)
            key("c", ctrl + ",repeat:true")
            check("Ctrl+C copies the file, a held key once", wait(lambda: t.toast() == "File copied. No source states its license.", 5) and (time.sleep(0.4) or app.copied == [[loose]]), (t.toast(), app.copied))
            t.row("loose", ctrl)
            t.row("Heavy", ctrl)
            t.quiet()
            t.list()
            key("c", ctrl)
            check("or all that are chosen", wait(lambda: len(app.copied) == 2 and sorted(app.copied[-1]) == sorted([loose, slam]), 5) and wait(lambda: t.toast().startswith("2 files copied. 1 file needs credit."), 4), (app.copied, t.toast()))
            t.click("#many button", "Clear")
            t.quiet()
            js("(()=>{const r=document.createRange();r.selectNodeContents(document.querySelector('#side h2'));const s=getSelection();s.removeAllRanges();s.addRange(r)})()")
            left_alone = key("c", ctrl)
            check("marked text wins", left_alone is True and (time.sleep(0.4) or len(app.copied) == 2), app.copied)
            js("getSelection().removeAllRanges();document.getElementById('q').focus()")
            key("c", ctrl)
            t.settings()
            key("c", ctrl)
            t.back()
            t.right("loose")
            wait(lambda: t.count(".menu") == 1, 3)
            key("c", ctrl)
            time.sleep(0.4)
            check("not in the search field, under Settings or under a menu", len(app.copied) == 2, app.copied)
            t.pick("Copy file")
            check("the menu has it too", wait(lambda: app.copied[2:] == [[loose]], 5), app.copied)
            check("no original was touched by any of it", b.everything() == before)

            # ---- the menu of the search field
            t.typed("lo")
            js("(q=>{q.focus();q.select();const b=q.getBoundingClientRect();q.dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true,button:2,clientX:b.left+20,clientY:b.top+8}))})(document.getElementById('q'))")
            check("right click in the search field: the usual four", wait(lambda: t.menu() == "Cut|Copy|Paste|Select all", 4) and t.count(".menu:not(.leaving)") == 1, t.menu())
            t.shut()
            t.typed("")
            wait(lambda: t.count("#rows>*") == 100, 8)

            # ---- keys
            js("document.getElementById('rows').focus()")
            key("?", ",shiftKey:true")
            sheet = t.text(".dialog .keys")
            check("? shows all keys", all(x in sheet for x in ("CtrlC", "CtrlK", "CtrlF", "Alt\u2190", "Ctrl,", "Ctrl0", "Leave a word out", "F11")) and js("document.activeElement.id") != "q", sheet)
            check("no key is there twice", (lambda l: len(l) == len(set(l)))(js("Suite.keyList().flatMap(([g,l])=>l.flatMap(x=>x[0])).filter(k=>k!=='Esc')")), js("Suite.keyList()"))
            time.sleep(0.5)
            key("Escape")
            wait(lambda: t.count(".veil") == 0, 4)
            js("document.getElementById('q').focus()")
            key("?", ",shiftKey:true")
            check("not while typing", t.count(".dialog") == 0)
            t.list()
            key("/")
            check("/ is typed into the search", js("document.activeElement.id") == "q" and t.count(".dialog") == 0)
            t.list()
            key("f", ctrl)
            check("Ctrl+F goes to the search", js("document.activeElement.id") == "q")
            t.list()
            key(",", ctrl)
            check("Ctrl+, opens Settings", wait(lambda: t.count(".setgrid") == 1, 3))
            t.click(".setgrid .btn", "Show")
            check("where a button shows the keys too", wait(lambda: t.count(".dialog .keys") == 1, 3))
            time.sleep(0.5)
            key("Escape")
            wait(lambda: t.count(".veil") == 0, 4)
            t.back()

            # ---- back
            where = lambda: (t.q(), js("document.querySelector('#types .on').dataset.v"), t.sel())
            js("document.getElementById('results').scrollTop=1e6")
            check("more of the list comes", wait(lambda: t.count("#rows>*") == 143, 8), t.count("#rows>*"))
            t.row("step_130")
            time.sleep(2.1)
            for x in ("d", "do", "doo", "door"):
                t.typed(x)
                time.sleep(0.15)
            check("a search", wait(lambda: t.count("#rows>*") == 2, 8), t.names())
            t.row("Old door")
            t.typed("heavy")
            check("another", wait(lambda: t.names() == ["Heavy slam"], 8), t.names())
            js("document.getElementById('q').focus()")
            key("ArrowLeft", alt)
            time.sleep(0.4)
            check("in the search field Alt+Left does nothing", t.q() == "heavy")
            t.settings()
            key("ArrowLeft", alt)
            check("under Settings it only closes them", wait(lambda: t.count(".setgrid") == 0, 3) and t.q() == "heavy", t.q())
            time.sleep(0.4)
            t.list()
            key("ArrowLeft", alt)
            check("Alt+Left: the search before, with its row", wait(lambda: where() == ("door", "sound", "Old door creak <img src=x onerror=window.pwned=1>") and t.count("#rows>*") == 2, 8), where())
            js("document.getElementById('rows').dispatchEvent(new MouseEvent('mouseup',{button:3,bubbles:true,cancelable:true}))")
            check("the side button: what was typed letter by letter is one step, and the list is as long as it was", wait(lambda: where() == ("", "sound", "step_130") and t.count("#rows>*") == 143, 10), (where(), t.count("#rows>*")))
            check("the row is in sight", wait(lambda: js("(()=>{const a=document.querySelector('#rows .sel').getBoundingClientRect(),v=document.getElementById('results').getBoundingClientRect();return a.top>=v.top-1&&a.bottom<=v.bottom+1})()") is True, 4))
            check("nothing played on the way", t.plays() == 0)
            js("document.querySelector('#types .on').focus()")
            key("ArrowLeft", alt)
            check("on a type Alt+Left goes back too, not one type further", wait(lambda: where()[1] == "", 8), where())
            c = app.lib.coll_new("Mine", [])["id"]
            js("window.dispatchEvent(new Event('focus'));1")
            time.sleep(0.5)
            t.click("#pills .pill", "Collection")
            t.pick("Mine")
            wait(lambda: "Mine" in t.text("#pills [data-p=coll]"), 5)
            t.typed("zz")
            wait(lambda: t.count("#rows>*") == 0, 5)
            app.lib.coll_delete(c)
            js("window.dispatchEvent(new Event('focus'));1")
            time.sleep(0.5)
            t.list()
            key("ArrowLeft", alt)
            check("a collection that is gone is left out", wait(lambda: t.q() == "" and t.count("#pills .pill.on") == 0 and t.count("#rows>*") == 100, 8), (t.q(), t.text("#pills")))
            for _ in range(20):
                for x in ("Models", "Sounds"):
                    t.click("#types button", x)
            for _ in range(40):
                key("ArrowLeft", alt)
                time.sleep(0.03)
            check("at the end it stays where it is", wait(lambda: t.count("#rows>*") > 0, 8) and js("window.errs") == [], js("window.errs"))

            # ---- left for the next start
            t.click("#types button", "Sounds")
            wait(lambda: js("document.querySelector('#types .on').dataset.v") == "sound", 5)
            t.click("#pills [data-p=sort]")
            t.pick("Longest")
            js("document.querySelector('#view [data-v=grid]').click()")
            t.typed("heavy")
            check("kept: tiles, the type and the order; never what was typed", wait(lambda: app._read("left.json") == {"view": "grid", "kind": "sound", "sort": "long"}, 5), app._read("left.json"))
            js("Suite.keep('text','door');1")
            time.sleep(0.6)
            check("the search text can't be kept at all", app._read("left.json") == {"view": "grid", "kind": "sound", "sort": "long"} and "heavy" not in (b.data / "left.json").read_text("utf-8"))
            t.typed("")
            wait(lambda: t.count("#rows>*") == 100, 8)

            # ---- text size
            key("+", ctrl)
            check("Ctrl and + makes it larger", wait(lambda: app._read("window-settings.json").get("text_size") == 110, 5), app._read("window-settings.json"))
            for _ in range(4):
                key("+", ctrl)
            check("up to 150 %", wait(lambda: app._read("window-settings.json").get("text_size") == 150, 5), app._read("window-settings.json"))
            wait(lambda: t.count(".toast") == 0, 6)  # it lies over the buttons for a moment
            check("tiles fit at 150 %", fits(t) == [], fits(t))
            js("document.querySelector('#view [data-v=list]').click()")
            wait(lambda: t.count("#rows>.r") == 100, 5)
            check("the list fits at 150 %", fits(t) == [], fits(t))
            js("document.querySelector('#view [data-v=grid]').click()")
            check("no script errors", js("window.errs") == [], js("window.errs"))
        except Exception as e:
            check("the check itself", False, repr(e))
        finally:
            js("setTimeout(()=>document.getElementById('wclose').click(),100);1")

    def fits(t):
        """What is cut off, too wide or covered, by measuring: bar, filters, results, details."""
        return t.js("""(()=>{const o=[],w=innerWidth,box=s=>document.querySelector(s).getBoundingClientRect();
          if(document.documentElement.scrollWidth>w)o.push('page '+document.documentElement.scrollWidth+' of '+w);
          for(const s of ['#wmin','#wzoom','#wclose','#wfull','#gear','#scan','#q','#view','#types .on','#pills .pill']){const r=box(s),n=document.elementFromPoint(r.left+r.width/2,r.top+r.height/2);if(!r.width||r.left<0||r.right>w+0.5||r.bottom>innerHeight)o.push(s+' outside '+Math.round(r.left)+'-'+Math.round(r.right)+' of '+w);else if(!n||!n.closest(s))o.push(s+' covered')}
          const v=box('#results'),d=box('#side');if(v.right>d.left+1)o.push('the list lies on the details');if(d.right>w)o.push('details outside');if(v.height<120)o.push('results only '+Math.round(v.height)+' high');
          for(const s of ['#results','#side']){const n=document.querySelector(s);if(n.scrollWidth>n.clientWidth+1){const e=n.getBoundingClientRect().right,c=[...n.querySelectorAll('*')].filter(x=>x.getBoundingClientRect().right>e);o.push(s+' too wide '+n.scrollWidth+' of '+n.clientWidth+' '+c.slice(0,5).map(x=>x.className||x.tagName).join())}}
          for(const n of [...document.querySelectorAll('#rows>*')].slice(0,12)){const b=n.querySelector('b').getBoundingClientRect(),r=n.getBoundingClientRect();if(b.width<70){o.push('a name has only '+Math.round(b.width));break}if([...n.children].some(c=>{const x=c.getBoundingClientRect();return x.width&&(x.right>r.right+1||x.left<r.left-1)})){o.push('a row is too full');break}}
          for(const n of document.querySelectorAll('#many:not([hidden])>*')){const r=n.getBoundingClientRect(),l=box('.left');if(r.width&&(r.left<l.left-1||r.right>l.right+1||r.top<l.top))o.push('the bar of chosen files: '+n.textContent)}
          return o})()""")

    def again(app):
        t = more(app)
        try:
            check("opens again", app.ready.wait(40))
            t.js(SILENT)
            state = lambda: (t.count("#rows>.tile"), t.js("document.querySelector('#types .on')?.dataset.v"), t.text("#pills [data-p=sort]"), t.q())
            check("as it was left: tiles, sounds, the longest first, no search", wait(lambda: state() == (100, "sound", "Sort: longest", "") and t.names()[0] == "Heavy slam", 15), (state(), t.names()[:2]))
            check("and at 150 %", app.shell.do("stand", what="state")["zoom"] == 1.5)
            for size in ("small", "smallest"):
                w = {"small": 1000, "smallest": 800}[size]
                u.SetWindowPos(W.HWND(app.hwnd), None, 0, 0, w, {"small": 700, "smallest": 500}[size], 0x0016)
                time.sleep(0.8)
                if size == "small":  # with a sound at the right and the bar of what is chosen
                    t.row("Heavy")
                    wait(lambda: t.text("#side h2") == "Heavy slam", 5)
                    t.row("Heavy", ",ctrlKey:true")
                for v in ("list", "grid"):
                    t.js(f"document.querySelector('#view [data-v={v}]').click()")
                    time.sleep(0.4)
                    check(f"150 % in a {size} window: the {v} fits", fits(t) == [], fits(t))
        except Exception as e:
            check("the check itself", False, repr(e))
        finally:
            t.js("setTimeout(()=>document.getElementById('wclose').click(),100);1")

    def usual(app):
        t = more(app)
        try:
            check("opens with nonsense in the file", app.ready.wait(40))
            check("which counts as nothing", wait(lambda: t.count("#rows>.r") == 100, 15) and t.js("document.querySelector('#types .on').dataset.v") == "" and "name" in t.text("#pills [data-p=sort]"), t.text("#pills"))
        except Exception as e:
            check("the check itself", False, repr(e))
        finally:
            t.js("setTimeout(()=>document.getElementById('wclose').click(),100);1")
    try:
        for do in (drive, again, usual):
            if do is usual:
                (b.data / "left.json").write_text(json.dumps({"view": "wall", "kind": 5, "sort": "heard", "text": "x"}))
            now.append(fw.App(b.settings, b.data, hidden=True))
            now[-1].run(do)
        log = b.data / "app.log"
        lines = [x for x in log.read_text("utf-8").splitlines() if x and not x.startswith("---")] if log.exists() else []
        check("in the log only the file that was gone", len(lines) == 1 and lines[0].startswith("not dragged out, the file is gone: '"), lines)
    finally:
        done.set()
        b.clean()
    return end()


def notes():
    """What is said where: the banner, at a file, in Settings; and what the page does when it gets no answer."""
    b = Bench()
    b.scan()
    db = sqlite3.connect(b.data / "index.db", check_same_thread=False)
    keep = lambda **k: (db.executemany("INSERT OR REPLACE INTO meta VALUES(?,?)", [(a, json.dumps(v)) for a, v in k.items()]), db.commit())
    keep(problems=["Sounds: the folder is not there (X:\\\\a). What was found before stays listed.", "Packs: a folder cannot be opened."], limits={"Game One": 150012})
    now, went = [], []
    done = watch(b, lambda: now[-1].hwnd if now else 0)
    fails, asked = {"thumbs": [99, "refused"]}, {}  # fails: name -> [how many times it fails, "refused" or "error"]
    PICTURES = "Some pictures could not be loaded. That did not work: too much at once, or something Foley does not know."

    def allowed(name, args):
        asked[name] = asked.get(name, 0) + 1
        left = fails.get(name)
        if left and left[0] > 0:
            left[0] -= 1
            if left[1] == "error":
                raise RuntimeError(f"made-up failure of {name}")
            return False
        return may(name, args)

    def drive(app):
        t = tools(app)
        js = t.js
        said = lambda: js("window.said")
        focus = lambda: js("window.dispatchEvent(new Event('focus'));1")
        banner = lambda: js("(b=>b.hidden||b.classList.contains('leaving')?'':b.textContent)(document.getElementById('banner'))")
        try:
            check("opens", app.ready.wait(40) and wait(lambda: t.count("#rows>*") == 10, 15))
            js(SILENT)
            js("window.said=[...document.querySelectorAll('.toast')].map(n=>n.textContent);new MutationObserver(l=>{for(const m of l)for(const n of m.addedNodes)if(n.classList&&n.classList.contains('toast'))said.push(n.textContent)}).observe(document.body,{childList:true,subtree:true});1")

            # ---- the banner is for what went wrong
            check("a real problem is in the banner", "Packs: a folder cannot be opened." in banner(), banner())
            check("the file limit is not", "too many files" not in banner().lower() and "Game One" not in banner(), banner())
            check("nor a folder that is back", "not there" not in banner(), banner())
            for name in ("Old door", "Heavy slam"):  # one with a copy in a project, one without
                t.row(name)
                check(f"the limit is said at the file: {name}", wait(lambda: name in t.text("#side h2") and "Game One (only the first 150,012)" in t.text("#side .uses"), 8), t.text("#side .uses"))
            t.settings()
            rows = lambda: js("[...document.querySelectorAll('.setgrid .setrow')].map(r=>r.textContent)")
            check("and at the project in Settings", any(r.startswith("Game One") and "150,012" in r for r in rows()), rows())
            t.back()
            keep(problems=[], limits={})
            focus()
            check("nothing wrong, no banner", wait(lambda: banner() == "", 8), banner())
            t.row("loose")
            check("no limit, no note", wait(lambda: "loose" in t.text("#side h2") and "too many" not in t.text("#side .uses").lower(), 8), t.text("#side .uses"))

            # ---- pictures: no answer since the start
            marked = "#rows :is(.lead,.ph)[title*='could not be loaded']"
            wait(lambda: t.count(marked), 10)
            n = t.count(marked)
            check("a picture without an answer is marked after three tries", n >= 3 and asked["thumbs"] == 3 and t.count("#rows svg[data-want]") == 0, (n, asked["thumbs"]))
            check("said once", [x for x in said() if "pictures" in x] == [PICTURES], said())
            time.sleep(2.5)
            check("and no longer asked for", asked["thumbs"] == 3, asked["thumbs"])
            t.click("#types button", "Textures")
            check("the next list tries again", wait(lambda: asked["thumbs"] == 6 and t.count(marked) == 1 == t.count("#rows>*"), 10), asked["thumbs"])
            check("and does not say it again", [x for x in said() if "pictures" in x] == [PICTURES], said())
            for kind, how, times in (("Effects", "error", 1), ("Icons", "refused", 2)):
                fails["thumbs"], asked["thumbs"] = [times, how], 0
                t.click("#types button", kind)
                check(f"{kind}: the picture comes after {times} failed ({how}), nobody scrolls", wait(lambda: asked["thumbs"] == times + 1 and t.count("#rows .tile img") == 1 == t.count("#rows>*"), 10), asked["thumbs"])
            t.click("#types button", "All")
            check("then all of them come, and no mark stays", wait(lambda: t.count("#rows>*") == 10 and t.count("#rows :is(.lead,.ph) img") == n, 10) and t.count(marked) == 0, t.count(marked))

            # ---- one message per failure, and one for what the page asks by itself again and again
            time.sleep(0.8)
            js("said.length=0")
            fails["star"] = [2, "error"]
            for n in (1, 2):
                js("document.querySelector('#rows .st').click()")
                wait(lambda: len(said()) >= n, 5)
                time.sleep(0.9)
                check(f"click {n} that fails: one message", said() == ["Foley did not answer."] * n, said())
            js("said.length=0")
            fails["scan_state"] = [3, "error"]
            t.click("#scan")
            check("no answer for a while: the scan is still followed to its end", wait(lambda: any(x.startswith("Scan done") for x in said()), 40) and t.text("#scan") == "Scan", f"{said()} {t.text('#scan')}")
            check("and said once", said().count("Foley did not answer.") == 1 and fails["scan_state"][0] == 0, said())

            # ---- the log itself
            log = b.data / "app.log"
            check("the failures are in the log", log.read_text("utf-8").count("RuntimeError: made-up failure") == 6, log.read_text("utf-8")[-600:])
            log.rename(b.data / "app.old")
            log.mkdir()
            app.log("something nobody could read")
            focus()
            check("a log that cannot be written is said in the banner", wait(lambda: "app.log cannot be written" in banner() and "something nobody could read" in banner(), 8), banner())
            log.rmdir()
            focus()
            check("until it can be", wait(lambda: banner() == "", 8) and "something nobody could read" in log.read_text("utf-8"), banner())
            check("no error in the page", js("window.errs") == [], js("window.errs"))
        except Exception as e:
            check("the check itself", False, repr(e))
        finally:
            went.append(1)
            shut(app)
    try:
        now.append(fw.App(b.settings, b.data, hidden=True))
        may, now[-1].allowed = now[-1].allowed, allowed
        now[-1].run(drive)
        check("the window stayed until the end", went, now[-1].lost)
    finally:
        done.set()
        db.close()
        b.clean()
    return end()


def long():
    """A list of 750 files: only the rows near the screen are in the page, and nobody can tell."""
    b = Bench()
    for i in range(740):
        tone(b.sounds / "steps" / f"step_{i:03}.wav", 0.02)
    b.scan()
    now = []
    done = watch(b, lambda: now[-1].hwnd if now else 0)

    def drive(app):
        t = tools(app)
        js, key = t.js, t.key
        # the rows that can be seen: number, id, top; and whether they fill the part on screen without a hole
        seen = lambda: js("""(()=>{const v=document.getElementById('results').getBoundingClientRect(),l=[...document.querySelectorAll('#rows>*')].map(n=>[+n.getAttribute('aria-posinset'),+n.dataset.id,n.getBoundingClientRect()]).filter(x=>x[2].bottom>v.top&&x[2].top<v.bottom);
          return {rows:l.map(x=>x.slice(0,2)),top:l.length?l[0][2].top-v.top:99,bottom:l.length?v.bottom-l[l.length-1][2].bottom:99,left:l.length?l[0][2].left-v.left:99}})()""")
        size = lambda: js("document.querySelector('#rows>*').getAttribute('aria-setsize')")
        tall = lambda: js("document.getElementById('results').scrollHeight")

        def to(y):
            js(f"document.getElementById('results').scrollTop={y};1")
            time.sleep(0.3)
            return js("document.getElementById('results').scrollTop")

        def right():
            """At ten places: the right rows in the right order, no hole, not more in the page than needed."""
            wrong, h = [], tall()
            for y in (0, 300, 5000, 9000, h // 2, h // 2 + 40, h // 3, h - 3000, h, 12):
                to(y)
                s = seen()
                if [ids[n - 1] for n, _ in s["rows"]] != [i for _, i in s["rows"]] or s["top"] > 13 or s["left"] > 4 or s["bottom"] > (110 if y >= h else 13) or t.count("#rows>*") > 400:
                    wrong.append((y, s["rows"][:1], s["top"], s["bottom"], t.count("#rows>*")))
            return wrong
        try:
            check("opens", app.ready.wait(40) and wait(lambda: t.count("#rows>*") == 100, 15))
            js(SILENT)
            ids = []
            while len(ids) < total:
                ids += [r["id"] for r in app.lib.find({"offset": len(ids)})["rows"]]
            for n in range(2, 9):
                to(10**7)
                wait(lambda: size() == str(min(n * 100, total)), 8)
                if n == 3:
                    check("300 rows are all in the page", t.count("#rows>*") == 300, t.count("#rows>*"))
            check("all are listed", size() == str(total), size())
            check("but not all in the page", t.count("#rows>*") < 250, t.count("#rows>*"))
            check("the list is as high as with all of them", tall() == total * 55 - 1 + 26, tall())
            check("list: the right rows everywhere", right() == [], right())

            to(0)
            js(f"document.querySelector('#rows [data-id=\"{ids[9]}\"]').click();1")
            wait(lambda: js("document.querySelector('#rows .sel')?.dataset.id") == str(ids[9]), 5)
            to(30000)
            check("the selected row is out of the page", t.count("#rows .sel") == 0 and t.count("#rows.away") == 1)
            key("ArrowDown")
            check("an arrow key goes on from it", wait(lambda: js("document.querySelector('#rows .sel')?.dataset.id") == str(ids[10]), 5) and str(ids[10]) in [str(i) for _, i in seen()["rows"]] and t.count("#rows.away") == 0, js("document.querySelector('#rows .sel')?.dataset.id"))
            to(30000)
            js("document.getElementById('rows').focus();1")
            key("F10", ",shiftKey:true")
            check("Shift+F10 opens the menu at it", wait(lambda: t.menu().startswith("Play|"), 4) and js("(()=>{const m=document.querySelector('.menu').getBoundingClientRect(),r=document.querySelector('#rows .sel').getBoundingClientRect();return Math.abs(m.top-r.top)<70})()"), t.menu())
            t.shut()

            js(f"document.querySelector('#rows [data-id=\"{ids[10]}\"] .ck').click();1")
            to(30000)
            check("the keys stay with the list when the box last clicked leaves the page", js("document.activeElement.id") == "rows", js("document.activeElement.tagName"))
            at = seen()["rows"][3]
            js(f"document.querySelector('#rows [data-id=\"{at[1]}\"]').dispatchEvent(new MouseEvent('click',{{bubbles:true,shiftKey:true}}));1")
            n = min(at[0] - 10, 500)
            marked = lambda: js("[...document.querySelectorAll('#rows>*')].map(x=>[+x.getAttribute('aria-posinset'),x.classList.contains('on')])")
            check("Shift and a click chooses all between", wait(lambda: t.text("#many span") == f"{n} chosen", 5) and all(on == (11 <= i < 11 + n) for i, on in marked()),
                  (t.text("#many span"), n, [i for i, on in marked() if on != (11 <= i < 11 + n)][:5]))
            to(0)
            check("also rows that come back", js("[...document.querySelectorAll('#rows .on')].map(x=>+x.getAttribute('aria-posinset')).slice(0,3)") == [11, 12, 13])
            t.click("#many button", "Clear")
            to(30000)
            key("d", ",ctrlKey:true")
            wait(lambda: t.stars() != [], 5)
            to(0)
            check("starred meanwhile: it shows when it comes back", js("[...document.querySelectorAll('#rows .st.on')].map(x=>+x.parentElement.dataset.id)") == [ids[10]], t.stars())

            y = to(21000)
            before = seen()["rows"]
            js(f"document.querySelector('#rows [data-id=\"{before[4][1]}\"]').click();1")
            t.typed("creak")
            wait(lambda: t.count("#rows>*") < 5, 8)
            key("ArrowLeft", ",altKey:true")
            check("Alt+Left: the same place in the list", wait(lambda: js("document.querySelector('#rows .sel')?.dataset.id") == str(before[4][1]) and abs(js("document.getElementById('results').scrollTop") - y) < 1, 15) and seen()["rows"] == before,
                  (js("document.getElementById('results').scrollTop"), y))

            js("document.querySelector('#view [data-v=grid]').click();1")
            time.sleep(0.5)
            check("tiles: the right ones everywhere", right() == [], right())
            check("fewer in the page than listed", t.count("#rows>.tile") < 400 and size() == str(total), (t.count("#rows>.tile"), size()))
            h = js("(()=>{const l=document.querySelectorAll('#rows>*'),c=getComputedStyle(l[0].parentElement).gridTemplateColumns.split(' ').length;return [c,l[c].getBoundingClientRect().top-l[0].getBoundingClientRect().top]})()")
            check("as high as with all of them", abs(tall() - (-(-total // h[0]) * h[1] - 12 + 26)) < 2, (tall(), h))
            to(tall() // 2)
            u.SetWindowPos(W.HWND(app.hwnd), None, 0, 0, 1000, 700, 0x0016)
            time.sleep(0.8)
            check("a smaller window: the right ones everywhere", right() == [], right())
            js("document.querySelector('#view [data-v=list]').click();1")
            time.sleep(0.5)
            check("back to the list", right() == [] and tall() == total * 55 - 1 + 26, (right(), tall()))
            check("no error in the page", js("window.errs") == [], js("window.errs"))
        except Exception as e:
            check("the check itself", False, repr(e))
        finally:
            js("setTimeout(()=>document.getElementById('wclose').click(),100);1")
    try:
        now.append(fw.App(b.settings, b.data, hidden=True))
        lib = b.lib()
        total = lib.summary()["total"]
        lib.close()
        now[-1].run(drive)
        log = b.data / "app.log"
        check("nothing in the log", not log.exists(), log.read_text("utf-8")[-1500:] if log.exists() else "")
    finally:
        done.set()
        b.clean()
    return end()


def fits_in(t, box, *must):
    """What of a view is cut off or too wide, by measuring."""
    return t.js("""(([box,must])=>{const o=[],w=innerWidth;if(document.documentElement.scrollWidth>w)o.push('page '+document.documentElement.scrollWidth+' of '+w);
      const inside=n=>{for(let p=n.parentElement;p;p=p.parentElement)if(/auto|scroll/.test(getComputedStyle(p).overflowX)&&p.scrollWidth>p.clientWidth&&!p.classList.contains('scroller'))return true;return false};
      for(const n of document.querySelectorAll(box+' *')){const r=n.getBoundingClientRect();if(r.width&&(r.left<-0.5||r.right>w+0.5)&&!inside(n)){o.push(n.tagName+'.'+n.className+' '+Math.round(r.left)+'-'+Math.round(r.right)+' of '+w);break}}
      for(const s of must){const n=document.querySelector(s),r=n&&n.getBoundingClientRect();if(!r||!r.width)o.push(s+' is not there')}
      for(const n of document.querySelectorAll(box+' .pcr b')){if(n.getBoundingClientRect().width<60){o.push('a name has only '+Math.round(n.getBoundingClientRect().width));break}}
      return o})(%s)""" % json.dumps([box, must]))


def looking():
    """Look through this PC on a made-up drive: from the first start to the files in the library; the list of folders in Settings; stopped and closed in the middle."""
    b = Bench()
    b.write(sources=[])
    pc = b.root / "pc"
    for n, folder, ext in ((6, "Audio/doors", ".wav"), (30, "Audio/rain", ".wav"), (25, "Art/icons", ".png"), (4, "Models", ".fbx"), (9, "Windows", ".wav"), (3, "game/node_modules", ".png")):
        (pc / folder).mkdir(parents=True)
        for i in range(n):
            if ext == ".wav":
                tone(pc / folder / f"{Path(folder).name}_{i}.wav", 0.02, 200 + i)
            elif ext == ".png":
                pic(pc / folder / f"{Path(folder).name}_{i}.png", (i, 9, 9), (16, 16))
            else:
                (pc / folder / f"thing_{i}{ext}").write_bytes(b"x%d" % i)
    now, before = [], {k: v for k, v in b.everything().items() if k != str(b.settings)}
    done = watch(b, lambda: now[-1].hwnd if now else 0)
    there = lambda: {k: v for k, v in b.everything().items() if k != str(b.settings)}
    sources = lambda: [(s["name"], s["folder"]) for s in json.loads(b.settings.read_text("utf-8"))["sources"]]

    def drive(app):
        t = tools(app)
        js, key = t.js, t.key
        app.looker.roots = [str(pc)]
        see = lambda sel: js(f"(n=>!!n&&n.offsetParent!==null)(document.querySelector({json.dumps(sel)}))") is True
        found = lambda: js("[...document.querySelectorAll('.pcr')].map(r=>[r.querySelector('b').textContent,r.querySelector('.what').textContent,r.querySelector('.badge')?.textContent||'',r.classList.contains('on'),r.querySelector('.ck').disabled])")
        tick = lambda name: js(f"(()=>{{const r=[...document.querySelectorAll('.pcr')].find(r=>r.querySelector('b').textContent==={json.dumps(name)});if(r)r.click();return !!r}})()")
        ended = lambda end="done": wait(lambda: app.looker.state["end"] == end and js("document.getElementById('pcgo').textContent") == "Look again", 40)
        try:
            check("opens", app.ready.wait(40))
            js(SILENT)
            check("no sound can leave this window", "--mute-audio" in " ".join(map(str, app.shell.proc.args)) if os.environ.get("TESTS_SILENT") else True, app.shell.proc.args)
            check("the first start says what to do", wait(lambda: t.text("#empty b") == "No folders yet", 15) and js("[...document.querySelectorAll('#empty .btn')].map(x=>x.textContent).join('|')") == "Look through this PC|Add folder\u2026", t.text("#empty"))
            check("nothing was looked through by itself", app.looker.proc is None and not (b.data / "inventory.json").exists())
            t.click("#empty .btn", "Look through")
            check("one click opens the view and begins", wait(lambda: see("#pc") and not see("#rows"), 4) and wait(lambda: app.looker.proc is not None, 5))
            check("what it does and doesn't do is said at once", "only names, sizes and dates" in t.text("#pcbody") and "Nothing is opened, changed or sent" in t.text("#pcbody"), t.text("#pcbody"))
            check("it ends by itself", ended(), app.looker.state)
            check("the folders, summed up, the fullest first", found() == [["Audio", "36 sounds", "", False, False], ["Art", "25 icons", "", False, False], ["Models", "4 models", "", False, False]]
                  or [x[:2] for x in found()] == [["Audio", "36 sounds"], ["icons", "25 icons"], ["Models", "4 models"]], found())
            check("by drive and kind", js("[...document.querySelectorAll('.pctable th')].map(x=>x.textContent).join()") == "Drive,Sounds,Music,Icons,Pictures,Textures,Effects,Models,Other,Size"
                  and js("[...document.querySelectorAll('.pctable tbody tr:first-child td')].slice(1,9).map(x=>x.textContent).join()") == "36,0,25,0,0,0,4,0", t.text(".pctable"))
            check("what was left out, with examples", "Windows, programs and games" in t.text(".pcleft") and "2 folders" in t.text(".pcleft") and str(pc / "Windows") in t.text(".pcleft") and "USB sticks" in t.text(".pcleft"), t.text(".pcleft"))
            check("nothing came into the library by it", sources() == [] and there() == before)
            check("when it was", "M" in t.text("#pcwhen")[-2:], t.text("#pcwhen"))
            check("it fits", fits_in(t, "#pc", "#pcgo", "#pcclose", ".pcr") == [], fits_in(t, "#pc"))
            js("document.querySelector('.pclist [data-k=model]').click()")
            check("one kind only", [x[0] for x in found()] == ["Models"] and js("document.activeElement.dataset.k") == "model", found())
            js("document.querySelector('.pclist [data-k=\"\"]').click()")
            js("[...document.querySelectorAll('.pcr .iconbtn')][0].click()")
            check("shown in Explorer, not ticked by it", wait(lambda: str(pc / "Audio") in app.opened, 5) and not found()[0][3], app.opened)
            tick("Audio")
            check("a tick, and what it comes to", found()[0][3] and t.text("#pcmany span") == "1 folder, 36 files", t.text("#pcmany"))
            tick("Audio")
            check("and off again", not found()[0][3] and wait(lambda: not see("#pcmany"), 3))
            tick("Audio")
            tick("Models")
            t.click("#pcmany button", "Add to library")
            check("the ticked folders are on the list now", wait(lambda: sources() == [("Audio", str(pc / "Audio")), ("Models", str(pc / "Models"))], 8), sources())
            check("and scanned the usual way", wait(lambda: see("#rows") and app.scanner.state["end"] == "done" and t.count("#rows>*") == 40, 40), (app.scanner.state, t.count("#rows>*")))
            check("with licenses nobody states", all(r["grp"] == "unknown" for r in app.lib.find({})["rows"]))
            t.click("#look")
            check("the view opens with the last list, and looks at nothing", wait(lambda: see("#pc") and len(found()) == 3, 5) and not app.looker.state["on"], app.looker.state)
            check("what the library has is said", [(x[2], x[4]) for x in found()] == [("In your library", True), ("", False), ("In your library", True)], found())
            key("Escape")
            check("Esc goes back to the library", wait(lambda: see("#rows") and not see("#pc"), 3) and js("document.querySelector('#types .on').dataset.v") == "")
            t.click("#look")
            wait(lambda: see("#pc"), 3)
            key("k", ",ctrlKey:true")
            check("Ctrl+K goes to the search", wait(lambda: see("#rows"), 3) and js("document.activeElement.id") == "q")
            t.click("#look")
            wait(lambda: see("#pc"), 3)
            t.settings()
            check("Settings over it", not see("#pc"))
            key("Escape")
            check("and back to it", wait(lambda: see("#pc"), 3))
            js("document.querySelector('#types [data-v=sound]').click()")
            check("a type leads to the library", wait(lambda: see("#rows") and t.count("#rows>*") == 36, 8), t.count("#rows>*"))
            js("document.querySelector('#types [data-v=\"\"]').click()")

            # ---- the list of folders in Settings
            card = lambda: js("[...document.querySelectorAll('.card.folders .folder')].map(r=>r.textContent).join('|')")
            t.settings()
            check("the folders with their files", "Audio" in card() and "36 files" in card() and "4 files" in card() and str(pc / "Models") in card(), card())
            js("document.querySelector('.card.folders .folder .iconbtn').click()")
            wait(lambda: t.count(".dialog input") == 1, 4)
            js("document.querySelector('.dialog input').value='My sounds'")
            t.click(".dialog .btns button", "Save")
            check("another name", wait(lambda: sources()[0][0] == "My sounds", 5) and wait(lambda: "My sounds" in card(), 5), (sources(), card()))
            wait(lambda: t.count(".veil") == 0, 4)
            app.dialog = str(pc / "Audio" / "doors")
            t.click(".card.folders .btn", "Add folder")
            check("a folder inside one that is there is refused, with the reason", wait(lambda: "My sounds" in t.text(".toasts"), 5) and len(sources()) == 2, t.text(".toasts"))
            app.dialog = str(pc / "Art" / "icons")
            t.click(".card.folders .btn", "Add folder")
            check("added, and it offers the scan", wait(lambda: len(sources()) == 3 and "icons" in card(), 5) and wait(lambda: "Added icons. Scan now?" in t.text(".toasts"), 4), (sources(), t.text(".toasts")))
            js("[...document.querySelectorAll('.toast button')].find(x=>x.textContent==='Scan').click()")
            check("which runs", wait(lambda: see("#rows") and t.count("#rows>*") == 65, 40), t.count("#rows>*"))
            wait(lambda: app.scanner.state["end"] == "done" and t.text("#scan") == "Scan", 10)
            t.settings()
            js("[...document.querySelectorAll('.card.folders .folder')].find(r=>r.textContent.startsWith('Models')).querySelector('.btn:last-of-type').click()")
            check("Remove says that the files stay", wait(lambda: "The folder and its files stay where they are" in t.text(".dialog"), 4), t.text(".dialog"))
            time.sleep(0.5)
            t.click(".dialog .btns button", "Remove")
            check("off the list", wait(lambda: [s[0] for s in sources()] == ["My sounds", "icons"], 5), sources())
            check("every file is where it was", there() == before)
            wait(lambda: t.count(".veil") == 0, 4)
            b.settings.write_text("{ oops", encoding="utf-8")
            js("window.dispatchEvent(new Event('focus'))")
            off = lambda: js("[...document.querySelectorAll('.card.folders .folder .btn,.card.folders .foldbtns .btn:first-child')].map(x=>x.getAttribute('aria-disabled')==='true'&&x.title.length>20)")
            check("with a mistake in the file the buttons are off and say why", wait(lambda: off() and all(off()), 6), (off(), card()))
            b.write(sources=[{"id": "audio", "name": "Audio", "folder": str(pc / "Audio")}])
            js("window.dispatchEvent(new Event('focus'))")
            check("and on again once it is right", wait(lambda: off() == [False, False], 6), off())
            check("the folders fit", fits_in(t, ".setgrid") == [], fits_in(t, ".setgrid"))
            t.back()

            # ---- a small window
            js("document.getElementById('look').click()")
            wait(lambda: see("#pc"), 3)
            for w, h in ((1000, 700), (800, 500)):
                u.SetWindowPos(W.HWND(app.hwnd), None, 0, 0, w, h, 0x0016)
                time.sleep(0.8)
                check(f"it fits at {w} by {h}", fits_in(t, "#pc", "#pcgo", "#pcclose", ".pcr") == [], fits_in(t, "#pc"))

            # ---- stopped in the middle: Windows' own folder is large enough on every PC, and only its names are read
            app.looker.roots = [os.environ["SystemRoot"]]
            js("document.getElementById('pcgo').click()")
            check("progress is shown", wait(lambda: app.looker.state["files"] > 2000 and "files seen" in t.text("#pctext"), 30), (app.looker.state, t.text("#pctext")))
            check("and what was found so far, by kind", js("[...document.querySelectorAll('.pcnows small')].map(x=>x.textContent).join()") == "Sounds,Music,Icons,Pictures,Textures,Effects,Models" and wait(lambda: js("[...document.querySelectorAll('.pcnows b')].some(x=>x.textContent!=='0')"), 30), t.text(".pcnow"))
            quick = time.monotonic()
            js("document.getElementById('pcgo').click()")
            check("Stop ends it soon", ended("stopped") and time.monotonic() - quick < 5, (time.monotonic() - quick, app.looker.state))
            check("what was found so far stays, and it says so", "stopped before the end" in t.text("#pcbody") and json.loads((b.data / "inventory.json").read_text("utf-8"))["stopped"] is True, t.text("#pcbody")[:300])
            check("no script errors", js("window.errs") == [], js("window.errs"))
            js("document.getElementById('pcgo').click()")
            check("again", wait(lambda: app.looker.state["on"] and app.looker.state["files"] > 2000, 30), app.looker.state)
        except Exception as e:
            check("the check itself", False, repr(e))
        finally:
            t.js("setTimeout(()=>document.getElementById('wclose').click(),100);1")
            wait(lambda: not u.IsWindow(W.HWND(app.hwnd)), 20)
            went.append(time.monotonic())
    went = []
    try:
        now.append(fw.App(b.settings, b.data, hidden=True))
        app = now[-1]
        finish0, own = app.finish, []

        def finish(*a):
            t0 = time.monotonic()
            r = finish0(*a)
            own.append(time.monotonic() - t0)
            return r
        app.finish = finish
        app.run(drive)
        print(f"      closed during an inventory: Foley's own part {sum(own):.1f} s, everything {time.monotonic() - went[0]:.1f} s, laps {getattr(app.shell, 'laps', None)}", flush=True)
        check("an inventory ends with the window, Foley's own part within 4 s", app.looker.proc.poll() is not None and sum(own) < 4, own)
        log = b.data / "app.log"
        check("nothing in the log", not log.exists(), log.read_text("utf-8")[-1500:] if log.exists() else "")
    finally:
        done.set()
        b.clean()
    return end()


def wording():
    """Licenses in plain sentences, the panel after a new search, "Play as I go" by the player, stars and collections, small windows."""
    b = Bench()
    lic = b.sounds / "lic"
    rows = [("nc", "https://creativecommons.org/licenses/by-nc/4.0/"), ("ncsa", "https://creativecommons.org/licenses/by-nc-sa/4.0/"), ("nd", "https://creativecommons.org/licenses/by-nd/4.0/"),
            ("by", "https://creativecommons.org/licenses/by/4.0/"), ("limited", "Personal use only"), ("mine", "own"), ("none", ""), ("sonniss", "Sonniss GDC bundle")]
    for n, _ in rows:
        tone(lic / f"{n}.wav", 0.3, 300 + len(n))
    with open(lic / "_manifest.csv", "w", newline="", encoding="utf-8") as f:
        f.write("id,file,name,username,license,url,tags\n" + "".join(f"{i},{n}.wav,lic {n},Ann,{x},,\n" for i, (n, x) in enumerate(rows)))
    b.scan()
    now = []
    done = watch(b, lambda: now[-1].hwnd if now else 0)

    def drive(app):
        t = tools(app)
        js, key = t.js, t.key
        try:
            check("opens", app.ready.wait(40) and wait(lambda: t.count("#rows>*") == 18, 15), t.count("#rows>*"))
            js(SILENT)
            SELL, SAME, CREDIT = "Not for anything that earns money. A game that sells something counts.", "What you make from it has to carry the same license.", "Give credit."
            for name, want, never in (("nc", [SELL, CREDIT], [SAME]), ("ncsa", [SELL, SAME, CREDIT], []), ("nd", ["Use it only as it is, without changes.", CREDIT], [SELL]), ("by", ["Free to use when you give credit."], [SELL, SAME]),
                                      ("limited", ["Its license limits what you may do. Read it first."], [CREDIT]), ("mine", ["Your own work."], [CREDIT]), ("sonniss", ["Free to use. Its terms are in the file named below."], ["no credit"])):
                t.row("lic " + name + "") if name != "nc" else js("[...document.querySelectorAll('#rows>*')].find(r=>r.querySelector('b').textContent==='lic nc').click()")
                check(f"said plainly: {name}", wait(lambda: t.text("#side h2") == "lic " + name, 8) and all(x in t.text("#side") for x in [*want, "Foley doesn\u2019t check it."]) and not any(x in t.text("#side") for x in never), t.text("#side"))
            js("[...document.querySelectorAll('#rows>*')].find(r=>r.querySelector('b').textContent==='lic none').click()")
            check("none stated stays unknown", wait(lambda: t.text("#side h2") == "lic none", 8) and "Foley doesn\u2019t check it." not in t.text("#side"), t.text("#side"))
            check("the word in the list", js("[...document.querySelectorAll('#rows>*')].filter(r=>r.querySelector('.lic').textContent==='Not for sale').map(r=>r.querySelector('b').textContent).sort().join()") == "lic nc,lic ncsa")
            t.row("lic by")
            wait(lambda: t.text("#side h2") == "lic by", 8)
            check("the file that says so: its name only, its place as a tooltip", js("(b=>[b.textContent,b.title.includes('_manifest.csv')&&b.title.length>b.textContent.length||b.title].join())(document.querySelector('#side .from .textbtn'))") in ("_manifest.csv,true", "_manifest.csv,_manifest.csv"), t.text("#side .from"))
            js("document.querySelector('#side .from .textbtn').click()")
            check("a click shows it in Explorer", wait(lambda: str(lic / "_manifest.csv") in app.opened, 5), app.opened)
            for n in ("lic ncsa", "lic by"):
                t.row(n, ",ctrlKey:true")
            t.click("#many button", "Send")
            wait(lambda: t.count(".dialog .drop") == 1, 8)
            t.click(".dialog .drop")
            t.pick("Game Two")
            check("the send dialog says it, and blocks nothing", wait(lambda: "1 file may not be used in something that earns money." in t.text(".plan"), 8) and js("document.querySelector('.veil:not(.leaving) .btns .primary').disabled") is False, t.text(".plan"))
            time.sleep(0.5)
            t.click(".dialog button", "Cancel")
            wait(lambda: t.count(".veil") == 0, 4)
            t.click("#many button", "Clear")

            # ---- the panel after a new search
            t.row("loose")
            wait(lambda: t.text("#side h2") == "loose", 8)
            t.typed("heavy")
            check("a file that is not in the list leaves the panel", wait(lambda: "Pick a file to see it here." in t.text("#side"), 8), t.text("#side"))
            t.typed("loose")
            wait(lambda: t.names() == ["loose"], 8)
            t.row("loose")
            wait(lambda: t.text("#side h2") == "loose", 8)
            js("document.getElementById('rows').focus()")
            key(" ")
            wait(lambda: t.playing() == "loose", 25)
            t.typed("heavy")
            check("one that plays stays, with a word", wait(lambda: "Not in the list now." in t.text("#side"), 8) and t.text("#side h2") == "loose", t.text("#side"))
            js("window.au.fake=false;window.au.dispatchEvent(new Event('pause'));window.au.dispatchEvent(new Event('ended'));1")
            check("and goes when it has ended", wait(lambda: "Pick a file to see it here." in t.text("#side"), 5), t.text("#side"))
            t.typed("")
            wait(lambda: t.count("#rows>*") == 18, 8)

            # ---- play as I go
            t.row("loose")
            wait(lambda: t.count("#side .asigo") == 1, 8)
            check("the button says what it does", js("document.querySelector('#side .asigo').title") == "A sound plays as soon as you pick it" and js("document.querySelector('#side .again').title") == "Repeat (Ctrl + Shift + L)")
            n = t.plays()
            js("document.querySelector('#side .asigo').click()")
            check("on, and kept", wait(lambda: (app._read("window-settings.json").get("listen") or {}).get("follow") is True, 5) and js("document.querySelector('#side .asigo').getAttribute('aria-pressed')") == "true" and t.plays() == n)
            t.row("Heavy")
            check("the next one plays by itself", wait(lambda: t.playing() == "Heavy slam", 25), t.playing())
            t.settings()
            check("Settings shows the same", js("document.querySelector('.setgrid .switch[aria-label=\"Play as I go\"]').getAttribute('aria-checked')") == "true")
            t.switch()
            t.back()
            check("and switches the button too", wait(lambda: js("document.querySelector('#side .asigo').getAttribute('aria-pressed')") == "false", 4))
            js("document.getElementById('rows').focus()")
            key(" ")

            # ---- stars, collections, empty places
            js("document.querySelector('#pills [data-p=stars]').click()")
            check("no stars yet", wait(lambda: t.text("#empty b") == "No stars yet" and js("document.querySelector('#pills [data-p=stars]').getAttribute('aria-pressed')") == "true", 8), t.text("#empty"))
            js("document.querySelector('#pills [data-p=stars]').click()")
            wait(lambda: t.count("#rows>*") == 18, 8)
            js("document.querySelector('#rows .st').click()")
            wait(lambda: len(t.stars()) == 1, 5)
            js("document.querySelector('#pills [data-p=stars]').click()")
            check("one click shows the starred", wait(lambda: t.count("#rows>*") == 1, 8), t.count("#rows>*"))
            t.click("#pills .pill", "Collection")
            check("the stars are not in the menu of collections", wait(lambda: "New collection" in t.menu(), 4) and "Star" not in t.menu(), t.menu())
            t.shut()
            js("document.querySelector('#pills [data-p=stars]').click()")
            wait(lambda: t.count("#rows>*") == 18, 8)
            app.lib.coll_new("Mine", [r["id"] for r in app.lib.find({"text": "loose"})["rows"]])
            js("window.dispatchEvent(new Event('focus'));1")
            time.sleep(0.5)
            t.click("#pills .pill", "Collection")
            t.pick("Mine")
            wait(lambda: t.count("#rows>*") == 1, 8)
            js("document.querySelector('#pills [data-p=more]').click()")
            check("the dots beside it: rename and delete", wait(lambda: t.menu() == "Rename\u2026|Delete\u2026", 4), t.menu())
            t.pick("Rename")
            wait(lambda: t.count(".dialog input") == 1, 4)
            js("document.querySelector('.dialog input').value='Ours'")
            t.click(".dialog .btns button", "Rename")
            check("renamed", wait(lambda: "Ours" in t.text("#pills [data-p=coll]"), 6), t.text("#pills"))
            wait(lambda: t.count(".veil") == 0, 4)
            js("document.querySelector('#types [data-v=model]').click()")
            check("filters that leave nothing say so", wait(lambda: t.text("#empty b") == "Nothing matches these filters." and t.text("#empty .btn") == "Clear filters", 8), t.text("#empty"))
            js("document.querySelector('#empty .btn').click()")
            check("and go with one click", wait(lambda: t.count("#rows>*") == 3 and t.count("#pills .pill.on") == 0, 8), t.count("#rows>*"))
            js("document.querySelector('#types [data-v=other]').click()")
            check("an empty type says which", wait(lambda: t.text("#empty b") == "No other files in your library.", 8), t.text("#empty"))
            js("document.querySelector('#types [data-v=\"\"]').click()")
            wait(lambda: t.count("#rows>*") == 18, 8)
            t.right("Old door")
            t.pick("Open this folder here")
            check("the folder of a file, from its menu", wait(lambda: t.names() == ["Heavy slam", "Old door creak <img src=x onerror=window.pwned=1>"], 8), t.names())
            t.click("#pills .pill", "Clear")
            wait(lambda: t.count("#rows>*") == 18, 8)
            keys = js("Suite.keyList().flatMap(([g,l])=>l.map(x=>x[1]))")
            check("the list of keys names the search once, and Repeat", keys.count("Search") == 1 and "Repeat" in keys, keys)

            # ---- small windows
            t.row("loose")
            t.row("loose", ",ctrlKey:true")
            for w, h in ((1000, 760), (1400, 600), (800, 500)):
                u.SetWindowPos(W.HWND(app.hwnd), None, 0, 0, w, h, 0x0016)
                time.sleep(0.8)
                one = js("(()=>{const l=[...document.querySelectorAll('#pills>*')].map(n=>n.getBoundingClientRect());return Math.max(...l.map(r=>r.top))-Math.min(...l.map(r=>r.top))})()")
                check(f"{w} by {h}: the filters stand in one row", one < 8, one)
                bar = js("(b=>[Math.round(b.height),b.width])(document.getElementById('many').getBoundingClientRect())")
                check("the bar of chosen files is one row", bar[0] < 60, bar)
                if w == 800:
                    js("(p=>{p.scrollLeft=0;p.dispatchEvent(new WheelEvent('wheel',{deltaY:120,bubbles:true,cancelable:true}))})(document.getElementById('pills'));1")
                    check("filters with no room fade at the end, and the wheel moves them", wait(lambda: js("(p=>p.scrollLeft>50&&p.classList.contains('goleft')&&p.offsetHeight===p.clientHeight)(document.getElementById('pills'))") is True, 3), js("[document.getElementById('pills').className,document.getElementById('pills').scrollLeft]"))
                check("and the bar of chosen files has its own place", js("document.getElementById('many').getBoundingClientRect().top>=document.getElementById('results').getBoundingClientRect().bottom-1&&[...document.querySelectorAll('#many>*')].every(n=>n.getBoundingClientRect().right<=document.querySelector('.left').getBoundingClientRect().right+1)") is True and fits_in(t, ".lib", "#scan", "#look") == [], fits_in(t, ".lib"))
            check("no script errors", js("window.errs") == [], js("window.errs"))
        except Exception as e:
            check("the check itself", False, repr(e))
        finally:
            js("setTimeout(()=>document.getElementById('wclose').click(),100);1")
    try:
        now.append(fw.App(b.settings, b.data, hidden=True))
        now[-1].run(drive)
        log = b.data / "app.log"
        check("nothing in the log", not log.exists(), log.read_text("utf-8")[-1500:] if log.exists() else "")
    finally:
        done.set()
        b.clean()
    return end()


if __name__ == "__main__":
    sys.exit({"place": place, "closing": closing, "listening": listening, "leaving": leaving, "notes": notes, "long": long, "looking": looking, "wording": wording}[sys.argv[1]]() if len(sys.argv) > 1 else main())
