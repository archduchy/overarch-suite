"""Tries on Linux and Mac what the plan leaves open. Prints one RESULT line per question. Only GitHub's throw-away computers run it."""
import hashlib, json, os, platform, shutil, signal, socket, stat, struct, subprocess, sys, tarfile, tempfile, time, urllib.request
from pathlib import Path

MAC, HERE, HOME = sys.platform == "darwin", Path(__file__).resolve().parent, Path.home()
APPS = HOME / "Overarch apps"
GET = {
    "electron": ("https://github.com/electron/electron/releases/download/v45.7.0/electron-v45.7.0-" + ("darwin-arm64.zip" if MAC else "linux-x64.zip"),
                 "6ccded869a1211225ae94258a0988429fe02aedbdafd979e09fb91c9445a01b3" if MAC else "12d485d751fd7b301898d7186704f8826e639d9d246be12edc7f3bb0090e768d"),
    "node": ("https://nodejs.org/dist/v24.20.0/node-v24.20.0-" + ("darwin-arm64.tar.gz" if MAC else "linux-x64.tar.gz"),
             "40e5607e5ecb3db9192723776da2d75d966260fc74a7a9e731c1bd67dda96bc8" if MAC else "855d581f8a4eb1a8117e3426de25fe02770592febcfb31369aee1ffbfee9e8ec"),
    "python": ("https://github.com/astral-sh/python-build-standalone/releases/download/20261215/cpython-3.12.16%2B20261215-" + ("aarch64-apple-darwin" if MAC else "x86_64-unknown-linux-gnu") + "-install_only.tar.gz",
               "8f49cf65aeaf5f9e412ba809c8fd298bdd062e51995dcbe68fc566d70495ead4" if MAC else "bcf13b51a5db1de95ae4e72498c0d46f14dd79a7fee55b58cb7f4166687b9093"),
}


def result(name, value):
    print("RESULT", name, json.dumps(value), flush=True)


def sh(*a, limit=120, **k):
    r = subprocess.run([str(x) for x in a], capture_output=True, text=True, timeout=limit, **k)
    return r.returncode, (r.stdout + r.stderr).strip()


def attempt(name, f, *a):
    try:
        result(name, f(*a))
    except Exception as e:
        result(name, {"fault": f"{type(e).__name__}: {e}"[:600]})


def fetch(name):
    url, want = GET[name]
    to = Path(tempfile.gettempdir()) / (name + (".zip" if url.endswith(".zip") else ".tar.gz"))
    urllib.request.urlretrieve(url, to)
    got = hashlib.sha256(to.read_bytes()).hexdigest()
    if got != want:
        raise SystemExit(f"{name}: wrong checksum {got}")
    return to


def place():
    """Electron with the trial's page, in a folder with a space, as the suite has it."""
    rt = APPS / "Overarch/shell/runtime"
    rt.mkdir(parents=True)
    subprocess.run(["unzip", "-q", fetch("electron"), "-d", rt], check=True)
    shutil.copytree(HERE / "window", (rt / "Electron.app/Contents/Resources/app") if MAC else rt / "resources/app")
    return rt / ("Electron.app/Contents/MacOS/Electron" if MAC else "electron")


def peer(c):
    if MAC:
        return struct.unpack("i", c.getsockopt(0, 2, 4))[0]  # SOL_LOCAL, LOCAL_PEERPID
    return struct.unpack("3i", c.getsockopt(socket.SOL_SOCKET, socket.SO_PEERCRED, 12))[0]


class Window:
    def __init__(self, exe):
        self.dir = Path(tempfile.mkdtemp(prefix="ov-"))  # only for this user (0700)
        self.at = self.dir / "s"
        s = socket.socket(socket.AF_UNIX); s.bind(str(self.at)); s.listen(1); s.settimeout(40)
        self.log = open(self.dir / "log", "w+")
        self.p = subprocess.Popen([str(exe)], env={**os.environ, "TRIAL_SOCKET": str(self.at)}, stdout=self.log, stderr=self.log, start_new_session=True)
        end = time.time() + 40
        s.settimeout(1)
        while True:
            try:
                self.c, _ = s.accept(); break
            except TimeoutError:
                if self.p.poll() is not None or time.time() > end:
                    raise RuntimeError(f"no window, exit {self.p.poll()}: {self.said()}") from None
        self.peer = peer(self.c); self.c.settimeout(60); self.f = self.c.makefile("r", encoding="utf-8")

    def said(self):
        self.log.seek(0); t = self.log.read(); return " | ".join(x for x in t.splitlines() if "andbox" in x or "FATAL" in x)[:500] or t[-500:]

    def say(self, **o): self.c.sendall((json.dumps(o) + "\n").encode())

    def wait(self, ev):
        for l in self.f:
            m = json.loads(l)
            if m["ev"] == "ask": self.say(do="answer", value="blue")
            if m["ev"] == ev: return m
            if m["ev"] == "fault": raise RuntimeError(m["text"])
        raise RuntimeError(f"the line closed while waiting for {ev}; {self.said()}")

    def ask(self, do, **o): self.say(do=do, **o); return self.wait(do)

    def kill(self):
        if self.p.poll() is None: os.killpg(self.p.pid, signal.SIGKILL); self.p.wait()


def starts(exe):
    w = Window(exe)
    try:
        r = w.wait("ready"); o = {"switchedOff": r["switchedOff"], "sandboxed": r["sandboxed"]}
        if not MAC:
            st = Path(f"/proc/{r['page']}/status").read_text()
            o["seccomp"] = [l.split()[1] for l in st.splitlines() if l.startswith("Seccomp:")][0]  # 2: filtered
            o["ownNamespace"] = os.stat(f"/proc/{r['page']}/ns/user").st_ino != os.stat("/proc/self/ns/user").st_ino
        return o
    finally:
        w.kill()


def line(exe):
    w = Window(exe); o = {"pathLength": len(str(w.at)), "folderMode": oct(stat.S_IMODE(w.dir.stat().st_mode)), "peerIsChild": w.peer == w.p.pid}
    w.wait("ready"); big = "ä€😀x" * 300_000
    o["bigMessage"] = w.ask("echo", text=big)["text"] == big
    
    for when in ("picture", "pictureAfterResize"):
        for n in range(1, 9):
            try: o[when] = {**w.ask("picture"), "try": n}; break
            except RuntimeError as e: o[when] = str(e); time.sleep(0.5)
        if when == "picture": o["size"] = w.ask("size")
    w.f.close(); w.c.close(); t = time.time(); w.p.wait(15); o["windowEndsWithApp"] = round(time.time() - t, 2)
    w = Window(exe); w.wait("ready"); os.killpg(w.p.pid, signal.SIGKILL); t = time.time()
    try: w.wait("never")
    except RuntimeError: o["appNoticesDeadWindow"] = round(time.time() - t, 2)
    w.kill(); return o


def codecs(exe):
    w = Window(exe)
    try: w.wait("ready"); return w.ask("codecs")["found"]
    finally: w.kill()


def packed():
    o = {}
    for n in ("python", "node"):
        to = APPS / n; to.mkdir()
        with tarfile.open(fetch(n)) as t: t.extractall(to, filter="tar") if hasattr(tarfile, "tar_filter") else t.extractall(to)
    py = next((APPS / "python").glob("*/bin/python3")); node = next((APPS / "node").glob("*/bin/node"))
    o["python"], o["node"] = sh(py, "-V")[1], sh(node, "-v")[1]
    env = {k: v for k, v in os.environ.items() if not k.startswith("SSL_")}
    o["certificates"] = sh(py, "-I", "-c", "import ssl,urllib.request as u; print(ssl.get_default_verify_paths().cafile, len(ssl.create_default_context().get_ca_certs())); print(u.urlopen('https://github.com').status)", env=env)[1][-300:]
    o["needs"] = sh("sh", "-c", "sw_vers -productVersion" if MAC else "ldd --version | head -1")[1]
    return o


def linux(exe):
    key = "kernel.apparmor_restrict_unprivileged_userns"
    result("rule.now", sh("sysctl", key)[1]); result("rule.shipped", sh("sh", "-c", f"grep -rs {key} /usr/lib/sysctl.d /etc/sysctl.d /etc/sysctl.conf")[1])
    result("rule.chrome-profiles", sh("sh", "-c", "ls /etc/apparmor.d | grep -iE 'chrome|code|electron|userns' | head -20; apparmor_parser -V | head -1")[1])
    attempt("window.as-is", starts, exe)
    sh("sudo", "sysctl", "-w", key + "=1"); result("rule.set", sh("sysctl", key)[1])
    attempt("window.rule-on-no-profile", starts, exe)
    text = f'abi <abi/4.0>,\ninclude <tunables/global>\nprofile overarch-window "/home/*/Overarch apps/Overarch/shell/runtime/electron" flags=(unconfined) {{\n  userns,\n}}\n'
    subprocess.run(["sudo", "tee", "/etc/apparmor.d/overarch-window"], input=text, text=True, stdout=subprocess.DEVNULL, check=True)
    result("profile.loaded", sh("sudo", "apparmor_parser", "-r", "/etc/apparmor.d/overarch-window"))
    attempt("window.rule-on-with-profile", starts, exe)


# ---- Mac
def req(app): return subprocess.run(["codesign", "-d", "-r-", str(app)], capture_output=True, text=True).stdout.split("designated => ")[-1].strip()


def launch(*a):
    """'open' waits for as long as a warning is on the screen."""
    try: return sh("open", "-n", "-g", *a, limit=25)
    except subprocess.TimeoutExpired: return "a warning is on the screen", ""


def bundle(src, to, ident, version, who):
    sh("rm", "-rf", to); sh("ditto", src, to); plist = to / "Contents/Info.plist"
    for k, v in (("CFBundleIdentifier", ident), ("CFBundleShortVersionString", version), ("CFBundleName", to.stem)): sh("plutil", "-replace", k, "-string", v, plist)
    c, t = sh("codesign", "--force", "--deep", "--sign", who, to)
    if c: raise RuntimeError("codesign: " + t[-400:])
    return to


def rights(app):
    out = Path(tempfile.mkdtemp()) / "r.json"
    c, t = launch(app, "--args", f"--out={out}")
    for _ in range(40 if c == 0 else 4):
        if out.is_file() and out.read_text(): return json.loads(out.read_text())
        time.sleep(0.5)
    sh("pkill", "-f", str(app)); return {"never answered": t[-300:], "open": c}


GRANT = r'''
import sqlite3, subprocess, sys
app, ident = sys.argv[1:]
r = subprocess.run(["codesign", "-d", "-r-", app], capture_output=True, text=True); text = r.stdout.split("designated => ")[-1].strip()
subprocess.run(["csreq", "-r-", "-b", "/tmp/req.bin"], input=text, text=True, check=True); blob = open("/tmp/req.bin", "rb").read()
d = sqlite3.connect("/Library/Application Support/com.apple.TCC/TCC.db"); cols = [c[1] for c in d.execute("pragma table_info(access)")]
for s in ("kTCCServiceScreenCapture", "kTCCServiceAccessibility"):
    row = {"service": s, "client": ident, "client_type": 0, "auth_value": 2, "auth_reason": 4, "auth_version": 1, "csreq": blob, "indirect_object_identifier": "UNUSED", "flags": 0}
    row = {k: v for k, v in row.items() if k in cols}
    d.execute(f"insert or replace into access ({','.join(row)}) values ({','.join('?' * len(row))})", list(row.values()))
d.commit()
'''


def grant(app, ident):
    c, t = sh("sudo", sys.executable, "-c", GRANT, app, ident); sh("sudo", "pkill", "-x", "tccd"); time.sleep(2)
    return "ok" if not c else t[-400:]


def certificate():
    d = Path(tempfile.mkdtemp()); k, pw = d / "trial.keychain-db", "trial"  # made here, used once, gone with this computer
    (d / "c.cnf").write_text("[req]\ndistinguished_name=n\nx509_extensions=e\nprompt=no\n[n]\nCN=Trial signer\n[e]\nbasicConstraints=critical,CA:false\nkeyUsage=critical,digitalSignature\nextendedKeyUsage=critical,codeSigning\n")
    steps = [("openssl", "req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "30", "-config", d / "c.cnf", "-keyout", d / "k.pem", "-out", d / "c.pem"),
             ("/usr/bin/openssl", "pkcs12", "-export", "-inkey", d / "k.pem", "-in", d / "c.pem", "-out", d / "c.p12", "-passout", "pass:" + pw),
             ("security", "create-keychain", "-p", pw, k), ("security", "unlock-keychain", "-p", pw, k),
             ("security", "import", d / "c.p12", "-k", k, "-P", pw, "-T", "/usr/bin/codesign"),
             ("security", "set-key-partition-list", "-S", "apple-tool:,apple:,codesign:", "-s", "-k", pw, k),
             ("security", "list-keychains", "-d", "user", "-s", k, HOME / "Library/Keychains/login.keychain-db")]
    for s in steps:
        c, t = sh(*s)
        if c: raise RuntimeError(f"{s[0]} {s[1]}: {t[-300:]}")
    return "Trial signer"


def permissions(src):
    for kind, make in (("free-signature", lambda: "-"), ("own-certificate", certificate)):
        try:
            who, ident, at = make(), f"com.overarch.trial.{kind}", APPS / f"{kind}.app"
            o = {}; bundle(src, at, ident, "1.0", who); one = req(at); o["before"] = rights(at)
            o["grant"] = grant(at, ident); o["granted"] = rights(at)
            bundle(src, at, ident, "2.0", who); o["sameIdentity"] = req(at) == one; o["identity"] = one[:160]; o["afterUpdate"] = rights(at)
            result(f"permissions.{kind}", o)
        except Exception as e:
            result(f"permissions.{kind}", {"fault": str(e)[:600]})


def block(src):
    """What a downloaded installer and the apps it puts in place look like to the Mac."""
    o = {}; d = Path(tempfile.mkdtemp()); put = d / "disk"; put.mkdir(); inner = bundle(src, d / "Inner.app", "com.overarch.trial.inner", "1.0", "-")
    i = put / "Install.app"; (i / "Contents/MacOS").mkdir(parents=True); (i / "Contents/Resources").mkdir()
    (i / "Contents/Info.plist").write_text('<?xml version="1.0"?><plist version="1.0"><dict><key>CFBundleIdentifier</key><string>com.overarch.trial.install</string><key>CFBundleExecutable</key><string>go</string><key>CFBundlePackageType</key><string>APPL</string></dict></plist>')
    (i / "Contents/MacOS/go").write_text('#!/bin/sh\nmkdir -p "$HOME/Overarch apps/put" && "$(dirname "$0")/../Resources/python/bin/python3" -I -c "import sys,tarfile; tarfile.open(sys.argv[1]).extractall(sys.argv[2], filter=\'tar\')" "$(dirname "$0")/../Resources/apps.tgz" "$HOME/Overarch apps/put"\n')
    with tarfile.open(fetch("python")) as z: z.extractall(i / "Contents/Resources", filter="tar"); (i / "Contents/MacOS/go").chmod(0o755)
    sh("tar", "-czf", i / "Contents/Resources/apps.tgz", "-C", d, "Inner.app"); o["sign"] = sh("codesign", "--force", "--sign", "-", i)[0]
    dmg = d / "t.dmg"; o["dmg"] = sh("hdiutil", "create", "-quiet", "-srcfolder", put, "-volname", "Trial", dmg)[0]
    mark = f"0083;{int(time.time()):x};Safari;"; sh("xattr", "-w", "com.apple.quarantine", mark, dmg)
    o["attach"] = sh("hdiutil", "attach", "-nobrowse", "-mountpoint", d / "m", dmg)[0]; got = d / "m/Install.app"
    o["installerIsMarked"] = "quarantine" in sh("xattr", "-l", got)[1]; o["macSaysOfInstaller"] = sh("spctl", "--assess", "-vv", got)[1][-200:]
    o["openedLikeADownload"] = launch(got)[0]; time.sleep(3); new = APPS / "put/Inner.app"; o["installerRanByItself"] = new.is_dir()
    sh("killall", "CoreServicesUIAgent")
    if not new.is_dir(): o["startedByHand"] = sh(got / "Contents/MacOS/go")
    o["appIsMarked"] = "quarantine" in sh("xattr", "-lr", new)[1]; o["appStarts"] = rights(new)
    marked = APPS / "marked.app"; sh("ditto", new, marked); sh("xattr", "-w", "com.apple.quarantine", mark, marked); o["forComparisonAMarkedApp"] = rights(marked)
    sh("killall", "CoreServicesUIAgent"); sh("hdiutil", "detach", d / "m"); return o


def main():
    result("computer", {"system": platform.platform(), "chip": platform.machine(), "image": os.environ.get("ImageOS", "") + " " + os.environ.get("ImageVersion", "")})
    exe = place()
    if MAC:
        app = exe.parents[2]; result("signature.after-adding-files", sh("codesign", "--verify", "--deep", "--strict", app)[1][-200:] or "fine")
        result("signing", sh("codesign", "--force", "--deep", "--sign", "-", app)[0])
    else: linux(exe)
    if not MAC: attempt("line", line, exe)
    if MAC: attempt("block", block, app)


if __name__ == "__main__":
    if not os.environ.get("GITHUB_ACTIONS"): raise SystemExit("Only for GitHub's throw-away computers: it changes system rules.")
    if not MAC and not os.environ.get("DISPLAY"): raise SystemExit(subprocess.call(["xvfb-run", "-a", "-s", "-screen 0 1280x800x24", sys.executable, "-u", __file__]))
    main()
