"""Pictures of the page with the real games, by a headless Chrome, for somebody to look at.
Run: python tests/shots.py <out folder> [first letters of the names wanted]
With --pages: only the page as two files, dark.html and light.html (for the kit's check/compare.mjs)."""
import json
import shutil
import subprocess
import sys
import tempfile
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from common import HERE, Control, Registry
from marquee.window import build_page

CHROME = r"C:\Program Files\Google\Chrome\Application\chrome.exe"
out = Path(sys.argv[1])
out.mkdir(parents=True, exist_ok=True)
tmp = Path(tempfile.mkdtemp(prefix="mqshot-"))
c = Control(Registry(HERE.parent / "games.json"), tmp, open_link=print, open_folder=print, open_text=print)
c.look()
c.save("second-game" if c.game_of("second-game") else c.reg.games[1]["id"], {"status": "paused", "next": "Look at the first minute again before the next update.", "note": "Ask a friend about the new eggs."})
ids = {g["name"]: g["id"] for g in c.reg.games}


def page(theme, game="", file=None, then="", trouble=False):
    l = {**c.list(), "sort": "updated"}
    err = ""
    if trouble:
        err = "games.json has a typing mistake at or just before line 12 (Expecting ',' delimiter). The list from before is still shown."
        l["unsorted"] = [{"folder": f} for f in ("space game", "2d roblox games/dungeon thing")]
        l["games"][2]["held"], l["games"][3]["missing"] = "HANDOFF.md", ["old folder"]
    g = c.game(ids[game]) if game else {}
    f = c.file(ids[game], *file) if file else {}
    api = {"mq_list": l, "mq_state": {"rev": l["rev"], "reading": False, "looked": c.looked, "error": err}, "mq_game": g, "mq_file": f, "win_state": {"max": False, "fullscreen": False, "hidden": False},
           "win_theme": {"ok": True}, "win_motion": {"ok": True}, "mq_do": {"ok": True, "say": "Opening it in Notepad."}, "mq_save": {"ok": True}, "mq_set": {"ok": True}}
    js = f"const A={json.dumps(api)};window.pywebview={{api:Object.fromEntries(Object.entries(A).map(([k,v])=>[k,async()=>v]))}};".replace("</", "<\\/")
    if game:
        js += f"addEventListener('load',()=>setTimeout(()=>{{document.querySelector('.card[data-id=\"{ids[game]}\"]').click();{then and f'setTimeout(()=>{{{then}}},700)'}}},100));"
    elif then:
        js += f"addEventListener('load',()=>setTimeout(()=>{{{then}}},100));"
    return build_page(theme, l, js)


def shot(name, theme, w, h, *a):
    with tempfile.TemporaryDirectory(prefix="mqshot-", ignore_cleanup_errors=True) as t:
        f = Path(t) / "p.html"
        f.write_text(page(theme, *a), encoding="utf-8")
        subprocess.run([CHROME, "--headless=new", "--disable-gpu", "--no-first-run", "--disable-breakpad", f"--user-data-dir={t}\\prof", f"--window-size={w},{h}",
                        "--virtual-time-budget=2500", f"--screenshot={out / (name + '.png')}", f.as_uri()], stdin=subprocess.DEVNULL,
                       stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=60)


if "--pages" in sys.argv:
    for look in ("dark", "light"):
        (out / f"{look}.html").write_text(page(look), encoding="utf-8")
    shutil.rmtree(tmp, ignore_errors=True)
    sys.exit()
SETTINGS = "document.getElementById('gear').click()"
FIND = "const q=document.getElementById('q');q.focus();q.value='e';q.dispatchEvent(new Event('input'))"
TOAST = "document.querySelector('.card .acts .btn:last-child').click();Suite.toast('Not saved: the details are in data/app.log',{kind:'error'})"
src = "document.querySelector('#g-left .link').click()"
jobs = [("a-all-dark", "dark", 1180, 800), ("b-all-light", "light", 1180, 1900), ("c-game-dark", "dark", 1180, 1700, "Third Game"),
        ("d-game-light", "light", 1180, 1900, "Sample Game"), ("e-file-light", "light", 1180, 800, "Third Game", ("third game/HANDOFF.md", 29), src),
        ("f-narrow-light", "light", 620, 1300), ("g-narrow-game-dark", "dark", 620, 2400, "Second Game"), ("h-trouble-dark", "dark", 1180, 2300, "", None, "", True),
        ("i-settings-dark", "dark", 1180, 800, "", None, SETTINGS), ("j-settings-light", "light", 1180, 800, "", None, SETTINGS), ("k-smallest-dark", "dark", 800, 500),
        ("l-wide-search-light", "light", 1900, 1000, "", None, FIND), ("m-toasts-light", "light", 1180, 800, "", None, TOAST), ("n-smallest-settings-light", "light", 800, 500, "", None, SETTINGS)]
jobs = [j for j in jobs if len(sys.argv) < 3 or j[0][0] in sys.argv[2:]]
with ThreadPoolExecutor(2) as ex:
    list(ex.map(lambda j: shot(*j), jobs))
shutil.rmtree(tmp, ignore_errors=True)
print(*sorted(p.name for p in out.glob("*.png")))
