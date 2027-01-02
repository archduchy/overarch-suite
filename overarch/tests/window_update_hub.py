"""The update notice in the real Overarch window (hidden: not to be seen, never active), against the pretend releases page and the pretend
installer. Run: python tests/window_update_hub.py (one or two minutes), or a part: whole, without, flow, download, runs.
whole: Overarch.pyw from start to end. without: the window of a copy that no installer made has nothing of it. flow: from the notice to the end, by the page's own buttons.
download: the window is closed while it loads. runs: the window is closed while the installer runs, as the installer itself does it."""
import json
import os
import subprocess
import sys
import time
from ctypes import wintypes as W
from pathlib import Path

from update_common import HERE, NO_WINDOW, TMP, Bench, Page, end_installer, forget, free_to_leave, installer, lives, starts, updates, wait
from window_update import SEEN  # what stands in the strip

sys.path.insert(0, str(HERE))
from common import Bench as Apps  # noqa: E402
from hub import window as hw  # noqa: E402
from window_check import Focus, bad, check, log_of, u  # noqa: E402

CARDS = "[...document.querySelectorAll('.setgrid h3')].map((h) => h.textContent)"
CARD = "[...document.querySelectorAll('.card')].find((c) => c.querySelector('h3') && c.querySelector('h3').textContent === 'Updates')"
WITHOUT = ["Claude", "App list", "Keys"]  # Overarch's own cards, in this order


def opened(what, notice, steps):
    """One hub window in this program. notice(hub) gives its update notice, or None for what Overarch chooses by itself."""
    b = Apps()
    b.app("one")
    hub = hw.Hub(b.write(), b.root / "_data", hidden=True, control_kw=b.seams(), updates=notice)

    def drive(hub):
        try:
            check(f"{what}: the window opens", hub.ready.wait(60) and wait(lambda: hub.shell.js("document.getElementById('count').textContent") == "0 of 1 open", 20))
            steps(hub, hub.shell.js)
        except Exception as e:
            check(f"{what}: the check itself", False, repr(e))
        finally:
            hub.shell.post("close")
    focus = Focus(lambda: hub.hwnd, b.clean)
    try:
        t0 = time.monotonic()
        check(f"{what}: it ends", hub.run(drive) == 0)
        print(f"      {what}: {time.monotonic() - t0:.0f} s")
        check(f"{what}: nothing in Overarch's log", not log_of(b.root / "_data"), log_of(b.root / "_data"))
    finally:
        focus.done.set()
        b.clean()


def without(page):
    def steps(hub, js):
        check("without: there is none", hub.updates is None)
        time.sleep(7)  # longer than the page would wait before it asks again
        check("without: nothing stands above the tiles", js("(()=>{const e=document.getElementById('update');return [e.hidden,e.childNodes.length,e.className,e.getClientRects().length]})()") == [True, 0, "", 0])
        check("without: the tiles keep their place", js("(()=>{const a=document.querySelector('.titlerow').getBoundingClientRect(),g=document.getElementById('grid').getBoundingClientRect(),e=document.getElementById('update');"
                                                        "e.remove();return g.top===document.getElementById('grid').getBoundingClientRect().top&&g.top>a.bottom})()") is True)
        js("Suite.settings(true)")
        wait(lambda: js(f"{CARDS}.length") or 0, 5)
        cards = js(CARDS) or []
        check("without: Settings has the cards it always had", [c for c in cards if c in WITHOUT] == WITHOUT and "Updates" not in cards, cards)
        check("without: the page never asked", hub.refused == 0, hub.refused)
        check("without: and would be refused", js("pywebview.api.hub_update('state').then(()=>'answered',()=>'refused')") == "refused" and hub.refused == 1, hub.refused)
    opened("without", None, steps)


def flow(page):
    b = Bench(page)
    page.release(body=installer())
    b.apps.append({"id": "keystone", "name": "Keystone", "window": True})
    n = b.new(looks=True)

    def steps(hub, js):
        strip = lambda kind: wait(lambda: (js(SEEN) or {}).get("kind") == kind, 25) or check(f"flow: {kind}", False, (js(SEEN), b.logs))
        press = lambda word: js(f"document.querySelector('#update button[data-word={word}]').click()")
        check("flow: found by itself", strip("found") is True, b.logs)
        s = js(SEEN)
        check("flow: its words", (s["bold"], s["news"], s["buttons"]) == ("Update available.", ["Drawing is faster", "Two small faults are repaired"], [["get", "Update"], ["later", "Later"]]), s)
        check("flow: between the title row and the tiles", js("(()=>{const y=(q)=>document.querySelector(q).getBoundingClientRect();return y('.titlerow').bottom<=y('#update').top&&y('#update').bottom<=y('#grid').top})()") is True)
        check("flow: it has the look of a notice", js("(()=>{const c=getComputedStyle(document.getElementById('update'));return c.display==='flex'&&c.borderRadius!=='0px'&&c.backgroundColor!=='rgba(0, 0, 0, 0)'})()") is True)
        js("Suite.settings(true)")
        check("flow: its card in Settings", wait(lambda: js(f"!!({CARD})"), 5) and updates.ABOUT_LOOKING in js(f"{CARD}.textContent"))
        check("flow: after the list of apps", [c for c in js(CARDS) if c in [*WITHOUT, "Updates"]] == ["Claude", "App list", "Updates", "Keys"], js(CARDS))
        js("Suite.settings(false); Taste.go('taste')")
        wait(lambda: js("document.getElementById('appsview').hidden") is True, 5)
        js("Suite.settings(true)")
        wait(lambda: js(f"!!({CARD})"), 5)
        js(f"[...{CARD}.querySelectorAll('button')].find((b) => b.textContent === 'Update').click()")
        check("flow: Update in Settings brings the strip to the front", wait(lambda: js("!document.getElementById('appsview').hidden && !Taste.on()"), 8))
        check("flow: ready, and it names the open app", strip("ready") is True and "Keystone is open and gets closed for it" in js(SEEN)["text"], js(SEEN))
        check("flow: nothing has started by itself", starts() == [])
        refused = hub.refused
        for args in ("", "'get','x'", "'GET'", "['start']", "{word:'start'}", "'start '"):
            check(f"flow: refused: {args or 'nothing'}", js(f"pywebview.api.hub_update({args}).then(()=>'answered',()=>'refused')") == "refused")
        check("flow: each of them was counted, and nothing ran", hub.refused == refused + 6 and starts() == [], hub.refused)
        press("start")
        check("flow: the installer runs", wait(starts, 20), b.logs)
        check("flow: starting", strip("starting") is True)
        end_installer(7)
        check("flow: newer here", strip("newer") is True, js(SEEN))
        press("later")
        check("flow: gone", wait(lambda: js(SEEN) is None, 8))
        hub.redraw()
        check("flow: after a new picture of the page it answers again", wait(lambda: js("typeof Updates==='object'&&document.getElementById('update').classList.contains('upd')&&document.getElementById('count').textContent") == "0 of 1 open", 20))
    opened("flow", lambda hub: n, steps)
    left, gone = b.close()
    check("flow: nothing left behind", (left, gone) == ([], True), left)


def child():
    """Overarch as a program of its own, which the parts below close. It uses what the other side has written down."""
    import no_box
    no_box.forbid()
    at = json.loads(Path(sys.argv[2]).read_text(encoding="utf-8"))
    from types import SimpleNamespace
    trust = SimpleNamespace(**{**at["trust"], "HOSTS": tuple(at["trust"]["HOSTS"])})
    free_to_leave()

    def notice(hub):
        n = updates.Updates(at["root"], at["data"], at["folder"], trust, lambda: [], hub.log, desktop=Path(at["desktop"]), browse=print)
        n.first_look = 0.01
        return n
    hub = hw.Hub(Path(at["config"]), Path(at["data"]), hidden=True, updates=notice)

    def drive(hub):
        ok = hub.ready.wait(60)
        for word in at["press"]:
            ok = ok and wait(lambda: hub.shell.js(f"!!document.querySelector('#update button[data-word={word}]')"), 30)
            hub.shell.js(f"document.querySelector('#update button[data-word={word}]').click()")
        Path(at["told"]).write_text(json.dumps({"ok": bool(ok), "hwnd": hub.hwnd}))
    Focus(lambda: hub.hwnd, lambda: None)
    sys.exit(hub.run(drive))


def closed(what, page, press, until, after):
    """Overarch's own program with its window; the buttons are pressed, until() comes true, and its window is closed from outside."""
    b, a = Bench(page), Apps()
    a.app("one")
    t = b.trust
    told, note = b.top / "told.json", b.top / "note.json"
    note.write_text(json.dumps({"trust": vars(t), "root": str(b.root), "data": str(b.data), "folder": str(b.folder), "desktop": str(b.desktop), "config": str(a.write()), "press": press, "told": str(told)}),
                    encoding="utf-8")
    p = subprocess.Popen([sys.executable, "-B", "-X", "utf8", str(Path(__file__).resolve()), "--hub", str(note)], creationflags=NO_WINDOW, stdout=subprocess.DEVNULL, stderr=open(b.top / "said.txt", "w"))
    log = lambda: log_of(b.data)
    try:
        check(f"{what}: Overarch is there and its buttons are pressed", wait(lambda: told.exists() and told.read_text() or p.poll() is not None, 120) and p.poll() is None and json.loads(told.read_text())["ok"],
              ((b.top / "said.txt").read_text()[-600:], log()))
        check(f"{what}: it is under way", wait(until, 30), log())
        t0 = time.monotonic()
        u.PostMessageW(W.HWND(json.loads(told.read_text())["hwnd"]), 0x0010, 0, 0)  # WM_CLOSE, as the installer and the red button
        check(f"{what}: its program has ended", wait(lambda: p.poll() is not None, 30) and p.returncode == 0, (p.poll(), (b.top / "said.txt").read_text()[-600:]))
        print(f"      {what}: gone after {time.monotonic() - t0:.1f} s")
        after(b, log())
    finally:
        if p.poll() is None:
            p.kill()
            p.wait(20)
        end_installer(0)
        left, gone = b.close()
        check(f"{what}: nothing left behind", (left, gone) == ([], True), left)
        a.clean()


def download(page):
    going = []

    def slow(h):  # half of it, and then nothing more for a minute
        h.send_response(200)
        h.send_header("Content-Length", "2000000")
        h.end_headers()
        h.wfile.write(b"x" * 1_000_000)
        h.wfile.flush()
        going.append(1)
        time.sleep(60)
    page.release(body=b"x" * 2_000_000)
    page.routes["files", "/file-2.5.0"] = slow

    def after(b, log):
        check("download: nothing of it is left", not list(b.folder.rglob("*.exe")) and not [f for f in b.folder.iterdir() if f.is_dir()], list(b.folder.rglob("*")))
        check("download: nothing was started", starts() == [] and not list(b.desktop.iterdir()))
        check("download: nothing in the log", log == [], log)
    closed("download", page, ["get"], lambda: going, after)


def runs(page):
    page.release(body=installer())

    def after(b, log):
        one = starts()
        check("runs: the installer lives on", len(one) == 1 and lives(one[0]["pid"]), one)
        check("runs: with the folder of all the apps", f'"/DIR={b.root}"' in one[0]["words"], one)
        check("runs: the next Overarch will know of it", b.words().get("started") == "2.5.0", b.words())
        check("runs: the shortcut is there", len(list(b.desktop.iterdir())) == 1)
    closed("runs", page, ["get", "start"], starts, after)


def whole(page):
    """Overarch.pyw itself, as a double-click starts it, only hidden and with a data folder of the test."""
    data = TMP / "whole"
    with open(TMP / "whole.txt", "w") as out:
        p = subprocess.Popen([sys.executable, "-B", "-X", "utf8", str(HERE / "no_box.py"), str(HERE.parent / "Overarch.pyw")], env={**os.environ, "OVERARCH_HUB_CHECK": str(data)},
                             creationflags=NO_WINDOW, stdout=out, stderr=out)
    app_id = json.loads((HERE.parent / "apps.json").read_text(encoding="utf-8"))["hub"]["app_id"] + f".Test{p.pid}"
    try:
        h = wait(lambda: p.poll() is None and hw.find_window(app_id), 60)
        check("whole: its window is there", bool(h), (p.poll(), log_of(data)))
        time.sleep(3)
        check("whole: it stays", p.poll() is None and u.GetForegroundWindow() != h, (p.poll(), h))
        u.PostMessageW(W.HWND(h), 0x0010, 0, 0)
        check("whole: and ends", wait(lambda: p.poll() is not None, 40) and p.returncode == 0, p.poll())
        check("whole: nothing in the log", log_of(data) == [], log_of(data))
        said = (TMP / "whole.txt").read_text(encoding="utf-8")
        check("whole: no message box and no other word", said == "", said[-600:])
    finally:
        if p.poll() is None:
            p.kill()
            p.wait(20)


PARTS = {f.__name__: f for f in (whole, without, flow, download, runs)}


def main():
    if sys.argv[1:2] == ["--hub"]:
        child()
    free_to_leave()
    page = Page()
    for name in sys.argv[1:] or list(PARTS):
        page.clear()
        forget()
        PARTS[name](page)
    print(f"{len(bad)} failed" if bad else "all ok")
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main())
