"""The Taste page in one headless Chrome with a made-up store: does it do what a click, a drag and a key should do?
python tests/test_taste_page.py --shots <out folder> [numbers] makes pictures of it instead."""
import base64
import html
import io
import json
import math
import re
import subprocess
import sys
import tempfile
import unittest
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from common import HERE, Control, Registry  # noqa: E402
from hub.window import build_page  # noqa: E402
from PIL import Image, ImageDraw  # noqa: E402

CHROME = r"C:\Program Files\Google\Chrome\Application\chrome.exe"
NOW = 1798584060000
ODD = "<img src=x onerror=\"window.bad=1\"> & \u201cquotes\u201d \U0001F642 \u2192"


def pic(colour, w=640, h=480, kind=0):
    im = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    d = ImageDraw.Draw(im)
    u = min(w, h) / 480
    if w < 100:
        for x in range(w):
            for y in range(h):
                if (x - w / 2) ** 2 + (y - h / 2) ** 2 < (h * .42) ** 2:
                    d.point((x, y), colour if (x + y) % 5 else "#ffffff")
    else:
        d.rounded_rectangle((60 * u, 40 * u, w - 60 * u, h - 40 * u), (12 + 24 * kind) * u, fill="#262630", outline=colour, width=int((10 + 8 * kind) * u))
        d.ellipse((w / 2 - 90 * u, h / 2 - 90 * u, w / 2 + 90 * u, h / 2 + 90 * u), fill=colour)
        for k in range(4 + kind * 2):
            d.line((90 * u + k * 60 * u, h - 80 * u, 120 * u + k * 60 * u, h - 110 * u), fill=colour, width=int(8 * u))
    f = io.BytesIO()
    im.save(f, "PNG")
    return "data:image/png;base64," + base64.b64encode(f.getvalue()).decode()


def item(id, label, colour, verdict="", notes=(), marks=(), about="", **k):
    w, h = k.get("w", 640), k.get("h", 480)
    return {"id": str(id), "label": label, "about": about, "film": False, "sound": False, "width": w, "height": h, "verdict": verdict, "url": pic(colour, w, h, id % 3),
            "notes": [{"n": 50 + n, "t": NOW, "words": t} for n, t in enumerate(notes)],
            "marks": [{"n": 80 + n, "t": NOW, "x": x, "y": y, "w": .25, "h": .2, "words": t} for n, (x, y, t) in enumerate(marks)]}


def board(id, project, title, question, items, done=False, notes=(), made=NOW):
    return {"id": id, "project": project, "title": title, "question": question, "made": made, "done": done, "judged": sum(bool(i["verdict"]) for i in items),
            "last": 5 if any(i["verdict"] for i in items) else 0, "notes": [{"n": 9, "t": NOW, "words": n} for n in notes], "items": items}


BOARDS = [
    board("t261230-aaaaa1", "My Game", "Rarity frames for the inventory", "Which frame reads best for a legendary item, also when it is small?", [
        item(1, "Thin gold", "#d9a441", "yes", ["The gold is right."]), item(2, "Heavy gold", "#b8892b", "no", marks=[(.1, .08, "too thick here"), (.6, .7, "")]),
        item(3, "Rose", "#d05a7a", about="Same weight as Thin gold")]),
    board("t261230-aaaaa2", "Second game", ODD, "Which icon " + ODD, [item(1, "A", "#58a6ff"), item(2, "B", "#30c060")], made=NOW - 4e6),
    board("t261230-aaaaa3", "Easel", "Slime, 32 pixels", "Is the light spot fine?", [item(1, "Slime with a rather long label that does not fit in one line at all, not even close", "#50c878", w=32, h=32)], made=NOW - 9e6),
    board("t261229-aaaaa4", "Relay", "Start button", "Which one?", [item(1, "Flat", "#58a6ff", "no", ["looks cheap"]), item(2, "Soft", "#7a6aff", "yes")], True, made=NOW - 9e7),
    board("t261228-aaaaa5", "My Game", "Boss portrait", "Which mood?", [item(k, f"Mood {k}", c, v) for k, c, v in ((1, "#aa3322", "no"), (2, "#cc7722", "maybe"), (3, "#eedd55", "yes"), (4, "#446688", "no"), (5, "#999999", "no"))], True, made=NOW - 2e8),
]


def wave(id, label, hz, **k):
    im = Image.new("RGBA", (960, 200), (0, 0, 0, 0))
    d = ImageDraw.Draw(im)
    for x in range(960):
        h = 95 * math.exp(-x / hz) * (0.6 + 0.4 * math.sin(x / 7))
        d.line((x, 100 - h, x, 100 + h), (47, 129, 247, 120))
        d.line((x, 100 - h * .5, x, 100 + h * .5), (47, 129, 247, 255))
    f = io.BytesIO()
    im.save(f, "WEBP")
    return {**item(id, label, "#58a6ff", **k), "url": "data:,", "ms": 400 + hz * 9, "small": "data:image/webp;base64," + base64.b64encode(f.getvalue()).decode()}


SOUNDS = {**board("t261230-aaaaa9", "My Game", "Hit on a wooden shield", "Which one sounds most like wood?",
                  [wave(1, "Wood", 90, notes=["Too long at the end."]), wave(2, "Stone", 240, about="Two layers, the lower one 6 dB down"), wave(3, "Glass", 500)]), "kind": "sounds"}
HEARD = {**board("t261229-aaaaa8", "Second game", "Door that closes", "Which door is heavy enough?",
                 [wave(1, "Oak", 150, verdict="yes"), wave(2, "Iron", 420, verdict="no", notes=["Rings too long."])], True, made=NOW - 5e7), "kind": "sounds"}
MOCK = """
window.said=[];const B=%s,copy=(x)=>JSON.parse(JSON.stringify(x));let rev=1;
const short=(b)=>({...b,changed:b.made,count:b.items.length,items:undefined,votes:Object.fromEntries(['yes','no','maybe'].map(v=>[v,b.items.filter(i=>i.verdict===v).length])),
 pictures:b.items.slice(0,4).map(i=>({small:i.small||i.url,verdict:i.verdict})),said:(b.items.flatMap(i=>i.notes)[0]||{}).words||'',find:b.items.map(i=>i.label).join(' ')});
const fix=(b)=>{b.judged=b.items.filter(i=>i.verdict).length;b.last=window.said.length;if(b.judged===b.items.length)b.done=true;rev++;return{ok:true,rev,board:copy(b)}};
const taste=async(word,a)=>{if(word==='state')return{ok:true,rev,open:B.filter(b=>!b.done).length};if(word==='boards')return{ok:true,rev,boards:copy(B.map(short))};
 const b=B.find(b=>b.id===a.id),i=b.items.find(i=>i.id===a.item);if(word==='board')return{ok:true,rev,board:copy(b)};window.said.push([word,a]);const n=100+window.said.length;
 if(word==='judge')i.verdict=a.verdict;if(word==='say')(i||b).notes.push({n,t:1,words:a.words});if(word==='mark')i.marks.push({n,t:1,x:a.x,y:a.y,w:a.w,h:a.h,words:a.words});
 if(word==='done')b.done=true;return fix(b)};
"""
ACT = r"""
addEventListener('load',async()=>{const out={},wait=(ms)=>new Promise(r=>setTimeout(r,ms)),$=(s)=>document.querySelector(s),all=(s)=>[...document.querySelectorAll(s)];
Element.prototype.setPointerCapture=()=>{};window.confirm=null;
const key=async(k,m={})=>{(document.activeElement||document.body).dispatchEvent(new KeyboardEvent('keydown',{key:k,bubbles:true,cancelable:true,...m}));await wait(350)};
const drag=async(el,a,b)=>{const r=el.getBoundingClientRect(),at=(t,p)=>el.dispatchEvent(new PointerEvent(t,{bubbles:true,cancelable:true,pointerId:1,button:0,clientX:r.left+r.width*p[0],clientY:r.top+r.height*p[1]}));at('pointerdown',a);if(b)at('pointermove',b);at('pointerup',b||a);await wait(500)};
const last=()=>window.said[window.said.length-1];
try{await wait(400);out.count=$('#tasten').textContent;$('[data-v=taste]').click();await wait(700);
out.list=all('.bcard').length;out.done=all('.done').length;out.h1=$('#tasteview h1').textContent;out.odd=all('.bcard h2')[1].textContent;
const q=$('#q');q.focus();q.value='slime';q.dispatchEvent(new Event('input'));await wait(100);out.found=all('.bcard').length;await key('Escape');out.cleared=all('.bcard').length;
all('.bcard')[0].click();await wait(700);out.tiles=all('.shot').length;out.lit=all('.votes [aria-pressed=true]').map(b=>b.dataset.v);out.spots=all('.spot').length;
await key('3');out.sel=all('.shot.sel').map(n=>n.querySelector('h2').textContent);await key('m');out.judge=last();const v=all('.shot')[2].querySelector('[data-v=maybe]');v.click();await wait(300);out.taken=[last()[1].verdict,v.getAttribute('aria-pressed')];
v.click();v.click();await wait(300);out.twice=window.said.slice(-2).map(s=>s[1].verdict).concat(v.getAttribute('aria-pressed'));
await drag(all('.pic')[0],[.25,.5],[.75,.9]);const f=$('.askmark');out.asks=!!f&&document.activeElement===f;f.value='here';await key('Enter');out.mark=last();out.shown=all('.shot')[0].querySelectorAll('.spot').length;
await drag(all('.pic')[1],[.1,.1],[.3,.3]);await key('Escape');out.dropped=last()[0]==='mark'&&!$('.askmark')&&!$('.spot.new');
await key('1');const t=$('.saybar textarea');t.focus();t.value='y is a letter';t.dispatchEvent(new Event('input'));await key('y');out.typing=last()[0];await key('Enter');out.say=last();out.empty=t.value==='';
t.blur();await key('z',{ctrlKey:true});out.undo=last()[0];
await drag(all('.pic')[1],[.5,.5]);out.one=$('#tasteview').classList.contains('one')&&all('.shot').filter(n=>!n.hidden).length;await key('Enter');out.real=$('.shot:not([hidden]) .pic').style.width;
const nav=$('.turn.after');out.nav=!!nav&&!nav.hidden;$('.turn.before').click();await wait(200);out.prev=$('.shot:not([hidden]) h2').textContent;out.first=$('.turn.before').disabled;nav.click();await wait(200);
await key('ArrowRight');out.next=$('.shot:not([hidden]) h2').textContent;await key('Escape');out.back=all('.shot').filter(n=>!n.hidden).length;
const n=all('.titlerow .btn').find(b=>b.textContent==='Done');n.click();await wait(900);out.after=[all('.bcard').length,all('.done').length,!$('.shot')];await Taste.poll();out.count2=$('#tasten').textContent;
document.querySelector('[data-v=apps]').click();await wait(500);out.apps=[$('#appsview').hidden,$('#tasteview').hidden];out.bad=window.bad||0;out.wide=document.documentElement.scrollWidth<=innerWidth;
}catch(e){out.error=String(e&&e.stack||e)}const p=document.createElement('pre');p.id='result';p.textContent=JSON.stringify(out);document.body.append(p)});
"""
REST = "<script>setInterval(()=>{for(const a of document.getAnimations())try{a.finish()}catch(e){}},50)</script></body>"


def page(look, then="", act="", boards=BOARDS):
    info = Control(Registry(HERE.parent / "apps.json")).info()
    info["rev"] = 1
    rows = [{"id": a["id"], "state": "closed", "windows": 0, "busy": "", "message": None, "server": "", "missing": "", "version": a["version"]} for a in info["apps"]]
    s = {"rev": 1, "error": "", "version": info["version"], "apps": rows, "opening_all": False}
    ok = "async()=>({ok:true})"
    js = MOCK % json.dumps(boards).replace("</", "<\\/")
    js += (f"window.pywebview={{api:{{hub_taste:taste,hub_state:async()=>({json.dumps(s)}),win_state:async()=>({{max:false,fullscreen:false,hidden:false}}),"
           f"win_theme:{ok},win_motion:{ok},hub_do:{ok}}}}};{act}")
    if then:
        js += f"addEventListener('load',()=>setTimeout(async()=>{{const wait=(ms)=>new Promise(r=>setTimeout(r,ms));{then}}},100));"
    return build_page(look, info, js).replace("</body>", REST)


def chrome(text, w, h, *more, budget=3000):
    with tempfile.TemporaryDirectory(prefix="tasteshot-", ignore_cleanup_errors=True) as t:
        f = Path(t) / "p.html"
        f.write_text(text, "utf-8")
        return subprocess.run([CHROME, "--headless=new", "--mute-audio", "--disable-gpu", "--no-first-run", "--disable-breakpad", f"--user-data-dir={t}\\prof", f"--window-size={w},{h}",
                               f"--virtual-time-budget={budget}", *more, f.as_uri()], stdin=subprocess.DEVNULL, capture_output=True, timeout=110).stdout.decode("utf-8", "replace")


class PageTest(unittest.TestCase):
    @unittest.skipUnless(Path(CHROME).is_file(), "no Chrome")
    def test_clicks_drags_and_keys(self):
        dom = chrome(page("dark", act=ACT), 1060, 760, "--dump-dom", budget=30000)
        m = re.search(r'<pre id="result">(.*?)</pre>', dom, re.S)
        self.assertTrue(m, dom[-600:])
        r = json.loads(html.unescape(m[1]))
        self.assertNotIn("error", r)
        a = BOARDS[0]["id"]
        mark = r.pop("mark")
        self.assertEqual((mark[0], mark[1]["item"], mark[1]["words"]), ("mark", "1", "here"))
        for k, v in zip("xywh", (.25, .5, .5, .4)):
            self.assertAlmostEqual(mark[1][k], v, 1)
        self.assertEqual(r, {"count": "3", "list": 5, "done": 2, "h1": "Taste", "odd": ODD, "found": 1, "cleared": 5, "tiles": 3, "lit": ["yes", "no"], "spots": 2, "sel": ["Rose"],
                             "judge": ["judge", {"id": a, "item": "3", "verdict": "maybe"}], "taken": ["", "false"], "twice": ["maybe", "maybe", "true"], "asks": True, "shown": 1, "dropped": True, "typing": "mark",
                             "say": ["say", {"id": a, "item": "1", "words": "y is a letter"}], "empty": True, "undo": "undo", "one": 1, "real": "640px", "next": "Rose", "nav": True, "prev": "Thin gold", "first": True, "back": 3,
                             "after": [5, 3, True], "count2": "2", "apps": [False, True], "bad": 0, "wide": True})


    @unittest.skipUnless(Path(CHROME).is_file(), "no Chrome")
    def test_sounds(self):
        act = r"""window.Audio=class extends EventTarget{constructor(){super();this.log=[];this.currentTime=0;this.duration=2;this.readyState=1;this.on=false;(window.made=window.made||[]).push(this)}
play(){this.on=true;this.log.push(this.currentTime);return this.fail?Promise.reject(new Error('x')):Promise.resolve()}pause(){this.on=false}removeAttribute(){this.gone=true}load(){}};
addEventListener('load',async()=>{const out={},wait=(ms)=>new Promise(r=>setTimeout(r,ms)),all=(s)=>[...document.querySelectorAll(s)],on=()=>made.map(a=>a.on);
const key=async(k)=>{(document.activeElement||document.body).dispatchEvent(new KeyboardEvent('keydown',{key:k,bubbles:true,cancelable:true}));await wait(200)};
try{localStorage.clear();await wait(300);document.querySelector('[data-v=taste]').click();await wait(500);await Taste.open('t261230-aaaaa9');await wait(500);
out.start=[made.length,made.some(a=>a.on),made[0].volume,made[0].preload];const go=all('.go');go[0].click();await wait(100);out.first=on();go[1].click();await wait(100);out.second=on();out.label=go.map(b=>b.getAttribute('aria-label'));
await key('3');await key(' ');out.space=on();await key(' ');out.stopped=on();const w=all('.wave')[0],r=w.getBoundingClientRect();w.dispatchEvent(new MouseEvent('click',{bubbles:true,clientX:r.left+r.width/2}));await wait(100);out.jump=[on(),Math.round(made[0].currentTime*10)/10];
made[0].onended();out.ended=[made[0].on,made[0].currentTime];const v=document.querySelector('.bhead input[type=range]');v.value=20;v.dispatchEvent(new Event('input'));document.querySelector('[title=Repeat]').click();out.all=made.map(a=>[a.volume,a.loop]);
made[2].fail=true;go[2].click();await wait(200);out.failed=[on()[2],document.body.textContent.includes('Could not play')];
out.none=[all('.spot,.stage[data-bg],.turn:not([hidden])').length,all('.one').length];go[1].click();await wait(100);all('.shot')[1].querySelector('[data-v=yes]').click();await wait(200);out.judged=window.said.slice(-1)[0];out.still=on();
await key('Escape');await key('Escape');await wait(700);out.left=[on(),made.every(a=>a.gone),all('.bcard').length,all('.go').length];
}catch(e){out.error=String(e&&e.stack||e)}const p=document.createElement('pre');p.id='result';p.textContent=JSON.stringify(out);document.body.append(p)});"""
        dom = chrome(page("dark", act=act, boards=[*BOARDS, SOUNDS]), 1060, 760, "--dump-dom", budget=20000)
        r = json.loads(html.unescape(re.search(r'<pre id="result">(.*?)</pre>', dom, re.S)[1]))
        no = [False] * 3
        self.assertEqual(r, {"start": [3, False, .7, "none"], "first": [True, False, False], "second": [False, True, False], "label": ["Play, Wood", "Stop, Stone", "Play, Glass"], "space": [False, False, True],
                             "stopped": no, "jump": [[True, False, False], 1], "ended": [False, 0], "all": [[.2, True]] * 3, "failed": [False, True], "none": [0, 0],
                             "judged": ["judge", {"id": SOUNDS["id"], "item": "2", "verdict": "yes"}], "still": [False, True, False], "left": [no, True, 6, 0]})

    @unittest.skipUnless(Path(CHROME).is_file(), "no Chrome")
    def test_nothing_covers_the_answers(self):
        """At 1060 x 760 and in the smallest window: where things lie, on the board and with one picture."""
        look = f"""addEventListener('load',async()=>{{const wait=(ms)=>new Promise(r=>setTimeout(r,ms)),all=(s)=>[...document.querySelectorAll(s)].filter(n=>n.offsetWidth),out={{}};
const at=(n)=>{{const b=n.getBoundingClientRect();return [b.left,b.top,b.right,b.bottom].map(Math.round)}},hit=(n)=>{{n.scrollIntoView({{block:'nearest'}});const b=n.getBoundingClientRect(),e=document.elementFromPoint(b.left+b.width/2,b.top+b.height/2);return n.contains(e)}};
const see=()=>{{document.querySelector('.scroller').scrollTop=0;const t=document.querySelector('.btitle'),r={{high:innerHeight,cards:all('.shot').map(at),yes:all('.votes [data-v=yes]').map(at),maybe:all('.votes [data-v=maybe]').map(at),stage:at(all('.stage')[0]),bar:at(all('.saybar')[0]),cut:t.scrollHeight>t.clientHeight+3,
 tags:all('.spot').every(s=>s.querySelector('b').getBoundingClientRect().bottom<=s.getBoundingClientRect().top+1)}};r.reach=all('.votes .btn').every(hit);return r}};
document.querySelector('[data-v=taste]').click();await wait(500);await Taste.open('{BOARDS[0]['id']}');await wait(400);out.board=see();Taste.full('2');await wait(600);out.one=see();
const p=document.createElement('pre');p.id='result';p.textContent=JSON.stringify(out);document.body.append(p)}});"""
        for w, h in ((1060, 855), (800, 595)):  # --dump-dom counts 95 px of window frame
            dom = chrome(page("dark", act=look), w, h, "--dump-dom", budget=8000)
            r = json.loads(html.unescape(re.search(r'<pre id="result">(.*?)</pre>', dom, re.S)[1]))
            for name, v in r.items():
                with self.subTest(size=(w, v["high"]), view=name, seen=v):
                    self.assertTrue(v["reach"] and v["tags"] and not v["cut"])
                    self.assertTrue(all(b[3] <= v["bar"][1] for b in v["yes"]))
                    if name == "one":
                        self.assertGreaterEqual(v["stage"][3] - v["stage"][1], 220 if h < 640 else 240)
                    self.assertLessEqual(v["yes"][0][3], v["high"])  # the first row without scrolling
                    rows = {}
                    for c, y, m in zip(v["cards"], v["yes"], v["maybe"]):
                        rows.setdefault(c[1], []).append((c[3], y[1]))
                        if name == "board":
                            self.assertAlmostEqual(y[0] - c[0], c[2] - m[2], delta=1)
                    self.assertTrue(all(len(set(x)) == 1 for x in rows.values()), rows)


def shots(out, only):
    out.mkdir(parents=True, exist_ok=True)
    go = "document.querySelector('[data-v=taste]').click();await wait(500);"
    first = go + f"await Taste.open('{BOARDS[0]['id']}');await wait(400);"
    jobs = [("1-list-dark", "dark", go, 1060, 760), ("2-board-dark", "dark", first + "document.dispatchEvent(new KeyboardEvent('keydown',{key:'3'}))", 1060, 760),
            ("3-board-light", "light", first, 1060, 760), ("4-one-dark", "dark", first + "Taste.full('2')", 1060, 760), ("5-list-small", "light", go, 800, 500),
            ("6-board-small", "dark", first, 800, 500), ("7-one-small", "light", first + "Taste.full('2')", 800, 500),
            ("8-pixels", "dark", go + f"await Taste.open('{BOARDS[2]['id']}')", 1060, 760),
            ("9-sounds-dark", "dark", go + f"await Taste.open('{SOUNDS['id']}');document.dispatchEvent(new KeyboardEvent('keydown',{{key:'2'}}))", 1060, 760),
            ("0-sounds-small", "light", go + f"await Taste.open('{SOUNDS['id']}')", 800, 500),
            ("a-sounds-light", "light", go + f"await Taste.open('{SOUNDS['id']}')", 1060, 760), ("b-heard-dark", "dark", go + f"await Taste.open('{HEARD['id']}')", 1060, 760),
            ("c-heard-light", "light", go + f"await Taste.open('{HEARD['id']}')", 1060, 760), ("d-list-tall", "light", go, 1060, 1400), ("e-list-tall-dark", "dark", go, 1060, 1400)]
    with ThreadPoolExecutor(2) as ex:
        list(ex.map(lambda j: chrome(page(j[1], j[2], boards=[SOUNDS, *BOARDS, HEARD]), j[3], j[4], f"--screenshot={out / (j[0] + '.png')}"), [j for j in jobs if not only or j[0][0] in only]))


if __name__ == "__main__":
    if "--shots" in sys.argv:
        shots(Path(sys.argv[2]).resolve(), sys.argv[3:])
    else:
        unittest.main()
