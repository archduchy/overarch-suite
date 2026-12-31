"Relay's tools for sessions:"
from __future__ import annotations

import json
import os
import re
import threading
import time
from datetime import datetime, timedelta
from pathlib import Path

from .. import folders
from ..safe import Refused, choice, flag, hide, line, log, many, number, obj, path, run, text, when
from ..tool import Tool
from . import relay_store as store

HERE = Path(__file__).resolve().parent
PAGE = 15
FRESH = 20.0        # seconds one look at the sessions is used again
COMPACT_AT = 300_000
COMPACTS = 2
SID = r"[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}"
_look: dict = {}
_lock = threading.Lock()
PROCESSES = None    # tests put made-up programs here


# ---- Relay's own code, in Node -----------------------------------------------------------------------------------------------
def _js(app, ask: dict, cancel, seconds=40) -> dict:
    from ..small import _node
    ask = {**ask, "seconds": seconds, "store": str(folders.store())}
    out = run([_node(app), str(HERE / "relay_look.mjs"), str(app.folder)], app.folder, seconds + 45, feed=json.dumps(ask), cancel=cancel)
    try:
        d = json.loads(out)
    except ValueError:
        raise Refused("Relay's code gave no proper answer. Try again; if it stays, report it with overarch's feedback.") from None
    if d.get("refused"):
        raise Refused(line(d["refused"], 300))
    return d


ARGS = {"sid": rf"--session-id[= ]\"?({SID})", "res": rf"--resume[= ]\"?({SID})", "model": r"--model[= ]\"?([\w.\[\]-]+)", "pm": r"--permission-mode[= ]\"?([\w-]+)"}


def _processes() -> list[dict]:
    """The running claude.exe, in the form Relay's normalizeProcs takes. Of a command line only Relay's four named parts are
    kept. PowerShell, which Relay asks, takes ten seconds and more; this takes none. [] lets Relay ask itself."""
    if PROCESSES is not None:
        return PROCESSES
    try:
        from hub import winapi as w
        out = []
        for pid, (name, ppid) in w.processes().items():
            if name == "claude.exe" and (p := w.process(pid)):
                said = " ".join(p["argv"][1:])
                got = {k: m[1] for k, x in ARGS.items() if (m := re.search(x, said, re.I))}
                out.append({"pid": pid, "ppid": ppid, "exe": p["exe"], "started": int(p["born"] * 1000), **got})
        return out
    except (ImportError, AttributeError, OSError) as e:
        log(f"the running programs can't be read, so Relay asks for them itself: {e}")
        return []


def _live(app, cancel, full=False) -> dict:
    """One look at the running sessions, used again for some seconds."""
    with _lock:
        had = _look.get("d")
        if had and _look["app"] == str(app.folder) and time.monotonic() - _look["at"] < FRESH and (_look["full"] or not full):
            return had
        d = _js(app, {"do": "live", "processes": _processes(), "full": full}, cancel)
        _look.update(d=d, at=time.monotonic(), full=full, app=str(app.folder))
        return d


# ---- small helpers -------------------------------------------------------------------------------------------------------------
def _ref(s: dict) -> str:
    'How a session is named:'
    name = line(s.get("title") or "no title", 80).replace("[", "(").replace("]", ")")
    return f"[{name}](#{s['link']})" if s.get("link") else f"“{name}” (session {s['id']})"


def _ago(ms) -> str:
    m = max(0, int((time.time() * 1000 - (ms or 0)) / 60000))
    return "just now" if m < 1 else f"{m} min ago" if m < 90 else f"{m // 60} h ago" if m < 2880 else f"{m // 1440} days ago"


def _norm(p: str) -> str:
    return re.sub(r"^/([a-z])/", r"\1:/", p.replace("\\", "/").lower()).rstrip("/")


def _page(rows: list, a: dict, size=PAGE) -> tuple[list, str]:
    n, last = a.get("page", 1), max(1, -(-len(rows) // size))
    return rows[(n - 1) * size:n * size], f"\nPage {n} of {last}, {len(rows)} in all." if last > 1 else ""


def _day(s: str, name: str, after=False) -> int | None:
    if not s:
        return None
    try:
        d = datetime.strptime(s, "%Y-%m-%d") + timedelta(days=1 if after else 0)
        return int(d.timestamp() * 1000)
    except (ValueError, OverflowError, OSError):
        raise Refused(f"{name} has to be a day such as 2026-12-24, not “{line(s, 30)}”.") from None


def _me(a: dict) -> str:
    """The session that asks: as given, else as Claude Code names it to its programs."""
    s = a.get("session") or os.environ.get("CLAUDE_CODE_SESSION_ID", "")
    if not re.fullmatch(SID, s):
        raise Refused("I can't tell which session you are. Give `session`: your session's id, from Relay's `sessions`.")
    return s


def _writer(a: dict) -> tuple[str, bool]:
    """(the session that writes, whether that is proven). Claude Code's own word counts; another session's name is refused."""
    own, said = os.environ.get("CLAUDE_CODE_SESSION_ID", ""), a.get("session", "")
    if not re.fullmatch(SID, own):
        return _me(a), False
    if said and said.lower() != own.lower():
        raise Refused(f"`session` names another session. You are session {own}, and only in that name can you write here. Leave `session` out.")
    return own, True


def _mark(sure: bool) -> dict:
    """What is stored with a line whose session nobody can prove."""
    return {} if sure else {"not_proven": True}


def _unsure(sure: bool) -> str:
    return "" if sure else " Claude Code doesn't say here which session calls, so the session you gave is stored as not proven."


def _seen(s: str) -> str:
    """What a person sees of a text: these characters show nothing."""
    return re.sub("[\u00ad\u034f\u061c\u115f\u1160\u17b4\u17b5\u180b-\u180f\u200b-\u200f\u202a-\u202e\u2060-\u206f\u2800\u3164\ufe00-\ufe0f\ufeff\uffa0\U000e0000-\U000e0fff]", "", line(s)).strip()


def _by(who, row: dict) -> str:
    return line(who, 40) + (" (not proven)" if row.get("not_proven") else "")


def _some(d: dict, a: dict) -> list[dict]:
    """The sessions of one project folder or name, or one session."""
    want, every = a.get("project", "").lower(), d["sessions"]
    if a.get("session"):
        every = [s for s in every if s["id"] == a["session"]]
    if "/" in want or "\\" in want:
        w = _norm(want)
        return [s for s in every if _norm(s["cwd"]) == w or _norm(s["cwd"]).startswith(w + "/")]
    return [s for s in every if want in s["project"].lower() or want in _norm(s["cwd"]).split("/")]


def _note(d: dict) -> str:
    out = [d["trouble"]] if d.get("trouble") else []
    if d.get("unread"):
        out.append("NOT everything was looked at: the history can't be read right now of session " + ", ".join(line(x, 40) for x in d["unread"]))
    if any(s["part"] for s in d["sessions"]):
        out.append("some histories were not read to their end in time; ask again and it goes on from there")
    return f"\nNote: {'; '.join(out)}." if out else ""


# ---- who has what, who waits, sizes -----------------------------------------------------------------------------------------------
def who_has_what(app, a, cancel):
    d = _live(app, cancel)
    names = {s["id"]: s for s in d["sessions"]}
    some, on = _some(d, a), _norm(a.get("file", ""))
    if on:
        def fits(p):
            p = _norm(p)
            return p == on or p.startswith(on + "/") or ("/" not in on and on in p.rsplit("/", 1)[-1]) or (not re.match(r"([a-z]:)?/", on) and p.endswith("/" + on))
        some = [{**s, "files": f} for s in some if (f := [f for f in s["files"] if fits(f["path"])])]
        if not some:
            return (f"No running session edited “{line(a['file'], 200)}” with Claude's edit tools, as far as the histories were read. "
                    "Files changed by a shell command or a script are not seen." + _note(d))
        some.sort(key=lambda s: -s["files"][0]["last"])
    if not some:
        return ("No Claude session is running." if not d["sessions"] else "No running session fits that. Projects now: "
                + ", ".join(sorted({s["project"] for s in d["sessions"]})) + ".") + _note(d)
    most = 40 if a.get("detail") else 5 if on else 3
    rows, more = _page(some, a, 6)
    out = []
    for s in rows:
        x = [f"- {_ref(s)}, {s['project']}, {s['account']}, {s['flag'].replace('_', ' ')}, active {_ago(s['last'])}"]
        if s["doing"]:
            x.append(f"  doing: {s['doing']}" + (f" (step {s['plan'][0] + 1} of {s['plan'][1]})" if s["plan"] else ""))
        if s["agents"]:
            x.append(f"  helpers running: {len(s['agents'])}" + (f" ({'; '.join(s['agents'][:8])})" if a.get("detail") else ""))
        if s["files"]:
            x.append(f"  files ({len(s['files'])}): " + "; ".join(f"{f['path']} ({f['edits']}x, {_ago(f['last'])})" for f in s["files"][:most])
                     + (f"; {len(s['files']) - most} more" if len(s["files"]) > most else ""))
        if s["tools"]:
            x.append("  used in the last hour: " + "; ".join(f"{'Studio ' if t['kind'] == 'roblox' else ''}{t['name']} ({_ago(t['last'])})" for t in s["tools"][:4]))
        for c in s["clash"][:3]:
            x.append(f"  CAREFUL, also edited in the last hour by {', '.join(_ref(names[i]) for i in c['with'] if i in names)}: {c['path']}")
        out.append("\n".join(x))
    head = f"{len(some)} of {len(d['sessions'])} running sessions." if len(some) < len(d["sessions"]) else f"{len(some)} running sessions."
    return {"text": f"{head}\n" + "\n".join(out) + more + _note(d), "data": {"sessions": rows}}


def _waits(s: dict) -> tuple[str, int, int]:
    'Details left out.'
    opened = min((t["at"] for t in s["open"] if t["at"]), default=0)
    if s["stopped"]:
        return ("a usage limit to start over" if s["stopped"]["kind"] == "limit" else f"it was stopped by an error: {s['stopped']['text']}"), s["stopped"]["at"], 1
    if s["need"] == "box":
        return f"the owner, a question box is open: {s['question']}", opened or s["last"], 0
    if s["need"] == "question":
        return f"the owner, it asked: {s['question']}", s["answered"] or s["last"], 0
    if s["need"] == "slow":
        return f"{s['open'][0]['name'] if s['open'] else 'a tool'}, which gives no sign: it may be a permission prompt for the owner, or a long job", opened or s["last"], 1
    if s["agents"]:
        return f"{len(s['agents'])} of its helpers", opened or s["last"], 3
    if s["flag"] == "stuck":
        return "nothing one can see: it stopped in the middle of its work", s["last"], 1
    if s["flag"] == "working":
        return f"{s['open'][0]['name']} to finish" if s["open"] else "nothing, it works", opened or s["last"], 4
    return "its next message: its turn is finished", s["answered"] or s["last"], 5


def waiting(app, a, cancel):
    d = _live(app, cancel)
    every = sorted(((*_waits(s), s) for s in _some(d, a)), key=lambda w: (w[2], w[1]))
    some = [w for w in every if a.get("all") or w[2] < 4]
    rows, more = _page(some, a)
    out = [f"- {_ref(s)}, {s['project']}: waits for {what}, since {when(since)} ({_ago(since)})" for what, since, _, s in rows]
    rest = len(every) - len(some)
    return ("\n".join(out) or "No session waits for something.") + more + (f"\n{rest} more just work or are finished; `all` shows them." if rest else "") + _note(d) + \
        "\nAnswering stays with the owner, in Relay or in Claude."


def sizes(app, a, cancel):
    d = _live(app, cancel, full=True)
    some = sorted(_some(d, a), key=lambda s: (-len(s["compacts"]), -s["tokens"]))
    if not some:
        return "No running session fits that." + _note(d)
    rows, more = _page(some, a)
    out = []
    for s in rows:
        n, k = len(s["compacts"]), s["tokens"] / 1000
        do = "over: it should have handed over already" if n > COMPACTS else "hand over before the next compact" if n == COMPACTS else ""
        turns = f", about {max(0, int((COMPACT_AT - s['tokens']) / s['turn']))} more turns until the next" if s["turn"] and s["tokens"] < COMPACT_AT else ""
        out.append(f"- {_ref(s)}, {s['project']}: {k:.0f}k of {COMPACT_AT // 1000}k ({s['tokens'] * 100 // COMPACT_AT} %), {'' if s['sure'] else 'at least '}{n} of {COMPACTS} compacts used"
                   f"{f' (last {when(s_last)})' if (s_last := s['compacts'][-1] if n else 0) else ''}{turns}{f'. {do}' if do else ''}")
    return "\n".join(out) + more + "\nTokens are what the last answer had in view." + _note(d)


def tokens(app, a, cancel):
    days = a.get("days", 7)
    ask = {"do": "tokens", "project": _project_key(a), "session": a.get("session", ""), "from": (a.get("page", 1) - 1) * PAGE, "size": PAGE,
           "day": "" if a.get("session") and "days" not in a else (datetime.now() - timedelta(days=days - 1)).strftime("%Y-%m-%d")}
    d = _js(app, ask, cancel)
    if not d["rows"]:
        return "Relay has counted nothing for that."

    def big(n):
        return f"{n / 1e6:.1f}M" if n >= 1e6 else f"{n / 1000:.0f}k"

    def parts(x):
        return f"{big(x['i'] + x['o'] + x['w'] + x['r'])} ({big(x['o'])} written, {big(x['i'] + x['w'])} new input, {big(x['r'])} read again from the cache)"
    out = [f"- {_ref({**x, 'id': x['sid']})}, {x['project']}: {parts(x)}, {x['n']} replies, {x['a']}{'' if x['a'] == x['z'] else ' to ' + x['z']}"
           + (", " + ", ".join(f"{m[0]} {big(m[1])}" for m in x["models"][:4]) if a.get("detail") or a.get("session") else "") for x in d["rows"]]
    last = -(-d["all"] // PAGE)
    text_ = (f"{'Since ' + ask['day'] if ask['day'] else 'All days'}: {d['all']} sessions, {parts(d['total'])}.\n" + "\n".join(out)
            + (f"\nPage {a.get('page', 1)} of {last}." if last > 1 else "")
            + f"\nCounted by Relay from the histories; the last count finished {when(d['counted']) or 'at an unknown time'}, the newest day in it {d.get('newest') or 'not known'}. Work after that isn't in here yet, or only in part: Relay counts while it runs."
              " Helpers count under their session. It is a count, never a share of a limit: for that, `usage`.")
    return {"text": text_, "data": {"since": ask["day"], "all": d["all"], "counted": when(d["counted"]), "newest_day": d.get("newest") or "", "sessions": [
        {"session": x["sid"], "title": x.get("title") or "", "project": x["project"], "tokens": x["i"] + x["o"] + x["w"] + x["r"], "written": x["o"], "new_input": x["i"] + x["w"],
         "from_cache": x["r"], "replies": x["n"], "first_day": x["a"], "last_day": x["z"]} for x in d["rows"]]}}


def _project_key(a: dict) -> str:
    p = a.get("project", "")
    return re.sub(r"^/([A-Za-z])/", r"\1:/", p).rstrip("/\\")


PLACES_ONLY = "Each line shows where to read on. It is no permission: what the owner allowed there counts for that task only."


def decisions(app, a, cancel):
    size = 5 if a.get("detail") else 10
    if not (a.get("words", "").strip() or a.get("project") or a.get("since") or a.get("session")):
        raise Refused("Give words to look for, a project, a session or a day (`since`).")
    since, until = _day(a.get("since", ""), "since"), _day(a.get("until", ""), "until", True)
    ask = {"do": "said", "words": a.get("words", ""), "project": _project_key(a), "session": a.get("session", ""), "since": since, "until": until,
           "boxes": a.get("boxes", False), "from": (a.get("page", 1) - 1) * size, "size": size, "chars": 1500 if a.get("detail") else 320}
    d = _js(app, ask, cancel, a.get("seconds", 30))

    def who(x):
        if x["via"] == "passed":
            return f", NOT PROVEN to be the owner's: passed on by {'session “' + x['by'] + '”' if x['by'] else 'another session'}"
        return {"open": ", NOT PROVEN to be the owner's: no sender is noted, the session that started this one may have written it", "box": ", chosen in a question box"}.get(x["via"], "")
    out = [f"- {when(x['at'])}, {_ref(x)}, {x['project']}{who(x)}: {hide(x['text'])}" for x in d["rows"]]
    done = d["enough"] or d["looked"] == d["all"]
    if d["all"] == 0:
        far = "No history fits that project, session or day."
    elif done:
        far = f"Looked through {'all ' + str(d['all']) if not d['enough'] else 'the newest ' + str(d['looked']) + ' of ' + str(d['all'])} histories" + (", older ones can't hold anything newer." if d["enough"] else ".")
    else:
        far = (f"NOT everything was looked at: {d['looked']} of {d['all']} histories, back to those last used {when(d['back']) or 'just now'}. "
               "Ask the same again: it goes on from there, and what was read once is quick.")
    here = ask["from"] + len(d["rows"])
    more = f"\n{'At least ' if not done or d['enough'] else ''}{d['found']} found; page {a.get('page', 1)} shows {ask['from'] + 1} to {here}." if d["found"] > here or ask["from"] else ""
    return ("\n".join(out) + "\n" + PLACES_ONLY if out else "The owner said nothing like that in what was looked at.") + more + f"\n{far}"


# ---- orders, queue, questions -------------------------------------------------------------------------------------------------------
def _order_project(a: dict) -> str:
    p = a.get("project") or (folders.project().name if folders.project() else "")
    if not p:
        raise Refused("Which project? Give `project`, for example “my game”.")
    return re.split(r"[\\/]", p.rstrip("\\/"))[-1]


def _link(a: dict, sid: str, sure: bool) -> str:
    return a.get("source") or (os.environ.get("CLAUDE_CODE_HOST_SESSION_ID", "") if sure else "") or sid


def _order(o: dict) -> str:
    last = o["story"][-1] if o["story"] else {}
    return (f"{o['id']}, {o['state'].upper()}: “{line(o.get('words'), 400)}” (asked {when(o.get('said') or o['at'])}, from {line(o.get('link'), 80)}{' (session not proven)' if o.get('not_proven') else ''}"
            + (f"; {o['state']} {when(o['changed'])} by {_by(last.get('by'), last)}" if last else "") + (f": {line(last['note'], 300)}" if last.get("note") else "") + ")")


def _order_now(app, a, r) -> str:
    name = _order_project(a)
    every = store.orders(store.orders_file(name))
    o = next((o for o in every if o["id"] == r["data"]["order"]), None)
    if o is None:
        raise Refused(f"order {r['data']['order']} is not in the file")
    return f"order {_order(o)}. {name} has {sum(x['state'] in ('asked', 'doing') for x in every)} open orders."


def orders(app, a, cancel):
    if not a.get("project") and not folders.project():
        names = sorted(p.stem[2:] for p in (folders.store() / "orders").glob("p-*.jsonl"))
        return "Projects with orders: " + (", ".join(names) or "none yet") + "."
    name = _order_project(a)
    every, f = store.orders(store.orders_file(name)), a.get("find", "").lower()
    state = a.get("state", "open")
    some = [o for o in every if (state == "all" or o["state"] == state or state == "open" and o["state"] in ("asked", "doing")) and f in str(o.get("words", "")).lower()]
    rows, more = _page(some, a)
    out = []
    for o in rows:
        out.append(f"- {_order(o)}")
    n = {s: sum(o["state"] == s for o in every) for s in store.STATES}
    return f"{name}: " + ", ".join(f"{n[s]} {s}" for s in store.STATES) + ".\n" + ("\n".join(out) or "None of that kind.") + more + \
        "\nWritten down by sessions; the words were not checked against the owner's message. `decisions` shows where to look for the message itself."


def order_add(app, a, cancel):
    (me, sure), name = _writer(a), _order_project(a)
    p, words, said = store.orders_file(name), a["words"].strip(), _day(a.get("said", ""), "said")
    if not words:
        raise Refused("words is empty: give what the owner said, word for word.")
    with store.turn(p):
        same = next((o for o in store.orders(p) if " ".join(o.get("words", "").lower().split()) == " ".join(words.lower().split()) and o["state"] in ("asked", "doing")), None)
        if same:
            return {"text": f"It stands there already as {same['id']}, {same['state']}. Nothing was written.", "data": {"order": same["id"]}}
        row = {"do": "add", "id": store.secrets.token_hex(3), "at": round(store.now(), 1), "by": me, "link": _link(a, me, sure), "project": name, "words": words,
               "state": "doing" if a.get("doing") else "asked", **({"said": said} if said else {}), **_mark(sure)}
        store.add(p, row)
    return {"text": f"Order {row['id']} of {name} is written down as {row['state']}. Set it with order_set when it is finished or dropped." + _unsure(sure), "data": {"order": row["id"]}}


def order_set(app, a, cancel):
    (me, sure), name = _writer(a), _order_project(a)
    p = store.orders_file(name)
    if a["state"] in ("dropped", "finished") and not a.get("note", "").strip():
        raise Refused(f"Give a note with “{a['state']}”: " + ("why it was dropped, and whether the owner said so." if a["state"] == "dropped" else "what was built and how it was checked."))
    with store.turn(p):
        o = next((o for o in store.orders(p) if o["id"] == a["id"]), None)
        if o is None:
            raise Refused(f"{name} has no order {line(a['id'], 20)}. `orders` lists them.")
        store.add(p, {"do": "set", "id": o["id"], "at": round(store.now(), 1), "by": me, "state": a["state"], "note": a.get("note", ""), **_mark(sure)})
    return {"text": f"Order {o['id']} was {o['state']} and is {a['state']} now." + _unsure(sure), "data": {"order": o["id"]}}


STUDIO = "Roblox Studio places are not in this queue: they have Checkpoint's own locks (app `marquee`)."


def _queue_now(app, a, r) -> str:
    return "\n" + queue(app, {}, None)


def queue(app, a, cancel):
    every = store.tickets()
    out = []
    for thing, what in store.THINGS.items():
        here = [t for t in every if t["thing"] == thing]
        if not here:
            out.append(f"- {thing} ({what}): free")
            continue
        out.append(f"- {thing} ({what}):")
        for n, t in enumerate(here, 1):
            say = f"has it until {when(t['end'])}" if t["state"] == "has it" else f"is next and can take it until {when(t['until'])}" if t["state"] == "is next" else f"waits, for {t['minutes']} minutes"
            out.append(f"  {n}. ticket {t['id']}, session {_by(t['session'], t)}: {say}, for “{line(t['for'], 160)}”")
    return "\n".join(out) + f"\n{STUDIO}"


def queue_take(app, a, cancel):
    me, sure = _writer(a)
    t = store.take(a["thing"], me, a.get("why", ""), a.get("minutes", 30), sure)
    if t["state"] == "has it":
        return f"You have {t['thing']} until {when(t['end'])}, ticket {t['id']}. Give it back with queue_done as soon as you are finished; at the end of its time it is gone by itself." + _unsure(sure)
    here = [x for x in store.tickets() if x["thing"] == t["thing"]]
    ends = here[0].get("end") or here[0].get("until")
    return (f"Taken. You are number {next(n for n, x in enumerate(here, 1) if x['id'] == t['id'])} in line for {t['thing']}, ticket {t['id']}. The place before you is free at {when(ends)} at the latest. "
            f"Nobody calls you: look with `queue`, and when it is your turn call queue_take again within {store.CLAIM // 60} minutes. Do something else meanwhile." + _unsure(sure))


def queue_done(app, a, cancel):
    me, sure = _writer(a)
    t = store.give_back(a["ticket"], me, sure)
    if not sure:
        log(f"ticket {t['id']} for {t['thing']} was given back in the name of session {me}, not proven")
    return f"Ticket {t['id']} for {t['thing']} is given back." + _unsure(sure)


def ask_owner(app, a, cancel):
    me, sure = _writer(a)
    words = a["question"].strip()
    if not _seen(words):
        raise Refused("question is empty.")
    if n := next((n for n, c in enumerate(a.get("choices", []), 1) if not _seen(c)), 0):
        raise Refused(f"Choice {n} is empty: the owner would see an answer without words. Leave it out or write it.")
    pics = [folders.read_path(p, (".png", ".jpg", ".jpeg", ".webp", ".gif")).as_posix() for p in a.get("pictures", [])]
    with store.turn(store.questions_file()):
        mine = [q for q in store.questions() if q.get("session") == me and q["state"] == "open"]
        if any(q["text"] == words for q in mine):
            raise Refused("You asked exactly that already, and it is still open.")
        if len(mine) >= store.OPEN:
            raise Refused(f"You have {len(mine)} open questions. Take one back with ask_withdraw first, or decide something yourself.")
        q = {"do": "ask", "id": store.secrets.token_hex(3), "at": round(store.now(), 1), "session": me, "link": _link(a, me, sure), "project": _order_project(a) if a.get("project") or folders.project() else "",
             "text": words, "choices": a.get("choices", []), "pictures": pics, **({"until_then": a["until_then"]} if a.get("until_then") else {}), **_mark(sure)}
        store.add(store.questions_file(), q)
    return {"text": f"Question {q['id']} is written down. " + ("The owner sees it in Relay. " if (store.questions_file().parent / "page.json").is_file() else
                    "Relay has no page for these questions yet, so the owner doesn't see it by itself: name it in your report as well. ") +
                    "Look for the answer with owner_answers, and go on with other work." + _unsure(sure), "data": {"id": q["id"]}}


def ask_withdraw(app, a, cancel):
    me, sure = _writer(a)
    with store.turn(store.questions_file()):
        q = next((q for q in store.questions() if q["id"] == a["id"]), None)
        if q is None or q.get("session") != me:
            raise Refused(f"You have no question {line(a['id'], 20)}.")
        if not sure and not q.get("not_proven"):
            raise Refused(f"Question {q['id']} belongs to session {me}, and Claude Code doesn't say that you are that session, so it was left alone.")
        if q["state"] != "open":
            raise Refused(f"Question {q['id']} is {q['state']} already.")
        store.add(store.questions_file(), {"do": "withdraw", "id": q["id"], "at": round(store.now(), 1), "session": me, **_mark(sure)})
    return {"text": f"Question {q['id']} is taken back." + _unsure(sure), "data": {"id": q["id"]}}


def _question(q: dict) -> str:
    return f"{q['id']}, {q['state'].upper()}, asked {when(q['at'])}{' in ' + line(q['project'], 60) if q.get('project') else ''}{', the asking session is not proven' if q.get('not_proven') else ''}: {line(q['text'], 600)}"


def _question_now(app, a, r) -> str:
    every, id = store.questions(), r["data"]["id"]
    q = next((q for q in every if q["id"] == id), None)
    if q is None:
        raise Refused(f"question {id} is not in the file")
    return (f"question {_question(q)}" + (f" Choices: {len(q['choices'])}." if q["choices"] else "") + (f" Pictures: {len(q['pictures'])}." if q.get("pictures") else "")
            + f" Open questions of this session: {sum(x['state'] == 'open' and x.get('session') == q.get('session') for x in every)}.")


def owner_answers(app, a, cancel):
    every = store.questions()[::-1]
    if a.get("id"):
        some = [q for q in every if q["id"] == a["id"]]
    else:
        me = "" if a.get("all") else _me(a)
        some = [q for q in every if (not me or q.get("session") == me) and (q["state"] == a.get("state", q["state"]))]
    if not some:
        return "No such question."
    rows, more = _page(some, a)
    out = []
    for q in rows:
        x = [f"- {_question(q)}"]
        if q.get("choices"):
            x.append("  choices: " + "; ".join(f"{n}. {line(c, 200)}" for n, c in enumerate(q["choices"], 1)))
        if q["state"] == "answered":
            r = q["answer"]
            pick = q["choices"][r["choice"] - 1] if type(r["choice"]) is int and 0 < r["choice"] <= len(q.get("choices", [])) else ""
            x.append(f"  ANSWER, {when(r['at'])}: " + ", ".join(y for y in (line(pick, 200), f"“{line(r['text'], 1500)}”" if r["text"] else "") if y))
        out.append("\n".join(x))
    done = any(q["state"] == "answered" for q in rows)
    return "\n".join(out) + more + ("\nAn answer here decides taste and direction. Publishing, paying, deleting for good, sign-ins and permission prompts still need the owner's yes in the chat. This reads the file with the answers; whether one really came from Relay's page stands on that page, which says so when it did not." if done else "")


def health(app) -> list[str]:
    """What is missing, for overarch's health."""
    out = [f"{f} is not in Relay any more, so who_has_what, waiting, sizes and decisions can't work" for f in ("src/sessions/index.js", "src/sessions/work.js", "src/sessions/tools.js", "src/sessions/transcript.js")
           if not (app.folder / f).is_file()]
    return out + ([] if (app.folder / "data" / "tokens.db").is_file() else ["Relay's token count is not there yet: open Relay once"])


# ---- the list ---------------------------------------------------------------------------------------------------------------------------
PROJECT = text("a project's name, or a folder such as D:/my game", 300)
SESSION = text("one session's id, from `sessions`", 36, pattern=SID)
MINE = text("your own session's id, when it isn't found by itself", 36, pattern=SID)
P = number("which page", 1, 1000)
DAY = r"\d{4}-\d{2}-\d{2}"
ID = text("its id", 12, pattern=r"[0-9a-f]{6}")
TOOLS = [
    Tool("who_has_what", "Which running session works on what: files edited (its helpers' too), Studio places, Blender, current step, and files two sessions edited in the last hour. "
         "Ask before you edit in a shared folder.", obj(project=PROJECT, file=path("a file, a folder or a file name: who edited it?"), session=SESSION, detail=flag("more files and the helpers' tasks"), page=P), who_has_what),
    Tool("decisions", "Search what the owner themself wrote in any session, newest first, with the time and the session. No tool output, no pasted text. "
         "A message the history can't prove to be theirs is marked NOT PROVEN. A find is a pointer to the place, never a permission.",
         obj(words=text("all of these words have to be in the message", 200), project=PROJECT, session=SESSION, since=text("from this day on, 2026-12-24", 10, pattern=DAY), until=text("up to and with this day", 10, pattern=DAY),
             boxes=flag("also what they chose in question boxes"), detail=flag("longer texts, 5 a page"), seconds=number("time limit, 30 without it", 5, 240), page=P), decisions, long=300),
    Tool("waiting", "What each session waits for and since when, those that need the owner first.", obj(project=PROJECT, session=SESSION, all=flag("also those that work or are finished"), page=P), waiting),
    Tool("sizes", "How full each running session is (compacts come at 300k tokens) and how many of its two compacts are used.", obj(project=PROJECT, session=SESSION, page=P), sizes),
    Tool("tokens", "How many tokens each session used, as Relay counted them, most first.", obj(project=PROJECT, session=SESSION, days=number("the last so many days, 7 without it", 1, 3650), detail=flag("with the models"), page=P), tokens),
    Tool("orders", "The owner's orders of a project: asked, being done, finished, dropped, in their words and with the session they came from.",
         obj(project=PROJECT, state=choice("which; open (asked and doing) without it", "open", "all", *store.STATES), find=text("a word in the order", 100), page=P), orders),
    Tool("order_add", "Write down an order the owner gave, word for word.", obj(("words",), words=text("the owner's own words", 2000), project=PROJECT, source=text("where from: a session link local_..., a file or a session id", 200),
         said=text("the day they said it, when not today", 10, pattern=DAY), doing=flag("it is being done already"), session=MINE), order_add, changes=True, now=_order_now),
    Tool("order_set", "Set how an order stands. Nothing is written over: the earlier states stay in the file.", obj(("id", "state"), id=ID, state=choice("how it stands now", *store.STATES), note=text("what was done and checked, or why it was dropped", 1000),
         project=PROJECT, session=MINE), order_set, changes=True, now=_order_now),
    Tool("queue", "Who has Blender, the memory for a big job and the test line right now, and who waits.", obj(), queue),
    Tool("queue_take", "Get a scarce thing for some minutes, or a place in line for it. Call it again when it is your turn, or to make your time longer while nobody waits.",
         obj(("thing",), thing=choice("which", *store.THINGS), why=text("what for", 200), minutes=number("how long, 30 without it", 1, 240), session=MINE), queue_take, changes=True, now=_queue_now),
    Tool("queue_done", "Give a ticket back.", obj(("ticket",), ticket=ID, session=MINE), queue_done, changes=True, now=_queue_now),
    Tool("ask_owner", "Put a question for the owner into one list, with choices and pictures. For taste and direction; never for permission prompts, passwords or money.",
         obj(("question",), question=text("the question, in plain words", 2000), choices=many("the answers they can pick from", text("one", 300), 8), pictures=many("pictures to look at", path("a picture's path"), 12),
             until_then=text("what you do until they answer", 300), project=PROJECT, session=MINE), ask_owner, changes=True, now=_question_now),
    Tool("ask_withdraw", "Take one of your own open questions back.", obj(("id",), id=ID, session=MINE), ask_withdraw, changes=True, now=_question_now),
    Tool("owner_answers", "Your questions to the owner and what they answered. No tool can write an answer.", obj(id=ID, state=choice("only these", "open", "answered", "withdrawn"), all=flag("every session's"), session=MINE, page=P), owner_answers),
]
