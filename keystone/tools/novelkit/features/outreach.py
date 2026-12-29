"""Readers and platforms (group H3): following up reader comments, the test-reader pack, one schedule per site, the
launch planner and chapters as sound files.

Nothing here posts, signs in or opens a site. Everything readers wrote (comments, a notes file that came back) is
untrusted text: it is checked and capped here, escaped by the page and never put into a prompt.

Actions
  outreach.comment_state, outreach.comment_draft, outreach.comment_find, outreach.comment_note
  outreach.packs, outreach.pack_make, outreach.pack_import, outreach.pack_forget
  outreach.sound_voices, outreach.sound_start, outreach.sound_state, outreach.sound_stop
  outreach.launch, outreach.launch_set, outreach.launch_item, outreach.launch_add, outreach.launch_remove, outreach.launch_clear
Data: the follow-up state of comments sits in app/comments.json beside the comments (`state`, `drafts`, `noted`);
app/testpacks.json holds the packs that were made and the ratings that came back; app/launch.json is the launch plan.
"""
from __future__ import annotations

import atexit
import datetime as dt
import difflib
import json
import math
import re
import secrets
import shutil
import subprocess
import tempfile
import threading
import time
from pathlib import Path

from . import _testpack, _voice, action, finding, loose_chapter, publishing, reading, stats, store

# ======================================================================================== comment follow-up (S32)
STATES = ("todo", "answered", "fixed", "leave")        # "todo" is never stored: it is what a comment starts as
MAX_ID = 200
FIND_CAP = 60
_QUOTED = re.compile("[\"\u201c\u201d]([^\"\u201c\u201d\n]{1,200})[\"\u201c\u201d]"
                     "|(?<!\\w)['\u2018]([^\n]{1,200}?)['\u2019](?!\\w)"
                     "|`([^`\n]{1,200})`|\\*([^*\n]{1,200})\\*")
# the patterns below read a comment in which quoted words are already swapped for \x01number\x01
_ONE = r"(\x01\d+\x01|[^\W\d_][\w'\u2019-]*)"
_GAP = r"[\s,;:.]*(?:the\s+(?:word|name)\s+)?"
_NOT = re.compile(rf"(?i){_ONE}[\s,;:.(]*(?:and\s+|but\s+)?\b(not|instead\s+of|rather\s+than)\b{_GAP}{_ONE}")
_SHOULD = re.compile(rf"(?i){_ONE}[\s,;:.]*(?:\b(?:should|must|needs?\s+to|ought\s+to|is\s+(?:meant|supposed)\s+to)\s+(?:be|read|say|have\s+been)\b"
                     rf"|->|=>|\u2192){_GAP}{_ONE}?")
_CHANGE = re.compile(rf"(?i)\b(?:change|replace|correct|swap)\s+(?:the\s+(?:word|name)\s+)?{_ONE}\s+(?:to|with|for|by|into)\s+{_ONE}")
_RIGHT_CUE = re.compile(r"(?i)\b(?:should|must|ought|needs?\s+to|meant\s+to|supposed\s+to|use|write|want|make\s+it)\b")
_WRONG_CUE = re.compile(r"(?i)\b(?:says?|said|reads?|wrote|written|typed|has|have|had|used|you\s+put)\b")
_WORD = re.compile(r"[^\W\d_]+(?:['\u2019-][^\W\d_]+)*")
_IN_CH = re.compile(r"(?i)\b(?:ch|chap|chapter|chp)\.?\s*(\d{1,5})\b")
_PLAIN = set("""typo typos misspelled misspelt spelling spelled grammar mistake error wrong word words should would could
chapter line paragraph sentence there their they're your you're this that with from have been just found small think
where when here author thanks thank please great love loved story the and for was instead missing extra again also
read reads reading said says like really very much more than then them these those what which into about over""".split())
# words that stand everywhere: not offered, except a longer one ("then") the comment calls wrong
_COMMON = _PLAIN | set("""a an i it its it's he she we us me my his her him our who whom of or to too in on at as by is are am
be been being do did does done so no not but if up out off had has have can will all any one two old new how why get got go
went way own same such only even still just well now most some every each other were your you yours their theirs ours""".split())
_SUBJECT = set("it this that these those there here which what he she they you we i word words line name sentence one and but or".split())
_TWINS = set("then than to too its it's your you're their they're there were where we're of off a an".split())


def _comment(book, id: str) -> dict:
    """One comment, pasted or collected, as the inbox shows it."""
    id = str(id)
    if not id or len(id) > MAX_ID:
        raise ValueError("no such comment")
    data = stats._comments_data(book)
    for c in data.get("items") or []:
        if isinstance(c, dict) and str(c.get("id")) == id and c.get("text"):
            return {"text": str(c["text"]), "author": str(c.get("author") or ""), "chapter": c.get("chapter")}
    if id.startswith("r:"):
        for it in stats.review_items(book, stats._root()):
            if it["id"] == id:
                return it
    raise ValueError("no such comment")


def _put(book, key: str, id: str, value) -> None:
    def upd(d):
        d = d if isinstance(d, dict) else {}
        m = d.get(key) if isinstance(d.get(key), dict) else {}
        if value in (None, ""):
            m.pop(id, None)
        else:
            m[id] = value
        d[key] = m
        return d
    store.update(store.book_file(book, "comments"), upd, {})


@action("outreach.comment_state")
def comment_state(ctx, book: str, id: str, state: str) -> dict:
    b = ctx.book(book)
    if state not in STATES:
        raise ValueError("a comment is to answer, answered, fixed or left")
    _comment(b, id)
    _put(b, "state", str(id), None if state == "todo" else state)
    return {"ok": True, "state": state}


@action("outreach.comment_draft")
def comment_draft(ctx, book: str, id: str, text: str = "", state: str | None = None) -> dict:
    """Keep the answer the user typed (an empty one removes it). Nothing is sent."""
    b = ctx.book(book)
    if not isinstance(text, str) or len(text) > 8000:
        raise ValueError("an answer is text of at most 8,000 characters")
    if state is not None and state not in STATES:
        raise ValueError("a comment is to answer, answered, fixed or left")
    _comment(b, id)
    _put(b, "drafts", str(id), text.strip())
    if state is not None:
        _put(b, "state", str(id), None if state == "todo" else state)
    return {"ok": True}


def _guess(text: str) -> tuple[list[str], tuple[str, str] | None]:
    """(the words to look for, best guess first; the pair the comment leaves open, or None). Of a wrong word and its
    correction the wrong one comes first, because that is what the chapter has: "X should be Y", "X not Y",
    "change X to Y", "X instead of Y"."""
    quotes = []

    def swap(m):
        quotes.append(next(g for g in m.groups() if g).strip(" .,;:!?\u2026"))
        return f"\x01{len(quotes) - 1}\x01"
    line = _QUOTED.sub(swap, str(text).replace("\x01", " "))
    wrongs, rights, open_ = [], [], None

    def word(tok):
        return quotes[int(tok.strip("\x01"))] if tok.startswith("\x01") else tok.strip("'\u2019-")

    def add(bad, good):
        if bad and bad.casefold() not in map(str.casefold, wrongs + rights):
            wrongs.append(bad)
        if good:
            rights.append(good)
    for m in _NOT.finditer(line):
        a, b = word(m[1]), word(m[3])
        before = re.split(r"[.!?\n]", line[:m.start()])[-1][-60:]
        should = [x.end() for x in _RIGHT_CUE.finditer(before)]
        says = [x.end() for x in _WRONG_CUE.finditer(before)]
        if not ("\x01" in m[1] or "\x01" in m[3]):  # bare words: "I am not sure" is no correction
            if {a.lower(), b.lower()} & _COMMON or not should and difflib.SequenceMatcher(None, a.lower(), b.lower()).ratio() < .6:
                continue
        elif a.lower() in _SUBJECT and "\x01" not in m[1]:  # "this is wrong, it is not 'waked'"
            continue
        first_wrong = bool(says) and not should
        if m[2].lower().startswith("instead") and not should and not says:
            first_wrong, open_ = True, (a, b)             # "waked instead of walked" is said both ways round
        add(*((a, b) if first_wrong else (b, a)))
    for rx in (_CHANGE, _SHOULD):
        for m in rx.finditer(line):
            a, b = word(m[1]), word(m[2]) if m[2] else ""
            bare = "\x01" not in m[1]
            if bare and a.lower() in _COMMON and not ({a.lower(), b.lower()} <= _TWINS
                                                      and difflib.SequenceMatcher(None, a.lower(), b.lower()).ratio() >= .5):
                if m[2] and "\x01" in m[2]:
                    rights.append(b)                      # "it should be 'walked'": the correction only
                continue
            add(a, b)
    low = {x.casefold() for x in rights}
    rest = [q for q in quotes if len(q) > 1 and q.casefold() not in low]
    # a correction is offered too when the comment quotes it: the chapter may have it after all
    pool = [x for x in rest + rights if x in quotes and x.lower() not in _COMMON and len(x) > 1]
    out = {}
    for x in [w for w in wrongs if len(w) > 3 or w.lower() not in _COMMON] + pool:  # "to" stands everywhere, "then" may help
        out.setdefault(x.casefold(), x)
    return list(out.values())[:8], open_


def guess_terms(text: str) -> list[str]:
    """What a typo report points at, best guess first."""
    return _guess(text)[0]


def _hits(body: str, term: str, cap: int) -> list[tuple[int, int]]:
    rx = finding._find_rx(term, True, False, False)
    return [m.span() for _, m in zip(range(cap), rx.finditer(body))]


@action("outreach.comment_find")
def comment_find(ctx, book: str, id: str, q: str = "", all: bool = False) -> dict:
    """The lines a typo report may mean. `q` = the words to look for ("" = guess from the comment); `all` = look in every
    written chapter although the comment names one."""
    b = ctx.book(book)
    c = _comment(b, id)
    if not isinstance(q, str) or len(q) > 200 or "\n" in q:
        raise ValueError("type a few words from one line")
    written = b.chapter_numbers()
    named = [int(c["chapter"])] if isinstance(c.get("chapter"), int) else []
    named += [int(x) for x in _IN_CH.findall(c["text"])]
    named = [n for n in dict.fromkeys(named) if n in set(written)][:10]
    chapters = written if all or not named else named
    q = q.strip()
    terms, pair = _guess(c["text"])
    texts = {n: loose_chapter(b, n)[0] or "" for n in chapters}
    if pair and not q:  # the comment can be read both ways: the wrong word is the one the chapters have, or have less often
        have = {w: sum(len(_hits(t, w, 1000)) for t in texts.values()) for w in pair}
        if have[pair[1]] and not 0 < have[pair[0]] <= have[pair[1]]:
            terms = list(dict.fromkeys([pair[1], *terms]))
    if not q and not terms and len(chapters) <= 10:
        # no quotes: words of the comment that stand only once to three times in the chapter it names
        words = [w for w in dict.fromkeys(_WORD.findall(c["text"])) if len(w) > 3 and w.lower() not in _PLAIN][:80]
        rare = [(sum(len(_hits(t, w, 4)) for t in texts.values()), i, w) for i, w in enumerate(words)]
        terms = [w for k, _, w in sorted(rare) if 1 <= k <= 3][:8]
    out, total, used = [], 0, q
    for term in ([q] if q else terms):
        for n in chapters:
            body = texts[n]
            for s, e in _hits(body, term, 1000):
                total += 1
                if len(out) < FIND_CAP:
                    out.append({"ch": n, "s": reading._u16(body, s), "e": reading._u16(body, e), "quote": body[s:e],
                                **reading._snip(body, s, e, 60)})
        used = term
        if total:
            break
    if not q and not total:
        used = terms[0] if terms else ""
    return {"q": used, "terms": terms, "hits": out, "total": total, "chapters": chapters if len(chapters) <= 10 else [],
            "named": named, "all": len(chapters) == len(written), "written": len(written)}


@action("outreach.comment_note")
def comment_note(ctx, book: str, id: str, chapter: int, start: int, end: int, quote: str) -> dict:
    """Put a typo report on its line as a reading note (Read, Notes)."""
    b = ctx.book(book)
    c = _comment(b, id)
    if not str(quote or "").strip():
        raise ValueError("pick the line first")
    who = f"Reader comment from {c['author']}: " if c["author"] else "Reader comment: "
    note = reading.note_add(ctx, book, chapter, start, end, "typo", who + c["text"], quote)["note"]
    _put(b, "noted", str(id), {"ch": note["ch"], "note": note["id"]})
    return {"ok": True, "note": note}


# ======================================================================================== test-reader pack (S29)
MAX_PACK = 40 * 1024 * 1024
MAX_BACK = 4 * 1024 * 1024
MAX_BACK_NOTES = 5000
_ID = re.compile(r"[0-9a-f]{8,32}")
_CTRL = re.compile("[\x00-\x08\x0b-\x1f\x7f\u202a-\u202e\u2066-\u2069]")
NOT_OURS = "This is not a notes file from a test-reader pack. It ends in .json and comes from the Save my notes button."


def _packs(book) -> dict:
    d = store.read(store.book_file(book, "testpacks"), {})
    d = d if isinstance(d, dict) else {}
    return {k: v for k, v in (d.get("packs") if isinstance(d.get("packs"), dict) else {}).items() if isinstance(v, dict)}


def _pack_rows(book) -> list[dict]:
    rows = []
    for pid, p in _packs(book).items():
        readers = []
        for r in (p.get("readers") if isinstance(p.get("readers"), dict) else {}).values():
            if not isinstance(r, dict):
                continue
            rate = r.get("ratings") if isinstance(r.get("ratings"), dict) else {}
            readers.append({"name": str(r.get("name") or ""), "at": str(r.get("at") or ""), "notes": int(r.get("notes") or 0),
                            "ratings": [{"ch": int(c), "stars": int(v.get("stars") or 0), "text": str(v.get("text") or "")}
                                        for c, v in sorted(rate.items(), key=lambda kv: int(kv[0])) if isinstance(v, dict)]})
        chs = [int(c) for c in p.get("chapters") or []]
        rows.append({"id": pid, "to": str(p.get("to") or ""), "made": str(p.get("made") or ""), "file": str(p.get("file") or ""),
                     "chapters": len(chs), "first": min(chs, default=0), "last": max(chs, default=0), "readers": readers})
    return sorted(rows, key=lambda r: r["made"], reverse=True)


@action("outreach.packs")
def packs(ctx, book: str) -> dict:
    return {"packs": _pack_rows(ctx.book(book))}


@action("outreach.pack_make")
def pack_make(ctx, book: str, chapters: list, to: str = "", hello: str = "", folder: str = "", n: int | None = None) -> dict:
    """One HTML file with the chosen chapters for a test reader: only their text and titles, the reader's name and the
    greeting the user typed. An earlier file is never replaced."""
    from . import comfort
    b = ctx.book(book)
    chs = publishing._pick(b, chapters, n)
    if not chs:
        raise ValueError("pick at least one chapter")
    to = " ".join(publishing._s(to, 80, "the name").split())
    hello = publishing._s(hello, 2000, "the greeting").strip()
    dest = publishing._export_dir_ok(ctx, Path(folder) if str(folder or "").strip() else publishing._default_folder(ctx))
    parts, left, size = [], [], 0
    for c in chs:
        title, blocks = publishing._chapter_blocks(b, c)
        text = "".join('<p class="br">* * *</p>\n' if x[0] == "br" else f'<p class="t">{publishing._runs_html(x[1])}</p>\n'
                       for x in blocks)
        size += len(text)
        if size > MAX_PACK:
            raise ValueError("that is too much text for one file; pick fewer chapters")
        if any(rx.search("\n\n".join(publishing.source_paragraphs(blocks))) for rx, _ in publishing._NOTE_PATTERNS):
            left.append(c)
        parts.append((c, publishing._heading(c, title), text))
    pid = secrets.token_hex(8)
    data = _testpack.page(pid, b.title, publishing._book_meta(b)[2], to, hello, parts).encode("utf-8", "replace")
    span = f"ch{chs[0]}" if len(chs) == 1 else f"ch{chs[0]}-{chs[-1]}"
    stem = "-".join(x for x in (publishing._safe_name(b.title, "novel")[:50], "for-" + publishing._safe_name(to, "reader")[:30], span) if x)
    name = comfort._free_name(dest, stem, "html")
    publishing._write_all(dest, {name: data})

    def add(d):
        d = d if isinstance(d, dict) else {}
        ps = d["packs"] if isinstance(d.get("packs"), dict) else {}
        ps[pid] = {"to": to, "made": time.strftime("%Y-%m-%d %H:%M"), "chapters": chs, "file": name, "readers": {}, "seen": {}}
        d["packs"] = ps
        return d
    store.update(store.book_file(b, "testpacks"), add, {})
    return {"name": name, "folder": str(dest), "path": str(dest / name), "bytes": len(data), "chapters": chs, "marks_left": left[:20],
            "packs": _pack_rows(b)}


def _clean(v, cap: int) -> str:
    """Text from the reader's file: a string, without control marks or marks that turn text round, capped."""
    if v is None:
        return ""
    if not isinstance(v, str):
        raise ValueError(NOT_OURS)
    return _CTRL.sub("", v.replace("\r\n", "\n")).encode("utf-8", "replace").decode("utf-8")[:cap]


@action("outreach.pack_import")
def pack_import(ctx, book: str, text: str) -> dict:
    """Read a notes file that came back. Everything in it is untrusted: size, shape, pack and chapters are checked before
    anything is saved. Coming back a second time adds only what is new."""
    b = ctx.book(book)
    if not isinstance(text, str) or not text.strip():
        raise ValueError(NOT_OURS)
    if len(text) > MAX_BACK:
        raise ValueError("That file is too big to be a notes file.")
    try:
        d = json.loads(text.lstrip("\ufeff"))
    except (ValueError, RecursionError):
        raise ValueError(NOT_OURS) from None
    pid, rid = (d.get("pack"), d.get("rid")) if isinstance(d, dict) else (None, None)
    raw, rates = (d.get("notes"), d.get("ratings", {})) if isinstance(d, dict) else (None, None)
    if not (isinstance(pid, str) and _ID.fullmatch(pid) and isinstance(rid, str) and _ID.fullmatch(rid) and d.get("reader_notes") == 1
            and isinstance(raw, list) and isinstance(rates, dict)):
        raise ValueError(NOT_OURS)
    pack = _packs(b).get(pid)
    if pack is None:
        about = _clean(d.get("title"), 120)
        raise ValueError("These notes belong to a pack that was not made from this novel" + (f' (the file says "{about}")' if about else "")
                         + ". Open the right novel and add them there.")
    if len(raw) > MAX_BACK_NOTES:
        raise ValueError(f"That file has more than {MAX_BACK_NOTES} notes.")
    mine = {int(c) for c in pack.get("chapters") or []}
    have = mine & set(b.chapter_numbers())
    who = " ".join(_clean(d.get("name"), 80).split()) or str(pack.get("to") or "") or "Test reader"
    seen = pack.get("seen") if isinstance(pack.get("seen"), dict) else {}
    items, skipped, now_seen = [], 0, {}
    for x in raw:
        ch = x.get("ch") if isinstance(x, dict) else None
        if not (isinstance(ch, int) and not isinstance(ch, bool) and isinstance(x.get("id"), str) and _ID.fullmatch(x["id"])
                and x.get("kind") in reading.KINDS):
            raise ValueError(NOT_OURS)
        quote, own = _clean(x.get("quote"), reading.MAX_QUOTE).strip(), _clean(x.get("text"), reading.MAX_TEXT - 100).strip()
        if ch not in have or not quote:
            skipped += 1
            continue
        key = f"{rid}:{x['id']}"
        if key in now_seen:
            continue
        said = f"{who} (test reader): {own}" if own else f"{who} (test reader)"
        now_seen[key] = said
        if seen.get(key) != said:
            items.append({"src": f"{pid}:{key}", "ch": ch, "kind": x["kind"], "text": said, "quote": quote, "was": seen.get(key),
                          "before": _clean(x.get("before"), reading.CONTEXT), "after": _clean(x.get("after"), reading.CONTEXT)})
    rating = {}
    for c, v in rates.items():
        if not (isinstance(c, str) and c.isdigit() and len(c) < 7 and isinstance(v, dict)):
            raise ValueError(NOT_OURS)
        stars = v.get("stars") or 0
        if isinstance(stars, bool) or not isinstance(stars, int) or not 0 <= stars <= 5:
            raise ValueError(NOT_OURS)
        said = _clean(v.get("text"), 1000).strip()
        if int(c) in mine and (stars or said):
            rating[str(int(c))] = {"stars": stars, "text": said}
    done = reading.notes_import(b, items) if items else {"added": 0, "updated": 0, "lost": 0}

    def put(cur):
        p = cur["packs"][pid]
        p["seen"] = {**(p.get("seen") if isinstance(p.get("seen"), dict) else {}), **now_seen}
        rs = p["readers"] if isinstance(p.get("readers"), dict) else {}
        if rid not in rs and len(rs) >= 500:
            raise ValueError("that pack already has notes from 500 readers")
        rs[rid] = {"name": who, "at": time.strftime("%Y-%m-%d %H:%M"), "ratings": rating,
                   "notes": sum(k.startswith(rid + ":") for k in p["seen"])}
        p["readers"] = rs
        return cur
    store.update(store.book_file(b, "testpacks"), put, {})
    return {**done, "name": who, "rated": len(rating), "same": len(now_seen) - done["added"] - done["updated"], "skipped": skipped,
            "packs": _pack_rows(b)}


@action("outreach.pack_forget")
def pack_forget(ctx, book: str, id: str) -> dict:
    """Take a pack off the list. Its file and the notes that came back stay; new notes for it are refused."""
    b = ctx.book(book)

    def rm(d):
        d = d if isinstance(d, dict) else {}
        if not isinstance(d.get("packs"), dict) or d["packs"].pop(str(id), None) is None:
            raise ValueError("that pack is not in the list")
        return d
    store.update(store.book_file(b, "testpacks"), rm, {})
    return {"packs": _pack_rows(b)}


# ============================================================================================ launch planner (F25)
# (id, days from the launch, text). {site} rows appear once per chosen site. Everything can be changed; ids stay.
STEPS = [("testers", -28, "Give the first chapters to a test reader (Publish, Export makes the file)"),
         ("cover", -24, "Choose the cover"), ("blurb", -20, "Write the blurb and pick the title"),
         ("tags", -17, "Pick the genre and the tags"), ("reserve", -14, "Have {need} chapters ready"),
         ("rules:{site}", -12, "Read the rules of {name}, also what it asks about AI help, and answer them truthfully"),
         ("page:{site}", -8, "Fill in the novel's page on {name}: title, blurb, cover, tags"),
         ("schedule", -7, "Set the release days in the schedule"),
         ("proof", -5, "Read chapters 1 to {day_one} once more and run the checklist"),
         ("note", -3, "Write the author note for chapter 1"), ("posts", -2, "Write your first posts about the novel"),
         ("go:{site}", 0, "Publish chapters 1 to {day_one} on {name}"), ("tell", 0, "Send the first posts"),
         ("answer", 2, "Answer the first comments"), ("week:{site}", 7, "Write down the numbers of the first week on {name}"),
         ("reserve2", 14, "Look at the reserve: is it still growing?"),
         ("month:{site}", 30, "Write down the numbers of the first month on {name} and decide what to change")]
# Numbers come only from the report: a sentence that is no longer there gives no hint.
_WORDS = {"two": 2, "three": 3, "four": 4, "five": 5, "six": 6, "seven": 7, "eight": 8, "nine": 9, "ten": 10}
HINTS = [("day_one", "royalroad", r"On day one, (\d+)% of main-list fictions already had (\w+) or more chapters",
          "On Royal Road's Rising Stars list, {0}% of the novels had {1} or more chapters on their first day.", 1),
         ("per_week", "royalroad", r"Daily for the first weeks to reach Rising Stars, then (\d+) to (\d+) chapters a week",
          "Royal Road: a chapter a day in the first weeks, then {0} to {1} a week.", None),
         ("per_week", "webnovel", r"1 chapter a day is good, (\d+) is closer to ideal, no more than (\d+)",
          "WebNovel: 1 chapter a day is good, {0} is closer to ideal, no more than {1}.", None),
         ("week:royalroad", "royalroad", r"growth of ([\d.]+)% in week 1 falling to ([\d.]+)% in week 3",
          "Novels on Rising Stars grew {0}% in followers in week 1 and {1}% in week 3.", None),
         ("month:royalroad", "royalroad", r"shows followers min (\d+), median (\d+)",
          "On one day, the novels on Rising Stars had at least {0} followers, and half of them had {1} or more.", None),
         ("month:webnovel", "webnovel", r"Apply \| At ([\d,]+) published words",
          "WebNovel takes contract applications from {0} published words.", None)]
_KEY = re.compile(r"[a-z0-9:]{1,40}")


def _launch_data(book) -> dict:
    d = store.read(store.book_file(book, "launch"), {})
    d = d if isinstance(d, dict) else {}
    try:
        day = publishing._date(d.get("date"))
    except ValueError:
        day = ""

    def num(k, low, high):
        v = d.get(k)
        return v if isinstance(v, int) and not isinstance(v, bool) and low <= v <= high else 0
    sites = [x for x in d.get("sites") if x in publishing.SITE_NAMES] if isinstance(d.get("sites"), list) else []
    items = {str(k): v for k, v in d["items"].items() if isinstance(v, dict)} if isinstance(d.get("items"), dict) else {}
    return {"date": day, "sites": sites, "other": str(d.get("other") or "")[:60], "day_one": num("day_one", 1, 500),
            "per_week": num("per_week", 1, 140), "items": items}


def _launch_need(d: dict) -> int | None:
    """Chapters for day one and the first 30 days at the chosen pace, or None while a number is missing."""
    return d["day_one"] + math.ceil(d["per_week"] * 30 / 7) if d["day_one"] and d["per_week"] else None


def _launch_rows(d: dict, today: str, written: int = 0) -> list[dict]:
    if not d["date"]:
        return []
    start, need = dt.date.fromisoformat(d["date"]), _launch_need(d)
    names = [(k, publishing.SITE_NAMES[k]) for k in d["sites"]] + ([("other", d["other"])] if d["other"] else [])
    rows = []
    for sid, off, text in STEPS:
        for key, name in names if "{site}" in sid else [("", "")]:
            i, t = sid.replace("{site}", key), text
            t = t.replace("chapters 1 to {day_one}", f"chapters 1 to {d['day_one']}" if d["day_one"] > 1 else "chapter 1" if d["day_one"] else "the first chapters")
            t = t.replace("{need}", str(need) if need else "enough").replace("{name}", name)
            rows.append((i, (start + dt.timedelta(days=off)).isoformat(), t, False))
    rows += [(k, "", "", True) for k, v in d["items"].items() if v.get("own")]
    out = []
    for i, day, text, own in rows:
        mine = d["items"].get(i, {})
        if mine.get("off"):
            continue
        try:
            moved = publishing._date(mine.get("date"))
        except ValueError:
            moved = ""
        when = moved or day or d["date"]
        done = mine.get("done") is True
        met = i == "reserve" and need is not None and written >= need      # enough chapters: not late, ticked or not
        out.append({"id": i, "date": when, "text": str(mine.get("text") or text)[:300], "done": done, "own": own, "moved": bool(moved),
                    "late": not done and not met and when < today, "days": (dt.date.fromisoformat(when) - start).days})
    return sorted(out, key=lambda r: r["date"])


def launch_late(book, today: str) -> list[dict]:
    """Launch steps whose day is past and that are not ticked (for Today)."""
    return [r for r in _launch_rows(_launch_data(book), today, len(book.chapter_numbers())) if r["late"]]


def _launch_state(ctx, b, now=None) -> dict:
    d, day = _launch_data(b), publishing._now(now).date()
    rep = publishing._report(ctx)
    hints = {}
    for key, site, rx, text, pick in HINTS:
        m = re.search(rx, rep["text"]) if site in d["sites"] or not d["sites"] else None
        if m:
            got = [str(_WORDS.get(x, x)) for x in m.groups()]
            hints.setdefault(key, []).append({"text": text.format(*got), "from": rep["path"], "dated": rep["date"],
                                              "value": int(got[pick]) if pick is not None else None})
    written, need = len(b.chapter_numbers()), _launch_need(d)
    out = {**{k: v for k, v in d.items() if k != "items"}, "rows": _launch_rows(d, day.isoformat(), written), "hints": hints, "written": written,
           "need": need, "today": day.isoformat(), "hidden": sum(bool(v.get("off")) for v in d["items"].values()), "write": None}
    if d["date"]:
        left = out["days_left"] = (dt.date.fromisoformat(d["date"]) - day).days
        if need and need > written and left > 0:
            out["write"] = {"missing": need - written, "per_week": math.ceil((need - written) * 7 / left)}
    found = {}
    if (publishing._book_notes(b)["chapters"].get("1") or {}).get("author_note"):
        found["note"] = "A note for chapter 1 is saved."
    covers = store.read(store.book_file(b, "covers"), {})
    if isinstance(covers, dict) and covers.get("chosen"):
        found["cover"] = "A cover is chosen in Covers."
    if need:
        found["reserve"] = f"{written} written so far. {need} is {d['day_one']} for the first day and 30 days at {d['per_week']} a week."
    out["found"] = found
    out["late"] = sum(r["late"] for r in out["rows"])
    return out


@action("outreach.launch")
def launch(ctx, book: str, now: str | None = None) -> dict:
    return _launch_state(ctx, ctx.book(book), now)


def _launch_put(ctx, book, now, change) -> dict:
    b = ctx.book(book)

    def apply(cur):
        cur = cur if isinstance(cur, dict) else {}
        cur["items"] = {k: v for k, v in cur["items"].items() if isinstance(v, dict)} if isinstance(cur.get("items"), dict) else {}
        change(cur)
        return cur
    store.update(store.book_file(b, "launch"), apply, {})
    return _launch_state(ctx, b, now)


@action("outreach.launch_set")
def launch_set(ctx, book: str, date: str, sites: list, other: str = "", day_one: int = 0, per_week: int = 0, now: str | None = None) -> dict:
    """Save the launch date, the sites and the two numbers (0 = not decided). Steps without an own date move along."""
    date = publishing._date(date, "launch date", allow_empty=False)
    if not isinstance(sites, list) or any(x not in publishing.SITE_NAMES for x in sites):
        raise ValueError("pick the sites from the list")
    other = " ".join(publishing._s(other, 60, "the name of the site").split())
    if not sites and not other:
        raise ValueError("pick at least one site")
    day_one, per_week = int(day_one or 0), int(per_week or 0)
    if not 0 <= day_one <= 500:
        raise ValueError("chapters on the first day is 1 to 500")
    if not 0 <= per_week <= 140:
        raise ValueError("chapters a week is 1 to 140")
    return _launch_put(ctx, book, now, lambda cur: cur.update(date=date, sites=[k for k in publishing.SITE_NAMES if k in sites], other=other,
                                                              day_one=day_one, per_week=per_week))


@action("outreach.launch_item")
def launch_item(ctx, book: str, id: str, done: bool | None = None, date: str | None = None, text: str | None = None, now: str | None = None) -> dict:
    """Tick a step, move it or reword it. An empty date or text goes back to the suggested one."""
    b = ctx.book(book)
    if id not in {r["id"] for r in _launch_rows(_launch_data(b), "")}:
        raise ValueError("that step is no longer in the list")
    new = {}
    if done is not None:
        new["done"] = done is True
    if date is not None:
        new["date"] = publishing._date(date)
    if text is not None:
        new["text"] = " ".join(publishing._s(text, 300, "the step").split())

    def change(cur):
        old = cur["items"].get(id, {})
        if old.get("own") and new.get("text") == "":
            raise ValueError("write what the step is, or remove it")
        cur["items"][id] = {**old, **new}
    return _launch_put(ctx, book, now, change)


@action("outreach.launch_add")
def launch_add(ctx, book: str, text: str, date: str, now: str | None = None) -> dict:
    text = " ".join(publishing._s(text, 300, "the step").split())
    if not text:
        raise ValueError("write what the step is")
    date = publishing._date(date, allow_empty=False)

    def change(cur):
        if sum(bool(v.get("own")) for v in cur["items"].values()) >= 200:
            raise ValueError("up to 200 steps of your own")
        cur["items"]["own" + secrets.token_hex(4)] = {"own": True, "text": text, "date": date}
    return _launch_put(ctx, book, now, change)


@action("outreach.launch_remove")
def launch_remove(ctx, book: str, id: str = "", back: bool = False, now: str | None = None) -> dict:
    """Take a step off the list, or with `back` bring the suggested ones that were taken off back."""
    def change(cur):
        if back:
            for v in cur["items"].values():
                v.pop("off", None)
        elif cur["items"].get(id, {}).get("own"):
            del cur["items"][id]
        elif _KEY.fullmatch(str(id)) and id in {r["id"] for r in _launch_rows(_launch_data(ctx.book(book)), "")}:
            cur["items"].setdefault(id, {})["off"] = True
        else:
            raise ValueError("that step is no longer in the list")
    return _launch_put(ctx, book, now, change)


@action("outreach.launch_clear")
def launch_clear(ctx, book: str, now: str | None = None) -> dict:
    """Throw the launch plan away, own steps and ticks included."""
    b = ctx.book(book)
    store.update(store.book_file(b, "launch"), lambda cur: {}, {})
    return _launch_state(ctx, b, now)


# ================================================================================================ sound files (F24)
MAX_PART = 2500          # letters handed to the voice at once
RATES = (0.8, 0.9, 1.0, 1.1, 1.25)
NO_VOICE = "No voice was found on this PC. Windows Settings, Time and language, Speech has a button that adds one."


def _voice_cmd(folder: str) -> list[str]:
    """The hidden child. Only its job folder is on the command line; the text is in a file there. Tests put a stand-in here."""
    return ["powershell.exe", "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", str(Path(folder) / "voice.ps1"), str(folder)]


class _Sound:
    """One job at a time. Its child sits in a Windows job object that dies with the app; atexit stops it as well."""

    def __init__(self):
        self.lock = threading.RLock()
        self.proc = self.wjob = self.thread = self.voices = None
        self.state = {"state": "idle"}

    def _spawn(self, job: dict):
        from . import workflow
        folder = tempfile.mkdtemp(prefix="overarch-sound-")
        try:
            (Path(folder) / "voice.ps1").write_text(_voice.SCRIPT, encoding="utf-8-sig")
            (Path(folder) / "job.json").write_text(json.dumps(job, ensure_ascii=False), encoding="utf-8")
            proc = subprocess.Popen(_voice_cmd(folder), stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
                                    creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
        except OSError as exc:
            shutil.rmtree(folder, ignore_errors=True)
            raise ValueError(f"The voice could not be started: {exc.strerror or exc}") from None
        wj = workflow._WinJob()
        wj.add(proc)
        return folder, proc, wj

    @staticmethod
    def _lines(proc):
        """Each line of the child as a dict; anything that is not one of its messages as {"t": "text"}."""
        for raw in proc.stdout:
            line = raw.decode("utf-8", "replace").strip()
            try:
                d = json.loads(line)
            except ValueError:
                d = None
            if isinstance(d, dict) and d.get("t"):
                yield d
            elif line:
                yield {"t": "text", "text": line[:300]}

    @staticmethod
    def _end(folder, proc, wj):
        wj.kill()
        if proc.poll() is None:
            proc.kill()
        try:
            proc.wait(10)
        except subprocess.TimeoutExpired:
            pass
        proc.stdout.close()
        shutil.rmtree(folder, ignore_errors=True)

    def list(self) -> dict:
        """The voices of this PC (asked once; it takes some seconds)."""
        with self.lock:
            if self.voices:
                return self.voices
            folder, proc, wj = self._spawn({"mode": "voices"})
        late = threading.Timer(120, wj.kill if wj.h else proc.kill)
        late.start()
        out = {"voices": [], "m4a": False}
        try:
            for d in self._lines(proc):
                if d["t"] == "voices":
                    out = {"m4a": d.get("m4a") is True, "voices": [{k: str(v.get(k) or "")[:300] for k in ("engine", "id", "name", "lang")}
                                                                    for v in d.get("voices") or [] if isinstance(v, dict)][:100]}
        finally:
            late.cancel()
            self._end(folder, proc, wj)
        if out["voices"]:  # none found is not kept: he may add one and ask again
            self.voices = out
        return out

    def running(self) -> bool:
        return self.state["state"] == "running"

    def start(self, book, slug: str, items: list[dict], names: dict, dest: Path, voice: dict, rate: float, m4a: bool) -> None:
        with self.lock:
            if self.running():
                raise ValueError("Sound files are already being made. Stop that first or wait for it.")
            folder, proc, wj = self._spawn({"mode": "speak", "engine": voice["engine"], "voice": voice["id"], "rate": rate, "m4a": m4a, "items": items})
            self.proc, self.wjob = proc, wj
            self.state = {"state": "running", "book": book, "slug": slug, "total": len(items), "done": 0, "chapter": int(items[0]["id"]), "part": 0,
                          "folder": str(dest), "files": [], "error": "", "voice": voice["name"]}
            self.thread = threading.Thread(target=self._run, args=(self.state, folder, proc, wj, names, dest), daemon=True)
            self.thread.start()

    def _run(self, st, folder, proc, wj, names, dest):
        from . import comfort
        text, ended = "", False
        try:
            for d in self._lines(proc):
                if st["state"] != "running":
                    break
                if d["t"] == "part":
                    st.update(chapter=int(d["id"]), part=round(100 * int(d["done"]) / max(1, int(d["of"]))))
                elif d["t"] == "file" and d.get("ext") in ("wav", "m4a") and str(d.get("id")) in names:
                    src = Path(folder) / f"{d['id']}.{d['ext']}"
                    name = comfort._free_name(dest, names[str(d["id"])], d["ext"])
                    publishing._write_all(dest, {name: src.read_bytes()})
                    size = src.stat().st_size
                    src.unlink()
                    with self.lock:
                        st["files"].append({"name": name, "bytes": size, "seconds": float(d.get("seconds") or 0), "ch": int(d["id"])})
                        st["done"] += 1
                elif d["t"] == "end":
                    ended = True
                elif d["t"] == "text" and not text:
                    text = d["text"]
            why = "" if ended else "The voice stopped before it was done." + (f" Windows says: {text}" if text else "")
        except Exception as exc:
            why = str(exc)
        try:
            self._end(folder, proc, wj)
        finally:
            with self.lock:
                if st["state"] == "running":
                    st.update(state="error" if why else "done", error=why)

    def stop(self) -> None:
        with self.lock:
            if not self.running():
                return
            self.state["state"] = "stopped"
            proc, wj = self.proc, self.wjob
        wj.kill()
        if proc.poll() is None:
            proc.kill()

    def shutdown(self) -> None:
        self.stop()
        if self.thread:
            self.thread.join(5)  # so its temporary folder goes too


SOUND = _Sound()
atexit.register(SOUND.shutdown)


def _spoken(b, c: int) -> list:
    """What the voice reads: the heading, a pause, the paragraphs, a pause for each scene break."""
    title, blocks = publishing._chapter_blocks(b, c)
    paras = [None if x[0] == "br" else " ".join(_CTRL.sub("", "".join(r[0] for r in x[1])).split()) for x in blocks]
    if not any(paras):
        raise ValueError(f"chapter {c} has no text")
    out = [publishing._heading(c, title), None]
    for p in paras:
        while p and len(p) > MAX_PART:
            cut = max(p.rfind(m, 0, MAX_PART) for m in (". ", "! ", "? "))
            cut = cut + 1 if cut > 0 else p.rfind(" ", 0, MAX_PART) if " " in p[:MAX_PART] else MAX_PART
            out.append(p[:cut].strip())
            p = p[cut:].strip()
        if p != "":
            out.append(p)
    return out


def _sound_state() -> dict:
    with SOUND.lock:
        return {k: list(v) if isinstance(v, list) else v for k, v in SOUND.state.items()}


@action("outreach.sound_voices")
def sound_voices(ctx) -> dict:
    d = SOUND.list()
    return {**d, "empty": "" if d["voices"] else NO_VOICE, "job": _sound_state()}


@action("outreach.sound_start")
def sound_start(ctx, book: str, chapters: list, voice: str, rate: float = 1.0, folder: str = "", n: int | None = None) -> dict:
    """One sound file per chapter, with a voice Windows has. Nothing is played and nothing leaves the PC."""
    b = ctx.book(book)
    chs = publishing._pick(b, chapters, n)
    if not chs:
        raise ValueError("pick at least one chapter")
    rate = float(rate)
    if rate not in RATES:
        raise ValueError("pick a speed from the list")
    dest = publishing._export_dir_ok(ctx, Path(folder) if str(folder or "").strip() else publishing._default_folder(ctx))
    have = SOUND.list()
    v = next((x for x in have["voices"] if x["id"] == voice), None)
    if v is None:
        raise ValueError("That voice is not on this PC." if have["voices"] else NO_VOICE)
    items = [{"id": str(c), "parts": _spoken(b, c)} for c in chs]
    stem = publishing._safe_name(b.title, "novel")[:50]
    SOUND.start(str(book), b.slug, items, {str(c): f"{stem}-ch{c:04d}" for c in chs}, dest, v, rate, have["m4a"])
    return _sound_state()


@action("outreach.sound_state")
def sound_state(ctx) -> dict:
    return _sound_state()


@action("outreach.sound_stop")
def sound_stop(ctx) -> dict:
    """Stop the voice. Files that are finished stay; the chapter it was reading gives no file."""
    SOUND.stop()
    return _sound_state()
