'Helper process:'
from __future__ import annotations

import json
import os
import re
import sys
from datetime import datetime
from pathlib import Path

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import content  # noqa: E402
import guard  # noqa: E402

ID = re.compile(r"\d{4}-\d{2}-\d{2}_[a-z]+_v\d+_[a-z0-9-]+")
KEYS = {"video_id", "decision", "note", "stamp", "last_at", "standing"}
CHANGED = {"mode": "the posting mode or the pause", "auto": "the platforms posting is switched on for", "posted": "where it is posted",
           "on_way": "what is on its way to a platform", "left": "where it is posted", "failed": "a failed upload", "qa": "its check results",
           "episode": "its captions or details"}


def decide(code: Path, root: Path, ask: dict) -> dict:
    """Raises when nothing was written. From record() on the answer says what is really in the files."""
    if type(ask) is not dict or set(ask) != KEYS:
        raise ValueError("not a decision")
    vid, decision, note, stamp, last_at = (ask[k] for k in ("video_id", "decision", "note", "stamp", "last_at"))
    if not (type(vid) is str and ID.fullmatch(vid) and type(note) is str and len(note) <= 2000 and type(ask["standing"]) is dict
            and (stamp is None or type(stamp) is str) and (last_at is None or type(last_at) is str)):
        raise ValueError("not a decision")
    qa = root / "saves" / "other" / vid / "qa.json"
    log = root / "analytics" / "approvals.jsonl"
    tmp = Path(f"{qa}.{os.getpid()}.tmp")
    if not log.is_file():
        raise ValueError("approvals.jsonl isn't there")
    guard.install(read=(code / "tools" / "dashboard", code / "tools" / "posting", root / "analytics", root / "exports",
                        root / "saves" / "other", Path(__file__).parent), write=(qa, tmp), append=(log,), replace=((tmp, qa),))
    A, P = content.approvals(code), content.poster(code)
    r = str(root)
    if decision not in ("approve", "changes", "reject", "reset") or decision not in A.DECISIONS:
        raise ValueError("unknown decision")
    if not A.valid_id(vid):
        raise ValueError("not a video of these brands")
    if decision == "approve" and (A.no_post_reason(vid) or A.never_post(vid)):
        raise ValueError("this video is never posted, so it can't be approved")
    if decision in ("changes", "reject") and not note.strip():
        raise ValueError("a note is needed")
    if {p["platform"] for p in A.posted_rows(vid, r)} >= set(content.PLATFORMS):
        raise ValueError("this video is already posted on all three platforms")
    out = A.export_of(vid, r)
    now = A.stamp(out) if os.path.exists(out) else None
    if now is None or now != stamp:
        raise ValueError("the video file changed since it was shown. Watch it again first")
    last = [e for e in A.read_log(r) if isinstance(e, dict) and e.get("video_id") == vid]
    if (last[-1].get("at") if last else None) != last_at:
        raise ValueError("another decision on this video was saved in the meantime. Look at it again first")
    was, now = ask["standing"], content.standing(A, P, r, vid)
    if was != now:
        what = dict.fromkeys(CHANGED[k] for k in CHANGED if was.get(k) != now[k])
        raise ValueError(f"something changed since this was read: {', '.join(what) or 'which version may be posted'}. Read it again first")
    old = check_log(log)
    had_qa, since = isinstance(A._load(str(qa)), dict), datetime.now().astimezone().isoformat(timespec="seconds")
    entry, trouble = None, ""
    try:
        entry = A.record(vid, decision, note, root=r, expected_stamp=stamp)
    except Exception as e:  # noqa: BLE001  (it may have written one of the two files before it failed)
        trouble = str(e) or type(e).__name__
    try:
        return settle(log, qa, old, had_qa, since, entry, trouble, dict(video_id=vid, decision=decision, note=note.strip(), artifact_stamp=stamp))
    except (OSError, UnicodeDecodeError) as e:
        return {"ok": False, "saved": "unsure", "why": f"It isn't certain that this was saved: the files can't be read back ({e}). Look at the video's history."}


def check_log(log: Path) -> bytes:
    """What is in a log that a line can be added to. Raises when a new line would be lost or spoil the one before."""
    try:
        with open(log, "ab"):
            pass
    except OSError:
        raise ValueError("the decision log (approvals.jsonl) can't be written to right now")
    old = log.read_bytes()
    if old and not old.endswith(b"\n"):
        raise ValueError("the decision log (approvals.jsonl) ends in the middle of a line, so a new decision would be lost. "
                         "It has to be repaired in the content project first")
    return old


def settle(log: Path, qa: Path, old: bytes, had_qa: bool, since: str, entry, trouble: str, want: dict) -> dict:
    """What is really there after record(): ours is found by its own time and words, not by being the last line. The lock
    can't keep every way of emptying the log shut, so what was in it before is compared too."""
    def ours(e):
        at = e.get("at")
        return all(e.get(k) == v for k, v in want.items()) and (at == entry["at"] if entry else type(at) is str and at >= since)

    def read(text):
        try:
            x = json.loads(text)
            return x if isinstance(x, dict) else {}
        except ValueError:
            return {}
    data = log.read_bytes()
    kept = data.startswith(old)
    new = [e for e in map(read, data[len(old) if kept else 0:].decode("utf-8", "strict" if kept else "replace").split("\n"))
           if e.get("video_id") == want["video_id"]]
    logged = next((i for i, e in enumerate(new) if ours(e)), None)
    review = read(qa.read_text(encoding="utf-8")).get("user_review") if qa.is_file() else None
    in_qa = isinstance(review, dict) and ours({**review, "video_id": want["video_id"]})
    if not kept:
        return {"ok": False, "saved": "unsure" if logged is None else "yes", "why": "Earlier decisions in the decision log (approvals.jsonl) "
                f"were changed or lost while this was saved. Your new one is {'not ' if logged is None else ''}in it. Decide nothing else "
                "until the log is repaired in the content project." + (f" The reason: {trouble}." if trouble else "")}
    if logged is None and not in_qa:
        raise ValueError(trouble or "it isn't in the files afterwards")
    if logged is None:
        return {"ok": False, "saved": "half", "why": "Only half saved: your decision is in the video's check file (qa.json) but not in the "
                "decision log, so it doesn't count yet. Decide again." + (f" The reason: {trouble}." if trouble else "")}
    if logged < len(new) - 1:
        return {"ok": False, "saved": "yes", "why": "Your decision was saved, but another one on this video came in right after it "
                "and counts now. Look at the video's history."}
    if had_qa and not in_qa:
        return {"ok": False, "saved": "yes", "why": "Your decision is in the decision log and counts, but the video's check file (qa.json) "
                "doesn't show it."}
    return {"ok": True, "entry": new[logged]}


def main() -> int:
    code, root = Path(sys.argv[1]), Path(sys.argv[2])
    answer, sys.stdout = sys.stdout, sys.stderr
    os.environ["CONTENT_ROOT"] = str(root)
    os.environ.pop("POSTING_CONFIG", None)
    try:
        out = decide(code, root, json.loads(sys.stdin.buffer.read().decode("utf-8")))
    except Exception as e:  # noqa: BLE001
        out = {"ok": False, "saved": "no", "why": str(e)[:600] or type(e).__name__, "kind": type(e).__name__}
    answer.buffer.write(json.dumps(out, ensure_ascii=False).encode("utf-8"))
    answer.flush()
    return 0


if __name__ == "__main__":
    sys.exit(main())
