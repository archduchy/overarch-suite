"""The question "Link your apps with your Claude?" and the Claude card in Settings, in the real window (hidden), against a
throwaway home folder: the real settings of Claude are never opened. Run: python tests/window_link.py"""
import json
import os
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


def run(what, steps, claude=True, kept=None, entry=None):
    b = Bench()
    b.app("one")
    home, data, config = b.root / "home", b.root / "_data", b.write()
    data.mkdir()
    settings = home / "Roaming/Claude/claude_desktop_config.json"
    settings.parent.mkdir(parents=True)
    if claude:
        settings.write_text(json.dumps({"mcpServers": entry or {}, "theme": "dark"}), encoding="utf-8")
    if kept:
        (data / "claude-link.json").write_text(json.dumps(kept), encoding="utf-8")
    env = {"USERPROFILE": str(home), "APPDATA": str(home / "Roaming"), "LOCALAPPDATA": str(home / "Local"), "PATH": "",
           "SystemRoot": os.environ["SystemRoot"]}
    hub = hw.Hub(config, data, hidden=True, control_kw=b.seams(), link=lambda: Link(HERE.parent, sys.executable, env))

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
on_card = lambda js: js(f"{CARD}.querySelector('button').click();1")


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
    check("Link links", wait(lambda: "overarch" in servers(settings), 20) and wait(lambda: not asked(js), 10), asked(js))
    check("kept", kept_in(data).get("last") == "linked")
    js("document.getElementById('gear').click();1")
    check("Settings says Connected", wait(lambda: "Connected" in card(js) and "Unlink" in card(js), 10), card(js))
    on_card(js)
    check("Unlink takes it away", wait(lambda: "overarch" not in servers(settings), 20) and wait(lambda: "no longer linked" in card(js) and "Connected" not in card(js), 5), card(js))
    on_card(js)
    check("and Link puts it back", wait(lambda: "overarch" in servers(settings), 20) and wait(lambda: "Connected" in card(js) and "Unlink" in card(js), 5), card(js))
    gone = servers(settings)
    settings.write_text(json.dumps({"mcpServers": {k: v for k, v in gone.items() if k != "overarch"}}), encoding="utf-8")
    js("document.getElementById('gear').click();1")
    time.sleep(1)
    js("document.getElementById('gear').click();1")
    check("an entry that is gone is not called connected", wait(lambda: "no longer in Claude" in card(js) and "Connected" not in card(js) and "Unlink" not in card(js), 10), card(js))


def later(hub, js, settings, data):
    before = settings.read_bytes()
    wait(lambda: asked(js), 10)
    press(js, "Not now")
    check("Not now closes it", wait(lambda: not asked(js), 10))
    check("and changes nothing", settings.read_bytes() == before and len(list(settings.parent.iterdir())) == 1)
    offers(js, settings)


def offers(js, settings):
    js("document.getElementById('gear').click();1")
    check("Settings offers it", wait(lambda: js(f"({CARD}.querySelector('button')||{{}}).textContent") == "Link", 10) and "Connected" not in card(js), card(js))
    on_card(js)
    check("and it links there", wait(lambda: "overarch" in servers(settings) and "Connected" in card(js), 20), card(js))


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
    on_card(js)
    check("and it links from there", wait(lambda: "overarch" in servers(settings) and "Connected" in card(js), 20), card(js))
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
    words = lambda: js(f"[...{CARD}.querySelectorAll('button')].map(b=>b.textContent).join()")
    js("document.getElementById('gear').click();1")
    check("one of two accounts is not called connected", wait(lambda: "Only partly connected" in card(js), 10) and "Connected" not in card(js) and words() == "Link,Unlink", card(js))
    on_card(js)
    check("Link completes it", wait(lambda: "overarch" in servers(second) and "Connected" in card(js) and words() == "Unlink", 20), card(js))


OURS = {"overarch": {"command": sys.executable, "args": ["-E", str(HERE.parent / "link" / "server.py")]}}
PARTS = {"yes": lambda: run("yes", yes), "later": lambda: run("later", later), "fails": lambda: run("fails", fails),
         "escape": lambda: run("escape", escape),
         "answered": lambda: run("shown before", answered, kept={"shown": "2026-12-28T22:00:00+0100"}),
         "linked": lambda: run("linked", quiet, entry=OURS),
         "partly": lambda: run("partly", partly, entry=OURS),
         "none": lambda: run("no Claude", none, claude=False)}

if __name__ == "__main__":
    for name in sys.argv[1:] or PARTS:
        PARTS[name]()
    print("all ok" if not bad else f"{len(bad)} failed", flush=True)
    os._exit(1 if bad else 0)
