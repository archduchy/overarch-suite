"""The newer screens in the real window, hidden, on a temporary copy with three videos waiting: every screen at four widths,
keys and the pointer as events in the page (a hidden window never has the keyboard, so Windows' own can't reach it), hover previews,
"Save as a file" and "Approve all". Run: python -B tests/window_screens.py"""
import ctypes
import json
import os
import sys
import tempfile
import threading
import time
from ctypes import wintypes as W
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path[:0] = [str(HERE.parent), str(HERE)]
sys.dont_write_bytecode = True
import sandbox  # noqa: E402
from app.window import Shell  # noqa: E402
from window_check import DRAFT, bad, check, last, u, wait  # noqa: E402

WAITING = ("2026-10-29_brand1_v04_first-video", "2026-10-29_brand1_v05_second-video")
LOGS = ("posts.csv", "posts-replaced.csv", "approvals.jsonl", "music-approvals.jsonl", "posting/ledger.jsonl")
# a key as Chromium does it: to the element with the cursor, and what nobody took does what that key does there
KEY = """(()=>{const k=%s,ctrlKey=%s,e=document.activeElement||document.body,o={key:k,ctrlKey,bubbles:true,cancelable:true};
  const free=e.dispatchEvent(new KeyboardEvent('keydown',o)),now=document.activeElement||document.body;
  if(free&&!ctrlKey&&k.length===1&&now.matches('input:not([type=checkbox]):not([type=range]),textarea'))document.execCommand('insertText',false,k);
  else if(free&&!ctrlKey&&(k==='Enter'||k===' ')&&now.matches('button,summary'))now.click();
  now.dispatchEvent(new KeyboardEvent('keyup',{...o,cancelable:false}))})();1"""


class Clipboard:
    'Details left out.'
    HANDLES = {2, 3, 9, 14, *range(0x80, 0x90), *range(0x300, 0x400)}  # no memory blocks; Windows makes them anew from the others

    def __enter__(self):
        k = self.k = ctypes.WinDLL("kernel32")
        for f, a, r in ((u.GetClipboardData, [W.UINT], W.HANDLE), (u.SetClipboardData, [W.UINT, W.HANDLE], W.HANDLE), (k.GlobalSize, [W.HANDLE], ctypes.c_size_t),
                        (k.GlobalLock, [W.HANDLE], ctypes.c_void_p), (k.GlobalUnlock, [W.HANDLE], W.BOOL), (k.GlobalAlloc, [W.UINT, ctypes.c_size_t], W.HANDLE)):
            f.argtypes, f.restype = a, r
        self.had, n = [], 0
        if self.open():
            while n := u.EnumClipboardFormats(n):
                h = None if n in self.HANDLES else u.GetClipboardData(n)
                if h and (at := k.GlobalLock(h)):
                    self.had.append((n, ctypes.string_at(at, k.GlobalSize(h))))
                    k.GlobalUnlock(h)
            u.CloseClipboard()
        return self

    def open(self):
        return wait(lambda: u.OpenClipboard(None), 5)

    def __exit__(self, *_):
        if self.had and self.open():
            u.EmptyClipboard()
            for n, data in self.had:
                h = self.k.GlobalAlloc(2, len(data) or 1)
                ctypes.memmove(self.k.GlobalLock(h), data, len(data))
                self.k.GlobalUnlock(h)
                u.SetClipboardData(n, h)
            u.CloseClipboard()


def main():
    root = sandbox.make(real_video=DRAFT)
    for n in LOGS:  # two posted videos as they were before: checked, not decided, not posted
        p = root / "analytics" / n
        p.write_text("".join(x + "\n" for x in p.read_text(encoding="utf-8").splitlines() if not any(i in x for i in WAITING)), encoding="utf-8")
    data = Path(tempfile.mkdtemp(prefix="airtime-w-"))
    sh = Shell(data, hidden=True, content=root)
    log = root / "analytics" / "approvals.jsonl"
    lines = lambda: log.read_text(encoding="utf-8").splitlines()
    start, done = len(lines()), threading.Event()

    def drive(sh):
        js = sh.shell.js

        def text(sel):
            return js(f"(document.querySelector({json.dumps(sel)})||{{}}).textContent") or ""

        def key(k, ctrl=False):
            js(KEY % (json.dumps(k), json.dumps(ctrl)))
            time.sleep(0.25)

        def mouse(x, y):
            js(f"for(const n of ['pointerover','mouseover','pointermove','mousemove'])(document.elementFromPoint({x},{y})||document.body).dispatchEvent(new (n[0]==='p'?PointerEvent:MouseEvent)(n,{{bubbles:true,clientX:{x},clientY:{y}}}));1")

        def there(i):
            return js(f"!!document.getElementById('{i}')") is True
        try:
            check("window opens", sh.ready.wait(40))
            check("Today is drawn", wait(lambda: text("h1") == "Today" and js("!!S.d") is True, 60))
            sh.shell.do("focused")
            time.sleep(0.5)
            js("window.wrong=[];addEventListener('error',e=>wrong.push(e.message));addEventListener('unhandledrejection',e=>wrong.push(String(e.reason)));1")
            # keys
            for i, name in enumerate(("Today", "Calendar", "Drafts", "Results", "Ideas", "Going on", "System")):
                key(str(i + 1))
                check(f"key {i + 1} opens {name}", wait(lambda: text("h1") == name, 5), text("h1"))
            key("k", ctrl=True)
            check("Ctrl K opens the jump box, typing goes into it", wait(lambda: there("jump") and js("document.activeElement.closest('#jump')!==null") is True, 5))
            for c in "result":
                key(c)
            check("it finds a screen", wait(lambda: "Results" in text("#jump .row.on"), 5), text("#jmplist")[:200])
            n = js("document.querySelectorAll('#jump .row').length")
            if n > 1:
                key("ArrowDown")
                check("Down marks the next one", js("[...document.querySelectorAll('#jump .row')].findIndex(r=>r.classList.contains('on'))") == 1)
                key("ArrowUp")
            key("Enter")
            check("Enter opens it", wait(lambda: not there("jump") and text("h1") == "Results", 5), text("h1"))
            key("k", ctrl=True)
            wait(lambda: there("jump"), 5)
            key("Escape")
            check("Esc closes the jump box", wait(lambda: not there("jump"), 5))
            key("?")
            check("? shows the keys", wait(lambda: there("keys") and "Ctrl K" in text("#keys"), 5), text("#keys")[:200])
            key("?")
            check("? closes them", wait(lambda: not there("keys"), 5))
            key("/")
            check("/ goes to the search", js("document.activeElement.id") == "q" and js("$('q').value") == "")
            key("3")
            check("a number typed there stays there", js("$('q').value") == "3" and text("h1") == "Results")
            key("Escape")
            key("Escape")
            check("Esc empties it, then leaves it", js("$('q').value") == "" and js("document.activeElement.id") != "q")
            # every screen and every part at four widths: nothing runs out sideways, nothing fails to draw
            q = W.RECT()
            u.GetWindowRect(W.HWND(sh.hwnd), ctypes.byref(q))
            k = js("innerWidth") / (q.right - q.left)
            code = """(()=>{const out=[],sc=$('scroller'),nav=document.querySelector('.top').getBoundingClientRect();
              const over=()=>{const l=[];if(sc.scrollWidth>sc.clientWidth+1||document.documentElement.scrollWidth>innerWidth+1)l.push('page '+sc.scrollWidth+'>'+sc.clientWidth);
                for(const c of document.querySelectorAll('#view .card, #view .notice, #view .kpis > *')){const r=c.getBoundingClientRect(),p=sc.getBoundingClientRect();if(r.width&&(r.right>p.right+1||r.left<p.left-1))l.push('outside: '+(c.querySelector('h3')||c).textContent.slice(0,30));
                  if(c.matches('.card')&&c.scrollWidth>c.clientWidth+1&&getComputedStyle(c).overflowX!=='auto')l.push('runs out: '+(c.querySelector('h3')||c).textContent.slice(0,30)+' '+c.scrollWidth+'>'+c.clientWidth)}
                if(/undefined|NaN|\\[object|could not be drawn/.test($('view').textContent))l.push('odd text: '+$('view').textContent.match(/.{0,40}(undefined|NaN|\\[object|could not be drawn).{0,40}/)[0]);return l};
              for(const [t] of TABS){go(t);document.querySelectorAll('#view details').forEach(d=>d.open=true);out.push(...over().map(x=>t+': '+x));
                const n=document.querySelectorAll(PARTS).length;
                for(let i=0;i<n;i++){const b=document.querySelectorAll(PARTS)[i];if(!b)break;const name=b.textContent;b.click();document.querySelectorAll('#view details').forEach(d=>d.open=true);out.push(...over().map(x=>t+'/'+name+': '+x))}}
              const last=[...document.querySelectorAll('.tabs button')].pop().getBoundingClientRect(),right=document.querySelector('.tright').getBoundingClientRect();
              if(last.right>right.left+1&&last.bottom>right.top+1&&last.top<right.bottom-1)out.push('tabs under the search: '+last.right+'>'+right.left);if(right.right>innerWidth)out.push('buttons cut off');
              return JSON.stringify([...new Set(out)])})()""".replace("PARTS", "'.titlerow .seg:not([aria-label=Brand]):not([aria-label=Platform]) button'")
            for wide in (1360, 1000, 900, 800):
                u.SetWindowPos(W.HWND(sh.hwnd), None, 0, 0, round(wide / k), q.bottom - q.top, 0x0016)
                wait(lambda: abs(js("innerWidth") - wide) < 10, 8)
                time.sleep(0.6)
                got = json.loads(js(code))
                check(f"every screen fits at {wide}", not got, "\n      ".join(got[:20]))
            u.SetWindowPos(W.HWND(sh.hwnd), None, 0, 0, q.right - q.left, q.bottom - q.top, 0x0016)
            wait(lambda: js("innerWidth") > 1200, 8)
            check("no error on the way", js("JSON.stringify(wrong)") == "[]", js("JSON.stringify(wrong)"))
            # what today's data doesn't have: posts planned for today and later, uploads, a reply, a phone post. In the page only
            js('''window.kept=S.d;S.d=structuredClone(S.d);{const at=(h)=>new Date(Date.now()+h*36e5).toISOString(),day=(h)=>new Date(new Date().setHours(h,30,0,0)).toISOString(),l=S.d.videos.slice(0,3),row=(v,p,t,state)=>({video_id:v.id,brand:v.brand,platform:p,at:t,state,version:'plain',why:null,url:null});
              S.d.schedule.push(row(l[0],'tiktok',day(0),'posted'),row(l[0],'youtube',day(12),'scheduled'),row(l[1],'instagram',day(23),'phone'),row(l[1],'tiktok',at(30),'scheduled'),row(l[2],'tiktok',at(60),'scheduled'));
              S.d.posting.waiting_for_user=[{video_id:l[1].id,platform:'instagram',what:'post it',caption:'A caption to copy'}];S.d.replies.queue=[{id:'a',platform:'tiktok',brand:'brand1',text:'do a frog',status:'ready',draft:{text:'We might!'},read_at:at(-5),video_id:l[0].id},{id:'b',platform:'tiktok',brand:'brand1',text:'x',status:'held',draft:{text:'y'},read_at:at(-5),video_id:l[0].id}];
              const m=S.d.videos.find(v=>v.music&&Object.keys(v.music.sounds).length);window.mid=m.id;Object.assign(m.music,{status:'approved',missing:{youtube:'no list'},uploads:{tiktok:{state:'needs_app'},youtube:{state:'scheduled',at:at(9)}},redo:{tiktok:{title:'New one',artist:'Her',state:'waiting'}},gate:{ok:false,reasons:['a reason']}});
              S.d.videos[1].fixing=true;S.d.gpu.recent=S.d.gpu.recent.map(r=>({...r,ok:false}));S.d.gpu.providers[0].pending=2;S.brand='all';go('today')}1''')
            time.sleep(0.4)
            check("today's posts on a line", "1 of 3 posts out today" in text("[data-fig=td-day]") and js("document.querySelectorAll('[data-fig=td-day] circle').length") == 3, text("[data-fig=td-day]")[:300])
            a = text("[data-cd]")
            check("the next post counts down", ":" in a and wait(lambda: text("[data-cd]") not in ("", a), 4), a)
            check("one reply waits, the held one doesn't count", "1 comment reply waiting" in text("#view"))
            js("go('goingon');gon.part='replies';draw();1")
            with Clipboard():
                check("a reply can be copied", js("(()=>{const b=[...document.querySelectorAll('#view button')].find(b=>b.textContent==='Copy reply');if(!b)return 'no button';window.took='';document.addEventListener('copy',()=>{window.took=getSelection().toString()||document.activeElement.value},{once:true});b.click();return window.took})()", gesture=True) == "We might!", text(".toasts"))  # gesture: as after a real click
            js("gon.part='feed';sheet(window.mid);1")
            s = text("#sheet")
            check("the version with music says where it stands", all(x in s for x in ("only place to pick a sound", "Planned", "New sound for it: New one by Her", "a reason", "no list")) or "its song isn" in s.lower(), s[-1500:])
            js("sheetClose();1")
            wait(lambda: not there("sheet"), 5)
            for wide in (1360, 800):
                u.SetWindowPos(W.HWND(sh.hwnd), None, 0, 0, round(wide / k), q.bottom - q.top, 0x0016)
                wait(lambda: abs(js("innerWidth") - wide) < 10, 8)
                time.sleep(0.6)
                got = json.loads(js(code))
                check(f"every screen fits at {wide} with posts planned", not got, "\n      ".join(got[:20]))
            u.SetWindowPos(W.HWND(sh.hwnd), None, 0, 0, q.right - q.left, q.bottom - q.top, 0x0016)
            js("S.d=window.kept;S.brand='all';go('today');1")
            check("no error with them", js("JSON.stringify(wrong)") == "[]", js("JSON.stringify(wrong)"))
            # a card's numbers, and saving them
            js("go('results');1")
            js("document.querySelector('.seg [data-v=growth]').click();1")
            js("[...document.querySelectorAll('.fig .chead button')].find(b=>b.textContent==='Numbers').click();1")
            check("Numbers opens a table", js("[...document.querySelectorAll('.fig .sheetbox')].some(b=>!b.hidden&&b.offsetParent)") is True)
            to = data / "saved.csv"
            sh.ask_where = lambda name: to
            js("[...document.querySelectorAll('.fig .sheetbox')].find(b=>!b.hidden).querySelector('.save button').click();1")
            check("Save as a file writes it and says so", wait(lambda: "Saved as saved.csv" in text(".toasts"), 6) and to.read_bytes()[:3] == b"\xef\xbb\xbf" and len(to.read_text(encoding="utf-8-sig").splitlines()) > 1)
            # hover: a cover of the one real video plays silently after a moment
            js("go('drafts');S.pick='%s';draw();$('scroller').scrollTop=0;1" % DRAFT)
            wait(lambda: js("[...document.querySelectorAll('img.pic')].some(i=>i.naturalWidth>0)") is True, 30)
            at = json.loads(js("(()=>{const r=document.querySelector('.queue img.pic[data-vid=\"%s\"]').getBoundingClientRect();return JSON.stringify([r.left+r.width/2,r.top+r.height/2])})()" % DRAFT))
            mouse(*at)
            check("a cover plays when the pointer rests on it", wait(lambda: js("!!document.querySelector('.preview.on')&&document.querySelector('.preview video').muted&&document.querySelector('.preview video').currentTime>0") is True, 10))
            box = json.loads(js("(()=>{const r=document.querySelector('.preview').getBoundingClientRect();return JSON.stringify([r.left>=0,r.top>=0,r.right<=innerWidth,r.bottom<=innerHeight])})()") or "[]")
            check("it stays inside the window", box == [True] * 4, box)
            mouse(at[0] + 500, 5)
            check("and stops when the pointer leaves", wait(lambda: js("!document.querySelector('.preview')") is True, 5))
            js("Suite.still=()=>true;1")
            mouse(*at)
            time.sleep(0.8)
            check("no preview with less motion", js("!document.querySelector('.preview')") is True)
            mouse(at[0] + 500, 5)
            # Drafts by keys
            js("document.activeElement.blur();1")
            ids = json.loads(js("JSON.stringify(dr.list.map(v=>v.id))"))
            js("S.pick=dr.list[0].id;draw();1")
            key("j")
            check("J goes one down", js("S.pick") == ids[1] and ids[1] in text("article"), js("S.pick"))
            key("ArrowDown")
            key("k")
            key("ArrowUp")
            check("Down, K and Up", js("S.pick") == ids[0], js("S.pick"))
            check("the marked row can be seen", js("(()=>{const r=document.querySelector('.queue .row.on').getBoundingClientRect();return r.top>=0&&r.bottom<=innerHeight})()") is True)
            js("S.pick='%s';draw();1" % DRAFT)
            js("document.activeElement.blur();1")
            key(" ")
            v = "document.querySelector('article video')"
            check("Space plays the video", wait(lambda: js(f"!{v}.paused&&{v}.muted&&{v}.currentTime>0") is True, 10))
            key(" ")
            check("and stops it", wait(lambda: js(f"{v}.paused") is True, 5))
            # the video's own page, by keys
            js("go('results');1")
            js("sheet('%s');1" % DRAFT)
            wait(lambda: there("sheet"), 5)
            was = js("document.getElementById('sheet').dataset.id")
            key("ArrowRight")
            other = js("document.getElementById('sheet')&&document.getElementById('sheet').dataset.id")
            key("ArrowLeft")
            check("Left and Right step through the videos", other and other != was and js("document.getElementById('sheet').dataset.id") == was, (was, other))
            key("Escape")
            check("Esc closes it", wait(lambda: not there("sheet"), 5))
            # approve all, each with its own question
            js("go('drafts');1")
            check("Approve all counts three", "Approve all 3" in text("#approveall"), text(".queue")[:200])
            todo = json.loads(js("JSON.stringify(dr.list.filter(canOk).map(v=>v.id))"))
            js("document.getElementById('approveall').click();1")
            for i, vid in enumerate(todo[:2]):
                check(f"question {i + 1} names its video", wait(lambda: there("ask") and vid in text("#ask") and f"Video {i + 1} of 3" in text("#ask"), 90), text("#ask")[:300])
                check("it starts on Cancel, Approve waits", js("document.activeElement.textContent") == "Cancel" and js("$('askyes').disabled") is True)
                wait(lambda: js("!!$('askyes')&&!$('askyes').disabled") is True, 5)
                js("$('askyes').click();1")
                check(f"approval {i + 1} is saved", wait(lambda: len(lines()) == start + i + 1, 40))
            check("the third question comes", wait(lambda: there("ask") and todo[2] in text("#ask"), 90))
            key("Escape")
            check("Esc stops there and says how far it got", wait(lambda: "2 of 3 approved" in text(".toasts"), 10), text(".toasts"))
            got = [json.loads(x) for x in lines()[start:]]
            check("exactly those two were approved", [(g["video_id"], g["decision"]) for g in got] == [(i, "approve") for i in todo[:2]], got)
            check("choices are kept", js("S.brand='brand2';wkS.metric='pct';keepView();1") == 1 and wait(lambda: (sh.view()["brand"], sh.view()["metric"]) == ("brand2", "pct"), 5))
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

    def watch():
        while not done.wait(0.1):
            if sh.hwnd and u.GetForegroundWindow() == sh.hwnd:
                print("FAIL  took the focus, stopped at once after:", last[0], flush=True)
                os._exit(1)
    threading.Thread(target=watch, daemon=True).start()
    try:
        check("ends cleanly", sh.run(drive) == 0)
        done.set()
        f = data / "app.log"
        rest = [x for x in (f.read_text(encoding="utf-8").splitlines() if f.exists() else []) if x.strip() and not x.startswith("---") and not x.startswith("saved: ")]
        check("nothing else in the log", not rest and not sh.lost, "\n".join(rest[-12:]))
    finally:
        done.set()
        sandbox.drop(root)
        sandbox.drop(data)
    print(f"{len(bad)} failed" if bad else "all ok")
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main())
