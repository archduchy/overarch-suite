"""The strip and the Settings card on their own test page, in the installed Chrome without a window: every row of the table by mouse
and by keyboard, light and dark, and one whole update against the pretend page and the pretend installer.
Run: python tests/window_update.py (under a minute). A part: dark, light, whole. With --shots <folder>: pictures of every state as well."""
import base64
import json
import os
import socket
import struct
import subprocess
import sys
import tempfile
import time
from pathlib import Path

from update_common import HERE, PAGE_PARTS, SOURCE, TMP, Bench, Page, content, end_installer, forget, free_to_leave, installer, starts, update_start, updates, wait

CHROME = Path(os.environ["ProgramFiles"]) / "Google/Chrome/Application/chrome.exe"
SHOTS = Path(sys.argv[sys.argv.index("--shots") + 1]) if "--shots" in sys.argv else None
bad, done = [], [0]


def check(name, ok, more=""):
    done[0] += 1
    if not ok:
        bad.append(name)
        print("FAIL  " + name, more, flush=True)


class Chrome:
    """The browser and one page in it, spoken to over its own port on 127.0.0.1. call(word): what the page's hub_update gives."""

    def __init__(self, html: str, call):
        self.call, self.n, self.events, self.buf = call, 0, [], b""
        self.dir = Path(tempfile.mkdtemp(prefix="chrome-", dir=TMP))
        (self.dir / "page.html").write_text(html, encoding="utf-8")
        self.p = subprocess.Popen([str(CHROME), "--headless=new", "--mute-audio", "--disable-gpu", "--no-first-run", "--disable-breakpad", "--disable-background-networking", "--disable-sync",
                                   "--disable-component-update", "--disable-extensions", "--no-default-browser-check", "--remote-debugging-port=0", f"--user-data-dir={self.dir / 'profile'}",
                                   "--window-size=1100,760", "about:blank"], stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        f = self.dir / "profile" / "DevToolsActivePort"
        try:  # Chrome may be writing this file just now, and Windows lets nobody read it meanwhile
            there = wait(lambda: f.exists() and len(update_start.patient(f.read_text).split()) == 2, 40)
        except BaseException:
            self.close()
            raise
        if not there:
            self.close()
            raise SystemExit("BAD: Chrome did not start")
        port, path = update_start.patient(f.read_text).split()
        self.s = socket.create_connection(("127.0.0.1", int(port)), 20)
        self.s.sendall(f"GET {path} HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: {base64.b64encode(os.urandom(16)).decode()}\r\n"
                       "Sec-WebSocket-Version: 13\r\n\r\n".encode())
        while b"\r\n\r\n" not in self.buf:
            self.buf += self.s.recv(4096)
        self.buf = self.buf.split(b"\r\n\r\n", 1)[1]
        self.at = None
        target = next(t for t in self.do("Target.getTargets")["targetInfos"] if t["type"] == "page")
        self.at = self.do("Target.attachToTarget", targetId=target["targetId"], flatten=True)["sessionId"]
        for d in ("Runtime", "Page", "Log"):
            self.do(d + ".enable")
        self.do("Runtime.addBinding", name="toPython")
        self.do("Page.navigate", url=(self.dir / "page.html").as_uri())
        wait(lambda: self.js("document.readyState") == "complete" and self.js("typeof Updates") == "object")

    def _read(self, n):
        while len(self.buf) < n:
            got = self.s.recv(1 << 16)
            if not got:
                raise SystemExit("BAD: Chrome has gone")
            self.buf += got
        out, self.buf = self.buf[:n], self.buf[n:]
        return out

    def _message(self):
        text = b""
        while True:
            a, b = self._read(2)
            n = b & 127
            n = struct.unpack(">H", self._read(2))[0] if n == 126 else struct.unpack(">Q", self._read(8))[0] if n == 127 else n
            text += self._read(n)
            if a & 128:
                return json.loads(text)

    def _send(self, method, params):
        self.n += 1
        raw = json.dumps({"id": self.n, "method": method, "params": params, **({"sessionId": self.at} if self.at else {})}).encode()
        mask = os.urandom(4)
        head = b"\x81" + (struct.pack("B", 128 | len(raw)) if len(raw) < 126 else struct.pack(">BH", 254, len(raw)) if len(raw) < 65536 else struct.pack(">BQ", 255, len(raw)))
        self.s.sendall(head + mask + bytes(c ^ mask[i % 4] for i, c in enumerate(raw)))
        return self.n

    def do(self, method, **params):
        n = self._send(method, params)
        while True:
            m = self._message()
            if m.get("id") == n:
                if "error" in m:
                    raise RuntimeError(f"{method}: {m['error']}")
                return m["result"]
            self._event(m)

    def _event(self, m):
        if m.get("method") == "Runtime.bindingCalled":  # the page asks Python
            q = json.loads(m["params"]["payload"])
            self._send("Runtime.evaluate", {"expression": f"answers[{q['id']}]({json.dumps(self.call(q['word']))})"})
        elif m.get("method") in ("Runtime.exceptionThrown", "Log.entryAdded") or m.get("method") == "Runtime.consoleAPICalled" and m["params"]["type"] in ("error", "warning"):
            self.events.append(json.dumps(m["params"])[:400])

    def js(self, code):
        r = self.do("Runtime.evaluate", expression=code, awaitPromise=True, returnByValue=True)
        if "exceptionDetails" in r:
            raise RuntimeError(f"{code[:80]}: {json.dumps(r['exceptionDetails'])[:400]}")
        return r["result"].get("value")

    def click(self, css):
        x, y = self.js(f"(()=>{{const r=document.querySelector({css!r}).getBoundingClientRect();return [r.x+r.width/2,r.y+r.height/2]}})()")
        for t in ("mousePressed", "mouseReleased"):
            self.do("Input.dispatchMouseEvent", type=t, x=x, y=y, button="left", clickCount=1)

    def key(self, key, code=0, text=""):
        self.do("Input.dispatchKeyEvent", type="keyDown", key=key, code=key if key != " " else "Space", windowsVirtualKeyCode=code, text=text)
        self.do("Input.dispatchKeyEvent", type="keyUp", key=key, code=key if key != " " else "Space", windowsVirtualKeyCode=code)

    def picture(self, name):
        if SHOTS:
            SHOTS.mkdir(parents=True, exist_ok=True)
            time.sleep(0.35)  # colours and the bar have come to rest
            (SHOTS / f"{name}.png").write_bytes(base64.b64decode(self.do("Page.captureScreenshot", format="png")["data"]))

    def close(self):
        """This test's own browser, and nobody else's: by the process that was started here."""
        try:
            self.at = None
            self._send("Browser.close", {})
            self.p.wait(10)
        except (OSError, AttributeError, subprocess.TimeoutExpired):
            subprocess.run(["taskkill", "/PID", str(self.p.pid), "/T", "/F"], capture_output=True, creationflags=0x08000000)
            self.p.wait(10)


def html(look):
    from hub import suitewin
    shim = ("const answers={};let asks=0;window.pywebview={api:{hub_update:(word)=>new Promise((r)=>{const id=++asks;answers[id]=r;toPython(JSON.stringify({id,word}))}),"
            "win_state:async()=>({max:false,fullscreen:false,hidden:false}),win_theme:async()=>({ok:true}),win_motion:async()=>({ok:true})}};")
    parts = {"/*UPDATE_CSS*/": (PAGE_PARTS / "update.css").read_text(encoding="utf-8"), "/*UPDATE_JS*/": (PAGE_PARTS / "update.js").read_text(encoding="utf-8"), "/*EXTRA*/": shim,
             "THEME": look, **suitewin.page_parts()}
    text = (HERE / "update_page.html").read_text(encoding="utf-8")
    for a, b in parts.items():
        text = text.replace(a, b)
    return text


SEEN = """(()=>{const h=document.getElementById('update');if(h.hidden)return null;const t=(q)=>{const e=h.querySelector(q);return e&&!e.hidden?e.textContent:''};
return{kind:h.dataset.kind,bold:t('b'),text:t('.text'),more:t('.more'),news:[...h.querySelectorAll('li')].map(e=>e.textContent),buttons:[...h.querySelectorAll('button')].map(b=>[b.dataset.word,b.textContent]),
tags:[...h.querySelectorAll('*')].map(e=>e.localName).filter(x=>!['div','p','b','span','ul','li','button','i'].includes(x)),k:h.dataset.k,wide:document.documentElement.scrollWidth<=innerWidth&&h.scrollWidth<=h.clientWidth+1,
said:[...document.querySelectorAll('body>.sr')].map(e=>[e.getAttribute('role'),e.textContent]),
bar:h.querySelector('.bar')?[h.querySelector('.bar').getAttribute('aria-valuenow'),h.querySelector('.bar i').style.transform]:null}})()"""
ACCEPTED = {"version": "1.1", "day": "2027-01-01", "text": "a" * 64}
FOCUS = "(()=>{const a=document.activeElement;return a.dataset.word||a.id||a.localName})()"


class Stage:
    """The real texts of hub/updates.py for a state that is set from here; a press is written down and ends the state."""

    def __init__(self, bench):
        self.u = bench.new()
        self.u.begun, self.pressed = True, []
        bench.unfinished()

    def set(self, kind, **more):
        self.u.kind, self.u.got, self.u.was_on = kind, 0, False
        c = content(size=434_000_000, space=4_200_000_000, news=["Drawing is faster", "<img src=x onerror=window.pwned=1> is only text", "Zoë's brushes – 100 % & more"])
        self.u.content = {k: c[k] for k in ("size", "space", "news", "version", "apps", "sha256", "made", "licence")}
        for k, v in more.items():
            setattr(self.u, k, v)

    def do(self, word):
        if word != "state":
            self.pressed.append(word)
            self.u.kind = ""
        return {"ok": True, **self.u._state()}


def soon(c, ok, seconds=8):
    return wait(lambda: ok(c.js(SEEN)), seconds)


def rows(page, look):
    b = Bench(page)
    st = Stage(b)
    c = Chrome(html(look), lambda word: st.do(word))
    poke = lambda: c.js("Updates.start(document.getElementById('update'))")  # asks at once, not only after five seconds
    try:
        check(look + ": nothing to say, no strip", c.js(SEEN) is None)
        tether = {"id": "tether", "name": "Tether", "window": True}
        for state, (bold, _, buttons, is_bad) in [*updates.STRIP.items(), ("ready-pages", updates.STRIP["ready"]), ("starting-pages", updates.STRIP["starting"])]:
            kind, _, pages = state.partition("-")
            b.accepted(None if pages else ACCEPTED)
            for how in (["mouse", "keys"] if buttons else ["look"]):
                for i, (word, label) in enumerate(buttons or [("", "")]):
                    name = f"{look}: {state}, {label or 'no button'}, {how}"
                    b.apps[:] = [{"id": "keystone", "name": "Keystone", "window": True}, tether] if kind == "ready" else []
                    st.set(kind, pages=bool(pages), was_on=kind == "done", got=120_000_000 if kind == "downloading" else 0)
                    st.pressed.clear()
                    want = st.u._state()["strip"]
                    check(name + ": says whether the installer shows its licence", ("licence" in want["text"]) == bool(pages), want["text"])
                    poke()
                    if not soon(c, lambda s: s and s["kind"] == kind):
                        check(name + ": shown", False, c.js(SEEN))
                        continue
                    s = c.js(SEEN)
                    check(name + ": words", [s["bold"], s["text"], s["more"], s["news"], s["buttons"]] == [bold, want["text"], want["more"], want["news"], [list(x) for x in buttons]], s)
                    check(name + ": only plain text", s["tags"] == [] and c.js("window.pwned") is None, s["tags"])
                    check(name + ": fits", s["wide"])
                    check(name + ": colour", s["k"] == ("bad" if is_bad else "info"))
                    said = dict(s["said"][-2:])
                    check(name + ": read out", bold in said["alert" if is_bad else "status"] and said["status" if is_bad else "alert"] == "", said)
                    if kind == "downloading":
                        check(name + ": bar", s["bar"] == ["27", "scaleX(0.276498)"], s["bar"])
                    if not i and how != "keys":
                        c.picture(f"{look}-{state}")
                    if how == "mouse":
                        c.click(f"#update button[data-word={word}]")
                    elif how == "keys":
                        c.js("document.getElementById('before').focus()")
                        check(name + ": takes no focus", c.js(FOCUS) == "before")
                        for _ in range(i + 1):
                            c.key("Tab", 9)
                        check(name + ": Tab order", c.js(FOCUS) == word, c.js(FOCUS))
                        check(name + ": the focus shows", c.js("(()=>{const s=getComputedStyle(document.activeElement);return s.outlineStyle!=='none'&&parseFloat(s.outlineWidth)>=2})()"))
                        c.key(*(("Enter", 13, "\r") if i % 2 else (" ", 32, " ")))
                    if buttons:
                        check(name + ": one word is sent", wait(lambda: c.js("1") and st.pressed == [word], 5), st.pressed)
                        check(name + ": gone", soon(c, lambda s: s is None))
                        check(name + ": the focus is somewhere", c.js(FOCUS) not in ("body", ""), c.js(FOCUS))
        st.set("found")
        poke()
        soon(c, lambda s: s)
        for w in (420, 700):
            c.do("Emulation.setDeviceMetricsOverride", width=w, height=760, deviceScaleFactor=1, mobile=False)
            check(f"{look}: fits at {w}", c.js(SEEN)["wide"])
            c.picture(f"{look}-narrow-{w}")
        c.do("Emulation.clearDeviceMetricsOverride")
        # Settings
        CARD = "[...document.querySelectorAll('.card')].find(c=>c.querySelector('h3').textContent==='Updates')"
        c.js("Suite.settings(true)")
        wait(lambda: c.js(f"!!({CARD})"))
        text = c.js(f"{CARD}.textContent")
        check(look + ": the card", all(x in text for x in ("Look for updates", updates.ABOUT_LOOKING, "Look now")), text)
        check(look + ": the card offers it", c.js(f"[...{CARD}.querySelectorAll('.btn')].map(b=>b.textContent).join()") == "Update,Look now")
        c.picture(f"{look}-settings")
        st.pressed.clear()
        c.js(f"{CARD}.querySelector('.switch').click()")
        check(look + ": switch", wait(lambda: c.js("1") and st.pressed == ["off"]), st.pressed)
        st.u.answer = "newest"
        c.js(f"[...{CARD}.querySelectorAll('.btn')].at(-1).click()")
        check(look + ": its answer", wait(lambda: c.js(f"{CARD}.querySelector('[role=status]').textContent") == "You have the newest version."))
        c.js("Suite.settings(false)")
        b.list.pop("updates")
        b.write()
        poke()
        time.sleep(0.2)
        c.js("Suite.settings(true)")
        wait(lambda: c.js(f"!!({CARD})"))
        check(look + ": the card of a copy that may not look", c.js(f"{CARD}.textContent") == "Updates" + updates.NOT_THIS_COPY and not c.js(f"!!{CARD}.querySelector('button')"), c.js(f"{CARD}.textContent"))
        check(look + ": no error in the page", not c.events, c.events)
    finally:
        c.close()
        b.close()


def whole(page):
    """One update from the notice to the end, with the real code behind the page."""
    b = Bench(page)
    page.release(body=installer())
    u = b.new(looks=True)
    c = Chrome(html("dark"), u.do)
    try:
        check("whole: found by itself", soon(c, lambda s: s and s["kind"] == "found", 12))
        c.click("#update button[data-word=get]")
        check("whole: ready", soon(c, lambda s: s and s["kind"] == "ready", 15), c.js(SEEN))
        c.js("document.getElementById('before').focus()")
        c.key("Tab", 9)
        c.key("Enter", 13, "\r")
        check("whole: the installer runs", wait(lambda: c.js("1") and starts(), 20), b.logs)
        check("whole: starting", soon(c, lambda s: s and s["kind"] == "starting"))
        check("whole: the focus stays on the strip", c.js(FOCUS) == "update", c.js(FOCUS))
        end_installer(7)
        check("whole: newer here", soon(c, lambda s: s and s["kind"] == "newer", 15), c.js(SEEN))
        check("whole: the focus is on its button", c.js(FOCUS) == "later", c.js(FOCUS))
        c.key(" ", 32, " ")
        check("whole: gone", soon(c, lambda s: s is None))
        check("whole: no error in the page", not c.events, c.events)
    finally:
        c.close()
        left, gone = b.close()
        check("whole: nothing left behind", (left, gone) == ([], True), left)


if __name__ == "__main__":
    free_to_leave()
    forget()
    page = Page()
    at = time.monotonic()
    only = [a for a in sys.argv[1:] if a in ("dark", "light", "whole")] or ["dark", "light", "whole"]
    for look in only:
        whole(page) if look == "whole" else rows(page, look)
    print(f"{done[0]} checks, {len(bad)} failed, {time.monotonic() - at:.0f} s")
    sys.exit(1 if bad else 0)
