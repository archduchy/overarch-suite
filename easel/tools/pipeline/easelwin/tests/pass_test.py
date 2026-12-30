"""The server's pass: who has none, or a wrong one, gets nothing. No window, no browser. python -B pass_test.py"""
import http.client
import json
import os
import re
import sys
import tempfile
import threading
import time
from pathlib import Path

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parent.parent.parent))
import pixelhub as hub  # noqa: E402
import pixelmore_test  # noqa: E402

bad = []


def check(name, ok, more=""):
    print(("ok    " if ok else "FAIL  ") + name + (f"  {more}" if not ok else ""), flush=True)
    if not ok:
        bad.append(name)


def serve(root, secret):
    srv = hub.Server(("127.0.0.1", 0), hub.Handler)
    srv.ctx = {"root": root, "ignore": [], "app": True, "focus": lambda: True, **({"pass": secret} if secret else {})}
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    return srv, srv.server_address[1]


def ask(port, path, method="GET", **headers):
    c = http.client.HTTPConnection("127.0.0.1", port, timeout=20)
    head = {"X-Hub": "1", "Content-Type": "application/json", **{k.replace("_", "-"): v for k, v in headers.items()}}
    c.request(method, path, body=b"{}" if method == "POST" else None, headers=head)
    r = c.getresponse()
    body = r.read() if path != "/" or r.getheader("Content-Length") else r.read1()   # the first page stays open
    out = r.status, body.decode("utf-8", "replace"), dict(r.getheaders())
    c.close()
    return out


with tempfile.TemporaryDirectory(prefix="easel-pass-") as tmp:
    tmp = Path(tmp)
    os.environ["LOCALAPPDATA"] = str(tmp / "local")                 # never the person's own
    (tmp / "local").mkdir()
    root = tmp / "secret-folder"
    root.mkdir()
    pixelmore_test.make_project(root)
    said = []
    real_log = hub.log
    hub.log = lambda r, t: (said.append(t), real_log(r, t))
    srv, port = serve(root, None)
    P = hub.pass_new(port)
    srv.ctx["pass"] = P
    s = json.loads(ask(port, "/api/state", X_Hub_Pass=P)[1])
    pic, other = s["animations"][0]["id"], s["animations"][1]["id"]
    v = f"{port}"
    wrong = {"none": {}, "a wrong one": {"X_Hub_Pass": P[:-1] + ("A" if P[-1] != "A" else "B")}, "an empty one": {"X_Hub_Pass": ""},
             "a wrong cookie": {"Cookie": "easel=nothing; x=1"}, "the start of the right one": {"X_Hub_Pass": P[:20]}, "odd letters": {"Cookie": "easel=\u00e4\u00f6"}}
    calls = [("GET", "/api/state"), ("GET", f"/f/{pic}"), ("GET", f"/strip/{pic}?w=8&h=8"), ("GET", f"/durs/{pic}"), ("GET", "/nothing")]
    calls += [("POST", x) for x in ("/api/enter", "/api/ping", "/api/bye", "/api/scan", "/api/focus", "/api/note", "/api/settings.get", "/api/settings.set", "/api/beta.open",
                                    "/api/history.restore", "/api/more/mark", "/api/more/drop", "/api/more/copy-text", "/api/copy")]
    files = lambda: {str(p): p.stat().st_mtime_ns for p in root.rglob("*") if p.is_file() and p.name != "app.log"}
    was, ping = files(), dict(hub.PING)
    for name, head in wrong.items():
        got = {f"{m} {p}": ask(port, p, m, **head) for m, p in calls}
        check(f"with {name}: every call is refused", all(g[0] == 403 and json.loads(g[1]) == {"error": "no pass"} and "Set-Cookie" not in g[2] for g in got.values()),
              {k: g[:2] for k, g in got.items() if g[0] != 403})
        hello = json.loads(ask(port, "/api/hello", **head)[1])
        check(f"with {name}: only that this is Easel, not where", hello == {"hub": "pixelhub"}, hello)
        page = ask(port, "/", **head)
        check(f"with {name}: the page holds nothing of the project and no pass", page[0] == 200 and len(page[1]) < 2000 and "page_pass" in page[1]
              and P not in page[1] and "secret-folder" not in page[1] and "wave" not in page[1], page[1][:300])
    check("nothing was changed by them", files() == was and hub.PING == ping, [hub.PING, ping])
    enter = ask(port, "/api/enter", "POST", X_Hub_Pass=P)
    cookie = enter[2].get("Set-Cookie", "")
    check("the right one gives the page its cookie", enter[0] == 200 and cookie == f"easel={P}; Path=/; HttpOnly; SameSite=Strict")
    for name, head in {"the pass": {"X_Hub_Pass": P}, "the cookie": {"Cookie": f"a=b; easel={P}"}}.items():
        check(f"with {name}: the page, the state, a picture", len(ask(port, "/", **head)[1]) > 50000 and ask(port, "/api/state", **head)[0] == 200 and ask(port, f"/f/{pic}", **head)[0] == 200)
        hello = json.loads(ask(port, "/api/hello", **head)[1])
        check(f"with {name}: hello says where, for a second start", Path(hello["root"]) == root and hello["window"] is True, hello)
    check("the pass does not make up for a strange web page", ask(port, "/api/state", X_Hub_Pass=P, Origin="https://example.com")[0] == 403
          and ask(port, "/api/state", X_Hub_Pass=P, Host=f"example.com:{port}")[0] == 403)
    key = hub.outside(f"http://127.0.0.1:{port}/f/{pic}?v=1").split(str(port), 1)[1]
    check("a picture's own key opens that picture", ask(port, key)[0] == 200 and P not in key, ask(port, key)[:1])
    check("and no other one, and nothing else", ask(port, key.replace(pic, other))[0] == 403 and ask(port, "/api/state?" + key.split("?")[1])[0] == 403
          and ask(port, f"/strip/{pic}?w=8&h=8&" + key.split("?")[1])[0] == 403)
    check("the pass itself is no key", ask(port, f"/f/{pic}?k={P}")[0] == 403)
    # the second start
    check("a second start finds the pass", hub.pass_read(port) == P and hub._get(port, "/api/hello").get("root") == str(root) and hub._get(port, "/api/focus", post=True) == {"ok": True, "window": True})
    check("it lies in the person's own folder, not in the project", tmp / "local" in hub.pass_file(port).parents)
    hub.pass_file(port).write_text("of another start")
    hub.pass_gone(port)
    check("the end of a start leaves another one's file alone", hub.pass_read(port) == "of another start")
    hub.pass_file(port).write_text(P)
    hub.pass_gone(port)
    check("and takes its own away", not hub.pass_file(port).exists())
    check("every start has a new one", hub.pass_new(port) != P and len(P) >= 40)
    log = root / ".pixelhub" / "app.log"
    check("never in the log", not any(P in t for t in said) and (not log.exists() or P not in log.read_text(encoding="utf-8")))
    src = Path(hub.__file__).read_text(encoding="utf-8")
    check("compared in constant time, and in one place", src.count("hmac.compare_digest(") == 1 and "def same(a, b)" in src
          and not re.search(r'(==|!=) *(PASS\["now"\]|ctx\["pass"\])', src) and "want ==" not in src[src.index("def _pass_ok"):src.index("def _gate")])
    # browser mode, as Overarch's check of a release starts it: no window, no pass
    srv2, port2 = serve(root, None)
    check("started by hand without a window: as before", "/*__" not in ask(port2, "/")[1] and len(ask(port2, "/")[1]) > 50000 and ask(port2, "/api/state")[0] == 200
          and ask(port2, "/api/state", Origin="https://example.com")[0] == 403)
    srv.shutdown(), srv2.shutdown()
    srv.server_close(), srv2.server_close()
    time.sleep(0.2)
print(f"{len(bad)} failed" if bad else "all ok")
sys.exit(1 if bad else 0)
