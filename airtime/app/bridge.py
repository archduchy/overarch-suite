"""Between the window and the content project: starts the two helpers, keeps what was read, checks every decision.

The window process itself never loads the content project's code. What a decision covers is worked out here, from the
data read last, never from what the page says."""
from __future__ import annotations

import hashlib
import json
import re
import secrets
import subprocess
import sys
import threading
import time
from datetime import datetime
from pathlib import Path

from . import settings

HERE = Path(__file__).resolve().parent
TICKET_S, YOUNG_S = 120, 1  # how long a question stays valid; nobody has read it before that
NOTE_MAX = 2000
AHEAD_S = 10  # the reading begun with the window is shown only this long after it ended; later the page gets a new one
NO_CONSOLE = 0x08000000
PLATFORMS = {"tiktok": "TikTok", "youtube": "YouTube", "instagram": "Instagram"}
DECISIONS = ("approve", "changes", "reject", "reset")
POST = {  # what the address of a real post looks like
    "youtube": r"https://(?:www\.)?youtube\.com/(?:shorts/|watch\?v=)[\w-]{11}|https://youtu\.be/[\w-]{11}",
    "tiktok": r"https://(?:www\.)?tiktok\.com/@[\w.]{1,30}/video/\d{10,25}",
    "instagram": r"https://(?:www\.)?instagram\.com/(?:[\w.]{1,30}/)?(?:reel|p)/[\w-]{5,40}/?"}
ON_WAY = {"scheduled": "planned for {}", "draft": "a draft waits in the app", "problem": "an upload ended without a clear answer, so it may be there",
          "running": "an upload started {} and hasn't reported an end", "sending": "an upload started {} and hasn't reported an end, so it may be there"}
# The files a question rests on. Without the first three it isn't known where a video stands, so nothing can be asked
# truthfully. Without the other two it isn't clear what an approval, or taking one back, leads to.
STANDS, LEADS = ("posts.csv", "posting/ledger.jsonl", "approvals.jsonl"), ("posting.json", "music-approvals.jsonl")
BREAKS = re.compile(r"\r\n?|[\x0b\x0c\x1c-\x1e\x85\u2028\u2029]")  # other programs may end a line of the log there
CONTROL = re.compile(r"[\x00-\x09\x0e-\x1f\x7f-\x9f\ud800-\udfff]")


def size_text(n: int) -> str:
    return f"{n / 1e6:.1f} MB"


def time_text(iso) -> str:
    try:
        d = datetime.fromisoformat(iso).astimezone()
    except (TypeError, ValueError):
        return "at an unknown time"
    return f"{d:%Y-%m-%d} {d.hour % 12 or 12}:{d:%M} {'AM' if d.hour < 12 else 'PM'}"


def names(platforms, word="and") -> str:
    n = [PLATFORMS[p] for p in platforms]
    return f" {word} ".join([", ".join(n[:-1]), n[-1]] if len(n) > 1 else n)


class Bridge:
    def __init__(self, log, root: Path = settings.CONTENT, code: Path = settings.CONTENT, own_click=None,
                 may_decide=True):
        self.log, self.root, self.code = log, Path(root), Path(code)
        self.own_click = own_click or (lambda: False)
        self.may_decide = may_decide
        self.data: dict = {}
        self.ticket: dict | None = None
        self.reading, self.lock, self.asking = threading.Lock(), threading.Lock(), threading.Lock()
        self.procs, self.closed, self.halted = set(), False, False
        self.saving = threading.Lock()  # held while a decision is written
        self.late: list[str] = []  # what became of a decision that the page can't tell any more (window.py says it)
        self.leaves: dict[str, tuple] = {}  # {video id: (what the look rested on, its answer)}
        self.ahead: tuple | None = None  # the reading begun with the window: its thread, and what came of it

    # ---- helpers ----------------------------------------------------------------------------------------------------
    def _run(self, script: str, args=(), feed: bytes | None = None, timeout=60) -> dict:
        exe = Path(sys.executable).with_name("python.exe")
        cmd = [str(exe), "-I", "-B", str(HERE / script), str(self.code), str(self.root), *args]
        with self.lock:
            if self.closed or (self.halted and script == "reader.py"):
                raise RuntimeError("closing")
            p = subprocess.Popen(cmd, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                                 creationflags=NO_CONSOLE, cwd=str(HERE))
            self.procs.add(p)
        try:
            out, err = p.communicate(feed, timeout=timeout)
        except subprocess.TimeoutExpired:
            p.kill()
            p.communicate()
            raise RuntimeError(f"{script} took too long")
        finally:
            self.procs.discard(p)
        if err.strip():
            self.log(f"{script}: {err.decode('utf-8', 'replace')[-2000:]}")
        if p.returncode:
            raise RuntimeError(f"{script} ended with {p.returncode}")
        return json.loads(out.decode("utf-8"))

    def halt(self) -> None:
        """The window closes: nothing is read any more, so it doesn't wait for a reading. A decision goes on."""
        with self.lock:
            self.halted = True
            left = [p for p in self.procs if "decide.py" not in " ".join(p.args)]
        for p in left:
            p.kill()

    def close(self) -> None:
        """Ends a running read. A decision being written is given time to finish."""
        with self.lock:
            self.closed = True
            left = [p for p in self.procs if "decide.py" not in " ".join(p.args)]
        for p in left:
            p.kill()
        if self.saving.acquire(timeout=20):
            self.saving.release()
        else:
            self.log("a decision was still being saved at closing")
            self.late.append("Your last decision was still being saved when the window closed. Open " + settings.NAME + " again and look at the video's history to see whether it is there.")

    # ---- reading ----------------------------------------------------------------------------------------------------
    def begin(self) -> None:
        """Starts the first reading while the window is still being made. The page's first load() gets it, nothing else does."""
        got: dict = {}

        def read():
            got["answer"] = self._load()
            got["at"] = time.monotonic()
        t = threading.Thread(target=read, name="first-reading", daemon=True)
        self.ahead = t, got
        t.start()

    def load(self) -> dict:
        with self.reading:
            ahead, self.ahead = self.ahead, None
            if ahead:
                ahead[0].join()
                if time.monotonic() - ahead[1]["at"] <= AHEAD_S:
                    return ahead[1]["answer"]
            return self._load()

    def _load(self) -> dict:
        try:
            d = self._run("reader.py", ("load",))
            if d.get("refused"):
                self.log(f"reader was refused: {d['refused'][:10]}")
            d["numbers_changed"] = numbers_changed(self.code)
            d["can_decide"] = bool(self.may_decide and d.get("decide"))
            bad = {s["file"][len("analytics/"):]: s["note"] for s in d["sources"] if s["state"] != "ok"}
            failed = {p["part"] for p in d["problems"]}
            for v in d["videos"]:
                v["on_way"] = [f"{PLATFORMS[p]}: {ON_WAY[state].format(time_text(at))}{' (with music)' if music else ''}"
                               for p, state, at, music in (v.get("standing") or {}).get("on_way") or []]
                v["may"] = self.options(v, set(bad)) if d["can_decide"] else []
                v["cannot"] = self.cannot(v, bad, failed)
                v["mark"] = hashlib.sha256(json.dumps(v, sort_keys=True).encode()).hexdigest()[:16]
            self.data = d
            return {"ok": True, "data": d}
        except Exception as e:  # noqa: BLE001
            if not self.halted:
                self.log(f"load: {type(e).__name__}: {e}")
            return {"ok": False, "why": "The content project could not be read."}

    def thumbs(self) -> dict:
        try:
            return {"ok": True, "thumbs": self._run("reader.py", ("thumbs",)).get("thumbs") or {}}
        except Exception as e:  # noqa: BLE001
            if not self.halted:
                self.log(f"thumbs: {type(e).__name__}: {e}")
            return {"ok": False}

    def video(self, vid: str) -> dict | None:
        return next((v for v in self.data.get("videos") or [] if v.get("id") == vid), None)

    def post_url(self, vid: str, platform: str) -> str | None:
        """The stored address of a post, when it really is one on that platform."""
        return next((r["url"] for r in self.data.get("schedule") or [] if r.get("video_id") == vid and r.get("platform") == platform
                     and isinstance(r.get("url"), str) and re.fullmatch(POST[platform], r["url"], re.A)), None)

    def _rests(self, vid: str) -> tuple | None:
        """Everything the answer to "may it leave?" depends on: the project's rules, the whole decision log, the file, and the
        two files here that look. As long as all of it is the same to the byte (the video: size and time), so is the answer. None: a part of it can't be read, so the reader has to say what is wrong."""
        try:
            return self._stands_on(vid)
        except OSError:
            return None

    def _stands_on(self, vid: str) -> tuple:
        s = (self.root / "exports" / f"{vid}.mp4").stat()
        return (s.st_size, s.st_mtime_ns, *(hashlib.sha256(p.read_bytes()).hexdigest() for p in (
            self.code / "tools" / "dashboard" / "approvals.py", self.root / "analytics" / "approvals.jsonl", HERE / "reader.py", HERE / "content.py")))

    def may_leave(self, vid: str) -> dict:
        """May this video be dragged out? Only one that the last reading showed, and only when a look at the decision log
        says so, a new one unless nothing it rests on has changed since the last yes (the page asks once before the press): {"ok": True} or {"ok": False, "why"}."""
        if not (self.video(vid) or {}).get("file"):
            return {"ok": False, "why": "This video has no finished file here."}
        try:
            if self.halted:
                raise RuntimeError("closing")
            rests = self._rests(vid)
            if rests and self.leaves.get(vid) == rests:
                return {"ok": True}
            r = self._run("reader.py", ("leave", vid), timeout=20)
            if r.get("ok") is True:
                s = (self.root / "exports" / f"{vid}.mp4").stat()
                if r["stamp"] != f"{s.st_size}:{int(s.st_mtime)}":
                    return {"ok": False, "why": "The file is being changed just now. Read the files again and look at it first."}
                if rests and rests == self._rests(vid):  # nothing moved while it looked
                    self.leaves[vid] = rests
                return {"ok": True}
            return {"ok": False, "why": str(r["why"])}
        except Exception as e:  # noqa: BLE001
            if not self.halted:
                self.log(f"leave: {type(e).__name__}: {e}")
            return {"ok": False, "why": "It could not be checked whether you approved this video, so it stays here."}

    # ---- decisions --------------------------------------------------------------------------------------------------
    @staticmethod
    def cannot(v: dict, bad: dict, failed: set) -> str | None:
        """Why something can't be decided on a finished video, and what helps. bad: {damaged file: what is wrong}."""
        for files, what in ((STANDS, "Nothing can be decided"), (LEADS, "Approving, and taking a decision back, is off")):
            hit = [f"{f} ({bad[f]})" for f in files if f in bad]
            if hit:
                return (f"{what}, because {' and '.join(hit)} can't be relied on. Reading again won't help: "
                        f"{'it has' if len(hit) == 1 else 'they have'} to be repaired in the content project first.")
        if v.get("standing") or not v.get("file") or not v.get("export_stamp") or len(set(v.get("posted_on") or [])) >= len(PLATFORMS):
            return None
        if f"Where {v['id']} stands" in failed:
            return "Nothing can be decided, because it could not be worked out where this video stands. \"Sources\" at the top says why."
        return "Nothing can be decided right now: its files changed while they were being read. Read them again."

    @staticmethod
    def options(v: dict, bad: set) -> list:
        'Details left out.'
        s, d = v.get("standing"), v.get("decision") or {}
        if not v.get("file") or not v.get("export_stamp") or not s or not (s["left"] or s["on_way"]) or bad & set(STANDS):
            return []
        out = ["changes", "reject"]
        if not s["mode"] or bad & set(LEADS):
            return out
        again = v["status"] == "posted" and d.get("artifact_stamp") == v["export_stamp"] and d.get("decision") != "approve"
        if s["left"] and (v["status"] in ("ready", "rereview") or (again and not v["blockers"])) \
                and not v.get("never_post") and not v.get("old_test"):
            out.insert(0, "approve")
        if d.get("decision") in ("approve", "changes", "reject"):
            out.append("reset")
        return out

    @staticmethod
    def question(v: dict, decision: str) -> list:
        """The question's short paragraphs, each worked out from what was read (content.standing)."""
        s = v["standing"]
        left, posted, paused = s["left"], s["posted"], (s["mode"] or {}).get("paused")
        running = [x[0] for x in s["on_way"] if x[1] == "running"]
        gone = [x[0] for x in s["on_way"] if x[1] != "running"]
        itself = [p for p in left if p not in s["failed"]]  # where it can go out by itself

        def goes(after, version, where=itself):
            return [p for p in where if s[after].get(p) == version]
        if decision == "approve":
            plain, music, held = goes("approve", "plain", left), goes("approve", "music"), goes("approve", None, left)
            what = f"You approve this exact file, without music{', for ' + names(plain) if plain else ''}."
            if music:
                what += f" On {names(music)} the version with music goes out instead: you approved that one before."
            elif not held:
                what += " No version with music gets made from here."
            if held:
                what += f" It can't go to {names(held, 'or')} yet: its version with music has to be settled in the content dashboard first."
            broken = goes("approve", "plain", running)
            if broken:
                what += f" If the upload to {names(broken)} broke off, your approval counts there too."
            plain = goes("approve", "plain") + broken
            if not plain and not music:
                then = ""
            elif paused:
                then = "Content work is paused, so nothing is posted now. When it starts again, this video can go out without asking you again."
            else:
                then = f"Posting isn't paused, so it can go out {'at the next posting time' if set(s['auto']) & set(plain) else 'any time from now on'}."
            free = ("It could go out even without your approval, because it passes every check. To stop it, ask for changes or reject."
                    if goes("now", "plain") else "")
            return [x for x in (what, then, free) if x]
        if decision == "reset":
            free = goes("reset", "plain", itself + running)
            return ["The video goes back to having no decision."] + ([
                f"It can then go to {names(free)} without your approval, because it passes every check"
                + (", once content work starts again." if paused else ".")] if free else [])
        saved = "your note is saved " + ("for whoever works on it next." if decision == "changes" else "with it.")
        where = f" on {names(left, 'or')}" if posted or s["on_way"] else ""
        return [x for x in (
            (f"It won't be posted{where}, and {saved}" if left else saved.capitalize())
            + (f" What is already on {names(posted)} stays there." if posted else ""),
            " ".join([f"Your decision doesn't stop what is on its way to {names(gone)}. Remove that on the platform itself."] * bool(gone)
                     + [f"It may come too late for the upload to {names(running)}. Look there afterwards."] * bool(running)),
            "Content work is paused, so nobody starts on it until you begin again." if decision == "changes" and paused else "") if x]

    def prepare(self, vid: str, decision: str, note: str, mark: str) -> dict:
        """mark: which reading of this video the page showed him. An older one gets no question."""
        self.ticket = None
        v = self.video(vid)
        if v and v["mark"] != mark:
            return {"ok": False, "old": True, "why": "This video was read again since. Look at it once more, then decide."}
        if not v or decision not in v["may"]:
            return {"ok": False, "why": (v or {}).get("cannot") or "That can't be decided for this video right now."}
        note = CONTROL.sub(" ", BREAKS.sub("\n", note)).strip()
        if decision in ("changes", "reject") and not note:
            return {"ok": False, "why": "Write a note first, so it is clear what is wrong."}
        if decision in ("approve", "reset"):
            note = ""  # the box is for what is wrong; an approval carries no unread text
        s = v["standing"]
        head = {"approve": "Approve this video?", "changes": "Ask for changes?", "reject": "Reject this video?",
                "reset": "Take back your decision?"}[decision]
        go = {"approve": "Approve", "changes": "Ask for changes", "reject": "Reject", "reset": "Take it back"}[decision]
        t = {"token": secrets.token_urlsafe(24), "from": time.monotonic() + YOUNG_S, "until": time.monotonic() + TICKET_S, "title": v["title"],
             "ask": {"video_id": vid, "decision": decision, "note": note, "stamp": v["export_stamp"],
                     "last_at": (v.get("decision") or {}).get("at"), "standing": s}}
        self.ticket = t
        return {"ok": True, "token": t["token"], "head": head, "go": go, "decision": decision, "note": note,
                "title": v["title"], "facts": [
                    ["Brand", v["brand"]], ["Video", vid], ["Version", "Without music"],
                    ["File", f"{size_text(v['file']['size'])}, made {time_text(v['file']['made'])}"],
                    *([["Already on", names(s["posted"], "and")]] if s["posted"] else []),
                    *([["On its way", "; ".join(v["on_way"])]] if v["on_way"] else []),
                    *([["Still open", names(s["left"], "and")]] if s["left"] else []),
                    *([["Upload failed", names(s["failed"]) + ": it isn't there, and it isn't tried again by itself"]] if s["failed"] else []),
                    *([["Automatic posting", "On for " + names(s["auto"]) if s["auto"] else "Off"]] if decision == "approve" else [])],
                "text": self.question(v, decision)}

    def cancel(self) -> dict:
        self.ticket = None
        return {"ok": True}

    def commit(self, token: str) -> dict:
        """saved: "no", "half", "yes" (but something else is off, see why) or "unsure"."""
        with self.asking:
            t = self.ticket
            good = t and secrets.compare_digest(t["token"], token) and time.monotonic() <= t["until"]
            if good and time.monotonic() < t["from"]:  # the second half of a double click: the question stays open
                return {"ok": False, "early": True, "why": "That was too quick to have read the question. Nothing was saved."}
            self.ticket = None  # one try per ticket, whatever happens
        if not good:
            return {"ok": False, "saved": "no", "why": "That question is no longer valid. Nothing was saved. Try again."}
        if not self.may_decide or not self.own_click():
            self.log("a decision without the owner's own click was refused")
            return {"ok": False, "saved": "no", "why": "That didn't come from your own click in this window. Nothing was saved."}
        with self.saving:
            r = self._save(t)
            if not r["ok"] and self.halted:  # the window is closing or gone, and its page with it
                self.late.append(f"{t['title']}: {r['why']}")
            return r

    def _save(self, t: dict) -> dict:
        if self.closed:
            return {"ok": False, "saved": "no", "why": "The window was closed before this was saved. Nothing was saved."}
        try:
            r = self._run("decide.py", feed=json.dumps(t["ask"]).encode("utf-8"), timeout=60)
        except Exception as e:  # noqa: BLE001
            self.log(f"decide: {type(e).__name__}: {e}")
            return {"ok": False, "saved": "unsure", "why": "It isn't certain that this was saved. Look at the video's history."}
        if not r.get("ok"):
            self.log(f"decision not saved cleanly: {r}")
            why = str(r.get("why")).rstrip(".") + "."
            return {"ok": False, "saved": r["saved"], "why": f"Not saved: {why}" if r["saved"] == "no" else why}
        self.log(f"saved: {t['ask']['decision']} on {t['ask']['video_id']}")
        return {"ok": True, "saved": "yes", "decision": t["ask"]["decision"], "video_id": t["ask"]["video_id"]}


def numbers_changed(code: Path) -> bool:
    """Has the dashboard's way of working out results changed since page/numbers.gen.js was made from it?"""
    try:
        first = (HERE / "page" / "numbers.gen.js").read_text(encoding="utf-8").split("\n", 1)[0]
        src = (code / "tools" / "dashboard" / "static" / "numbers.js").read_bytes()
        return hashlib.sha256(src).hexdigest() not in first
    except OSError:
        return True
