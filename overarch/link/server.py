"""Overarch's link for Claude: what Claude starts to reach the apps. MCP over stdin and stdout, one JSON message a line.
It listens on no port, needs no key and ends when Claude closes the connection.

    python server.py            for Claude
    python server.py --check    says whether it works and how many apps it sees"""
from __future__ import annotations

import os
import sys

sys.dont_write_bytecode = True
sys.path[0] = os.path.dirname(os.path.dirname(os.path.realpath(__file__)))  # not this folder, and before the first library is
# loaded (os is there from the start): nothing in here can stand in for one

import json
import threading
import time
import traceback
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent

NEWEST = "2025-11-25"
VERSIONS = (NEWEST, "2025-06-18", "2025-03-26", "2024-11-05")
LINE_CAP = 48_000_000  # a picture for Emboss comes inside one line
TOO_MANY = 32
STOP = ROOT / "data" / "link.stop"


class Server:
    def __init__(self, tools, out, version: str):
        self.tools, self.out, self.version = tools, out, version
        self.lock = threading.Lock()
        self.calls: dict = {}  # id -> its cancel flag
        self.has_roots, self.asked, self.open = False, 0, ""  # Claude can name the session's folders; our questions so far, and the one still open
        self.rooted = threading.Event()
        self.rooted.set()
        self.pool = None  # made at the first call: loading it takes long, and the hello to Claude and the command line need none
        self.client, self.noted = "", None  # who is on the other side, and the data folder where that is noted

    def send(self, m: dict) -> None:
        raw = json.dumps({"jsonrpc": "2.0", **m}, ensure_ascii=False).encode("utf-8", "replace") + b"\n"
        try:
            with self.lock:
                self.out.write(raw)
                self.out.flush()
        except (OSError, ValueError):
            pass  # Claude is gone; stdin ends in a moment

    def fail(self, i, code: int, text: str) -> None:
        self.send({"id": i, "error": {"code": code, "message": text}})

    def handle(self, raw: bytes) -> None:
        try:
            m = json.loads(raw.decode("utf-8"))
        except (ValueError, RecursionError):
            return self.fail(None, -32700, "That was not JSON.")
        if not isinstance(m, dict) or m.get("jsonrpc") != "2.0" or not isinstance(m.get("method", ""), str):
            return self.fail(None, -32600, "That is not a request.")
        if "method" not in m:
            return self.answered(m)
        i, method, p = m.get("id"), m["method"], m.get("params")
        p = p if isinstance(p, dict) else {}
        if "id" not in m:
            if method == "notifications/initialized" and self.noted:
                self.note()  # not in a thread: Claude Code's own test ends this program right after its hello
            if method == "notifications/cancelled" and isinstance(p.get("requestId"), (str, int)):
                flag = self.calls.get(p["requestId"])
                if flag:
                    flag.set()
            elif self.has_roots and method in ("notifications/initialized", "notifications/roots/list_changed"):
                self.asked += 1
                self.rooted.clear()
                self.open = f"roots-{self.asked}"
                self.send({"id": self.open, "method": "roots/list"})
            return
        if not isinstance(i, (str, int)) or isinstance(i, bool):
            return self.fail(None, -32600, "A request needs an id.")
        if method == "initialize":
            info = p.get("clientInfo")
            self.client = str(info.get("name", ""))[:100] if isinstance(info, dict) else ""
            asked = p.get("protocolVersion")
            can = p.get("capabilities")
            self.has_roots = isinstance(can, dict) and isinstance(can.get("roots"), dict)
            return self.send({"id": i, "result": {
                "protocolVersion": asked if asked in VERSIONS else NEWEST, "capabilities": {"tools": {}},
                "serverInfo": {"name": "overarch", "title": "Overarch", "version": self.version}, "instructions": self.tools.instructions}})
        if method == "ping":
            return self.send({"id": i, "result": {}})
        if method == "tools/list":
            return self.send({"id": i, "result": {"tools": self.tools.listed()}})
        if method != "tools/call":
            return self.fail(i, -32601, "This server doesn't know that method.")
        name, args = p.get("name"), p.get("arguments") or {}
        if not isinstance(name, str) or not isinstance(args, dict):
            return self.fail(i, -32602, "A call needs a name and arguments.")
        if i in self.calls or len(self.calls) >= TOO_MANY:
            return self.fail(i, -32600, "Too many calls at once, or an id used twice.")
        if self.pool is None:
            from concurrent.futures import ThreadPoolExecutor
            self.pool = ThreadPoolExecutor(6, thread_name_prefix="call")
        flag = self.calls[i] = threading.Event()
        self.pool.submit(self.call, i, name, dict(args), flag)

    def answered(self, m: dict) -> None:
        """The one thing this server asks: which folders the session works in. An older answer, or one to nothing, is dropped."""
        if not self.open or m.get("id") != self.open:
            return
        self.open = ""
        r = m.get("result")
        every = r.get("roots") if isinstance(r, dict) else None
        if isinstance(every, list):
            self.tools.roots([x.get("uri") for x in every if isinstance(x, dict)])
        self.rooted.set()

    def note(self) -> None:
        """Claude has taken our answer: that is what Overarch shows as "Connected and tested". The link works without it."""
        from link import seen
        try:
            seen.note(self.noted, self.client)
        except Exception:
            traceback.print_exc(file=sys.stderr)

    def call(self, i, name: str, args: dict, flag) -> None:
        from link.safe import Refused
        try:
            if not self.rooted.wait(3):
                self.rooted.set()  # no answer: the calls wait for it once only, and a late one still counts
            if flag.is_set():
                return
            content, bad = self.tools.call(name, args, flag)
            answer = {"id": i, "result": {"content": content, "isError": bad}}
        except KeyError:
            answer = {"id": i, "error": {"code": -32602, "message": "There is no such tool."}}
        except Refused as e:
            answer = {"id": i, "result": {"content": [{"type": "text", "text": str(e)}], "isError": True}}
        except Exception:
            traceback.print_exc(file=sys.stderr)
            answer = {"id": i, "result": {"content": [{"type": "text", "text": "Something went wrong in Overarch's link."}], "isError": True}}
        finally:
            self.calls.pop(i, None)
        if not flag.is_set():
            self.send(answer)

    def run(self, source) -> None:
        while raw := source.readline(LINE_CAP + 1):
            if len(raw) > LINE_CAP:
                self.fail(None, -32600, "That message is too long.")
                break  # what follows would be the rest of it
            if raw.strip():
                self.handle(raw)
        for flag in list(self.calls.values()):
            flag.set()
        self.tools.close()


def build(root: Path = ROOT):
    from link import tools as t
    made = t.Tools(root)
    made.instructions = t.INSTRUCTIONS
    try:
        version = json.loads((root / "version.json").read_text(encoding="utf-8-sig"))["version"]
    except (OSError, ValueError, KeyError):
        version = "0"
    return made, str(version)


def rest() -> bool:
    """The setup asks for quiet while it replaces or removes the files (a mark younger than ten minutes)."""
    try:
        return abs(time.time() - STOP.stat().st_mtime) < 600  # a mark from the future (a wrong clock) doesn't count
    except OSError:
        return False


def watch() -> None:
    while not rest():
        time.sleep(1)
    print("Overarch is being updated or removed; the link ends now.", file=sys.stderr, flush=True)
    os._exit(0)


def main() -> int:
    out, source = sys.stdout.buffer, sys.stdin.buffer
    sys.stdout = sys.stderr  # nothing but MCP goes out there
    if sys.stderr is not None and hasattr(sys.stderr, "reconfigure"):
        sys.stderr.reconfigure(encoding="utf-8", errors="replace")
    try:
        tools, version = build()
    except Exception:
        traceback.print_exc(file=sys.stderr)
        return 1
    if sys.argv[1:] == ["--check"]:
        n = len(tools.reg.apps)
        out.write((json.dumps({"ok": bool(n) and not tools.reg.error, "apps": n, "version": version}) + "\n").encode())
        out.flush()
        return 0 if n else 1
    threading.Thread(target=watch, daemon=True).start()
    server = Server(tools, out, version)
    server.noted = ROOT / "data"
    server.run(source)
    return 0


if __name__ == "__main__":
    code = main()
    try:
        sys.stderr.flush()
    except (OSError, ValueError, AttributeError):
        pass
    os._exit(code)  # a call may still be waiting for an app; Claude is gone
