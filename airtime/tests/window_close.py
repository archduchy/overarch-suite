"""Closing with and without an unsaved note, in the real window, hidden, on a temporary copy: the messages Alt+F4, the taskbar
and Overarch end in, sent to this test's own window. Run: python -B tests/window_close.py [part ...], one window after another."""
import ctypes
import json
import os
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
from app.window import Shell  # noqa: E402
from window_check import DRAFT, bad, check, end_page, last, u, wait  # noqa: E402

NOTE = "The ending is too fast,\nand the title is cut off."
CLOSE, SYSCOMMAND, SC_CLOSE = 0x0010, 0x0112, 0xF060
u.GetWindow.restype, u.GetWindow.argtypes = W.HWND, [W.HWND, W.UINT]
u.GetWindowLongPtrW.restype = ctypes.c_ssize_t
QUESTION = "[...document.querySelectorAll('.veil:not(.leaving) .dialog')].filter(d=>d.getAttribute('aria-label')==='Unsaved note')"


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


def kept(data):
    """The notes the app keeps by itself until they are saved."""
    try:
        return json.loads((data / "notes.json").read_text(encoding="utf-8"))
    except FileNotFoundError:
        return None


class Hand:
    """What a test does to the window and reads from it."""

    def __init__(self, sh):
        self.sh, self.h, self.js = sh, W.HWND(sh.hwnd), sh.shell.js

    def drafts(self):
        check("window opens", self.sh.ready.wait(60) and wait(lambda: self.js("!!S.d&&!reading") is True, 90))
        self.js(f"S.pick={json.dumps(DRAFT)};go('drafts')")
        check("a note can be typed", wait(lambda: self.js("!!document.querySelector('.decide textarea')") is True, 10))

    def type(self, text):
        self.js(f"(()=>{{const n=document.querySelector('.decide textarea');n.focus();n.value={json.dumps(text)};n.dispatchEvent(new Event('input',{{bubbles:true}}))}})()")
        time.sleep(0.3)

    def post(self, msg, wp=0):
        u.PostMessageW(self.h, msg, wp, 0)

    def taskbar(self):
        """What Alt+F4 and the taskbar send. A test's window is switched off, so that it can never take the keyboard, and Windows
        gives such a window no commands: it is on for that moment."""
        u.EnableWindow(self.h, True)
        got = ctypes.c_size_t()
        u.SendMessageTimeoutW(self.h, SYSCOMMAND, SC_CLOSE, 0, 2, 5000, ctypes.byref(got))
        u.EnableWindow(self.h, False)

    def there(self):
        return bool(u.IsWindow(self.h) and u.IsWindowVisible(self.h))

    def asks(self, s=6):
        return wait(lambda: not self.there() or self.js(QUESTION + ".length") == 1, s) and self.there()

    def answer(self, text):
        self.js(f"[...{QUESTION}[0].querySelectorAll('button')].find(b=>b.textContent==={json.dumps(text)}).click()")

    def note(self):
        return self.js("(document.querySelector('.decide textarea')||{}).value")

    def above(self):  # visible windows over this one that are not "always on top"
        n, x = 0, u.GetWindow(self.h, 3)
        while x:
            n += bool(u.IsWindowVisible(W.HWND(x)) and not u.GetWindowLongPtrW(W.HWND(x), -20) & 8)
            x = u.GetWindow(x, 3)
        return n


def asked(t):
    """An unsaved note: every way of closing asks the same question."""
    t.drafts()
    t.type(NOTE)
    t.post(CLOSE)
    ok = t.asks()
    check("a close message with an unsaved note: the window stays and asks", ok)
    if not ok:
        return
    words = t.js(QUESTION + "[0].textContent")
    check("the note is in its file by then", kept(t.sh.data) == {DRAFT: NOTE}, kept(t.sh.data))
    check("the question", "Your note is not saved yet. Close Airtime and lose it?" in words and "Keep editing" in words and "Close without saving" in words, words)
    time.sleep(5)
    check("it stays as long as nobody answers", t.there() and t.js(QUESTION + ".length") == 1)
    t.post(CLOSE)
    t.taskbar()
    time.sleep(5)
    check("asked twice more: still one question", t.there() and t.js(QUESTION + ".length") == 1)
    check("signing out is not held up by it", [end_session(h, 0x0011, 0) for h in (t.h, out_window())] == [1, 1])
    end_session(out_window(), 0x0016, 0)
    check("somebody else called it off: the question is still there", t.there() and t.js(QUESTION + ".length") == 1 and t.sh.unsaved)
    t.answer("Keep editing")
    check("Keep editing: the note is still there", wait(lambda: t.js(QUESTION + ".length") == 0, 3) and t.note() == NOTE and t.js(f"S.notes[{json.dumps(DRAFT)}]") == NOTE, t.note())
    check("and the cursor is back in it", t.js("document.activeElement.tagName") == "TEXTAREA")
    u.ShowWindow(t.h, 7)  # minimized, no other window becomes active
    check("minimized", wait(lambda: u.IsIconic(t.h), 5))
    n = t.sh.brought
    t.taskbar()
    ok = t.asks() and wait(lambda: not u.IsIconic(t.h) and t.sh.brought == n + 1, 0.5)  # Python hears that it asks some 16 ms after the page shows it
    time.sleep(0.5)
    check("closed from the taskbar while minimized: it comes back, once, and asks", ok and not u.IsIconic(t.h) and t.sh.brought == n + 1, t.sh.brought - n)
    t.js("document.body.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true}))")
    check("Esc keeps the note too", wait(lambda: t.js(QUESTION + ".length") == 0, 3) and t.there() and t.note() == NOTE)
    u.SetWindowPos(t.h, W.HWND(1), 0, 0, 0, 0, 0x0013)  # behind everything
    behind = wait(lambda: t.above() > 0, 3)
    t.post(CLOSE)
    check("closed while behind others: it comes to the front", t.asks() and (not behind or wait(lambda: t.above() == 0, 3)) and not u.GetWindowLongPtrW(t.h, -20) & 8, t.above())
    t.answer("Keep editing")
    wait(lambda: t.js(QUESTION + ".length") == 0, 3)
    t.js("go('today')")
    t.js("document.getElementById('wclose').click()")
    check("the red button asks the same, also from another screen", t.asks() and t.js(QUESTION + "[0].textContent") == words)
    t.answer("Keep editing")
    wait(lambda: t.js(QUESTION + ".length") == 0, 3)
    t.js("go('drafts')")
    check("the note is still there after all that", wait(lambda: t.note() == NOTE, 5), t.note())
    t.js("document.querySelector('.decide textarea').focus()")
    t.post(CLOSE)
    t.asks()
    t.js("window.was={card:document.querySelector('article'),note:document.querySelector('.decide textarea')};draw()")  # as when the covers arrive under the question
    check("the screen is drawn again under the question, the note stays the same one", wait(lambda: t.js("!was.card.isConnected&&!!document.querySelector('article')&&document.querySelector('.decide textarea')===was.note") is True, 5) and t.note() == NOTE, t.note())
    t.answer("Keep editing")
    check("then too the cursor is back in the note", wait(lambda: t.js("document.activeElement.tagName") == "TEXTAREA" and t.note() == NOTE, 3))
    t.post(CLOSE)
    check("asks once more", t.asks())
    t.answer("Close without saving")
    check("Close without saving closes", wait(lambda: not t.there(), 3))
    check("and the note is not kept", wait(lambda: kept(t.sh.data) is None, 3), kept(t.sh.data))


def nothing(t):
    """No note, or one that was taken out again: closes at once."""
    t.drafts()
    t.type(NOTE)
    t.type("  \n")
    t.js("window.asked=0;{const f=Suite.confirm;Suite.confirm=(o)=>{window.asked++;return f(o)}}")
    t0 = time.monotonic()
    t.post(CLOSE)
    ok = wait(lambda: not t.there(), 10)
    check("no unsaved note: closes at once", ok and time.monotonic() - t0 < 2, f"{time.monotonic() - t0:.1f} s")


def early(t):
    """Closed while the page is still loading."""
    wait(lambda: t.there(), 20)
    t.post(CLOSE)
    check("closes before the page is there", wait(lambda: not t.there(), 5))


def stuck(t):
    """The page is there and doesn't answer: the window closes all the same."""
    t.drafts()
    t.type(NOTE)
    t.js("setTimeout(()=>{const t=Date.now();while(Date.now()-t<40000);},100);1")
    time.sleep(0.5)
    t0 = time.monotonic()
    t.post(CLOSE)
    ok, took = wait(lambda: not t.there(), 15), time.monotonic() - t0
    check("a page that does not answer: closes after a short wait", ok and 3 < took < 8, f"{took:.1f} s")
    check("its note is kept for the next start", kept(t.sh.data) == {DRAFT: NOTE}, kept(t.sh.data))


def crashed(t):
    """The page has crashed: nothing can ask any more, and the note is kept for the next start."""
    t.drafts()
    t.type(NOTE)
    t.sh.redraw = lambda: None  # stays crashed
    log = t.sh.data / "app.log"
    check("the page crashed", end_page(t.sh) == 1 and wait(lambda: log.exists() and "page-gone" in log.read_text(encoding="utf-8"), 15))
    t.post(CLOSE)
    check("a crashed page: closes", wait(lambda: not t.there(), 7))
    check("its note is kept", kept(t.sh.data) == {DRAFT: NOTE}, kept(t.sh.data))


def again(t):
    """The start after a sign-out: the note is offered, taken up, and gone after "Close without saving"."""
    bar = "document.getElementById('kept')"
    check("it opens", t.sh.ready.wait(60) and wait(lambda: t.js("!!S.d&&!reading") is True, 90))
    check("a line says so", wait(lambda: t.js(f"!{bar}.hidden&&{bar}.offsetHeight>20&&{bar}.textContent.endsWith('was never saved. Show it')") is True, 5), t.js(bar + ".textContent"))
    t.js(bar + ".querySelector('button').click();1")
    go = "[...document.querySelectorAll('#keptnotes button')].find(b=>b.textContent==='Go on with it')"
    check("it shows the note", wait(lambda: t.js("!!" + go) is True, 5) and t.js("document.querySelector('#keptnotes .cap > span').textContent") == NOTE)
    time.sleep(0.5)
    t.js(go + ".click();1")
    check("Go on with it: the note is back in its place, the cursor in it", wait(lambda: t.note() == NOTE and t.js("document.activeElement.tagName") == "TEXTAREA" and t.js("S.pick") == DRAFT, 5), t.note())
    check("the line is gone", t.js(bar + ".hidden") is True)
    t.post(CLOSE)
    check("now closing asks about it", t.asks())
    t.answer("Close without saving")
    check("closes", wait(lambda: not t.there(), 3))
    check("and it is not offered again", wait(lambda: kept(t.sh.data) is None, 3), kept(t.sh.data))


def untouched(t):
    """The same, and he doesn't look at it: closing has nothing to ask, the note waits on."""
    check("it opens", t.sh.ready.wait(60) and wait(lambda: t.js("!!S.d&&!reading") is True, 90))
    t0 = time.monotonic()
    t.post(CLOSE)
    check("closes at once", wait(lambda: not t.there(), 10) and time.monotonic() - t0 < 2, f"{time.monotonic() - t0:.1f} s")
    check("the note waits for the next start", kept(t.sh.data) == {DRAFT: NOTE}, kept(t.sh.data))


def broken(t):
    """The page answers with an error while a note is unsaved: the window stays (the kit asks, and in a test it hears "Keep open")."""
    t.drafts()
    t.type(NOTE)
    t.js("window.real=closeAsk;closeAsk=()=>{throw new Error('made up')};1")
    t.post(CLOSE)
    time.sleep(3)
    check("an error over the question: nothing is lost", t.there() and t.note() == NOTE)
    t.js("closeAsk=window.real;1")
    t.post(CLOSE)
    check("then it asks as usual", t.asks())
    t.answer("Close without saving")
    check("and closes", wait(lambda: not t.there(), 3))


def reading(t):
    """Closed while the content project is being read: nothing waits for it."""
    wait(lambda: t.sh.here.is_set() and t.sh.bridge.procs, 60)
    busy, t0 = bool(t.sh.bridge.procs), time.monotonic()
    t.post(CLOSE)
    check("closes in the middle of a reading, at once", busy and wait(lambda: not t.there(), 10) and time.monotonic() - t0 < 2, f"{busy} {time.monotonic() - t0:.1f} s")


def deciding(t):
    """Closed while a decision is being saved: it is saved, once, before the program ends."""
    t.drafts()
    t.js("document.querySelector('[data-act=approve]').click()")
    check("the question", wait(lambda: t.js("!!document.getElementById('askyes')&&!document.getElementById('askyes').disabled") is True, 10))
    t.js("document.getElementById('askyes').click();1")
    check("it is being saved", wait(lambda: any("decide.py" in " ".join(p.args) for p in list(t.sh.bridge.procs)), 5))
    t.post(CLOSE)
    check("the window closes", wait(lambda: not t.there(), 12))


def signout(t):
    """Windows signs out with a note unsaved and the question open."""
    t.drafts()
    t.type(NOTE)
    t.post(CLOSE)
    t.asks()
    asks, place = [end_session(h, 0x0011, 0) for h in (t.h, out_window())], t.sh.data / "window.json"
    place.unlink(missing_ok=True)
    t0 = time.monotonic()
    end_session(out_window(), 0x0016, 1)
    took = time.monotonic() - t0
    check("signing out is not held up by the question", asks == [1, 1] and took < 4, f"{asks}, {took:.1f} s")
    check("the window's place is saved by then", place.is_file() and not t.sh.unsaved)
    check("the note is kept for the next start", kept(t.sh.data) == {DRAFT: NOTE}, kept(t.sh.data))
    global gone
    gone = t  # Windows ends this program now; one() does it in its place and the caller looks for what is left


def moved(t):
    """The first start after 1.2.4: its window place, theme and choices are there, and the place is kept again."""
    t.sh.ready.wait(60)
    zoom = lambda: t.js("setTimeout(()=>document.getElementById('wzoom').click(),50);1")
    check("opens maximized", wait(lambda: u.IsZoomed(t.h), 8))
    check("theme, less motion and the choices", t.js("document.documentElement.className") == "light oa-reduced"
          and t.js("[S.brand,S.platform,wkS.metric].join()") == "brand2,tiktok,pct", t.js("document.documentElement.className+[S.brand,S.platform,wkS.metric].join()"))
    zoom()
    r = W.RECT()
    wait(lambda: not u.IsZoomed(t.h), 8)
    time.sleep(0.5)
    u.GetWindowRect(t.h, ctypes.byref(r))
    check("restores to the old place", [r.left, r.top, r.right, r.bottom] == OLD["window.json"]["rect"], [r.left, r.top, r.right, r.bottom])
    zoom()
    check("maximizes again", wait(lambda: u.IsZoomed(t.h), 8))
    t.js("setTimeout(()=>document.getElementById('wclose').click(),50);1")
    check("closes", wait(lambda: not t.there(), 5))


def lost(t):
    """The window's program dies: noticed at once, said once, and by then nothing holds up a new start."""
    t.drafts()
    said, noticed, tell, other = [], [], t.sh.window_lost, Shell(t.sh.data, hidden=True, content=t.sh.content)
    t.sh.window_lost = lambda why: (noticed.append(time.monotonic()), tell(why))
    other.app_id = t.sh.app_id
    t.sh.say_lost = lambda: said.append((t.sh.mutex, t.sh.shell.proc.poll() is not None, other.first()))  # stands in for the box
    t0 = time.monotonic()
    t.sh.shell.proc.kill()
    check("noticed at once", wait(lambda: noticed, 10) and noticed[0] - t0 < 4, noticed and noticed[0] - t0)
    check("said once, when a new start gets its turn", wait(lambda: said, 15) and said == [(None, True, True)], said)


# as 1.2.4 wrote them
OLD = {"window.json": {"rect": [120, 90, 1280, 860], "max": True},
       "settings.json": {"theme": "light", "reduce_motion": True, "view": {"brand": "brand2", "platform": "tiktok", "range": "30", "metric": "pct"}}}
PARTS = {f.__name__: f for f in (asked, nothing, early, stuck, crashed, broken, reading, deciding, moved, lost, again, untouched, signout)}
gone = None


def only_the_made_error(lines):
    """Only tracebacks, each from asking the page and each ending in the script error that `broken` provokes."""
    head, *blocks = "\n".join(lines).split("Traceback (most recent call last):")
    ends = [[x for x in b.splitlines() if x and not x.startswith(" ")] for b in blocks]
    return bool(blocks) and not head and all("in page_asks" in b for b in blocks) and \
        all(len(e) == 1 and e[0].startswith("app.shellwin.ShellError: Script failed to execute") for e in ends)


def one(name, root):
    data = Path(tempfile.mkdtemp(prefix="airtime-w-"))
    if name == "moved":
        for n, d in OLD.items():
            (data / n).write_text(json.dumps(d), encoding="utf-8")
    if name in ("again", "untouched"):  # what a sign-out left
        (data / "notes.json").write_text(json.dumps({DRAFT: NOTE}), encoding="utf-8")
    sh, over = Shell(data, hidden=True, content=root), threading.Event()
    log = root / "analytics" / "approvals.jsonl"
    before = log.read_bytes()

    def drive(sh):
        try:
            wait(lambda: sh.hwnd, 40)
            t = Hand(sh)
            PARTS[name](t)
        except Exception as e:
            check("the check itself", False, repr(e))
        if gone:
            print("window", sh.hwnd, data, flush=True)
            os._exit(1 if bad else 0)
        if not wait(lambda: not u.IsWindow(W.HWND(sh.hwnd)), 12):
            check("the window is gone", False)
            sh.shell.kill()
        over.set()

    def watch():
        end = time.monotonic() + 240
        while not over.wait(0.1):
            front = sh.hwnd and u.GetForegroundWindow() == sh.hwnd
            if front or time.monotonic() > end:
                print("FAIL  " + ("took the focus" if front else "took too long") + ", stopped after:", last[0], flush=True)
                os._exit(1)
    threading.Thread(target=watch, daemon=True).start()
    sh.run(drive)
    over.wait(20)
    if name == "deciding":
        new = [json.loads(x) for x in log.read_bytes()[len(before):].decode("utf-8").splitlines()]
        check("the decision is saved once", log.read_bytes().startswith(before) and [(x["video_id"], x["decision"]) for x in new] == [(DRAFT, "approve")], new)
        log.write_bytes(before)
    else:
        check("nothing was decided", log.read_bytes() == before)
    if name == "moved":
        check("the same files afterwards", {n: json.loads((data / n).read_text(encoding="utf-8")) for n in OLD} == OLD, [(data / n).read_text(encoding="utf-8") for n in OLD])
    f = data / "app.log"
    rest = [x for x in (f.read_text(encoding="utf-8").splitlines() if f.exists() else []) if x.strip() and not x.startswith("---") and not x.startswith("saved: ")]
    if name == "lost":  # a killed window program is stopped after a second, and the log says so
        rest = [x for x in rest if x != "window: its program had not ended after 1 s and was stopped"]
    if name == "broken":
        check("the log says only that", only_the_made_error(rest), "\n".join(rest[-12:]))
    else:
        want = {"stuck": "closed without asking about the unsaved note", "crashed": "window: {'ev': 'page-gone'", "lost": "the window is gone"}.get(name)
        check("the log says only that", bool(rest) and all(x.startswith(want) for x in rest) if want else not rest, "\n".join(rest[-12:]))
    sandbox.drop(data)
    sys.stdout.flush()
    os._exit(1 if bad else 0)


def left_nothing(name, said):
    """After a sign-out the program was ended from one moment to the next: its window and the window's program go with it."""
    if name != "signout":
        return True
    at = [x.split()[1:] for x in said.splitlines() if x.startswith("window ")]
    check("the window goes with its program", len(at) == 1 and wait(lambda: not u.IsWindow(W.HWND(int(at[0][0]))), 10), at)
    data = Path(at[0][1])
    wait(lambda: sandbox.drop(data, say=False) or not data.exists(), 45)  # its helpers let go of the profile a little later
    sandbox.drop(data)
    return not bad


def main():
    if len(sys.argv) == 3 and Path(sys.argv[2]).is_dir():
        one(sys.argv[1], Path(sys.argv[2]))
    failed, root = [], sandbox.make()
    try:
        for name in sys.argv[1:] or PARTS:
            print(f"== {name}: {PARTS[name].__doc__.splitlines()[0]}", flush=True)
            r = subprocess.run([sys.executable, "-B", str(Path(__file__).resolve()), name, str(root)], timeout=300, creationflags=0x08000000,
                               stdout=subprocess.PIPE, stderr=subprocess.STDOUT)  # without a pipe the lines are lost in a redirect
            said = r.stdout.decode("utf-8", "replace").replace("\r", "")
            print(said, end="", flush=True)
            if r.returncode or not left_nothing(name, said):
                failed.append(name)
    finally:
        sandbox.drop(root)
    print("failed: " + ", ".join(failed) if failed else "all ok")
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
