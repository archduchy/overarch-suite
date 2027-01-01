"""Helper process: reads the content project once, prints one JSON answer, ends. It cannot write, start or fetch anything.

    python -I -B reader.py <code folder> <data folder> load      everything the screens show
    python -I -B reader.py <code folder> <data folder> thumbs    small covers, as {video id: base64 jpeg}
    python -I -B reader.py <code folder> <data folder> leave <video id>    may its file be dragged out of the window?"""
from __future__ import annotations

import base64
import csv
import io
import json
import math
import os
import sys
import time
from datetime import datetime
from pathlib import Path

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import content  # noqa: E402
import film  # noqa: E402
import guard  # noqa: E402
import more  # noqa: E402

SOURCES = (  # (file under analytics/, what it is, columns it must have)
    ("posts.csv", "Posts", ("video_id", "brand", "platform", "posted_at", "url")),
    ("analytics.csv", "Studio figures", ("content_id", "platform", "snapshot_at", "metric_name", "metric_value")),
    ("public-stats.csv", "Public page figures", ("content_id", "platform", "snapshot_at", "metric_name", "metric_value")),
    ("accounts.csv", "Followers", ("snapshot_at", "brand", "platform", "followers")),
    ("approvals.jsonl", "Your decisions", ()),
    ("music-approvals.jsonl", "Your decisions on versions with music", ()),
    ("posting/ledger.jsonl", "Posting log", ()),
    ("posting.json", "Posting mode", ()),
    ("trend-brief.md", "Trend brief", ()),
    ("idea-bank.md", "Idea bank", ()),
    ("comment-ideas.md", "Viewers' ideas", ()),
)
TEXT_MAX = 200_000
VIDEO_KEYS = ("id", "date", "brand", "n", "title", "voice", "world", "features", "duration", "promise", "test_variable", "status",
              "blockers", "checks", "engagement", "engagement_stage", "test_exempt", "decision", "history", "posted_on",
              "export_stamp", "stages", "qa_overall", "gate", "fixing")


def clean(x):
    """JSON has no NaN, and a page must not get a number that isn't one."""
    if isinstance(x, float) and not math.isfinite(x):
        return None
    if isinstance(x, dict):
        return {str(k): clean(v) for k, v in x.items()}
    if isinstance(x, (list, tuple)):
        return [clean(v) for v in x]
    if x is None or isinstance(x, (str, int, float, bool)):
        return x
    return x.isoformat() if hasattr(x, "isoformat") else str(x)


def why(e: BaseException) -> str:
    return f"{type(e).__name__}: {e}"[:300]


def when(path: Path):
    return datetime.fromtimestamp(path.stat().st_mtime).astimezone().isoformat(timespec="seconds")


def spots(lines: list) -> str:
    """Where to look in a damaged file."""
    return f"line{'s' if len(lines) > 1 else ''} {', '.join(map(str, lines[:5]))}{' and more' if len(lines) > 5 else ''}"


def look(path: Path, name: str, about: str, cols) -> dict:
    """Is a source there and readable? {file, about, state: ok|missing|damaged, note, changed, rows}"""
    out = {"file": f"analytics/{name}", "about": about, "state": "ok", "note": "", "changed": None, "rows": None}
    try:
        out["changed"] = when(path)
        text = path.read_text(encoding="utf-8-sig")
        if name.endswith(".csv"):
            rows = csv.reader(io.StringIO(text, newline=""))
            head = next(rows, [])
            gone = [c for c in cols if c not in head]
            n, bad, at = 0, [], rows.line_num
            for r in rows:
                n += 1
                if r and len(r) != len(head):
                    bad.append(at + 1)
                at = rows.line_num
            out["rows"] = n
            if gone:
                out.update(state="damaged", note=f"columns missing: {', '.join(gone)}")
            elif bad:
                out.update(state="damaged", note=f"{len(bad)} of {n} rows can't be read properly: {spots(bad)}")
        elif name.endswith(".jsonl"):
            # only "\n" ends a line here: splitlines() would also split at a U+2028 inside a note
            lines, bad = [(i, x) for i, x in enumerate(text.split("\n"), 1) if x.strip()], []
            for i, x in lines:
                try:
                    good = isinstance(json.loads(x), dict)
                except ValueError:
                    good = False
                if not good:
                    bad.append(i)
            out["rows"] = len(lines)
            if bad:
                out.update(state="damaged", note=f"{len(bad)} of {len(lines)} lines can't be read and are left out: {spots(bad)}")
        elif name.endswith(".json"):
            if not isinstance(json.loads(text), dict):
                raise ValueError("not an object")
    except FileNotFoundError:
        out.update(state="missing", note="the file isn't there")
    except UnicodeDecodeError as e:
        out.update(state="damaged", note="it isn't readable text: " + spots([e.object[:e.start].count(b"\n") + 1]))
    except (OSError, ValueError, csv.Error) as e:
        out.update(state="damaged", note=why(e))
    return out


def text_of(path: Path):
    try:
        return {"text": path.read_text(encoding="utf-8", errors="replace")[:TEXT_MAX], "changed": when(path)}
    except FileNotFoundError:
        return None


def video(v: dict, root: Path, P, A) -> dict:
    out = {k: v.get(k) for k in VIDEO_KEYS}
    vid = v["id"]
    exp, cov = root / "exports" / f"{vid}.mp4", root / "exports" / f"{vid}_cover.jpg"
    out["file"] = None
    if exp.is_file():
        s = exp.stat()
        out["file"] = {"size": s.st_size, "made": when(exp), "rate": film.rate(exp)}
    out["cover"] = int(cov.stat().st_mtime) if cov.is_file() else None
    out["never_post"] = "; ".join(A.no_post_reason(vid)) or None
    out["old_test"] = bool(A.never_post(vid)) and not out["never_post"]
    out["captions"], out["captions_problem"] = None, None
    try:
        out["captions"] = P.captions(P.episode(vid, str(root)))
    except (ValueError, KeyError, TypeError, AttributeError) as e:
        out["captions_problem"] = str(e)[:300]
    out["music"] = more.music(v)
    return out


def load(code: Path, root: Path) -> dict:
    a = root / "analytics"
    out = {"read_at": datetime.now().astimezone().isoformat(timespec="seconds"), "folder": str(root), "problems": [],
           "sources": [look(a / n, n, about, cols) for n, about, cols in SOURCES],
           "videos": [], "analytics": {"posts": [], "readings": [], "accounts": []}, "review": None, "next_changes": None,
           "schedule": [], "slots": {}, "stagger": {}, "platforms_on": None, "mode": None, "ideas": None,
           "decide": False, "brands_never": [], "learner": None, "voice": None, "sounds": None}

    def part(name, fn):
        try:
            return fn()
        except Exception as e:  # noqa: BLE001  (one part that fails leaves the others standing)
            out["problems"].append({"part": name, "why": why(e)})
            return None

    if not root.is_dir():
        out["problems"].append({"part": "The content folder", "why": f"{root} isn't there"})
        return out
    before = {d.name: content.marks(root, d.name) for d in (root / "saves" / "other").glob("*_v*") if d.is_dir()}
    A = part("The approval rules", lambda: content.approvals(code))
    if A:
        out["brands_never"] = sorted(A.NO_POST_BRANDS)
        src = next(s for s in out["sources"] if s["file"].endswith("posting.json"))
        if src["state"] == "ok":
            out["mode"] = part("Posting mode", lambda: A.posting_mode(str(root)))
    P = part("The posting code", lambda: content.poster(code))
    S = part("The dashboard's code", lambda: content.dashboard(code)) if P else None
    once = content.Once()
    for m in (A, P):
        if m:
            m.open = once
    out["decide"] = bool(A and P)
    got = None
    if S:
        got = part("Videos", lambda: S.scan_videos(str(root)))
        if got:
            out["videos"] = [x for x in (part(f"Video {v.get('id')}", lambda v=v: video(v, root, P, A)) for v in got[0]) if x]
        for v in out["videos"]:
            v["standing"] = None
            if v["file"] and v["export_stamp"] and len(set(v["posted_on"] or [])) < 3:
                s = part(f"Where {v['id']} stands", lambda v=v: content.standing(A, P, str(root), v["id"]))
                if s and {k: s[k] for k in ("qa", "episode")} == before.get(v["id"]):  # else it changed while being read
                    v["standing"] = s
        part("Sounds and voices", lambda: more.results(code, S))
        an = part("Results", lambda: S.analytics(str(root)))
        if an:
            out["analytics"] = {k: an.get(k) or [] for k in ("posts", "readings", "accounts")}
            out["review"], out["next_changes"] = an.get("review"), an.get("next_changes")
            out["learner"], out["voice"], out["sounds"] = an.get("learner"), an.get("voice"), an.get("sounds")
    if P:
        out["schedule"] = part("Calendar", lambda: P.schedule_view(str(root))) or []
        cfg = part("Posting times", lambda: P.config())
        if cfg:
            out["slots"] = {b: list(x.get("slots") or []) for b, x in cfg["brands"].items()}
            out["stagger"] = cfg.get("stagger_minutes") or {}
            out["platforms_on"] = sorted(f"{b}/{p}" for p, x in (cfg.get("platforms") or {}).items()
                                         for b, on in (x.get("enabled") or {}).items() if on)
    ideas = part("Ideas", lambda: content.ideas(code))
    if ideas:
        out["ideas"] = part("Ideas", lambda: ideas.rank(str(root), out["videos"]))
    out.update(more.load(code, root, P, got[0] if got else [], part))
    out["texts"] = {k: part(n, lambda n=n: text_of(a / n)) for k, n in (("brief", "trend-brief.md"), ("bank", "idea-bank.md"),
                                                    ("viewers", "comment-ideas.md"))}
    return out


def thumbs(root: Path) -> dict:
    """The dashboard's own small covers when they are current, else one made in memory. Nothing is saved."""
    out = {}
    for cover in sorted((root / "exports").glob("*_cover.jpg")):
        small = root / "renders" / "_thumbs" / cover.name
        try:
            if small.is_file() and small.stat().st_mtime >= cover.stat().st_mtime:
                data = small.read_bytes()
            else:
                from PIL import Image
                buf = io.BytesIO()
                with Image.open(cover) as im:
                    im.draft("RGB", (540, 960))
                    im.convert("RGB").resize((270, 480), Image.LANCZOS).save(buf, "JPEG", quality=82)
                data = buf.getvalue()
            if len(data) < 400_000:
                out[cover.name[:-len("_cover.jpg")]] = base64.b64encode(data).decode("ascii")
        except Exception as e:  # noqa: BLE001  the other covers still load; stderr goes into app.log
            print(f"cover {cover.name}: {type(e).__name__}: {e}", file=sys.stderr)
    return out


def leave(code: Path, root: Path, vid: str) -> dict:
    'Details left out.'
    A = content.approvals(code)
    why = lambda text: {"ok": False, "why": text}  # noqa: E731
    if not A.valid_id(vid):
        return why("This isn't a video of these brands.")
    if A.no_post_reason(vid):
        return why(f"The brand {A.ID_RE.fullmatch(vid).group(2)} is never posted, so its videos stay here.")
    if A.never_post(vid):
        return why("This video was given up and is never posted, so it stays here.")
    try:
        stamp = A.stamp(A.export_of(vid, str(root)))
    except OSError:
        return why("The file isn't there any more.")
    log = look(root / "analytics" / "approvals.jsonl", "approvals.jsonl", "", ())
    if log["state"] != "ok":
        return why(f"It isn't certain that you approved this video: approvals.jsonl can't be relied on ({log['note']}).")
    last = A.latest(str(root)).get(vid) or {}
    if last.get("decision") != "approve":
        return why({"changes": "You asked for changes on this video, so it stays here.", "reject": "You rejected this video, so it stays here."}
                   .get(last.get("decision"), "You haven't approved this video yet, so it stays here."))
    if last.get("artifact_stamp") != stamp:
        return why("The file has changed since you approved it. Approve the new one first.")
    return {"ok": True, "stamp": stamp}


def main() -> int:
    code, root, what = Path(sys.argv[1]), Path(sys.argv[2]), sys.argv[3]
    answer, sys.stdout = sys.stdout, sys.stderr  # the project's code may print; the answer stays clean
    os.environ["CONTENT_ROOT"] = str(root)
    os.environ.pop("POSTING_CONFIG", None)
    t = time.perf_counter()
    refused = guard.install(read=(code / "tools", root / "analytics", root / "exports", root / "renders" / "_thumbs",
                                  root / "saves" / "other", Path(__file__).parent,
                                  *(root.joinpath(*f) for f in more.READS)))
    out = load(code, root) if what == "load" else leave(code, root, sys.argv[4]) if what == "leave" else {"thumbs": thumbs(root)}
    out["refused"], out["took"] = refused, round(time.perf_counter() - t, 2)
    answer.buffer.write(json.dumps(clean(out), ensure_ascii=False, allow_nan=False).encode("utf-8"))
    answer.flush()
    return 0


if __name__ == "__main__":
    sys.exit(main())
