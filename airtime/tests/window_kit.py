"""The kit's parts as this app uses them, in the real window, hidden, on a temporary copy with one real video: opens where it was
left, back, text size, red lines and the text menu in the note, and a video dragged out (the kit's stand-in for Windows' part of
the drag). The mouse is the kit's own stand-in, which reaches only this window. Run: python -B tests/window_kit.py"""
import ctypes
import json
import os
import re
import sys
import tempfile
import threading
import time
import traceback
from ctypes import wintypes as W
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path[:0] = [str(HERE.parent), str(HERE)]
sys.dont_write_bytecode = True
sys.stdout.reconfigure(errors="replace")  # a failure must be readable whatever signs it holds
import sandbox  # noqa: E402
from app.window import Shell  # noqa: E402
from window_check import DRAFT, bad, check, last, u, wait  # noqa: E402
from window_screens import FITS  # noqa: E402

# title bar, window buttons, edges: where they belong, and nothing lies over them
LINED = """(()=>{const b=document.querySelector('.chrome').getBoundingClientRect(),o=[];
  if(b.left||b.top||Math.abs(b.right-innerWidth)>1)o.push('bar '+b.right+' of '+innerWidth);
  for(const s of ['#wmin','#wzoom','#wclose','#wfull','#gear']){const r=document.querySelector(s).getBoundingClientRect(),n=document.elementFromPoint(r.left+r.width/2,r.top+r.height/2);if(!n||!n.closest(s))o.push(s+' covered');if(r.right>innerWidth||r.bottom>b.bottom)o.push(s+' outside')}
  for(const s of ['.rz.n','.rz.nw','.rz.ne'])if(document.querySelector(s).getBoundingClientRect().top!==0)o.push(s);
  if(document.documentElement.scrollWidth>innerWidth)o.push('too wide');return o})()"""


class Kit(Shell):
    def __init__(self, *a, **k):
        self.news = []
        super().__init__(*a, **k)

    def window_event(self, m):
        self.news.append(m)
        super().window_event(m)

    def of(self, ev):
        return [m for m in self.news if m.get("ev") == ev]


def drive_with(steps):
    def drive(sh):
        js = sh.shell.js
        try:
            check("window opens", sh.ready.wait(40))
            check("everything is read", wait(lambda: js("!!S.d") is True, 60))
            js("window.wrong=[];addEventListener('error',e=>wrong.push(e.message));addEventListener('unhandledrejection',e=>wrong.push(String(e.reason)));1")
            for step in steps:  # one that breaks off doesn't hide what the next ones find
                try:
                    step(sh, js, lambda sel: js(f"(document.querySelector({json.dumps(sel)})||{{}}).textContent") or "")
                except Exception as e:
                    check(f"{step.__name__}, the check itself", False, f"{e!r} line {[f.lineno for f in traceback.extract_tb(e.__traceback__) if f.filename == __file__]}")
            check("no error at all", js("JSON.stringify(wrong)") == "[]", js("JSON.stringify(wrong)"))
            wait(lambda: js("!reading") is True, 60)
        except Exception as e:
            check("the check itself", False, repr(e))
        finally:
            try:
                js("setTimeout(()=>document.getElementById('wclose').click(),200);1")
            except Exception as e:
                print("the page doesn't answer:", e)
            if not wait(lambda: not u.IsWindow(W.HWND(sh.hwnd)), 20):
                check("closes", False)
                sh.shell.kill()
    return drive


def mouse(sh, kind, x, y, button="left", held=True):
    sh.shell.do("stand", what="input", event={"type": kind, "button": button, "x": round(x), "y": round(y), **({"clickCount": 1} if kind != "mouseMove" else {"modifiers": ["leftButtonDown"] if held else []})})


def hands(js):
    """Keys and the mouse's side button as events, and the middle of something on the page."""
    def key(k, on="document.body", **mods):
        js(f"{on}.dispatchEvent(new KeyboardEvent('keydown',{json.dumps({'key': k, 'bubbles': True, 'cancelable': True, **mods})}));1")
        time.sleep(0.3)

    def side(on="document.body"):
        js(f"{on}.dispatchEvent(new MouseEvent('mouseup',{{button:3,bubbles:true,cancelable:true}}));1")
        time.sleep(0.4)

    def middle(sel):
        return js(f"(()=>{{const n=document.querySelector({json.dumps(sel)});n.scrollIntoView({{block:'center'}});const r=n.getBoundingClientRect();return [r.left+r.width/2,r.top+r.height/2]}})()")
    return key, side, middle


def back(sh, js, text):
    key, side, middle = hands(js)
    check("a first start opens on Today", text("h1") == "Today")
    js("go('calendar');calMode('month');1")
    wait(lambda: js("document.querySelectorAll('.mev').length>0") is True, 5)
    js("$('scroller').scrollTop=60;document.querySelector('.mev').click();1")  # the day it lies in
    wait(lambda: js("cal.mode") == "day", 5)
    js("document.querySelector('.row[data-vid]').click();1")
    check("a video opens from the day", wait(lambda: js("!!document.getElementById('sheet')") is True, 5))
    side("document.getElementById('sheet')")
    check("the side button closes it: the list it came from", wait(lambda: js("!document.getElementById('sheet')") is True, 5) and js("cal.mode") == "day")
    key("ArrowLeft", altKey=True)
    check("Alt Left goes back to the month, as far down as it was", wait(lambda: js("cal.mode") == "month" and js("$('scroller').scrollTop") == 60, 5), js("$('scroller').scrollTop"))
    js("document.getElementById('gear').click()")
    wait(lambda: js("!!document.querySelector('.setgrid')") is True, 5)
    side()
    check("in Settings, back leaves Settings first", wait(lambda: js("!document.querySelector('.setgrid')") is True and text("h1") == "Calendar", 5))
    key("f", ctrlKey=True)
    check("Ctrl F goes to the search", js("document.activeElement.id") == "q")
    key("ArrowLeft", on="document.activeElement", altKey=True)
    check("not out of a field", text("h1") == "Calendar" and js("cal.mode") == "month")
    js("document.activeElement.blur();1")
    side()
    check("one more: Today", wait(lambda: text("h1") == "Today", 5))
    side()
    check("no further back than that", text("h1") == "Today")
    key(",", ctrlKey=True)
    check("Ctrl , opens Settings, with the text size and the spelling", wait(lambda: "Text size" in text(".setgrid"), 5) and "Mark misspelled words" in text(".setgrid"), text(".setgrid"))
    js("Suite.settings(false);1")


def dragging(sh, js, text):
    key, side, middle = hands(js)
    js(f"toDraft('{DRAFT}');1")
    wait(lambda: js("!!document.querySelector('.dragout')") is True, 5)
    log = sh.content / "analytics" / "approvals.jsonl"
    before = len(log.read_text(encoding="utf-8").splitlines())

    def drag(sel, hold=6.0):
        """Down, a short way, and held until the kit's stand-in has the file or the page says why not. Returns the files."""
        n, m, said = len(sh.of("dragged")), len(sh.of("drag-end")), js("document.querySelectorAll('.toast').length")
        js("document.querySelectorAll('.toast').forEach(t=>t.remove());1")
        x, y = middle(sel)
        time.sleep(0.2)
        mouse(sh, "mouseMove", x, y, held=False)
        mouse(sh, "mouseDown", x, y)
        for i in range(1, 6):
            mouse(sh, "mouseMove", x + 4 * i, y + 3 * i)
            time.sleep(0.05)
        wait(lambda: len(sh.of("drag-end")) > m or any(w in text(".toasts") for w in ("stays here", "has changed since", "let go")), hold)
        mouse(sh, "mouseUp", x + 20, y + 15)
        time.sleep(0.3)
        return [Path(f).name for d in sh.of("dragged")[n:] for f in d["files"]], text(".toasts"), said
    v = "document.querySelector('article video')"
    wait(lambda: js(f"{v}.readyState>=1") is True, 20)
    for sel in (".dragout", "article video"):
        got = drag(sel, 25)
        check(f"not approved, {sel}: nothing is handed over, and it says why", got[0] == [] and "The file has changed since you approved it" in got[1], got)
    check("a refused drag is no press on the video", js(f"{v}.paused") is True)
    x, y = middle("article video")
    mouse(sh, "mouseDown", x, y)
    mouse(sh, "mouseUp", x, y)
    check("a press on it still plays", wait(lambda: js(f"!{v}.paused") is True, 5))
    js(f"{v}.pause();1")
    check("the button looks switched off and says why", js("document.querySelector('.dragout').getAttribute('aria-disabled')") == "true" and "Only a video you approved" in js("document.querySelector('.dragout').title"))
    js("document.querySelector('[data-act=approve]').click()")
    wait(lambda: js("!!document.getElementById('askyes')&&!document.getElementById('askyes').disabled") is True, 10)
    js("document.getElementById('askyes').click()")
    wait(lambda: "Approved" in text(".toasts") and js("!reading") is True, 60)
    js(f"toDraft('{DRAFT}');draw();1")
    for sel in (".dragout", "article video"):
        got = drag(sel, 25)
        check(f"approved, {sel}: the finished file is handed over", got[0] == [f"{DRAFT}.mp4"], got)
    x, y = middle(".dragout")
    n = len(sh.of("dragged"))
    mouse(sh, "mouseMove", x, y, held=False)
    mouse(sh, "mouseDown", x, y)
    mouse(sh, "mouseMove", x + 6, y + 6)
    mouse(sh, "mouseMove", x + 12, y + 9)
    mouse(sh, "mouseUp", x + 12, y + 9)
    check("let go at once: nothing starts, and it says so", wait(lambda: "let go before" in text(".toasts"), 25) and len(sh.of("dragged")) == n, text(".toasts"))
    for ids in ([str(sh.content / "exports" / f"{DRAFT}.mp4")], ["../analytics/posting.json"], ["2026-10-31_brand2_v99_made-up"], [DRAFT, "2026-10-31_brand2_v99_made-up"]):
        r = js(f"window.pywebview.api.win_dragout({json.dumps(ids)})")
        check(f"not {ids[-1][-30:]}", r == {"ok": False, "why": "gone"} and len(sh.of("dragged")) == n, r)
    st = (sh.content / "exports" / f"{DRAFT}.mp4").stat()
    os.utime(sh.content / "exports" / f"{DRAFT}.mp4", (st.st_atime, st.st_mtime + 9))
    got = drag(".dragout", 25)
    check("approved, then the file changed: it stays, though the page still thinks otherwise", got[0] == [] and "The file has changed since you approved it" in got[1], got)
    os.utime(sh.content / "exports" / f"{DRAFT}.mp4", ns=(st.st_atime_ns, st.st_mtime_ns))
    check("dragging writes nothing: only the approval is new", len(log.read_text(encoding="utf-8").splitlines()) == before + 1)


def note(sh, js, text):
    """Red lines, and the menu in text. The clipboard is never used: its rows are only looked at."""
    key, side, middle = hands(js)
    js(f"toDraft('{DRAFT}');draw();1")
    wait(lambda: js("!!document.querySelector('.decide textarea')") is True, 5)
    menu = "[...document.querySelectorAll('.menu:not(.leaving) .item')].map(n=>n.textContent)"
    area = "document.querySelector('.decide textarea')"
    check("the note can be typed in here", js(f"!!{area}") is True)
    words = "This is definately a brand2 thing, walked well."
    x, y = middle(".decide textarea")
    mouse(sh, "mouseDown", x, y)
    mouse(sh, "mouseUp", x, y)
    js(f"{area}.focus();document.execCommand('insertText',false,{json.dumps(words)});1")
    js("window.raw=false;addEventListener('contextmenu',e=>{if(raw)e.stopImmediatePropagation()},true);1")

    def shut():
        js("document.body.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true}));1")
        wait(lambda: js("!document.querySelector('.menu')") is True, 4)

    def click(word):
        at = js("""(()=>{const n=%s,c=document.createElement('div'),s=getComputedStyle(n);n.scrollIntoView({block:'center'});const b=n.getBoundingClientRect();
          for(const p of ['font','letterSpacing','padding','border','width','lineHeight','whiteSpace','overflowWrap','boxSizing'])c.style[p]=s[p];c.style.cssText+=`;position:fixed;left:${b.left}px;top:${b.top}px;visibility:hidden;white-space:pre-wrap`;
          c.textContent=n.value;document.body.append(c);const r=document.createRange(),i=n.value.indexOf(%s);r.setStart(c.firstChild,i);r.setEnd(c.firstChild,i+%d);const q=r.getBoundingClientRect();c.remove();return [q.left+q.width/2,q.top+q.height/2]})()""" % (area, json.dumps(word), len(word)))
        for kind in ("mouseDown", "mouseUp"):
            mouse(sh, kind, *at, button="right")

    def marked(word):
        """Chromium itself says whether the word is marked; the kit's menu must not come first for that."""
        n = len(sh.of("marked"))
        js("raw=true")
        click(word)
        js("raw=false")
        return sh.of("marked")[-1]["word"] if wait(lambda: len(sh.of("marked")) > n, 5) else "no click"
    check("a wrong word gets its red line", wait(lambda: marked("definately") == "definately", 12), marked("definately"))
    check("a right one doesn't", marked("walked") == "", marked("walked"))
    click("definately")
    check("right-click: what was meant, then the text menu", wait(lambda: js(f"{menu}.length>0") is True, 4) and js(menu)[0] == "definitely" and js(menu)[-4:] == ["Cut", "Copy", "Paste", "Select all"], js(menu))
    shut()
    click("brand2")
    wait(lambda: js(f"{menu}.length>0") is True, 4)
    check("a brand's name can be added", "Add to my words" in js(menu), js(menu))
    js("[...document.querySelectorAll('.menu:not(.leaving) .item')].find(n=>n.textContent==='Add to my words').click();1")
    check("and is kept", wait(lambda: sh.kept("words.json") == {"words": ["brand2"]}, 5), sh.kept("words.json"))
    shut()
    js("(n=>n.dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true,button:2,clientX:300,clientY:300})))(document.querySelector('.queue .row[data-vid]'));1")
    check("on a video there is one menu, the app's", wait(lambda: js(f"{menu}.length>0") is True, 4) and js("document.querySelectorAll('.menu:not(.leaving)').length") == 1 and js(menu)[0] == "Open", js(menu))
    shut()
    js("noteKeep(S.pick,'');draw();document.activeElement.blur();1")


def size(sh, js, text):
    key, side, middle = hands(js)
    zoom = lambda: round(sh.shell.do("stand", what="state")["zoom"], 2)
    q = W.RECT()
    u.GetWindowRect(W.HWND(sh.hwnd), ctypes.byref(q))
    for size, wide in ((150, 1360), (150, 1000), (120, 800), (150, 800), (80, 1360)):
        k = js("innerWidth") * zoom() / (rect_w(sh))
        u.SetWindowPos(W.HWND(sh.hwnd), None, 0, 0, round(wide / k), q.bottom - q.top, 0x0016)
        js(f"window.pywebview.api.win_size({size})")
        wait(lambda: abs(js("innerWidth") - wide * 100 / size) < 10, 8)
        time.sleep(0.6)
        check(f"{size} % at {wide}: title bar, buttons and edges line up", zoom() == size / 100 and js(LINED) == [], (zoom(), js(LINED)))
        got = json.loads(js(FITS))
        check(f"{size} % at {wide}: every screen fits", not got, f"{js('innerWidth')} wide\n      " + "\n      ".join(got[:25]))
    js("toDraft('%s');1" % DRAFT)
    key("+", ctrlKey=True)  # the page didn't hear of the sizes above: it counts from its own 100 %
    wait(lambda: zoom() == 1.1, 5)
    key("0", ctrlKey=True)
    check("Ctrl 0: the usual size", wait(lambda: zoom() == 1, 5), zoom())
    for _ in range(7):
        key("+", ctrlKey=True)
    check("Ctrl and plus: larger, 150 % at most", wait(lambda: zoom() == 1.5, 5), zoom())
    js("Suite.fullscreen();1")
    check("full screen at 150 %", wait(lambda: sh.full.on and js("document.body.classList.contains('fs')") is True, 10) and js("document.documentElement.scrollWidth<=innerWidth") is True)
    time.sleep(0.8)
    js("Suite.fullscreen();1")
    check("and back", wait(lambda: not sh.full.on and js(LINED) == [], 10), js(LINED))
    u.SetWindowPos(W.HWND(sh.hwnd), None, 0, 0, q.right - q.left, q.bottom - q.top, 0x0016)
    key("-", ctrlKey=True)
    check("Ctrl and minus: one step smaller", wait(lambda: zoom() == 1.4, 5), zoom())
    js("go('calendar');calMode('month');1")
    wait(lambda: sh.left() == {"screen": "calendar", "calendar": "month"}, 5)


def rect_w(sh):
    r = W.RECT()
    u.GetWindowRect(W.HWND(sh.hwnd), ctypes.byref(r))
    return r.right - r.left


def second(sh, js, text):
    check("opens on the calendar's month, where it was left", text("h1") == "Calendar" and js("document.querySelectorAll('.mday').length>=28") is True and js("trail.length") == 0, text("h1"))
    check("as large as it was", round(sh.shell.do("stand", what="state")["zoom"], 2) == 1.4)
    check("my word is still known", js("window.pywebview.api.win_words(['brand2','definately'])") == ["definately"])


def third(sh, js, text):
    check("an unknown screen in the file: the start screen", text("h1") == "Today" and js("cal.mode") == "week", text("h1"))


def main():
    root = sandbox.make(real_video=DRAFT)
    data = Path(tempfile.mkdtemp(prefix="airtime-w-"))
    done, now = threading.Event(), [None]

    def watch():
        while not done.wait(0.1):
            sh = now[0]
            if sh and sh.hwnd and u.GetForegroundWindow() == sh.hwnd:
                print("FAIL  took the focus, stopped at once after:", last[0], flush=True)
                os._exit(1)
    threading.Thread(target=watch, daemon=True).start()
    try:
        for steps in ((back, dragging, note, size), (second,), (third,)):
            if steps == (third,):
                (data / "left.json").write_text('{"screen": "home", "calendar": 5}', encoding="utf-8")
            sh = now[0] = Kit(data, hidden=True, content=root)
            check(f"{steps[-1].__name__}: the window ends cleanly", sh.run(drive_with(steps)) == 0 and not sh.lost)
        log = data / "app.log"
        asked = (DRAFT, str(root / "exports" / f"{DRAFT}.mp4"), "../analytics/posting.json", "2026-10-31_brand2_v99_made-up")  # what dragging() is refused
        refusals = {f"not dragged out, the app knows no such file: {i[:80]!r}" for i in asked}
        rest = [x for x in (log.read_text(encoding="utf-8").splitlines() if log.exists() else []) if x.strip() and not re.match(r"---|saved: ", x) and x not in refusals]
        check("nothing else in the log", not rest, "\n".join(rest[-12:]))
    finally:
        done.set()
        sandbox.drop(root)
        sandbox.drop(data)
    print(f"{len(bad)} failed" if bad else "all ok")
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main())
