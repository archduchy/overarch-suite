"""Long work in the background. A job is a process of its own that runs one tool (one marked `long`), so it outlives the call
and the session. It takes one of two places on this PC, ends itself at its time limit or when it is cancelled, takes
everything it started along (a Windows job around itself), and writes its result to data/link/jobs/<number>/.

    jobs.say("34 of 165")        a tool tells how far it is; without a job this does nothing"""
from __future__ import annotations

import os
import sys

if __name__ == "__main__":
    sys.dont_write_bytecode = True
    sys.path[0] = os.path.dirname(os.path.dirname(os.path.realpath(__file__)))  # as in server.py: before the first library

import json
import msvcrt
import re
import shutil
import subprocess
import threading
import time
from pathlib import Path
from types import SimpleNamespace

PLACES = 2
LIMIT = 1800        # seconds, when the tool names none
LONGEST = 6 * 3600
GRACE = 5           # seconds a tool gets to stop by itself
DAYS = 7            # how long a result stays
NUMBER = r"j[0-9a-f]{8}"
_mine: dict = {}    # in the job's own process: its folder and state


# ---- files ---------------------------------------------------------------------------------------------------------------
def _hold(p: Path):
    """The open file while this process has it for itself, else None. Windows lets go of it when the process ends, however it ends."""
    try:
        f = _opened(p)
    except OSError:
        return None
    return _locked(f)


def _opened(p: Path):
    p.parent.mkdir(parents=True, exist_ok=True)
    return open(p, "a+b")


def _locked(f):
    try:
        f.seek(0)
        msvcrt.locking(f.fileno(), msvcrt.LK_NBLCK, 1)
        return f
    except OSError:
        f.close()
        return None


def _write(p: Path, d: dict) -> None:
    part = p.with_name(p.name + ".part")
    part.write_text(json.dumps(d, ensure_ascii=False, default=str), encoding="utf-8")
    for n in range(40):
        try:
            os.replace(part, p)
            return
        except PermissionError:  # somebody reads it this very moment
            if n == 39:
                raise
            time.sleep(0.05)


def _read(p: Path) -> dict:
    for _ in range(40):
        try:
            d = json.loads(p.read_text(encoding="utf-8"))
            return d if isinstance(d, dict) else {}
        except PermissionError:
            time.sleep(0.05)
        except (OSError, ValueError):
            break
    return {}


# ---- for the session that asks ---------------------------------------------------------------------------------------------
def folder() -> Path:
    from .folders import store
    return store() / "jobs"


def start(root: Path, app: str, tool: str, args: dict, project, session: str, limit) -> dict:
    """{"job"} or {"busy": the ones that run}. The inputs go to the new process directly, never onto the disk."""
    from . import folders
    seconds = LIMIT if limit is True else max(1, min(int(limit), LONGEST))
    job = "j" + os.urandom(4).hex()
    spec = json.dumps({"job": job, "root": str(root), "app": app, "tool": tool, "args": args, "project": str(project) if project else None,
                       "roots": folders.given(), "session": session, "limit": seconds}).encode("utf-8")
    env = {k: v for k, v in os.environ.items() if not k.upper().startswith("PYTHON")}
    cmd = [sys.executable, "-E", "-B", str(Path(root) / "link" / "jobs.py")]
    quiet = 0x08000000 | 0x200  # no console, and Ctrl+C in the caller's window isn't meant for it
    for flags in (quiet | 0x01000000, quiet):  # out of the caller's own Windows job, where that is allowed
        try:
            p = subprocess.Popen(cmd, cwd=str(root), stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, env=env, creationflags=flags)
            break
        except OSError as e:
            last = e
    else:
        raise last
    said: list = []

    def talk():
        try:
            p.stdin.write(spec)
            p.stdin.close()
            said.append(p.stdout.readline())
        except OSError:
            pass
    t = threading.Thread(target=talk, daemon=True)
    t.start()
    t.join(90)
    word = said[0].strip() if said else b""
    if word == b"ok":
        p.stdout.close()
        p.returncode = 0  # it goes on alone: Python needn't warn that it still runs
        return {"job": job, "limit": seconds}
    if word != b"busy":
        p.kill()
        p.wait()
        shutil.rmtree(folder() / job, ignore_errors=True)
        raise OSError(json.loads(word[3:]) if word.startswith(b"no ") else "the background process did not start")
    p.stdout.close()
    p.wait(30)
    return {"busy": [x for x in every() if x["state"] == "running"]}


def look(job: str) -> dict:
    """What is known about one job, or {}."""
    d = folder() / job
    if not re.fullmatch(NUMBER, job) or not d.is_dir():
        return {}
    s = _read(d / "state.json")
    if s.get("state") == "running" and (f := _hold(d / "alive")):
        f.close()
        s = _read(d / "state.json")  # it may have ended between the two looks
        if s.get("state") == "running":
            s.update(state="broken off", why="Its process ended without a result (the PC was restarted, or somebody ended it).")
    return s


def every() -> list[dict]:
    """All jobs, newest first."""
    try:
        names = [e.name for e in os.scandir(folder()) if e.is_dir() and re.fullmatch(NUMBER, e.name)]
    except OSError:
        return []
    return sorted((s for n in names if (s := look(n)).get("job") == n), key=lambda s: -s.get("started", 0))


def cancel(job: str, seconds=GRACE + 10.0) -> dict:
    """Asks it to stop and waits until it has."""
    s = look(job)
    if s.get("state") == "running":
        (folder() / job / "cancel").touch()
        return wait(job, seconds)
    return s


def wait(job: str, seconds: float, flag=None) -> dict:
    end = time.monotonic() + seconds
    while (s := look(job)).get("state") == "running" and time.monotonic() < end and not (flag is not None and flag.is_set()):
        time.sleep(0.2)
    return s


def result(job: str) -> dict:
    return _read(folder() / job / "result.json")


def say(text: str) -> None:
    """How far it is, for job_status."""
    if _mine and time.monotonic() - _mine["said"] > 0.3:
        _mine["said"] = time.monotonic()
        _state(far=str(text)[:200])


# ---- the job's own process -------------------------------------------------------------------------------------------------
def _state(**more) -> None:
    with _mine["lock"]:
        if _mine["state"].get("state") in (None, "running"):  # what has ended stays as it is
            _mine["state"].update(more)
            _write(_mine["folder"] / "state.json", _mine["state"])


def _sweep(where: Path) -> None:
    for e in list(os.scandir(where)):
        if e.is_dir(follow_symlinks=False) and re.fullmatch(NUMBER, e.name) and time.time() - e.stat().st_mtime > DAYS * 86400:
            f = _hold(Path(e.path) / "alive")
            if f:
                f.close()
                shutil.rmtree(e.path, ignore_errors=True)


def _watch(limit: int, flag, resting) -> None:
    end = time.monotonic() + limit
    while True:
        time.sleep(0.25)
        if (_mine["folder"] / "cancel").exists():
            how = {"state": "cancelled", "why": "It was cancelled."}
        elif time.monotonic() > end:
            how = {"state": "stopped", "why": f"It took longer than its limit of {limit} seconds, so it was stopped."}
        elif resting():
            how = {"state": "stopped", "why": "Overarch is being updated, so it was stopped."}
        else:
            continue
        _mine["how"] = how
        flag.set()
        time.sleep(GRACE)
        _state(**how, ended=time.time())
        os._exit(3)  # the Windows job takes the helpers along


def main() -> int:
    spec = json.loads(sys.stdin.buffer.read().decode("utf-8"))
    from link import folders, safe
    from link.server import rest
    root = Path(spec["root"])
    folders.begin(root)
    where = folder()
    try:
        place = next((f for n in range(PLACES) if (f := _locked(_opened(where / f"place-{n + 1}")))), None)
    except OSError as e:  # not "busy": nobody has the place
        sys.stdout.write(f"no {json.dumps(f'{where.as_posix()} can not be written: {e.strerror or type(e).__name__}')}\n")
        sys.stdout.flush()
        return 1
    if place is None:
        sys.stdout.write("busy\n")
        sys.stdout.flush()
        return 1
    around = _mine["around"] = safe.Job(SimpleNamespace(_handle=-1))  # -1: this process itself
    d = where / spec["job"]
    d.mkdir(parents=True)
    _mine.update(folder=d, said=0.0, lock=threading.RLock(), alive=_hold(d / "alive"), how=None, state={
        "job": spec["job"], "app": spec["app"], "tool": spec["tool"], "project": spec["project"], "session": spec["session"],
        "started": time.time(), "limit": spec["limit"]})
    _state(state="running")
    sys.stdout.write("ok\n")
    sys.stdout.flush()
    os.dup2(os.open(os.devnull, os.O_WRONLY), 1)  # the caller is gone; what a tool prints goes nowhere, faults into the log
    os.dup2(os.open(d / "log.txt", os.O_WRONLY | os.O_CREAT), 2)
    if around.loose:
        safe.log(f"the programs this job starts are not tied to it: {around.loose}")
    _sweep(where)
    flag = threading.Event()
    threading.Thread(target=_watch, args=(spec["limit"], flag, rest), daemon=True).start()
    from link.tools import Tools
    try:
        tools = Tools(root, project=spec["project"], way="job", session=spec["session"])
        folders.roots(spec["roots"])
        r = tools.do(spec["app"], spec["tool"], spec["args"], True, flag)
    except safe.Refused as e:
        r = {"ok": False, "text": str(e), "data": {}, "files": [], "images": [], "problems": [str(e)]}
    except Exception:
        import traceback
        traceback.print_exc(file=sys.stderr)
        r = {"ok": False, "text": "The job broke. Report it with `feedback`.", "data": {}, "files": [], "images": [], "problems": ["The job broke."]}
    _write(d / "result.json", r)
    _state(**(_mine["how"] or {"state": "done" if r["ok"] else "failed"}), ended=time.time())
    return 0


if __name__ == "__main__":
    code = 1
    try:
        from link.jobs import main as run  # under its own name: the tools' `jobs.say` has to meet this very module
        code = run()
    except Exception:
        import traceback
        traceback.print_exc(file=sys.stderr)
    finally:
        try:
            sys.stderr.flush()
        except (OSError, ValueError, AttributeError):
            pass
        os._exit(code)
