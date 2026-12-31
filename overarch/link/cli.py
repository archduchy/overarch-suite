"""Overarch's link on the command line, for scripts: the same tools as over MCP, without Claude in between.

    python cli.py apps
    python cli.py tools <app> [word]        many: only their names; tools <app> <name> gives the inputs of one
    python cli.py guide [app]
    python cli.py run <app> <tool> [--in file.json | --json '{...}' | -] [--project folder]
    python cli.py batch <file.jsonl | -> [--project folder]
    python cli.py serve [--project folder]
    python cli.py check

Every answer is one JSON object on one line: {"ok", "text", "data", "files", "problems"}. Exit code 0: it really worked;
1: it did not; 2: the command line is wrong. All output is plain ASCII (other letters as \\uXXXX), so no console can spoil it.

batch and serve take one call a line: {"app": "foley", "tool": "search", "arguments": {...}, "id": anything}. Each gets one
answer line, in the same order, with its id (batch: and its line number). A bad line never stops the rest. serve stays as
long as its input is open. --project is the folder whose files the tools may use; without it, the current folder."""
from __future__ import annotations

import os
import sys

if __name__ == "__main__":
    sys.dont_write_bytecode = True
    sys.path[0] = os.path.dirname(os.path.dirname(os.path.realpath(__file__)))  # as in server.py: before the first library

import json
import threading
import time
import traceback
from pathlib import Path
from types import SimpleNamespace

ROOT = Path(os.path.realpath(__file__)).parent.parent
CAP = 48_000_000  # bytes of one input file, or of one line
HOW = __doc__.split("\n\n")[1]


class Wrong(Exception):
    """The command line itself is not right."""


class Gone(Exception):
    """Whoever reads the answers has stopped (`| head -1`): the end, with exit code 1 because not everything was read."""


def answer(ok: bool, text="", data=None, files=(), problems=(), **more) -> dict:
    return {**more, "ok": bool(ok), "text": text, "data": data or {}, "files": list(files), "problems": list(problems)}


def decode(raw: bytes, what: str) -> str:
    """UTF-8, or what PowerShell writes with > (UTF-16 with its mark)."""
    try:
        return raw.decode("utf-16" if raw[:2] in (b"\xff\xfe", b"\xfe\xff") else "utf-8-sig")
    except UnicodeDecodeError as e:
        raise Wrong(f"{what} is not UTF-8 text (byte {e.start + 1}). In PowerShell: Set-Content -Encoding utf8.") from None


def load(path: str) -> str:
    try:
        with open(path, "rb") as f:
            raw = f.read(CAP + 1)
    except OSError as e:
        raise Wrong(f"{path} can't be read: {e.strerror or e}.") from None
    if len(raw) > CAP:
        raise Wrong(f"{path} is over {CAP // 1_000_000} MB.")
    return decode(raw, path)


def parse(s: str, what: str, hint="") -> dict:
    try:
        d = json.loads(s)
    except (ValueError, RecursionError) as e:
        at = f" at line {e.lineno}, character {e.colno}: {e.msg}" if isinstance(e, json.JSONDecodeError) else ""
        raise Wrong(f"{what} is not JSON{at}.{hint}") from None
    if not isinstance(d, dict):
        raise Wrong(f"{what} has to be one JSON object, {{...}}.")
    return d


def options(argv: list[str]) -> tuple[list[str], dict]:
    """(the words, {"in", "json", "project"})"""
    words, opts, todo = [], {}, list(argv)
    while todo:
        w = todo.pop(0)
        name, eq, value = w.partition("=")
        if name in ("--in", "--json", "--project"):
            if not eq:
                if not todo:
                    raise Wrong(f"{name} needs a value.")
                value = todo.pop(0)
            if name[2:] in opts:
                raise Wrong(f"{name} is there twice.")
            opts[name[2:]] = value
        elif w.startswith("--"):
            raise Wrong(f"There is no {name}. There are --in, --json and --project.")
        else:
            words.append(w)
    return words, opts


class Line:
    def __init__(self, out, project: str | None):
        from .tools import Tools
        self.out = out
        self.tools = Tools(ROOT, project=project, way="cli", strict=project is not None)

    def say(self, d: dict) -> bool:
        raw = json.dumps(d, ensure_ascii=True, default=str).encode("ascii") + b"\n"
        try:
            self.out.write(raw)
            self.out.flush()
        except OSError as e:
            raise Gone from e
        return d["ok"]

    def pictures(self, r: dict, app: str, tool: str) -> None:
        """What an app (Emboss, Armature) sends as a picture goes into a file: a script can't use it in the middle of a text."""
        import base64

        from . import folders
        for c in r.pop("content", []):
            if c.get("type") == "image" and isinstance(c.get("data"), str):
                end = {"image/jpeg": ".jpg", "image/webp": ".webp", "image/gif": ".gif"}.get(c.get("mimeType"), ".png")
                r["files"].append(folders.write(None, base64.b64decode(c["data"]), name=f"{app}-{tool}{end}"))

    def run(self, app, tool, args, **more) -> dict:
        from .safe import Refused, hide
        from . import folders
        from .tools import WORKS
        try:
            if not isinstance(app, str) or not isinstance(tool, str):
                raise Refused("A call needs app and tool, both as text.")
            if not isinstance(args, dict):
                raise Refused("arguments has to be an object, {...}.")
            r = self.tools.do(app, tool, args)
            self.pictures(r, app, tool)
            return {**more, **self.tools.cleaned(app, r)}
        except Refused as e:
            why = hide(str(e), app not in WORKS and not isinstance(e, folders.NotHere))
            return answer(False, why, problems=[why], **more)
        except Exception as e:
            print(traceback.format_exc(), file=sys.stderr)
            why = f"The link itself broke: {type(e).__name__}. Its own words are on stderr."
            return answer(False, why, problems=[why], **more)

    def info(self, what: str, app="", word="") -> dict:
        from .safe import Refused
        t = self.tools
        try:
            if what == "apps":
                s = t.control.state()
                state = {r["id"]: r for r in s["apps"]}
                from .shared import USE
                every = [{"id": a.id, "name": a.name, "version": a.version.read(), "installed": not a.missing(),
                          "state": state.get(a.id, {}).get("state", "always there"), "use_for": USE.get(a.id, a.about)} for a in t.every()]
                return answer(not s["error"], t._apps(), {"apps": every}, problems=[s["error"]] if s["error"] else [])
            if what == "tools":
                x = t.app(app)
                every, note = t.tools_of(x)
                from .tools import FULL, by_name, shorten
                exact = [i for i in every if i["name"] == word]
                some = exact or by_name([i for i in every if word.lower() in (i["name"] + " " + i["description"]).lower()], word)
                says = f"{len(some)} of {len(every)} tools of {x.name}"
                if not exact and len(json.dumps(some)) > FULL:
                    says += f", without their inputs: `tools {x.id} <name>` gives those of one"
                    some = [{"name": i["name"], "changes": bool(i.get("changes")), "description": shorten(i["description"])} for i in some]
                return answer(True, says + "." + (f" {note}" if note else ""), {"tools": some})
            if what == "guide":
                return self.run("overarch", "guide", {"app": app} if app else {})
            r = self.run("overarch", "health", {})
            found = r["data"].get("apps", [])
            r["problems"] += [f"{d['app']}: {m}" for d in found if d["installed"] for m in d["missing"]]
            return {**r, "ok": r["ok"] and not r["problems"]}
        except Refused as e:
            return answer(False, str(e), problems=[str(e)])

    def one(self, raw: bytes, n: int | None = None) -> dict:
        """One line of batch or serve."""
        more = {} if n is None else {"line": n}
        try:
            if len(raw) > CAP:
                raise Wrong(f"The line is over {CAP // 1_000_000} MB.")
            m = parse(decode(raw, "The line"), "The line")
            if "id" in m:
                more["id"] = m["id"]
            if odd := set(m) - {"id", "app", "tool", "arguments", "args", "cmd", "word"}:
                raise Wrong(f"A call has no {', '.join(sorted(map(str, odd)))[:200]}. It has app, tool, arguments and id"
                            + ("; the project folder is chosen at the start, with --project." if "project" in odd else "."))
            if "cmd" in m:
                if m["cmd"] not in ("apps", "tools", "guide", "check"):
                    raise Wrong("cmd is one of apps, tools, guide, check.")
                return {**more, **self.info(m["cmd"], str(m.get("app", "")), str(m.get("word", "")))}
            return self.run(m.get("app"), m.get("tool"), m.get("arguments", m.get("args", {})), **more)
        except Wrong as e:
            return answer(False, str(e), problems=[str(e)], **more)


def lines(source):
    """(number, line) without the empty ones. UTF-16 can't be cut at its line ends as bytes, so such a file is read whole."""
    first = source.readline(CAP + 2)
    if first[:2] in (b"\xff\xfe", b"\xfe\xff"):
        whole = decode(first + source.read(CAP), "The input")
        every = (s.encode("utf-8") for s in whole.split("\n"))
    else:
        def rest():
            raw = first
            while raw:
                if len(raw) > CAP:  # the rest of it belongs to the same line
                    while (more := source.readline(CAP)) and not more.endswith(b"\n"):
                        pass
                yield raw
                raw = source.readline(CAP + 2)
        every = rest()
    for n, raw in enumerate(every, 1):
        if raw.strip(b"\xef\xbb\xbf \t\r\n"):
            yield n, raw


def arguments(opts: dict, dash: bool) -> dict:
    if ("in" in opts) + ("json" in opts) + dash > 1:
        raise Wrong("Give the arguments once: --in file.json, --json '{...}' or - for the input.")
    if "in" in opts:
        return parse(load(opts["in"]), opts["in"])
    if "json" in opts:
        return parse(opts["json"], "--json", " Windows PowerShell takes the quotes away: use --in file.json, or write \\\" for each quote.")
    if dash:
        raw = sys.stdin.buffer.read(CAP + 1)
        if len(raw) > CAP:
            raise Wrong(f"The input is over {CAP // 1_000_000} MB.")
        return parse(decode(raw, "The input"), "The input")
    return {}


def watch(rest) -> None:
    """An update ends a long batch or serve, as it ends the server. Never with exit code 0: not everything was done."""
    while not rest():
        time.sleep(1)
    print("Overarch is being updated or removed; the command line ends now.", file=sys.stderr, flush=True)
    os._exit(1)


def work(argv: list[str], out) -> int:
    if not argv:
        return 0 if Line.say(SimpleNamespace(out=out), answer(True, "This is how:\n" + HOW)) else 1
    words, opts = options(argv)
    cmd = words.pop(0) if words else ""
    counts = {"apps": (0, 0), "tools": (1, 2), "guide": (0, 1), "run": (2, 3), "batch": (1, 1), "check": (0, 0), "serve": (0, 0)}
    if cmd not in counts:
        raise Wrong((f"There is no command “{cmd[:40]}”. " if cmd else "") + "This is how:\n" + HOW)
    low, high = counts[cmd]
    if not low <= len(words) <= high or cmd == "run" and len(words) == 3 and words[2] != "-":
        raise Wrong(f"{cmd} is not used like that. This is how:\n" + HOW)
    if cmd != "run" and ("in" in opts or "json" in opts):
        raise Wrong(f"--in and --json belong to run, not to {cmd}.")
    args = arguments(opts, len(words) == 3) if cmd == "run" else {}
    source = None
    if cmd in ("batch", "serve"):
        try:
            source = sys.stdin.buffer if cmd == "serve" or words[0] == "-" else open(words[0], "rb")
        except OSError as e:
            raise Wrong(f"{words[0]} can't be read: {e.strerror or e}.") from None
    from . import server
    if server.rest():
        out.write(json.dumps(answer(False, m := "Overarch is being updated right now. Try again in a minute.", problems=[m])).encode() + b"\n")
        out.flush()
        return 1
    threading.Thread(target=watch, args=(server.rest,), daemon=True).start()
    here = Line(out, opts.get("project"))
    try:
        if cmd == "run":
            return 0 if here.say(here.run(words[0], words[1], args)) else 1
        if source is None:
            return 0 if here.say(here.info(cmd, *words)) else 1
        good = bad = 0
        for n, raw in lines(source):
            if here.say(here.one(raw, n if cmd == "batch" else None)):
                good += 1
            else:
                bad += 1
        if cmd == "batch":
            print(f"{good} worked, {bad} did not.", file=sys.stderr)
            return 0 if good and not bad else 1
        return 0
    finally:
        here.tools.close()


def main() -> int:
    out = os.fdopen(os.dup(1), "wb")  # answers only: whatever a library prints goes to stderr
    os.dup2(2, 1)
    try:
        return work(sys.argv[1:], out)
    except Gone:
        return 1
    except Exception as e:
        plain = isinstance(e, Wrong) or type(e).__name__ == "Refused"
        if not plain:
            print(traceback.format_exc(), file=sys.stderr)
        why = str(e) if plain else f"The link itself broke: {type(e).__name__}. Its own words are on stderr."
        try:
            out.write(json.dumps(answer(False, why, problems=[why])).encode() + b"\n")
            out.flush()
        except OSError:
            pass
        return 2 if isinstance(e, Wrong) else 1


if __name__ == "__main__":
    from link.cli import main as run  # under its own name, so its relative imports work
    code = run()
    try:
        sys.stdout.flush()
        sys.stderr.flush()
    except (OSError, ValueError):
        pass
    os._exit(code)
