"""The base of the link as it was in 2.2.0 and 2.3.0, small: what a session that was opened then has in its memory. For
test_update.py, which lays the files of today over it while it runs.

server.py and tools.py are cut down to one call after the other, app_tools, read_app and change_app. How they load a group at its
first use, keep it, and keep what failed is word for word the old way. safe.py is today's with the old Tool put back, and the
modules with tools are today's that take Tool from there again; folders.py, jobs.py and whole.py haven't changed."""
import ast
from pathlib import Path

SERVER = r'''
import json, os, sys
sys.dont_write_bytecode = True
sys.path[0] = os.path.dirname(os.path.dirname(os.path.realpath(__file__)))
import traceback
from pathlib import Path
out, sys.stdout = sys.stdout.buffer, sys.stderr
sys.stderr.reconfigure(encoding="utf-8", errors="replace")
from link import safe, tools
from hub import winapi
t = tools.Tools(Path(__file__).resolve().parent.parent)
for raw in sys.stdin.buffer:
    m = json.loads(raw)
    if "id" not in m:
        continue
    r = {"protocolVersion": "2025-11-25", "serverInfo": {"name": "overarch", "version": "old"}}
    if m["method"] == "tools/call":
        try:
            text, bad = t.call(m["params"]["name"], m["params"]["arguments"])
        except safe.Refused as e:
            text, bad = str(e), True
        except Exception:
            traceback.print_exc(file=sys.stderr)
            text, bad = "Something went wrong in Overarch's link.", True
        r = {"content": [{"type": "text", "text": text}], "isError": bad}
    out.write(json.dumps({"jsonrpc": "2.0", "id": m["id"], "result": r}).encode() + b"\n")
    out.flush()
t.close()
os._exit(0)
'''

TOOLS = r'''
from __future__ import annotations
import importlib, json, os, re, sys, threading, traceback
from pathlib import Path
from types import SimpleNamespace
from hub.registry import Registry
from . import folders, jobs
from .safe import Refused, Tool, check, cut, hide, line, log

SMALL = {"easel": "EASEL", "keystone": "KEYSTONE", "marquee": "CHECKPOINT", "foley": "FOLEY", "airtime": "AIRTIME", "commons": "COMMONS", "relay": "RELAY"}
GROUPS = ("pics", "taste", "shelf", "fx", "models", "desk")
ME = "overarch"


class Tools:
    PASSED = ("emboss", "armature")

    def __init__(self, root):
        self.root, self.reg, self._through = root, Registry(root / "apps.json"), {}
        folders.begin(root, os.getcwd())
        self._own, self._broken = {}, {}
        self.me = SimpleNamespace(id=ME, name="Overarch", folder=root, python=False, exe=Path(sys.executable), missing=lambda: "")

    def through(self, id):
        if id not in self._through:
            self._through[id] = getattr(importlib.import_module(f"link.{id}"), id.title())()
        return self._through[id]

    def _module(self, id, name):
        try:
            m = importlib.import_module(name)
            tools = m.TOOLS
            if not isinstance(tools, (list, tuple)) or not all(isinstance(t, Tool) for t in tools):
                raise TypeError("TOOLS has to be a list of safe.Tool")
        except (Exception, SystemExit) as e:
            log(traceback.format_exc())
            self._broken.setdefault(id, []).append(f"{name} can't be loaded: {type(e).__name__}: {line(e, 300)}")
            return []
        return list(tools)

    def own(self, id):
        if id not in self._own:
            here = self.root / "link"
            if id == ME:
                every = []
                for name in GROUPS:
                    if (here / f"{name}.py").is_file() or (here / name / "__init__.py").is_file():
                        every += self._module(id, f"link.{name}")
            else:
                every = list(getattr(importlib.import_module("link.small"), SMALL[id])) if id in SMALL else []
                if re.fullmatch(r"[a-z][a-z0-9_]*", id) and (here / "apps" / f"{id}.py").is_file():
                    every += self._module(id, f"link.apps.{id}")
            kept = {}
            for t in every:
                kept.setdefault(t.name, t)
            self._own[id] = list(kept.values())
        return self._own[id]

    def call(self, name, a):
        app = self.me if a["app"] == ME else self.reg.get(a["app"])
        own = self.own(app.id)
        if name == "app_tools":
            every = [t.listed() for t in own] + (self.through(app.id).listed(app) if app.id in self.PASSED else [])
            return cut("\n".join(f"- {t['name']}: {json.dumps(t)[:80]}" for t in every)
                       + "".join(f"\nNot all of them are here: {x}" for x in self._broken.get(app.id, []))), False
        args, changing = a.get("arguments", {}), name == "change_app"
        t = next((t for t in own if t.name == a["tool"]), None)
        if t is None and app.id in self.PASSED:
            content, bad = self.through(app.id).call(app, a["tool"], args, changing, threading.Event())
            return "\n".join(c.get("text", "") for c in content), bad
        if t is None:
            raise Refused(f"{app.name} has no tool “{a['tool']}”.")
        check(t.schema, args)
        with folders.listen() as call:
            if not t.changes:
                folders.new_only()
            else:
                from . import study
                if t.name not in study.MAY:
                    folders.no_study()
            try:
                r = t.fn(app, args, threading.Event())
            except Refused:
                raise
            except Exception as e:
                log(traceback.format_exc())
                raise Refused(f"“{t.name}” of {app.name} broke: {type(e).__name__}: {e}") from None
            r = {"text": r} if isinstance(r, str) else r
            files = [f["path"] for f in call.files()]
            NOW
        return cut(hide("\n".join([r.get("text", ""), *map(str, r.get("problems") or []), *files]))), bool(r.get("problems"))

    def close(self):
        if "emboss" in self._through:
            self._through["emboss"].close()
'''

LISTED = '''
    def listed(self) -> dict:
        return {"name": self.name, "changes": self.changes, "description": self.about, "inputSchema": self.schema}
'''
TOOL_220 = '''class Tool:
    def __init__(self, name: str, about: str, schema: dict, fn, changes=False, long=False):
        self.name, self.about, self.schema, self.fn, self.changes, self.long = name, about, schema, fn, changes, long
''' + LISTED
TOOL_230 = '''WRITTEN = "files"


class Tool:
    def __init__(self, name: str, about: str, schema: dict, fn, changes=False, long=False, now=None):
        self.name, self.about, self.schema, self.fn, self.changes, self.long, self.now = name, about, schema, fn, changes, long, now
''' + LISTED
NOW_230 = '''from .safe import WRITTEN
            if t.now is WRITTEN and not files:
                files = ["As it stands now: no file was written."]
            elif t.changes and callable(t.now):
                files.append(f"As it stands now: {t.now(app, args, r)}")'''

# What the groups may take from the parts of the base that such a session has in memory. Nothing is ever added here.
BASE = {
    "safe": """ANSWER_CAP CONTROL ERR_CAP FILE_CAP FILE_MEMORY HIDDEN Job KEYS MEDIA_MEMORY NO_CONSOLE OUT_CAP Refused SECRETS
        TooLong Tool _any check choice clean cut decimal flag hide inside line log many number obj path python_exe read_json
        read_text run text when""".split(),
    "folders": """CLOSED_DIRS CLOSED_FILES Call DEVICE KEPT_CAP LONGEST NotHere OWN _Now _call _chosen _closed _ending _find _guarded
        _keep _norm _plain _real _stamp _study _too_wide _under _where about_file allowed begin free_name given listen
        may_show new_only no_project no_study out pixels project read_folder read_path roots store take_back write
        write_folder write_path wrong""".split(),
    "jobs": """DAYS GRACE LIMIT LONGEST NUMBER PLACES _hold _mine _read _state _sweep _watch _write cancel every folder look main
        result say start wait""".split(),
}


class _Before(ast.NodeTransformer):
    """A module with tools as it was before link/tool.py was there; in 2.2.0 no tool had a `now`."""

    def __init__(self, version: str):
        self.plain = version == "2.2.0"

    def visit_ImportFrom(self, n):
        if n.module == "tool":
            n.module, n.names = "safe", [x for x in n.names if x.name != "WRITTEN" or not self.plain]
        return n if n.names else None

    def visit_Call(self, n):
        self.generic_visit(n)
        if self.plain and isinstance(n.func, ast.Name) and n.func.id == "Tool":
            n.keywords = [k for k in n.keywords if k.arg != "now"]
        return n


def lay(over: Path, version: str) -> None:
    """Turns the link of today that lies in this folder into the small old one."""
    link = over / "link"
    (link / "tool.py").unlink()
    for p in link.rglob("*.py"):
        s = p.read_text(encoding="utf-8")
        if "tool import " in s:
            p.write_text(ast.unparse(_Before(version).visit(ast.parse(s))), encoding="utf-8", newline="\n")
    s = (link / "safe.py").read_text(encoding="utf-8")
    s = s[:s.index("class Tool:")] + {"2.2.0": TOOL_220, "2.3.0": TOOL_230}[version]
    tools = TOOLS.replace("NOW\n", {"2.2.0": "pass", "2.3.0": NOW_230}[version] + "\n")
    for name, text in (("safe", s), ("tools", tools), ("server", SERVER)):
        (link / f"{name}.py").write_text(text, encoding="utf-8", newline="\n")
