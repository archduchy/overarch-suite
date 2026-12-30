'Details left out.'
from __future__ import annotations

import json
import msvcrt
import os
import re
import secrets
import time
from contextlib import contextmanager
from pathlib import Path

from .. import folders
from ..safe import Refused, line, log

FULL = 5_000_000  # bytes in one add-only file


def now() -> float:
    return time.time()


@contextmanager
def turn(p: Path):
    """Several sessions write at once: each waits its turn, up to ten seconds."""
    p.parent.mkdir(parents=True, exist_ok=True)
    with open(p.with_name(p.name + ".lock"), "a+b") as f:
        f.seek(0)
        try:
            msvcrt.locking(f.fileno(), msvcrt.LK_LOCK, 1)
        except OSError:
            raise Refused(f"Another session is writing {p.name} and did not finish in ten seconds. Try again.") from None
        try:
            yield
        finally:
            f.seek(0)
            msvcrt.locking(f.fileno(), msvcrt.LK_UNLCK, 1)


def rows(p: Path) -> list[dict]:
    """Oldest first. A damaged line is left out."""
    out = []
    try:
        raw = p.read_bytes()
    except FileNotFoundError:
        return []
    except OSError as e:
        raise Refused(f"{p.name} can't be read right now ({e.strerror}). Try again.") from None
    for x in raw.split(b"\n"):  # only this ends a line: a text may hold U+2028 and the like
        if not x.strip():
            continue
        try:
            d = json.loads(x.decode("utf-8", "replace"), parse_constant=_no_number)
        except (ValueError, RecursionError):
            log(f"{p.name}: a damaged line is left out")
            continue
        if isinstance(d, dict):
            out.append(d)
    return out


def _no_number(s):  # Infinity and NaN are no JSON, and Relay leaves such a line out too
    raise ValueError(s)


def _time(v) -> bool:
    return type(v) in (int, float) and 0 < v < 1e11


def _odd(p: Path, r: dict) -> None:
    log(f"{p.name}: a line of another shape is left out ({line(r.get('do'), 20)})")


def add(p: Path, row: dict) -> None:
    """One line at the end; the caller holds the turn."""
    if p.exists() and p.stat().st_size > FULL:
        raise Refused(f"{p.as_posix()} is full ({FULL // 1_000_000} MB), so nothing was written. Tell the owner: the file has to be put away by hand.")
    raw = json.dumps(row, ensure_ascii=False).encode("utf-8", "replace") + b"\n"
    with open(p, "a+b") as f:
        if f.tell():
            f.seek(-1, 2)
            if f.read(1) != b"\n":  # a line that was cut off must not swallow this one
                raw = b"\n" + raw
        f.write(raw)


# ---- orders ----------------------------------------------------------------------------------------------------------------
STATES = ("asked", "doing", "finished", "dropped")


def orders_file(project: str) -> Path:
    """One file per project. The name is made of plain letters, so it can't lead anywhere else."""
    slug = re.sub(r"[^a-z0-9]+", "-", project.lower()).strip("-")[:60].strip("-")
    if not slug:
        raise Refused(f"“{line(project, 60)}” is no usable project name: it needs a letter or a number.")
    return folders.store() / "orders" / f"p-{slug}.jsonl"


def orders(p: Path) -> list[dict]:
    """Each order as it stands now, newest change first: {id, at, words, state, by, link, project, changed, story}."""
    got: dict[str, dict] = {}
    for r in rows(p):
        state = r.get("state", "asked")
        if not (isinstance(r.get("id"), str) and _time(r.get("at")) and isinstance(state, str) and state in STATES
                and (r.get("do") != "add" or isinstance(r.get("words"), str)) and all(isinstance(r.get(k, ""), str) for k in ("by", "link", "project", "note"))):
            _odd(p, r)
        elif r.get("do") == "add" and r["id"] not in got:
            got[r["id"]] = {**r, "state": state, "changed": r["at"], "story": []}
        elif r.get("do") == "set" and r["id"] in got and "state" in r:
            o = got[r["id"]]
            o.update(state=state, changed=r["at"])
            o["story"].append(r)
    return sorted(reversed(got.values()), key=lambda o: -(o["changed"] or 0))


# ---- tickets for scarce things -----------------------------------------------------------------------------------------------
THINGS = {"blender": "Blender", "memory": "a job that needs much memory", "test-line": "a long test round"}
CLAIM = 10 * 60  # so long a place is kept for the next in line; whoever doesn't come is passed over
LINE = 20


def queue_file() -> Path:
    return folders.store() / "queue.json"


def tickets(at: float | None = None) -> list[dict]:
    """The tickets as they stand at this moment. What ran out is gone by itself: nothing has to run for that."""
    at = at or now()
    try:
        every = [t for t in json.loads(queue_file().read_text(encoding="utf-8"))["tickets"]
                 if t["thing"] in THINGS and all(isinstance(t[k], (int, float)) for k in ("asked", "minutes", "free"))]
    except FileNotFoundError:
        return []
    except (OSError, ValueError, KeyError, TypeError):
        raise Refused(f"{queue_file().as_posix()} can't be read. If this stays, tell the owner; until then act as if the place is taken.") from None
    out = []
    for thing in THINGS:
        free = 0.0  # since when the place is free
        held = False
        for t in sorted((t for t in every if t["thing"] == thing), key=lambda t: (not t.get("start"), t["asked"])):
            t = dict(t)
            if t.get("start"):
                end = t["start"] + t["minutes"] * 60
                if end <= at:
                    free = max(free, end)
                    continue
                held = True
                out.append({**t, "end": end, "state": "has it"})
                continue
            if held:
                out.append({**t, "state": "waits"})
                continue
            since = max(free, t["asked"], t["free"])
            if since + CLAIM <= at:  # it was this one's turn and nobody came
                free = since + CLAIM
                continue
            held = True
            out.append({**t, "state": "is next", "until": since + CLAIM})
    return out


def _save(every: list[dict], freed: str = "", at: float = 0) -> None:
    keep = [{**{k: t[k] for k in ("id", "thing", "session", "for", "asked", "minutes", "free")}, **{k: t[k] for k in ("start", "not_proven") if t.get(k)}} for t in every]
    for t in keep:
        if t["thing"] == freed:
            t["free"] = max(t["free"], at)
    p = queue_file()
    part = p.with_name(f"{p.name}.{secrets.token_hex(3)}.part")
    part.write_text(json.dumps({"tickets": keep}, ensure_ascii=False), encoding="utf-8")
    try:
        os.replace(part, p)
    except OSError as e:
        part.unlink(missing_ok=True)
        raise Refused(f"The queue could not be written ({e.strerror}). Try again.") from None


def take(thing: str, session: str, why: str, minutes: int, sure=True) -> dict:
    """A place now, or in line. Asking again takes the place when it is one's turn, or makes the time longer when nobody waits."""
    with turn(queue_file()):
        at = now()
        every = tickets(at)
        here = [t for t in every if t["thing"] == thing]
        mine = next((t for t in here if t["session"] == session), None)
        holder = next((t for t in here if t["state"] == "has it"), None)
        if mine and not sure and not mine.get("not_proven"):
            raise Refused(f"Session {session} has a place there, and Claude Code doesn't say that you are that session, so nothing was changed.")
        if mine and mine is holder:
            if len(here) > 1:
                raise Refused(f"You have it until your time ends, and {len(here) - 1} wait, so it was not made longer. Finish, or give it back with queue_done and get in line again.")
            mine.update(start=at, minutes=minutes, end=at + minutes * 60)
            mine["for"] = why or mine["for"]
        elif mine and mine["state"] == "is next" or not mine and not here:
            if not mine:
                mine = {"id": secrets.token_hex(3), "thing": thing, "session": session, "for": why, "asked": at, "free": at}
                every.append(mine)
            mine.update(start=at, minutes=minutes, state="has it", end=at + minutes * 60)
            mine["for"] = why or mine["for"]
        elif not mine:
            if len(here) >= LINE:
                raise Refused(f"{LINE} wait for this already. Do something else first.")
            mine = {"id": secrets.token_hex(3), "thing": thing, "session": session, "for": why, "asked": at, "free": at, "minutes": minutes, "state": "waits"}
            every.append(mine)
        if not sure:
            mine["not_proven"] = True
        _save(every)
    return mine


def give_back(ticket: str, session: str, sure=True) -> dict:
    with turn(queue_file()):
        at = now()
        every = tickets(at)
        t = next((t for t in every if t["id"] == ticket), None)
        if t is None:
            raise Refused(f"There is no ticket {line(ticket, 20)} any more: its time was over, or it was given back.")
        if t["session"] != session:
            raise Refused(f"Ticket {ticket} belongs to session {t['session']}, so it was left alone. It ends by itself.")
        if not sure and not t.get("not_proven"):
            raise Refused(f"Ticket {ticket} belongs to session {session}, and Claude Code doesn't say that you are that session, so it was left alone. It ends by itself.")
        _save([x for x in every if x is not t], t["thing"] if t["state"] != "waits" else "", at)
    return t


OPEN = 10  # open questions one session may have


def questions_file() -> Path:
    return folders.store() / "questions" / "questions.jsonl"


def answers_file() -> Path:
    'Details left out.'
    return folders.store() / "questions" / "answers.jsonl"


def _whole(n):
    """1.0 is 1, as in Relay."""
    return int(n) if type(n) is float and n.is_integer() else n


def _question(r: dict) -> bool:
    """Can this line be shown as a question? The same rule as Relay's, and a time."""
    c = r.get("choices")
    return (_time(r.get("at")) and isinstance(r.get("text"), str) and bool(r["text"].strip()) and len(r["text"]) <= 100_000 and isinstance(r.get("session"), str)
            and isinstance(r.get("project") or "", str) and (c is None or isinstance(c, list) and all(isinstance(x, str) and len(x) <= 10_000 for x in c)))


def _answers(q: dict, r: dict) -> bool:
    """Is this line an answer to the question: a time, and one of its choices or a text?"""
    at, n, text = r.get("at"), _whole(r.get("choice")), r.get("text")
    return (type(at) in (int, float) and 0 < at < 1e11 and (n is None or type(n) is int and 1 <= n <= len(q.get("choices") or []))
            and (text is None or isinstance(text, str)) and (n is not None or bool((text or "").strip())))


def questions() -> list[dict]:
    'Oldest first, each with "state":'
    got: dict[str, dict] = {}
    for r in rows(questions_file()):
        if not isinstance(r.get("id"), str) or r.get("do") == "ask" and not _question(r):
            _odd(questions_file(), r)
        elif r.get("do") == "ask" and r["id"] not in got:
            got[r["id"]] = {**r, "choices": r.get("choices") or [], "state": "open"}
        elif r.get("do") == "withdraw" and r["id"] in got and got[r["id"]].get("session") == r.get("session"):
            got[r["id"]]["state"] = "withdrawn"
    for r in rows(answers_file()):
        q = got.get(r.get("id")) if isinstance(r.get("id"), str) else None
        if q and q["state"] == "open" and _answers(q, r):
            q.update(state="answered", answer={"at": r["at"], "choice": _whole(r.get("choice")), "text": r.get("text")})
    return list(got.values())
