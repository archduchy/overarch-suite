"""Loads the content project's own code, read-only, so both programs work things out the same way.

Used only inside a helper process (reader.py, decide.py) that has guard.install()ed first, never in the window.
approvals.py, qa_rerun.py and ideas.py are the real files. server.py and poster.py are real too, but what they import for
posting, sign-ins, live reads and sounds is replaced by empty stand-ins: a call into one of those fails instead of
doing something. The few constants needed from them are read from their text."""
from __future__ import annotations

import ast
import hashlib
import io
import json
import sys
import types
from pathlib import Path

NEEDED = {  # what this app calls; when one is gone the project has changed and that part is shown as unavailable
    "approvals": ("valid_id", "no_post_reason", "stamp", "export_of", "record", "read_log", "posted_rows", "posting_mode", "blockers",
                  "gate", "music_gate", "latest", "never_post", "ID_RE", "NO_POST_BRANDS", "DECISIONS", "USER_CHECKS"),
    "server": ("scan_videos", "analytics", "voice_table"),
    "poster": ("schedule_view", "read_ledger", "pair_state", "config", "captions", "episode"),
    "ideas": ("rank",),
}


PLATFORMS = ("tiktok", "youtube", "instagram")


class Stub(types.ModuleType):
    """A module with nothing in it. Asking for a function gives one that refuses."""

    def __getattr__(self, name):
        if name.startswith("__"):
            raise AttributeError(name)

        def refused(*a, **k):
            raise RuntimeError(f"{self.__name__}.{name} is not available here")
        return refused


def constant(path: Path, name: str):
    """The value of `NAME = <literal>` in a file, without running it."""
    for node in ast.parse(path.read_text(encoding="utf-8")).body:
        if isinstance(node, ast.Assign) and any(isinstance(t, ast.Name) and t.id == name for t in node.targets):
            return ast.literal_eval(node.value)
    raise LookupError(f"{name} is not in {path.name}")


def stub(name: str, **values) -> None:
    m = Stub(name)
    m.__dict__.update(values)
    sys.modules[name] = m


def check(module, name: str):
    missing = [f for f in NEEDED[name] if f not in vars(module)]
    if missing:
        raise RuntimeError(f"{name}.py no longer has {', '.join(missing)}")
    return module


class Once:
    """open() for the project's code during one reading: a text file is read from the disk once and answered from memory
    after that (it asks for the same few files hundreds of times). marks() doesn't use it, so a file that changes
    meanwhile is still noticed, and deciding (decide.py) reads everything fresh."""

    def __init__(self):
        self.held = {}

    def __call__(self, file, mode="r", *a, **k):
        if mode != "r" or a:
            return open(file, mode, *a, **k)
        key = (file, *sorted(k.items()))
        if key not in self.held:
            with open(file, **{**k, "newline": ""}) as f:
                self.held[key] = f.read()
        return io.StringIO(self.held[key], k.get("newline"))


def approvals(code: Path):
    """The approval rules. Imports nothing but Python's own modules."""
    sys.path.insert(0, str(code / "tools" / "dashboard"))
    import approvals as m
    if Path(m.__file__).resolve() != (code / "tools" / "dashboard" / "approvals.py").resolve():
        raise RuntimeError("approvals.py came from somewhere else")
    return check(m, "approvals")


def dashboard(code: Path):
    t = code / "tools"
    approvals(code)
    stub("no_window", install=lambda *a, **k: None)
    stub("music", DEFAULT_VOLUME=constant(t / "dashboard" / "music.py", "DEFAULT_VOLUME"))
    stub("public_stats", NOTE=constant(t / "analytics" / "public_stats.py", "NOTE"))
    for name in ("comments", "sound_scores", "data_health", "live", "post_approved", "goingon", "live_trends"):
        stub(name)
    poster(code)
    import server as m
    check(m, "server")
    m.voice_table = lambda root: {}  # the real one starts a program; this app doesn't show the voice test
    return m


def poster(code: Path):
    t = code / "tools"
    approvals(code)
    stub("net", PLATFORMS=constant(t / "posting" / "net.py", "PLATFORMS"))
    stub("uploaders")
    if str(t / "posting") not in sys.path:
        sys.path.append(str(t / "posting"))
    import poster as m
    return check(m, "poster")


def ideas(code: Path):
    sys.path.append(str(code / "tools" / "trends"))
    import ideas as m
    return check(m, "ideas")


# ---- what a question about a video says as fact ----------------------------------------------------------------------
def marks(root, vid: str) -> dict:
    """The exact content of the two files his decision is about: the check results, and the captions and details."""
    out = {}
    for name in ("qa", "episode"):
        try:
            out[name] = hashlib.sha256((Path(root) / "saves" / "other" / vid / f"{name}.json").read_bytes()).hexdigest()
        except OSError:
            out[name] = None
    return out


def lets_out(A, root: str, vid: str, where, decision=None) -> dict:
    """{platform: "plain" | "music" | None}: which version the project's own gates let out there once posting isn't
    paused. decision: as if he had just decided that on the file as it is now."""
    mode, latest = A.posting_mode, A.latest
    A.posting_mode = lambda r=None: {**mode(r), "paused": False}
    if decision:
        made = {"decision": decision, "artifact_stamp": A.stamp(A.export_of(vid, root))}
        A.latest = lambda r=None: {**latest(r), vid: made}
    his = tuple(f"QA {k}:" for k in A.USER_CHECKS) if decision == "approve" else ()  # record() passes these two

    def ok(gate):
        return not [w for w in gate["reasons"] if not w.startswith(his)]
    try:
        return {p: "plain" if ok(A.gate(vid, root, platform=p)) else
                "music" if ok(A.music_gate(vid, root, platform=p)) else None for p in where}
    finally:
        A.posting_mode, A.latest = mode, latest


def standing(A, P, root: str, vid: str) -> dict:
    """Everything the question states about this video. reader.py works it out for the question, decide.py again right
    before saving: when the two differ, nothing is saved."""
    brand = A.ID_RE.fullmatch(vid).group(2)
    rows = {r["platform"]: r for r in P.schedule_view(root) if r.get("video_id") == vid}
    state = {p: (rows.get(p) or {}).get("state") for p in PLATFORMS}
    led = P.read_ledger(root)
    for p in PLATFORMS:  # two things schedule_view doesn't tell: an upload under way, and one that failed for good
        s = P.pair_state(led, vid, p)
        last = s["last"] or {}
        if state[p] == "posted":
            continue
        if last.get("event") in ("start", "progress"):  # "sending": past the last point where a decision is looked at
            state[p] = "sending" if last.get("irreversible") else "running"
            began = [e for e in led if e.get("event") == "start" and (e.get("video_id"), e.get("platform")) == (vid, p)] or [last]
            rows[p] = {"at": began[-1].get("at"), "version": last.get("version")}
        elif s["state"] == "failed_out":  # it isn't there, and it isn't tried again by itself
            state[p] = "failed"
    left = [p for p in PLATFORMS if state[p] in (None, "phone", "failed")]
    again = left + [p for p in PLATFORMS if state[p] == "running"]  # an upload that broke off early is tried again
    try:
        readable = isinstance(json.loads((Path(root) / "analytics" / "posting.json").read_text(encoding="utf-8")), dict)
    except (OSError, ValueError):
        readable = False
    out = {"posted": [p for p in PLATFORMS if state[p] == "posted"], "left": left,
           "failed": [p for p in PLATFORMS if state[p] == "failed"],
           "on_way": [[p, state[p], rows[p].get("at"), rows[p].get("version")] for p in PLATFORMS
                      if state[p] and state[p] != "posted" and p not in left],
           "auto": [p for p in PLATFORMS for x in [(P.config().get("platforms") or {}).get(p) or {}]
                    if (x.get("enabled") or {}).get(brand) and x.get("route") != "browser"],
           "mode": A.posting_mode(root) if readable else None,
           "now": lets_out(A, root, vid, again), "approve": lets_out(A, root, vid, again, "approve"),
           "reset": lets_out(A, root, vid, again, "reset"), **marks(root, vid)}
    return json.loads(json.dumps(out))  # as it looks after the way to the window and back
