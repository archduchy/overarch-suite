"""The real window, hidden (cloaked, never active, no taskbar button) on made-up games; what it would open is only recorded.
Run: python tests/window_check.py [place|places|closing|again|left|more|words|kit] (about a minute). One line per check, ends with 1 if one failed."""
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
                 "win_min", "win_zoom", "win_fullscreen", "win_close", "win_drag", "win_edit", "win_size", "win_keep", "win_kept", "win_words", "win_spell",
                 "win_word", "win_spelling", "win_parts"])), js("Object.keys(window.pywebview.api).join()"))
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
                  and js("[...document.querySelectorAll('.setgrid h3')].map(n=>n.textContent).join()") == "Look,This app,Games list,Keys",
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


def session(b, steps, outside=False):
    """One start of the app; closed with its red button, or from outside as Alt+F4 does."""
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
            if outside:
                u.PostMessageW(W.HWND(me.hwnd), 0x0010, 0, 0)
            else:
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

    run = lambda steps: session(b, steps)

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
        time.sleep(0.4)  # the focus may scroll the page, and scrolling closes a menu
        t.key("F10", shiftKey=True)
        check("Shift F10 on a place", wait(lambda: t.menu() == ["Open in Studio", "Open in Creator Hub", "Open the game\u2019s page", "Copy place id", "Copy universe id"], 3), t.menu())
        did = t.pick("Copy place id")
        check("copies that place's id", t.copied("111222333444556"), f"{did} {js('window.copied')}")
        js("document.getElementById('my-note').focus()")
        t.key("F10", shiftKey=True)
        check("no menu of a game while he types, a right click there gives the one for text", t.menu() == [] and t.right("#my-note") is True and wait(lambda: t.menu() == ["Cut", "Copy", "Paste", "Select all"], 3), t.menu())
        t.key("Escape")
        wait(lambda: t.menu() == [], 3)
        js("document.getElementById('my-note').focus()")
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
        check("the keys are listed there", t.click(".setgrid .btn", "Show") is True and wait(lambda: all(k in t.text(".dialog .keys") for k in ("CtrlEnter", "ShiftF10", "CtrlShiftF")), 3), t.text(".dialog"))
        t.key("Escape")
        check("Escape closes the list of keys, not Settings", wait(lambda: js("!document.querySelector('.dialog:not(.leaving)')"), 3) and js("document.getElementById('grid').offsetParent===null") is True)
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


def again():
    """Closed, and started again at once, while the first one's window program needs 33 s more to end: the second start waits,
    opens by itself, and everything is as it was. Nothing of it is an error."""
    b = Bench().usual()
    me, two, t = (mw.Window(b.write(), b.data, hidden=True, control_kw=b.seams()) for _ in range(2)), None, {}
    me, two = me
    two.app_id = me.app_id
    show = me.show_window

    def late(*a, **k):
        try:
            return show(*a, **k)
        finally:
            t["gone"] = time.monotonic()
            time.sleep(33)
            t["free"] = time.monotonic()
    me.show_window = late

    def drive(me):
        try:
            check("window opens", me.ready.wait(40) and wait(lambda: me.shell.js("!!document.querySelector('.card[data-id=beta]')"), 10))
            me.shell.js("[...document.querySelectorAll('.card[data-id=beta] .btn')].find(x=>x.textContent==='Details').click();1")
            check("a game is open", wait(lambda: me.shell.js("!!document.getElementById('my-note')"), 10))
            time.sleep(0.6)
            me.shell.js("(()=>{const n=document.getElementById('my-note');n.value='just before';n.dispatchEvent(new Event('input'))})()")
        finally:
            u.PostMessageW(W.HWND(me.hwnd), 0x0010, 0, 0)
    one = threading.Thread(target=lambda: t.update(code=me.run(drive)))
    try:
        one.start()
        check("closed", wait(lambda: "gone" in t, 90))

        def then(two):
            t["open"] = two.ready.wait(40) and time.monotonic()
            js = two.shell.js
            check("the second start waited for the first one's end and opened by itself", t.get("free") and t["open"] > t["free"] > t["gone"] + 32, t)
            check("the marked game is marked again", wait(lambda: js("(document.querySelector('.card.sel')||{dataset:{}}).dataset.id") == "beta", 8))
            check("what was typed last is there", two.control.mine.of("beta").get("note", {}).get("v") == "just before")
            js("setTimeout(()=>document.getElementById('wclose').click(),200);1")
            wait(lambda: not u.IsWindow(W.HWND(two.hwnd)), 20)
        check("and ends cleanly", two.run(then) == 0 and two.lost == "")
        one.join(60)
        log = b.data / "app.log"
        check("the first one ended cleanly, nothing in the log", t.get("code") == 0 and me.lost == "" and not log.exists(), log.read_text("utf-8") if log.exists() else t)
    finally:
        b.clean()
    return end()


def retired(b, *ids):
    for i in ids:
        b.note(f"{i}/CLAUDE.md", "# Old\nLast updated: 2026-01-05\nThis one is finished for good.\n")
        b.games.append(game(i, i, status={"is": "retired", "file": "CLAUDE.md", "quote": "is finished for good"}))


def left():
    """It opens as he left it: the statuses, how far down, the marked game, whether the retired ones are unfolded. Not the search."""
    b = Bench().usual()
    b.games += [game(f"more{i}", "gamma") for i in range(9)]
    retired(b, "olda", "oldb")
    f = b.data / "left.json"

    def kept():
        for _ in range(40):
            try:
                return json.loads(f.read_text()) if f.exists() else {}
            except PermissionError:  # just being replaced
                time.sleep(0.05)
        raise OSError("left.json can't be read")
    now = lambda js: js("({y:Math.round(document.getElementById('scroller').scrollTop),sel:(document.querySelector('.card.sel')||{dataset:{}}).dataset.id||'',"
                        "chip:document.querySelector('#filter button.on').firstChild.textContent,q:document.getElementById('q').value,"
                        "fold:document.getElementById('fold').getAttribute('aria-expanded'),list:!document.getElementById('v-all').hidden})")
    plain = {"y": 0, "sel": "", "chip": "All", "q": "", "fold": "false", "list": True}

    def first(me, js):
        t = tools(js)
        time.sleep(0.8)
        check("nothing kept yet: the top of the whole list, nothing marked, and nothing is written", now(js) == plain and not f.exists(), (now(js), kept()))
        t.click("#fold")
        js("document.querySelector('.card[data-id=more7]').querySelector('.acts .btn').click()")
        check("a game is open", wait(lambda: t.seen("#v-game"), 8))
        t.key("Escape")
        wait(lambda: t.seen("#v-all"), 5)
        js("document.getElementById('scroller').scrollTop=230")
        check("kept: the marked game, the fold, how far down", wait(lambda: kept() == {"game": "more7", "retired": True, "scroll": 230}, 5), kept())
        t.click("#gear")
        js("document.getElementById('scroller').scrollTop=0")
        time.sleep(0.6)
        t.click("#gear")
        js("document.getElementById('scroller').scrollTop=230")
        time.sleep(0.6)
        js("document.querySelector('.card[data-id=more6]').querySelector('.acts .btn').click()")
        wait(lambda: t.seen("#v-game"), 8)
        js("document.getElementById('scroller').scrollTop=90")
        check("closed with a game open: that one is the marked one, and Settings or its page move nothing", wait(lambda: kept().get("game") == "more6", 5) and kept()["scroll"] == 230, kept())

    def second(me, js):
        t = tools(js)
        check("as he left it", wait(lambda: now(js) == {**plain, "y": 230, "sel": "more6", "fold": "true"}, 6), now(js))
        check("the retired games are there", js("document.querySelector('.card[data-id=olda]').offsetHeight") > 50)
        t.click("#filter button", "Paused1")
        check("the status is kept", wait(lambda: kept().get("status") == "paused", 5), kept())
        t.find("beta")
        time.sleep(0.6)

    def third(me, js):
        t = tools(js)
        check("the same status, and never the search", wait(lambda: now(js)["chip"] == "Paused", 6) and now(js)["q"] == "" and "beta" not in json.dumps({k: v for k, v in kept().items() if k != "game"}), (now(js), kept()))
        check("the row of statuses is right", js("document.querySelectorAll('#filter button.on').length") == 1)

    def shown(want, says, **more):
        text = f.read_text()

        def steps(me, js):
            time.sleep(1)
            check(says, now(js) == {**plain, **want}, now(js))
            check("  and the file is left as it was", f.read_text() == text, f.read_text())
        return steps

    def nothing(says):
        def steps(me, js):
            time.sleep(1)
            check(says, now(js) == plain, now(js))
        return steps
    try:
        session(b, first, outside=True)
        session(b, second)
        session(b, third)
        f.write_text(json.dumps({"status": "idea", "game": "gone-game", "retired": True}))
        session(b, shown({"fold": "true"}, "a status no game has any more shows all, a game that is gone marks nothing"))
        f.write_text(json.dumps({"game": "olda"}))
        session(b, shown({}, "a marked game that lies behind the line marks nothing"))
        f.write_text(json.dumps({"status": "great", "scroll": -5, "game": "../x", "retired": "yes", "more": 1}))
        session(b, nothing("odd values count as nothing"))
        log = b.data / "app.log"
        check("nothing in the log", not log.exists(), log.read_text() if log.exists() else "")
        f.write_text("{ oops")
        session(b, nothing("a damaged file too"))
    finally:
        b.clean()
    return end()


def more():
    """Old next steps, retired games, "Last opened by you", the folder key, the search in a file, Back, the list of keys, text size."""
    b = Bench().usual()
    retired(b, "olda", "oldb", "oldc")
    b.games[1].update(universe=7770002, places=[{"id": 500000000000, "name": "Arena", "start": True}])
    b.note("gamma/HANDOFF.md", "# Long\n" + "".join(f"line {i} has a needle\n" if i % 1000 == 0 else f"line {i}\n" for i in range(1, 6001)))
    old = time.mktime((2026, 11, 10, 12, 0, 0, 0, 0, -1))
    (b.data / "mine.json").write_text(json.dumps({"games": {"alpha": {"next": {"v": "My old plan", "at": old}}, "olda": {"pinned": True}}}))
    c = b.control()  # Checkpoint was open once before, and a note came after that
    c.look()
    c.reader.save()
    b.note("alpha/HANDOFF-pond.md", "# Pond, 2026-11-01\n")
    A = ".card[data-id=alpha]"
    ids = lambda js: js("[...document.querySelectorAll('#grid .card:not([hidden])')].map(n=>n.dataset.id).join()")
    mine = lambda: json.loads((b.data / "mine.json").read_text())["games"].get("alpha", {}).get("next")

    def steps(me, js):
        t = tools(js)
        sel = lambda: js("(document.querySelector('.card.sel')||{dataset:{}}).dataset.id")
        # ---- his own next step is older than the notes
        check("an old next step is said, with the notes' date", "Your next step may be old: the notes are from 2026-11-19." in t.text(A) and "My old plan" in t.text(A), t.text(A))
        check("only there", js("document.querySelectorAll('.stale').length") == 1)
        t.click(A + " .btn", "Use the notes")
        check("Use the notes: they name the next step again, and his is gone from the file", wait(lambda: "Fix the Duck* pond" in t.text(A) and not js("document.querySelector('.stale')"), 6) and mine() is None, t.text(A))
        check("Undo is offered", t.click(".toast button", "Undo") is True, t.text(".toasts"))
        check("and gives it back as it was, with its time", wait(lambda: "My old plan" in t.text(A) and mine() == {"v": "My old plan", "at": old}, 6), mine())
        t.click(A + " .btn", "Details")
        check("the details say it too", wait(lambda: t.seen("#v-game") and "may be old" in t.text("#g-left"), 8))
        check("a note that came since Checkpoint was last open is named, and only that one", "Changed since Checkpoint was last open" in t.text("#g-left") and "): HANDOFF-pond.md." in t.text("#g-left")
              and js("[...document.querySelectorAll('#g-left .row')].filter(n=>n.textContent.endsWith('changed')).map(n=>n.querySelector('button').textContent).join()") == "HANDOFF-pond.md", t.text("#g-left"))
        t.click("#g-left .btn", "Use the notes")
        check("the field empties with it", wait(lambda: js("document.getElementById('my-next').value") == "" and "may be old" not in t.text("#g-left"), 6))
        t.click(".toast button", "Undo")
        check("and is filled again", wait(lambda: js("document.getElementById('my-next').value") == "My old plan", 6))
        check("the text can be marked and copied", js("['#g-left li','#g-rest .t'].map(s=>getComputedStyle(document.querySelector(s)).userSelect).join()") == "text,text")

        # ---- the folder key, in the details, in a field, in the list
        n = len(b.folders)
        press = lambda **k: t.key("F", ctrlKey=True, shiftKey=True, **k)
        js("document.activeElement.blur()")
        press()
        press(repeat=True)
        check("Ctrl Shift F opens the open game's folder, once", wait(lambda: len(b.folders) == n + 1, 5) and b.folders[-1] == b.root / "alpha", b.folders)
        js("document.getElementById('my-note').focus()")
        press()
        js("document.activeElement.blur()")
        t.click("#gear")
        press()
        t.click("#gear")
        time.sleep(0.5)
        check("not while he types, not under Settings", len(b.folders) == n + 1, b.folders)

        # ---- Back
        mouse = lambda: js("(()=>{const e=new MouseEvent('mouseup',{button:3,bubbles:true,cancelable:true});document.body.dispatchEvent(e);return e.defaultPrevented})()")
        t.click("#g-left .link")
        wait(lambda: t.seen("#v-file"), 8)
        t.key("ArrowLeft", altKey=True)
        t.key("ArrowLeft", altKey=True, repeat=True)
        check("Alt Left goes back one step, held down too", t.seen("#v-game") and not t.seen("#v-all"))
        mouse()
        check("the mouse's Back button too", wait(lambda: t.seen("#v-all"), 5))
        mouse()
        t.key("ArrowLeft", altKey=True)
        check("on the list there is nothing to go back to", t.seen("#v-all") and sel() == "alpha")
        t.click("#gear")
        mouse()
        check("Back leaves Settings first", js("document.getElementById('grid').offsetParent!==null") is True)
        t.find("beta")
        press()
        check("Ctrl Shift F in the search field: the marked game's folder", wait(lambda: b.folders[-1] == b.root / "beta", 5), b.folders)
        t.find("")
        js("document.activeElement.blur()")

        # ---- retired games
        fold = lambda: js("(n=>[!n.hidden,n.textContent,n.getAttribute('aria-expanded'),n.previousElementSibling.dataset.id])(document.getElementById('fold'))")
        check("retired games lie behind a line, a pinned one stays on top", ids(js) == "olda,gamma,alpha,beta" and fold() == [True, "Retired (2)", "false", "beta"], (ids(js), fold()))
        check("they are counted all the same", t.text("#count") == "6 games" and "Retired3" in t.text("#filter"), t.text("#count"))
        t.click("#fold")
        check("a click brings them", ids(js) == "olda,gamma,alpha,beta,oldb,oldc" and fold()[2] == "true", ids(js))
        js("document.activeElement.blur()")
        t.key("Escape")
        t.key("ArrowDown")
        walk = [sel()]
        for _ in range(8):
            t.key("ArrowDown")
            walk.append(sel())
        cols = js("new Set([...document.querySelectorAll('#grid .card:not([hidden])')].map(c=>c.offsetLeft)).size")
        tops = js("[...document.querySelectorAll('#grid .card:not([hidden])')].map(c=>c.offsetTop)")
        check("Down goes row by row, over the line too, in the same column", walk[0] == "olda" and walk[-1] == "oldb" and len(dict.fromkeys(walk)) == len(set(tops)), (walk, cols, tops))
        for _ in range(8):
            t.key("ArrowUp")
        check("and Up back again", sel() == "olda", sel())
        t.click("#fold")
        check("and away again", ids(js) == "olda,gamma,alpha,beta", ids(js))
        t.find("oldb")
        check("the search finds one behind the line", ids(js) == "oldb" and not t.seen("#fold") and sel() == "oldb", ids(js))
        t.find("old")
        check("all of them, the pinned one first and the retired ones last (Alpha holds water)", ids(js) == "olda,alpha,oldb,oldc" and t.text("#count") == "4 of 6", ids(js))
        t.find("")
        t.click("#filter button", "Retired3")
        check("the filter shows them without a line", ids(js) == "olda,oldb,oldc" and not t.seen("#fold"), ids(js))
        t.click("#filter button", "Paused1")
        check("no line where none is retired", ids(js) == "beta" and not t.seen("#fold"))
        t.click("#filter button", "All6")
        b.games[0]["status"], keep = {"is": "retired", "file": "CLAUDE.md", "quote": "is live since May"}, b.games[0]["status"]
        b.write()
        check("a game that is retired now goes behind it", wait(lambda: ids(js) == "olda,gamma,beta" and fold()[1] == "Retired (3)", 12), (ids(js), fold()))
        b.games[0]["status"] = keep
        b.write()
        check("and comes back", wait(lambda: ids(js) == "olda,gamma,alpha,beta", 12), ids(js))

        # ---- last opened by you
        js("(()=>{const n=document.getElementById('sort');n.value='opened';n.dispatchEvent(new Event('change'))})()")
        check("Last opened by you: nothing opened yet, so by last update", ids(js) == "olda,gamma,alpha,beta" and wait(lambda: me._read("settings.json").get("sort") == "opened", 5), ids(js))
        t.click(".card[data-id=beta] .acts .btn", "Studio")
        check("the one just opened comes first", wait(lambda: ids(js) == "olda,beta,gamma,alpha", 8), ids(js))
        t.click(A + " .acts .btn", "Studio")
        check("then the next", wait(lambda: ids(js) == "olda,alpha,beta,gamma", 8), ids(js))
        me.control.opened.clear()
        t.click(".card[data-id=beta] .acts .btn", "Studio")
        check("the same place opened again counts too", wait(lambda: ids(js) == "olda,beta,alpha,gamma", 8), ids(js))
        check("Studio itself was only asked, never started", len(b.links) == 3 and all(x.startswith("roblox-studio:1+") for x in b.links), b.links)

        # ---- the search in a notes file
        t.click(A + " .btn", "Details")
        wait(lambda: t.seen("#v-game"), 8)
        t.click("#g-left .link", "HANDOFF.md")
        wait(lambda: t.seen("#v-file"), 8)
        t.key("f", ctrlKey=True)
        check("Ctrl F goes into the file's own search", js("document.activeElement.id") == "find")
        look = lambda v: js(f"(()=>{{const n=document.getElementById('find');n.value={json.dumps(v)};n.dispatchEvent(new Event('input'))}})()")
        here = lambda: js("[document.getElementById('found').textContent,[...(CSS.highlights.get('mq-here')||[])].map(String).join(),(CSS.highlights.get('mq-found')||{size:0}).size,"
                          "(r=>r?+r.startContainer.parentElement.closest('[data-n]').dataset.n:0)([...(CSS.highlights.get('mq-here')||[])][0])]")
        markup = js("document.querySelector('.doc').innerHTML")
        look("THE")
        check("every hit counts, whatever its letters", here() == ["1 of 5", "The", 5, 3], here())
        t.key("Enter")
        two = here()
        t.key("Enter", shiftKey=True)
        t.key("Enter", shiftKey=True)
        check("Enter the next, Shift Enter the one before, round the end", two[0] == "2 of 5" and here()[0] == "5 of 5" and here()[3] == 8, (two, here()))
        t.click(".find [data-step='1']")
        check("the buttons too", here()[0] == "1 of 5")
        look("duck*  pond so")
        check("signs are signs, and a hit may run over bold and code", here()[:3] == ["1 of 1", "Duck* pond so", 1], here())
        look("zebra")
        check("nothing there is said", here()[:3] == ["Not found", "", 0] and js("document.querySelector('.find [data-step]').disabled") is True, here())
        check("the text itself is untouched", js("document.querySelector('.doc').innerHTML") == markup)
        look("the")
        t.key("Escape")
        check("Escape empties the search", here() == ["", "", 0, 0] and t.seen("#v-file") and js("document.activeElement.id") == "scroller", here())
        look("the")
        t.key("Escape")
        t.key("Escape")
        check("and then goes back", t.seen("#v-game") and js("CSS.highlights.size") == 0)
        t.key("Escape")
        wait(lambda: t.seen("#v-all"), 5)
        t.click(".card[data-id=gamma] .btn", "Details")
        wait(lambda: t.seen("#v-game") and t.text("#v-game h1") == "Gamma", 8)
        t.click("#g-left .link", "HANDOFF.md")
        wait(lambda: "line 6" in t.text(".doc") and t.seen("#v-file"), 8)
        t.key("/")
        check("/ goes there too", js("document.activeElement.id") == "find")
        look("needle")
        y, all_ = js("document.getElementById('scroller').scrollTop"), here()
        t.key("Enter")
        on = js("(r=>r.top>60&&r.bottom<innerHeight)([...CSS.highlights.get('mq-here')][0].getBoundingClientRect())")
        check("a long file: only the lines shown, and that is said", all_[0].endswith(" in these lines") and 2 <= all_[2] < 6 and "Only the lines shown" in js("document.getElementById('found').title"), all_)
        check("the hit is brought on screen", on is True and js("document.getElementById('scroller').scrollTop") != y, (y, on))
        n = js("+document.querySelector('.doc div').dataset.n")
        t.click(".linenav .btn", "Later lines")
        check("later lines of it: still looking for the same word", wait(lambda: js("+document.querySelector('.doc div').dataset.n") > n, 8) and wait(lambda: here()[1] == "needle", 3), here())
        t.key("Escape")
        t.key("k", ctrlKey=True)
        check("Ctrl K still goes to the games", wait(lambda: t.seen("#v-all"), 5) and js("document.activeElement.id") == "q")
        js("document.activeElement.blur()")
        t.key("f", ctrlKey=True)
        check("on the list Ctrl F is the search for a game", js("document.activeElement.id") == "q")
        js("document.activeElement.blur()")

        # ---- keys and Settings
        t.key("?", shiftKey=True)
        rows = js("[...document.querySelectorAll('.dialog .keyrow')].map(n=>[...n.querySelectorAll('kbd')].map(k=>k.textContent).join(' '))") or []
        check("? shows every key", {"Ctrl K", "Ctrl Enter", "Ctrl Shift F", "Shift F10", "Ctrl F", "/", "Alt \u2190", "Ctrl ,", "Ctrl +", "?"} <= set(rows), rows)
        press()
        t.key("ArrowDown")
        check("the app's keys rest under it", b.folders[-1] == b.root / "beta" and js("document.activeElement.id") != "q")
        t.key("Escape")
        wait(lambda: js("!document.querySelector('.dialog:not(.leaving)')"), 3)
        t.find("")
        check("in a field ? is only a letter", t.key("?", shiftKey=True) is True and js("!document.querySelector('.dialog:not(.leaving)')") is True)
        js("document.activeElement.blur()")
        t.key(",", ctrlKey=True)
        check("Ctrl , opens Settings", js("document.getElementById('grid').offsetParent===null") is True)
        t.key("Escape")

        # ---- text size, in the smallest window there is
        u.SetWindowPos(W.HWND(me.hwnd), None, 0, 0, round(800 * js("devicePixelRatio")), round(500 * js("devicePixelRatio")), 0x0002 | 0x0004 | 0x0010)
        for _ in range(5):
            t.key("+", ctrlKey=True)
        check("Ctrl + up to 150 %", wait(lambda: round(me.shell.do("stand", what="state")["zoom"], 2) == 1.5, 5))
        time.sleep(0.8)
        wide = lambda where: check(f"150 % in a small window: nothing sticks out, {where}", (js("""(()=>{const o=[],s=document.getElementById('scroller');if(document.documentElement.scrollWidth>innerWidth)o.push('page');if(s.scrollWidth>s.clientWidth)o.push('list '+s.scrollWidth+' '+s.clientWidth);
          for(const n of document.querySelectorAll('.chrome button,.chrome input,.bar2 *,.card *,.stick *,.back,.fold')){const r=n.getBoundingClientRect();if(r.width&&(r.right>innerWidth+1||r.left<-1))o.push(n.className+' '+Math.round(r.right)+' of '+innerWidth)}return o.slice(0,6)})()""") or []) == [],
                                     js("[innerWidth,document.getElementById('scroller').scrollWidth,document.getElementById('scroller').clientWidth,[...document.querySelectorAll('.bar2 *,.card *,.stick *')].filter(n=>n.getBoundingClientRect().right>innerWidth+1).map(n=>n.className+n.tagName).slice(0,5).join()]"))
        wide("the list")
        t.click(A + " .btn", "Details")
        wait(lambda: t.seen("#v-game"), 8)
        time.sleep(0.5)
        wide("a game")
        t.click("#g-left .link", "HANDOFF.md")
        wait(lambda: t.seen("#v-file"), 8)
        time.sleep(0.5)
        wide("a notes file")
        check("no message was refused", me.refused == 0 and not me.blocked, (me.refused, me.blocked))

    def second(me, js):
        t = tools(js)
        check("the text size and the sorting are still there", round(me.shell.do("stand", what="state")["zoom"], 2) == 1.5 and js("document.getElementById('sort').value") == "opened" and ids(js).startswith("olda,beta,alpha"), ids(js))
        t.key("0", ctrlKey=True)
        check("Ctrl 0: normal again", wait(lambda: round(me.shell.do("stand", what="state")["zoom"], 2) == 1, 5))
    try:
        session(b, steps)
        session(b, second)
        log = b.data / "app.log"
        check("nothing in the log", not log.exists(), log.read_text() if log.exists() else "")
    finally:
        b.clean()
    return end()


def words():
    """Red lines under wrong words in his next step and his note, never under the names of his games; and the menu of a text field."""
    b = Bench().usual()
    b.games[1].update(name="Zorvath Rising", also=["Quimble"])

    def steps(me, js):
        t = tools(js)
        marked, take = [], me.window_event
        me.window_event = lambda m: (marked.append(m["word"]) if m.get("ev") == "marked" else None, take(m))[1]
        me.shell.do("stand", what="state")
        t.click(".card[data-id=alpha] .btn", "Details")
        wait(lambda: t.seen("#v-game"), 8)
        check("only the next step and the note are looked at", js("[...document.querySelectorAll('input,textarea')].filter(n=>n.getAttribute('spellcheck')==='true').map(n=>n.id).join()") == "my-next,my-note")
        js("window.raw=false;addEventListener('contextmenu',e=>{if(raw)e.stopImmediatePropagation()},true);"
           "(n=>{n.value='recieve Zorvath quimble Pond wrongg walked';n.scrollIntoView({block:'center'})})(document.getElementById('my-note'))")

        def press(at, button):
            for kind in ("mouseDown", "mouseUp"):
                me.shell.do("stand", what="input", event={"type": kind, "button": button, "x": round(at[0]), "y": round(at[1]), "clickCount": 1})
        aside = lambda: press(js("(r=>[r.left+r.width-30,r.bottom-8])(document.getElementById('my-note').getBoundingClientRect())"), "left")
        aside()
        time.sleep(1.5)

        def at(word):
            return js(f"""(()=>{{const n=document.getElementById('my-note'),c=document.createElement('div'),s=getComputedStyle(n),b=n.getBoundingClientRect();
              for(const p of ['font','letterSpacing','padding','border','width','lineHeight','overflowWrap','boxSizing'])c.style[p]=s[p];c.style.cssText+=`;position:fixed;left:${{b.left}}px;top:${{b.top}}px;visibility:hidden;white-space:pre-wrap`;
              c.textContent=n.value;document.body.append(c);let r=document.createRange();const i=n.value.indexOf({json.dumps(word)});r.setStart(c.firstChild,i);r.setEnd(c.firstChild,i+{len(word)});r=r.getBoundingClientRect();c.remove();return [r.left+r.width/2,r.top+r.height/2]}})()""")

        def red(word):  # Chromium itself says whether the word under the pointer is marked
            n = len(marked)
            js("raw=true")
            press(at(word), "right")
            wait(lambda: len(marked) > n, 5)
            js("raw=false")
            return marked[-1] if len(marked) > n else "no click"

        def menu(word):
            press(at(word), "right")
            wait(lambda: t.menu() != [], 3)
            time.sleep(0.4)
            return t.menu()

        def pick(label):  # with the mouse, as he does it: the field keeps the keyboard
            wait(lambda: not js("document.querySelector('.menu').getAnimations({subtree:true}).length"), 5)
            press(js(f"(r=>[r.left+r.width/2,r.top+r.height/2])([...document.querySelectorAll('.menu:not(.leaving) .item')].find(r=>r.textContent==={json.dumps(label)}).getBoundingClientRect())"), "left")
            wait(lambda: t.menu() == [], 3)
            time.sleep(0.4)
        got = {}
        for w in ("recieve", "Zorvath", "quimble", "Pond", "wrongg", "walked"):
            want = w if w in ("recieve", "wrongg") else ""
            wait(lambda: got.update({w: red(w)}) or got[w] == want, 8)
        check("wrong words are marked, names of his games, their other names and places are not", got == {"recieve": "recieve", "Zorvath": "", "quimble": "", "Pond": "", "wrongg": "wrongg", "walked": ""}, got)
        rows = menu("recieve")
        check("the menu begins with what was meant", rows[:1] == ["receive"] and rows[-4:] == ["Cut", "Copy", "Paste", "Select all"], rows)
        pick("receive")
        check("and puts it in, as if typed: it is saved", wait(lambda: me.control.mine.of("alpha").get("note", {}).get("v", "").startswith("receive Zorvath"), 6), me.control.mine.of("alpha"))
        menu("wrongg")
        pick("Add to my words")
        check("a word of his own is kept", wait(lambda: me._read("words.json") == {"words": ["wrongg"], "not": []}, 5), me._read("words.json"))
        wait(lambda: red("wrongg") == "", 8)
        check("and no longer marked", marked[-1:] == [""], marked[-3:])
        rows = menu("Zorvath")
        pick("Remove from my words")
        check("a game's name can be taken out", "Remove from my words" in rows and wait(lambda: me._read("words.json") == {"words": ["wrongg"], "not": ["zorvath"]}, 5), (rows, me._read("words.json")))
        got.clear()
        aside()  # Chromium marks no word the caret stands in
        time.sleep(1)
        wait(lambda: got.update({"Zorvath": red("Zorvath")}) or got["Zorvath"] == "Zorvath", 8)
        check("and is marked then", got == {"Zorvath": "Zorvath"}, (got, js("window.pywebview.api.win_words(['Zorvath'])"), js("document.activeElement.id")))
        b.games[2]["name"] = "Wrumbel"
        n = len(marked)
        check("not a name yet", js("window.pywebview.api.win_words(['wrumbel','quimble','wrongg'])") == ["wrumbel"])
        b.write()
        check("a new game's name counts as soon as it is in the list", wait(lambda: js("window.pywebview.api.win_words(['wrumbel'])") == [], 12))
        js("(n=>{n.value='Snarfblat';n.dispatchEvent(new Event('input'));n.dispatchEvent(new Event('blur'))})(document.getElementById('my-name'))")
        check("and one he types himself", wait(lambda: js("window.pywebview.api.win_words(['snarfblat'])") == [], 8))
        js("(n=>{n.focus();n.setSelectionRange(0,7)})(document.getElementById('my-note'))")
        check("Copy in a field: the kit's menu", t.right("#my-note") is True and wait(lambda: "Copy" in t.menu(), 3) and t.pick("Copy") is True and wait(lambda: me.shell.do("board") == "receive", 4), me.shell.do("board"))
        js("(()=>{const n=document.querySelector('#g-left li').firstChild,r=document.createRange();r.setStart(n,0);r.setEnd(n,3);const s=getSelection();s.removeAllRanges();s.addRange(r)})()")
        check("marked text in the details: Copy", t.right("#g-left li", "getSelection().getRangeAt(0).getBoundingClientRect().left+3", "getSelection().getRangeAt(0).getBoundingClientRect().top+4") is True and wait(lambda: t.menu() == ["Copy"], 3), t.menu())
        t.key("Escape")
        t.click("#gear")
        js("[...document.querySelectorAll('.setgrid .setrow')].find(n=>n.textContent.includes('misspelled')).querySelector('.switch').click()")
        check("switched off in Settings: nothing is wrong any more", wait(lambda: js("window.pywebview.api.win_words(['wrungle'])") == [], 5) and wait(lambda: me._read("settings.json").get("spelling") is False, 5))
        t.click("#gear")
    try:
        session(b, steps)
        log = b.data / "app.log"
        check("nothing in the log", not log.exists(), log.read_text() if log.exists() else "")
    finally:
        b.clean()
    return end()


def kit():
    """The shared files are the kit's, unchanged."""
    sync = Path(os.environ.get("CHECKPOINT_KIT") or r"D:\claude\claude app\kit") / "sync.py"  # another kit: only for a build made ahead of it
    if not sync.is_file():
        print(f"FAIL  no kit at {sync}, so the copies can't be compared\n1 failed")
        return 1
    return subprocess.run([sys.executable, "-B", str(sync), "--check", str(HERE.parent)]).returncode


def end():
    print(f"{len(bad)} failed" if bad else "all ok")
    return 1 if bad else 0


if __name__ == "__main__":
    parts = {"kit": kit, "closing": closing, "again": again, "left": left, "more": more, "words": words, "place": place, "places": places}
    sys.exit(parts[sys.argv[1]]() if len(sys.argv) > 1 else main())
