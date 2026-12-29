"""The real window, hidden (not to be seen, never active, no taskbar button), on a temporary copy with one real video.
Run: python -B tests/window_check.py. One line per check, ends with 1 if one failed. No sound: the video stays muted
except for one moment in which it is paused."""
import _winapi
import ctypes
import json
import os
import shutil
import subprocess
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
from app.window import Api, Shell, TABLE_MAX  # noqa: E402

DRAFT = "2026-10-31_brand2_v05_fourth-video"
u = ctypes.WinDLL("user32")
bad, last = [], [""]


def wait(f, s=10):
    end = time.monotonic() + s
    while time.monotonic() < end:
        if f():
            return True
        time.sleep(0.1)
    return False


def check(name, ok, more=""):
    last[0] = name
    print(("ok    " if ok else "FAIL  ") + name + (f"  {more}" if not ok else ""), flush=True)
    if not ok:
        bad.append(name)


def beside(root):
    """Pictures the window may show and may not show: in the exports folder, next to it, behind a link in it, under another name."""
    ex = root / "exports"
    cover = next(ex.glob("*_cover.jpg"))
    (root / "zz-away").mkdir()
    for p in (ex / "zz-inside.jpg", ex / "zz-inside.jpg.txt", root / "zz-outside.jpg", root / "zz-away" / "zz-outside.jpg"):
        shutil.copyfile(cover, p)
    _winapi.CreateJunction(str(root / "zz-away"), str(ex / "zz-link"))


def end_page(sh):
    """Ends the process that draws this test's own page, as a crash would. Only one that names this test's own profile folder:
    Windows uses process ids again, so a child of the window program's id alone could be somebody else's."""
    ask = f"ConvertTo-Json -Compress @(Get-CimInstance Win32_Process -Filter 'ParentProcessId={sh.shell.pid}' | Select-Object ProcessId, Name, CommandLine)"
    r = subprocess.run(["powershell", "-NoProfile", "-Command", ask], capture_output=True, text=True, timeout=60, creationflags=0x08000000)
    own, n = f"--user-data-dir={(sh.data / '.window').resolve()} ".lower(), 0
    for p in json.loads(r.stdout or "[]"):
        line = (p["CommandLine"] or "").replace('"', "").lower() + " "
        if p["Name"].lower() == "electron.exe" and own in line and "--type=renderer " in line:
            n += 1
            subprocess.run(["taskkill", "/PID", str(p["ProcessId"]), "/F"], capture_output=True, timeout=60, creationflags=0x08000000)
    return n


def main():
    root = sandbox.make(real_video=DRAFT)
    beside(root)
    data = Path(tempfile.mkdtemp(prefix="airtime-w-"))
    sh = Shell(data, hidden=True, content=root)
    log = root / "analytics" / "approvals.jsonl"
    lines = lambda: len(log.read_text(encoding="utf-8").splitlines())
    start = lines()
    done = threading.Event()

    def drive(sh):
        def js(code):
            return sh.shell.js(code)

        def text(sel):
            return js(f"(document.querySelector({json.dumps(sel)})||{{}}).textContent") or ""

        def confirm():  # the button takes no click in its first moment
            wait(lambda: js("!!document.getElementById('askyes')&&!document.getElementById('askyes').disabled") is True, 8)
            js("document.getElementById('askyes').click()")

        def tab(name):
            js(f"document.querySelector('[data-tab={name}]').click()")
        try:
            check("window opens", sh.ready.wait(40))
            check("opens on Today", wait(lambda: text("h1") == "Today" and js("S.d&&document.querySelectorAll('#view .card').length>2") is True, 60), text("#view")[:200])
            check("seven screens, the last one System", js("[...document.querySelectorAll('.tabs button')].map(b=>b.dataset.tab).join()") == "today,calendar,drafts,results,ideas,goingon,system")
            tab("calendar")
            check("calendar is drawn", wait(lambda: text("h1") == "Calendar" and js("document.querySelectorAll('.day').length") == 7, 60), text("#view")[:200])
            check("says it is paused", "Content work is paused." in text("#paused"), text("#paused"))
            check("posts in the week, last one named", js("document.querySelectorAll('.ev').length") > 0 and "Nothing is planned" in text("#view"))
            check("covers come in", wait(lambda: js("[...document.querySelectorAll('.ev img')].some(i=>i.naturalWidth>0)") is True, 40))
            js("document.querySelector('.ev').click()")
            check("a post opens its sheet", wait(lambda: js("!!document.getElementById('sheet')") is True, 5) and "Posts" in text("#sheet"))
            check("the sheet's focus is not on the slider", js("document.activeElement.id") == "sheet")
            js("[...document.querySelectorAll('#sheet .chead button')].pop().click()")
            check("its video stops and lets go of the file", wait(lambda: js("!document.getElementById('sheet')&&[...document.querySelectorAll('.veil video')].every(v=>v.paused&&!v.src)") is True, 5))
            tab("results")
            check("results", text("h1") == "Results" and "of 71" in text(".kpis") and js("document.querySelectorAll('.bars').length") > 0, text(".kpis"))
            # the newest of these is from Dec 17; days = how much older the others are
            js("window.pick=(...days)=>{const t=new Date(2026,11,17,9).getTime(),l=days.map(d=>({t:t-d*864e5-36e5,followers:d})),r=earlier([...l,{t}],{t});return r?r.x.followers+'/'+r.days:'none'}")
            for days, want in (((26,), "26/26"), ((26, 7), "7/7"), ((40, 26, 8, 6, 1), "6/6"), ((30, 9, 2), "9/9"), ((3, 1), "none"), ((), "none")):
                check(f"earlier followers from {days}", js(f"pick({','.join(map(str, days))})") == want, js(f"pick({','.join(map(str, days))})"))
            fol = "[...document.querySelectorAll('.card')].find(c=>c.querySelector('h3')?.textContent==='Followers').textContent"
            check("an old reading says how old", "2026-11-21, 26 days before" in js(fol) and "week before" not in js(fol).replace("a week before", ""), js(fol))
            r = W.RECT()
            u.GetWindowRect(W.HWND(sh.hwnd), ctypes.byref(r))
            k = js("innerWidth") / (r.right - r.left)
            for wide in (1000, 980, 860, 800):
                u.SetWindowPos(W.HWND(sh.hwnd), None, 0, 0, round(wide / k), r.bottom - r.top, 0x0016)  # no move, no order, no focus
                wait(lambda: abs(js("innerWidth") - wide) < 10, 8)
                time.sleep(0.5)
                got = js("JSON.stringify([innerWidth,...[...document.querySelectorAll('#view .sheetbox')].filter(b=>b.clientWidth).map(b=>[b.scrollWidth,b.clientWidth])])")
                g = json.loads(got)
                check(f"tables fit at {wide}", abs(g[0] - wide) < 10 and len(g) >= 4 and all(a <= b for a, b in g[1:]), got)
            u.SetWindowPos(W.HWND(sh.hwnd), None, 0, 0, r.right - r.left, r.bottom - r.top, 0x0016)
            wait(lambda: js("innerWidth") > 1000, 8)
            tab("ideas")
            check("ideas", js("document.querySelectorAll('.idea').length") > 5 and "past the date" in text("#view"))
            js("[...document.querySelectorAll('.seg button')].find(b=>b.textContent==='Trend brief').click()")
            check("trend brief", len(text(".md")) > 500)

            def card(**more):  # the draft as it would look if the video stood elsewhere; nothing on the page changes
                v = sh.bridge.video(DRAFT)
                x = {**v, "file": None, **more, "standing": {**v["standing"], "left": [], "failed": [], **more.get("standing", {})}}
                return js(f"draftCard({json.dumps(x)}).textContent") or ""
            t = card(on_way=["TikTok: planned"], standing={"on_way": [["tiktok", "scheduled", None, None]]})
            check("nothing open: no sentence about it", "Already posted on" in t and "is about" not in t and "Remove it on the platform itself" in t, t[:400])
            t = card(on_way=["TikTok: started"], standing={"on_way": [["tiktok", "running", None, None]]})
            check("an upload under way", "may come too late" in t and "Remove it" not in t, t[:400])
            t = card(standing={"left": ["tiktok"], "failed": ["tiktok"]})
            check("a failed upload", "is about TikTok only." in t and "upload to TikTok failed" in t and "can go to" not in t, t[:400])
            for may in ([], ["changes", "reject"]):
                t = js(f"decideBox({json.dumps({**sh.bridge.video(DRAFT), 'may': may, 'status': 'rereview', 'cannot': 'posts.csv (line 9)'})}).textContent") or ""
                check(f"names the damaged file, {len(may)} buttons", "posts.csv (line 9)" in t and "Read them again" not in t, t)
            tab("drafts")
            check("the draft", DRAFT in text("article"), text("article")[:200])
            check("says where it is already posted", "Already posted on YouTube and Instagram" in text("article"))
            v = "document.querySelector('article video')"
            check("video loads without a port", wait(lambda: (js(f"{v}.readyState") or 0) >= 1 and js(f"{v}.duration") > 5, 20), js(f"JSON.stringify([{v}.readyState,{v}.error&&{v}.error.message])"))
            check("starts muted and stopped", js(f"{v}.muted && {v}.paused") is True)
            js(f"{v}.play().then(()=>{{window.played=1}},e=>{{window.played=String(e)}});1")
            check("plays", wait(lambda: js(f"{v}.currentTime") > 0.4, 15), str(js("window.played")))
            js(f"{v}.pause();{v}.currentTime={v}.duration*0.8;1")
            check("jumps", wait(lambda: js(f"!{v}.seeking && Math.abs({v}.currentTime-{v}.duration*0.8)<0.5 && {v}.readyState>=2") is True, 15))
            js("document.querySelector('.pbar [aria-label=\"Turn the sound on\"]').click()")
            check("sound button works", wait(lambda: js(f"{v}.muted") is False, 3))
            js("document.querySelector('.pbar [aria-label=\"Turn the sound off\"]').click()")
            check("and off", wait(lambda: js(f"{v}.muted") is True, 3))
            tab("calendar")
            tab("drafts")
            check("muted again after coming back", js(f"{v}.muted && {v}.paused") is True)
            # what the window may take from the disk: pictures and videos in the exports folder. beside() has put the bait there
            check("it can go to any place in the video", wait(lambda: js(f"{v}.readyState>=1&&{v}.seekable.length===1&&{v}.seekable.start(0)===0&&Math.abs({v}.seekable.end(0)-{v}.duration)<0.01") is True, 15),
                  js(f"[{v}.readyState,{v}.seekable.length,{v}.seekable.length&&{v}.seekable.end(0),{v}.duration].join()"))
            js(f"{v}.currentTime=0.2;1")
            check("and back", wait(lambda: js(f"!{v}.seeking&&Math.abs({v}.currentTime-0.2)<0.2&&{v}.readyState>=2") is True, 15))
            pic = lambda url: js(f"new Promise(r=>{{const i=new Image();i.onload=()=>r('shown');i.onerror=()=>r('no');setTimeout(()=>r('silent'),8000);i.src={json.dumps(url)}}})")
            check("a picture in the exports folder is shown", pic("media://exports/zz-inside.jpg") == "shown")
            far = (root / "zz-outside.jpg").as_posix()
            for url in ("media://exports/../zz-outside.jpg", "media://exports/%2e%2e/zz-outside.jpg", "media://exports/..%2fzz-outside.jpg", "media://exports/..%5czz-outside.jpg",
                        "media://exports/zz-link/zz-outside.jpg", "media://exports/" + far, "media://exports//" + far, "media://exports/%2f" + far.replace(":", "%3a"), "media://exports/zz-inside.jpg.txt",
                        "media://exports/zz-inside.jpg%00.txt", "media://analytics/zz-outside.jpg", "media:///zz-outside.jpg", "file:///" + far, "app://airtime/zz-outside.jpg", far):
                check("not reachable: " + url.replace(root.as_posix(), "..."), pic(url) == "no", pic(url))
            check("no reading of files from a script", js(f"fetch('media://{js('INFO.host')}/../analytics/posting.json').then(()=>{{window.f=1}},()=>{{window.f=2}});1") == 1
                  and wait(lambda: js("window.f") == 2, 8))
            js("$('q').value='zzqq';$('q').dispatchEvent(new Event('input',{bubbles:true}))")
            check("a search without a match says so", "Nothing matches." in text("#view"), text("#view")[:200])
            js("$('q').value='';$('q').dispatchEvent(new Event('input',{bubbles:true}))")
            # a decision, on the copy
            js("document.querySelector('[data-act=changes]').click()")
            check("changes needs a note", wait(lambda: "Write a note" in text(".toasts"), 5) and js("!document.getElementById('ask')") is True)
            js("document.querySelector('[data-act=approve]').click()")
            check("approve asks first", wait(lambda: js("!!document.getElementById('ask')") is True, 8) and DRAFT in text("#ask") and "Without music" in text("#ask") and "TikTok" in text("#ask"), text("#ask"))
            check("starts on Cancel", js("document.activeElement.textContent") == "Cancel")
            js("document.querySelector('#ask').closest('.veil').dispatchEvent(new MouseEvent('mousedown',{bubbles:true,cancelable:true}))")
            check("a press beside the question does nothing", js("!!document.getElementById('ask')&&document.activeElement.textContent") == "Cancel" and sh.bridge.ticket is not None)
            r = W.RECT()
            u.GetWindowRect(W.HWND(sh.hwnd), ctypes.byref(r))
            k = js("innerWidth") / (r.right - r.left)
            u.SetWindowPos(W.HWND(sh.hwnd), None, 0, 0, round(800 / k), round(500 / k), 0x0016)  # no move, no order, no focus
            wait(lambda: abs(js("innerWidth") - 800) < 10, 8)
            time.sleep(0.5)
            got = js("(()=>{const b=document.querySelector('#ask .body');return JSON.stringify([innerWidth,innerHeight,b.scrollHeight-b.clientHeight,Math.round(document.querySelector('#ask .btns').getBoundingClientRect().bottom)])})()")
            g = json.loads(got)
            check("at the smallest size nothing of the question is hidden", g[1] < 520 and g[2] <= 0 and g[3] < g[1], got)
            u.SetWindowPos(W.HWND(sh.hwnd), None, 0, 0, r.right - r.left, r.bottom - r.top, 0x0016)
            wait(lambda: js("innerWidth") > 1000, 8)
            check("says it wasn't watched", "haven\u2019t watched" in text("#ask"))
            js("[...document.querySelectorAll('#ask button')].find(b=>b.textContent==='Cancel').click()")
            check("cancel saves nothing", wait(lambda: sh.bridge.ticket is None, 5) and lines() == start)
            js("document.querySelector('[data-act=approve]').click()")
            wait(lambda: js("!!document.getElementById('ask')") is True, 8)
            js("document.activeElement.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true}))")
            check("Esc is Cancel", wait(lambda: js("!document.getElementById('ask')") is True and sh.bridge.ticket is None, 5) and lines() == start)
            js("document.querySelector('[data-act=approve]').click()")
            wait(lambda: js("!!document.getElementById('ask')") is True, 8)
            got = js("(()=>{const q=document.getElementById('ask').getBoundingClientRect(),x=document.querySelector('#ask .chead button'),r=x.getBoundingClientRect();return JSON.stringify([x.textContent,Math.round(q.right-r.right),Math.round(r.top-q.top)])})()")
            check("Close is at the top right of the question", json.loads(got)[0] == "Close" and 0 <= json.loads(got)[1] < 40 and 0 <= json.loads(got)[2] < 40, got)
            js("document.querySelector('#ask .chead button').click()")
            check("Close is Cancel too", wait(lambda: js("!document.getElementById('ask')") is True and sh.bridge.ticket is None, 5) and lines() == start)
            js("const a=document.querySelector('[data-act=approve]');a.click();a.click();1")
            wait(lambda: js("!!document.getElementById('ask')") is True, 8)
            js("document.getElementById('askyes').click()")
            early = js("document.getElementById('askyes').disabled")
            wait(lambda: js("document.getElementById('askyes').disabled") is False, 5)
            js("document.getElementById('askyes').dispatchEvent(new MouseEvent('click',{detail:2,bubbles:true}))")
            time.sleep(0.5)
            check("a double click approves nothing", early is True and lines() == start and js("!!document.getElementById('ask')&&document.getElementById('askyes').textContent") == "Approve")
            js("document.getElementById('askyes').click();document.getElementById('askyes')&&document.getElementById('askyes').click();"
               "document.body.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true}));window.held=!!document.getElementById('ask');1")
            check("Esc doesn't close it while it is being saved", js("window.held") is True)
            check("approve is saved once", wait(lambda: lines() == start + 1, 30) and wait(lambda: "Approved" in text(".toasts"), 10), text(".toasts"))
            check("stays in view, with a way back", wait(lambda: js("!!document.querySelector('[data-act=reset]')") is True and "Just decided" in text(".queue"), 40), text(".queue"))
            js("document.querySelector('[data-act=reset]').click()")
            wait(lambda: js("!!document.getElementById('ask')") is True, 8)
            confirm()
            check("taken back", wait(lambda: lines() == start + 2, 30))
            wait(lambda: js("!reading") is True, 40)
            reads, real = [], sh.bridge.load
            sh.bridge.load = lambda: (reads.append(1), real())[1]
            js("load();load();load();1")
            check("asked to read while reading: reads once more", wait(lambda: js("!reading") is True, 60) and len(reads) == 2, len(reads))
            sh.bridge.load = real
            # what the page cannot do
            n = sh.refused
            js("""window.no=0;for(const [n,a] of [['decide_do',["x"]],['decide_ask',["../../x","approve",""]],['decide_ask',["%s","post",""]],
                ['app_view',["myths","all","all","views"]],['app_view',["all","all","all"]],['app_view',["all","all","all","x"]],['save_table',["../x","a"]],['save_table',["a",""]],['app_load',[1]],['open_post',["https://example.com","tiktok"]],
                ['win_theme',["blue"]],['win_theme',[]],['win_motion',["yes"]],['win_fullscreen',[1]],['app_unsaved',["yes"]],['app_unsaved',[]],
                ['win_drag',["s"]],['win_drag',[]],['win_state',[0]],['win_close',["x"]],['win_frame',[1,2]],['win_frame',["9",9,true]],['win_frame',[NaN,9,true]],['show_file',["../../x"]],['show_file',[{x:1}]],['decide_cancel',[null]],
                ['app_info',['a);alert(1']],['drag_why',["../../x"]],['drag_why',[]],['win_dragout',["x"]],['win_dragout',[[]]],['win_dragout',[[5]]],['win_dragout',[Array(51).fill("x")]],
                ['win_keep',["screen","home"]],['win_keep',["other","today"]],['win_keep',["calendar",7]],['win_size',[160]],['win_size',["100"]],['win_edit',["insertText"]],['win_word',["a b/","add"]]]) window.pywebview.api[n](...a).catch(()=>window.no++);1""" % DRAFT)
            check("odd messages refused, each one answered", wait(lambda: sh.refused == n + 40 and js("window.no") == 40, 6), f"{sh.refused - n} and {js('window.no')} of 40")
            there = js("Object.keys(window.pywebview.api).sort().join()")
            check("only the named messages are there", there == ",".join(sorted({*(x for x in dir(Api) if not x.startswith("_")), *sh.more.names})) and not {"post", "resume", "app_theme", "close_seen"} & set(there.split(",")), there)
            check("no way to the program from the page", js("[typeof require,typeof process,typeof module,typeof window.chrome?.webview].join()") == "undefined,undefined,undefined,undefined")
            check("no text runs as a program in the page", js("(()=>{try{return new Function('return 1')()}catch(e){return e.name}})()") == "EvalError")
            took = []
            sh.ask_where = lambda name: took.append(name)
            big = lambda size: js(f"pywebview.api.save_table('a','x'.repeat({size})).then(r=>JSON.stringify(r),e=>'thrown: '+e.message)")
            check("the largest table gets through, a larger one doesn't", '"ok":false' in big(TABLE_MAX) and len(took) == 1 and "refused" in big(TABLE_MAX + 1) and "too long" in big(2 * TABLE_MAX) and len(took) == 1, took)
            del sh.ask_where
            for go in ("location.href='https://example.com/'", "window.open('https://example.com/')"):
                before = len(sh.blocked)
                js(go)
                check("blocked: " + go, wait(lambda: len(sh.blocked) > before, 6))
            check("no network", js("fetch('https://example.com/').then(()=>{window.net=1},()=>{window.net=2});1") == 1 and wait(lambda: js("window.net") == 2, 6))
            # the kit's window: logo, Settings, theme, motion, full screen
            box = json.loads(js("JSON.stringify((()=>{const l=document.querySelector('.wlogo').getBoundingClientRect(),t=document.querySelector('.tbar').getBoundingClientRect();return [Math.abs((l.left+l.right)/2-innerWidth/2),l.width,t.height]})())"))
            check("logo in the middle of a 42px bar", box[0] < 1.5 and box[1] > 60 and box[2] == 42, box)
            check("no version in the window", js("/\\bv?\\d+\\.\\d+\\.\\d+\\b/.test(document.querySelector('.chrome').textContent)") is False)
            js("document.getElementById('gear').click()")
            check("the gear opens Settings", wait(lambda: js("[...document.querySelectorAll('h1')].find(x=>x.offsetParent)?.textContent") == "Settings", 5) and "Reduce motion" in text(".setgrid"))
            js("document.querySelector('.setgrid [data-v=light]').click()")
            check("theme is kept", wait(lambda: sh._read("settings.json").get("theme") == "light", 5) and js("document.documentElement.classList.contains('light')") is True)
            js("document.querySelector('.setgrid .switch').click()")
            check("less motion is kept", wait(lambda: sh._read("settings.json") == {"theme": "light", "reduce_motion": True}, 5), sh._read("settings.json"))
            check("the next start has both at once", 'class="light oa-reduced"' in sh.page()[:200])
            js("document.querySelector('.setgrid .switch').click()")
            js("document.body.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true}))")
            check("Esc closes Settings", wait(lambda: js("!document.querySelector('.setgrid')&&!!document.querySelector('#view').offsetParent") is True, 5))

            def rect():
                q = W.RECT()
                u.GetWindowRect(W.HWND(sh.hwnd), ctypes.byref(q))
                return q.left, q.top, q.right, q.bottom
            was, saw = rect(), []
            js("document.getElementById('wfull').click()")
            check("full screen", wait(lambda: sh.full.on and js("document.body.classList.contains('fs')") is True, 8), rect())
            time.sleep(0.8)
            saw.append(rect())
            check("it covers the screen", saw[0][0] <= was[0] and saw[0][2] - saw[0][0] == u.GetSystemMetrics(0) and saw[0][3] - saw[0][1] == u.GetSystemMetrics(1), saw)
            js("document.body.dispatchEvent(new KeyboardEvent('keydown',{key:'F11',bubbles:true,cancelable:true}))")
            check("F11 goes back to the same place", wait(lambda: not sh.full.on and rect() == was and js("document.body.classList.contains('fs')") is False, 8), (was, rect()))
            time.sleep(0.6)
            for want in (1, 0):
                js("document.getElementById('wzoom').click()")
                check("maximize" if want else "restore", wait(lambda: bool(u.IsZoomed(W.HWND(sh.hwnd))) == bool(want), 6))
                time.sleep(0.6)
            code = (f"import sys;sys.path.insert(0,{str(HERE.parent)!r});from app import window as w;from pathlib import Path;"
                    f"h=w.Shell(Path({str(data)!r}),hidden=True,content=Path({str(root)!r}));h.app_id={sh.app_id!r};print(h.run())")
            out = subprocess.run([sys.executable, "-B", "-c", code], capture_output=True, text=True, timeout=40, creationflags=0x08000000)
            check("a second one shows the first and ends", out.stdout.strip() == "0" and wait(lambda: sh.brought == 1, 5), out.stderr)
            wait(lambda: js("!reading") is True, 40)
            tab("results")
            wait(lambda: sh.left()["screen"] == "results", 5)
            js("window.old=1")
            sh.redraw()
            check("the page can be drawn anew, on the screen it showed", wait(lambda: js("window.old===undefined") is True and text("h1") == "Results", 40))
            js("window.old=1")
            wait(lambda: js("!reading") is True, 40)
            check("the page's process is ended", end_page(sh) == 1 and wait(lambda: not sh.here.is_set(), 10))
            check("page comes back after a crash", wait(lambda: sh.here.is_set(), 30) and wait(lambda: js("window.old===undefined") is True and text("h1") == "Results", 40))
            tab("drafts")
            wait(lambda: js("reading===false&&!!S.d") is True, 40)
            check("video still loads then", wait(lambda: (js(f"({v}||{{}}).readyState") or 0) >= 1, 20), str(js("(document.querySelector('article')||{}).textContent"))[:300])
        except Exception as e:
            check("the check itself", False, repr(e))
        finally:
            try:
                js("setTimeout(()=>document.getElementById('wclose').click(),200);1")
            except Exception as e:
                print("the page doesn't answer:", e)
            closed = wait(lambda: not u.IsWindow(W.HWND(sh.hwnd)), 20)
            check("closes from its own button", closed)
            if not closed:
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
        crash = [x for x in rest if "page-gone" in x]
        check("the crash is in the log, nothing else", len(crash) == 1 and rest == crash and not sh.lost, "\n".join(rest[-12:]))
        check("no WebView2 profile, the shared window's own", not (data / ".webview").exists() and (data / ".window").is_dir())
    finally:
        done.set()
        sandbox.drop(root)
        sandbox.drop(data)
    print(f"{len(bad)} failed" if bad else "all ok")
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main())
