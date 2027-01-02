"""Pictures of the page with made-up states, by a headless Chrome. Run: python tests/shots.py <out folder> [numbers, e.g. 3 5]
With --pages: only the page as two files, dark.html and light.html (for the kit's check/compare.mjs)."""
import json
import subprocess
import sys
import tempfile
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from common import HERE, Control, Registry
from hub.window import build_page

CHROME = r"C:\Program Files\Google\Chrome\Application\chrome.exe"
out = Path(sys.argv[1])
out.mkdir(parents=True, exist_ok=True)
info = Control(Registry(HERE.parent / "apps.json")).info()
info["rev"] = 1


def row(id, state, **k):
    return {"id": id, "state": state, "windows": 1 if state == "open" else 0, "busy": "", "message": None, "server": "",
            "missing": "", **k}


warn = lambda t, k="warn": {"kind": k, "text": t}
usual = [row("keystone", "open"), row("relay", "open", server="on"), row("easel", "starting", busy="open"), row("emboss", "closed")]
trouble = [
    row("keystone", "open", windows=2, message=warn("Keystone is still open. It may be asking about unsaved work: look at its window. It starts again once it has closed."), busy="restart"),
    row("relay", "closed", server="other", message=warn("Relay ended again before it showed a window. Its own log may say why: D:\\claude\\claude app\\data\\desktop\\app.log", "error")),
    row("easel", "hung", message=warn("Easel is not responding, so it was not closed. Wait for it, or end it yourself in Task Manager; unsaved work would be lost.", "error")),
    row("emboss", "closed", missing="x", message=warn("D:\\claude\\design app\\app\\Emboss.exe is not there. If Emboss moved, correct its entry in apps.json.", "error"))]


usual += [row(a["id"], "closed") for a in info["apps"] if a["id"] not in {r["id"] for r in usual}]
trouble += [row(a["id"], "closed") for a in info["apps"] if a["id"] not in {r["id"] for r in trouble}]


def beta(rows, **states):
    """The Beta buttons with made-up states: "ready", or what the beta is doing; every other one is greyed out."""
    say = lambda s: {"state": "closed" if s == "ready" else s, "busy": "", "version": "1.3.0", "why": ""}
    return [{**r, "beta_build": say(states[r["id"]])} if r["id"] in states else r for r in rows]


usual = beta(usual, keystone="open", relay="ready", easel="starting", emboss="ready")
trouble = beta(trouble, keystone="ready", emboss="open", foley="open")


def page(look, rows, err="", then=""):
    seen = {a["id"]: a["version"] for a in info["apps"]}  # the real numbers, read from the apps as the hub does
    rows = [{**r, "version": seen.get(r["id"], "")} for r in rows]
    s = {"rev": 1, "error": err, "version": info["version"], "apps": rows, "opening_all": False}
    ok = "async()=>({ok:true})"
    extra = (f"window.pywebview={{api:{{hub_state:async()=>({json.dumps(s)}),win_state:async()=>({{max:false,fullscreen:false,hidden:false}}),"
             f"win_theme:{ok},win_motion:{ok},hub_do:{ok}}}}};")
    if then:
        extra += f"addEventListener('load',()=>setTimeout(()=>{{{then}}},100));"
    return build_page(look, info, extra)


# every motion ends at once, so a picture never catches one half way
REST = ("<script>setInterval(()=>{for(const a of document.getAnimations())try{a.finish()}catch(e){}},50)</script></body>")


def shot(name, look, rows, w, h, err="", then=""):
    with tempfile.TemporaryDirectory(prefix="hubshot-", ignore_cleanup_errors=True) as t:
        file = Path(t) / "p.html"
        file.write_text(page(look, rows, err, then).replace("</body>", REST), encoding="utf-8")
        subprocess.run([CHROME, "--headless=new", "--mute-audio", "--disable-gpu", "--no-first-run", "--disable-breakpad", f"--user-data-dir={t}\\prof",
                        f"--window-size={w},{h}", "--virtual-time-budget=2500", f"--screenshot={out / (name + '.png')}",
                        file.as_uri()], stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL,
                       stderr=subprocess.DEVNULL, timeout=60)


if "--pages" in sys.argv:
    for look in ("dark", "light"):
        (out / f"{look}.html").write_text(page(look, usual), encoding="utf-8")
    sys.exit()
SEARCH = "const q=document.getElementById('q');q.focus();q.value='e';q.dispatchEvent(new Event('input'))"
SETTINGS = "document.getElementById('gear').click()"
ASK = "Suite.confirm({title:'Close all apps',text:'Close every app on this page?',ok:'Close them',danger:true});Suite.toast('Said',{kind:'ok'})"
jobs = [("1-dark-usual", "dark", usual, 1060, 760), ("2-light-usual", "light", usual, 1060, 760),
        ("3-dark-trouble", "dark", trouble, 1060, 900, "apps.json cannot be read: line 12, Expecting ',' delimiter."),
        ("4-light-trouble", "light", trouble, 1060, 900), ("5-light-settings", "light", usual, 1060, 760, "", SETTINGS),
        ("7-dark-smallest", "dark", trouble, 800, 1100), ("8-dark-settings", "dark", usual, 1060, 760, "", SETTINGS),
        ("6-dark-wide-search", "dark", usual, 1900, 900, "", SEARCH),
        ("9-dark-every-app", "dark", usual, 1060, 1400), ("a-light-buttons", "light", usual, 860, 620), ("b-dark-buttons", "dark", usual, 860, 620),
        ("c-light-smallest", "light", usual, 800, 500), ("d-dark-smallest", "dark", usual, 800, 500),
        ("0-light-question", "light", usual, 1060, 760, "", ASK)]
jobs = [j for j in jobs if len(sys.argv) < 3 or j[0][0] in sys.argv[2:]]
with ThreadPoolExecutor(2) as ex:
    list(ex.map(lambda j: shot(*j), jobs))
print(*sorted(p.name for p in out.glob("*.png")))
