"""Pictures of the page with the real library (only read), by a headless and muted Chrome. Run: python tests/shots.py <out folder> [numbers]
With --pages: only the page as two files, dark.html and light.html (for the kit's check/compare.mjs).
Nothing is sent, scanned or played: every answer the page gets is made here beforehand."""
import contextlib
import json
import os
import shutil
import sqlite3
import subprocess
import sys
import tempfile
import threading
import time
from pathlib import Path

from common import HERE
from app import NAME, config, send, store, window
from app.media import Media

CHROME = r"C:\Program Files\Google\Chrome\Application\chrome.exe"
out = Path(sys.argv[1])
out.mkdir(parents=True, exist_ok=True)
tmp = tempfile.TemporaryDirectory(prefix="foleyshot-")


def readonly(data, log=None, why=""):
    """The real index and marks, opened so that nothing can be written, not even a journal or a new table."""
    if why:  # the app would put a damaged index aside and start a new one; not here
        raise RuntimeError(why)
    ro = lambda f: (Path(data) / f).resolve().as_uri() + "?mode=ro&immutable=1"
    db = sqlite3.connect(ro("index.db"), uri=True, check_same_thread=False, timeout=10)
    db.row_factory = sqlite3.Row
    mine = Path(tmp.name) / "mine.db"  # a copy: one from before 1.3.0 still lacks the list of played sounds
    shutil.copyfile(Path(data) / "mine.db", mine)
    db.execute("ATTACH DATABASE ? AS mine", (str(mine),))
    db.executescript(store.MINE.replace("EXISTS ", "EXISTS mine."))
    db.execute("PRAGMA query_only=ON")
    return db


store.open_or_rebuild = readonly
REAL = Path(os.environ.get("FOLEY_REAL") or HERE.parent)  # where data/ and settings.json are, when run from a copy
lib = store.Library(REAL / "data")
media = Media(lib, Path(tmp.name) / "cache", 50)
cfg = config.load(REAL / "settings.json")
s = lib.summary()
info = {"name": NAME, "error": "", "last": None, **s,
        "sources": [{"id": x["id"], "name": x["name"], "n": s["sources"].get(x["id"], 0), "folder": x["folder"], "here": True} for x in cfg["sources"]]}
info["colls"] = [{"id": "stars", "name": "Starred", "n": 12, "here": 12}, {"id": 1, "name": "Horror doors", "n": 8, "here": 8}, {"id": 2, "name": "Main menu", "n": 21, "here": 20}]
game = Path(tmp.name) / "My Game"
game.mkdir()
CLICK = "const $=s=>document.querySelector(s),rows=()=>[...document.querySelectorAll('#rows>*')],pill=t=>[...document.querySelectorAll('.pill')].find(b=>b.textContent.startsWith(t)).click();"

one = threading.Lock()


def answers(q, pick=0, plan=0, scan=None):
    f = lib.find(q)
    rows = f["rows"]
    for r in rows[2:5]:
        r["heard"] = 1  # played today
    pick = next((i for i, r in enumerate(rows) if pick(r)), 0) if callable(pick) else pick
    a = {"find": f, "info": info, "win_state": {"max": False, "fullscreen": False, "hidden": False}, "lost": [], "scan_state": scan or {"on": False, "end": "", "text": ""}}
    a["thumbs"] = media.thumbs([r["id"] for r in rows[:36] if r["thumb"]])
    if rows:
        i = rows[pick]["id"]
        a["item"] = {**lib.details(i), "colls": [1]}
        a["big"], a["sheet"] = media.big(i), media.sheet(i)
        if rows[pick]["type"] in ("sound", "music"):
            with one:  # a newer request ends an older one, and three pictures are made at once
                a["sound"] = media.sound(i)
            assert a["sound"]["ok"], a["sound"]
    if plan:
        (game / "assets" / "sounds").mkdir(parents=True, exist_ok=True)
        (game / "assets" / "sounds" / rows[0]["name"]).write_bytes(b"another")
        p = send.Sender(lib).plan(cfg, [r["id"] for r in rows[:plan]], str(game), "assets/sounds")
        a["plan"] = json.loads(json.dumps(p).replace(json.dumps(tmp.name)[1:-1], "D:\\\\claude"))
        a["projects"] = {"projects": [{"name": "My Game", "folder": "x"}, {"name": "Horror block game", "folder": "y"}], "last": {"project": "x", "sub": "assets/sounds"}}
    return a, q, pick


def page(theme, a, do):
    ans, q, pick = a
    extra = (f"const A={json.dumps(ans)};HTMLMediaElement.prototype.play=function(){{this.on=1;this.dispatchEvent(new Event('play'));return Promise.resolve()}};"
             "const P=HTMLMediaElement.prototype;Object.defineProperty(P,'paused',{get(){return !this.on}});"
             "Object.defineProperty(P,'currentTime',{get(){return this.on?1.4:0},set(){}});"
             "const add=window.addEventListener;window.addEventListener=(t,...a)=>t==='resize'||add.call(window,t,...a);"
             "window.pywebview={api:new Proxy({},{get:(t,k)=>async()=>A[k]??{ok:true}})};"
             f"addEventListener('load',()=>{{{CLICK}const q=$('#q');q.value={json.dumps(q.get('text', ''))};"
             f"const ty={json.dumps(q.get('type', ''))};setTimeout(()=>{{if(ty)document.querySelector('#types [data-v='+ty+']').click();if(q.value)q.dispatchEvent(new Event('input'))}},300);"
             f"setTimeout(()=>{{const r=rows()[{pick}];if(r)r.click()}},1500);setTimeout(()=>{{{do}}},3000)}});").replace("</", "<\\/")
    return window.build_page(theme, info, extra)


@contextlib.contextmanager
def folder():
    """Chrome's own helpers hold its folder for a moment after it has ended. One that stays held is an error."""
    t = tempfile.mkdtemp(prefix="foleyshot-")
    try:
        yield t
    finally:
        for left in range(50, -1, -1):
            try:
                shutil.rmtree(t)
                break
            except OSError:
                if not left:
                    raise
                time.sleep(.2)


def shot(name, theme, a, w, h, do):
    with folder() as t:
        file = Path(t) / "p.html"
        file.write_text(page(theme, a, do), encoding="utf-8")
        png = out / (name + ".png")
        png.unlink(missing_ok=True)
        p = subprocess.Popen([CHROME, "--headless=new", "--disable-gpu", "--mute-audio", "--no-first-run", "--disable-breakpad", f"--user-data-dir={t}\\prof",
                              f"--window-size={w},{h}", "--virtual-time-budget=9000", "--force-prefers-reduced-motion", f"--screenshot={png}", file.as_uri()],
                             stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        end = time.time() + 60
        while p.poll() is None and time.time() < end and not png.exists():
            time.sleep(.3)
        try:
            p.wait(8)
        except subprocess.TimeoutExpired:  # Chrome can stay after its picture is written
            subprocess.run(["taskkill", "/T", "/F", "/PID", str(p.pid)], capture_output=True)
            p.wait(20)
        print(name, "ok" if png.exists() else "NO PICTURE")


if "--pages" in sys.argv:
    for look in ("dark", "light"):
        (out / f"{look}.html").write_text(page(look, answers({"text": "door"}), ""), encoding="utf-8")
    lib.close()
    tmp.cleanup()
    sys.exit()
scan = {"on": True, "end": "", "text": "Reading 12,300 of 45,507 files", "done": 12300, "total": 45507}
CHOOSE = "for(const r of rows().slice(1,4))r.querySelector('.ck').click()"
SEND, GEAR = "$('.acts .primary').click()", "$('#gear').click()"
DELETE = "pill('Collection');[...document.querySelectorAll('.menu .item')].find(b=>b.textContent.startsWith('Horror')).click();setTimeout(()=>{$('.pill[data-p=coll]').click();[...document.querySelectorAll('.menu:not(.leaving) .item')].find(b=>b.textContent.startsWith('Delete')).click()},600)"
door = {"text": "door"}
looks = {  # number and name: what is found, width, height, what is clicked
    "1-sounds": (lambda: answers(door), 1240, 820, "$('.big-play').click()"),
    "2-effects": (lambda: answers({"type": "effect"}, lambda r: r["sheet"]), 1240, 820, ""),
    "3-models": (lambda: answers({"type": "model", "text": "tree"}, lambda r: r["thumb"]), 1240, 820, ""),
    "4-send": (lambda: answers(door, plan=5), 1240, 820, SEND),
    "5-small-chosen-scan": (lambda: answers({"text": "rain"}, scan=scan), 800, 500, CHOOSE),
    "6-menu": (lambda: answers({}), 1240, 820, "pill('License')"),
    "7-settings": (lambda: answers(door), 1240, 820, GEAR),
    "8-question-toast": (lambda: answers({}), 1240, 820, "Suite.toast('Copied',{kind:'ok',ms:60000});Suite.toast('The file could not be opened.',{kind:'error',ms:60000});" + DELETE),
    "9-new-name": (lambda: answers(door), 1240, 820, "pill('Collection');[...document.querySelectorAll('.menu .item')].find(b=>b.textContent.startsWith('New')).click()"),
    "a-wide-nothing": (lambda: answers({"text": "zzqq"}), 1900, 900, ""),
    "b-icons": (lambda: answers({"type": "icon"}), 1240, 820, CHOOSE),
    "c-big-picture": (lambda: answers({"type": "texture"}, lambda r: r["thumb"]), 1240, 820, "$('.stage').click()"),
    "d-small-settings": (lambda: answers(door), 800, 500, GEAR),
    "e-right-click": (lambda: answers(door), 1240, 820, "$('.again').click();const r=rows()[5],b=r.getBoundingClientRect();r.dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true,button:2,clientX:b.left+200,clientY:b.top+20}))"),
    "f-small-player": (lambda: answers(door), 800, 500, "$('.again').click()"),
}
jobs = [(k, v, look) for k, v in looks.items() for look in ("dark", "light") if len(sys.argv) < 3 or k[0] in sys.argv[2:]]
made = {}
for k, v, look in jobs:  # one browser at a time
    made[k] = made.get(k) or v[0]()
    shot(f"{k}-{look}", look, made[k], *v[1:])
lib.close()
tmp.cleanup()
print(*sorted(p.name for p in out.glob("*.png")))
sys.exit(1 if any(not (out / f"{k}-{look}.png").exists() for k, _, look in jobs) else 0)
