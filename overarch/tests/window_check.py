"""The real hub window, hidden (not to be seen, never active, no taskbar button), with dummy apps and temporary data.
Run: python tests/window_check.py (about a minute), or one part: place, signout, renew, kit. Prints one line per check, ends with
1 if one failed. How a hub can end and what stays open then: window_end.py."""
import ctypes
import json
import os
import subprocess
import sys
import threading
import time
from collections import deque
from ctypes import wintypes as W
from pathlib import Path

from common import HERE, Bench, wait
from hub import control, winapi
from hub import window as hw

u = ctypes.WinDLL("user32")
u.GetForegroundWindow.restype = W.HWND
bad = []
NO_WINDOW = 0x08000000
# what the page may call: suite.js's messages and the hub's own
NAMES = ["hub_do", "hub_info", "hub_link", "hub_state", "hub_taste", "hub_update", "win_close", "win_drag", "win_frame", "win_fullscreen", "win_min", "win_motion", "win_state", "win_theme",
         "win_zoom"]

last = [""]


def check(name, ok, more=""):
    last[0] = name
    print(("ok    " if ok else "FAIL  ") + name + (f"  {more}" if more and not ok else ""), flush=True)
    if not ok:
        bad.append(name)


def end_page(hub):
    """Ends the page's own process, as a crash would: a child of this window's program, on this test's own profile folder."""
    ask = f"Get-CimInstance Win32_Process -Filter 'ParentProcessId={hub.shell.pid}'|Select-Object Name,ProcessId,CommandLine|ConvertTo-Json"
    out = subprocess.run(["powershell", "-NoProfile", "-Command", ask], capture_output=True, text=True, creationflags=NO_WINDOW).stdout
    got = json.loads(out or "[]")
    got = got if isinstance(got, list) else [got]
    own = f"--user-data-dir={(hub.data / '.window').resolve()} "
    pages = [p["ProcessId"] for p in got if p["Name"] == "electron.exe" and own in (p["CommandLine"] or "").replace('"', "") + " "
             and "--type=renderer " in p["CommandLine"]]
    for pid in pages:
        subprocess.run(["taskkill", "/F", "/PID", str(pid)], capture_output=True, creationflags=NO_WINDOW)
    return len(pages)


def out_window(pid=0):
    'Details left out.'
    found, got, name = [], W.DWORD(), ctypes.create_unicode_buffer(64)

    def each(h, _l):
        u.GetWindowThreadProcessId(W.HWND(h), ctypes.byref(got))
        u.GetClassNameW(W.HWND(h), name, 64)
        if got.value == (pid or os.getpid()) and name.value == "Overarch.SignOut":
            found.append(h)
        return True
    u.EnumWindows(ctypes.WINFUNCTYPE(W.BOOL, W.HWND, W.LPARAM)(each), 0)
    return W.HWND(found[0]) if len(found) == 1 else None


def end_session(h, msg, really):
    """Windows' sign-out message to one of a test's own windows; its answer."""
    got = ctypes.c_size_t(9)
    return got.value if h and u.SendMessageTimeoutW(h, msg, really, 0, 2, 8000, ctypes.byref(got)) else "none"


def tied():
    """Whether Windows lets nothing started here out of the job these tests run in. Then the hub's log has to say so."""
    try:
        subprocess.Popen([sys.executable, "-c", ""], creationflags=control.BREAKAWAY | NO_WINDOW).wait()
        return False
    except PermissionError:
        print("      nothing started here can leave its job: the hub's log line about that is allowed", flush=True)
        return True


TIED = tied()


def log_of(data):
    """The entries of a hub's app.log without their time lines, and without the one that is right where TIED is true."""
    f = Path(data) / "app.log"
    return [x for x in (f.read_text(encoding="utf-8").splitlines() if f.exists() else []) if x.strip() and not x.startswith("---")
            and not (TIED and ": started without breakaway, so it can end together with what started " in x)]


def monitor(hwnd):
    class Info(ctypes.Structure):
        _fields_ = [("size", W.DWORD), ("all", W.RECT), ("work", W.RECT), ("flags", W.DWORD)]
    m = Info(size=ctypes.sizeof(Info))
    u.MonitorFromWindow.restype = W.HMONITOR
    u.GetMonitorInfoW(W.HMONITOR(u.MonitorFromWindow(W.HWND(hwnd), 2)), ctypes.byref(m))
    return [m.all.left, m.all.top, m.all.right, m.all.bottom]


class Focus:
    """Stops the test at once when its hidden window takes the keyboard, and says what was in front just before."""

    def __init__(self, hwnd, clean):
        self.hwnd, self.clean, self.done, self.seen = hwnd, clean, threading.Event(), deque(maxlen=6)
        threading.Thread(target=self._watch, daemon=True).start()

    def _watch(self):
        at = None
        while not self.done.wait(0.05):
            h = u.GetForegroundWindow()
            if h != at:
                at, pid, name = h, W.DWORD(), ctypes.create_unicode_buffer(64)
                u.GetWindowThreadProcessId(W.HWND(h), ctypes.byref(pid))
                u.GetClassNameW(W.HWND(h), name, 64)
                self.seen.append((time.strftime("%I:%M:%S %p"), h, name.value, winapi.process_names().get(pid.value, "?"), "during: " + last[0]))
            if h and h == self.hwnd():
                print("FAIL  took the focus, stopped at once after:", last[0], "; in front before:", list(self.seen), flush=True)
                self.clean()
                os._exit(1)


def main():
    b = Bench()
    one = b.app("one", {"old_name": "Uno", "about": "<img src=x onerror=window.pwned=1>",
                        "version": {"file": "v.json", "key": "version"},
                        "wordmark": {"dark": "d.svg", "light": "l.svg", "baseline": 320},
                        "updated": {"record": "r.json", "time": "at"}})
    (one / "v.json").write_text('{"version": "1.0.0"}')
    (one / "r.json").write_text('{"at": 1767225600}')
    svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 640 420"><path fill="#4b76ff" d="M0,0H640V320H0Z"/></svg>'
    (one / "d.svg").write_text(svg)
    (one / "l.svg").write_text(svg.replace("#4b76ff", "#111115"))
    b.hub_extra = {"version": {"file": "hub.json", "key": "version"}}
    (b.root / "hub.json").write_text('{"version": "1.0.0"}')
    b.app("two", linger=1, life=240)
    three = b.app("three", refuse=True, life=240)
    b.beta("three")
    hub = hw.Hub(b.write(), b.root / "_data", hidden=True, control_kw=b.seams())
    hub.control.ask_after = 1.5

    def drive(hub):
        wait(lambda: hub.shell, 30)
        js = hub.shell.js
        text = lambda sel: js(f"(document.querySelector({json.dumps(sel)})||{{}}).textContent")
        card = lambda i, part: f"document.querySelectorAll('.card')[{i}].querySelector('{part}')"
        badge = lambda i: js(card(i, '.badge') + ".textContent")
        click = lambda i, label: js(f"[...document.querySelectorAll('.card')[{i}].querySelectorAll('button')]"
                                    f".find(b=>b.textContent==='{label}'||b.title.startsWith('{label}')).click()")
        try:
            check("window opens", hub.ready.wait(30))
            check("page gets the state", wait(lambda: text("#count") == "0 of 3 open", 15), text("#count"))
            check("title is not the novel app's", hub.title == "Overarch hub test")
            check("text stays text", js("window.pwned===undefined && !document.querySelector('.about img')") is True)
            check("no old name on the tile", "Uno" not in (text(".card") or "") and "Still called" not in (text("#grid") or ""))
            seen = lambda i, look: js(f"(()=>{{const n={card(i, '.word.' + look)};"
                                      "return !!n&&n.complete&&n.naturalWidth>0&&n.getBoundingClientRect().width>0})()")
            looks = lambda: [seen(0, "dark"), seen(0, "light")]
            own = "light" if js("document.documentElement.classList.contains('light')") else "dark"
            want = [own == "dark", own == "light"]
            check("the drawn name shows, in the window's look", wait(lambda: looks() == want, 8), f"{own} {looks()}")
            check("the typed name stays for screen readers", text(".card h2") == "One"
                  and js(card(0, '.name') + ".getBoundingClientRect().width") <= 1)
            check("no drawn name, the typed one", text(".card:nth-child(2) h2") == "Two"
                  and js(card(1, '.name') + ".getBoundingClientRect().width") > 10)
            js("document.documentElement.classList.toggle('light')")
            check("the other look has its own", wait(lambda: looks() == want[::-1], 5), str(looks()))
            js("document.documentElement.classList.toggle('light')")
            js(card(0, '.word.dark') + ".dispatchEvent(new Event('error'))")
            check("a picture that will not draw: the typed name", looks() == [False, False]
                  and js(card(0, '.name') + ".getBoundingClientRect().width") > 10)
            ver = lambda i: js(card(i, '.ver') + ".textContent")
            check("versions shown", ver(0) == "v1.0.0" and text("#wver") == "v1.0.0", f"{ver(0)!r} {text('#wver')!r}")
            off = js("(()=>{const r=s=>document.querySelector(s).getBoundingClientRect(),m=b=>b.left+b.width/2,"
                     "l=r('.wlogo svg'),v=r('#wver');return [Math.abs(m(l)-innerWidth/2),Math.abs(m(v)-m(l)),v.top-l.bottom,"
                     "r('.tbar').bottom-v.bottom,l.top]})()")
            check("logo centred, its number centred below", off[0] <= 1 and off[1] <= 1 and min(off[2:]) >= 0, str(off))
            check("logo on its line in a 42px bar", js("document.querySelector('.tbar').offsetHeight") == 42 and abs(off[4] - 6) <= 1
                  and off[3] >= 1, str(off))
            check("no number, nothing shown", ver(1) == "" and js(card(1, '.ver') + ".hidden") is True)
            check("the date is not called a version", (text(".meta") or "").startswith("Updated "), text(".meta"))
            (one / "v.json").write_text('{"version": "1.2.0"}')
            check("a new number shows while open", wait(lambda: ver(0) == "v1.2.0", 8), ver(0))
            (one / "v.json").write_text('{"version": "<img src=x onerror=window.pwned=1>"}')
            check("odd text shows nothing", wait(lambda: ver(0) == "", 8) and js("window.pwned===undefined") is True, ver(0))
            check("no taskbar button, never active, switched off", u.GetWindowLongW(W.HWND(hub.hwnd), -20) & 0x08000080 == 0x08000080 and not u.IsWindowEnabled(W.HWND(hub.hwnd)))

            mine = [w for w in winapi.top_windows() if w["hwnd"] == hub.hwnd]
            check("its own window counts as this program's", len(mine) == 1 and mine[0]["shell"] and mine[0]["pid"] == os.getpid(), mine)
            check("and is none of the apps", text("#count") == "0 of 3 open" and [badge(i) for i in range(3)] == ["Closed"] * 3)

            click(0, "Open")
            check("Open button opens", wait(lambda: badge(0) == "Open", 20), badge(0))
            check("button says Show, Close is on", wait(lambda: js(card(0, '.main') + ".textContent") == "Show"
                  and js(card(0, '.acts') + ".children[2].disabled") is False, 6))
            paint = lambda i: js(f"[...document.querySelectorAll('.card')[{i}].querySelectorAll('.acts .btn:not(.be)')]"
                                 ".map(b=>getComputedStyle(b)).map(s=>s.backgroundColor+' '+s.color)")
            lit = [f"rgb({c}) rgb(17, 17, 21)" for c in ("22, 163, 74", "254, 188, 46", "229, 72, 77")]
            check("open: Show green, Restart yellow, Close red, dark words", wait(lambda: paint(0) == lit, 4), str(paint(0)))
            check("closed: Open blue, the other two plain", not set(x.split(")")[0] for x in paint(1)) & set(x.split(")")[0] for x in lit)
                  and paint(1)[0].startswith("rgb(58, 105, 255)" if own == "dark" else "rgb(47, 91, 255)"), str(paint(1)))
            fade = lambda: js("getComputedStyle(document.querySelector('.card.up .acts .cl')).transitionDuration")
            check("they light up in 440 ms, at once with reduced motion", "0.44s" in fade() and js(
                "(()=>{const r=document.documentElement,h=r.classList.contains('oa-reduced');r.classList.add('oa-reduced');"
                "const p=getComputedStyle(document.querySelector('.card.up .acts .cl')).transitionProperty;"
                "r.classList.toggle('oa-reduced',h);return p})()") == "none", fade())
            b.focused.clear()
            click(0, "Show")
            check("Show brings it forward, once", wait(lambda: len(b.focused) == 1, 8) and len(b.pids("one")) == 1)
            js("(()=>{const q=document.getElementById('q');q.value='tw';q.dispatchEvent(new Event('input'));"
               "document.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter'}))})()")
            check("search and Enter opens", wait(lambda: badge(1) == "Open", 20), badge(1))
            js("document.dispatchEvent(new KeyboardEvent('keydown',{key:'3',ctrlKey:true}))")
            check("Ctrl+3 opens the third", wait(lambda: badge(2) == "Open", 20), badge(2))
            check("count and Open all", text("#count") == "3 of 3 open" and js("document.getElementById('all').disabled") is True)
            # every state the card shows is written down by the page itself: a short one is not missed
            js("(()=>{const c=document.querySelectorAll('.card')[1],s=window.seen=[];new MutationObserver(()=>s.push("
               "[c.querySelector('.badge').textContent,c.classList.contains('up'),c.querySelector('.re').disabled]))"
               ".observe(c,{subtree:true,childList:true,characterData:true,attributes:true})})()")
            click(1, "Restart")
            check("Restart", wait(lambda: len(b.pids("two")) == 2 and badge(1) == "Open", 25), badge(1))
            seen = [s for s in js("window.seen") or [] if s[0] == "Restarting"]
            check("restarting: not lit until it is open again", bool(seen) and all(s[1:] == [False, True] for s in seen), str(seen))
            words = [s[0] for s in js("window.seen") or []]
            words = [w for i, w in enumerate(words) if not i or w != words[i - 1]]
            check("it says Restarting the whole way, then Open", words[words[:1] == ["Open"]:] == ["Restarting", "Open"], str(words))
            click(2, "Close")
            check("an app that asks is said so", wait(lambda: "still open" in (js(card(2, '.msg span') + ".textContent") or ""), 10))
            click(2, "Dismiss")
            check("Dismiss", wait(lambda: js(card(2, '.msg') + ".hidden") is True, 6))
            click(0, "Open its folder")
            check("folder button", wait(lambda: b.folders == [b.root / "one"], 5))
            click(0, "Close")
            check("Close", wait(lambda: badge(0) == "Closed" and not b.alive("one"), 12), badge(0))
            check("closed again: no longer lit", wait(lambda: not set(paint(0)) & set(lit), 4), str(paint(0)))

            be = lambda i, what: js(card(i, '.be') + what)
            side = "[...document.querySelectorAll('.acts')].map(a=>[...a.children].map(x=>x.textContent))"
            check("Beta stands right after Close on every card", js(side + ".every(l=>l.length===5&&l[2]==='Close'&&l[3]==='Beta')") is True, str(js(side)))
            check("no beta: greyed out, and it says why", [be(i, ".disabled") for i in (0, 1)] == [True] * 2
                  and be(0, ".title") == "No beta right now", be(0, ".title"))
            check("a beta: its button is on, with the version of its own file", be(2, ".disabled") is False
                  and be(2, ".title") == "Open the beta, v1.1.0" and ver(2) == "v1.0.0", be(2, ".title"))
            check("not lit by the app being open", be(2, ".classList.contains('on')") is False and badge(2) == "Open")
            count = text("#count")
            click(2, "Beta")
            check("Beta opens it", wait(lambda: be(2, ".classList.contains('on')") is True, 20) and len(b.pids("three/beta")) == 1)
            paint_be = lambda: js(f"(s=>[s.backgroundColor,s.color])(getComputedStyle({card(2, '.be')}))")
            check("open: lit in a colour of its own, dark words", wait(lambda: paint_be()[1] == "rgb(17, 17, 21)", 4)
                  and paint_be()[0] not in [x.split(") ")[0] + ")" for x in lit], str(paint_be()))
            check("it is not counted", text("#count") == count and be(2, ".title") == "Show the beta, v1.1.0", f"{count} {text('#count')}")
            b.focused.clear()
            click(2, "Beta")
            check("Beta brings it forward, once", wait(lambda: b.focused == [b.shown("three/beta")], 8)
                  and len(b.pids("three/beta")) == 1, str(b.focused))
            u.PostMessageW(W.HWND(b.focused[0]), 0x0010, 0, 0)
            check("closed by its own X: no longer lit, the app stays open", wait(lambda: be(2, ".classList.contains('on')") is False, 8)
                  and badge(2) == "Open" and len(b.alive("three")) == 1)
            fits = js("(()=>{const g=document.getElementById('grid'),out=[];for(const w of [390,420,700]){g.style.width=w+'px';"
                      "for(const a of document.querySelectorAll('.acts')){const r=[...a.children].map(x=>x.getBoundingClientRect()),o=a.getBoundingClientRect();"
                      "out.push(r.every((x,i)=>Math.abs(x.top+x.height/2-r[0].top-r[0].height/2)<1&&(!i||x.left-r[i-1].right>=7.5))&&r[4].right<=o.right+.5"
                      "&&[...a.children].every(x=>x.scrollWidth<=x.clientWidth))}}g.style.width='';return out})()")
            check("the buttons fit on one line in the narrowest card", len(fits) == 9 and all(fits), str(fits))

            busy = js("window.tile=document.querySelector('.card');document.getElementById('refresh').click();"
                      "document.getElementById('refresh').getAttribute('aria-busy')")
            check("refresh is busy while it reads, then ready", busy == "true"
                  and wait(lambda: js("document.getElementById('refresh').hasAttribute('aria-busy')") is False, 8), str(busy))
            check("nothing new, the tiles stay as they are", js("window.tile===document.querySelector('.card')") is True)
            check("refresh is a symbol only", text("#refresh").strip() == "" and js("document.getElementById('refresh').title") == "")
            (one / "d.svg").write_text(svg.replace("#4b76ff", "#ff0000"))
            old = js(card(0, '.word.dark') + ".src")
            js("document.getElementById('refresh').click()")
            check("refresh shows a new drawn name", wait(lambda: js(card(0, '.word.dark') + ".src") != old, 8))
            check("the states are still right", wait(lambda: badge(0) == "Closed" and badge(1) == "Open", 6), f"{badge(0)} {badge(1)}")

            n = hub.refused
            js(r"""window.no=0;for(const [n,a] of [['hub_do',['open','C:\\Windows\\notepad.exe']],['hub_do',['run','one']],['hub_do',['open','one','x']],
                ['hub_do',['open',1]],['hub_do',['beta','three:beta']],['hub_do',['open']],['hub_do',[]],['hub_do',[null,null]],['hub_do',[{x:1},'one']],
                ['hub_do',['open','one\n']],['hub_do',['open','a);alert(1']],['hub_do',[['open'],'one']],['hub_info',[1]],['hub_state',['x']]])
                window.pywebview.api[n](...a).catch(()=>window.no++);1""")
            check("odd messages refused, each one answered", wait(lambda: hub.refused == n + 14 and js("window.no") == 14, 6), f"{hub.refused - n} and {js('window.no')} of 14")
            check("and nothing opened by them", badge(0) == "Closed" and len(b.pids("one")) == 1)
            there = js("Object.keys(window.pywebview.api).sort().join()").split(",")
            check("only the named messages are there", there == NAMES, str(there))
            check("no way to the program from the page", js("[typeof require,typeof process,typeof module,typeof window.chrome?.webview].join()") == "undefined,undefined,undefined,undefined")
            check("no text runs as a program in the page", js("(()=>{try{return new Function('return 1')()}catch(e){return e.name}})()") == "EvalError")
            js("window.pywebview.api.hub_do('open','x'.repeat(41000)).catch(e=>{window.long=String(e)});1")
            check("a message that is too long is refused", wait(lambda: "too long" in (js("window.long") or ""), 6))
            order, real = [], hub.control.do
            hub.control.do = lambda action, id="": (time.sleep(0.2 / (len(order) + 1)), order.append(id), {"ok": True})[2]
            js("for(let i=0;i<9;i++)window.pywebview.api.hub_do('dismiss','n'+i);1")
            check("what changes something runs in the order it was asked", wait(lambda: len(order) == 9, 8) and order == [f"n{i}" for i in range(9)], str(order))
            hub.control.do = real
            js("window.here=1")
            for go in ("location.href='https://example.com/'", "window.open('https://example.com/')"):
                before = len(hub.blocked)
                js(go)
                check("blocked: " + go, wait(lambda: len(hub.blocked) > before, 6))
            for go in ("location.href='file:///C:/Windows/win.ini'", "location.href='data:text/html,<p>x'"):
                js(go)  # Chromium refuses these itself, before the hub's own lock is asked
                time.sleep(1)
                check("goes nowhere: " + go, js("window.here") == 1)
            check("page still there", text("h1") == "Apps")
            check("no network", js("fetch('https://example.com/').then(()=>{window.net=1},()=>{window.net=2});1") == 1
                  and wait(lambda: js("window.net") == 2, 6))

            n = hub.refused
            js("""window.no=0;for(const [n,a] of [['win_theme',['blue']],['win_theme',[]],['win_motion',[1]],['win_motion',['true']],
                ['win_frame',[1,2]],['win_frame',[1,-2,true]],['win_frame',[1.5,2,true]],['win_frame',[1,2,0]],['win_drag',['s']],['win_fullscreen',[true]],
                ['win_state',[0]],['win_close',['x']],['win_min',[1]],['win_zoom',[1]]]) window.pywebview.api[n](...a).catch(()=>window.no++);1""")
            check("odd window messages refused", wait(lambda: hub.refused == n + 14 and js("window.no") == 14, 6) and hub.theme == "dark", f"{hub.refused - n} of 14")

            rims = lambda: js("document.querySelectorAll('.rim').length")
            has = lambda c: js(f"document.body.classList.contains('{c}')") is True
            check("the page may move things", js("Suite.still()") is False)
            js("document.getElementById('gear').click()")
            check("Settings opens out of the tiles", rims() > 0 and js("document.getElementById('grid').offsetParent===null") is True)
            check("Settings is there, nothing left moving", wait(lambda: rims() == 0, 3) and js("[...document.querySelectorAll('h1')].pop().textContent") == "Settings"
                  and js("[...document.querySelectorAll('.setgrid h3')].map(n=>n.textContent).join()") == "Look,Claude,App list,Keys,Keys in Taste")
            js("document.querySelector('.setgrid .seg [data-v=light]').click()")
            check("theme is kept", wait(lambda: hub._read("settings.json").get("theme") == "light", 5)
                  and js("document.documentElement.className") == "light")
            js("document.querySelector('.setgrid .switch').click()")
            check("reduce motion is kept", wait(lambda: hub._read("settings.json") == {"theme": "light", "reduce_motion": True}, 5)
                  and js("document.documentElement.classList.contains('oa-reduced') && Suite.still()") is True)
            check("the next start draws it right at once", hub.page().split("class=\"")[1].startswith("light oa-reduced\""))
            js("document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))")
            check("Esc closes Settings, at once", rims() == 0 and js("document.getElementById('grid').offsetParent!==null") is True)
            js("document.getElementById('gear').click();document.querySelector('.setgrid .switch').click();"
               "document.querySelector('#views [data-v=apps]').click()")
            check("full motion again, closed by the Apps tab", wait(lambda: hub._read("settings.json").get("reduce_motion") is False, 5)
                  and js("document.querySelectorAll('h1').length") == 1)

            js("window.said=0;Suite.confirm({title:'Sure',text:'?',ok:'Yes',danger:true}).then(v=>{window.said=v?1:2});1")
            check("a red question opens with its edge moving, on Cancel, and the page behind it rests", js("document.querySelectorAll('.veil > .rim').length") == 1
                  and js("document.querySelector('main').inert && document.activeElement.textContent") == "Cancel")
            js("document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))")
            check("Esc is no", wait(lambda: js("window.said") == 2 and js("!document.querySelector('.veil,.rim') && !document.querySelector('main').inert") is True, 3))
            js("Suite.menu(document.getElementById('all'),[{text:'One',on:true},'-',{text:'Two',run(){window.said=3}}]);1")
            grown = js("(()=>{const m=document.querySelector('.menu'),h=m.offsetHeight,x=[...m.querySelectorAll('.menu-edge')];x.forEach(n=>n.style.display='none');"
                       "const was=m.offsetHeight;x.forEach(n=>n.style.display='');return [x.length,h-was]})()")
            check("a menu's scroll arrows take no room", grown == [2, 0], grown)
            time.sleep(0.6)
            js("for(const key of ['ArrowDown','Enter'])document.activeElement.dispatchEvent(new KeyboardEvent('keydown',{key,bubbles:true}))")
            check("a menu works by keys and goes away", wait(lambda: js("window.said") == 3 and js("!document.querySelector('.menu')") is True, 3))

            r = W.RECT()
            u.GetWindowRect(W.HWND(hub.hwnd), ctypes.byref(r))
            size = (r.right - r.left, r.bottom - r.top)
            for want in (1, 0):
                js("document.getElementById('wzoom').click()")
                check("maximize" if want else "restore", wait(lambda: bool(u.IsZoomed(W.HWND(hub.hwnd))) == bool(want), 6))
                wait(lambda: js("document.body.classList.contains('maxed')") is bool(want), 5)
                time.sleep(0.5)
            u.GetWindowRect(W.HWND(hub.hwnd), ctypes.byref(r))
            check("same size after restore", (r.right - r.left, r.bottom - r.top) == size, f"{size} {r.right-r.left}x{r.bottom-r.top}")

            def rect():
                u.GetWindowRect(W.HWND(hub.hwnd), ctypes.byref(r))
                return [r.left, r.top, r.right, r.bottom]
            screen = lambda: monitor(hub.hwnd)
            shown = lambda: wait(lambda: not hub.full.hidden, 6)
            time.sleep(0.6)
            for big in (False, True):  # from the usual size, then from maximized
                if big:
                    js("document.getElementById('wzoom').click()")
                    wait(lambda: bool(u.IsZoomed(W.HWND(hub.hwnd))) and has("maxed"), 6)
                    shown()
                    time.sleep(0.5)
                was, name = rect(), "maximized" if big else "usual size"
                hub.full.log.clear()
                js("document.getElementById('wfull').click()")
                check(f"full screen from {name}", wait(lambda: hub.full.on and rect() == screen() and has("fs"), 6) and shown(), str(rect()))
                time.sleep(0.3)
                inner = js("[Math.round(innerWidth*devicePixelRatio),Math.round(innerHeight*devicePixelRatio)]")
                check("the page fills it", inner == [r.right - r.left, r.bottom - r.top], str(inner))
                check("its button says how to leave", js("document.getElementById('wfull').title") == "Exit full screen (F11)")
                hub.save_place()
                check("the place kept is the one from before", hub._read("window.json")["max"] is big)
                js("document.dispatchEvent(new KeyboardEvent('keydown',{key:'%s',bubbles:true}))" % ("F11" if big else "Escape"))
                check("F11 leaves it" if big else "Esc leaves it", wait(lambda: not hub.full.on and not has("fs"), 6) and shown() and rect() == was,
                      f"{was} {rect()}")
                check("still maximized after it" if big else "not maximized", bool(u.IsZoomed(W.HWND(hub.hwnd))) is big)
                time.sleep(0.5)
                ev = list(hub.full.log)
                why = [e["why"] for e in ev if e["ev"] == "reveal"]
                check("both switches were shown by the page or the morph, not by the clock", len(why) == 2 and "timeout" not in why, str(ev))
                staged = [e["stage"] for e in ev if e["ev"] == "cloak"]
                print(f"      {name}: morph {staged}, shown by {why}, {ev[0].get('path')}")
            js("document.getElementById('wzoom').click()")
            wait(lambda: not u.IsZoomed(W.HWND(hub.hwnd)) and not has("maxed"), 6)
            shown()
            time.sleep(0.5)
            check("the usual size again", (rect()[2] - r.left, r.bottom - r.top) == size, str(rect()))

            code = (f"import sys;sys.path[:0]=[{str(HERE.parent)!r},{str(HERE)!r}];import no_box;no_box.forbid();from hub import window as w;from pathlib import Path;"
                    f"h=w.Hub(Path({str(b.root / 'apps.json')!r}),Path({str(b.root / '_data')!r}),hidden=True);"
                    f"h.app_id={hub.app_id!r};print(h.run())")
            out = subprocess.run([sys.executable, "-B", "-c", code], capture_output=True, text=True, timeout=40, creationflags=NO_WINDOW)
            check("a second hub shows the first and ends", out.stdout.strip() == "0" and wait(lambda: hub.brought == 1, 5), out.stderr)
            js("window.old=1")
            hub.redraw()
            check("the page can be drawn anew", wait(lambda: js("window.old===undefined && document.querySelectorAll('.card').length") == 3
                  and text("#count") == "2 of 3 open", 15), text("#count"))
            js("window.old=1")
            check("the page's process is ended", end_page(hub) == 1 and wait(lambda: not hub.here.is_set(), 10))
            check("page comes back after a crash", wait(lambda: hub.here.is_set(), 30) and wait(
                lambda: js("window.old===undefined && document.querySelectorAll('.card').length") == 3 and text("#count") == "2 of 3 open", 15))
            d = json.loads((b.root / "apps.json").read_text())
            d["apps"].append({**d["apps"][0], "id": "four", "name": "Four"})
            (b.root / "apps.json").write_text(json.dumps(d))
            check("a fifth app is one edit", wait(lambda: js("document.querySelectorAll('.card').length") == 4, 8))
            (b.root / "apps.json").write_text("{ oops")
            check("a broken list is said, cards stay", wait(lambda: "cannot be read" in (text("#banner") or ""), 8)
                  and js("document.querySelectorAll('.card').length") == 4)
        except Exception as e:
            check("the check itself", False, repr(e))
        finally:
            try:
                js("setTimeout(()=>document.getElementById('wclose').click(),200);1")
            except Exception as e:
                check("the page answers its close button", False, repr(e))
            closed = wait(lambda: not u.IsWindow(W.HWND(hub.hwnd)), 20)
            check("closes from its own button", closed)
            if not closed:
                hub.shell.kill()
    focus = Focus(lambda: hub.hwnd, b.clean)
    try:
        check("ends cleanly", hub.run(drive) == 0)
        focus.done.set()
        time.sleep(1)
        check("open apps stay open when the hub closes", len(b.alive("two")) == 1 and len(b.alive("three")) == 1,
              f"ended by their own clock: {[i for i in ('two', 'three') if (b.root / i / 'aged').exists()]}, "
              f"started: {b.pids('two')} {b.pids('three')}, alive: {b.alive('two')} {b.alive('three')}")
        rest = log_of(b.root / "_data")
        check("the crash is in the log, nothing else", len(rest) == 1 and "page-gone" in rest[0] and not hub.lost, "\n".join(rest[-12:]))
        check("no WebView2 profile, the shared window's own", not (b.root / "_data" / ".webview").exists() and (b.root / "_data" / ".window").is_dir())
        check("nothing of pywebview is loaded", not {"webview", "clr"} & set(sys.modules))
    finally:
        focus.done.set()
        b.clean()
    print(f"{len(bad)} failed" if bad else "all ok")
    return 1 if bad else 0


def place():
    """A hub that was closed maximized opens maximized, and restoring gives back the place it had before."""
    b = Bench()
    b.app("one")
    p = b.write()
    (b.root / "_data").mkdir()
    rect = [120, 90, 920, 740]
    (b.root / "_data" / "window.json").write_text(json.dumps({"rect": rect, "max": True}))
    hub = hw.Hub(p, b.root / "_data", hidden=True, control_kw=b.seams())

    def drive(hub):
        up = hub.ready.wait(30)
        h, js = W.HWND(hub.hwnd), hub.shell.js
        try:
            check("opens maximized", up and wait(lambda: u.IsZoomed(h), 5))
            js("setTimeout(()=>document.getElementById('wzoom').click(),200);1")
            r = W.RECT()
            wait(lambda: not u.IsZoomed(h), 8)
            time.sleep(0.5)
            u.GetWindowRect(h, ctypes.byref(r))
            check("restores to the old place", [r.left, r.top, r.right, r.bottom] == rect, str([r.left, r.top, r.right, r.bottom]))
            js("setTimeout(()=>document.getElementById('wzoom').click(),200);1")
            check("maximizes again", wait(lambda: u.IsZoomed(h), 8))
        finally:
            js("setTimeout(()=>document.getElementById('wclose').click(),50);1")
            if not wait(lambda: not u.IsWindow(h), 20):
                check("closes", False)
                hub.shell.kill()
    focus = Focus(lambda: hub.hwnd, b.clean)
    try:
        hub.run(drive)
        check("saved maximized with the old place", hub._read("window.json") == {"rect": rect, "max": True}, str(hub._read("window.json")))
        check("nothing in the log", not log_of(b.root / "_data"), log_of(b.root / "_data"))
    finally:
        focus.done.set()
        b.clean()
    print(f"{len(bad)} failed" if bad else "all ok")
    return 1 if bad else 0


def signout():
    """Windows signs out: never held up, and the place and the app's own last step are done before the end."""
    b = Bench()
    b.app("one")
    p = b.write()
    hub = hw.Hub(p, b.root / "_data", hidden=True, control_kw=b.seams())
    ended = []
    hub.signing_out = lambda: ended.append(1)
    kept = b.root / "_data" / "window.json"

    def drive(hub):
        up = hub.ready.wait(30)
        h, out = W.HWND(hub.hwnd), out_window()
        try:
            check("window opens", up)
            kept.unlink(missing_ok=True)
            asks = [end_session(x, 0x0011, 0) for x in (h, out)]  # WM_QUERYENDSESSION, to the window and to the program's unseen one
            check("signing out is not held up", asks == [1, 1], str(asks))
            end_session(out, 0x0016, 0)  # WM_ENDSESSION, called off by another program
            check("called off: nothing ends", not ended and not kept.exists() and bool(u.IsWindow(h)))
            t0 = time.monotonic()
            end_session(out, 0x0016, 1)
            check("done before Windows goes on", ended == [1] and kept.exists() and time.monotonic() - t0 < 4, str((ended, kept.exists(), time.monotonic() - t0)))
            check("place saved, last step done", wait(lambda: ended == [1] and kept.exists(), 5), str((ended, kept.exists())))
        finally:
            u.PostMessageW(h, 0x0010, 0, 0)
            if not wait(lambda: not u.IsWindow(h), 20):
                check("closes", False)
                hub.shell.kill()
    focus = Focus(lambda: hub.hwnd, b.clean)
    try:
        hub.run(drive)
        check("nothing in the log", not log_of(b.root / "_data"), log_of(b.root / "_data"))
    finally:
        focus.done.set()
        b.clean()
    print(f"{len(bad)} failed" if bad else "all ok")
    return 1 if bad else 0


def renew():
    """Refresh with a newer hub on the disk: the new one opens first, then this one closes; a new one that fails changes nothing."""
    b = Bench()
    b.app("one")
    b.hub_extra = {"version": {"file": "hub.json", "key": "version"}}
    (b.root / "hub.json").write_text('{"version": "1.0.0"}')
    hub = hw.Hub(b.write(), b.root / "_data", hidden=True, control_kw=b.seams())
    check("a hidden hub starts nothing by itself", hub.again_command is None)
    note = b.root / "started.txt"
    code = f"""
import sys, threading, time
sys.path[:0] = [{str(HERE.parent)!r}, {str(HERE)!r}]
from pathlib import Path
import no_box
from hub import window as hw
no_box.forbid()
hub = hw.Hub(Path({str(b.root / 'apps.json')!r}), Path({str(b.root / '_data')!r}), hidden=True)
hub.app_id = {hub.app_id!r}
def drive(h):
    ok = h.ready.wait(30)
    open({str(note)!r}, 'a').write(f'open {{ok}} {{time.time()}} {{h.shell.proc.args[1][-9:]}} ')
    time.sleep(6)
    h.shell.post("close")
hub.run(drive)
"""
    hub.again_command = [sys.executable, "-c", "raise SystemExit(5)"]
    closed = [0.0]
    hub_closed = lambda: closed.__setitem__(0, time.time())

    def drive(hub):
        press = "setTimeout(()=>document.getElementById('refresh').click(),200);1"
        try:
            check("window opens", hub.ready.wait(30) and wait(lambda: hub.shell.js("document.querySelectorAll('.card').length") == 1, 10))
            hub.shell.js(press)
            time.sleep(2)
            check("same version: it stays open", bool(u.IsWindow(W.HWND(hub.hwnd))) and not hub.again)
            calm = lambda: hub.shell.js("document.getElementById('refresh').hasAttribute('aria-busy')") is False
            check("the button is ready again", wait(calm, 20))  # a click while it still reads does nothing
            (b.root / "hub.json").write_text('{"version": "1.1.0"}')
            hub.shell.js(press)
            log = b.root / "_data" / "app.log"  # a line about the job can stand there before the one that says how it went
            check("a new one that fails: this one stays, as the only hub", wait(lambda: log.exists() and "did not open" in log.read_text("utf-8"), 20)
                  and wait(lambda: not hub.again and hub.mutex, 5) and u.IsWindow(W.HWND(hub.hwnd)) and hw.find_window(hub.app_id) == hub.hwnd)
            log.unlink()
            hub.again_command = [sys.executable, "-c", code]
            wait(calm, 20)
            hub.shell.js(press)
            check("newer version: this one closes", wait(lambda: not u.IsWindow(W.HWND(hub.hwnd)), 40 + hw.FREE_WAIT))
            hub_closed()
        finally:
            if u.IsWindow(W.HWND(hub.hwnd)):
                hub.shell.post("close")
    focus = Focus(lambda: hub.hwnd, b.clean)
    try:
        check("ends cleanly", hub.run(drive) == 0)
        wait(note.exists, 15)
        wait(lambda: closed[0], 10)
        said = note.read_text().split() if note.exists() else []
        check("and only after the new one was open", said[:2] == ["open", "True"] and len(said) == 4 and float(said[2]) < closed[0], str((said, closed)))
        check("the two never share the window's files", said[3:] == [".window-2"] and hub.shell.proc.args[1].endswith(".window"), str(said))
        time.sleep(8)  # the new one closes by itself
        check("nothing in the log", not log_of(b.root / "_data"), log_of(b.root / "_data"))
        check("its place is kept", bool(hub._read("window.json").get("rect")))
    finally:
        focus.done.set()
        b.clean()
    print(f"{len(bad)} failed" if bad else "all ok")
    return 1 if bad else 0


def kit():
    """The shared files are the kit's, unchanged."""
    sync = Path(r"D:\claude\claude app\kit\sync.py")
    if not sync.is_file():
        print(f"FAIL  the kit is not at {sync}")
        return 1
    return subprocess.run([sys.executable, "-B", str(sync), "--check", str(HERE.parent)]).returncode


if __name__ == "__main__":
    sys.exit(kit() if "kit" in sys.argv else place() if "place" in sys.argv else signout() if "signout" in sys.argv else renew() if "renew" in sys.argv else main())
