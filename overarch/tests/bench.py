'A throwaway Overarch:'
import json
import os
import shutil
import sqlite3
import subprocess
import sys
import tempfile
import threading
import queue
from pathlib import Path

HERE = Path(__file__).resolve().parent
LINK = HERE.parent / "link"
CODE = Path(os.environ.get("OVERARCH_CODE", HERE.parent))  # since 2.0.0 the link lies in Overarch itself
LIVE = {"commons": Path(r"D:\claude\commons"), "relay": Path(r"D:\claude\claude app"), "keystone": Path(r"D:\claude\keystone"),
        "airtime": Path(r"D:\claude\airtime")}
PYW = str(Path(sys.executable).with_name("pythonw.exe"))
SKIP = shutil.ignore_patterns("__pycache__", "node_modules", "data", "*.log", ".git")


def put(p: Path, data) -> None:
    p.parent.mkdir(parents=True, exist_ok=True)
    p.write_text(data if isinstance(data, str) else json.dumps(data), encoding="utf-8")


class World:
    def __init__(self):
        self.root = Path(tempfile.mkdtemp(prefix="ovlink-"))
        self.over = self.root / "overarch"
        shutil.copytree(CODE / "hub", self.over / "hub", ignore=SKIP)
        shutil.copytree(LINK, self.over / "link", ignore=SKIP)
        put(self.over / "version.json", {"version": "1.9.0"})
        self.apps = []

    def app(self, id, name=None, **more) -> Path:
        d = self.root / id
        d.mkdir(exist_ok=True)
        if "run" not in more:
            shutil.copy(CODE / "tests" / "dummy.py", d / "app.pyw")
            put(d / "mode.json", more.pop("mode", {}))
        self.apps.append({"id": id, "name": name or id.title(), "about": "A test app.", "folder": str(d), "run": [PYW, "app.pyw"],
                          "window_class": "HubDummy", "start_seconds": 20, **more})
        return d

    def write(self):
        put(self.over / "apps.json", {"hub": {"name": "Overarch"}, "apps": self.apps})

    def client(self, env=None):
        self.write()
        return Client(self.over / "link" / "server.py", env)

    def clean(self):
        shutil.rmtree(self.root, ignore_errors=True)


class Client:
    """Talks to the server as Claude does."""

    def __init__(self, server: Path, env=None):
        self.p = subprocess.Popen([sys.executable, "-E", str(server)], stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                                  env={**os.environ, **(env or {})}, creationflags=0x08000000)
        self.q, self.n, self.err = queue.Queue(), 0, []
        threading.Thread(target=lambda: [self.q.put(x) for x in self.p.stdout] and None, daemon=True).start()
        threading.Thread(target=lambda: self.err.extend(self.p.stderr), daemon=True).start()

    def raw(self, line: bytes):
        self.p.stdin.write(line + b"\n")
        self.p.stdin.flush()

    def next(self, seconds=60):
        return json.loads(self.q.get(timeout=seconds))

    def ask(self, method, params=None, seconds=60):
        self.n += 1
        self.raw(json.dumps({"jsonrpc": "2.0", "id": self.n, "method": method, "params": params or {}}).encode())
        return self.next(seconds)

    def hello(self, version="2025-11-25"):
        r = self.ask("initialize", {"protocolVersion": version, "capabilities": {}, "clientInfo": {"name": "t", "version": "1"}})
        self.raw(b'{"jsonrpc":"2.0","method":"notifications/initialized"}')
        return r["result"]

    def tool(self, name, seconds=120, **args):
        """(is_error, text)"""
        r = self.ask("tools/call", {"name": name, "arguments": args}, seconds)
        if "error" in r:
            return True, "PROTOCOL " + r["error"]["message"]
        return r["result"]["isError"], "\n".join(c.get("text", f"[{c['type']}]") for c in r["result"]["content"])

    def end(self):
        try:
            self.p.stdin.close()
        except OSError:
            pass
        return self.p.wait(10)


def foley_files(d: Path):
    (d / "data").mkdir(parents=True)
    db = sqlite3.connect(d / "data" / "index.db")
    db.executescript("""CREATE TABLE files(id INTEGER PRIMARY KEY, name, title, type, path, source, tags, author, url, lic, grp, lic_from, lic_note,
      seconds, width, height, hidden, lead);
      CREATE VIRTUAL TABLE words USING fts5(title, name, tags, folder, author); CREATE TABLE uses(file, project, path);""")
    rows = [(1, "door_open.wav", "Door open", "sound", "sounds/door_open.wav", "Freesound", "door wood", "Ann", "https://example.org/1", "CC BY 4.0", "credit", "page", "", 1.5, None, None, 0, 1),
            (2, "hidden_door.wav", "Hidden door", "sound", "x", "x", "", "", "", "", "unknown", "", "", 2, None, None, 1, 1)]
    db.executemany(f"INSERT INTO files VALUES({','.join('?' * 18)})", rows)
    db.executemany("INSERT INTO words(rowid,title,name,tags,folder,author) VALUES(?,?,?,?,?,?)", [(r[0], r[2], r[1], r[6], "", r[7]) for r in rows])
    db.execute("INSERT INTO uses VALUES(1,'My game','assets/door.wav')")
    db.commit()
    db.close()
    m = sqlite3.connect(d / "data" / "mine.db")
    m.executescript("CREATE TABLE stars(path); CREATE TABLE collections(id INTEGER PRIMARY KEY, name); CREATE TABLE members(coll, path);"
                    "INSERT INTO collections VALUES(1,'Doors'); INSERT INTO members VALUES(1,'sounds/door_open.wav');")
    m.commit()
    m.close()
