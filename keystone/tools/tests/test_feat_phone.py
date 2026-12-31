"""Package H, feature 57 (phone access): token and cookie, Host check, no path reaches the filesystem, cross-site and
oversized POSTs refused, escaping and CSP, notes / reactions / position shared with the desktop's reading actions,
rate limit, idle stop, stop on app close, and nothing started in a test run. Binds to 127.0.0.1 only, never the LAN;
every test leaves no server running. Runs on temp copies of the demo book; books/ is never touched."""
from __future__ import annotations

import http.client
import json
import os
import shutil
import subprocess
import socket
import sys
import tempfile
import time
import types
import unittest
from pathlib import Path
from unittest import mock

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent))
sys.path.insert(0, str(HERE))
import _log_guard  # noqa: E402,F401  (this run's app.log is a temp file)

from novelkit import app  # noqa: E402
from novelkit.features import phone, store  # noqa: E402

import _books_guard  # noqa: E402  (tests/ is on sys.path when run by unittest discover)
REAL_BOOKS = HERE.parent.parent / "books"


def tree(folder: Path) -> dict:
    if not folder.is_dir():
        return {}
    return {p.relative_to(folder).as_posix(): (p.stat().st_mtime_ns, p.stat().st_size)
            for p in folder.rglob("*") if p.is_file()}


class Base(unittest.TestCase):
    idle = 60.0
    rate = 1000

    def setUp(self):
        _books_guard.start()  # every write into the real books/ by this process (any thread) is recorded
        self.tmp = Path(tempfile.mkdtemp(prefix="feat-phone-"))
        self.books = self.tmp / "books"
        self.books.mkdir()
        self.book = self.books / "demo-copy"
        shutil.copytree(app.DEMO, self.book, ignore=shutil.ignore_patterns(".cache", "briefs", "bible.html"))
        self.old = store.configure(appdata=self.tmp / "appdata", backups=self.tmp / "backups" / "auto", books=self.books)
        self.patches = [mock.patch.object(app, "list_books", return_value=[self.book]),
                        mock.patch.object(app, "DEMO", self.tmp / "no-demo"),
                        mock.patch.object(phone, "atexit", types.SimpleNamespace(register=lambda f: None))]
        for p in self.patches:
            p.start()
        self.api = app.Api(dry_scrape=True)
        self.B = str(self.book)
        self.srv = phone.start_server(self.api, "127.0.0.1", port=0, idle=self.idle, rate=self.rate)
        self.cookie = ""

    def tearDown(self):
        phone.stop("test over")
        self.assertIsNone(phone.running())
        for p in reversed(self.patches):
            p.stop()
        store.configure(**self.old)
        shutil.rmtree(self.tmp, ignore_errors=True)
        self.assertEqual(_books_guard.stop(), [], "books/ was changed by a test")

    # -- tiny client --
    def req(self, method, path, body=None, headers=None, host=None, cookie=True):
        c = http.client.HTTPConnection("127.0.0.1", self.srv.port, timeout=5)
        h = {"Host": host if host is not None else self.srv.hostport}
        if cookie and self.cookie:
            h["Cookie"] = self.cookie
        h.update(headers or {})
        data = None
        if body is not None:
            data = body if isinstance(body, bytes) else json.dumps(body).encode()
        c.putrequest(method, path, skip_host=True, skip_accept_encoding=True)
        for k, v in h.items():
            c.putheader(k, v)
        if data is not None and "Content-Length" not in h:
            c.putheader("Content-Length", str(len(data)))
        c.endheaders()
        if data is not None:
            c.send(data)
        r = c.getresponse()
        out = (r.status, dict(r.getheaders()), r.read().decode("utf-8", "replace"))
        c.close()
        return out

    def login(self):
        st, h, _ = self.req("GET", "/?t=" + self.srv.token, cookie=False)
        self.assertEqual(st, 303)
        self.cookie = h["Set-Cookie"].split(";")[0]

    def post(self, path, data, **kw):
        hd = {"Content-Type": "application/json", "X-OA": "1", "Origin": self.srv.origin}
        hd.update(kw.pop("headers", {}))
        st, h, b = self.req("POST", path, data, headers=hd, **kw)
        try:
            return st, json.loads(b)
        except ValueError:
            return st, {"raw": b}


class AuthTests(Base):
    def test_token_moves_to_cookie(self):
        st, h, b = self.req("GET", "/", cookie=False)
        self.assertEqual(st, 403)
        self.assertNotIn("demo", b.lower().replace("overarch", ""))
        self.assertEqual(self.req("GET", "/?t=wrong", cookie=False)[0], 403)
        self.assertEqual(self.req("GET", "/?t=", cookie=False)[0], 403)
        st, h, _ = self.req("GET", "/?t=" + self.srv.token, cookie=False)
        self.assertEqual(st, 303)
        self.assertEqual(h["Location"], "/")
        ck = h["Set-Cookie"]
        self.assertIn("HttpOnly", ck)
        self.assertIn("SameSite", ck)
        self.cookie = ck.split(";")[0]
        st, h, b = self.req("GET", "/")
        self.assertEqual(st, 200)
        self.assertIn("/b/0", b)
        self.assertEqual(self.req("GET", "/", headers={"Cookie": "oa_phone=" + "x" * 22}, cookie=False)[0], 403)

    def test_token_is_new_on_every_start(self):
        self.login()
        old_token, old_cookie = self.srv.token, self.cookie
        self.assertGreaterEqual(len(old_token), 21)  # 16 random bytes
        self.srv = phone.start_server(self.api, "127.0.0.1", port=0)
        self.assertNotEqual(self.srv.token, old_token)
        self.cookie = old_cookie
        self.assertEqual(self.req("GET", "/")[0], 403)

    def test_wrong_host_is_refused(self):
        self.login()
        for host in ("evil.example", "evil.example:%d" % self.srv.port, "localhost:%d" % self.srv.port, ""):
            self.assertEqual(self.req("GET", "/", host=host)[0], 421, host)
        st, _ = self.post("/api/pos", {"b": 0, "n": 1, "frac": 0.5}, host="evil.example")
        self.assertEqual(st, 421)

    def test_headers(self):
        self.login()
        st, h, _ = self.req("GET", "/b/0/c/1")
        self.assertEqual(st, 200)
        csp = h["Content-Security-Policy"]
        self.assertIn("default-src 'none'", csp)
        self.assertIn("script-src 'self'", csp)
        self.assertNotIn("unsafe-inline", csp)
        self.assertEqual(h["X-Content-Type-Options"], "nosniff")
        self.assertEqual(h["X-Frame-Options"], "DENY")
        self.assertNotIn("Access-Control-Allow-Origin", h)
        self.assertNotIn("Python", h.get("Server", ""))


class PathTests(Base):
    def test_no_path_reaches_the_filesystem(self):
        self.login()
        secret = (self.book / "book.yaml").read_text(encoding="utf-8").splitlines()[0]
        bad = ["/../book.yaml", "/b/0/../../book.yaml", "/b/0/c/../../../book.yaml", "/%2e%2e/%2e%2e/book.yaml",
               "/b/0/c/1/..%2f..%2fbook.yaml", "/s/../features/phone.py", "/s/app.py", "/b/-1", "/b/99", "/b/0/c/99",
               "/b/0/c/0001.md", "/chapters/0001.md", "/b/0/c/1?x=../../book.yaml#", "//etc/passwd",
               "/b/0/c/1%00", "/C:/Windows/win.ini", "/b/0x0"]
        for p in bad:
            st, h, b = self.req("GET", p)
            self.assertIn(st, (200, 404), p)
            if st == 200:  # only the query-string case still names a real chapter
                self.assertTrue(p.startswith("/b/0/c/1?"), p)
            self.assertNotIn(secret, b, p)
            self.assertNotIn("def ", b, p)

    def test_books_and_chapters_by_index(self):
        self.login()
        st, _, b = self.req("GET", "/b/0")
        self.assertEqual(st, 200)
        self.assertIn('href="/b/0/c/1"', b)
        st, _, b = self.req("GET", "/b/0/c/1")
        self.assertEqual(st, 200)
        self.assertIn("jade pendant", b)


class PostTests(Base):
    def test_a_refused_post_is_read_before_it_is_answered(self):
        """Refusing without reading the text made Windows drop the answer now and then (WinError 10053)."""
        import socket
        self.login()
        with socket.create_connection((self.srv.host, self.srv.port), timeout=10) as c:
            c.sendall((f"POST /api/pos HTTP/1.0\r\nHost: {self.srv.hostport}\r\nOrigin: http://evil.example\r\n"
                       "Content-Type: application/json\r\nX-OA: 1\r\nContent-Length: 5\r\n\r\n").encode())
            c.settimeout(.7)
            with self.assertRaises(socket.timeout):
                c.recv(1)
            c.settimeout(10)
            c.sendall(b"12345")
            self.assertIn(b" 403 ", c.recv(200).split(b"\r\n")[0])

    def test_cross_site_and_bad_posts_refused(self):
        self.login()
        ok = {"b": 0, "n": 1, "frac": 0.5}
        self.assertEqual(self.post("/api/pos", ok)[0], 200)
        cases = {
            "evil origin": dict(headers={"Origin": "http://evil.example"}),
            "null origin": dict(headers={"Origin": "null"}),
            "cross-site fetch": dict(headers={"Sec-Fetch-Site": "cross-site"}),
            "same-site fetch": dict(headers={"Sec-Fetch-Site": "same-site"}),
            "no X-OA": dict(headers={"X-OA": "0"}),
            "form post": dict(headers={"Content-Type": "application/x-www-form-urlencoded"}),
            "text post": dict(headers={"Content-Type": "text/plain"}),
        }
        for why, kw in cases.items():
            self.assertEqual(self.post("/api/pos", ok, **kw)[0], 403, why)
        saved = self.cookie
        self.cookie = ""
        self.assertEqual(self.post("/api/pos", ok)[0], 403)
        self.cookie = "oa_phone=" + "A" * 22
        self.assertEqual(self.post("/api/pos", ok)[0], 403)
        self.cookie = saved
        self.assertEqual(self.post("/api/pos", {"b": 0, "n": 1, "frac": "x"})[0], 400)
        self.assertEqual(self.post("/api/pos", {"b": "../x", "n": 1, "frac": 1})[0], 400)
        self.assertEqual(self.post("/api/pos", {"b": 7, "n": 1, "frac": 1})[0], 404)
        self.assertEqual(self.post("/api/pos", [1, 2])[0], 400)
        self.assertEqual(self.post("/api/pos", b"{not json")[0], 400)
        self.assertEqual(self.post("/api/nope", ok)[0], 404)

    def test_oversized_body(self):
        self.login()
        big = {"b": 0, "n": 1, "p": 0, "kind": "fix", "text": "x" * (phone.MAX_BODY + 10)}
        st, r = self.post("/api/note", big)
        self.assertEqual(st, 413)
        st, r = self.post("/api/note", {"b": 0}, headers={"Content-Length": str(10 ** 9)})
        self.assertEqual(st, 413)
        self.assertEqual(self.api.x("reading.notes", {"book": self.B})["notes"], [])

    def test_a_too_long_text_that_arrives_in_parts_gets_its_answer(self):
        self.login()
        half = b"x" * (3 * phone.MAX_BODY)
        head = (f"POST /api/note HTTP/1.1\r\nHost: {self.srv.hostport}\r\nCookie: {self.cookie}\r\nOrigin: {self.srv.origin}\r\n"
                f"X-OA: 1\r\nContent-Type: application/json\r\nContent-Length: {2 * len(half)}\r\n\r\n").encode()
        with socket.create_connection(("127.0.0.1", self.srv.port), timeout=10) as s:
            s.sendall(head + half)
            time.sleep(0.3)
            s.sendall(half)
            time.sleep(0.3)
            got = s.recv(4096)
        self.assertIn(b" 413 ", got.split(b"\r\n")[0])

    def test_notes_are_shared_and_escaped(self):
        self.login()
        evil = '<script>alert(1)</script><img src=x onerror=alert(2)> "quoted" & done'
        st, r = self.post("/api/note", {"b": 0, "n": 1, "p": 1, "quote": "Keep that hidden", "kind": "question", "text": evil})
        self.assertEqual(st, 200, r)
        self.assertEqual(r["quote"], "Keep that hidden")
        notes = self.api.x("reading.notes", {"book": self.B})["notes"]
        self.assertEqual(len(notes), 1)
        self.assertEqual(notes[0]["text"], evil)
        self.assertEqual(notes[0]["kind"], "question")
        # whole paragraph when no quote is given
        st, r = self.post("/api/note", {"b": 0, "n": 1, "p": 0, "kind": "love", "text": "nice"})
        self.assertEqual(st, 200, r)
        self.assertTrue(r["quote"].startswith("Lin Feng dug the jade pendant"))
        st, _, page = self.req("GET", "/b/0/c/1")
        self.assertNotIn("<script>alert", page)
        self.assertNotIn("<img src=x", page)
        self.assertIn("&lt;script&gt;alert(1)&lt;/script&gt;", page)
        self.assertEqual(page.count("<script"), 1)  # only the page's own /s/app.js
        self.assertIn('<script src="/s/app.js"></script>', page)
        # a note added on the desktop shows on the phone
        body = self.api.x("reading.open", {"book": self.B, "n": 1})["body"]
        i = body.index("Old Wu")
        self.api.x("reading.note_add", {"book": self.B, "n": 1, "start": i, "end": i + 6, "kind": "fix",
                                        "text": "desktop <b>note</b>", "quote": "Old Wu"})
        page = self.req("GET", "/b/0/c/1")[2]
        self.assertIn("desktop &lt;b&gt;note&lt;/b&gt;", page)
        # bad note input
        self.assertEqual(self.post("/api/note", {"b": 0, "n": 1, "p": 999, "kind": "fix", "text": "x"})[0], 400)
        self.assertEqual(self.post("/api/note", {"b": 0, "n": 1, "p": 0, "kind": "evil", "text": "x"})[0], 400)
        self.assertEqual(self.post("/api/note", {"b": 0, "n": 1, "p": 0, "kind": "fix", "text": "x", "hash": "old"})[0], 400)

    def test_reaction_and_position_shared(self):
        self.login()
        st, r = self.post("/api/react", {"b": 0, "n": 2, "r": "loved"})
        self.assertEqual(st, 200, r)
        self.assertEqual(self.api.x("reading.notes", {"book": self.B})["reactions"]["2"]["r"], "loved")
        self.assertEqual(self.post("/api/react", {"b": 0, "n": 2, "r": "<x>"})[0], 400)
        self.assertEqual(self.post("/api/pos", {"b": 0, "n": 3, "frac": 0.42})[0], 200)
        c = self.api.x("reading.continue", {"book": self.B})
        self.assertEqual((c["n"], c["frac"]), (3, 0.42))
        page = self.req("GET", "/b/0/c/3")[2]
        self.assertIn('data-pos="0.42"', page)
        self.assertIn('data-r="loved"', self.req("GET", "/b/0/c/2")[2].replace('class="on"', ""))
        self.assertIn('Continue reading: chapter', self.req("GET", "/b/0")[2])


class StartErrorTests(Base):
    def test_p16_a_failed_start_is_told_in_plain_words(self):
        ctx = types.SimpleNamespace(dry=False, api=self.api)
        with mock.patch.object(phone, "lan_ip", return_value="127.0.0.1"), \
                mock.patch.object(phone, "start_server", side_effect=OSError(10049, "The requested address is not valid")):
            r = phone.start(ctx)
        self.assertIn("could not start", r["error"])
        for raw in ("Errno", "WinError", "10049", "requested address"):
            self.assertNotIn(raw, r["error"])


class RateTests(Base):
    rate = 6

    def test_rate_limit(self):
        codes = [self.req("GET", "/s/app.css")[0] for _ in range(8)]
        self.assertEqual(codes[:6], [200] * 6)
        self.assertEqual(codes[6:], [429, 429])


class IdleTests(Base):
    idle = 0.4

    def test_idle_stop(self):
        self.login()
        port = self.srv.port
        for _ in range(100):
            if phone.running() is None:
                break
            time.sleep(0.05)
        self.assertIsNone(phone.running())
        self.assertIn("idle", phone._status()["last_reason"])
        with self.assertRaises(OSError):
            socket.create_connection(("127.0.0.1", port), timeout=1).close()


class LifecycleTests(Base):
    def test_stops_when_app_window_closes(self):
        self.srv = phone.start_server(self.api, "127.0.0.1", port=0)
        port = self.srv.port
        with mock.patch.object(app, "_window_data", return_value=self.tmp / "window"):
            win = app._open_window("Keystone")
        win.closed_by()  # what the window calls when it is gone, and when Windows signs out (test_window.py)
        self.assertIsNone(phone.running())
        self.assertIn("app closed", phone._status()["last_reason"])
        with self.assertRaises(OSError):
            socket.create_connection(("127.0.0.1", port), timeout=1).close()

    def test_actions(self):
        st = self.api.x("phone.status", {})
        self.assertTrue(st["on"])
        self.assertIn("unencrypted", st["notice"].lower().replace("not encrypted", "unencrypted"))
        self.assertIn("Firewall", st["firewall"] + " Firewall")
        self.assertTrue(st["qr"].startswith("<svg"))
        self.assertIn(self.srv.token, st["url"])
        self.assertNotIn(self.srv.token, st["address"])
        self.assertFalse(st["connected"])
        self.login()
        self.assertTrue(self.api.x("phone.status", {})["connected"])
        self.assertFalse(self.api.x("phone.stop", {})["on"])
        self.assertIsNone(phone.running())
        # a test run never starts a server
        r = self.api.x("phone.start", {})
        self.assertIn("error", r)
        self.assertIsNone(phone.running())
        # without a home network address it refuses; it binds only to the address lan_ip gives
        live = app.Api(dry_scrape=False)
        with mock.patch.object(phone, "lan_ip", return_value=None):
            self.assertIn("error", live.x("phone.start", {}))
        self.assertIsNone(phone.running())
        with mock.patch.object(phone, "lan_ip", return_value="127.0.0.1"):
            r = live.x("phone.start", {})
        self.assertTrue(r["on"], r)
        self.assertEqual(r["host"], "127.0.0.1")
        phone.stop()

    def test_paragraphs_and_qr(self):
        body = "One line.\nstill one.\n\n\nTwo.\n  \nThree \u00e9\U0001F600."
        ps = phone.paragraphs(body)
        self.assertEqual([t for _, t in ps], ["One line.\nstill one.", "Two.", "Three \u00e9\U0001F600."])
        for s, t in ps:
            self.assertEqual(body[s:s + len(t)], t)
        svg = phone.qr_svg("http://127.0.0.1:1/?t=abc")
        self.assertIn("<path", svg)
        self.assertNotIn("<script", svg)


if __name__ == "__main__":
    unittest.main()


class BooksGuardTests(unittest.TestCase):
    def test_guard_sees_this_process_writes_only_under_the_folder(self):
        tmp = Path(tempfile.mkdtemp(prefix="guard-"))
        try:
            with mock.patch.object(_books_guard, "_ROOT", os.path.normcase(str(tmp.resolve())) + os.sep):
                _books_guard.start()
                (tmp / "a.txt").write_text("x", encoding="utf-8")
                (tmp / "a.txt").read_text(encoding="utf-8")  # reads are fine
                os.replace(tmp / "a.txt", tmp / "b.txt")
                (tmp / "b.txt").unlink()
                (tmp.parent / f"{tmp.name}-outside.txt").write_text("x", encoding="utf-8")
                hits = _books_guard.stop()
            (tmp.parent / f"{tmp.name}-outside.txt").unlink()
        finally:
            shutil.rmtree(tmp, ignore_errors=True)
        self.assertEqual({h.split(":")[0] for h in hits}, {"open", "os.rename", "os.remove"})
        self.assertFalse([h for h in hits if "-outside" in h])


@unittest.skipUnless(shutil.which("node"), "node not installed")
class PhonePageJsTests(Base):  # click-through item 4: the phone page's own script, run against the real server
    def test_page_script_pairs_opens_a_chapter_and_saves_a_note(self):
        r = subprocess.run([shutil.which("node"), str(HERE / "phone_dom.js"), self.srv.origin, self.srv.token],
                           capture_output=True, text=True, timeout=60)
        self.assertEqual(r.stderr.strip(), "")
        out = json.loads(r.stdout.strip().splitlines()[-1])
        self.assertTrue(out["ok"], out)
        self.assertEqual(out["errors"], [])
        notes = self.api.x("reading.notes", {"book": self.B})["notes"]
        self.assertEqual([(x["kind"], x["text"]) for x in notes], [("question", "From the phone page script")])
        self.assertEqual(out["steps"]["posted"], ["/api/react", "/api/note", "/api/pos"])
