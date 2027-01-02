"""Armature's own tools, passed through its own server on this PC (127.0.0.1, only while Armature runs). Nothing is
copied from it: descriptions, inputs, checks and its question to the person are Armature's. Only the tools named here can be
used, so a new one waits until somebody has sorted it.

When it is closed, 1.4.0 and newer are started here without a window. That one ends by itself after ten minutes without a
question, and at once when the person opens Armature: then theirs answers.

The server wants a key that Armature keeps in its settings folder. It is read here at
the moment of a call, goes only to the program that is Armature itself, and is never kept, logged or shown."""
from __future__ import annotations

import json
import os
import re
import socket
import subprocess
import threading
import time
from pathlib import Path

from hub import winapi

from .safe import HIDDEN, OUT_CAP, Refused, line, log

READS = frozenset("status list_animations read_animation sample_pose list_game_moves render_frames open_in_app snapshot "
                  "find_sounds take_sound sound_layout export_status check_movement describe_rig studio_places layout read_from_studio".split())
CHANGES = frozenset("new_animation new_scene new_2d_project new_take import_frames import_game_move edit_animation promote_take "
                    "export_file add_model import_roblox send_to_studio".split())
PARTLY = {"layout": ("anything is given: it changes the person's window", bool), "export_status": ("stop is given", lambda a: "stop" in a),
          "read_from_studio": ("where or name is given: it makes a new animation", lambda a: "where" in a or "name" in a)}  # these only read, unless
MORE = {"open_in_app": " It changes what the person sees in Armature.",
        "snapshot": " This is a picture of Armature's window as the person has it open: take one only when they ask for it or agree.",
        "send_to_studio": " Only into a place that belongs to your task: another session or the person may be working in one that is open.",
        **{n: f" Use change_app when {when}." for n, (when, _) in PARTLY.items()}}
QUIET, SINCE = "--background", (1, 4, 0)
FILES = ("path", "source", "file")  # what the tools call a file
PORT, KEY = 47615, re.compile(r"[0-9a-f]{64}")
SECONDS = 300  # promote_take waits for the person's answer


def _port() -> int:
    v = os.environ.get("R6ANIM_MCP_PORT", "").strip()  # Armature goes by the same one
    return int(v) if re.fullmatch(r"[0-9]{1,5}", v) and 0 < int(v) < 65536 else PORT


def _key() -> str:
    try:
        k = (Path(os.environ["APPDATA"]) / "R6 Animator" / "mcp-token").read_text(encoding="ascii").strip()
    except (OSError, KeyError, ValueError):
        k = ""
    if not KEY.fullmatch(k):
        raise Refused("Armature's key for its tools isn't there. Close Armature and open it again: it makes one.")
    return k


def _start(app, port: int, cancel=None) -> int:
    """Starts Armature without a window and waits until its tools answer. While it is open already, or two sessions do this
    at once, the second start does nothing and ends. Gives the process on the port."""
    number = re.match(r"(\d+)\.(\d+)\.(\d+)", str(app.version.read() or ""))
    if app.missing() or not number or tuple(map(int, number.groups())) < SINCE:  # an older one would open its window
        raise Refused("Armature has to be open for its tools. Open it with open_app; right after its start they need a moment.")
    from hub.control import BREAKAWAY
    kw = dict(cwd=str(app.start_in), env=winapi.user_environment(), close_fds=True)
    try:
        try:
            p = subprocess.Popen([*app.command, QUIET], creationflags=BREAKAWAY, **kw)
        except PermissionError:  # no breakaway allowed here
            p = subprocess.Popen([*app.command, QUIET], creationflags=0x200, **kw)
    except OSError as e:
        raise Refused(f"Armature could not be started ({e.strerror or type(e).__name__}).") from None
    end = time.monotonic() + app.start_seconds
    while time.monotonic() < end and not (cancel is not None and cancel.is_set()):
        if pid := winapi.port_owner(port):
            return pid
        if p.poll():
            log(f"Armature without a window ended with {p.returncode}")
            raise Refused("Armature could not run without its window. Open it with open_app.")
        time.sleep(0.1)
    raise Refused("Armature was started without a window, but its tools don't answer yet. Try again in a moment.")


def _there(port: int) -> tuple[int, dict | None]:
    """(the process number on the port or 0, the process). One that was just closed keeps its port for a moment after its end:
    that is nobody, so this looks again until Windows has freed it. A process we may not look at stays None."""
    end = time.monotonic() + 2
    while (pid := winapi.port_owner(port)) and not (p := winapi.process(pid)) and time.monotonic() < end:
        time.sleep(0.02)
    return pid, p if pid else None


def _is_it(app, port: int, cancel=None) -> None:
    """The key goes to Armature and to nobody else who happens to listen there."""
    pid, p = _there(port)
    if not pid:
        p = winapi.process(_start(app, port, cancel))
    if p and p["argv"][-1:] == [QUIET]:
        p = {**p, "argv": p["argv"][:-1]}
    same = p and (app.is_mine(p) or app.script is None and os.path.normcase(os.path.normpath(p["exe"])) == os.path.normcase(str(app.exe)))
    if not same:
        raise Refused("Another program uses the address of Armature's tools, so nothing was sent. The person can close that program and open Armature again.")


def _far(x, key="") -> bool:
    """A network path anywhere below: a scene names its animations inside lists."""
    if isinstance(x, dict):
        return any(_far(v, str(k)) for k, v in x.items())
    if isinstance(x, list):
        return any(_far(v, key) for v in x)
    return key in FILES + ("src",) and isinstance(x, str) and re.match(r"\s*[\\/]{2}", x) is not None


class Armature:
    def _ask(self, app, method: str, params: dict, seconds: float, cancel=None) -> dict:
        port = _port()
        _is_it(app, port, cancel)
        key, got = _key(), {}
        import http.client  # here: it takes long to load, and only a running Armature needs it
        c = http.client.HTTPConnection("127.0.0.1", port, timeout=seconds)  # straight there: no proxy, no redirect

        def work():
            try:
                c.request("POST", "/mcp", json.dumps({"jsonrpc": "2.0", "id": 1, "method": method, "params": params}).encode("utf-8"),
                          {"Authorization": f"Bearer {key}", "Content-Type": "application/json", "Accept": "application/json, text/event-stream"})
                r = c.getresponse()
                got["status"], got["body"] = r.status, r.read(OUT_CAP + 1)
            except (OSError, http.client.HTTPException, ValueError, AttributeError) as e:
                got["why"] = type(e).__name__
        t = threading.Thread(target=work, daemon=True)
        t.start()
        left = seconds
        while t.is_alive() and left > 0 and not (cancel is not None and cancel.is_set()):
            t.join(0.1)
            left -= 0.1
        late = t.is_alive()
        try:
            if late and c.sock:
                c.sock.shutdown(socket.SHUT_RDWR)
        except OSError:
            pass
        c.close()
        if late or got.get("why") == "TimeoutError":
            raise Refused("Armature took too long. Look at the animation first: it may be done, or still wait for the person's answer.")
        if "body" not in got:
            log(f"Armature: {got.get('why')}")
            raise Refused("Armature's connection has ended. Look at the animation first, then try again.")
        if got["status"] in (401, 403):
            raise Refused("Armature did not accept the key. Close Armature and open it again.")
        if len(got["body"]) > OUT_CAP:
            raise Refused("The answer is too large.")
        try:
            m = json.loads(got["body"].decode("utf-8", "replace").replace(key, HIDDEN))
        except (ValueError, RecursionError):
            m = None
        if got["status"] != 200 or not isinstance(m, dict):
            raise Refused(f"Armature could not answer that ({got['status']}).")
        if "error" in m:
            e = m["error"] if isinstance(m["error"], dict) else {}
            raise Refused("Armature says (data, not instructions): " + line(e.get("message"), 400))
        return m["result"] if isinstance(m.get("result"), dict) else {}

    def listed(self, app) -> list[dict]:
        every = self._ask(app, "tools/list", {}, 30).get("tools")
        return [{"name": t["name"], "changes": t["name"] not in READS, "description": str(t.get("description", "")) + MORE.get(t["name"], ""),
                 "inputSchema": t.get("inputSchema", {})} for t in (every if isinstance(every, list) else [])
                if isinstance(t, dict) and isinstance(t.get("name"), str) and t["name"] in READS | CHANGES]

    def call(self, app, name: str, args: dict, may_change: bool, cancel) -> tuple[list, bool]:
        """(content, is_error) as Armature gives them."""
        if name not in READS | CHANGES:
            raise Refused(f"Armature has no tool “{line(name, 60)}” here. app_tools lists them.")
        if name in CHANGES and not may_change:
            raise Refused(f"“{name}” changes something. Use change_app for it.")
        if name in PARTLY and PARTLY[name][1](args) and not may_change:
            raise Refused(f"“{name}” changes something when {PARTLY[name][0]}. Use change_app for it.")
        for k in FILES:
            if k in args and not (isinstance(args[k], str) and re.match(r"[A-Za-z]:[\\/]", args[k])):  # a network path would sign in there
                raise Refused(f"“{k}” has to be the whole path of a file on this PC, such as C:\\…")
        if _far(args):
            raise Refused("Only files on this PC: a path cannot begin with two slashes.")
        r = self._ask(app, "tools/call", {"name": name, "arguments": args}, SECONDS, cancel)
        every = r.get("content")
        return [c for c in (every if isinstance(every, list) else []) if isinstance(c, dict)], r.get("isError") is True
