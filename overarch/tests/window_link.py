"""The question "Link your apps with your Claude?" and the Claude card in Settings, in the real window (hidden), against a
throwaway home folder: the real settings of Claude are never opened. Run: python tests/window_link.py"""
import json
import os
import shutil
import sys
import threading
import time
from ctypes import wintypes as W
from pathlib import Path

from common import HERE, Bench, wait
from hub import window as hw
from window_check import Focus, bad, check, log_of, u

sys.path.insert(0, str(HERE.parent))
from link.claude import NO_CLAUDE, Link  # noqa: E402


def run(what, steps, claude=True, kept=None, linked=False, more=None):
    b = Bench()
    b.app("one")
    root = b.root / "over"  # the link notes Claude's answer in its own Overarch's data folder
    for d in ("hub", "link"):
        shutil.copytree(HERE.parent / d, root / d, ignore=shutil.ignore_patterns("__pycache__"))
    for f in ("version.json", "apps.json"):
        shutil.copy(HERE.parent / f, root / f)
    home, data, config = b.root / "home", root / "data", b.write()
    data.mkdir()
    ours = {"overarch": {"command": sys.executable, "args": ["-E", str(root / "link" / "server.py")]}}
    settings = home / "Roaming/Claude/claude_desktop_config.json"
    settings.parent.mkdir(parents=True)
    if claude:
        settings.write_text(json.dumps({"mcpServers": ours if linked else {}, "theme": "dark"}), encoding="utf-8")
    if kept:
        (data / "claude-link.json").write_text(json.dumps(kept), encoding="utf-8")
    env = {"USERPROFILE": str(home), "APPDATA": str(home / "Roaming"), "LOCALAPPDATA": str(home / "Local"), "PATH": "",
           "SystemRoot": os.environ["SystemRoot"], **(more or {})}
    hub = hw.Hub(config, data, hidden=True, control_kw=b.seams(), link=lambda: Link(root, sys.executable, env))

    def drive(hub):
        wait(lambda: hub.shell, 30)
        js = hub.shell.js
        try:
            check(f"{what}: opens", hub.ready.wait(30) and wait(lambda: js("document.getElementById('count').textContent") == "0 of 1 open", 15))
            steps(hub, js, settings, data)
        finally:
            js("setTimeout(()=>document.getElementById('wclose').click(),50);1")
            if not wait(lambda: not u.IsWindow(W.HWND(hub.hwnd)), 20):
                check(f"{what}: closes", False)
                hub.shell.kill()
    focus = Focus(lambda: hub.hwnd, b.clean)
    try:
        hub.run(drive)
        check(f"{what}: nothing in the log", not log_of(data), log_of(data))
    finally:
        focus.done.set()
        b.clean()


BOX = "document.querySelector('.dialog:not(.leaving *)')"
asked = lambda js: js(f"({BOX}||{{}}).textContent||''") or ""
press = lambda js, word: js(f"[...{BOX}.querySelectorAll('button')].find(b=>b.textContent==={json.dumps(word)}).click();1")
CARD = "[...document.querySelectorAll('.card')].find(c=>c.querySelector('h3')&&c.querySelector('h3').textContent==='Claude')"
card = lambda js: js(f"({CARD}||{{}}).textContent||''") or ""
on_card = lambda js, word: js(f"[...{CARD}.querySelectorAll('button')].find(b=>b.textContent==={json.dumps(word)}).click();1")
words = lambda js: js(f"[...{CARD}.querySelectorAll('button')].map(b=>b.textContent).join()")
badge = lambda js: js(f"({CARD}.querySelector('.badge')||{{}}).textContent||''")
UNTESTED = "Linked, not fully tested yet"


def servers(f):
    for _ in range(50):
        try:
            return json.loads(f.read_text(encoding="utf-8")).get("mcpServers", {})
        except PermissionError:                             # the link is just putting the new file in its place
            time.sleep(0.05)
    raise PermissionError(f)


kept_in = lambda d: json.loads((d / "claude-link.json").read_text(encoding="utf-8")) if (d / "claude-link.json").exists() else {}


def yes(hub, js, settings, data):
    before = settings.read_bytes()
    check("asks at the first start", wait(lambda: "Link your apps with your Claude?" in asked(js), 10), asked(js))
    check("nothing is changed before the answer", settings.read_bytes() == before)
    check("the first time is noted while the question is still open", bool(kept_in(data).get("shown")), kept_in(data))
    check("the marked button is Link", js("document.activeElement.textContent") == "Link", js("document.activeElement.textContent"))
    n = hub.refused
    js("window.pywebview.api.hub_link('state; link').catch(()=>{});window.pywebview.api.hub_link('state','x').catch(()=>{});window.pywebview.api.hub_link(['link']).catch(()=>{});1")
    check("other words are refused", wait(lambda: hub.refused == n + 3, 6), hub.refused - n)
    press(js, "Link")
    check("Link links, and does not call it tested while no Claude is open", wait(lambda: "overarch" in servers(settings), 20)
          and wait(lambda: UNTESTED in asked(js) and "Claude is not open now" in asked(js), 20), asked(js))
    js("navigator.clipboard.writeText=async(t)=>{window.copied=t};1")  # never the person's own clipboard
    press(js, "Copy setup prompt")
    check("the setup prompt is copied", wait(lambda: "claude.py" in (js("window.copied||''") or ""), 10), js("window.copied||''"))
    press(js, "Close")
    check("Close closes it", wait(lambda: not asked(js), 5))
    check("kept", kept_in(data).get("last") == "linked")
    js("document.getElementById('gear').click();1")
    check("Settings says it is not tested", wait(lambda: badge(js) == "Not tested yet" and words(js) == "Test,Copy setup prompt,Unlink", 10), card(js))
    on_card(js, "Unlink")
    check("Unlink takes it away", wait(lambda: "overarch" not in servers(settings), 20) and wait(lambda: "no longer linked" in card(js) and not badge(js), 5), card(js))
    on_card(js, "Link")
    check("and Link puts it back", wait(lambda: "overarch" in servers(settings), 20) and wait(lambda: badge(js) and "Unlink" in words(js), 20), card(js))
    gone = servers(settings)
    settings.write_text(json.dumps({"mcpServers": {k: v for k, v in gone.items() if k != "overarch"}}), encoding="utf-8")
    js("document.getElementById('gear').click();1")
    time.sleep(1)
    js("document.getElementById('gear').click();1")
    check("an entry that is gone is not called connected", wait(lambda: "no longer in Claude" in card(js) and not badge(js) and "Unlink" not in card(js), 10), card(js))


def later(hub, js, settings, data):
    before = settings.read_bytes()
    wait(lambda: asked(js), 10)
    press(js, "Not now")
    check("Not now closes it", wait(lambda: not asked(js), 10))
    check("and changes nothing", settings.read_bytes() == before and len(list(settings.parent.iterdir())) == 1)
    offers(js, settings)


def offers(js, settings):
    js("document.getElementById('gear').click();1")
    check("Settings offers it", wait(lambda: js(f"({CARD}.querySelector('button')||{{}}).textContent") == "Link", 10) and not badge(js), card(js))
    on_card(js, "Link")
    check("and it links there", wait(lambda: "overarch" in servers(settings) and badge(js) == "Not tested yet", 20), card(js))


def escape(hub, js, settings, data):
    before = settings.read_bytes()
    wait(lambda: asked(js), 10)
    js("document.activeElement.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}));1")
    check("Escape closes it", wait(lambda: not asked(js), 10), asked(js))
    check("Escape changes nothing", settings.read_bytes() == before and bool(kept_in(data).get("shown")))


def fails(hub, js, settings, data):
    wait(lambda: asked(js), 10)
    settings.write_text("{damaged", encoding="utf-8")
    press(js, "Link")
    check("a failure is said", wait(lambda: "can’t be read" in asked(js), 20), asked(js))
    check("the damaged file is left alone", settings.read_text(encoding="utf-8") == "{damaged")
    press(js, "Close")
    check("Close", wait(lambda: not asked(js), 5))
    settings.write_text('{"mcpServers":{}}', encoding="utf-8")
    js("document.getElementById('gear').click();1")
    check("Settings says that it did not work", wait(lambda: "did not work last time" in card(js), 10), card(js))
    on_card(js, "Link")
    check("and it links from there", wait(lambda: "overarch" in servers(settings) and badge(js) == "Not tested yet", 20), card(js))
    (data / "app.log").unlink(missing_ok=True)


def quiet(hub, js, settings, data):
    time.sleep(3)
    check("does not ask", not asked(js), asked(js))


def answered(hub, js, settings, data):
    quiet(hub, js, settings, data)
    offers(js, settings)


def none(hub, js, settings, data):
    check("says plainly that there is no Claude", wait(lambda: NO_CLAUDE in asked(js), 10), asked(js))
    check("with nothing to link", js(f"[...{BOX}.querySelectorAll('button')].map(b=>b.textContent).join()") == "OK")
    press(js, "OK")
    wait(lambda: not asked(js), 10)
    js("document.getElementById('gear').click();1")
    check("Settings says there is no Claude", wait(lambda: NO_CLAUDE in card(js), 10) and js(f"{CARD}.querySelector('button')===null") is True, card(js))


def partly(hub, js, settings, data):
    quiet(hub, js, settings, data)
    second = settings.parents[2] / "Local/Claude-Data/claude_two/claude_desktop_config.json"
    second.parent.mkdir(parents=True)
    second.write_text("{}", encoding="utf-8")
    js("document.getElementById('gear').click();1")
    check("one of two accounts is not called connected", wait(lambda: "Only partly connected" in card(js), 10) and not badge(js) and words(js) == "Link,Copy setup prompt,Unlink", card(js))
    on_card(js, "Link")
    check("Link completes it", wait(lambda: "overarch" in servers(second) and badge(js) and words(js) == "Test,Copy setup prompt,Unlink", 20), card(js))


def restarts(hub, js, settings, data, first):
    """A made-up Claude is open: the question says that it restarts, Link does it, and only its answer counts."""
    from link.restart import Apps
    pids = lambda: {a["pid"] for a in Apps(hub.linking.make().env).running()}
    check("the question says that Claude restarts", wait(lambda: "closes and opens again by itself" in asked(js), 10), asked(js))
    check("three ways to answer", js(f"[...{BOX}.querySelectorAll('button')].map(b=>b.textContent).join()") == "Not now,Link and restart Claude,Link without a restart", asked(js))
    lit = js(f"[...{BOX}.querySelectorAll('button')].map(b=>[b.classList.contains('primary'),b===document.activeElement])")
    check("Enter links without a restart: that one is blue and has the keyboard", lit == [[False, False], [False, False], [True, True]], lit)
    check("what a restart ends stands in a box of its own", js(f"({BOX}.querySelector('.notice')||{{}}).textContent") == "Restarting ends the 3 Code sessions that are open in Claude.", asked(js))
    check("nothing is restarted before the answer", pids() == first)
    press(js, "Link and restart Claude")
    seen = set()
    done = lambda: seen.add(js(f"(({BOX}||document).querySelector('.ask')||{{}}).textContent||''")) or not asked(js)
    check("it closes by itself when Claude has answered", wait(done, 90), asked(js))
    check("the steps are shown", any("Closing Claude" in x for x in seen) and any("Linking your apps" in x or "Testing" in x for x in seen), seen)
    check("the answer is said with its time", wait(lambda: "Connected and tested" in (js("(document.querySelector('.toasts')||{}).textContent||''") or ""), 5))
    check("Claude is a new one", len(pids()) == 1 and pids() != first, (first, pids()))
    js("document.getElementById('gear').click();1")
    check("Settings says Connected and when", wait(lambda: badge(js) == "Connected" and "last opened the link at" in card(js) and words(js) == "Test,Unlink", 10), card(js))


def cards(hub, js, settings, data):
    """Every state of the Claude card at three widths, all made up: nothing here is pressed."""
    asked_for, now = [], {}
    hub.linking.do = lambda word: asked_for.append(word) or dict(now)
    base = {"claude": True, "linked": False, "part": False, "open": 1, "sessions": 3, "tested": False, "said": "", "note": ""}
    states = {"not linked": ({}, "Link without a restart,Link and restart Claude,Copy setup prompt"),
              "half linked": ({"linked": True, "part": True, "note": "Only partly connected."}, "Link without a restart,Link and restart Claude,Copy setup prompt,Unlink"),
              "not tested": ({"linked": True, "said": "Claude has not opened the link yet."}, "Test,Restart Claude and test,Copy setup prompt,Unlink"),
              "linked": ({"linked": True, "tested": True, "said": "Claude last opened the link at 3:05 AM."}, "Test,Unlink")}
    scale = js("devicePixelRatio")
    for width in (800, 1060, 1400):
        u.SetWindowPos(W.HWND(hub.hwnd), None, 0, 0, round(width * scale), round(760 * scale), 0x16)  # not moved, not in front, not active
        check(f"{width} wide", wait(lambda: abs(js("innerWidth") - width) < 20, 6), js("innerWidth"))
        for name, (more, buttons) in states.items():
            now.clear()
            now.update(base, **more)
            js("document.querySelector('.card .linkctl')&&document.getElementById('gear').click();1")
            wait(lambda: not card(js), 5)
            js("document.getElementById('gear').click();1")
            check(f"{width}, {name}: its buttons, Unlink last", wait(lambda: words(js) == buttons, 6), words(js))
            time.sleep(0.6)
            m = js("(()=>{const c=" + CARD + ",k=c.getBoundingClientRect(),h=c.querySelector('.hint').getBoundingClientRect(),"
                   "out=[...c.querySelectorAll('button')].filter(b=>{const q=b.getBoundingClientRect();return q.left<k.left||q.right>k.right||q.right>innerWidth||q.top<h.bottom}).map(b=>b.textContent);"
                   "return [out,Math.round(h.width/k.width*100),Math.round(h.height)]})()")
            check(f"{width}, {name}: every button under the text and inside the card, the text over its width", m[0] == [] and m[1] >= 80 and m[2] <= 260, m)
    check("only looked at", set(asked_for) == {"state"}, asked_for)


def with_claude():
    import subprocess
    import tempfile
    from link.restart import WITHIN, Apps
    from test_restart import make
    base = Path(tempfile.mkdtemp(prefix="ovwindow-", dir=os.environ.get("OVERARCH_FAKE_AT")))
    env = {WITHIN: str(base), "FAKE_LOG": str(base / "diary.txt"), "TEMP": str(base), "TMP": str(base)}
    d = base / "Claude-Account7"
    d.mkdir()
    (d / "claude_desktop_config.json").write_text("{}", encoding="utf-8")
    (d / "slow").touch()  # quits in nine seconds: the page asks twice a second, and a step shorter than that need not show
    try:
        subprocess.Popen([str(make(base)), f"--user-data-dir={d}"], env={**os.environ, **env})
        check("the made-up Claude is open", wait(lambda: (base / "diary.txt").exists() and " ready" in (base / "diary.txt").read_text(), 30))
        first = {a["pid"] for a in Apps(env).running()}
        Apps.sessions = staticmethod(lambda apps: 3)
        run("restarts", lambda *a: restarts(*a, first), more=env)
    finally:
        for a in Apps(env).running():
            subprocess.run(["taskkill", "/F", "/T", "/PID", str(a["pid"])], capture_output=True)
        time.sleep(1)
        shutil.rmtree(base, ignore_errors=True)


PARTS = {"restarts": with_claude, "yes": lambda: run("yes", yes), "later": lambda: run("later", later), "fails": lambda: run("fails", fails),
         "escape": lambda: run("escape", escape),
         "answered": lambda: run("shown before", answered, kept={"shown": "2026-12-28T22:00:00+0100"}),
         "linked": lambda: run("linked", quiet, linked=True),
         "partly": lambda: run("partly", partly, linked=True),
         "cards": lambda: run("cards", cards, linked=True),
         "none": lambda: run("no Claude", none, claude=False)}

if __name__ == "__main__":
    for name in sys.argv[1:] or PARTS:
        PARTS[name]()
    print("all ok" if not bad else f"{len(bad)} failed", flush=True)
    os._exit(1 if bad else 0)
