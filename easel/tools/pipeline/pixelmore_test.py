#!/usr/bin/env python3
"""Checks of Easel's features in pixelmore, pixelreview and pixelextra, one or more per feature.

    python pixelmore_test.py                    every group, side by side, each on its own small made-up project
    python pixelmore_test.py review judge       only these
    python pixelmore_test.py --serve 9460 DIR [all|empty]   the made-up project in DIR, served until the process is stopped
                                                (for a look by eye; all: two characters and every kind of export, empty: no export)

The page runs in Chrome without a window (never on screen, no focus), the server in this process on ports 9450-9469.
Every group works on a temp folder that is deleted at the end; nothing of the real project is read or written.
Exit 0 when all pass. The clipboard is not touched: copying is replaced and recorded.
"""
import base64
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import threading
import time
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
CHROME = [p for p in (r"C:\Program Files\Google\Chrome\Application\chrome.exe",) if Path(p).is_file()]

LIB = r"""
const T={r:{},ok:(n,c,x)=>{T.r[n]=c?true:('FAILED'+(x===undefined?'':': '+(typeof x==='string'?x:JSON.stringify(x))))},wait:ms=>new Promise(r=>setTimeout(r,ms)),
 until:async(f,ms)=>{const e=performance.now()+(ms||8000);let v;while(!(v=await f())&&performance.now()<e)await T.wait(25);return v},
 key:(k,o)=>(document.activeElement||document.body).dispatchEvent(new KeyboardEvent('keydown',Object.assign({key:k,bubbles:true,cancelable:true},o||{}))),
 up:k=>document.body.dispatchEvent(new KeyboardEvent('keyup',{key:k,bubbles:true})),
 click:s=>{const e=typeof s==='string'?document.querySelector(s):s;if(!e)throw Error('nothing to click: '+s);e.click();return e},
 text:s=>{const e=document.querySelector(s);return e?e.textContent:''},
 btn:(root,t)=>[...(typeof root==='string'?document.querySelector(root):root).querySelectorAll('button')].find(b=>b.textContent.trim().startsWith(t)),
 file:async p=>(await(await fetch('/test/file?p='+encodeURIComponent(p))).json()),
 put:async(p,t)=>{await fetch('/test/put',{method:'POST',body:JSON.stringify({p,t})})},
 calls:async()=>(await(await fetch('/test/calls')).json()),
 rescan:async()=>{await refresh(true)},
 px:(x,y)=>{const c=RVE.main,d=c.getContext('2d').getImageData(x,y,1,1).data;return[...d]},
 anim:n=>MORE.all.find(a=>a.name===n),
 open:async(n,o)=>{rvOpen(T.anim(n),o);await T.until(()=>RW.A&&RW.A.m.name===n);await T.wait(60)}};
"""


KIND = {"always": "all", "pick": "all", "run": "all", "kinds": "all", "empty": "empty"}      # the groups that need another project
# what a group breaks on purpose must be in the app's log, once, and nothing else may be there
LOGGED = {g: [r"picture can't be read: .*torn\.webp: "] for g, k in KIND.items() if k == "all"}
LOGGED["look"] = [r"page: the times of wave: Error: not found "]


def make_project(root, kind=""):
    """Two characters' worth of nothing: a "wave" with two old rounds, a clean loop, a broken export, a request.
    kind "all": a second character too, tests, a video without frames, a torn file, builds that run and that failed."""
    from PIL import Image
    if kind == "empty":
        (root / "output").mkdir()
        return
    pal = [(20, 20, 30), (200, 60, 60), (60, 120, 200), (240, 220, 200)]

    def export(d, name, n, w=40, h=60, unit=(80, 80, 90), step=1, extra=None, dates=0, hold=()):
        d.mkdir(parents=True, exist_ok=True)
        fr, durs, k = [], [], 0
        for i in range(n):
            im = Image.new("RGBA", (w, h), (0, 0, 0, 0))
            if i not in hold:
                k = i
            x = 8 + (k if k <= n // 2 else n - k) * step
            im.paste((*pal[1], 255), (x, 20, x + 12, h - 4))
            im.paste((*pal[2], 255), (x + 3, 8, x + 9, 20))
            if extra:
                extra(im, i)
            fr.append(im)
            durs.append(unit[i % len(unit)])
        fr[0].save(d / f"{name}.webp", save_all=True, append_images=fr[1:], duration=durs, loop=0, lossless=True, exact=True)
        (d / f"{name}_sheet.json").write_text(json.dumps({"frame_w": w, "frame_h": h, "frames": n, "scale": 1, "duration_ms": durs, "palette": [list(p) for p in pal]}))
        if dates:
            for f in (d / f"{name}.webp", d / f"{name}_sheet.json"):
                os.utime(f, (dates, dates))
    out, t = root / "output", time.time()
    export(out / "wave-rig", "wave", 24, dates=t - 100)
    export(out / "wave-rig" / "prev", "wave", 24, step=2, dates=t - 9000)
    export(out / "wave-rig" / "prev2", "wave", 24, dates=t - 5000,
           extra=lambda im, i: im.paste((*pal[0], 255), (30, 2, 34, 6)) if i == 7 else None)
    export(out / "wave-rig" / "parts", "Arm", 24, dates=t - 100)
    export(out / "idle-rig", "idle", 12, dates=t - 300, hold=(3, 4, 5))

    def broken(im, i):
        if i == 5:
            im.putpixel((0, 30), (1, 2, 3, 255))
        if i == 6:
            im.putpixel((20, 30), (200, 60, 60, 120))
    export(out / "bad-rig", "bad", 10, unit=(40,), extra=broken, dates=t - 200)
    if kind == "all":
        import pixelhub
        pixelhub.CHARACTERS, pixelhub.CHARACTER = [("Second one", ["second-*"])], "First one"
        export(out / "second-walk", "walk", 16, dates=t - 150)
        export(out / "second-walk" / "prev", "walk", 16, step=2, dates=t - 6000)
        export(out / "second-run", "run", 8, dates=t - 400)
        export(out / "lab-hands", "hand-a", 8, dates=t - 700)
        export(out / "lab-hands", "hand-b", 8, dates=t - 700)
        export(out / "lab-hair", "hair", 8, dates=t - 800)
        (out / "second-run" / "parts").mkdir()
        subprocess.run([shutil.which("ffmpeg") or "ffmpeg", "-v", "error", "-f", "lavfi", "-i", "testsrc=s=40x60:d=1:r=12", "-pix_fmt", "yuv420p", str(out / "second-run" / "parts" / "Cape.mp4")], check=True)
        (out / "torn-rig").mkdir()
        (out / "torn-rig" / "torn.webp").write_bytes(b"not a picture")
        (root / ".pixelhub" / "builds").mkdir(parents=True)
        since = time.strftime("%Y-%m-%d %H:%M", time.localtime(t - 600))
        for n, st, tx in (("idle", "building", "frame 3 of 12"), ("bad", "failed", "the arm is missing"), ("jump", "building", "frame 1 of 20"), ("fall", "failed", "no drawing")):
            (root / ".pixelhub" / "builds" / f"{n}.json").write_text(json.dumps({"state": st, "anim": n, "since": since, "text": tx}))
    (root / "layers" / "shared").mkdir(parents=True)
    (root / "layers" / "shared" / "palette.json").write_text(json.dumps({"palette": [list(p) for p in pal]}))
    (root / "source" / "rejected").mkdir(parents=True)
    (root / "prompts" / "done").mkdir(parents=True)
    for i, n in enumerate(("ref-a.png", "ref-b.png")):
        Image.new("RGB", (60, 80), pal[i + 1]).save(root / "source" / n)
    Image.new("RGB", (60, 80), pal[1]).save(root / "source" / "wave-arm-1.png")
    for n in ("wave-arm-2-p31-hand-too-large.png", "wave-arm-2.png"):
        Image.new("RGB", (60, 80), pal[2]).save(root / "source" / "rejected" / n)
    f = "```"
    (root / "prompts" / "anim-wave.md").write_text(f"""# Wave
**Animation:** Wave

## 1. First arm
**Attach:** `source/ref-a.png`
{f}
NAME THIS SESSION: Wave 1 - first arm (wave-arm-1.png). That is only this chat's title: never draw it as text.
Draw the arm.
{f}
**Save as:** `wave-arm-1.png`

## 2. Second arm
**Priority:** needed now
**Blocks:** Wave round 8
**Attach:** `source/ref-a.png`, `source/ref-b.png`
{f}
NAME THIS SESSION: Wave 2 - second arm (wave-arm-2.png). That is only this chat's title: never draw it as text.
Draw the other arm.
{f}
**Save as:** `wave-arm-2.png`
**Retry:** The hand was too large. Keep the sleeve, make the hand as wide as the wrist.

## 3. Optional hand
**Priority:** optional
**Attach:** `source/ref-b.png`
{f}
Draw a hand.
{f}
**Save as:** `wave-hand.png`
""", encoding="utf-8")
    (out / "wave-rig" / "round.json").write_text(json.dumps({"changed": ["slower arm"], "answers": [], "inputs": ["source/ref-a.png"], "beats": [{"frame": 13, "name": "hand up"}]}))
    (out / "bad-rig" / "checks.json").write_text(json.dumps({"checks": [{"name": "feet still", "ok": True}, {"name": "no gaps", "ok": False, "text": "a gap", "frame": 6, "box": [0, 28, 4, 4]}]}))
    os.utime(root / "source" / "ref-a.png", (t + 50, t + 50))
    (root / "tools").mkdir(exist_ok=True)
    shutil.copy(HERE.parent / "checkcut.py", root / "tools" / "checkcut.py")
    (root / "scenes").mkdir()
    Image.new("RGB", (40, 30), (10, 90, 40)).save(root / "scenes" / "meadow.png")
    (root / "docs" / "motion-reference").mkdir(parents=True)
    Image.new("RGB", (40, 30), (90, 10, 40)).save(root / "docs" / "motion-reference" / "wave-sheet.png")
    (root / "backups" / "auto").mkdir(parents=True)
    import zipfile
    with zipfile.ZipFile(root / "backups" / "auto" / "day1.zip", "w") as z:
        z.writestr("tools/build.py", "print('old')")
        z.writestr("prompts/x.md", "old text")
    (root / "prompts" / "done" / "anim-old.md").write_text(f"## 1. Old card about sleeves\n**Attach:** none\n{f}\nold sleeves\n{f}\n**Save as:** `old.png`\n", encoding="utf-8")


def run(group, js, port, shots=None):
    """One group: its own process state is this module's hub, so groups run in child processes (see main)."""
    import pixelhub as hub
    calls = []
    hub.copy_files = lambda ps: calls.append(["files", [Path(p).name for p in ps]])
    hub.copy_text = lambda t: calls.append(["text", t])
    hub.copy_picture = lambda im: calls.append(["picture", im.width, im.height, base64.b64encode(im.convert("RGBA").tobytes()).decode()])
    hub.webbrowser = type("W", (), {"open": staticmethod(lambda u: calls.append(["open", u]))})
    import pixelextra
    pixelextra.subprocess = type("S", (), {"Popen": staticmethod(lambda c: calls.append(["run", c]))})
    tmp = Path(tempfile.mkdtemp(prefix="arthub-more-"))
    root, box = tmp / "project", {}
    try:
        root.mkdir()
        make_project(root, KIND.get(group, ""))
        page0 = hub.page
        hub.page = lambda: page0().replace("</body>", "<script>window.__errs=window.__errs||[];(()=>{if(window!==top)return;const __send=()=>fetch('/test/done',{method:'POST',body:JSON.stringify(T.r)});setTimeout(()=>{T.r['run']='FAILED: not finished after 45 s; last check: '+Object.keys(T.r).pop()+'; errors: '+__errs.join(' | ');__send()},45000);addEventListener('error',e=>__errs.push(e.message+' '+((e.error&&e.error.stack||'').match(/at (\\w+)/g)||[]).slice(0,4).join(' ')));addEventListener('unhandledrejection',e=>__errs.push('promise: '+(e.reason&&e.reason.message)+' '+((e.reason&&e.reason.stack||'').match(/at (\\w+)/g)||[]).slice(0,4).join(' ')));"
                                          + LIB + "(async()=>{try{await T.until(()=>last,20000);" + js + "}catch(e){T.r['run']='FAILED: '+e.message+' '+(e.stack||'').split('\\n').slice(1,5).join(' ')}T.ok('no page errors',!__errs.length,__errs);"
                                          "await fetch('/test/done',{method:'POST',body:JSON.stringify(T.r)})})()})()</script></body>", 1)

        class H(hub.Handler):
            def do_GET(self):
                p, _, q = self.path.partition("?")
                if p == "/test/file":
                    f = root / hub.urllib.parse.parse_qs(q)["p"][0]
                    for _ in range(20):               # another process is writing it
                        try:
                            f.is_file() and f.read_bytes()
                            break
                        except PermissionError:
                            time.sleep(0.05)
                    return self._send(200, {"text": f.read_text(encoding="utf-8", errors="replace") if f.is_file() and f.suffix != ".png" else "", "exists": f.exists(), "size": f.stat().st_size if f.is_file() else 0,
                                            "list": sorted(x.name for x in f.iterdir()) if f.is_dir() else []})
                if p == "/test/calls":
                    return self._send(200, calls)
                return super().do_GET()

            def do_POST(self):
                if self.path == "/test/render":      # a new render of idle, as a build would write it
                    from PIL import Image
                    f = root / "output" / "idle-rig" / "idle.webp"
                    fr = [Image.new("RGBA", (40, 60), (0, 0, 0, 0)) for _ in range(12)]
                    for i, im in enumerate(fr):
                        im.paste((200, 60, 60, 255), (6 + i, 20, 20, 56))
                    fr[0].save(f, save_all=True, append_images=fr[1:], duration=[80, 80, 90] * 4, loop=0, lossless=True, exact=True)
                    self.rfile.read(int(self.headers["Content-Length"]))
                    return self._send(200, {"ok": True})
                if self.path in ("/test/done", "/test/put"):
                    b = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
                    if self.path == "/test/put":
                        f = root / b["p"]
                        f.parent.mkdir(parents=True, exist_ok=True)
                        f.write_text(b["t"], encoding="utf-8")
                    else:
                        box["r"] = b
                    return self._send(200, {"ok": True})
                return super().do_POST()
        srv = hub.Server(("127.0.0.1", port), H)
        srv.ctx = {"root": root, "ignore": [], "app": True}
        threading.Thread(target=srv.serve_forever, daemon=True).start()
        prof = tmp / "chrome"
        args = [CHROME[0], "--headless=new", "--incognito", "--disable-sync", "--disable-default-apps", "--disable-gpu", "--no-first-run", "--no-default-browser-check", "--disable-extensions", "--mute-audio", "--window-size=1500,950", "--enable-logging=stderr",
                f"--user-data-dir={prof}"]
        log = open(tmp / "chrome.log", "wb")
        e = subprocess.Popen([*args, f"http://127.0.0.1:{port}/"], stdout=log, stderr=log)
        t0 = time.time()
        while "r" not in box and time.time() - t0 < 55:
            time.sleep(0.05)
        r = box.get("r") or {"run": "FAILED: no answer from the page in 55 s; " + " | ".join(x[-300:] for x in (tmp / "chrome.log").read_text(encoding="utf-8", errors="replace").splitlines() if "CONSOLE" in x)[:1500] + ((root / ".pixelhub" / "app.log").read_text(encoding="utf-8")[-800:] if (root / ".pixelhub" / "app.log").is_file() else "")}
        subprocess.run(["taskkill", "/PID", str(e.pid), "/T", "/F"], capture_output=True)      # only the browser started here
        srv.shutdown()
        srv.server_close()
        log.close()
        f = root / ".pixelhub" / "app.log"
        errs = [x for x in f.read_text(encoding="utf-8").splitlines() if x.startswith("---")] if f.is_file() else []
        for want in LOGGED.get(group, []):
            hit = next((x for x in errs if re.search(want, x)), None)
            r[f"in the log: {want}"] = hit is not None or "FAILED"
            if hit:
                errs.remove(hit)
        r["no server errors"] = True if not errs else "FAILED: " + "; ".join(errs[:4])
        return r
    finally:
        for _ in range(40):
            shutil.rmtree(tmp, ignore_errors=True)
            if not tmp.exists():
                break
            time.sleep(0.2)


def main():
    from pixelmore_tests_js import GROUPS
    a = sys.argv[1:]
    if a[:2] == ["--one", "server"]:
        import pixelmore_tests_js
        print("RESULT " + json.dumps(pixelmore_tests_js.server(make_project)))
        return 0
    if a[:2] == ["--one", "undo"]:
        import pixelmore_tests_js
        print("RESULT " + json.dumps(pixelmore_tests_js.undoing(make_project, HERE.parent / "checkcut.py")))
        return 0
    if a[:2] == ["--one", "drops"]:
        import pixelmore_tests_js
        print("RESULT " + json.dumps(pixelmore_tests_js.drops(make_project, HERE.parent / "checkcut.py")))
        return 0
    if a[:1] == ["--one"]:
        print("RESULT " + json.dumps(run(a[1], GROUPS[a[1]], int(a[2]))))
        return 0
    if a[:1] == ["--serve"]:
        import pixelhub as hub
        root = Path(a[2])
        if not root.exists():
            root.mkdir(parents=True)
            make_project(root, *a[3:4])
        elif a[3:4] == ["all"]:
            hub.CHARACTERS, hub.CHARACTER = [("Second one", ["second-*"])], "First one"
        hub.copy_files = hub.copy_text = hub.copy_picture = lambda x: None
        srv = hub.Server(("127.0.0.1", int(a[1])), hub.Handler)
        srv.ctx = {"root": root, "ignore": [], "app": True}
        srv.serve_forever()
    names, t0, bad, n = a or [*GROUPS, "server", "drops", "undo"], time.time(), 0, 0
    todo, live, port = list(names), {}, 9450
    while todo or live:
        while todo and len(live) < 3:                # three at a time
            g = todo.pop(0)
            said = tempfile.TemporaryFile("w+", encoding="utf-8", errors="replace")      # a file, not a pipe: a long result fills a pipe and the group never ends
            live[g] = subprocess.Popen([sys.executable, __file__, "--one", g, str(port)], stdout=said, stderr=subprocess.STDOUT)
            live[g].said = said
            port = 9450 + (port - 9449) % 20
        for g, p in list(live.items()):
            if p.poll() is None:
                continue
            p.said.seek(0)
            out = p.said.read()
            p.said.close()
            del live[g]
            line = next((x for x in out.splitlines() if x.startswith("RESULT ")), None)
            r = json.loads(line[7:]) if line else {"run": "FAILED: " + out[-1500:]}
            f = {k: v for k, v in r.items() if v is not True}
            n, bad = n + len(r), bad + len(f)
            print(f"{g}: {len(r) - len(f)} of {len(r)} passed" + "".join(f"\n  {k}: {v}" for k, v in f.items()), flush=True)
        time.sleep(0.05)
    print(f"{'PASSED' if not bad else 'FAILED'}: {n - bad} of {n} checks, {time.time() - t0:.0f} s")
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main())
