"""The tools of the apps that keep their things in files: Easel, Keystone, Checkpoint, Foley, Airtime, Commons, Relay.
They read what the app wrote and go no further. What is left out on purpose is named beside each app."""
from __future__ import annotations

import importlib.util
import json
import os
import re
import sqlite3
import sys
from pathlib import Path

from . import gamenotes
from .cuts import fill
from .safe import (Refused, choice, flag, hide, inside, line, number, obj, python_exe, read_json, read_text, run, text, when)
from .tool import Tool

HERE = Path(__file__).resolve().parent


def _d(v) -> dict:
    return v if isinstance(v, dict) else {}


def _l(v) -> list:
    return v if isinstance(v, list) else []


ANSWERS = ".pixelhub/answers.md"


def _easel_store(app) -> dict:
    return _d(read_json(app.folder, ".pixelhub", "feedback.json"))


def easel_review(app, a, cancel) -> str:
    return read_text(app.folder, ".pixelhub", "REVIEW.md") or "Easel has not written a review yet."


def easel_animations(app, a, cancel) -> str:
    out = inside(app.folder, "output")
    where = out.as_posix()
    want, rows = a.get("find", "").lower(), []
    marks = _d(_easel_store(app).get("marks"))
    said = {}
    for key, m in marks.items():
        newest = max((x for x in _d(m).values() if isinstance(x, dict)), key=lambda x: str(x.get("t")), default={})
        said[key.split("/")[0]] = line(newest.get("mark"), 20)
    try:
        for e in os.scandir(out):
            if e.is_dir(follow_symlinks=False) and want in e.name.lower() and not e.name.startswith("prev"):
                rows.append((e.stat().st_mtime, e.name))
    except FileNotFoundError:
        return f"There are no animations yet: {where} is not there."
    rows.sort(reverse=True)
    n = a.get("limit", 60)
    return f"{len(rows)} folder{'s' * (len(rows) != 1)}{f' with “{line(want, 80)}” in their name' if want else ''} in {where}, newest first:\n" + "\n".join(
        f"- {name}, changed {when(t)}" + (f", {said[name]}" if said.get(name) else "") for t, name in rows[:n])


def easel_answer(app, a, cancel) -> str:
    d = _easel_store(app)
    note = next((n for n in _l(d.get("notes")) if _d(n).get("id") == a["note"]), None)
    if not note:
        raise Refused(f"Easel has no note {a['note']}. Read the review for the open ones.")
    if note.get("status") != "open":
        raise Refused(f"Note {a['note']} is already closed.")
    if a["state"] == "fixed" and not a.get("version"):
        raise Refused("“fixed” needs the version it was fixed in, such as prev21.")
    what = f"fixed in {a['version']}" if a["state"] == "fixed" else a["state"]
    row = f"{a['note']}: {what} - {line(a['text'], 500)}\n"
    p = inside(app.folder, *ANSWERS.split("/"))
    with open(p, "a+b") as f:  # one line at the end, nothing before it is touched
        f.seek(0, os.SEEK_END)
        if f.tell():
            f.seek(-1, os.SEEK_END)
            row = row if f.read(1) == b"\n" else "\n" + row
        f.write(row.encode("utf-8"))
    return f"Your answer to {a['note']} was added to answers.md. The owner closes the note."


def _answered(app, a, r) -> str:
    """The last answer to this note in the file, and how the note stands in Easel."""
    mine = [x for x in (read_text(app.folder, *ANSWERS.split("/")) or "").splitlines() if x.startswith(f"{a['note']}: ")]
    if not mine:
        raise Refused(f"answers.md has no line for {a['note']}")
    note = next((n for n in _l(_easel_store(app).get("notes")) if _d(n).get("id") == a["note"]), {})
    return f"“{line(mine[-1], 700)}” is the last of {len(mine)} answers to this note in answers.md; the note is {line(note.get('status') or 'not there any more', 40)}."


EASEL = [
    Tool("review", "The owner's open notes with frames and boxes, and which rounds were approved or rejected.", obj(), easel_review),
    Tool("animations", "The animations in Easel, newest first, with the owner's last mark.",
         obj(find=text("only names with this in them", 80), limit=number("how many", 1, 300)), easel_animations),
    Tool("answer_note", "Answer one of the owner's open notes. Only the owner closes it.",
         obj(("note", "state", "text"), note=text("the note's id, such as n12", 8, pattern=r"n[0-9]{1,6}"),
             state=choice("what became of it", "fixed", "not done", "question"),
             version=text("for “fixed”: the version, such as prev21", 20, pattern=r"[A-Za-z0-9_-]{1,20}"),
             text=text("what was done, why not, or the question", 500)), easel_answer, changes=True, now=_answered),
]


# ---- Keystone -----------------------------------------------------------------------------------------------------------
# Left out: every command that writes a file, the scraper, the phone server, chapters as a whole.
SLUG = r"[a-z0-9][a-z0-9-]{0,60}"
RANGE = r"[0-9]{1,5}(-[0-9]{0,5})?|-[0-9]{1,5}"


def _books(app) -> list[str]:
    try:
        return sorted(e.name for e in os.scandir(inside(app.folder, "books")) if e.is_dir(follow_symlinks=False)
                      and re.fullmatch(SLUG, e.name))
    except FileNotFoundError:
        return []


def _novel(app, a, cancel, *args, codes=(0,)) -> str:
    if a["book"] not in _books(app):
        raise Refused(f"There is no book “{a['book']}”. There are: {', '.join(_books(app)) or 'none'}.")
    script = inside(app.folder, "novel.py")
    if not script.is_file():
        raise Refused("This Keystone has no novel.py.")
    return run([python_exe(app), "-B", str(script), "--book", a["book"], *args], app.folder, 60, cancel=cancel, codes=codes) or "Nothing."


def _opt(name: str, v) -> list[str]:
    return [] if v in (None, "", False) else [f"--{name}"] if v is True else [f"--{name}={v}"]


def keystone_books(app, a, cancel) -> str:
    b = _books(app)
    return "Books: " + ", ".join(b) if b else "There are no books yet."


BOOK = text("the book, as `books` names it", 61, pattern=SLUG)
AT = number("as of this chapter", 0, 99999)
KEYSTONE = [
    Tool("books", "Which books there are.", obj(), keystone_books),
    Tool("status", "Where a book stands: chapters, words, open threads.", obj(("book",), book=BOOK),
         lambda app, a, c: _novel(app, a, c, "status")),
    Tool("search", "Find text in chapters, fact files and cards.",
         obj(("book", "text"), book=BOOK, text=text("what to look for"), where=choice("where", "chapters", "facts", "canon", "all"),
             chapters=text("a range such as 10-40", 12, pattern=RANGE), limit=number("how many", 1, 200)),
         lambda app, a, c: _novel(app, a, c, "search", *_opt("in", a.get("where")), *_opt("chapters", a.get("chapters")),
                                  *_opt("limit", a.get("limit")), "--", a["text"])),
    Tool("entity", "Everything known about one character, place or thing.",
         obj(("book", "entity"), book=BOOK, entity=text("its id, name or alias", 100), at=AT, short=flag("leave out the card's prose")),
         lambda app, a, c: _novel(app, a, c, "state", *_opt("at", a.get("at")), *_opt("short", a.get("short")), "--", a["entity"])),
    Tool("who", "All characters, places and things with their status.", obj(("book",), book=BOOK, at=AT),
         lambda app, a, c: _novel(app, a, c, "who", *_opt("at", a.get("at")))),
    Tool("threads", "The plot threads and which are overdue.", obj(("book",), book=BOOK, at=AT, all=flag("closed ones too")),
         lambda app, a, c: _novel(app, a, c, "threads", *_opt("at", a.get("at")), *_opt("all", a.get("all")))),
    Tool("secrets", "Who knows what.", obj(("book",), book=BOOK, at=AT, who=text("one character, or “reader”", 100)),
         lambda app, a, c: _novel(app, a, c, "secrets", *_opt("at", a.get("at")), *_opt("who", a.get("who")))),
    Tool("timeline", "Dated events.", obj(("book",), book=BOOK, chapters=text("a range such as 10-40", 12, pattern=RANGE)),
         lambda app, a, c: _novel(app, a, c, "timeline", *_opt("chapters", a.get("chapters")))),
    Tool("lint", "Contradictions and loose ends.", obj(("book",), book=BOOK, level=choice("from which weight on", "error", "warn", "info")),
         lambda app, a, c: _novel(app, a, c, "lint", *_opt("level", a.get("level")), codes=(0, 1))),
]


# ---- Checkpoint ---------------------------------------------------------------------------------------------------------
# Left out: the games' own folders, opening Studio.
def _games(app) -> tuple[list, dict]:
    d = _d(read_json(app.folder, "games.json"))
    return [g for g in _l(d.get("games")) if isinstance(g, dict) and isinstance(g.get("id"), str)], \
        _d(_d(read_json(app.folder, "data", "read.json")).get("games"))


def _reading(kept, gid) -> dict:
    return _d(_d(kept.get(gid)).get("reading"))


def _say(v, deep=0) -> str:
    """What Checkpoint read from a game's notes, as plain lines."""
    if isinstance(v, dict):
        return "\n".join(f"{k}: {s}" for k, x in v.items() if (s := _say(x, deep + 1)) and k not in ("sig", "read")) if deep < 5 else ""
    if isinstance(v, list):
        return "\n".join(f"- {s}" for x in v[:40] if (s := _say(x, deep + 1))) if deep < 5 else ""
    return line(v, 1500) if v not in (None, "", False) else ""


def _root(app) -> str:
    """The folder all games lie in, as Checkpoint has it."""
    return str(_d(read_json(app.folder, "games.json")).get("root") or app.folder.parent)


def checkpoint_games(app, a, cancel) -> dict:
    games, kept = _games(app)
    rows, data, root = [], [], _root(app)
    for g in games:
        r = _reading(kept, g["id"])
        st = _d(r.get("status")).get("is") or _d(g.get("status")).get("is") or "no status"
        n = gamenotes.about(root, g, r.get("read"))
        rows.append(f"- {g['id']}: {line(g.get('name'), 80)}, {line(st, 30)}. {line(g.get('about'), 200)}"
                    + (f" Notes last changed {n['changed']} ({line(n['last_note'], 120)})." if n["changed"] else "") + (" It has a PAUSED.md: `game` tells more." if n["paused_file"] else ""))
        data.append({"id": g["id"], "name": g.get("name"), "status": st, "status_read": when(r["read"]) if isinstance(r.get("read"), (int, float)) else "",
                     "notes_changed": n["changed"], "last_note": n["last_note"], "notes_newer_than_status": len(n["changed_since"]), "paused_file": n["paused_file"]})
    old = sum(d["notes_newer_than_status"] > 0 for d in data)
    return {"text": f"{len(rows)} games:\n" + "\n".join(rows) + "\nThe status is what Checkpoint last read in the notes; “last changed” is about the notes, work that left no note isn't seen."
            + (f" In {old} of them notes changed after the reading: `game` names them." if old else ""), "data": {"games": data}}


def checkpoint_game(app, a, cancel) -> str:
    games, kept = _games(app)
    g = next((x for x in games if x["id"] == a["game"]), None)
    if not g:
        raise Refused(f"There is no game “{a['game']}”. `games` lists them.")
    r = _reading(kept, g["id"])
    mine = _d(_d(_d(read_json(app.folder, "data", "mine.json")).get("games")).get(g["id"]))
    parts = [f"{line(g.get('name'), 80)} ({g['id']})", line(g.get("about"), 400),
             "Places: " + ("; ".join(f"{line(_d(p).get('name'), 120)} ({_d(p).get('id')})" for p in _l(g.get("places"))) or "none")]
    for k, title in (("status", "Status"), ("stands", "Where it stands"), ("next", "Next"), ("problems", "Problems")):
        if s := _say(r.get(k)):
            parts.append(f"{title}\n{s}")
    if own := "\n".join(f"- {k}: {line(_d(x).get('v'), 600)}" for k, x in mine.items() if isinstance(x, dict)):
        parts.append("The owner's own entries\n" + own)
    n = gamenotes.about(_root(app), g, r.get("read"))
    if isinstance(r.get("read"), (int, float)) or n["text"]:
        parts.append((f"Read by Checkpoint {when(r['read'])}. " if isinstance(r.get("read"), (int, float)) else "") + n["text"])
    return "\n\n".join(p for p in parts if p)


CHECKPOINT = [
    Tool("games", "Every game with its status, when its notes last changed, and whether it has a PAUSED.md.", obj(), checkpoint_games),
    Tool("game", "One game: where it stands, what is next, problems, places.",
         obj(("game",), game=text("the game's id, from `games`", 41, pattern=r"[a-z][a-z0-9-]{0,40}")), checkpoint_game),
]


# ---- Foley --------------------------------------------------------------------------------------------------------------
# Left out: scanning, sending files to a project, stars and collections.
TYPES = ("sound", "music", "icon", "texture", "model", "effect", "other")
LICENCES = ("cc0", "free", "own", "credit", "other", "limited", "unknown")
MAY = {"cc0": "yes", "free": "yes", "own": "yes", "credit": "yes, with the credit line", "limited": "no, only in some cases",
       "other": "no, its licence doesn't fit", "unknown": "no, its licence is unknown"}


def _foley(app):
    p = inside(app.folder, "data", "index.db")
    if not p.is_file():
        raise Refused("Foley has not looked through this PC yet. Open it once.")
    try:
        db = sqlite3.connect(p.as_uri() + "?mode=ro", uri=True, timeout=10)
        db.execute("PRAGMA query_only=1")
        mine = inside(app.folder, "data", "mine.db")
        if mine.is_file():
            db.execute("ATTACH ? AS mine", (mine.as_uri() + "?mode=ro",))
    except sqlite3.Error:
        raise Refused("Foley's list can't be read right now.") from None
    db.row_factory = sqlite3.Row
    return db


def _ask(app, *queries) -> list:
    db = _foley(app)
    try:
        return [db.execute(q, args).fetchall() for q, args in queries]
    except sqlite3.Error as e:
        raise Refused("Foley's list can't be read right now." if "no such" not in str(e) else "Foley has nothing of that kind yet.") from None
    finally:
        db.close()


def foley_search(app, a, cancel) -> str:
    words = re.findall(r"\w+", a["text"].lower().replace("_", " "))[:12]
    if not words:
        raise Refused("Give at least one word to look for.")
    cond, args = ["words MATCH ?", "f.hidden=0", "f.lead=1"], [" AND ".join(f'"{w}"*' for w in words)]
    for key, col in (("type", "f.type"), ("licence", "f.grp")):
        if a.get(key):
            cond.append(f"{col}=?")
            args.append(a[key])
    if a.get("longest"):
        cond.append("f.seconds<=?")
        args.append(a["longest"])
    frm = f"FROM words w JOIN files f ON f.id=w.rowid WHERE {' AND '.join(cond)}"
    n, rows = _ask(app, (f"SELECT count(*) {frm}", args), (
        f"SELECT f.id, f.name, f.title, f.type, f.seconds, f.width, f.height, f.source, f.grp, f.lic {frm} "
        "ORDER BY bm25(words, 10, 6, 4, 2, 1), f.id LIMIT ? OFFSET ?", [*args, a.get("limit", 30), a.get("skip", 0)]))
    out = [f"{n[0][0]} found."]
    for r in rows:
        size = f", {r['seconds']:.1f} s" if r["seconds"] else f", {r['width']}x{r['height']}" if r["width"] else ""
        out.append(f"- {r['id']}: {line(r['title'] or r['name'], 120)} ({r['type']}{size}), {line(r['source'], 60)}, "
                   f"licence: {line(r['lic'], 60) or r['grp']}")
    return "\n".join(out)


def foley_item(app, a, cancel) -> dict:
    rows, uses = _ask(app, ("SELECT * FROM files WHERE id=? AND hidden=0", (a["id"],)),
                      ("SELECT project, path FROM uses WHERE file=? ORDER BY project LIMIT 20", (a["id"],)))
    if not rows:
        raise Refused(f"Foley has nothing with the number {a['id']}.")
    r = rows[0]
    out = [f"{k}: {line(r[c], 500)}" for k, c in (("name", "name"), ("title", "title"), ("type", "type"), ("file", "path"), ("from", "source"),
           ("tags", "tags"), ("author", "author"), ("link", "url"), ("licence", "lic"), ("licence group", "grp"), ("licence known from", "lic_from"),
           ("licence note", "lic_note")) if r[c]]
    credit = {"cc0": False, "free": False, "own": False, "credit": True}.get(r["grp"])
    out += [f"may it be used: {MAY.get(r['grp'], MAY['unknown'])}"] + ([f"credit needed: {'yes' if credit else 'no'}"] if credit is not None else [])
    if r["grp"] == "free":
        out.append("the licence text itself is not in Foley: these are the words of its list")
    if r["lic"] and (r["author"] or r["url"]):
        out.append(("credit line: " if credit is not False else "if you want to name the author all the same: ") + line(f"\"{r['title'] or r['name']}\"{' by ' + r['author'] if r['author'] else ''}"
                                          f"{', ' + r['url'] if r['url'] else ''} ({r['lic']})", 700))
    if uses:
        out.append("used in: " + "; ".join(f"{line(u['project'], 80)}: {line(u['path'], 200)}" for u in uses))
    return {"text": "\n".join(out), "data": {"id": r["id"], "file": Path(r["path"]).as_posix(), "licence": r["lic"] or "", "licence_group": r["grp"],
                                           "may_be_used": MAY.get(r["grp"], MAY["unknown"]), "credit_needed": credit}}


def foley_collections(app, a, cancel) -> str:
    if a.get("collection"):
        rows, = _ask(app, ("SELECT f.id, f.name, f.title, f.type FROM mine.collections c JOIN mine.members m ON m.coll=c.id "
                           "JOIN files f ON f.path=m.path WHERE c.name=? ORDER BY f.name LIMIT 300", (a["collection"],)))
        return "\n".join(f"- {r['id']}: {line(r['title'] or r['name'], 120)} ({r['type']})" for r in rows) or "Nothing in it."
    rows, stars = _ask(app, ("SELECT c.name, count(m.path) AS n FROM mine.collections c LEFT JOIN mine.members m ON m.coll=c.id "
                             "GROUP BY c.id ORDER BY c.name", ()), ("SELECT count(*) FROM mine.stars", ()))
    return "\n".join([f"- Starred: {stars[0][0]}"] + [f"- {line(r['name'], 60)}: {r['n']}" for r in rows])


FOLEY = [
    Tool("search", "Find sounds, music, icons, textures and models on this PC, with their licence.",
         obj(("text",), text=text("words to look for"), type=choice("only this kind", *TYPES), licence=choice("only this licence group", *LICENCES),
             longest=number("at most this many seconds", 1, 36000), limit=number("how many", 1, 100), skip=number("leave out the first ones")),
         foley_search),
    Tool("item", "One of them: file, author, licence, whether credit is needed and the credit line, where it is used.", obj(("id",), id=number("its number", 1, 10 ** 9)), foley_item),
    Tool("collections", "The owner's collections, or what is in one.", obj(collection=text("a collection's name", 60)), foley_collections),
]


# ---- Airtime ------------------------------------------------------------------------------------------------------------
# Left out: approving, posting, comments, and every key or sign-in file. Its own reader does the reading; it can't write.
AIR_SAFE = ("id", "date", "brand", "title", "status", "promise", "duration", "blockers", "posted_on", "never_post", "engagement_stage")


def _air(app, cancel) -> dict:
    spec = importlib.util.spec_from_file_location("overarch_airtime_settings", inside(app.folder, "app", "settings.py"))
    m = importlib.util.module_from_spec(spec)
    keep, sys.dont_write_bytecode = sys.dont_write_bytecode, True
    try:
        spec.loader.exec_module(m)
        content = str(m.CONTENT)
    except Exception:
        raise Refused("Airtime's content folder isn't known.") from None
    finally:
        sys.dont_write_bytecode = keep
    out = run([python_exe(app), "-I", "-B", str(inside(app.folder, "app", "reader.py")), content, content, "load"],
              app.folder / "app", 90, cancel=cancel)
    try:
        d = json.loads(out)
    except ValueError:
        raise Refused("Airtime could not read its content.") from None
    if _d(d).get("refused"):
        raise Refused("Airtime could not read its content.")
    return _d(d)


def _video(v: dict) -> str:
    return f"- {line(v.get('id'), 60)}: {line(v.get('title'), 160)} ({line(v.get('brand'), 40)}, {line(v.get('status'), 40)}" + \
        (f", posted on {', '.join(map(str, _l(v.get('posted_on'))))}" if v.get("posted_on") else "") + ")"


def airtime_drafts(app, a, cancel) -> str:
    vids = [v for v in _l(_air(app, cancel).get("videos")) if isinstance(v, dict) and (not a.get("brand") or v.get("brand") == a["brand"])]
    wait = [v for v in vids if v.get("file") and not v.get("posted_on") and not v.get("decision") and not v.get("never_post")]
    return f"{len(wait)} drafts wait for the owner's OK (of {len(vids)} videos):\n" + "\n".join(map(_video, wait[:100]))


def airtime_video(app, a, cancel) -> str:
    v = next((v for v in _l(_air(app, cancel).get("videos")) if _d(v).get("id") == a["id"]), None)
    if not v:
        raise Refused(f"Airtime has no video “{line(a['id'], 60)}”.")
    out = [f"{k}: {json.dumps(v[k], ensure_ascii=False)[:1500]}" for k in AIR_SAFE if v.get(k) not in (None, "", [], {})]
    if v.get("captions"):
        out.append("captions: " + json.dumps(v["captions"], ensure_ascii=False)[:6000])
    return "\n".join(out)


def airtime_calendar(app, a, cancel) -> dict:
    d = _air(app, cancel)
    rows = [r for r in _l(d.get("schedule")) if isinstance(r, dict) and (not a.get("brand") or r.get("brand") == a["brand"])]
    keys = ("at", "when", "date", "brand", "platform", "video_id", "title", "state", "status", "url")
    some, all_, hold = rows[-a.get("limit", 60):], len(rows), _d(d.get("hold"))
    head = f"{all_} entries" + (f", the last {len(some)} of them here" + (f"; limit: {all_} gives all" if all_ <= 300 else "") if len(some) < all_ else "") + ":"
    rests = _d(d.get("mode")).get("paused") is True
    text_ = "\n".join([head, *("- " + ", ".join(line(r[k], 160) for k in keys if r.get(k)) for r in some)])
    if rests:
        text_ += "\nPosting is paused in Airtime: nothing goes out until the owner goes on."
    if hold.get("note"):
        text_ += f"\nMaking new videos is on hold: {line(hold['note'], 300)}"
    return {"text": text_, "data": {"entries": [{k: r[k] for k in keys if r.get(k)} for r in some], "all": all_, "posting_paused": rests}}


def airtime_results(app, a, cancel) -> str:
    d = _air(app, cancel)
    an, out = _d(d.get("analytics")), []
    latest = {}
    for r in _l(an.get("accounts")):
        latest[(_d(r).get("brand"), _d(r).get("platform"))] = r
    if latest:
        out.append("Followers\n" + "\n".join(f"- {line(b, 40)}, {line(p, 20)}: {line(r.get('followers'), 20)} ({line(r.get('snapshot_at'), 25)})"
                                             for (b, p), r in latest.items() if not a.get("brand") or b == a["brand"]))
    posts = [p for p in _l(an.get("posts")) if isinstance(p, dict) and (not a.get("brand") or p.get("brand") == a["brand"])]
    out.append(f"Posts: {len(posts)}\n" + "\n".join("- " + ", ".join(f"{k} {line(v, 120)}" for k, v in p.items()
               if v not in (None, "", [], {}) and isinstance(v, (str, int, float))) for p in posts[-a.get("limit", 40):]))
    for k, title in (("review", "Review"), ("next_changes", "Next changes")):
        if d.get(k):
            out.append(f"{title}\n{d[k] if isinstance(d[k], str) else json.dumps(d[k], ensure_ascii=False, indent=1)}"[:8000])
    return "\n\n".join(out)


BRAND = text("only this brand", 40)
AIRTIME = [
    Tool("drafts", "Finished videos that wait for the owner's OK. Only the owner decides, in Airtime.", obj(brand=BRAND), airtime_drafts),
    Tool("video", "One video: status, what holds it up, captions.", obj(("id",), id=text("its id", 80)), airtime_video),
    Tool("calendar", "What is planned and what was posted, and whether posting is paused.", obj(brand=BRAND, limit=number("how many", 1, 300)), airtime_calendar),
    Tool("results", "Followers, posts and their figures.", obj(brand=BRAND, limit=number("how many posts", 1, 200)), airtime_results),
]


# ---- Commons and Relay, through their own code in Node --------------------------------------------------------------------
def _node(app) -> str:
    """The node.exe that came with the app, else the one installed on this PC."""
    own = app.folder / "runtime" / "node.exe"
    if own.is_file():
        return str(own)
    for d in (os.environ.get("ProgramFiles", r"C:\Program Files"),):
        p = Path(d) / "nodejs" / "node.exe"
        if p.is_file():
            return str(p)
    raise Refused(f"Node, which {app.name} runs on, isn't there.")


def _js(app, script: str, ask: dict, cancel) -> str:
    out = run([_node(app), str(HERE / script), str(app.folder)], app.folder, 60, feed=json.dumps(ask | {"whole": True}), cancel=cancel)
    try:
        d = json.loads(out)
    except ValueError:
        raise Refused(f"{app.name} could not answer that.") from None
    if d.get("refused"):
        raise Refused(line(d["refused"]))
    return fill(d)["text"]


def _piece(text: str, words: list[str]) -> str:
    """A little of a text around the first word. Hidden first and cut then: a piece of a key, or a password without the word
    before it, doesn't look like one any more."""
    text = " ".join(hide(text).split())
    at = max(0, text.lower().find(words[0]) - 40)
    return ("…" if at else "") + text[at:at + 160] + ("…" if len(text) > at + 160 else "")


def commons_search(app, a, cancel) -> str:
    got, words = _js(app, "commons_read.mjs", {"do": "search", "text": a["text"]}, cancel), a["text"].lower().split()
    out = []  # what is missing stands first: a long answer, and the search over all apps, are cut at the end
    if got["unread"]:
        out.append("Not everything could be read, so something may be missing from: " + ", ".join(got["unread"]) + ".")
    if got["most"]:
        out.append("The search ends at 100 boards with a hit, so older ones may be missing. More words find fewer.")
    out += ["\n".join([b["head"], *("  - " + _piece(s, words) for s in b["texts"])]) for b in got["hits"]] or ["Nothing found."]
    return "\n".join(out)


# Left out in Commons: links to a board, host.json, private notes, votes, and any change (that needs the host's key).
COMMONS = [
    Tool("boards", "The boards on this PC.", obj(), lambda app, a, c: _js(app, "commons_read.mjs", {"do": "boards"}, c)),
    Tool("search", "Find text on all boards.", obj(("text",), text=text("words to look for")), commons_search),
    Tool("board", "The text on one board, without private notes.", obj(("board",), board=text("its id, from `boards`", 24, pattern=r"[A-Za-z0-9_-]{6,24}")),
         lambda app, a, c: _js(app, "commons_read.mjs", {"do": "board", "board": a["board"]}, c)),
]
# Left out in Relay: replies, new sessions, prompts and question boxes, codes, devices, keys, the security log.
SESSION = text("the session's id, from `sessions`", 36, pattern=r"[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}")
RELAY = [
    Tool("usage", "How much of each Claude account's limit is used.", obj(), lambda app, a, c: _js(app, "relay_read.mjs", {"do": "usage"}, c)),
    Tool("sessions", "The Claude sessions running on this PC, and which one needs the owner. To answer one, the owner uses Relay.",
         obj(), lambda app, a, c: _js(app, "relay_read.mjs", {"do": "sessions"}, c)),
    Tool("messages", "The newest messages of one session, with who wrote each. Only `the owner` is proven to be theirs. Keys and passwords are hidden.",
         obj(("session",), session=SESSION, limit=number("how many", 1, 60)),
         lambda app, a, c: _js(app, "relay_read.mjs", {"do": "messages", "session": a["session"], "limit": a.get("limit", 20)}, c)),
]
