"""The real window, hidden (cloaked, never active, no taskbar button) on made-up games; what it would open is only recorded.
Run: python tests/window_check.py [place|places|closing|kit] (about a minute). One line per check, ends with 1 if one failed."""
import ctypes
import json
import os
import subprocess
import sys
import threading
import time
from ctypes import wintypes as W
from pathlib import Path

from common import HERE, Bench, game, wait
from marquee import window as mw

u = ctypes.WinDLL("user32")
bad, last = [], [""]
LINK = "roblox-studio:1+launchmode:edit+task:EditPlace+placeId:111222333444555+universeId:7770001"


def check(name, ok, more=""):
    last[0] = name
    print(("ok    " if ok else "FAIL  ") + name + (f"  {more}" if more != "" and not ok else ""), flush=True)
    if not ok:
        bad.append(name)


def monitor(h):
    class Info(ctypes.Structure):
        _fields_ = [("size", W.DWORD), ("all", W.RECT), ("work", W.RECT), ("flags", W.DWORD)]
    mi = Info(size=ctypes.sizeof(Info))
    u.MonitorFromWindow.restype = W.HMONITOR
    u.GetMonitorInfoW(W.HMONITOR(u.MonitorFromWindow(W.HWND(h), 2)), ctypes.byref(mi))
    return mi.all


def main():
    b = Bench().usual()
    me = mw.Window(b.write(), b.data, hidden=True, control_kw=b.seams())

    def drive(me):
        js = me.shell.js
        text = lambda sel: js(f"(document.querySelector({json.dumps(sel)})||{{}}).textContent") or ""
        names = lambda: js("[...document.querySelectorAll('.card:not([hidden]) h2')].map(n=>n.textContent).join()")
        click = lambda sel, label="": js(f"(()=>{{const n=[...document.querySelectorAll({json.dumps(sel)})].find(x=>!{json.dumps(label)}"
                                         f"||x.textContent==={json.dumps(label)});if(!n)return false;n.click();return true}})()")
        key = lambda k, **m: js("document.dispatchEvent(new KeyboardEvent('keydown'," + json.dumps({"key": k, **m}) + "))")
        put = lambda sel, v, ev="input": js(f"(()=>{{const n=document.querySelector({json.dumps(sel)});n.value={json.dumps(v)};n.dispatchEvent(new Event('{ev}'))}})()")
        rims = lambda: js("document.querySelectorAll('.rim').length")
        has = lambda c: js(f"document.body.classList.contains('{c}')") is True
        seen = lambda sel: js(f"!document.querySelector({json.dumps(sel)}).hidden") is True
        try:
            check("window opens", me.ready.wait(40))
            check("reads the notes by itself", wait(lambda: text(".card[data-id=alpha] .badge") == "Live"), text(".card[data-id=alpha]"))
            check("newest first (Gamma states no date, its file is from today)", names() == "Gamma,Alpha,Beta", names())
            check("title is the typed name", text("#wtitle") == "Checkpoint test")
            card = text(".card[data-id=alpha]")
            check("card says what's next, from where and when", "Fix the Duck* pond" in card and "HANDOFF.md, 2026-11-19" in card and "Updated 2026-11-20" in card, card)
            check("unknown is said on the card", "don't say" in text(".card[data-id=gamma] .warn") and "don't name a next step" in text(".card[data-id=gamma] .nx"))
            check("new folder strip", seen("#newf") and "newone" in text("#newf"))
            click("#newf button", "newone")
            check("opens the new folder", wait(lambda: b.folders == [b.root / "newone"], 5))
            check("not to be seen, tool window, not active", u.GetWindowLongW(W.HWND(me.hwnd), -20) & 0x08000080 == 0x08000080)

            click("#filter button", "Paused1")
            check("filter by status", names() == "Beta", names())
            click("#filter button", "All3")
            put("#q", "444556")
            check("search finds a place id", names() == "Alpha" and text("#count") == "1 of 3", names())
            put("#q", "reeds")
            check("search finds a next step", names() == "Alpha", names())
            put("#q", "")
            put("#sort", "name", "change")
            check("sort by name, and it is kept", names() == "Alpha,Beta,Gamma" and wait(lambda: me._read("settings.json").get("sort") == "name", 5), names())
            click(".card[data-id=gamma] .pin")
            check("a pinned game comes first", wait(lambda: names() == "Gamma,Alpha,Beta", 8), names())
            click(".card[data-id=alpha] .btn", "Studio")
            check("Studio button makes the exact link", wait(lambda: b.links == [LINK], 5), b.links)
            check("and says so", wait(lambda: "Opening Pond" in text(".toast"), 5), text(".toast"))
            off = js("(()=>{const r=document.querySelector('.wlogo').getBoundingClientRect(),b=document.querySelector('.tbar');"
                     "return [Math.abs(r.left+r.width/2-innerWidth/2),b.offsetHeight,r.top,b.offsetHeight-r.bottom]})()")
            check("logo centred in a 42px bar", off[0] <= 1 and off[1] == 42 and min(off[2:]) >= 0, off)
            check("no version number in the window", js(r"!/\bv?\d+\.\d+\.\d+\b/.test(document.querySelector('header').textContent) && !/\bv\d+\.\d+/.test(document.body.innerText)") is True)

            put("#q", "alp")
            key("Enter")
            check("search and Enter open the game", wait(lambda: seen("#v-game") and text("#v-game h1") == "Alpha", 8))
            left = text("#g-left")
            check("details: next, problems, where it stands", all(t in left for t in ("Then the reeds.", "The pond leaks.", "Make ducks", "The notes say Live")), left)
            check("text stays text", js("window.pwned===undefined && !document.querySelector('main img')") is True)
            rest = text("#g-rest")
            check("places with ids, notes, folder", all(t in rest for t in ("111222333444555", "start place", "Lab", "not in the notes", str(b.root / "alpha"))), rest)
            click("#g-rest .btn", "Open folder")
            check("folder button", wait(lambda: b.folders[-1:] == [b.root / "alpha"], 5))
            click("#g-left .link")
            check("the source opens at its line", wait(lambda: seen("#v-file") and "Next steps" in text(".doc .at"), 8), text(".doc .at"))
            check("the whole file is there", "The pond leaks." in text(".doc") and js("document.querySelectorAll('.doc div').length") == 9)
            key("Escape")
            check("Escape goes back to the game", seen("#v-game") and not seen("#v-file"))
            put("#my-next", "Sleep on it <b>")
            put("#my-status", "paused", "change")
            check("own entries are saved while typing", wait(lambda: me.control.mine.of("alpha").get("next", {}).get("v") == "Sleep on it <b>"
                  and me.control.mine.of("alpha")["status"]["v"] == "paused", 8), me.control.mine.of("alpha"))
            check("and win at once", wait(lambda: text("#g-top .badge") == "Paused" and "Set by you" in text("#g-left") and "Fix the Duck" in text("#g-left"), 8), text("#g-top"))
            js("document.getElementById('my-note').focus()")
            put("#my-note", "half a thou")
            b.note("alpha/HANDOFF.md", "# Handoff, 2026-11-21\n## Next steps\n- Something new.\n" + "x\n" * 60)
            check("a changed note shows while he types", wait(lambda: "Something new." in text("#g-left"), 12)
                  and js("document.getElementById('my-note').value") == "half a thou")
            key("Escape")
            key("Escape")
            check("back to all games", wait(lambda: seen("#v-all") and "Sleep on it <b>" in text(".card[data-id=alpha]"), 8))
            check("the note was saved on the way", wait(lambda: me.control.mine.of("alpha").get("note", {}).get("v") == "half a thou", 5))
            put("#q", "")

            n = me.refused
            send = lambda ms: js("window.no=0;for(const [n,a] of " + ms + ")window.pywebview.api[n](...a).catch(()=>window.no++)")
            send("""[['mq_do',['alpha','studio',5]],['mq_do',['alpha','run','x']],['mq_save',['alpha',{places:'1'}]],['mq_file',['alpha','x']],
                ['mq_list',[{x:1}]],['mq_state',[null]],['mq_do',[]]]""")
            check("odd messages refused", wait(lambda: me.refused == n + 7 and js("window.no") == 7, 6), f"{me.refused - n} of 7")
            check("only the named messages are there", js("Object.keys(window.pywebview.api).sort().join()") == ",".join(sorted(
                ["mq_list", "mq_state", "mq_game", "mq_file", "mq_do", "mq_save", "mq_set", "win_state", "win_frame", "win_theme", "win_motion",
                 "win_min", "win_zoom", "win_fullscreen", "win_close", "win_drag"])), js("Object.keys(window.pywebview.api).join()"))
            check("no way to the program from the page", js("[typeof require,typeof process,typeof module,typeof window.chrome?.webview].join()") == "undefined,undefined,undefined,undefined")
            js("window.pywebview.api.mq_save('alpha',{note:'x'.repeat(41000)}).catch(e=>{window.long=String(e)});1")
            check("a message that is too long is refused", wait(lambda: "too long" in (js("window.long") or ""), 6))
            got = js("window.pywebview.api.mq_file('alpha','../data/mine.json',0).then(r=>{window.got=JSON.stringify(r)});1")
            check("no file outside the list", wait(lambda: "isn't on this game's list" in (js("window.got") or ""), 6), got)
            js("window.here=1")
            for go in ("location.href='https://example.com/'", "window.open('https://example.com/')", f"location.href='{LINK}'"):
                before = len(me.blocked)
                js(go)
                check("blocked: " + go[:44], wait(lambda: len(me.blocked) > before, 6))
            js("location.href='file:///C:/Windows/win.ini'")
            time.sleep(1)
            check("page still there", js("window.here") == 1 and text("h1") == "Games")
            check("no network", js("fetch('https://example.com/').then(()=>{window.net=1},()=>{window.net=2});1") == 1
                  and wait(lambda: js("window.net") == 2, 6))
            n = me.refused
            send("""[['win_theme',['blue']],['win_theme',[]],['win_motion',[1]],['win_motion',['true']],
                ['win_frame',[1,2]],['win_frame',[1,-2,true]],['win_frame',[1.5,2,true]],['win_frame',[1,2,0]],
                ['win_drag',['s']],['win_fullscreen',[true]],['mq_set',['theme','light']],['mq_set',['reduce_motion',true]],['mq_list',[1]]]""")
            check("odd window messages refused", wait(lambda: me.refused == n + 13, 6) and me.theme == "dark", f"{me.refused - n} of 13")

            time.sleep(0.6)
            check("the page may move things", js("Suite.still()") is False)
            js("window.tile=document.querySelector('.card[data-id=alpha]')")
            click("#filter button", "Paused2")
            check("a filter lets the cards slide", js("document.querySelectorAll('#filter button.on').length") == 1 and names() == "Alpha,Beta", names())
            click("#filter button", "All3")
            check("and a card stays the same element", js("window.tile===document.querySelector('.card[data-id=alpha]')") is True)
            wait(lambda: rims() == 0, 3)
            click("#gear")
            check("Settings opens", rims() > 0 and js("document.getElementById('grid').offsetParent===null") is True)
            check("Settings is there, nothing left moving", wait(lambda: rims() == 0, 3)
                  and js("[...document.querySelectorAll('.setgrid h3')].map(n=>n.textContent).join()") == "Look,Games list,Keys",
                  js("[...document.querySelectorAll('.setgrid h3')].map(n=>n.textContent).join()"))
            click(".setgrid .btn", "Edit")
            check("the list opens as text", wait(lambda: b.texts == [me.reg.path], 5))
            click(".setgrid .seg [data-v=light]")
            check("theme is kept", wait(lambda: me._read("settings.json").get("theme") == "light", 5) and js("document.documentElement.className") == "light")
            click(".setgrid .switch")
            check("reduce motion is kept, the sorting too", wait(lambda: me._read("settings.json") == {"theme": "light", "reduce_motion": True, "sort": "name"}, 5)
                  and js("document.documentElement.classList.contains('oa-reduced') && Suite.still()") is True, me._read("settings.json"))
            check("the next start draws it right at once", me.page().split('class="')[1].startswith('light oa-reduced"'))
            wait(lambda: rims() == 0, 3)
            js("document.body.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))")
            check("Esc closes Settings, at once", rims() == 0 and js("document.getElementById('grid').offsetParent!==null") is True)
            click("#gear")
            click(".setgrid .switch")
            js("document.dispatchEvent(new KeyboardEvent('keydown',{key:'k',ctrlKey:true}))")
            check("Ctrl K leaves Settings for the search", wait(lambda: js("document.activeElement.id==='q' && document.getElementById('grid').offsetParent!==null") is True, 3)
                  and wait(lambda: me._read("settings.json").get("reduce_motion") is False, 5))
            js("document.activeElement.blur()")
            wait(lambda: rims() == 0, 3)
            r = W.RECT()
            u.GetWindowRect(W.HWND(me.hwnd), ctypes.byref(r))
            size = (r.right - r.left, r.bottom - r.top)
            for want in (1, 0):
                click("#wzoom")
                check("maximize" if want else "restore", wait(lambda: bool(u.IsZoomed(W.HWND(me.hwnd))) == bool(want), 6))
                wait(lambda: js("document.body.classList.contains('maxed')") is bool(want), 5)
                time.sleep(0.5)
            u.GetWindowRect(W.HWND(me.hwnd), ctypes.byref(r))
            check("same size after restore", (r.right - r.left, r.bottom - r.top) == size, f"{size} {r.right-r.left}x{r.bottom-r.top}")

            def rect():
                u.GetWindowRect(W.HWND(me.hwnd), ctypes.byref(r))
                return [r.left, r.top, r.right, r.bottom]
            screen = lambda: (lambda m: [m.left, m.top, m.right, m.bottom])(monitor(me.hwnd))
            shown = lambda: wait(lambda: not me.full.hidden, 6)
            time.sleep(0.6)
            key("Escape")  # the marked card first: Esc leaves full screen only when nothing else is left for it
            for big in (False, True):  # from the usual size, then from maximized
                if big:
                    click("#wzoom")
                    wait(lambda: bool(u.IsZoomed(W.HWND(me.hwnd))) and has("maxed"), 6)
                    shown()
                    time.sleep(0.5)
                was, name = rect(), "maximized" if big else "usual size"
                me.full.log.clear()
                click("#wfull")
                check(f"full screen from {name}", wait(lambda: me.full.on and rect() == screen() and has("fs"), 6) and shown(), rect())
                time.sleep(0.3)
                me.save_place()
                check("the place kept is the one from before", me._read("window.json")["max"] is big)
                js("document.body.dispatchEvent(new KeyboardEvent('keydown',{key:'%s',bubbles:true,cancelable:true}))" % ("F11" if big else "Escape"))
                check("F11 leaves it" if big else "Esc leaves it", wait(lambda: not me.full.on and not has("fs"), 6) and shown() and rect() == was, f"{was} {rect()}")
                check("still maximized after it" if big else "not maximized", bool(u.IsZoomed(W.HWND(me.hwnd))) is big)
                time.sleep(0.5)
                why = [e["why"] for e in me.full.log if e["ev"] == "reveal"]
                check("both switches were shown by the page or the morph, not by the clock", len(why) == 2 and "timeout" not in why, list(me.full.log))
            click("#wzoom")
            wait(lambda: not u.IsZoomed(W.HWND(me.hwnd)) and not has("maxed"), 6)
            shown()
            time.sleep(0.5)

            code = (f"import sys;sys.path.insert(0,{str(HERE.parent)!r});from marquee import window as w;from pathlib import Path;"
                    f"h=w.Window(Path({str(me.reg.path)!r}),Path({str(b.data)!r}),hidden=True);h.app_id={me.app_id!r};print(h.run())")
            out = subprocess.run([sys.executable, "-B", "-c", code], capture_output=True, text=True, timeout=30, creationflags=0x08000000)
            check("a second start shows the first and ends", out.stdout.strip() == "0" and wait(lambda: me.brought == 1, 5), out.stderr)
            js("window.old=1")
            me.redraw()
            check("page comes back after a crash", wait(lambda: js("window.old===undefined && document.querySelectorAll('.card').length") == 3, 15))
            me.reg.path.write_text("{ oops")
            check("a broken list is said, cards stay", wait(lambda: "typing mistake" in text("#banner") and seen("#bfix"), 12) and js("document.querySelectorAll('.card').length") == 3)
            b.write()
            check("and mended, the message goes", wait(lambda: not seen("#banner"), 12))
            check("Studio was asked once in all this", b.links == [LINK], b.links)
            click(".card[data-id=beta] .btn", "Details")
            wait(lambda: text("#v-game h1") == "Beta", 8)
            put("#my-note", "typed just before closing")
        except Exception as e:
            check("the check itself", False, repr(e))
        finally:
            js("setTimeout(()=>document.getElementById('wclose').click(),200);1")
            closed = wait(lambda: not u.IsWindow(W.HWND(me.hwnd)), 20)
            check("closes from its own button", closed)
            if not closed:
                me.shell.kill()
            check("what was typed just before is saved", me.control.mine.of("beta").get("note", {}).get("v") == "typed just before closing", me.control.mine.of("beta"))

    done = threading.Event()

    def watch():
        while not done.wait(0.1):
            if me.hwnd and u.GetForegroundWindow() == me.hwnd:
                print("FAIL  took the focus, stopped at once after:", last[0], flush=True)
                b.clean()
                os._exit(1)
    threading.Thread(target=watch, daemon=True).start()
    try:
        check("ends cleanly", me.run(drive) == 0)
        done.set()
        check("the reader has ended", not me.control.thread.is_alive())
        log = b.data / "app.log"
        check("nothing in the log", not log.exists(), log.read_text() if log.exists() else "")
    finally:
        done.set()
        b.clean()
    return end()


def place():
    """Closed maximized, opens maximized, and restoring gives back the place it had before."""
    b = Bench().usual()
    rect = [120, 90, 920, 740]
    (b.data / "window.json").write_text(json.dumps({"rect": rect, "max": True}))
    me = mw.Window(b.write(), b.data, hidden=True, control_kw=b.seams())

    def drive(me):
        up, h = me.ready.wait(40), W.HWND(me.hwnd)
        try:
            check("opens maximized", up and wait(lambda: u.IsZoomed(h), 5))
            me.shell.js("setTimeout(()=>document.getElementById('wzoom').click(),200);1")
            r = W.RECT()
            wait(lambda: not u.IsZoomed(h), 8)
            time.sleep(0.5)
            u.GetWindowRect(h, ctypes.byref(r))
            check("restores to the old place", [r.left, r.top, r.right, r.bottom] == rect, str([r.left, r.top, r.right, r.bottom]))
            me.shell.js("setTimeout(()=>document.getElementById('wzoom').click(),200);1")
            check("maximizes again", wait(lambda: u.IsZoomed(h), 8))
            check("never took the focus", u.GetForegroundWindow() != me.hwnd)
        finally:
            me.shell.js("document.getElementById('wclose').click()")
    try:
        me.run(drive)
        check("saved maximized with the old place", me._read("window.json") == {"rect": rect, "max": True}, str(me._read("window.json")))
        me_before, me = me, mw.Window(b.write(), b.data, hidden=True, control_kw=b.seams())
        t = []

        def die(me):
            me.ready.wait(40)
            me.shell.proc.kill()
            t.append(time.time())
        lost, noticed = me.window_lost, []
        me.window_lost = lambda why: (noticed.append(time.time()), lost(why))
        check("a usual close is no fault", me_before.lost == "", me_before.lost)
        said, other = [], mw.Window(b.write(), b.data, hidden=True, control_kw=b.seams())
        other.app_id = me.app_id

        def box():  # stands in for the box "stopped working"
            said.append((me.mutex, me.shell.proc.poll() is not None, me.control.thread.is_alive(), other.first()))
        me.say_lost = box
        code = me.run(die)  # returns once a reading that is under way is finished, as after a normal close
        took = noticed[0] - t[0] if noticed else 99
        check("the app notices at once when its window's program dies, and ends", code == 0 and took < 4, f"code {code}, {took:.1f} s")
        check("the box comes once, when everything has ended and a new start gets the lock", said == [(None, True, False, True)], said)
        if other.mutex:
            mw._k.CloseHandle(other.mutex)
        check("the reason is in the log", "the window is gone" in (b.data / "app.log").read_text())
    finally:
        b.clean()
    return end()


def places():
    """The place he had last, the search for a place, copying, the right-click menu and the two Roblox pages. What would be
    opened is recorded, and the clipboard is a stand-in: the real one is never touched."""
    b = Bench().usual()
    b.games[1].update(universe=7770002, places=[{"id": 500000000000 + i, "name": n, "start": i == 0} for i, n in enumerate(["Arena", *(f"Map {k}" for k in range(1, 9)), "Map 10"])])
    b.games[1]["places"][9]["universe"] = 7770003
    b.games[1]["folders"] = ["beta", "alpha"]
    b.games += [game(f"more{i}", "gamma") for i in range(9)]  # enough to scroll
    studio = lambda p, u: f"roblox-studio:1+launchmode:edit+task:EditPlace+placeId:{p}+universeId:{u}"
    POND, LAB = studio(111222333444555, 7770001), studio(111222333444556, 7770001)
    HUB, PAGE = "https://create.roblox.com/dashboard/creations/experiences/%s/overview", "https://www.roblox.com/games/%s"

    def run(steps):
        me = mw.Window(b.write(), b.data, hidden=True, control_kw=b.seams())

        def drive(me):
            js = me.shell.js
            try:
                check("window opens", me.ready.wait(40) and wait(lambda: js("!!document.querySelector('.card[data-id=alpha]')"), 10))
                js("Object.defineProperty(navigator,'clipboard',{value:{writeText:async(t)=>{if(window.deaf)throw 1;window.copied=t}}});1")
                wait(lambda: js("document.querySelector('.card[data-id=alpha] .badge').textContent") == "Live", 15)
                steps(me, js)
            except Exception as e:
                check("the check itself", False, repr(e))
            finally:
                js("setTimeout(()=>document.getElementById('wclose').click(),200);1")
                if not wait(lambda: not u.IsWindow(W.HWND(me.hwnd)), 20):
                    check("closes", False)
                    me.shell.kill()
        check("ends cleanly", me.run(drive) == 0)

    def tools(js):
        class T:
            text = staticmethod(lambda sel: js(f"(document.querySelector({json.dumps(sel)})||{{}}).textContent") or "")
            title = staticmethod(lambda sel: js(f"(document.querySelector({json.dumps(sel)})||{{}}).title") or "")
            click = staticmethod(lambda sel, label="": js(f"(()=>{{const n=[...document.querySelectorAll({json.dumps(sel)})].find(x=>!{json.dumps(label)}"
                                                          f"||x.textContent==={json.dumps(label)});if(!n)return false;n.click();return true}})()"))
            key = staticmethod(lambda k, **m: js("(document.activeElement||document.body).dispatchEvent(new KeyboardEvent('keydown'," + json.dumps({"key": k, "bubbles": True, "cancelable": True, **m}) + "))"))
            find = staticmethod(lambda v: js(f"(()=>{{const n=document.getElementById('q');n.focus();n.value={json.dumps(v)};n.dispatchEvent(new Event('input'));return document.activeElement===n}})()"))
            right = staticmethod(lambda sel, x=None, y=None: js(f"(()=>{{const n=document.querySelector({json.dumps(sel)}),r=n.getBoundingClientRect(),e=new MouseEvent('contextmenu',{{button:2,bubbles:true,cancelable:true,"
                                                                f"clientX:{'r.left+20' if x is None else x},clientY:{'r.top+20' if y is None else y}}});n.dispatchEvent(e);return e.defaultPrevented}})()"))
            menu = staticmethod(lambda: js("[...document.querySelectorAll('.menu:not(.leaving) .item')].map(n=>n.textContent)") or [])
            pick = staticmethod(lambda label: js(f"(()=>{{const n=[...document.querySelectorAll('.menu:not(.leaving) .item')].find(x=>x.textContent==={json.dumps(label)});if(!n)return false;n.click();return true}})()"))
            seen = staticmethod(lambda sel: js(f"!document.querySelector({json.dumps(sel)}).hidden") is True)
            rows = staticmethod(lambda: js("[...document.querySelectorAll('#g-rest [data-row]')].map(n=>n.dataset.row)"))
            copied = staticmethod(lambda what: wait(lambda: js("window.copied") == what, 4))
        return T
    A, B, G = (f".card[data-id={i}]" for i in ("alpha", "beta", "gamma"))

    def first(me, js):
        t = tools(js)
        check("the keyboard is in the search field", t.find("alpha") is True and "Pond" in t.title(A + " .acts .btn:last-child"))
        t.key("Enter", ctrlKey=True)
        check("Ctrl Enter: nothing opened yet, so the start place", wait(lambda: b.links == [POND], 5) and t.seen("#v-all"), b.links)
        t.key("Enter", ctrlKey=True, repeat=True)
        t.key("Enter", ctrlKey=True)
        check("held down or pressed again it opens nothing twice", wait(lambda: "already opening" in t.text(".toasts"), 5) and b.links == [POND], b.links)
        t.find("")
        check("a game with one place or its start place has no puzzle on its card", wait(lambda: "Studio opens Pond" in t.text(A), 6), t.text(A))
        t.key("Enter", ctrlKey=True)  # alpha is still marked
        t.find("alpha")
        t.key("Enter")
        check("Enter alone still opens the details", wait(lambda: t.seen("#v-game") and t.text("#v-game h1") == "Alpha", 8))
        was = t.rows()
        t.click('#g-rest [data-place="111222333444556"]')
        check("another place from the details", wait(lambda: b.links == [POND, LAB], 5), b.links)
        check("the details name it, and no row moves under the mouse", wait(lambda: "opened last" in t.text('#g-rest [data-row="111222333444556"]'), 6) and t.rows() == was, t.rows())
        t.click("#g-rest .btn", "Copy id")
        check("place id copied", t.copied("111222333444555") and "Place id copied" in t.text(".toasts"), js("window.copied"))
        js("[...document.querySelectorAll('#g-rest .row')].find(n=>n.textContent.startsWith('Universe id')).querySelector('button').click()")
        check("universe id copied", t.copied("7770001"), js("window.copied"))
        t.click("#g-rest .btn", "Copy path")
        check("folder path copied", t.copied(str(b.root / "alpha")), js("window.copied"))
        js("window.deaf=1")
        t.click("#g-rest .btn", "Copy id")
        check("a copy that fails is said", wait(lambda: "Copying did not work" in t.text(".toasts"), 4))
        js("window.deaf=0")
        js("document.querySelector('#g-rest [data-row=\"111222333444556\"] button').focus()")
        t.key("F10", shiftKey=True)
        check("Shift F10 on a place", wait(lambda: t.menu() == ["Open in Studio", "Open in Creator Hub", "Open the game\u2019s page", "Copy place id", "Copy universe id"], 3), t.menu())
        t.pick("Copy place id")
        check("copies that place's id", t.copied("111222333444556"))
        js("document.getElementById('my-note').focus()")
        t.key("F10", shiftKey=True)
        check("no menu of ours while he types", t.menu() == [] and t.right("#my-note") is False and t.menu() == [], t.menu())
        t.key("Enter", ctrlKey=True)
        time.sleep(0.4)
        check("and Ctrl Enter opens nothing there", len(b.links) == 2, b.links)
        js("document.activeElement.blur()")
        t.click("#v-game .back")
        wait(lambda: t.seen("#v-all"), 5)
        t.find("")
        check("the card offers the last place", wait(lambda: "Studio opens Lab, your last place" in t.text(A) and "Lab" in t.title(A + " .acts .btn:last-child"), 6), t.text(A))

    def again(me, js):
        t = tools(js)
        seen, listed = [], me.control.list  # which states the page has fetched
        me.control.list = lambda: (lambda l: (seen.append(l["rev"]), l)[1])(listed())
        b.links.clear()
        check("a new start still knows it", "Studio opens Lab, your last place" in t.text(A), t.text(A))
        t.click(A + " .acts .btn", "Studio")
        check("the card's button opens it", wait(lambda: b.links == [LAB], 5), b.links)
        t.click(A + " .btn", "Details")
        check("it stands at the top of the places", wait(lambda: t.rows() == ["111222333444556", "111222333444555"], 8)
              and js("document.querySelector('#g-rest .btn.primary').dataset.place") == "111222333444556", t.rows())
        t.key("Escape")
        wait(lambda: t.seen("#v-all"), 5)

        b.links.clear()
        t.find("arena")
        check("the search names the place", t.text(B + " .hit span") == "Place: Arena" and t.text(A + " .hit") == "", t.text(B))
        t.click(B + " .hit .btn", "Studio")
        check("with its own Studio button", wait(lambda: b.links == [studio(500000000000, 7770002)], 5), b.links)
        t.find("map 1")
        check("a whole name wins over a longer one", t.text(B + " .hit span") == "Place: Map 1", t.text(B + " .hit"))
        t.key("Enter", ctrlKey=True)
        check("Ctrl Enter opens the place that was found", wait(lambda: b.links[1:] == [studio(500000000001, 7770002)], 5), b.links)
        t.find("500000000009")
        check("an id finds its place", t.text(B + " .hit span") == "Place: Map 10", t.text(B + " .hit"))
        t.find("beta")
        check("the game's own name points at no place", t.text(B + " .hit") == "" and t.seen(B))
        t.find("map")
        check("several places: only their number", t.text(B + " .hit span") == "9 places match", t.text(B + " .hit"))
        marked = lambda: js("(document.querySelector('.card.sel')||{dataset:{}}).dataset.id")
        t.find("more")
        hit = marked()
        t.key("ArrowDown")
        moved = marked()
        me.control.rev += 1  # as when notes change on the disk
        drawn = wait(lambda: me.control.rev in seen, 8)
        time.sleep(0.4)
        check("notes that change leave the mark where the arrows put it", drawn and moved != hit and marked() == moved, f"{hit} {moved} {marked()}")
        t.find("map")
        t.key("Enter", ctrlKey=True)
        check("Ctrl Enter then shows them, all and first, and opens nothing", wait(lambda: t.seen("#v-game") and t.rows()[:9] == [str(500000000000 + i) for i in range(1, 10)], 8) and len(b.links) == 2, t.rows())
        t.key("Escape")
        wait(lambda: t.seen("#v-all"), 5)
        t.find("map")
        t.click(B + " .hit .btn", "See places")
        check("so does its button", wait(lambda: t.seen("#v-game"), 8) and len(b.links) == 2)
        t.key("Escape")
        wait(lambda: t.seen("#v-all"), 5)
        t.find("")
        check("an empty search leaves no such line", js("document.querySelectorAll('.hit').length") == 0)
        time.sleep(0.4)  # the list has scrolled to the mark; a menu opened in that same instant would close with it

        b.links.clear()
        want = ["Open \u201cLab\u201d in Studio", "Details", "Newest notes", "Open folder", "Open in Creator Hub", "Open the game\u2019s page", "Copy place id", "Copy universe id", "Copy folder path", "Pin to the top"]
        check("right click on a game", t.right(A) is True and t.menu() == want and js(f"document.querySelector({json.dumps(A)}).classList.contains('sel')") is True, t.menu())
        t.key("Escape")
        check("Escape closes it and nothing else", wait(lambda: t.menu() == [], 3) and js(f"document.querySelector({json.dumps(A)}).classList.contains('sel')") is True)
        t.key("F10", shiftKey=True)
        check("Shift F10 on the marked game, from the search field", wait(lambda: t.menu() == want, 3), t.menu())
        t.pick("Open in Creator Hub")
        check("the Creator Hub's exact address", wait(lambda: b.links == [HUB % 7770001], 5), b.links)
        js(f"document.getElementById('scroller').scrollTop=0;document.querySelector({json.dumps(A)}).scrollIntoView({{block:'nearest'}});document.getElementById('scroller').scrollTop-=60")
        time.sleep(0.4)
        t.right(A)
        me.control.rev += 1
        asked = wait(lambda: me.control.rev in seen, 8)
        time.sleep(0.6)
        check("notes that change leave an open menu alone", asked and t.menu() == want, t.menu())
        t.key("Escape")
        seen.clear()
        check("and are shown once it is closed", wait(lambda: me.control.rev in seen, 8))
        t.right(A)
        t.pick("Open the game\u2019s page")
        check("the game page's exact address", wait(lambda: b.links[1:] == [PAGE % 111222333444555], 5), b.links)
        t.right(A)
        t.pick("Copy folder path")
        check("the menu copies the path", t.copied(str(b.root / "alpha")))
        n, t0 = len(b.folders), time.monotonic()
        did = [t.right(A), len(t.menu()), t.pick("Open folder"), round(time.monotonic() - t0, 2)]
        check("the menu opens the folder", wait(lambda: b.folders[n:] == [b.root / "alpha"], 5), f"opened, entries, pressed, seconds: {did}; {b.folders[n:]}, {time.monotonic() - t0:.1f} s, menu now {t.menu()}")
        t.right(B)
        check("two folders are told apart", "Open folder \u201cbeta\u201d" in t.menu() and "Copy path of \u201calpha\u201d" in t.menu(), t.menu())
        t.key("Escape")
        t.right(G)
        check("a game without ids has no such entries", t.menu() == ["Details", "Newest notes", "Open folder", "Copy folder path", "Pin to the top"], t.menu())
        t.pick("Pin to the top")
        check("the menu pins", wait(lambda: js("document.querySelector('.card h2').textContent") == "Gamma", 8))
        t.right(G)
        t.pick("Newest notes")
        check("newest notes open at once", wait(lambda: t.seen("#v-file") and "Just a game." in t.text(".doc"), 8))
        t.key("Escape")
        check("and Back leads to its game", wait(lambda: t.seen("#v-game") and t.text("#v-game h1") == "Gamma", 5))
        t.key("Escape")
        wait(lambda: t.seen("#v-all"), 5)
        time.sleep(0.6)
        t.right(A, "innerWidth-3", "innerHeight-3")
        box = js("(()=>{const r=document.querySelector('.menu:not(.leaving)').getBoundingClientRect();return [r.left,r.top,innerWidth-r.right,innerHeight-r.bottom]})()")
        check("near the edge it stays inside the window", min(box) >= 0, box)
        t.key("Escape")
        hides = lambda: js(f"(()=>{{const r=document.querySelector({json.dumps(A)}).getBoundingClientRect();return r.bottom-innerHeight}})()")  # alpha is one of the last cards
        js("document.activeElement.blur();document.getElementById('scroller').scrollTop=0")
        time.sleep(0.5)
        away = hides()
        t.key("F10", shiftKey=True)
        check("a marked game out of sight comes back with its menu", away > 100 and wait(lambda: t.menu() == want, 3) and hides() <= 0, f"{away} {hides()} {t.menu()}")
        time.sleep(0.4)
        check("and the menu stays", t.menu() == want)
        t.key("Escape")
        t.click("#gear")
        t.right(A)
        n = len(b.links)
        t.key("Enter", ctrlKey=True)
        time.sleep(0.5)
        check("nothing of it under Settings", t.menu() == [] and len(b.links) == n)
        check("the keys are listed there", "Ctrl Enter" in t.text(".kbds") and "Shift F10" in t.text(".kbds"))
        t.click("#gear")
        t.find("")
        check("a game without a place says so", t.find("gamma") is True and t.key("Enter", ctrlKey=True) is False and wait(lambda: "No place ids known for Gamma" in t.text(".toasts"), 4) and len(b.links) == n)
        t.find("")

        b.games[0]["places"].pop()
        b.write()
        check("a place that is gone is forgotten", wait(lambda: "your last place" not in t.text(A) and "Pond" in t.title(A + " .acts .btn:last-child"), 12), t.text(A))
        check("nothing was blocked or refused, no page left the window", not me.blocked and me.refused == 0, me.blocked)
    try:
        run(first)
        run(again)
        log = b.data / "app.log"
        check("nothing in the log", not log.exists(), log.read_text() if log.exists() else "")
    finally:
        b.clean()
    return end()


def closing():
    """Closed from outside (Alt+F4, the taskbar) while he types: the page's last entry is saved first, and nothing holds the window."""
    b = Bench().usual()

    def once(then):
        me, took = mw.Window(b.write(), b.data, hidden=True, control_kw=b.seams()), []
        ask = me.on_close

        def timed():
            t = time.monotonic()
            yes = ask()
            took.append(time.monotonic() - t)
            return yes
        me.on_close = timed

        def drive(me):
            up, js = me.ready.wait(40), me.shell.js
            try:
                there = up and wait(lambda: js("!!document.querySelector('.card[data-id=alpha]')"), 10)
                js("[...document.querySelectorAll('.card[data-id=alpha] .btn')].find(x=>x.textContent==='Details').click();1")
                check("window and game are open", there and wait(lambda: js("!!document.getElementById('my-note')"), 10))
                js("window.setTimeout=()=>0;1")  # the page's own moment after the last key never comes: only the closing can save

                def put(v):
                    js(f"(()=>{{const n=document.getElementById('my-note');n.value={json.dumps(v)};n.dispatchEvent(new Event('input'))}})()")
                    time.sleep(0.3)
                    return note(me) != v
                then(me, js, put)
            finally:
                u.PostMessageW(W.HWND(me.hwnd), 0x0010, 0, 0)  # WM_CLOSE, as from Alt+F4 or the taskbar
                if not wait(lambda: not u.IsWindow(W.HWND(me.hwnd)), 20):
                    check("closes", False)
                    me.shell.kill()
        code = me.run(drive)
        return me, code == 0 and me.lost == "", took
    note = lambda me: me.control.mine.of("alpha").get("note", {}).get("v")
    log = lambda: (b.data / "app.log").read_text("utf-8") if (b.data / "app.log").exists() else ""
    try:
        def types(me, js, put):
            check("typed, not saved yet", put("before a sign-out"))
            me.signing_out()
            check("a sign-out saves it", note(me) == "before a sign-out", note(me))
            check("typed again, not saved yet", put("before Alt+F4"))
        me, ok, took = once(types)
        check("closed from outside: it is saved", ok and note(me) == "before Alt+F4" and "before Alt+F4" in (b.data / "mine.json").read_text("utf-8"), note(me))
        check("the page was asked once, nothing in the log", len(took) == 2 and log() == "", f"{took} {log()}")

        me, ok, took = once(lambda me, js, put: js("window.MQ_flush=()=>{throw new Error('made up')};1"))
        check("an error in the page does not hold the window", ok and len(took) == 1 and took[0] < 2 and "did not hand over its last entry" in log(), f"{took} {log()}")
        me, ok, took = once(lambda me, js, put: js("window.MQ_flush=()=>new Promise(()=>0);1"))
        check("a page that does not answer holds it for two seconds", ok and len(took) == 1 and 1.9 < took[0] < 3, took)
    finally:
        b.clean()
    return end()


def kit():
    """The shared files are the kit's, unchanged (only where the kit is on this PC)."""
    sync = Path(r"D:\claude\claude app\kit\sync.py")
    if not sync.is_file():
        print("skipped: no kit here")
        return 0
    return subprocess.run([sys.executable, "-B", str(sync), "--check", str(HERE.parent)]).returncode


def end():
    print(f"{len(bad)} failed" if bad else "all ok")
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(kit() if "kit" in sys.argv else closing() if "closing" in sys.argv else place() if "place" in sys.argv else places() if "places" in sys.argv else main())
