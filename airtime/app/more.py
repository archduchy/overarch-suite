"""The screens the old dashboard had beyond videos and results: health of the sources, what needs attention, posting
status, replies, sounds, voices, budgets. Used only by reader.py, after its lock is on.

The project's own modules work it out wherever they only read. What they would need a sign-in, another program or the
network for is not guessed: those answers are None, which the page shows as "not checked here"."""
from __future__ import annotations

import importlib.util
import json
import math
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path

from content import stub

NEEDED = {"data_health": ("compute",), "goingon": ("compute",), "attention": ("annotate",), "live": ("state", "KEEP_S"),
          "live_trends": ("load",), "comments": ("dashboard_state",), "sound_scores": ("compute",),
          "voice_test": ("compute", "load_state"), "learn": ("load_json",)}
FILES = {"data_health": "analytics", "goingon": "dashboard", "attention": "feedback", "live": "feedback",
         "live_trends": "trends", "comments": "comments", "sound_scores": "analytics", "voice_test": "voicetest",
         "learn": "analytics"}
READS = (("reports", "INDEX.md"), ("accounts", "pending-name-changes.md"))  # the only files read outside analytics/
SIGN_IN = "the last sign-in the posting log knows of failed; whether it was renewed since is not checked here"


def real(code: Path, name: str):
    """The project's own module, loaded from its own file whatever else is called that."""
    path = code / "tools" / FILES[name] / f"{name}.py"
    old, spec = sys.modules.get(name), importlib.util.spec_from_file_location(name, path)
    m = sys.modules[name] = importlib.util.module_from_spec(spec)
    try:
        spec.loader.exec_module(m)
        gone = [f for f in NEEDED[name] if f not in vars(m)]
        if gone:
            raise RuntimeError(f"{name}.py no longer has {', '.join(gone)}")
    except BaseException:
        sys.modules.pop(name, None)
        if old is not None:
            sys.modules[name] = old
        raise
    return m


def obj(path: Path):
    """A JSON object from a file; None when the file isn't there. A damaged one raises, so the page can say so."""
    try:
        x = json.loads(path.read_text(encoding="utf-8-sig"))
    except FileNotFoundError:
        return None
    if not isinstance(x, dict):
        raise ValueError(f"{path.name} is not an object")
    return x


def voice(code: Path) -> dict:
    """The dashboard's voice table, worked out in this process instead of a second one."""
    try:
        v = real(code, "voice_test")
        s = v.load_state()
        return {"table": v.compute(s), "state": s}
    except Exception as e:  # noqa: BLE001  (shown on the page; the results still load)
        return {"error": f"{type(e).__name__}: {e}"[:300]}


def results(code: Path, S) -> None:
    """Lets the dashboard's analytics() work out sounds and voices too."""
    real(code, "learn")
    S.sound_scores = real(code, "sound_scores")
    S.voice_table = lambda root: voice(code)


def posting(P, root: Path) -> dict:
    """The posting page's state. Sign-ins and Windows' task list are not looked at."""
    net = P.net
    asked = {"has_credentials": lambda *a, **k: True, "load_cred": lambda *a, **k: {}, "cred_path": lambda *a, **k: ""}
    net.__dict__.update(asked)
    try:
        out = P.dashboard_state(str(root))
    finally:
        for k in asked:
            net.__dict__.pop(k, None)
    for b in (out.get("brands") or {}).values():
        for p in (b.get("platforms") or {}).values():
            p["connected"] = None
            p["why_off"] = [SIGN_IN if "sign-in stopped working" in w else w for w in p.get("why_off") or []]
    out["task_installed"] = None
    return out


def gpu(code: Path) -> dict:
    """Free GPU hours, from the project's own limits and log of runs. Same sum as gpu_run.hours_left."""
    cfg, led = obj(code / "tools" / "gpu" / "providers.json") or {}, obj(code / "tools" / "gpu" / "usage.json") or {}
    now, rows = datetime.now(timezone.utc), []
    for name in cfg.get("order") or []:
        c, runs = cfg.get(name) or {}, [r for r in led.get("runs") or [] if r.get("provider") == name]
        block = (led.get("blocked") or {}).get(name) or {}
        until = block.get("until")
        row = {"name": name, "signed_in": None, "hours_left": None, "hours": None, "runs": len(runs),
               "last": runs[-1].get("at") if runs else None, "pending": sum(1 for r in runs if r.get("pending")),
               "blocked_until": until if until and datetime.fromisoformat(until) > now else None}
        if c.get("free_hours_per_week") is not None:
            week = [r for r in runs if datetime.fromisoformat(r["at"]) >= now - timedelta(days=7)]
            row["hours"] = c["free_hours_per_week"] - c.get("reserve_hours", 0)
            row["hours_left"] = row["hours"] - sum(r.get("seconds") or 0 for r in week) / 3600
        rows.append(row)
    done = [r for r in led.get("runs") or [] if not r.get("pending")][-12:]
    return {"providers": rows, "recent": [{k: r.get(k) for k in ("provider", "kind", "at", "seconds", "ok")} for r in reversed(done)]}


def music(v: dict):
    """All the page may show of a version with music; the files' places on disk stay out."""
    m = v.get("music")
    if not isinstance(m, dict):
        return None
    keep = ("status", "decision", "blockers", "missing", "wanted", "redo", "volume_pct", "picked_at", "problem", "theme",
            "gate", "fixing", "error")
    each = ("title", "artist", "why", "score", "rank", "rising", "link", "business_ok", "fallback", "ref_pages", "sound_id")
    out = {k: m.get(k) for k in keep}
    out["blockers"] = out["blockers"] or []
    out["sounds"] = {p: {k: x.get(k) for k in each} for p, x in (m.get("platforms") or {}).items() if isinstance(x, dict)}
    # where its upload stands per platform; the address itself is only used by open_post, from the posting records
    out["uploads"] = {p: {k: x.get(k) for k in ("state", "at")} for p, x in (m.get("uploads") or {}).items() if isinstance(x, dict)}
    return out


def load(code: Path, root: Path, P, videos: list, part) -> dict:
    """videos: the dashboard's own list (scan_videos). part(name, fn): one that fails leaves the others standing."""
    a, out = root / "analytics", {}
    out["public_read"] = part("When the public pages were read", lambda: {
        k: (obj(a / "public-stats.json") or {}).get(k) for k in ("at", "next_run", "error", "last_ok")})
    out["hold"] = part("The pause note", lambda: obj(a / "feedback" / "hold.json"))
    out["gpu"] = part("GPU hours", lambda: gpu(code))
    out["health"] = out["posting"] = out["going_on"] = None
    if P:
        out["health"] = part("Health of the sources", lambda: real(code, "data_health").compute(str(root)))
        out["posting"] = part("Posting status", lambda: posting(P, root))

    def workers():
        m = real(code, "live")
        keep, m.KEEP_S = m.KEEP_S, math.inf  # it deletes older heartbeats; nothing is deleted from here
        out = m.state(str(root), alive=lambda pid, e: False)  # whether a worker runs now is not looked up
        now = datetime.now(timezone.utc)  # what the project would have deleted by now isn't shown either
        out["sessions"] = [s for s in out.get("sessions") or [] if s.get("last") and (now - datetime.fromisoformat(s["last"])).total_seconds() <= keep]
        return out
    out["live"] = part("Workers and accounts", workers)

    def replies():
        stub("platforms")
        return real(code, "comments").dashboard_state(str(root))
    out["replies"] = part("Replies", replies)

    def going():
        stub("fetch_google_trends")
        stub("feedback_router", ROOT=str(root))
        for name in ("live_trends", "attention"):
            real(code, name)
        # signed_in None would read as "not signed in" there: leave that provider's line out instead
        ops = {"gpu": {"providers": [dict(p, signed_in=True) for p in (out["gpu"] or {}).get("providers") or []]}}
        return real(code, "goingon").compute(str(root), videos, out["health"] or {}, out["posting"] or {},
                                             out["live"] or {}, ops, out["replies"] or {})
    if P and out["posting"] is not None and out["health"] is not None:
        out["going_on"] = part("Going on", going)
    return out
