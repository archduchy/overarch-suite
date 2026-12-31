"""Phone access (package H, feature 57): read chapters, keep your place, add notes and reactions from a phone on the
home network.

Security line (docs/overarch-features-spec.md):
- Off by default. Started only by a click (`phone.start`), never in self-tests (`ctx.dry`). Binds to the PC's private
  LAN address only (a public or missing address is refused). Plain HTTP: the page says so and says to use it only on a
  network you trust.
- A new random 128-bit token on every start, in the QR link only. The first request moves it into an HttpOnly cookie
  and redirects to a URL without it; every request compares it in constant time.
- No path from a request ever reaches the filesystem: routes are fixed patterns, books are looked up by their index in
  the list taken at start, chapters by number in the book's own chapter list. Static files are strings in this module.
- `Host` must be this server's own address (no DNS rebinding). No CORS headers at all. POSTs need JSON, an `X-OA`
  header, a same-origin `Origin` / `Sec-Fetch-Site` when the browser sends them, and a body under MAX_BODY.
- A per-address rate limit. Stops after IDLE seconds without a signed-in request, on `phone.stop`, and when the app
  window closes (and at interpreter exit).
- Everything shown is HTML-escaped; a strict Content-Security-Policy allows only this server's own script and style.
- Notes, reactions and positions go through the same actions the desktop uses (`reading.note_add`, `reading.react`,
  `reading.pos`), so both sides see the same data.
- Windows Firewall is never changed here. Windows may ask once whether Python may accept connections; the page
  explains that prompt.
"""
from __future__ import annotations

import atexit
import hmac
import html
import ipaddress
import json
import re
import secrets
import socket
import threading
import time
from collections import deque
from http import cookies
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlsplit

from . import _log, action, dispatch

IDLE = 30 * 60            # seconds without a signed-in request before the server stops itself
MAX_BODY = 16 * 1024      # bytes per POST
DRAIN_MAX = 4 * 1024 * 1024  # of a longer text, this many bytes are read and dropped,
DRAIN_TIME = 5.0          # for this many seconds at most,
DRAIN_IDLE = 1.0          # and no longer than this after its last piece
RATE = 240                # requests per address per minute
PORTS = (8765, 8766, 8767, 8768, 8769)
COOKIE = "oa_phone"
CSP = ("default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; connect-src 'self'; "
       "form-action 'none'; base-uri 'none'; frame-ancestors 'none'")
NOTICE = ("This uses plain HTTP on your home network: it is not encrypted, so anyone on the same network could see "
          "the pages. Only turn it on at home or on another network you trust, and stop it when you are done.")
FIREWALL = ("The first time, Windows may ask whether Python can accept connections. Choose Private networks only. "
            "If you say no, your phone can't connect and nothing else changes. Keystone never changes firewall "
            "settings itself.")

_LOCK = threading.Lock()
_STATE: dict = {"server": None, "last_reason": "", "hooked": set()}
_P_RE = re.compile(r"(?:[^\n]*\S[^\n]*)(?:\n[^\n]*\S[^\n]*)*")
_KINDS = ("fix", "love", "question", "typo")
_REACTIONS = ("loved", "good", "boring", "confusing")


def esc(v) -> str:
    return html.escape(str(v if v is not None else ""), quote=True)


def _u16(text: str, i: int) -> int:
    return len(text[:i].encode("utf-16-le")) // 2


def paragraphs(body: str) -> list[tuple[int, str]]:
    """[(code-point start, text)] of the blank-line separated paragraphs of a chapter body."""
    return [(m.start(), m.group()) for m in _P_RE.finditer(body)]


def lan_ip() -> str | None:
    """This PC's private IPv4 address on the local network, or None. (A UDP connect sends no packet.)"""
    s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    try:
        s.connect(("10.255.255.255", 1))
        ip = s.getsockname()[0]
    except OSError:
        return None
    finally:
        s.close()
    try:
        a = ipaddress.ip_address(ip)
    except ValueError:
        return None
    if a.is_loopback or not a.is_private or a.is_link_local:
        return None
    return ip


# ---- the phone's page --------------------------------------------------------------------------------------------
CSS = """*{box-sizing:border-box}html{-webkit-text-size-adjust:100%}
body{margin:0;font:17px/1.6 Georgia,'Times New Roman',serif;background:#111115;color:#e8e8ec}
@media (prefers-color-scheme:light){body{background:#f7f6f2;color:#1d1d1f}.card,.sheet{background:#fff!important}a{color:#2f5bd8!important}}
header{position:sticky;top:0;background:inherit;padding:10px 16px;border-bottom:1px solid rgba(128,128,128,.25);font:600 15px/1.3 system-ui,sans-serif;display:flex;gap:12px;align-items:center}
header a{color:#7d9bff;text-decoration:none}main{max-width:720px;margin:0 auto;padding:12px 18px 120px}
h1{font:600 22px/1.3 system-ui,sans-serif;margin:14px 0}h2{font:600 15px/1.3 system-ui,sans-serif;margin:24px 0 8px;opacity:.8}
a{color:#7d9bff}ul.list{list-style:none;padding:0;margin:0}ul.list li{border-bottom:1px solid rgba(128,128,128,.2)}
ul.list a{display:block;padding:12px 2px;text-decoration:none;font:16px/1.4 system-ui,sans-serif}.mute{opacity:.65;font-size:14px}
p.para{margin:0 0 1em;cursor:pointer;border-radius:6px}p.para.sel{background:rgba(75,118,255,.18)}
.bar{display:flex;flex-wrap:wrap;gap:8px;margin:18px 0}button{font:500 15px system-ui,sans-serif;border:0;border-radius:10px;padding:9px 14px;
background:rgba(128,128,128,.22);color:inherit}button.on,button.pri{background:#4b76ff;color:#fff}
.card{background:#1b1b21;border-radius:12px;padding:10px 12px;margin:8px 0;font:15px/1.45 system-ui,sans-serif}
.card q{display:block;opacity:.75;font-style:italic;margin-bottom:4px}
.sheet{position:fixed;left:0;right:0;bottom:0;background:#1b1b21;padding:14px 16px 18px;box-shadow:0 -6px 24px rgba(0,0,0,.4);
font:15px system-ui,sans-serif;display:none}.sheet.on{display:block}
.sheet textarea{width:100%;min-height:90px;font:16px system-ui,sans-serif;border-radius:10px;border:1px solid rgba(128,128,128,.4);
background:transparent;color:inherit;padding:8px}.sheet select{font:16px system-ui,sans-serif;padding:6px;border-radius:8px}
.sheet .q{opacity:.75;font-style:italic;max-height:4.5em;overflow:hidden;margin-bottom:8px}.msg{font:14px system-ui,sans-serif;min-height:1.2em}
"""

JS = r"""(function(){"use strict";
const B=document.body,b=+B.dataset.b,n=+B.dataset.n,hash=B.dataset.hash||"";
function post(url,data){return fetch(url,{method:"POST",credentials:"same-origin",headers:{"Content-Type":"application/json","X-OA":"1"},body:JSON.stringify(data),keepalive:true})
 .then(r=>r.json().catch(()=>({error:"Bad answer ("+r.status+")"})),()=>({error:"Not connected"}))}
if(!B.dataset.n)return;
const msg=t=>{const m=document.getElementById("msg");if(m)m.textContent=t};
/* remembered position */
const pos=parseFloat(B.dataset.pos||"0");
window.addEventListener("load",()=>{if(pos>0&&pos<0.995){const h=document.documentElement.scrollHeight-innerHeight;if(h>0)scrollTo(0,pos*h)}});
let tm=0,last=-1;const frac=()=>{const h=document.documentElement.scrollHeight-innerHeight;return h>0?Math.max(0,Math.min(1,scrollY/h)):1};
function save(){const f=Math.round(frac()*1000)/1000;if(Math.abs(f-last)<0.002)return;last=f;post("/api/pos",{b,n,frac:f})}
addEventListener("scroll",()=>{clearTimeout(tm);tm=setTimeout(save,1500)},{passive:true});
addEventListener("pagehide",save);
/* reactions */
document.querySelectorAll("[data-r]").forEach(x=>x.addEventListener("click",async()=>{const on=x.classList.contains("on");
 const r=await post("/api/react",{b,n,r:on?"":x.dataset.r});if(r.error){msg(r.error);return}
 document.querySelectorAll("[data-r]").forEach(y=>y.classList.toggle("on",!on&&y===x));msg(on?"Reaction removed":"Saved")}));
/* notes: tap a paragraph (or select words in it) */
const sheet=document.getElementById("sheet"),q=document.getElementById("nq"),ta=document.getElementById("nt"),kd=document.getElementById("nk");let cur=null,quote="";
document.querySelectorAll("p.para").forEach(p=>p.addEventListener("click",()=>{const s=String(getSelection()||"").trim();
 document.querySelectorAll("p.para.sel").forEach(x=>x.classList.remove("sel"));cur=p;p.classList.add("sel");
 quote=s&&p.textContent.includes(s)?s:"";q.textContent=quote||p.textContent;sheet.classList.add("on");msg("")}));
document.getElementById("ncancel").addEventListener("click",()=>{sheet.classList.remove("on");if(cur)cur.classList.remove("sel");cur=null});
document.getElementById("nsave").addEventListener("click",async()=>{if(!cur)return;const r=await post("/api/note",{b,n,p:+cur.dataset.i,quote,kind:kd.value,text:ta.value,hash});
 if(r.error){msg(r.error);return}const box=document.getElementById("notes"),c=document.createElement("div");c.className="card";
 const qq=document.createElement("q");qq.textContent=r.quote||"";const t=document.createElement("div");t.textContent=(r.kind||"")+": "+(r.text||"");c.append(qq,t);box.prepend(c);
 const e=document.getElementById("nonotes");if(e)e.remove();ta.value="";sheet.classList.remove("on");cur.classList.remove("sel");cur=null;msg("Note saved. It is on the PC too.")});
})();"""


def _page(title: str, inner: str, back: str = "", data: dict | None = None) -> str:
    attrs = "".join(f' data-{k}="{esc(v)}"' for k, v in (data or {}).items())
    nav = f'<a href="{esc(back)}">&larr; Back</a>' if back else ""
    return (f'<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" '
            f'content="width=device-width,initial-scale=1"><meta name="referrer" content="no-referrer">'
            f'<title>{esc(title)}</title><link rel="stylesheet" href="/s/app.css"></head><body{attrs}>'
            f'<header>{nav}<span>Keystone</span></header><main>{inner}</main>'
            f'<script src="/s/app.js"></script></body></html>')


# ---- the server --------------------------------------------------------------------------------------------------
class PhoneServer:
    def __init__(self, api, host: str, port: int | None = None, idle: float = IDLE, rate: int = RATE):
        from ..app import find_books
        self.api = api
        self.token = secrets.token_urlsafe(16)          # 128 random bits
        self.books = [(b["path"], b["label"]) for b in find_books()]
        self.idle = float(idle)
        self.rate = int(rate)
        self.started = time.time()
        self.last = time.monotonic()
        self.devices: dict[str, dict] = {}
        self.hits: dict[str, deque] = {}
        self.reason = ""
        self._stop = threading.Event()
        self._lock = threading.Lock()
        last_err = None
        for p in ([port] if port is not None else list(PORTS) + [0]):
            try:
                self.httpd = _Server((host, p), _Handler)
                break
            except OSError as exc:
                last_err = exc
        else:
            raise OSError(f"no free port: {last_err}")
        self.httpd.phone = self
        self.host, self.port = self.httpd.server_address[:2]
        self.hostport = f"{self.host}:{self.port}"
        self.origin = f"http://{self.hostport}"
        self._t = threading.Thread(target=self.httpd.serve_forever, kwargs={"poll_interval": 0.25},
                                   name="overarch-phone", daemon=True)
        self._t.start()
        self._w = threading.Thread(target=self._watch, name="overarch-phone-idle", daemon=True)
        self._w.start()

    @property
    def url(self) -> str:
        return f"{self.origin}/?t={self.token}"

    def touch(self, ip: str, agent: str) -> None:
        with self._lock:
            self.last = time.monotonic()
            self.devices[ip] = {"ip": ip, "seen": time.time(), "agent": agent[:120]}

    def allow(self, ip: str) -> bool:
        now = time.monotonic()
        with self._lock:
            q = self.hits.setdefault(ip, deque())
            while q and now - q[0] > 60:
                q.popleft()
            if len(q) >= self.rate:
                return False
            q.append(now)
            return True

    def _watch(self) -> None:
        step = max(0.05, min(15.0, self.idle / 4))
        while not self._stop.wait(step):
            with self._lock:
                quiet = time.monotonic() - self.last
            if quiet >= self.idle:
                stop(f"stopped after {int(self.idle // 60) or 1} idle minutes" if self.idle >= 60 else "stopped when idle",
                     server=self)
                return

    def shutdown(self, reason: str) -> None:
        if self._stop.is_set():
            return
        self.reason = reason
        self._stop.set()
        try:
            self.httpd.shutdown()
        except Exception:
            _log()
        try:
            self.httpd.server_close()
        except Exception:
            _log()

    def status(self) -> dict:
        now = time.time()
        with self._lock:
            devs = [{"ip": d["ip"], "ago": int(now - d["seen"]), "agent": d["agent"]} for d in self.devices.values()]
            quiet = time.monotonic() - self.last
        devs.sort(key=lambda d: d["ago"])
        return {"on": True, "url": self.url, "address": self.origin, "host": self.host, "port": self.port,
                "started": time.strftime("%H:%M", time.localtime(self.started)), "devices": devs,
                "connected": any(d["ago"] <= 90 for d in devs), "idle_left": max(0, int(self.idle - quiet)),
                "qr": qr_svg(self.url)}


class _Server(ThreadingHTTPServer):
    daemon_threads = True
    allow_reuse_address = False
    request_queue_size = 16


class _Handler(BaseHTTPRequestHandler):
    server_version = "Keystone"
    sys_version = ""
    protocol_version = "HTTP/1.0"
    timeout = 20

    def log_message(self, *a):  # no console noise; nothing is logged with the token
        pass

    @property
    def ph(self) -> PhoneServer:
        return self.server.phone

    # -- responses --
    def _send(self, code: int, body: str | bytes, ctype: str = "text/html; charset=utf-8", extra: dict | None = None):
        data = body.encode("utf-8") if isinstance(body, str) else body
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Content-Security-Policy", CSP)
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("X-Frame-Options", "DENY")
        self.send_header("Referrer-Policy", "no-referrer")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Cross-Origin-Resource-Policy", "same-origin")
        for k, v in (extra or {}).items():
            self.send_header(k, v)
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(data)

    def _json(self, code: int, obj: dict):
        self._send(code, json.dumps(obj, ensure_ascii=False), "application/json; charset=utf-8")

    def _fail(self, code: int, text: str):
        if self.command == "POST":
            self._json(code, {"error": text})
        else:
            self._send(code, _page("Keystone", f"<h1>{esc(text)}</h1>"), extra=None)

    # -- checks shared by every request --
    def _gate(self) -> bool:
        ip = self.client_address[0]
        if not self.ph.allow(ip):
            self._fail(429, "Too many requests. Wait a minute.")
            return False
        host = (self.headers.get("Host") or "").strip().lower()
        ok = {self.ph.hostport.lower()} | ({self.ph.host.lower()} if self.ph.port == 80 else set())
        if host not in ok:
            self._fail(421, "Wrong address.")
            return False
        return True

    def _authed(self) -> bool:
        raw = self.headers.get("Cookie") or ""
        try:
            c = cookies.SimpleCookie()
            c.load(raw)
            got = c[COOKIE].value if COOKIE in c else ""
        except cookies.CookieError:
            got = ""
        return bool(got) and hmac.compare_digest(got.encode(), self.ph.token.encode())

    # -- GET --
    def do_HEAD(self):
        self.do_GET()

    def do_GET(self):
        if not self._gate():
            return
        parts = urlsplit(self.path)
        path = parts.path
        if path == "/" and parts.query:
            t = (parse_qs(parts.query).get("t") or [""])[0]
            if t and hmac.compare_digest(t.encode(), self.ph.token.encode()):
                self.ph.touch(self.client_address[0], self.headers.get("User-Agent") or "")
                self._send(303, b"", "text/plain", {"Location": "/", "Set-Cookie":
                           f"{COOKIE}={self.ph.token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=43200"})
                return
            self._fail(403, "This link has expired. Scan the QR code on the PC again.")
            return
        if path == "/s/app.css":
            self._send(200, CSS, "text/css; charset=utf-8")
            return
        if path == "/s/app.js":
            self._send(200, JS, "text/javascript; charset=utf-8")
            return
        if not self._authed():
            self._fail(403, "Not signed in. Scan the QR code on the PC again.")
            return
        self.ph.touch(self.client_address[0], self.headers.get("User-Agent") or "")
        try:
            if path == "/":
                return self._send(200, self._home())
            m = re.fullmatch(r"/b/(\d{1,4})", path)
            if m:
                return self._send(200, self._book(int(m.group(1))))
            m = re.fullmatch(r"/b/(\d{1,4})/c/(\d{1,6})", path)
            if m:
                return self._send(200, self._chapter(int(m.group(1)), int(m.group(2))))
        except LookupError as exc:
            return self._fail(404, str(exc))
        except Exception:
            _log()
            return self._fail(500, "Something went wrong on the PC.")
        self._fail(404, "Not found.")

    def _bk(self, i: int) -> str:
        if not 0 <= i < len(self.ph.books):
            raise LookupError("No such book.")
        return self.ph.books[i][0]

    def _home(self) -> str:
        items = "".join(f'<li><a href="/b/{i}">{esc(label)}</a></li>' for i, (_, label) in enumerate(self.ph.books))
        return _page("Keystone", f"<h1>Your books</h1><ul class=\"list\">{items or '<li class=mute>No books.</li>'}</ul>")

    def _book(self, i: int) -> str:
        from . import Ctx
        path = self._bk(i)
        b = Ctx(self.ph.api).book(path)
        label = self.ph.books[i][1]
        cont = dispatch(self.ph.api, "reading.continue", {"book": path})
        top = ""
        if isinstance(cont.get("n"), int):
            top = f'<p><a href="/b/{i}/c/{cont["n"]}">Continue reading: chapter {cont["n"]}</a></p>'
        rows = []
        for n in b.chapter_numbers():
            info = b.chapter_info(n) or {}
            t = str((info.get("meta") or {}).get("title") or "")
            rows.append(f'<li><a href="/b/{i}/c/{n}">Chapter {n}{": " + esc(t) if t else ""}</a></li>')
        body = "".join(rows) or '<li class="mute">No chapters yet.</li>'
        return _page(label, f"<h1>{esc(label)}</h1>{top}<ul class=\"list\">{body}</ul>", back="/")

    def _chapter(self, i: int, n: int) -> str:
        path = self._bk(i)
        r = dispatch(self.ph.api, "reading.open", {"book": path, "n": n})
        if r.get("error"):
            raise LookupError("No such chapter.")
        body = r.get("body") or ""
        paras = "".join(f'<p class="para" data-i="{k}">{esc(t)}</p>' for k, (_, t) in enumerate(paragraphs(body)))
        cur = (r.get("reaction") or {}).get("r") if isinstance(r.get("reaction"), dict) else ""
        rx = "".join(f'<button data-r="{x}" class="{"on" if x == cur else ""}">{x.capitalize()}</button>' for x in _REACTIONS)
        notes = [x for x in (r.get("notes") or []) if isinstance(x, dict)]
        nh = "".join(f'<div class="card"><q>{esc(x.get("quote"))}</q><div>{esc(x.get("kind"))}: {esc(x.get("text"))}</div></div>'
                     for x in reversed(notes)) or '<p class="mute" id="nonotes">No notes yet. Tap a paragraph to add one.</p>'
        title = f"Chapter {n}" + (f": {r.get('title')}" if r.get("title") else "")
        nav = []
        from . import Ctx
        nums = Ctx(self.ph.api).book(path).chapter_numbers()
        prev = [c for c in nums if c < n]
        nxt = [c for c in nums if c > n]
        if prev:
            nav.append(f'<a href="/b/{i}/c/{prev[-1]}">&larr; Chapter {prev[-1]}</a>')
        if nxt:
            nav.append(f'<a href="/b/{i}/c/{nxt[0]}">Chapter {nxt[0]} &rarr;</a>')
        kinds = "".join(f'<option value="{k}">{k.capitalize()}</option>' for k in _KINDS)
        inner = (f'<h1>{esc(title)}</h1>{paras}<h2>How was it?</h2><div class="bar">{rx}</div><div class="msg" id="msg"></div>'
                 f'<div class="bar">{" ".join(nav)}</div><h2>Notes</h2><div id="notes">{nh}</div>'
                 f'<div class="sheet" id="sheet"><div class="q" id="nq"></div><select id="nk">{kinds}</select>'
                 f'<textarea id="nt" maxlength="4000" placeholder="Your note"></textarea><div class="bar">'
                 f'<button id="ncancel">Cancel</button><button class="pri" id="nsave">Save note</button></div></div>')
        return _page(title, inner, back=f"/b/{i}", data={"b": i, "n": n, "pos": r.get("pos") or 0, "hash": r.get("hash") or ""})

    # -- POST --
    def _body(self) -> tuple[int, bytes]:
        """The size the request names (-1: none) and its text. Read before anything is refused: closing a connection with
        unread text in it makes Windows throw the answer away now and then, and the phone sees a broken line instead."""
        try:
            size = int(self.headers.get("Content-Length") or "-1")
        except ValueError:
            size = -1
        if 0 <= size <= MAX_BODY:
            return size, self.rfile.read(size)
        self._drain()
        return size, b""

    def _drain(self) -> None:
        """Read and drop a text that will be refused, until it pauses for DRAIN_IDLE, or DRAIN_TIME or DRAIN_MAX is reached."""
        left, end = DRAIN_MAX, time.monotonic() + DRAIN_TIME
        self.connection.settimeout(DRAIN_IDLE)
        try:
            while left > 0 and time.monotonic() < end:
                got = self.rfile.read1(min(left, 65536))
                if not got:
                    return
                left -= len(got)
        except TimeoutError:  # no more is coming: the answer goes out now
            pass
        finally:
            self.connection.settimeout(self.timeout)

    def do_POST(self):
        size, body = self._body()
        if not self._gate():
            return
        origin = self.headers.get("Origin")
        if origin is not None and origin != self.ph.origin:
            return self._fail(403, "Cross-site request refused.")
        sfs = self.headers.get("Sec-Fetch-Site")
        if sfs is not None and sfs not in ("same-origin", "none"):
            return self._fail(403, "Cross-site request refused.")
        if self.headers.get("X-OA") != "1" or not (self.headers.get("Content-Type") or "").startswith("application/json"):
            return self._fail(403, "Refused.")
        if not self._authed():
            return self._fail(403, "Not signed in. Scan the QR code on the PC again.")
        if size < 0:
            return self._fail(411, "Length required.")
        if size > MAX_BODY:
            return self._fail(413, "Too much text.")
        try:
            data = json.loads(body.decode("utf-8"))
        except (ValueError, UnicodeDecodeError):
            return self._fail(400, "Bad request.")
        if not isinstance(data, dict):
            return self._fail(400, "Bad request.")
        self.ph.touch(self.client_address[0], self.headers.get("User-Agent") or "")
        path = urlsplit(self.path).path
        try:
            i, n = data.get("b"), data.get("n")
            if not isinstance(i, int) or isinstance(i, bool) or not isinstance(n, int) or isinstance(n, bool):
                return self._fail(400, "Bad request.")
            book = self._bk(i)
            if path == "/api/pos":
                f = data.get("frac")
                if not isinstance(f, (int, float)) or isinstance(f, bool):
                    return self._fail(400, "Bad request.")
                r = dispatch(self.ph.api, "reading.pos", {"book": book, "n": n, "frac": float(f)})
            elif path == "/api/react":
                rv = data.get("r") or ""
                if rv not in ("", *_REACTIONS):
                    return self._fail(400, "Unknown reaction.")
                r = dispatch(self.ph.api, "reading.react", {"book": book, "n": n, "r": rv})
            elif path == "/api/note":
                r = self._note(book, n, data)
            else:
                return self._fail(404, "Not found.")
        except LookupError as exc:
            return self._fail(404, str(exc))
        except Exception:
            _log()
            return self._fail(500, "Something went wrong on the PC.")
        if r.get("error"):
            return self._json(400, {"error": str(r["error"])})
        return self._json(200, r)

    def _note(self, book: str, n: int, data: dict) -> dict:
        k, kind = data.get("p"), data.get("kind") or "fix"
        text, quote = data.get("text") or "", data.get("quote") or ""
        if not isinstance(k, int) or isinstance(k, bool) or kind not in _KINDS or not isinstance(text, str) \
                or not isinstance(quote, str):
            return {"error": "Bad request."}
        r = dispatch(self.ph.api, "reading.open", {"book": book, "n": n})
        if r.get("error"):
            return {"error": "No such chapter."}
        if data.get("hash") and data.get("hash") != r.get("hash"):
            return {"error": "The chapter changed on the PC. Reload the page."}
        body = r.get("body") or ""
        ps = paragraphs(body)
        if not 0 <= k < len(ps):
            return {"error": "No such paragraph."}
        start, para = ps[k]
        quote = quote.strip()
        if quote and quote in para:
            s = start + para.index(quote)
            e = s + len(quote)
        else:
            s, e = start, start + len(para)
        q = body[s:e]
        out = dispatch(self.ph.api, "reading.note_add", {"book": book, "n": n, "start": _u16(body, s),
                                                          "end": _u16(body, e), "kind": kind, "text": text, "quote": q})
        if out.get("error"):
            return {"error": out["error"]}
        note = out.get("note") or {}
        return {"ok": True, "quote": note.get("quote", q), "kind": note.get("kind", kind), "text": note.get("text", text)}


# ---- QR ----------------------------------------------------------------------------------------------------------
def qr_svg(data: str) -> str:
    """An SVG QR code (dark modules on white, so phones can scan it in either theme)."""
    try:
        import qrcode
    except ImportError:
        return ""
    q = qrcode.QRCode(border=3, error_correction=qrcode.constants.ERROR_CORRECT_M)
    q.add_data(data)
    q.make(fit=True)
    m = q.get_matrix()
    size = len(m)
    d = "".join(f"M{x} {y}h1v1h-1z" for y, row in enumerate(m) for x, v in enumerate(row) if v)
    return (f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {size} {size}" shape-rendering="crispEdges" '
            f'role="img" aria-label="QR code for the phone link"><rect width="{size}" height="{size}" fill="#fff"/>'
            f'<path d="{d}" fill="#000"/></svg>')


# ---- start / stop ------------------------------------------------------------------------------------------------
def start_server(api, host: str, port: int | None = None, idle: float = IDLE, rate: int = RATE) -> PhoneServer:
    """Start (or restart, with a new token) the phone server on `host`. Tests pass 127.0.0.1 and port 0."""
    stop("restarted")
    srv = PhoneServer(api, host, port, idle, rate)
    with _LOCK:
        _STATE["server"] = srv
        _STATE["last_reason"] = ""
    _hook_close()
    return srv


def stop(reason: str = "stopped", server: PhoneServer | None = None) -> bool:
    """Stop the running server (or only `server`, if it is still the running one)."""
    with _LOCK:
        srv = _STATE["server"]
        if srv is None or (server is not None and srv is not server):
            if server is not None:
                server.shutdown(reason)
            return False
        srv.shutdown(reason)  # closed before anyone can see it as stopped
        _STATE["server"] = None
        _STATE["last_reason"] = reason
    return True


def running() -> PhoneServer | None:
    return _STATE["server"]


def app_closed(*_a):
    """The app's window is gone (app.py calls it), or Python ends."""
    stop("stopped when the app closed")


def _hook_close():
    if "atexit" not in _STATE["hooked"]:
        atexit.register(app_closed)
        _STATE["hooked"].add("atexit")


def _status() -> dict:
    srv = running()
    base = {"notice": NOTICE, "firewall": FIREWALL, "idle_minutes": int(IDLE // 60)}
    if srv is None:
        return {**base, "on": False, "last_reason": _STATE["last_reason"]}
    return {**base, **srv.status()}


@action("phone.status")
def status(ctx) -> dict:
    return {**_status(), "dry": ctx.dry}


@action("phone.start")
def start(ctx) -> dict:
    """Start phone access on this PC's home-network address (a click on the Phone page)."""
    if ctx.dry:
        return {**_status(), "dry": True, "error": "Phone access is not started in a test run."}
    ip = lan_ip()
    if not ip:
        return {**_status(), "error": "No home network found. Connect this PC to your Wi-Fi or home network first."}
    try:
        start_server(ctx.api, ip)
    except OSError:
        _log()
        return {**_status(), "error": "Phone access could not start on your home network. Check that this PC is connected "
                                      "to it, then try again. The details are in app.log."}
    return _status()


@action("phone.stop")
def stop_action(ctx) -> dict:
    stop("stopped")
    return _status()
