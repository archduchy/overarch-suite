"""Armature's own tools, passed through its own server on this PC (127.0.0.1, only while Armature is open). Nothing is
copied from it: descriptions, inputs, checks and its question to the person are Armature's. Only the tools named here can be
used, so a new one waits until somebody has sorted it.

The server wants a key that Armature keeps in its settings folder. It is read here at
the moment of a call, goes only to the program that is Armature itself, and is never kept, logged or shown."""
from __future__ import annotations

import json
import os
import re
import socket
import threading
from pathlib import Path

from hub import winapi

from .safe import HIDDEN, OUT_CAP, Refused, line, log

READS = frozenset("status list_animations read_animation sample_pose list_game_moves render_frames open_in_app snapshot".split())
CHANGES = frozenset("new_animation new_scene new_2d_project new_take import_frames import_game_move edit_animation promote_take".split())
MORE = {"open_in_app": " It changes what the person sees in Armature.",
        "snapshot": " This is a picture of Armature's window as the person has it open: take one only when they ask for it or agree."}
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


def _is_it(app, port: int) -> None:
    """The key goes to Armature and to nobody else who happens to listen there."""
    pid = winapi.port_owner(port)
    if not pid:
        raise Refused("Armature has to be open for its tools. Open it with open_app; right after its start they need a moment.")
    p = winapi.process(pid)
    same = p and (app.is_mine(p) or app.script is None and os.path.normcase(os.path.normpath(p["exe"])) == os.path.normcase(str(app.exe)))
    if not same:
        raise Refused("Another program uses the address of Armature's tools, so nothing was sent. The person can close that program and open Armature again.")


def _far(x, key="") -> bool:
    """A network path anywhere below: a scene names its animations inside lists."""
    if isinstance(x, dict):
        return any(_far(v, str(k)) for k, v in x.items())
    if isinstance(x, list):
        return any(_far(v, key) for v in x)
    return key in ("path", "src", "source") and isinstance(x, str) and re.match(r"\s*[\\/]{2}", x) is not None


class Armature:
    def _ask(self, app, method: str, params: dict, seconds: float, cancel=None) -> dict:
        port = _port()
        _is_it(app, port)
        key, got = _key(), {}
        import http.client  # here: it takes long to load, and only an open Armature needs it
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
        for k in ("path", "source"):
            if k in args and not (isinstance(args[k], str) and re.match(r"[A-Za-z]:[\\/]", args[k])):  # a network path would sign in there
                raise Refused(f"“{k}” has to be the whole path of a file on this PC, such as C:\\…")
        if _far(args):
            raise Refused("Only files on this PC: a path cannot begin with two slashes.")
        r = self._ask(app, "tools/call", {"name": name, "arguments": args}, SECONDS, cancel)
        every = r.get("content")
        return [c for c in (every if isinstance(every, list) else []) if isinstance(c, dict)], r.get("isError") is True
