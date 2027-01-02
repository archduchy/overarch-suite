"""The tab "Draw": what joins the drawing part (the package easeldraw/) to Easel.

pixelhub.py hands over everything under /draw/ and /api/draw/ after its own checks (host, origin, pass). CSS and JS here go into
Easel's page like those of pixelreview.py and pixelextra.py; they only hold the tab, the keys and the ways in. The editor itself
and the list are modules that the page loads the first time they are needed, and easeldraw/ is imported with the first request:
Easel without a drawing starts as it did before.

Waiting is for the window (easelwin/window.py): the drawings with unsaved changes, and the questions about them."""
import json
import threading
import time
import traceback
from pathlib import Path

MADE_BY = "made-by.json"                             # easeldraw.store writes it into each output/draw-* folder it makes
MINE = "My drawings"                                 # whose card a drawing is that was copied from nobody
CHUNK = 1 << 20
DRAIN = 256 << 20                                    # so much of a too large body is read away, so that the page gets the answer
_STORES, _LOCK = {}, threading.Lock()
_MADE = set()                                        # the files that exports have written since the start


def LOG(root, text):
    print(text, flush=True)                          # pixelhub puts its own log here


def store(root):
    """The one Store of this project."""
    from easeldraw.store import Store
    with _LOCK:
        key = str(Path(root).resolve())
        if key not in _STORES:
            _STORES[key] = Store(root)
        return _STORES[key]


# ---------------------------------------------------------------- the requests
def _answer(hub, method, path, body=b""):
    from easeldraw import routes
    root = hub.server.ctx["root"]
    got = routes.handle(store(root), method, path, hub.path.partition("?")[2], hub.headers, body, lambda t: LOG(root, t))
    if got is None:
        return hub._send(404, {"error": "not found"})
    code, ctype, out = got
    if code == 200 and path == "/api/draw/export":
        _MADE.update(json.loads(out)["paths"])
    return hub._send(code, out, ctype)


def exported(path):
    """The file for "Show in folder": only one that an export has written since Easel started. The page can name no other."""
    if not isinstance(path, str) or path not in _MADE:
        raise ValueError("Only what was just exported can be shown here.")
    if not Path(path).is_file():
        raise ValueError("That file is no longer there.")
    return Path(path)


def get(hub, path):
    """/draw/<file>: the page's modules, which a browser asks for without headers of ours. /api/draw/*: with X-Hub, as the rest."""
    if path.startswith("/api/") and hub.headers.get("X-Hub") != "1":
        return hub._send(403, {"error": "missing header"})
    return _answer(hub, "GET", path)


def _drain(hub, n):
    while n > 0:
        got = hub.rfile.read(min(n, CHUNK))
        if not got:
            return
        n -= len(got)


def post(hub, path, n):
    """n: the Content-Length. Nothing of a body is kept before the headers are right."""
    n = max(0, n)
    if hub.headers.get("X-Hub") != "1":
        _drain(hub, n if n <= 4096 else 0)
        return hub._send(403, {"error": "missing header"})
    from easeldraw import routes
    want = routes.RAW if path[len("/api/draw/"):] in routes.BYTES else routes.JSON
    if (hub.headers.get("Content-Type") or "").partition(";")[0].strip().lower() != want:
        _drain(hub, n if n <= 4096 else 0)
        return hub._send(403, {"error": "missing header"})
    most = routes.most_bytes(path)
    if n > most:
        _drain(hub, n if n <= DRAIN else 0)
        return hub._send(409, {"error": {"error": "This is more than Easel takes at once.", "code": "huge", "most": most}})
    return _answer(hub, "POST", path, hub.rfile.read(n) if n else b"")


# ---------------------------------------------------------------- the cards of sent drawings
def made_by(folder):
    """The marker of a folder that Send to Review made, or None."""
    try:
        m = json.loads((Path(folder) / MADE_BY).read_text(encoding="utf-8"))
    except (FileNotFoundError, NotADirectoryError):
        return None
    except (OSError, ValueError) as e:
        LOG(Path(folder).parent.parent, f"{Path(folder).name}/{MADE_BY} can't be read: {e!r}")
        return None
    return m if isinstance(m, dict) and m.get("app") == "easel-draw" else None


def own(output, name, a, known, char_of):
    """A card of a drawing stands under the character it was copied from, else under MINE, and a small one is no test.
    known(folder): the launcher names a character for it, and that wins."""
    if not made_by(output / name):
        return
    a["drawn"] = True
    for _ in range(6):                               # a copy of a copy of a copy
        m = None if known(name) else made_by(output / name)
        if m is None:
            a["char"] = char_of(name)
            return
        src = m.get("copiedFrom")
        name = src.get("folder") if isinstance(src, dict) else None
        if not isinstance(name, str) or not name or Path(name).name != name:
            break
    a["char"] = MINE


# ---------------------------------------------------------------- unsaved work, for the window
def clock(at, now=None):
    """3:42 PM, 12 seconds ago. With the day when it was not today."""
    now = time.time() if now is None else now
    t, left = time.localtime(at), max(0, int(now - at))
    day = "" if time.strftime("%Y%j", t) == time.strftime("%Y%j", time.localtime(now)) else f"{time.strftime('%b', t)} {t.tm_mday}, "
    for size, unit in ((86400, "day"), (3600, "hour"), (60, "minute"), (1, "second")):
        if left >= size:
            k = left // size
            return f"{day}{t.tm_hour % 12 or 12}:{t.tm_min:02} {'AM' if t.tm_hour < 12 else 'PM'}, {k} {unit}{'' if k == 1 else 's'} ago"
    return f"{day}{t.tm_hour % 12 or 12}:{t.tm_min:02} {'AM' if t.tm_hour < 12 else 'PM'}, just now"


class Waiting:
    """ask(options) -> the number of the button; the window gives it. other(): True while another Easel has this project open,
    whose drawings are not left over."""

    def __init__(self, root, other=lambda: False):
        self.root, self.other = Path(root), other

    def list(self):
        """Newest first. What is damaged is not asked about: its card in Draw says so."""
        d = self.root / ".pixelhub" / "draw" / "unsaved"
        if not d.is_dir() or not any(d.iterdir()) or self.other():
            return []
        return [u for u in store(self.root).unsaved() if not u["broken"]]

    def picked(self, kind, path):
        """What Windows' own dialog answered: from now on the page may name this file. Returns why not, in words, or ""."""
        from easeldraw import routes
        from easeldraw.doc import Refused
        if Path(path).suffix.lower() != "." + kind:
            return f"The name has to end in .{kind}."
        try:
            routes.chosen(store(self.root), path)
        except Refused as e:
            return str(e)
        except OSError as e:
            LOG(self.root, f"a chosen place can't be used: {e!r}")
            return "Windows doesn't let Easel use this place. Please choose another one."
        return ""

    @staticmethod
    def _save(s, u):
        """Into its file. One outside that was chosen before Easel was started again may not be written: then into drawings/, under a
        free name, and the file outside stays as it is. Returns where it went in that case, in words, or ""."""
        from easeldraw.doc import Refused
        try:
            s.save_unsaved(u["id"])
            return ""
        except Refused as e:
            if e.code != "protected" or not u["target"]:
                raise
        to = Path(s.save_unsaved(u["id"], to=s.path_for(s.free_like(u["name"])))["path"])
        return f'"{u["name"]}" is saved as {to.relative_to(s.root).as_posix()} now. Its file {u["target"]} stays as it was, because Easel may not write there until you choose the place again.'

    def _each(self, do, items):
        """([why not], [where it went instead]), a line for each."""
        from easeldraw.doc import Refused
        bad, moved = [], []
        for u in items:
            try:
                moved += filter(None, [do(u)])
            except Refused as e:
                bad.append(f'"{u["name"]}": {e}')
            except Exception:
                LOG(self.root, f'the unsaved work of "{u["name"]}" was not dealt with\n' + traceback.format_exc())
                bad.append(f'"{u["name"]}": that did not work, and it is Easel\'s fault. Details are in .pixelhub/app.log.')
        return bad, moved

    def _do(self, k, items):
        s = store(self.root)
        return self._each((lambda u: self._save(s, u)) if k == 0 else (lambda u: s.forget_unsaved(u["id"], asked=True) and ""), items)

    @staticmethod
    def _lines(items, most=8):
        out = [f'"{u["name"]}": last kept at {clock(u["keptAt"])}' + (", never saved yet" if u["neverSaved"] else "") for u in items[:most]]
        return "\n".join(out + ([f"and {len(items) - most} more"] if len(items) > most else []))

    @staticmethod
    def _many(items):
        return "1 drawing has unsaved changes." if len(items) == 1 else f"{len(items)} drawings have unsaved changes."

    def _new(self, items):
        """Where Save puts what has no file yet."""
        return "" if all(u["target"] for u in items) else f"\n\nA drawing without a file is saved into {self.root / 'drawings'}, in a folder with its name."

    NOTE = "\n\nWhat you don't save goes to the Bin in Draw and stays there for 14 days."

    def stopped(self, ask):
        """After a page that crashed, and at the start. None: nothing waits. "": dealt with. Else the drawing to open again."""
        items = self.list()
        if not items:
            return None
        more = "\n\nOpen It Again opens the first one. The others wait in Draw." if len(items) > 1 else ""
        k = ask({"type": "warning", "message": "Easel stopped. " + self._many(items), "detail": self._lines(items) + more + self._new(items) + self.NOTE,
                 "buttons": ["Save", "Don't Save", "Open It Again"], "defaultId": 0, "cancelId": 2})
        if k not in (0, 1):
            return items[0]["id"]
        bad, moved = self._do(k, items)
        if bad:
            ask({"type": "error", "message": "Not everything was saved." if k == 0 else "Not everything went to the Bin.",
                 "detail": "\n".join(bad) + "\n\nIt waits in Draw as it was last kept." + "".join("\n\n" + m for m in moved), "buttons": ["OK"], "defaultId": 0, "cancelId": 0})
        elif moved:
            self._say_where(ask, moved)
        return ""

    @staticmethod
    def _say_where(ask, moved):
        ask({"type": "info", "message": "Saved, but in another place.", "detail": "\n\n".join(moved), "buttons": ["OK"], "defaultId": 0, "cancelId": 0})

    def closing(self, ask):
        """Before the window closes. False: it stays open."""
        items = self.list()
        if not items:
            return True
        k = ask({"type": "warning", "message": self._many(items), "detail": self._lines(items) + self._new(items) + self.NOTE,
                 "buttons": ["Save", "Don't Save", "Keep open"], "defaultId": 0, "cancelId": 2})
        if k not in (0, 1):
            return False
        bad, moved = self._do(k, items)
        if moved and not bad:
            self._say_where(ask, moved)
        return not bad or ask({
            "type": "error", "message": "Not everything was saved." if k == 0 else "Not everything went to the Bin.",
            "detail": "\n".join(bad) + "\n\nIt stays as it was last kept, and Easel asks again at the next start." + "".join("\n\n" + m for m in moved),
            "buttons": ["Keep open", "Close anyway"], "defaultId": 0, "cancelId": 0}) == 1


# ---------------------------------------------------------------- the page
CSS = r'''
/* ---- the tab "Draw" (pixeldraw.py); the editor's own looks are easeldraw/page/*.css */
body:has(.dr,.dr-modal) #pickmenu{z-index:360}
'''

JS = r'''
/* ---- the tab "Draw" (pixeldraw.py). The drawing part is loaded when it is first needed: the tab, a copy, a new drawing, the list of keys */
ICONS.edit=['M21.174 6.812a1 1 0 0 0-3.986-3.987L3.842 16.174a2 2 0 0 0-.5.83l-1.321 4.352a.5.5 0 0 0 .623.622l4.353-1.32a2 2 0 0 0 .83-.497z','M15 5l4 4'];
const DR={main:null,list:null,keys:null,api:null,tab:null,wait:null};
const drOn=()=>!!(DR.main&&DR.main.on);
const drCss=n=>new Promise((ok,no)=>{const l=h('link',{rel:'stylesheet',href:`/draw/${n}.css`});l.onload=()=>ok();l.onerror=()=>{l.remove();no(Error(`${n}.css was not loaded.`))};document.head.append(l)});
function drLoad(){return DR.wait=DR.wait||(async()=>{for(const n of['panels','draw','list'])await drCss(n);
 const[main,list,keep,input]=await Promise.all(['main','list','keep','input'].map(n=>import(`/draw/${n}.js`))),W=window.pywebview&&pywebview.api;
 Object.assign(DR,{main,list,keys:input.KEYS,api:Object.assign(keep.talk(''),W&&W.win_edit?{clip:drClip}:{},W&&W.page_pick?{pick:o=>W.page_pick(o.kind,[...o.name.replace(/[<>:"\/\\|?*\x00-\x1f]/g,' ')].slice(-200).join(''))}:{},{show:p=>tryDo(()=>api('/api/more/show',{exported:p}),'Not opened')})});
 main.listen(what=>{if(what==='sent')refresh(false,true)})})().catch(e=>{DR.wait=null;throw e})}
/* the clipboard, in Easel's window: pictures go out as PNG; they come in by the window's own Paste, for the page may not read the clipboard by itself */
const drClip={put:async p=>{try{const c=new OffscreenCanvas(p.w,p.h);c.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(p.data),p.w,p.h),0,0);
  await navigator.clipboard.write([new ClipboardItem({'image/png':c.convertToBlob({type:'image/png'})})])}catch(e){oaNote('a copied selection is not on the clipboard',e);toast('Only inside Easel',['The copy can be pasted here, but not in another program.'],'error')}},
 get:()=>new Promise(done=>{let t=0;const end=v=>{clearTimeout(t);removeEventListener('paste',on,true);done(v)},bad=e=>{oaNote('the clipboard was not read',e);end(null)},
  on=e=>{e.preventDefault();e.stopImmediatePropagation();const f=[...(e.clipboardData&&e.clipboardData.files||[])].find(f=>/^image\//.test(f.type));if(f)drPicture(f).then(end,bad);else end(null)};
  addEventListener('paste',on,true);t=setTimeout(()=>end(null),3000);pywebview.api.win_edit('paste').then(()=>{clearTimeout(t);t=setTimeout(()=>end(null),500)},bad)})};
async function drPicture(f){const b=await createImageBitmap(f,{premultiplyAlpha:'none',colorSpaceConversion:'none'}),c=new OffscreenCanvas(b.width,b.height),x=c.getContext('2d');x.drawImage(b,0,0);b.close();return{w:c.width,h:c.height,data:x.getImageData(0,0,c.width,c.height).data}}
/* the tab: the list makes itself the first time and reads again each time after */
async function drShow(){const box=$('#v-draw');try{if(!DR.tab)box.replaceChildren(h('div',{class:'empty card'},'Opening\u2026'));await drLoad();if(DR.tab)return await DR.tab.update();box.replaceChildren();DR.tab=DR.list.list(box,DR.api)}
 catch(e){oaNote('the tab Draw did not open',e);if(!DR.tab)box.replaceChildren(h('div',{class:'empty card'},'Draw did not open. '+e.message+' ',h('button',{class:'pbtn',onclick:drShow},'Try again')))}}
{const was=MORE.chosen;MORE.chosen=v=>{was(v);if(v==='draw')drShow()}}
addEventListener('focus',()=>{if(view==='draw'&&DR.tab&&!drOn()&&!document.querySelector('.dr-modal,.dr-menu,#v-draw input:focus'))drShow()});
/* into the editor: Review closes, and the tab Draw lies behind it */
function drFront(){MORE.leave();setView('draw',true);DR.main.current().canvas.focus({preventScroll:true})}
async function drOpen(what){try{await drLoad();if(!await DR.main.open(what,DR.api))return false;drFront();return true}catch(e){if(!e.code)oaNote('a drawing did not open',e);toast('Not opened',[e.message],'error');return false}}
async function drNew(){if(MODALS.length)return;try{await drLoad();if(await DR.main.fresh(DR.api))drFront()}catch(e){oaNote('no new drawing',e);toast('No new drawing',[e.message],'error')}}

async function drLeave(f){if(await DR.main.close())f()}
const drFree=f=>drOn()&&f!==drNew&&f!==keysHelp?drLeave(f):f();
/* "Edit a copy": the round that is shown (v), at the frame that is shown. The original is only read */
function drCopy(a,v,at){const[folder,round]=v.where.split('/');return drOpen({copy:{folder,round:round||null,tag:v.v,name:v.name||a.name},at:at||0})}
function drCard(a){const c=[...document.querySelectorAll('.view.on .card.anim')].find(e=>e._a===a),p=c&&c._pl;return drCopy(a,shownOf(a).v,p&&p.live?p.kind==='canvas'?p.fr:frameOf(p):0)}
/* an animation that has only a WebP (or a video) can't be copied: the line in the menus and the button in Review are off and say why */
const drNow=v=>v&&MORE.all.flatMap(a=>[a,...a.versions||[],...a.variants||[]]).find(e=>e.where===v.where&&e.name===v.name)||v;   /* a card may be older than a sheet that came later */
const drNot=v=>(v=drNow(v))&&v.draws===false?'Draw copies the pixels from a sheet, or from a GIF in real size. This one has neither':'';
const drLine=v=>({k:'draw',label:'Edit a copy',off:!!drNot(v),title:drNot(v)});
RVACT.draw=()=>{if(RW.A)return drCopy(RW.a,rvRound(),RW.f)};
addEventListener('keydown',e=>{if((e.ctrlKey||e.metaKey)&&!e.shiftKey&&!e.altKey&&e.key.toLowerCase()==='n'&&!MODALS.length&&!e.defaultPrevented){e.preventDefault();if(!e.repeat)drNew()}});
/* for the window (easelwin/window.py). 1: done, 2: not */
window.easelDraw={keep:()=>drOn()?DR.main.keepNow().then(()=>1,e=>{oaNote('the last changes of a drawing were not kept',e);return 2}):1,open:id=>drOpen({unsaved:id}).then(ok=>ok?1:2)};
'''
