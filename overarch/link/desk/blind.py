"""A judge that has never seen the work (N5). blind_make prepares pictures so that nothing in them says what they are meant to be,
and gives the words a session hands to a fresh helper. blind_answers compares what the helper saw with what was meant, and keeps it.
No service is asked: the helper is one the session starts itself."""
from __future__ import annotations

import json
import re
import secrets
import shutil
import tempfile
import time
from pathlib import Path

from .. import folders, pics
from ..safe import MEDIA_MEMORY, Refused, flag, inside, line, log, many, number, obj, path, run, text, when
from ..tool import Tool

ENDINGS = (".png", ".jpg", ".jpeg", ".webp", ".gif", ".bmp", ".tga")
QUESTIONS = (("what", "What is it? Name the thing or scene in a few words."), ("first", "What is the first thing you see?"),
             ("wrong", "What looks wrong, broken, unclear or unfinished? Write \"nothing\" if nothing does."), ("sure", "How sure are you of the first answer, 1 (a guess) to 5 (certain)?"))
STOP = frozenset("a an the of in on at with and or some kind like looks look very small big large it is this that to for from as its his her their picture image icon drawing cartoon stylized stylised style game 3d 2d pixel art".split())
KEEP = 500
ORDER = """You are asked to look at {n}. You know nothing about {them}, and that is the point: say only what you see.
Rules: open only the files named here, with the Read tool. Look for nothing else: no other file, no folder listing, no search, no project notes. Don't guess what the asker hopes to hear, and don't ask.
{files}
For each picture, answer in plain English:
{questions}
Look at each picture by itself, in this order, and answer before you open the next one.
Your whole final answer is this JSON and nothing else:
{{"look": "{id}", "answers": [{{"picture": "A", "what": "...", "first": "...", "wrong": "...", "sure": 3}}]}}"""


def _home(*parts) -> Path:
    return inside(folders.store() / "blind", *parts)


def _load(id: str) -> dict:
    if not re.fullmatch(r"look-[0-9a-f]{8}", id):
        raise Refused(f"“{line(id, 40)}” is no blind look. It is called look- and eight signs.")
    try:
        return json.loads(_home(f"{id}.json").read_text(encoding="utf-8"))
    except FileNotFoundError:
        raise Refused(f"There is no blind look {id}. blind_look lists them.") from None
    except (OSError, ValueError) as e:
        raise Refused(f"The blind look {id} can't be read ({type(e).__name__}).") from None


def _save(d: dict) -> None:
    to = _home(f"{d['id']}.json")
    to.parent.mkdir(parents=True, exist_ok=True)
    part = to.with_suffix(f".{secrets.token_hex(3)}.part")
    try:
        part.write_text(json.dumps(d, ensure_ascii=False, indent=1), encoding="utf-8")
        part.replace(to)
    except OSError as e:
        part.unlink(missing_ok=True)
        raise Refused(f"The blind look could not be kept ({e.strerror or type(e).__name__}).") from None


# ---- comparing words --------------------------------------------------------------------------------------------------------------------------
def stem(w: str) -> str:
    w = w.casefold()
    for end, back in (("ies", "y"), ("ves", "f"), ("sses", "ss"), ("ches", "ch"), ("shes", "sh"), ("xes", "x"), ("ings", ""), ("ing", ""), ("ers", "er"), ("s", ""), ("ed", ""), ("en", "")):
        if w.endswith(end) and len(w) - len(end) + len(back) >= 3 and not (end == "s" and w.endswith("ss")):
            return w[:len(w) - len(end)] + back
    return w


def words(s: str) -> set[str]:
    return {stem(w) for w in re.findall(r"[^\W_]+", s.casefold()) if w not in STOP}


def compare(meant: str, also: list[str], said: str) -> tuple[str, list[str]]:
    """("seen" | "partly" | "not seen", the words that were found). One of `also` is as good as `meant`."""
    has, best = words(said), ("not seen", [])
    glued = "".join(re.findall(r"[^\W_]+", said.casefold()))
    for way in [meant, *also]:
        want = words(way)
        hit = {w for w in want if w in has or len(w) >= 5 and w in glued}
        if want and hit == want:
            return "seen", sorted(hit)
        if len(hit) > len(best[1]):
            best = "partly", sorted(hit)
    return best


# ---- making ------------------------------------------------------------------------------------------------------------------------------------
def order(d: dict) -> str:
    n = len(d["pictures"])
    return ORDER.format(n="one picture" if n == 1 else f"{n} pictures", them="it" if n == 1 else "them", id=d["id"], questions="\n".join(f"- {k}: {q}" for k, q in QUESTIONS),
                        files="\n".join(f"Picture {p['name']}: {p['file']}" for p in d["pictures"]))


def blind_make(app, a, cancel):
    given = [(folders.read_path(p["path"], ENDINGS), p) for p in a["pictures"]]
    d = {"id": "look-" + secrets.token_hex(4), "at": time.time(), "project": str(folders.project() or ""), "answers": [], "pictures": []}
    mixed = secrets.SystemRandom().sample(given, len(given))
    names = [chr(65 + n) if n < 26 else "A" + chr(65 + n - 26) for n in range(len(mixed))]
    stage = Path(tempfile.mkdtemp(prefix="ovdesk-"))
    try:
        exe, libs = pics._exe(app)
        jobs = [{"path": str(p), "to": str(stage / f"{n}.png"), "most": 1400} for (p, _), n in zip(mixed, names)]
        got = json.loads(run([exe, "-I", "-B", str(Path(__file__).with_name("worker.py")), libs], stage, 120, json.dumps({"do": "neutral", "jobs": jobs}), cancel, memory=MEDIA_MEMORY))["got"]
        if bad := [f"{p.name}: {g['error']}" for (p, _), g in zip(mixed, got) if "error" in g]:
            raise Refused("; ".join(bad))
        top = folders.write_folder(None, "look")   # never beside the work: the helper would see where it lies
        for (p, one), n, g in zip(mixed, names, got):
            to = folders.write_path(f"{top.as_posix()}/{n}.png")
            pics._move(str(stage / f"{n}.png"), to, False)
            d["pictures"].append({"name": n, "file": to.as_posix(), "from": p.as_posix(), "meant": one["meant"], "also": one.get("also", []), "size": g["size"], "moving": g["moving"]})
    finally:
        shutil.rmtree(stage, ignore_errors=True)
    _save(d)
    old = sorted(_home().glob("look-*.json"), key=lambda p: p.stat().st_mtime)[:-KEEP]
    for p in old:
        p.unlink(missing_ok=True)
    said = order(d)
    moving = [p["name"] for p in d["pictures"] if p["moving"]]
    return {"text": f"Blind look {d['id']}, {len(names)} picture{'s' * (len(names) != 1)} in a random order, without names, places or data in them.\n"
                    "Start one fresh helper of the kind that only reads (Explore: it is not told the project's rules) and give it the text between the lines word for word. Add nothing: no title, no hint, no reason. Its answer goes to blind_answers.\n"
                    f"-----\n{said}\n-----" + (f"\nNote: {', '.join(moving)} moves; only its middle frame is shown." if moving else ""),
            "data": {"look": d["id"], "order": said, "pictures": [p["file"] for p in d["pictures"]]}}


# ---- answers -----------------------------------------------------------------------------------------------------------------------------------
def _parse(s: str) -> dict:
    a, b = s.find("{"), s.rfind("}")
    try:
        d = json.loads(s[a:b + 1]) if a >= 0 else None
    except (ValueError, RecursionError):
        d = None
    if not isinstance(d, dict) or not isinstance(d.get("answers"), list):
        raise Refused("That is not the JSON the helper was asked for. Ask the same helper once more for only the JSON; don't write it yourself.")
    return d


def _told(d: dict) -> set[str]:
    """Words a helper can only know from outside: the project's and the files' names, unless they are what is meant."""
    out = set()
    for p in d["pictures"]:
        out |= words(re.sub(r"(?<=[a-z])(?=[A-Z])|[_\W\d]+", " ", Path(p["from"]).stem)) - words(" ".join([p["meant"], *p["also"]]))
    return {w for w in out | (words(Path(d["project"]).name) if d["project"] else set()) if len(w) > 3}


def _verdicts(d: dict, one: dict) -> list[dict]:
    out = []
    for p in d["pictures"]:
        x = next((x for x in one["answers"] if x["picture"] == p["name"]), None)
        if x is None:
            out.append({"picture": p["name"], "meant": p["meant"], "verdict": "no answer", "found": []})
            continue
        v, found = compare(p["meant"], p["also"], x["what"])
        first = compare(p["meant"], p["also"], x["first"])[0]
        out.append({**x, "meant": p["meant"], "verdict": v, "found": found, "first_is_it": first != "not seen"})
    return out


def _say(d: dict) -> str:
    rows = []
    for p in d["pictures"]:
        rows.append(f"{p['name']}: meant “{line(p['meant'], 100)}”" + (f" (or {', '.join(line(x, 60) for x in p['also'])})" if p["also"] else "") + f", {Path(p['from']).name}")
        seen = [next(v for v in _verdicts(d, one) if v["picture"] == p["name"]) for one in d["answers"]]
        for n, v in enumerate(seen, 1):
            if v["verdict"] == "no answer":
                rows.append(f"  helper {n}: no answer")
                continue
            rows.append(f"  helper {n}: {v['verdict'].upper()}. Says “{line(v['what'], 160)}” (sure {v['sure']} of 5). Sees first: {line(v['first'], 120)}. Wrong: {line(v['wrong'], 300)}")
        if len(seen) > 1:
            rows.append(f"  together: {sum(v['verdict'] == 'seen' for v in seen)} of {len(seen)} saw it, {sum(v['verdict'] == 'partly' for v in seen)} partly")
    return "\n".join(rows)


def blind_answers(app, a, cancel):
    got = _parse(a["answers"])
    d = _load(a.get("look") or str(got.get("look", "")))
    if got.get("look") not in (None, d["id"]):
        raise Refused(f"These answers are for {line(got['look'], 40)}, not for {d['id']}.")
    names, one = [p["name"] for p in d["pictures"]], {"at": time.time(), "helper": line(a.get("helper", ""), 80), "answers": []}
    for x in got["answers"]:
        if not isinstance(x, dict) or x.get("picture") not in names or any(y["picture"] == x["picture"] for y in one["answers"]):
            raise Refused(f"Each answer names one of the pictures {', '.join(names)}, each once.")
        sure = x.get("sure")
        one["answers"].append({"picture": x["picture"], **{k: line(x.get(k) or "", 600) for k in ("what", "first", "wrong")}, "sure": sure if type(sure) is int and 1 <= sure <= 5 else "?"})
    if len(d["answers"]) >= 20:
        raise Refused("20 helpers have answered this look already. Make a new one.")
    if any(o["answers"] == one["answers"] for o in d["answers"]):
        raise Refused("Exactly these answers are kept already.")
    leak = sorted(words(" ".join(x[k] for x in one["answers"] for k in ("what", "first", "wrong"))) & _told(d))
    one["knew"] = leak
    d["answers"].append(one)
    _save(d)
    v = _verdicts(d, one)
    problems = [f"no answer for {x['picture']}" for x in v if x["verdict"] == "no answer"]
    notes = [f"Careful: the answers use {', '.join(leak)}, which also stands in the project's or a file's name. If the picture doesn't show that, the helper knew more than it should; ask a new one."] if leak else []
    notes.append("Only words were compared, so read “partly” and “not seen” yourself: another word for the same thing counts as not seen. Put it into `also` next time." if any(x["verdict"] in ("partly", "not seen") for x in v) else "Read what they call wrong; that is not judged here.")
    return {"text": f"Kept in {d['id']}.\n" + "\n".join(notes), "data": {"look": d["id"], "answers": v, "helpers": len(d["answers"])}, "problems": problems}


def _look_now(app, a, r) -> str:
    d = _load(r["data"]["look"])
    here = sum(Path(p["file"]).is_file() for p in d["pictures"])
    return f"{d['id']} holds {len(d['pictures'])} pictures ({here} of the copies are there) and the answers of {len(d['answers'])} helpers."


def _answers_now(app, a, r) -> str:
    d = _load(r["data"]["look"])
    return f"{d['id']}, {len(d['answers'])} helper{'s' * (len(d['answers']) != 1)}\n{_say(d)}"


def blind_look(app, a, cancel):
    if "look" in a:
        d = _load(a["look"])
        return {"text": f"{d['id']}, {when(d['at'])}, {len(d['answers'])} helper{'s' * (len(d['answers']) != 1)}\n{_say(d)}" + ("" if d["answers"] else f"\nNobody has answered yet. The text for the helper:\n-----\n{order(d)}\n-----"),
                "data": {"look": d["id"], "pictures": d["pictures"], "answers": [_verdicts(d, o) for o in d["answers"]]}}
    every = []
    top, mine = _home(), str(folders.project() or "")
    for p in sorted(top.glob("look-*.json"), key=lambda p: -p.stat().st_mtime) if top.is_dir() else []:
        try:
            d = _load(p.stem)
        except Refused as e:
            log(str(e))
            continue
        if a.get("all") or d["project"] == mine:
            every.append(d)
    size, page = 20, a.get("page", 1)
    rows = []
    for d in every[(page - 1) * size:page * size]:
        v = [x["verdict"] for o in d["answers"] for x in _verdicts(d, o)]
        rows.append(f"- {d['id']}, {when(d['at'])}: {', '.join(line(p['meant'], 40) for p in d['pictures'][:6])}: " + (f"{v.count('seen')} seen, {v.count('partly')} partly, {v.count('not seen')} not seen" if v else "no answers yet"))
    return {"text": f"{len(every)} blind look{'s' * (len(every) != 1)}{'' if a.get('all') else ' of this project'}.\n" + "\n".join(rows), "data": {"looks": [d["id"] for d in every]}}


TOOLS = [
    Tool("blind_make", "Prepares a look by somebody who has never seen the work: copies the pictures under neutral names, without data, in a random order, and gives the exact text for a fresh helper. Say what each is meant to be; the helper never gets that.",
         obj(("pictures",), pictures=many("the pictures", obj(("path", "meant"), path=path("a picture"), meant=text("what somebody should see in it, for example: wooden treasure chest", 200), also=many("other words that count as well", text("words", 100), 20)), 12)), blind_make, changes=True, long=300, now=_look_now),
    Tool("blind_answers", "Takes the helper's JSON as it came, compares it with what the pictures were meant to be, and keeps it. Several helpers may answer the same look.",
         obj(("answers",), answers=text("the helper's whole answer, unchanged", 20_000), look=text("which look, when the answer doesn't say", 40), helper=text("which helper, for example Explore 1", 80)), blind_answers, changes=True, now=_answers_now),
    Tool("blind_look", "The blind looks of this project and how they went, or one with all its answers.", obj(look=text("one look", 40), all=flag("true: of all projects"), page=number("which page", 1, 1000)), blind_look),
]
