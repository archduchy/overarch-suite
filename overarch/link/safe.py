"""What every app's tools share: reading a file only inside its folder, running a helper without a shell, checking the
inputs, and answers that stay a sensible size. Standard library only."""
from __future__ import annotations

import ctypes
import json
import os
import re
import stat
import subprocess
import sys
import threading
from datetime import datetime
from pathlib import Path

NO_CONSOLE = 0x08000000
FILE_CAP = 20_000_000
OUT_CAP = 20_000_000      # what a helper may print
ERR_CAP = 1_000_000       # and how much of its errors is kept: the end
ANSWER_CAP = 40_000       # characters of one answer: about a third of what Claude Code takes at most
HIDDEN = "[hidden]"
KEYS = (  # what opens something: a board link's secret, Commons' host key, a sign-in secret, keys and tokens
    (re.compile(r"(/b/[\w-]{1,80}#)[\w-]{4,}"), rf"\1{HIDDEN}"), (re.compile(r"(#host=)[\w-]{4,}"), rf"\1{HIDDEN}"),
    (re.compile(r"\botpauth://\S+", re.I), HIDDEN),
    (re.compile(r"\b(?:sk-[\w-]{16,}|gh[pousr]_\w{20,}|github_pat_\w{20,}|xox[abprs]-[\w-]{10,}|(?:AKIA|ASIA)[0-9A-Z]{16}\b)"), HIDDEN))
WORD, PIECE = re.compile(r"[A-Z]?[a-z]{3,}"), re.compile(r"\d{0,3}[A-Za-z]+\d{0,4}")
OPENS = re.compile(r"token|secret|api|auth|session|passw|credential|bearer|licen[cs]e", re.I)


def _a_name(m) -> bool:
    """347142_Knocking_on_Door_Rattle_knob.wav is a file's name, not a token: pieces of different length, mostly made of words
    that can be spoken. Where digits stand inside a piece, a long piece is no word, or the name itself speaks of a key, it stays hidden."""
    pieces = [p for p in re.split(r"[_-]+", m[0]) if p]
    if len({len(p) for p in pieces}) < 3 or OPENS.search(m[0]) or not ("_" in m[0] or re.match(r"\.[A-Za-z0-9]{2,5}\b", m.string[m.end():m.end() + 8])):
        return False
    if not all(p.isdigit() or PIECE.fullmatch(p) for p in pieces):
        return False

    def words(s):
        return sum(len(w) for w in WORD.findall(s) if re.search("[aeiouyAEIOUY]", w) and not re.search("[^aeiouyAEIOUY]{5}", w))
    return all(len(p) < 9 or (p.isupper() or 5 * words(p) >= 3 * sum(map(str.isalpha, p))) for p in pieces) \
        and 1.6 * words(m[0]) >= sum(len(p) for p in pieces if not p.isdigit())


MIX = re.compile(r"(?<![\w-])(?=[\w-]{0,200}\d)(?=[\w-]{0,200}[a-z])(?=[\w-]{0,200}[A-Z])[\w-]{32,}")
SECRETS = (  # and what people write down in a chat or on a board
    (re.compile(r"\b[A-Z2-7]{26,}\b"), HIDDEN), (re.compile(r"\b(?:[A-Z2-7]{4}[ -]){6,15}[A-Z2-7]{2,4}\b"), HIDDEN),
    (MIX, lambda m: m[0] if _a_name(m) else HIDDEN),
    (re.compile(r"(\bPIN\b(?:\W{1,5}[a-z]{1,20}){0,3}\W{1,5})\d(?:[ -]?\d){3,11}\b", re.I), rf"\1{HIDDEN}"),
    (re.compile(r"\b\d{4,12}(?=\W{1,5}(?:is|=)\W{1,5}(?:[a-z]{1,20}\W{1,5}){0,2}PIN\b)", re.I), HIDDEN),
    (re.compile(r"\b((?:password|passcode|passphrase|passwort|pwd)\b[\"'”’]?\s{0,5}(?:is\b|was\b|[:=])\s{0,5})"
                r"(?!(?:not|now|never|always|too|still|only|required|needed|missing|empty|wrong|incorrect|correct|invalid|optional|set|stored|"
                r"saved|kept|hidden|asked|a|an|the|in|on|for|by)(?![\w-]))(?:[\"'“‘][^\"'”’\n]{1,80}[\"'”’]?|[^\s,;]+)", re.I), rf"\1{HIDDEN}"),
    (re.compile(r"\b((?:password|passcode|passphrase|passwort|pwd)\s{1,5})(?=[^\s\d]{0,60}\d)\S+", re.I), rf"\1{HIDDEN}"))
CONTROL = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f\ud800-\udfff]")


class Refused(Exception):
    """Something Claude is told in one plain sentence. Anything else is a fault and goes to stderr."""


def log(text: str) -> None:
    try:
        print(text, file=sys.stderr, flush=True)
    except (OSError, ValueError):
        pass


# ---- files ---------------------------------------------------------------------------------------------------------------
def inside(root: Path, *parts: str) -> Path:
    """A path below root after every link is followed. The parts come from code or from a list the app itself keeps."""
    base = os.path.realpath(root)
    full = os.path.realpath(os.path.join(base, *parts))
    if os.path.normcase(full) != os.path.normcase(base) and not os.path.normcase(full).startswith(
            os.path.normcase(base).rstrip("\\/") + os.sep):
        raise Refused("That file lies outside the app's folder.")
    return Path(full)


def read_text(root: Path, *parts: str, cap=FILE_CAP) -> str | None:
    """None when it is not there."""
    p = inside(root, *parts)
    try:
        st = os.stat(p)
        if not stat.S_ISREG(st.st_mode):
            return None
        if st.st_size > cap:
            raise Refused(f"{p.name} is too large to read here.")
        return p.read_bytes().decode("utf-8-sig", "replace")
    except FileNotFoundError:
        return None
    except OSError as e:
        raise Refused(f"{p.name} can't be read right now ({e.strerror or type(e).__name__}).") from None


def read_json(root: Path, *parts: str):
    t = read_text(root, *parts)
    if t is None:
        return None
    try:
        return json.loads(t)
    except (ValueError, RecursionError):
        raise Refused(f"{parts[-1]} is damaged, so it can't be read.") from None


# ---- helpers -------------------------------------------------------------------------------------------------------------
def python_exe(app) -> str:
    """The Python with a console that belongs to the one the app is started with."""
    return str(app.exe.with_name("python.exe")) if app.python else sys.executable


class TooLong(Refused):
    pass


FILE_MEMORY, MEDIA_MEMORY = 1_400_000_000, 3_000_000_000  # for a helper that reads game files, and one that works on pictures and sound


class Job:
    """A Windows job around a helper: ending it also ends what the helper started itself (Relay's reading asks Windows through
    a program of its own). Closing it does the same, so nothing of a call outlives the call."""

    def __init__(self, p, memory=None):
        k = self.k = ctypes.WinDLL("kernel32", use_last_error=True)
        k.CreateJobObjectW.restype = ctypes.c_void_p
        self.h = ctypes.c_void_p(k.CreateJobObjectW(None, None))
        info = (ctypes.c_uint64 * 18)()  # JOBOBJECT_EXTENDED_LIMIT_INFORMATION, 144 bytes; the flags are its third field
        info[2] = 0x2000                 # KILL_ON_JOB_CLOSE
        if memory:                       # Windows gives no program in it more than that
            info[2], info[14] = 0x2100, memory
        ok = (self.h and k.SetInformationJobObject(self.h, 9, ctypes.byref(info), ctypes.sizeof(info))
              and k.AssignProcessToJobObject(self.h, ctypes.c_void_p(int(p._handle))))
        self.loose = "" if ok else ctypes.WinError(ctypes.get_last_error()).strerror  # why what it starts would outlive it

    def close(self) -> None:
        h, self.h = self.h, None
        if h:
            self.k.CloseHandle(h)


def run(cmd: list[str], cwd: Path, seconds: float, feed: str | None = None, cancel: threading.Event | None = None,
        env: dict | None = None, codes=(0,), memory: int | None = None) -> str:
    """Its output. No shell, no window, a time limit, ended with everything it is still doing when the call is cancelled.
    memory: the most bytes it may take, for helpers that read files nobody has checked."""
    e = {k: v for k, v in os.environ.items() if not k.upper().startswith(("PYTHON", "NODE_"))}
    e.update({"PYTHONIOENCODING": "utf-8", "PYTHONDONTWRITEBYTECODE": "1", **(env or {})})
    try:
        p = subprocess.Popen(cmd, cwd=str(cwd), stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                             creationflags=NO_CONSOLE, env=e)
    except OSError as x:
        raise Refused(f"A part of the app could not be started ({x.strerror or type(x).__name__}).") from None
    job = Job(p, memory)
    if job.loose and p.poll() is None:
        log(f"a helper's own programs are not tied to it: {job.loose}")
    done, late = threading.Event(), []

    def watch():
        end = seconds
        while end > 0 and not done.wait(0.1):
            end -= 0.1
            if cancel is not None and cancel.is_set():
                break
        if not done.is_set():
            late.append(True)
            job.close()  # our own helper, which only reads
            p.kill()
    t = threading.Thread(target=watch, daemon=True)
    t.start()
    out, err, big = bytearray(), bytearray(), False

    def give():
        try:
            with p.stdin:
                p.stdin.write((feed or "").encode("utf-8"))
        except OSError as x:
            log(f"a helper ended before it had read everything: {x}")

    def hear():
        with p.stderr:
            while b := p.stderr.read1(65536):
                err.extend(b)
                del err[:-ERR_CAP]
    others = [threading.Thread(target=f, daemon=True) for f in (give, hear)]
    try:
        for x in others:
            x.start()
        with p.stdout:
            while b := p.stdout.read1(65536):
                out += b
                if len(out) > OUT_CAP:
                    big = True
                    job.close()
                    p.kill()
                    break
        p.wait()
        for x in others:
            x.join()
    finally:
        done.set()
        t.join()
        job.close()
    if late:
        raise TooLong("That took too long, so it was stopped.")
    if big:
        raise Refused("The answer is too large.")
    if p.returncode not in codes and memory and b"MemoryError" in err:
        raise Refused(f"That needs more memory than a helper may take ({memory / 1e9:.1f} GB). The file is damaged, or too much for one call.")
    if p.returncode not in codes:
        said = err.decode("utf-8", "replace").strip()
        log(said[-2000:])
        last = [x for x in said.splitlines() if x.strip()][-1:] or [""]
        raise Refused(f"The app could not answer that. {clean(last[0])[:300]}".strip())
    if err.strip():
        log(err.decode("utf-8", "replace").strip()[-2000:])
    return out.decode("utf-8", "replace")


# ---- texts ---------------------------------------------------------------------------------------------------------------
def clean(s) -> str:
    return CONTROL.sub(" ", str(s))


def line(s, most=300) -> str:
    s = " ".join(clean(s or "").split())
    return s if len(s) <= most else s[:most - 1] + "…"


def hide(text: str, secrets=True, known=None) -> str:
    """The last look at every answer. The files that hold keys are never opened; this is for one that somebody typed.
    secrets=False for books and designs: a made-up password in a story is the person's work, not a secret.
    known(token): whether a long mix of letters and digits is a name in the app's own list of files (listed.py)."""
    for find, put in KEYS + (SECRETS if secrets else ()):
        text = find.sub((lambda m: m[0] if known(m[0]) else put(m)) if known and find is MIX else put, text)
    return text


def when(v) -> str:
    """A time for people: 2026-12-28 10:15 PM."""
    try:
        if isinstance(v, (int, float)) and not isinstance(v, bool):
            d = datetime.fromtimestamp(v / 1000 if v > 1e11 else v)
        else:
            d = datetime.fromisoformat(str(v).replace("Z", "+00:00"))
            d = d.astimezone() if d.tzinfo else d
        return f"{d:%Y-%m-%d} {d.hour % 12 or 12}:{d:%M} {'AM' if d.hour < 12 else 'PM'}"
    except (ValueError, OverflowError, OSError):
        return ""


def cut(text: str, hint="Ask for less, or for the next part.") -> str:
    text = clean(text)
    if len(text) <= ANSWER_CAP:
        return text
    return text[:ANSWER_CAP].rsplit("\n", 1)[0] + f"\n\n[Cut here: {len(text):,} characters in all. {hint}]"


# ---- inputs --------------------------------------------------------------------------------------------------------------
def check(schema: dict, v, name="arguments", depth=0) -> None:
    """The part of JSON Schema our own tools use. Anything not named in it is refused."""
    if depth > 8:
        raise Refused(f"{name} is nested too deep.")
    kind = schema.get("type")
    ok = {"object": lambda: isinstance(v, dict), "array": lambda: isinstance(v, list), "string": lambda: isinstance(v, str),
          "integer": lambda: type(v) is int, "boolean": lambda: type(v) is bool,
          "number": lambda: type(v) in (int, float) and v == v and abs(v) != float("inf")}.get(kind, lambda: False)()
    if not ok:
        raise Refused(f"{name} has to be {'an' if kind[:1] in 'aio' else 'a'} {kind}.")
    if kind == "object":
        props = schema.get("properties", {})
        for k in schema.get("required", []):
            if k not in v:
                raise Refused(f"{name} needs “{k}”.")
        for k, x in v.items():
            if k not in props:
                if schema.get("additionalProperties") is True:
                    _any(x, line(k, 40), depth + 1)
                    continue
                raise Refused(f"{name} has no “{line(k, 40)}”. It takes: {', '.join(props) or 'nothing'}.")
            check(props[k], x, k, depth + 1)
    elif kind == "array":
        if not schema.get("minItems", 0) <= len(v) <= schema.get("maxItems", 100):
            raise Refused(f"{name} needs {schema.get('minItems', 0)} to {schema.get('maxItems', 100)} entries.")
        for n, x in enumerate(v, 1):
            check(schema["items"], x, f"{name}, entry {n},", depth + 1)
    elif kind == "string":
        if len(v) > schema.get("maxLength", 200) or len(v) < schema.get("minLength", 0):
            raise Refused(f"{name} has to be {schema.get('minLength', 0)} to {schema.get('maxLength', 200)} characters long.")
        if CONTROL.search(v):
            raise Refused(f"{name} has a character in it that can't be used.")
        if "enum" in schema and v not in schema["enum"]:
            raise Refused(f"{name} has to be one of: {', '.join(schema['enum'])}.")
        if "pattern" in schema and not re.fullmatch(schema["pattern"], v):
            raise Refused(f"{name} doesn't have the right form.")
    elif kind in ("integer", "number") and not schema.get("minimum", 0) <= v <= schema.get("maximum", 1_000_000):
        raise Refused(f"{name} has to be from {schema.get('minimum', 0)} to {schema.get('maximum', 1_000_000)}.")


def _any(v, name: str, depth: int) -> None:
    """A value nobody described: only its depth and its characters are looked at."""
    if depth > 8:
        raise Refused(f"{name} is nested too deep.")
    if isinstance(v, str) and CONTROL.search(v):
        raise Refused(f"{name} has a character in it that can't be used.")
    for x in v.values() if isinstance(v, dict) else v if isinstance(v, list) else ():
        _any(x, name, depth + 1)


def obj(required=(), **props) -> dict:
    return {"type": "object", "properties": props, "required": list(required), "additionalProperties": False}


def text(about, most=200, **more) -> dict:
    return {"type": "string", "description": about, "minLength": 1, "maxLength": most, **more}


def number(about, low=0, high=1_000_000) -> dict:
    return {"type": "integer", "description": about, "minimum": low, "maximum": high}


def decimal(about, low=0.0, high=1_000_000.0) -> dict:
    return {"type": "number", "description": about, "minimum": low, "maximum": high}


def path(about) -> dict:
    """A path a session names. The tool gives it to folders.read_path or folders.write_path."""
    return text(about, 1000)


def many(about, one: dict, most=100, least=1) -> dict:
    return {"type": "array", "description": about, "items": one, "minItems": least, "maxItems": most}


def choice(about, *of) -> dict:
    return {"type": "string", "description": about, "enum": list(of)}


def flag(about) -> dict:
    return {"type": "boolean", "description": about}


class Tool:
    """What every tool of an app is made of. Tools make theirs with tool.Tool, which adds `now`; this part stays as it is, see there."""
    now = None

    def __init__(self, name: str, about: str, schema: dict, fn, changes=False, long=False):
        self.name, self.about, self.schema, self.fn, self.changes, self.long = name, about, schema, fn, changes, long

    def listed(self) -> dict:
        s = self.schema
        if self.long:
            job, own = "true: start it, answer a job number at once; see overarch's job_status", s.get("properties", {}).get("background")
            s = {**s, "properties": {**s.get("properties", {}), "background": {"type": ["string", "boolean"], "description": f"{own.get('description', '')}. Or {job}"} if own else flag(job)}}
        return {"name": self.name, "changes": self.changes, "description": self.about, "inputSchema": s}
