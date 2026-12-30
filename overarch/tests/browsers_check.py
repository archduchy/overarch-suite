"""Real browsers (Chrome, Firefox; the ones that are installed) as the window of a made-up app, twice each at the same
time: once with the app's profile folder and once with another one. Run: python tests/browsers_check.py [chrome firefox]
Everything is on a Windows desktop of its own that nobody sees, with new profile folders in a temp folder and a proxy that
does not exist, so nothing is loaded. The person's own browser and profile are not used. About a minute."""
import ctypes
import json
import os
import shutil
import subprocess
import sys
import tempfile
import time
from ctypes import wintypes as W
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path[:0] = [str(HERE), str(HERE.parent / "release" / "kit")]
PLACES = {"chrome": ("chromium", r"Google\Chrome\Application\chrome.exe"),
          "firefox": ("firefox", r"Mozilla Firefox\firefox.exe")}
QUIET = {"network.proxy.type": 1, "network.proxy.http": "127.0.0.1", "network.proxy.http_port": 9, "network.proxy.ssl": "127.0.0.1",
         "network.proxy.ssl_port": 9, "browser.shell.checkDefaultBrowser": False, "browser.aboutwelcome.enabled": False,
         "browser.startup.homepage_override.mstone": "ignore", "browser.taskbar.lists.enabled": False, "termsofuse.bypassNotification": True,
         "datareporting.policy.dataSubmissionEnabled": False, "toolkit.telemetry.enabled": False, "app.normandy.enabled": False,
         "browser.sessionstore.resume_from_crash": False, "browser.tabs.warnOnClose": False}


def program(name):
    for base in ("ProgramFiles", "ProgramFiles(x86)", "LOCALAPPDATA"):
        p = Path(os.environ.get(base) or "C:\\-") / PLACES[name][1]
        if p.is_file():
            return str(p)
    return ""


def command(engine, exe, profile, page):
    profile.mkdir(parents=True, exist_ok=True)
    if engine == "firefox":
        (profile / "user.js").write_text("".join(f"user_pref({json.dumps(k)}, {json.dumps(v)});\n" for k, v in QUIET.items()))
        return [exe, "-profile", str(profile), page]
    return [exe, f"--app={page}", f"--user-data-dir={profile}", "--no-first-run", "--no-default-browser-check", "--mute-audio",
            "--disable-background-mode", "--disable-background-networking", "--disable-component-update", "--disable-sync",
            "--disable-breakpad", "--proxy-server=127.0.0.1:9"]


def one(name, say):
    import winbits
    from common import PYW, Bench, wait
    from hub import winapi
    engine, exe = PLACES[name][0], program(name)
    b = Bench()
    d = b.app("one")
    data, profile = d / "data", d / "data" / f"{name}-profile"
    page = d / "page.html"
    page.write_text("<title>Made-up app</title>")
    home = Path(sys.executable).parent
    for f in ("python3.dll", "python310.dll", "vcruntime140.dll"):
        shutil.copy(home / f, d / f)
    shutil.copy(PYW, d / "Fake.exe")
    (d / "python310._pth").write_text(f"{home / 'Lib'}\n{home / 'DLLs'}\n{d}\n")
    b.entries[0].update(run=["Fake.exe", "launch.py"], edge_profile="data/edge-profile", browser_file="data/browser.json", window_class="",
                        start_seconds=90)
    (d / "launch.py").write_text(f"import subprocess\nsubprocess.Popen({command(engine, exe, profile, page.as_uri())!r}, close_fds=True)\n")
    data.mkdir(exist_ok=True)
    (data / "browser.json").write_text(json.dumps({"id": name, "name": name, "engine": engine, "exe": exe, "profile": profile.name}))
    else_ = d / "somebody" / "User Data"
    c = b.control()
    c.settle, c.ask_after, c.end_wait = 60, 20, 60
    app = c.reg.get("one")

    def look():
        return c.look(app, True)

    def go(action):
        c.do(action, "one")
        wait(lambda: "one" not in c.busy, 150)
        return (c.messages.get("one") or {}).get("text", "")

    def windows(pid):
        return [w["hwnd"] for w in winapi.top_windows() if w["pid"] == pid and w["cls"].startswith(app.window_class)]
    try:
        first, t0 = subprocess.Popen(command(engine, exe, else_, page.as_uri()), close_fds=True), time.monotonic()
        there = wait(lambda: winapi.profile_owner(str(else_)) and windows(winapi.profile_owner(str(else_))), 60)
        say("the other one is open", there, dict(seconds=round(time.monotonic() - t0), started=first.poll(), owner=winapi.profile_owner(str(else_)), files=len(list(else_.glob("*"))),
            running=winbits.browsers_on(else_, exe), windows=[(w["pid"], w["cls"], w["title"]) for w in winapi.top_windows()][:12]))
        pid = winapi.profile_owner(str(else_))
        its = windows(pid)
        say("the app is closed while the same browser is open under another profile", look()["state"] == "closed" and not look()["wins"])
        go("close")
        say("opens", go("open") == "" and look()["state"] == "open", look()["state"])
        own = winapi.profile_owner(str(profile))
        say("its window belongs to the process on its own profile", own not in (0, pid) and {w["pid"] for w in look()["wins"]} == {own}, (own, pid))
        go("open")
        say("a second Open shows that window", b.focused[-1:] == [look()["wins"][-1]["hwnd"]] and winapi.profile_owner(str(profile)) == own)
        say("a clean-up would end only that process", winbits.browsers_on(*winbits.emboss_profile(data)) == [own])
        had, launch = [], c._launch
        c._launch = lambda a: (had.append(winapi.process(own)), launch(a))[1]
        say("restarts", go("restart") == "" and look()["state"] == "open", c.messages)
        say("only once the old program had ended", had == [None], had)
        c._launch = launch
        new = winapi.profile_owner(str(profile))
        say("in a new process", new not in (0, own, pid), (own, new))
        say("closes", go("close") == "" and wait(lambda: look()["state"] == "closed", 60), look()["state"])
        say("the other one is as it was", winapi.profile_owner(str(else_)) == pid and windows(pid) == its and its, (pid, its))
    finally:
        for folder in (profile, else_):                    # both were started above, on folders that nobody else has
            for h in windows(winapi.profile_owner(str(folder))):
                winapi.ask_close(h)
            wait(lambda: not winapi.profile_owner(str(folder)), 20)
            for left in winbits.browsers_on(folder, exe):  # exactly the ones that were started with this folder
                subprocess.run(["taskkill", "/F", "/T", "/PID", str(left)], capture_output=True, creationflags=0x08000000)
        say("nothing is left running", wait(lambda: not winbits.browsers_on(profile, exe) and not winbits.browsers_on(else_, exe), 30))
        b.clean()


def inside(names, report):
    out = []

    def say(what, ok, more=""):
        out.append(f"{'ok ' if ok else 'BAD'} {name}: {what}" + ("" if ok else f"  {more}"))
    for name in names:
        try:
            one(name, say)
        except Exception:
            import traceback
            say("went on to the end", False, traceback.format_exc())
        Path(report).write_text("\n".join(out), encoding="utf-8")


class Startup(ctypes.Structure):
    _fields_ = [("cb", W.DWORD), ("r1", W.LPWSTR), ("desktop", W.LPWSTR), ("title", W.LPWSTR), ("n", W.DWORD * 8), ("show", W.WORD),
                ("r2", W.WORD), ("r3", ctypes.c_void_p), ("h", W.HANDLE * 3)]


class Info(ctypes.Structure):
    _fields_ = [("process", W.HANDLE), ("thread", W.HANDLE), ("pid", W.DWORD), ("tid", W.DWORD)]


def main():
    names = [n for n in (sys.argv[1:] or PLACES) if program(n)]
    k, u = ctypes.WinDLL("kernel32", use_last_error=True), ctypes.WinDLL("user32", use_last_error=True)
    u.CreateDesktopW.restype = ctypes.c_void_p
    desk = f"browsers-check-{os.getpid()}"
    if not u.CreateDesktopW(desk, None, None, 0, 0x10000000, None):
        raise SystemExit("no hidden desktop")
    with tempfile.TemporaryDirectory(prefix="browsers-check-") as t:
        report = Path(t) / "report.txt"
        si, pi = Startup(), Info()
        si.cb, si.desktop = ctypes.sizeof(si), "winsta0\\" + desk
        line = subprocess.list2cmdline([sys.executable, "-B", str(Path(__file__).resolve()), "--inside", str(report), *names])
        if not k.CreateProcessW(None, ctypes.create_unicode_buffer(line), None, None, False, 0x08000000, None, str(HERE), ctypes.byref(si),
                                ctypes.byref(pi)):
            raise SystemExit(f"start failed {ctypes.get_last_error()}")
        ended = k.WaitForSingleObject(W.HANDLE(pi.process), 540_000) == 0
        text = report.read_text(encoding="utf-8") if report.is_file() else "BAD no report"
    bad = not ended or "BAD" in text or not text
    print(text + ("\nsomething failed" if bad else "\nall ok"))
    return int(bad)


if __name__ == "__main__":
    if sys.argv[1:2] == ["--inside"]:
        inside(sys.argv[3:], sys.argv[2])
    else:
        sys.exit(main())
