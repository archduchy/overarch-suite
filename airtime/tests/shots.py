"""Pictures of the page by a headless Chrome, from what is really stored. Reads the content project, decides nothing.
Run: python -B tests/shots.py <out folder> [numbers, e.g. 3 5]"""
import json
import subprocess
import sys
import tempfile
from datetime import datetime, timedelta
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path[:0] = [str(HERE.parent)]
sys.dont_write_bytecode = True
from app import settings  # noqa: E402
from app.bridge import Bridge  # noqa: E402
from app.window import build_page  # noqa: E402

CHROME = r"C:\Program Files\Google\Chrome\Application\chrome.exe"
out = Path(sys.argv[1])
out.mkdir(parents=True, exist_ok=True)
b = Bridge(print, own_click=lambda: False)
load, thumbs = b.load(), b.thumbs()
draft = next((v["id"] for v in load["data"]["videos"] if v["status"] == "rereview"), None)
ask = b.prepare(draft, "approve", "", b.video(draft)["mark"]) if draft else {"ok": False, "why": "no draft"}
b.close()
broken = json.loads(json.dumps(load))
broken["data"].update(mode=None, can_decide=False, schedule=[], problems=[{"part": "The schedule", "why": "posts.csv: line 3 is damaged"}])
# a plan and a version with music on its way: what the screens show once posts are planned again. Only in these pictures
planned = json.loads(json.dumps(load))
if planned.get("ok"):
    day = datetime.now().astimezone().replace(minute=30, second=0, microsecond=0)
    some = planned["data"]["videos"][:3]
    for n, (v, p, h, state) in enumerate(((0, "tiktok", 1, "posted"), (0, "youtube", 23, "scheduled"), (1, "instagram", 23, "phone"), (1, "tiktok", 30, "scheduled"), (2, "tiktok", 54, "scheduled"))):
        planned["data"]["schedule"].append({"video_id": some[v]["id"], "brand": some[v]["brand"], "platform": p, "at": (day.replace(hour=0) + timedelta(hours=h)).isoformat(),
                                            "state": state, "version": "plain", "why": None, "url": None})
info = {"name": settings.NAME, "version": settings.version(), "host": settings.MEDIA_HOST, "test": True}
TAB = "document.querySelector('[data-tab=%s]').click();"
OPEN = "document.querySelector('[data-act=approve]').click();"
GEAR = "document.getElementById('gear').click();"
FIND = "document.getElementById('q').value='zzzz';document.getElementById('q').dispatchEvent(new Event('input'));"
PILL = "[...document.querySelectorAll('.seg button')].find(b=>b.textContent==='%s').click();"


def shot(name, theme, w, h, steps="", data=load):
    fake = (f"const L={json.dumps(data)},T={json.dumps(thumbs)},A={json.dumps(ask)};window.pywebview={{api:{{app_load:async()=>L||new Promise(()=>{{}}),"
            "app_thumbs:async()=>T,win_state:async()=>({max:false,fullscreen:false,hidden:false}),win_theme:async()=>({ok:true}),win_motion:async()=>({ok:true}),app_view:async()=>({ok:true}),decide_ask:async()=>A,decide_cancel:async()=>({ok:true})}};"
            f"addEventListener('load',()=>setTimeout(()=>{{{steps}}},500));setInterval(()=>document.getAnimations().forEach(a=>{{try{{a.finish()}}catch(e){{}}}}),400);").replace("</", "<\\/").replace("<!--", "<\\!--")
    page = build_page(theme + " oa-reduced", info, fake).replace("media://${INFO.host}/", (settings.CONTENT / "exports").as_uri() + "/")
    page = page.replace(f"img-src data: media://{settings.MEDIA_HOST}; media-src media://{settings.MEDIA_HOST}", "img-src data: file:; media-src file:")
    with tempfile.TemporaryDirectory(prefix="airtime-shot-", ignore_cleanup_errors=True) as t:
        f = Path(t) / "p.html"
        f.write_text(page, encoding="utf-8")
        subprocess.run([CHROME, "--headless=new", "--disable-gpu", "--mute-audio", "--no-first-run", "--disable-breakpad", f"--user-data-dir={t}\\prof",
                        f"--window-size={w},{h}", "--virtual-time-budget=6000", f"--screenshot={out / (name + '.png')}", f.as_uri()],
                       stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=100)


PART = "document.querySelector('.seg [data-v=%s]').click();"
OPENALL = "setTimeout(()=>document.querySelectorAll('#view details').forEach(d=>{d.open=true}),1500);"
KEY = "document.body.dispatchEvent(new KeyboardEvent('keydown',{key:'%s',ctrlKey:%s,bubbles:true,cancelable:true}));"
R = TAB % "results"
LEFT = "{const l=S.d.videos.filter(v=>v.may.length).concat(S.d.videos.filter(v=>!v.may.length)).slice(0,1).concat(S.d.videos.filter(v=>!v.may.length).slice(0,1));for(const v of l){S.notes[v.id]='The ending is too fast.';S.kept.add(v.id)}keptBar();}"
jobs = [("01-dark-calendar", "dark", 1360, 900, TAB % "calendar"), ("02-light-calendar", "light", 1360, 900, TAB % "calendar"), ("03-light-day", "light", 1360, 900, TAB % "calendar" + PILL % "Day"),
        ("04-dark-drafts", "dark", 1360, 1500, TAB % "drafts"), ("05-light-drafts", "light", 1360, 5200, TAB % "drafts" + OPENALL),
        ("06-dark-ask", "dark", 1360, 880, TAB % "drafts" + OPEN), ("07-light-ask", "light", 1360, 880, TAB % "drafts" + OPEN),
        ("08-dark-results", "dark", 1360, 4300, R), ("09-light-results", "light", 1360, 4300, R),
        ("10-dark-ideas", "dark", 1360, 900, TAB % "ideas"), ("11-light-brief", "light", 1360, 900, TAB % "ideas" + PILL % "Trend brief"),
        ("12-light-sheet", "light", 1360, 900, TAB % "calendar" + "document.querySelector('.ev').click();"), ("13-dark-sources", "dark", 1360, 900, "document.getElementById('sources').click();"),
        ("14-dark-narrow-drafts", "dark", 800, 1900, TAB % "drafts"), ("15-light-narrow-calendar", "light", 800, 1400, TAB % "calendar"),
        ("16-light-narrow-results", "light", 800, 4300, R), ("17-dark-broken", "dark", 1360, 1400, "", broken),
        ("18-dark-wide", "dark", 1900, 1300), ("19-dark-settings", "dark", 1360, 700, GEAR), ("20-light-settings", "light", 1360, 700, GEAR),
        ("21-light-smallest", "light", 800, 500), ("22-dark-smallest-ask", "dark", 800, 500, TAB % "drafts" + OPEN),
        ("23-dark-empty-search", "dark", 1360, 700, TAB % "calendar" + FIND), ("24-light-toast", "light", 1360, 700, TAB % "drafts" + "document.querySelector('[data-act=changes]').click();"),
        ("25-light-unreadable", "light", 1360, 700, "", {"ok": False, "why": "The folder D:\\claude\\content isn\u2019t there."}),
        ("26-dark-reading", "dark", 1360, 700, "", None),
        ("30-dark-today", "dark", 1360, 2300), ("31-light-today", "light", 1360, 2300), ("32-dark-narrow-today", "dark", 800, 2600),
        ("33-dark-growth", "dark", 1360, 3600, R + PART % "growth"), ("34-light-growth", "light", 1360, 3600, R + PART % "growth"),
        ("35-dark-viewers", "dark", 1360, 3600, R + PART % "viewers"), ("36-light-viewers", "light", 1360, 3600, R + PART % "viewers"),
        ("37-dark-works", "dark", 1360, 4300, R + PART % "works" + OPENALL), ("38-light-works", "light", 1360, 4300, R + PART % "works"),
        ("39-dark-voices", "dark", 1360, 2300, R + PART % "voices"), ("40-light-sounds", "light", 1360, 2300, R + PART % "sounds"), ("41-dark-posts", "dark", 1360, 1800, R + PART % "posts"),
        ("42-dark-goingon", "dark", 1360, 3000, TAB % "goingon"), ("43-light-goingon", "light", 1360, 6000, TAB % "goingon" + OPENALL), ("44-dark-replies", "dark", 1360, 2300, TAB % "goingon" + PART % "replies"),
        ("45-dark-system", "dark", 1360, 3000, TAB % "system"), ("46-light-system", "light", 1360, 7000, TAB % "system" + OPENALL),
        ("47-light-narrow-goingon", "light", 800, 3000, TAB % "goingon"), ("48-dark-narrow-system", "dark", 800, 3000, TAB % "system"),
        ("49-dark-narrow-growth", "dark", 800, 3600, R + PART % "growth"), ("50-light-narrow-viewers", "light", 800, 3600, R + PART % "viewers"), ("51-dark-narrow-works", "dark", 800, 4300, R + PART % "works"),
        ("52-dark-jump", "dark", 1360, 880, KEY % ("k", "true")), ("53-light-keys", "light", 1360, 880, KEY % ("?", "false")),
        ("54-dark-sheet-numbers", "dark", 1360, 3200, TAB % "calendar" + "document.querySelector('.ev').click();document.querySelector('#sheet').style.maxHeight='none';"),
        ("55-light-numbers-open", "light", 1360, 2600, R + PART % "growth" + "document.querySelectorAll('.fig .chead .btn[aria-expanded]').forEach(b=>b.click());"),
        ("56-dark-planned", "dark", 1360, 1500, "", planned), ("57-light-narrow-planned", "light", 800, 1700, "", planned), ("58-light-planned-calendar", "light", 1360, 1000, TAB % "calendar", planned),
        ("59-dark-music", "dark", 1360, 2600, "{const v=S.d.videos.find(v=>v.music&&Object.keys(v.music.sounds).length);sheet(v.id);document.querySelector('#sheet').style.maxHeight='none';document.querySelectorAll('#sheet details').forEach(d=>{d.open=true})}"),
        ("61-light-month", "light", 1360, 1100, TAB % "calendar" + PILL % "Month"), ("62-dark-narrow-month", "dark", 800, 1100, TAB % "calendar" + PILL % "Month"),
        ("63-dark-kept", "dark", 1360, 700, LEFT), ("64-light-kept-list", "light", 1360, 700, LEFT + "keptShow();"),
        ("65-dark-right-click", "dark", 1360, 900, TAB % "drafts" + "{const n=document.querySelector('.queue .row');n.dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true,button:2,clientX:120,clientY:330}))}"),
        ("66-light-captions", "light", 1360, 1300, TAB % "calendar" + "document.querySelector('.ev').click();document.querySelectorAll('#sheet details').forEach(d=>{d.open=true});setTimeout(()=>document.querySelector('#sheet .caphd').scrollIntoView({block:'start'}),600);"),
        ("60-dark-production", "dark", 1360, 900, "{const v=S.d.videos.find(v=>v.status==='production');if(v)sheet(v.id)}")]
jobs = [j for j in jobs if len(sys.argv) < 3 or j[0][:2] in [x.zfill(2) for x in sys.argv[2:]]]
with ThreadPoolExecutor(3) as ex:
    list(ex.map(lambda j: shot(*j), jobs))
print(*sorted(p.name for p in out.glob("*.png")))
