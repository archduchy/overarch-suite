"""Runs a project's own simulator on throwaway copies of its folder, one for each what-if, and reads what it found.

The command comes only from project-shelf/commands.json, a file people write by hand; no tool of the link writes it, and no
tool's input can add a word to a command. Standard library only."""
from __future__ import annotations

import csv
import fnmatch
import glob
import io
import json
import math
import os
import re
import shutil
import sys
from pathlib import Path

from .. import folders
from ..safe import Refused, line, python_exe, run
from ..shelfkit import store as st

FILE = "commands.json"
PROGRAMS = ("node", "python", "lune")
COPY_BYTES, COPY_FILES = 300_000_000, 20_000
RESULT_CAP = 20_000_000
COMMANDS_CAP = 1_000_000
MOST_ROWS = 2000
SHAPE = {"about": str, "copy": str, "skip": list, "run": list, "env": dict, "seconds": (int, float), "result": dict}
RESULT = {"file": str, "rows": str, "name": list, "values": dict}
VALUE = {"at": str, "spread": str, "spread_is": str, "better": str}
EXAMPLE = '{"simulators": {"stages": {"about": "all stages", "copy": "tools/sim", "skip": ["out"], "run": ["node", "measure.js", "all"], "seconds": 600, ' \
          '"result": {"file": "out/*.json", "rows": "r.*", "name": ["map", "diff"], "values": {"margin": {"at": "m", "better": "more"}}}}}}'


def _shape(d, shape: dict, what: str, need=()) -> dict:
    if not isinstance(d, dict):
        raise Refused(f"{what} has to be an object.")
    for k, v in d.items():
        if k not in shape:
            raise Refused(f"{what} has an unknown part “{line(k, 40)}”. It takes: {', '.join(shape)}.")
        if not isinstance(v, shape[k]) or isinstance(v, bool):
            raise Refused(f"{what}: “{k}” has the wrong form.")
    if lack := [k for k in need if k not in d]:
        raise Refused(f"{what} lacks “{lack[0]}”.")
    return d


def simulators(shelf: st.Shelf) -> dict:
    """{name: its settings}, each one looked through. {} when the project names none."""
    if shelf.top is None:
        return {}
    p = Path(folders._find(str(shelf.root / FILE), False))
    try:
        if p.stat().st_size > COMMANDS_CAP:
            raise Refused(f"{p.as_posix()} is larger than {COMMANDS_CAP // 1_000_000} MB.")
        raw = p.read_bytes()
    except FileNotFoundError:
        return {}
    except OSError as e:
        raise Refused(f"{p.as_posix()} can't be read ({e.strerror}).") from None
    try:
        d = json.loads(raw.decode("utf-8-sig"))
    except (ValueError, RecursionError) as e:
        raise Refused(f"{p.as_posix()} is no proper JSON: {line(e, 120)}.") from None
    every = d.get("simulators", {}) if isinstance(d, dict) else None
    if not isinstance(every, dict):
        raise Refused(f"{p.as_posix()} has to look like {EXAMPLE}")
    for name, s in every.items():
        what = f"{FILE}, simulator “{line(name, 40)}”"
        _shape(s, SHAPE, what, ("copy", "run", "result"))
        if not s["run"] or not all(isinstance(x, str) and x and "\0" not in x for x in s["run"]):
            raise Refused(f"{what}: “run” is a list of words, the program first.")
        if s["run"][0] not in PROGRAMS:
            raise Refused(f"{what}: the program has to be one of {', '.join(PROGRAMS)}, not “{line(s['run'][0], 40)}”.")
        if not all(isinstance(v, str) and re.fullmatch(r"[A-Za-z_]\w{0,60}", k) and k.upper() not in ("PATH", "PATHEXT", "COMSPEC", "NODE_OPTIONS") and not k.upper().startswith("PYTHON")
                   for k, v in s.get("env", {}).items()):
            raise Refused(f"{what}: “env” holds names with texts, and none of PATH, NODE_OPTIONS or PYTHON*.")
        if not all(isinstance(x, str) and x and not re.search(r"[\\/]", x) for x in s.get("skip", [])):
            raise Refused(f"{what}: “skip” holds plain names of files or folders.")
        r = _shape(s["result"], RESULT, what + ", result", ("rows", "name", "values"))
        if ".." in r.get("file", "").replace("\\", "/").split("/") or os.path.isabs(r.get("file", "")) or ":" in r.get("file", ""):
            raise Refused(f"{what}: the result's file lies inside the copied folder.")
        if not r["name"] or not all(isinstance(x, str) for x in r["name"]) or not r["values"]:
            raise Refused(f"{what}: “name” is a list of fields, and “values” holds at least one.")
        for k, v in r["values"].items():
            v = _shape(v, VALUE, f"{what}, value “{line(k, 40)}”", ("at",))
            if v.get("spread_is", "plain") not in ("plain", "log2") or v.get("better", "more") not in ("more", "less"):
                raise Refused(f"{what}, value “{line(k, 40)}”: spread_is is plain or log2, better is more or less.")
    return every


def program(app, name: str) -> str:
    if name == "python":
        return python_exe(app) if app is not None else sys.executable
    found = shutil.which(name + ".exe") or shutil.which(name)
    if not found:
        raise Refused(f"{name} was not found on this PC, so the simulator can't run.")
    if not found.lower().endswith(".exe"):
        raise Refused(f"{name} is {Path(found).name} here, which only a command window can run. It has to be a program.")
    return found


def copy(src: Path, to: Path, skip: list, cancel) -> int:
    """The folder without what is skipped; links are left out. Its bytes."""
    size = files = 0
    for at, dirs, names in os.walk(src):
        dirs[:] = [d for d in dirs if d.lower() not in folders.CLOSED_DIRS and not any(fnmatch.fnmatch(d, x) for x in skip) and not os.path.islink(os.path.join(at, d))
                   and folders._norm(folders._real(os.path.join(at, d))) == folders._norm(os.path.join(at, d))]
        here = to / os.path.relpath(at, src)
        here.mkdir(parents=True, exist_ok=True)
        for n in names:
            p = os.path.join(at, n)
            if any(fnmatch.fnmatch(n, x) for x in skip) or os.path.islink(p) or folders.CLOSED_FILES.fullmatch(n):
                continue
            size, files = size + os.path.getsize(p), files + 1
            if size > COPY_BYTES or files > COPY_FILES:
                raise Refused(f"{src.as_posix()} is more than {COPY_BYTES // 1_000_000} MB or {COPY_FILES:,} files. Name what the simulator doesn't need under “skip” in {FILE}.")
            shutil.copyfile(p, here / n)
        if cancel is not None and cancel.is_set():
            raise Refused("Stopped.")
    return size


# ---- the result ------------------------------------------------------------------------------------------------------------------
def _step(v, part: str):
    if isinstance(v, dict):
        return v.get(part)
    if isinstance(v, list) and part.isdigit() and 1 <= int(part) <= len(v):
        return v[int(part) - 1]
    return None


def _get(v, path: str):
    for p in path.split("."):
        v = _step(v, p)
    return v


def _rows(v, parts: list, over: tuple) -> list[tuple]:
    if not parts:
        return [(*over, v)]
    p, rest = parts[0], parts[1:]
    if p != "*":
        return _rows(_step(v, p), rest, (*over, v))
    within = v if isinstance(v, list) else list(v.values()) if isinstance(v, dict) else []
    return [r for x in within for r in _rows(x, rest, (*over, v))]


def read(raw: str, how: dict, kind: str) -> dict:
    """{row name: {value name: (number, its spread or None)}}. A field a row lacks is looked for in what it stands in."""
    if kind == "csv":
        data = list(csv.DictReader(io.StringIO(raw)))
    else:
        try:
            data = json.loads(raw)
        except (ValueError, RecursionError) as e:
            raise Refused(f"The simulator's result is no proper JSON: {line(e, 120)}.") from None

    def field(chain, at):
        return next((x for v in reversed(chain) if (x := _get(v, at)) is not None), None)

    def num(x):
        try:
            x = float(x)
        except (TypeError, ValueError):
            return None
        return x if math.isfinite(x) else None
    out: dict = {}
    for chain in _rows(data, [p for p in how["rows"].split(".") if p], ()):
        name = " ".join(line(x, 40) for f in how["name"] if (x := field(chain, f)) is not None)
        got = {k: (n, num(field(chain, v["spread"])) if v.get("spread") else None) for k, v in how["values"].items() if (n := num(field(chain, v["at"]))) is not None}
        if name and got:
            if name in out:
                raise Refused(f"The result holds two rows called “{name}”. Put a field that tells them apart into “name” in {FILE}.")
            out[name] = got
        if len(out) > MOST_ROWS:
            raise Refused(f"The result has more than {MOST_ROWS} rows.")
    if not out:
        raise Refused(f"No row was found in the simulator's result. Look at “rows”, “name” and “values” in {FILE}.")
    return out


def play(app, s: dict, folder: Path, cancel) -> dict:
    """One run in a copy that is ready."""
    file = s["result"].get("file")
    before = {p: os.stat(p).st_mtime_ns for p in glob.glob(str(folder / file), recursive=True)} if file else {}
    said = run([program(app, s["run"][0]), *s["run"][1:]], folder, max(1, min(float(s.get("seconds", 600)), 3600)), cancel=cancel, env=s.get("env"), memory=6_000_000_000)
    if not file:
        return read(said, s["result"], "json")
    got = [p for p in glob.glob(str(folder / file), recursive=True) if before.get(p) != os.stat(p).st_mtime_ns]
    if not got:
        raise Refused(f"The simulator ran, but wrote no new {file}." + (f" Its last words: {line(said.strip()[-300:], 300)}" if said.strip() else ""))
    p = max(got, key=lambda x: os.stat(x).st_mtime_ns)
    if os.path.getsize(p) > RESULT_CAP:
        raise Refused(f"The simulator's result is larger than {RESULT_CAP // 1_000_000} MB.")
    return read(Path(p).read_text(encoding="utf-8-sig"), s["result"], "csv" if p.lower().endswith(".csv") else "json")


def verdict(old: tuple, new: tuple, how: dict) -> str:
    """"same", "chance" (the difference is within twice what the runs swing by themselves), "better" or "worse"."""
    (a, sa), (b, sb) = old, new
    if a == b:
        return "same"
    if sa is not None and sb is not None:
        far = abs(math.log2(b / a)) if how.get("spread_is") == "log2" and a > 0 and b > 0 else abs(b - a)
        if far < 2 * math.hypot(sa, sb):
            return "chance"
    return "better" if (b > a) == (how.get("better", "more") == "more") else "worse"
