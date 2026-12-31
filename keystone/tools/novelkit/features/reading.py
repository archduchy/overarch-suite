"""Reading and reviewing (package B): notes on chapter text, chapter reactions, reader settings and positions,
clickable names, version compare, the blind draft picker, the cold reader's diary and find everywhere.

Reading never changes a chapter file. Everything this module writes goes to the book's `app/` folder
(`notes`, `reactions`, `reading`, `picks`, `notes-open.md`) or to the `reader` key of the settings.

Offsets: the page works in UTF-16 code units (JavaScript strings), Python in code points. Every offset that crosses
the bridge is UTF-16; `_u16()` / `_cp()` convert.
"""
from __future__ import annotations

import difflib
import json
import hashlib
import os
import re
import secrets
import threading
import time
import zipfile
from pathlib import Path

from . import _log, action, history, log_unless_gone, settings as feat_settings, store
from ..book import BookError, as_list, parse_yaml, read_text, split_frontmatter
from ..model import Story
from .. import reader as cold

KINDS = ("fix", "love", "question", "typo")
REACTIONS = ("loved", "good", "boring", "confusing")
CONTEXT = 40          # characters kept before and after a note's quote
MAX_QUOTE = 4000
MAX_TEXT = 4000
_LOCK = threading.Lock()


# ---- small helpers -----------------------------------------------------------------------------------------------
def _now() -> str:
    return time.strftime("%Y-%m-%d %H:%M")


def _shown_now() -> str:
    """Now, as people read it: "2026-12-22 5:31 PM" (stored values keep _now's form)."""
    t = time.localtime()
    return f"{time.strftime('%Y-%m-%d', t)} {t.tm_hour % 12 or 12}:{t.tm_min:02d} {'AM' if t.tm_hour < 12 else 'PM'}"


def _u16(text: str, i: int) -> int:
    """Code-point offset -> UTF-16 offset."""
    if text.isascii():
        return i
    return len(text[:i].encode("utf-16-le")) // 2


def _cp(text: str, j: int) -> int:
    """UTF-16 offset -> code-point offset (an offset inside a surrogate pair rounds down)."""
    if text.isascii():
        return max(0, min(len(text), j))
    units = 0
    for i, ch in enumerate(text):
        w = 2 if ord(ch) > 0xFFFF else 1
        if units + w > j:
            return i
        units += w
    return len(text)


def _chapter(book, n: int) -> dict:
    """{path, raw, body, title, hash} for chapter n, read the same way the reader shows it (Api.chapter)."""
    files = book.chapter_files()
    if n not in files:
        raise ValueError(f"chapter {n} has no file")
    p = files[n]
    raw = read_text(p)
    try:
        meta, body = split_frontmatter(raw, book.rel(p))
    except BookError:
        meta, body = {}, raw
    return {"path": p, "raw": raw, "body": body.strip(), "title": str(meta.get("title") or ""),
            "hash": hashlib.sha1(raw.encode("utf-8")).hexdigest()[:16]}


def _body_of(text: str) -> str:
    try:
        _, body = split_frontmatter(text, "draft")
    except BookError:
        body = text
    return body.strip()


def _int(v, name: str) -> int:
    try:
        return int(v)
    except (TypeError, ValueError):
        raise ValueError(f"{name} must be a whole number") from None


# ---- notes: anchors -----------------------------------------------------------------------------------------------
def _norm_map(text: str) -> tuple[str, list[int]]:
    """Text with every run of whitespace made one space, and for each kept character its index in `text`."""
    out, idx, prev_space = [], [], False
    for i, ch in enumerate(text):
        if ch.isspace():
            if prev_space:
                continue
            prev_space = True
            out.append(" ")
        else:
            prev_space = False
            out.append(ch)
        idx.append(i)
    return "".join(out), idx


def _ctx_score(body: str, s: int, e: int, before: str, after: str) -> float:
    b = body[max(0, s - len(before)):s]
    a = body[e:e + len(after)]
    sb = difflib.SequenceMatcher(None, b, before).ratio() if before else 0.5
    sa = difflib.SequenceMatcher(None, a, after).ratio() if after else 0.5
    return sb + sa


def resolve(note: dict, body: str, file_hash: str) -> tuple[int, int, str]:
    """Where a note's quote is in `body` now: (start, end, status) in code points.
    status: "ok" (same place), "moved" (found again after an edit) or "changed" (gone: start = end = -1)."""
    q = note.get("quote") or ""
    s0 = int(note.get("start", -1))
    if not q:
        return -1, -1, "changed"
    if note.get("hash") == file_hash and 0 <= s0 and body[s0:s0 + len(q)] == q:
        return s0, s0 + len(q), "ok"
    before, after = note.get("before") or "", note.get("after") or ""
    hits, i = [], body.find(q)
    while i >= 0 and len(hits) < 500:
        hits.append((i, i + len(q)))
        i = body.find(q, i + 1)
    if not hits:  # paragraphs re-flowed or spaces changed: match with whitespace folded
        nb, idx = _norm_map(body)
        nq, _ = _norm_map(q)
        nq = nq.strip()
        if nq:
            j = nb.find(nq)
            while j >= 0 and len(hits) < 500:
                hits.append((idx[j], idx[j + len(nq) - 1] + 1))
                j = nb.find(nq, j + 1)
    if not hits:
        return -1, -1, "changed"
    best = max(hits, key=lambda h: (_ctx_score(body, h[0], h[1], before, after), -abs(h[0] - s0)))
    same = note.get("hash") == file_hash and best[0] == s0
    return best[0], best[1], "ok" if same else "moved"


def _notes_file(book) -> Path:
    return store.book_file(book, "notes")


def _load_notes(book) -> list[dict]:
    raw = store.read(_notes_file(book), {})
    notes = raw.get("notes") if isinstance(raw, dict) else None
    return [x for x in (notes or []) if isinstance(x, dict) and x.get("id")]


def _public(note: dict, body: str | None, s: int, e: int, status: str) -> dict:
    out = {k: note.get(k) for k in ("id", "ch", "kind", "text", "quote", "status", "created", "updated")}
    out["where"] = status  # ok / moved / changed / missing (chapter file gone)
    if body is not None and s >= 0:
        out["s"], out["e"] = _u16(body, s), _u16(body, e)
        out["now"] = body[s:e]
    return out


def _resolved(book, notes: list[dict]) -> list[dict]:
    """Every note with its place in the chapter as it is now. Chapters are read once each."""
    by_ch: dict[int, list[dict]] = {}
    for x in notes:
        by_ch.setdefault(int(x.get("ch", 0)), []).append(x)
    out = []
    for n, xs in sorted(by_ch.items()):
        try:
            c = _chapter(book, n)
        except (ValueError, BookError, OSError) as exc:
            if n in book.chapter_files():
                _log(f"the notes of chapter {n}, which could not be read: {exc}")
            out += [_public(x, None, -1, -1, "missing") for x in xs]
            continue
        for x in xs:
            s, e, st = resolve(x, c["body"], c["hash"])
            out.append(_public(x, c["body"], s, e, st))
    return out


# ---- clickable names ------------------------------------------------------------------------------------------------
# Single words that are names in some books and ordinary words in every book. As an alias they are linked only where
# the capital letter can't come from the start of a sentence.
COMMON = set("""
will hope grace faith mark rose may june april august king queen lord lady duke duchess captain mother father mom dad
mum ma pa mama papa master sir art bill frank jack joy sky river stone wolf fox crow raven ash heather holly iris lily
ruby pearl amber dawn eve summer autumn winter storm rain snow gray grey black white brown green young old little big
red chase hunter archer mason carter cook baker miller smith page guard doctor nurse boss chief sister brother son
daughter uncle aunt granny grandma grandpa honey love dear can sue pat rob nick sunny sandy penny angel star sun moon
earth north south east west god death fate time light dark shadow ghost demon prince princess emperor empress general
master teacher elder boy girl man woman kid child baby friend stranger mister miss madam ma'am the a an and but so
""".split())
_CACHE: dict = {}


def _forms(name: str) -> list[str]:
    """The written forms a name is matched in (case-sensitive)."""
    if any(c.isupper() for c in name):
        return [name, name.upper()]
    if " " in name.strip():  # a lowercase phrase such as "the old man": as written, or starting a sentence
        return [name, name[:1].upper() + name[1:], name.upper()]
    return []  # a lowercase single word is never linked


class Names:
    """Finds entity names and aliases in prose: longest first, whole words, case as the card writes it, and common
    words (Will, Hope, Mom) not linked at the start of a sentence."""

    def __init__(self, entities: dict[str, dict]):
        self.map: dict[str, set[str]] = {}
        self.common: set[str] = set()
        for e in entities.values():
            if e.get("type") == "unknown":
                continue
            for nm in [e["name"], *e.get("aliases", [])]:
                nm = str(nm or "").strip()
                if len(nm) < 2:
                    continue
                for f in _forms(nm):
                    self.map.setdefault(f, set()).add(e["id"])
                    if " " not in nm and nm.lower() in COMMON:
                        self.common.add(f)
        names = sorted(self.map, key=len, reverse=True)
        self.rx = re.compile(r"(?<![\w'’-])(" + "|".join(re.escape(x) for x in names) + r")(?![\w-])") if names else None

    @staticmethod
    def _starts_sentence(text: str, i: int) -> bool:
        j = i - 1
        while j >= 0 and text[j] in "\"'“‘(*_ \t":
            j -= 1
        return j < 0 or text[j] in ".!?\n:…—-"

    def find(self, text: str) -> list[tuple[int, int, list[str]]]:
        out = []
        if self.rx is None:
            return out
        for m in self.rx.finditer(text):
            w = m.group(1)
            if w in self.common and self._starts_sentence(text, m.start()):
                continue
            out.append((m.start(), m.end(), sorted(self.map[w])))
        return out


def _names_for(ctx, path) -> Names:
    story = ctx.story(path)
    key = ("names", os.path.normcase(str(Path(path).resolve())))
    hit = _CACHE.get(key)
    if hit and hit[0] is story:
        return hit[1]
    nm = Names(story.entities)
    _CACHE[key] = (story, nm)
    return nm


_STORIES: dict = {}


def _story_at(ctx, path, upto: int) -> Story:
    """The story replayed up to `upto` (cached while no book file changes)."""
    full = ctx.story(path)
    key = (os.path.normcase(str(Path(path).resolve())), upto)
    hit = _STORIES.get(key)
    if hit and hit[0] is full:
        return hit[1]
    s = Story(ctx.book(path), upto=upto)
    if len(_STORIES) > 12:
        _STORIES.pop(next(iter(_STORIES)))
    _STORIES[key] = (full, s)
    return s


# ---- actions: open a chapter ----------------------------------------------------------------------------------------
def _reading(book) -> dict:
    r = store.read(store.book_file(book, "reading"), {})
    return r if isinstance(r, dict) else {}


@action("reading.open")
def open_chapter(ctx, book: str, n: int) -> dict:
    """What the reader needs for chapter n: the text, its notes, name links, reaction and remembered position."""
    b = ctx.book(book)
    n = _int(n, "chapter")
    c = _chapter(b, n)
    body = c["body"]
    notes = [x for x in _resolved(b, [x for x in _load_notes(b) if int(x.get("ch", 0)) == n])]
    names, ents = [], {}
    ids = set()
    try:
        for s, e, eids in _names_for(ctx, book).find(body):
            names.append([_u16(body, s), _u16(body, e), eids])
            ids.update(eids)
        story = ctx.story(book)
        ents = {i: {"name": story.entities[i]["name"], "type": story.entities[i]["type"]} for i in ids if i in story.entities}
    except Exception as exc:  # a story that can't replay still opens the chapter, without name links
        _log(f"open_chapter, name links: {exc}")
        names, ents = [], {}
    rx = store.read(store.book_file(b, "reactions"), {})
    reaction = ((rx.get("chapters") or {}) if isinstance(rx, dict) else {}).get(str(n))

    def mark(cur):
        cur = cur if isinstance(cur, dict) else {}
        cur["last"] = n
        cur["at"] = _now()
        return cur
    try:
        rd = store.update(store.book_file(b, "reading"), mark, {})
    except (store.Damaged, OSError) as exc:  # the chapter still opens, at the top; the page tells about a damaged file
        _log(f"open_chapter, reading position: {exc}")
        rd = {}
    pos = rd.get("pos") if isinstance(rd, dict) else None
    pos = pos.get(str(n), 0) if isinstance(pos, dict) else 0
    return {"n": n, "title": c["title"], "body": body, "hash": c["hash"], "notes": notes, "names": names,
            "ents": ents, "reaction": reaction, "pos": pos}


def _shown(story, v) -> str:
    """A field value for the page: an entity id becomes that entity's name."""
    if isinstance(v, str) and v in story.entities:
        return story.entities[v]["name"]
    return str(v)


@action("reading.name_card")
def name_card(ctx, book: str, n: int, ids: list) -> dict:
    """Cards for the names clicked in chapter n, with only what is known before chapter n (no spoilers)."""
    n = _int(n, "chapter")
    upto = max(0, n - 1)
    s = _story_at(ctx, book, upto)
    cards = []
    for i in [str(x) for x in as_list(ids)][:6]:
        e = s.entities.get(i)
        if not e:
            continue
        seen = sorted(set(e["appearances"]) | set(e["mentions"]))
        facts = [f for f in e["facts"] if f.get("pin")] + [f for f in e["facts"] if not f.get("pin")][-5:]
        rels = []
        for other, entry in s.current_relationships(e):
            o = s.entities.get(other)
            if o is not None and entry.get("value") not in (None, ""):
                rels.append({"name": o["name"], "value": str(entry["value"]), "ch": entry["ch"]})
        cards.append({
            "id": e["id"], "name": e["name"], "type": e["type"], "aliases": e["aliases"],
            "fields": {k: _shown(s, v) for k, v in e["fields"].items() if v not in (None, "")},
            "facts": [{"ch": f["ch"], "text": f["text"]} for f in facts],
            "rels": rels[-6:], "first": seen[0] if seen else None, "seen": len(seen),
            "died": e.get("died"), "dead": Story.is_dead(e),
        })
    return {"cards": cards, "upto": upto}


# ---- notes ----------------------------------------------------------------------------------------------------------
@action("reading.note_add")
def note_add(ctx, book: str, n: int, start: int, end: int, kind: str = "fix", text: str = "", quote: str = "") -> dict:
    """A note on the text between UTF-16 offsets start..end of chapter n's body."""
    b = ctx.book(book)
    n = _int(n, "chapter")
    if kind not in KINDS:
        raise ValueError(f"kind is one of {', '.join(KINDS)}")
    c = _chapter(b, n)
    body = c["body"]
    s16, e16 = _int(start, "start"), _int(end, "end")
    if not 0 <= s16 < e16 <= _u16(body, len(body)):
        raise ValueError("select some text first")
    s, e = _cp(body, s16), _cp(body, e16)
    if not 0 <= s < e <= len(body):
        raise ValueError("select some text first")
    if e - s > MAX_QUOTE:
        raise ValueError("that selection is too long for one note")
    q = body[s:e]
    if quote and quote.replace("\r", "") != q:
        raise ValueError("the chapter changed since it was opened; open it again")
    note = {"id": secrets.token_hex(6), "ch": n, "kind": kind, "text": str(text or "")[:MAX_TEXT], "quote": q,
            "before": body[max(0, s - CONTEXT):s], "after": body[e:e + CONTEXT], "start": s, "hash": c["hash"],
            "status": "open", "created": _now(), "updated": _now()}

    def add(cur):
        cur = cur if isinstance(cur, dict) else {}
        cur.setdefault("notes", []).append(note)
        return cur
    store.update(_notes_file(b), add, {})
    return {"note": _public(note, body, s, e, "ok")}


def plain_map(body: str) -> tuple[str, list[int]]:
    """A chapter's text as readers see it (no * or _ marks, no scene breaks, one line per paragraph) and, for each kept
    letter, its index in `body`."""
    from . import publishing
    out, idx = [], []

    def put(text, at):
        pos = 0
        for m in publishing._INL.finditer(text):
            out.append(text[pos:m.start()])
            idx.extend(range(at + pos, at + m.start()))
            if m.group("esc"):
                out.append(m.group("esc")[1])
                idx.append(at + m.start() + 1)
            else:
                g = next(k for k in ("bi_t", "b_t", "i_t", "u_t") if m.group(k) is not None)
                put(m.group(g), at + m.start(g))
            pos = m.end()
        out.append(text[pos:])
        idx.extend(range(at + pos, at + len(text)))
    at = 0
    para = None
    for line in body.split("\n") + [""]:  # as publishing.parse_blocks cuts it
        if line.strip() and not publishing._SCENE.match(line):
            para = at if para is None else para
        elif para is not None:
            put(body[para:at], para)
            para = None
        at += len(line) + 1
    return "".join(out), idx


def place_quote(plain: tuple, quote: str, before: str, after: str) -> tuple[int, int] | None:
    """Where a quote of the readers' text stands in the chapter file: (start, end), or None. `plain` = (folded text,
    index of each letter in the body), from plain_map and _norm_map."""
    text, idx = plain
    q = _norm_map(quote)[0].strip()
    hits, i = [], text.find(q) if q else -1
    while i >= 0 and len(hits) < 500:
        hits.append((i, i + len(q)))
        i = text.find(q, i + 1)
    if not hits:
        return None
    b, a = _norm_map(before)[0], _norm_map(after)[0]
    s, e = max(hits, key=lambda h: _ctx_score(text, h[0], h[1], b, a))
    return idx[s], idx[e - 1] + 1


def notes_import(book, items: list[dict]) -> dict:
    """Notes that came back from a test reader: [{src, ch, kind, text, quote, before, after, was}], all checked by
    outreach.pack_import. Each is put on its line through the usual anchors; a quote that is no longer there is kept and
    shown as "text changed". `src` names the note for good: one that is here already is not added twice, and its text
    follows the reader's newer version (`was` = the text that came before) only while the user has not changed it."""
    seen_ch: dict = {}

    def chapter(n):
        if n not in seen_ch:
            c = _chapter(book, n)
            t, idx = plain_map(c["body"])
            f, fi = _norm_map(t)
            seen_ch[n] = (c, (f, [idx[i] for i in fi]))
        return seen_ch[n]
    ready, lost = [], 0
    for x in items:
        c, plain = chapter(x["ch"])
        body, at = c["body"], place_quote(plain, x["quote"], x["before"], x["after"])
        note = {"id": secrets.token_hex(6), "ch": x["ch"], "kind": x["kind"], "text": x["text"][:MAX_TEXT],
                "status": "open", "created": _now(), "updated": _now(), "src": x["src"], "hash": c["hash"]}
        if at and at[1] - at[0] <= MAX_QUOTE:
            s, e = at
            note.update(quote=body[s:e], before=body[max(0, s - CONTEXT):s], after=body[e:e + CONTEXT], start=s)
        else:
            note.update(quote=x["quote"][:MAX_QUOTE], before=x["before"], after=x["after"], start=-1)
        ready.append((note, x.get("was")))
    done = {"added": 0, "updated": 0}

    def add(cur):
        nonlocal lost
        lost = 0
        done.update(added=0, updated=0)
        cur = cur if isinstance(cur, dict) else {}
        have = {x.get("src"): x for x in cur.setdefault("notes", []) if isinstance(x, dict) and x.get("src")}
        for note, was in ready:
            old = have.get(note["src"])
            if old is None and was is None:
                cur["notes"].append(note)
                have[note["src"]] = note
                done["added"] += 1
                lost += note["start"] < 0
            elif old is not None and was is not None and old.get("text") == was and was != note["text"]:
                old.update(text=note["text"], updated=_now())
                done["updated"] += 1
        return cur
    store.update(_notes_file(book), add, {})
    return {**done, "lost": lost}


@action("reading.note_set")
def note_set(ctx, book: str, id: str, text: str | None = None, kind: str | None = None,
             status: str | None = None) -> dict:
    b = ctx.book(book)
    if kind is not None and kind not in KINDS:
        raise ValueError(f"kind is one of {', '.join(KINDS)}")
    if status is not None and status not in ("open", "done"):
        raise ValueError("status is open or done")
    found = {}

    def upd(cur):
        cur = cur if isinstance(cur, dict) else {}
        for x in cur.get("notes", []):
            if isinstance(x, dict) and x.get("id") == id:
                if text is not None:
                    x["text"] = str(text)[:MAX_TEXT]
                if kind is not None:
                    x["kind"] = kind
                if status is not None:
                    x["status"] = status
                x["updated"] = _now()
                found["x"] = dict(x)
        return cur
    store.update(_notes_file(b), upd, {})
    if not found:
        raise ValueError("no such note")
    return {"note": _resolved(b, [found["x"]])[0]}


@action("reading.note_del")
def note_del(ctx, book: str, id: str) -> dict:
    b = ctx.book(book)
    gone = []

    def rm(cur):
        cur = cur if isinstance(cur, dict) else {}
        keep = [x for x in cur.get("notes", []) if not (isinstance(x, dict) and x.get("id") == id)]
        if len(keep) != len(cur.get("notes", [])):
            gone.append(1)
        cur["notes"] = keep
        return cur
    store.update(_notes_file(b), rm, {})
    if not gone:
        raise ValueError("no such note")
    return {"ok": True}


@action("reading.notes")
def notes(ctx, book: str) -> dict:
    """Every note in the book, placed in the chapter text as it is now, plus the chapter reactions."""
    b = ctx.book(book)
    rx = store.read(store.book_file(b, "reactions"), {})
    return {"notes": _resolved(b, _load_notes(b)), "reactions": (rx.get("chapters") or {}) if isinstance(rx, dict) else {},
            "kinds": list(KINDS)}


KIND_LABEL = {"fix": "Fix", "love": "Love it (keep this)", "question": "Question", "typo": "Typo"}


def export_text(book, resolved: list[dict], reactions: dict) -> str:
    """The open notes as a fix list for Claude, by chapter, plus the chapter reactions."""
    open_ = [x for x in resolved if x.get("status") != "done"]
    lines = [f"# Reader notes: {book.title}", "",
             f"Written by the Keystone app on {_shown_now()}. {len(open_)} open notes. Quotes are exact text from the chapter "
             "files; a note marked TEXT CHANGED no longer matches the chapter. Fix what is asked; keep what is marked "
             "\"love it\". Never change anything else.", ""]
    by: dict[int, list[dict]] = {}
    for x in open_:
        by.setdefault(int(x["ch"]), []).append(x)
    chs = sorted(set(by) | {int(k) for k, v in reactions.items() if isinstance(v, dict) and str(k).isdigit()})
    for n in chs:
        lines.append(f"## Chapter {n} (chapters/{n:04d}.md)")
        r = reactions.get(str(n))
        if isinstance(r, dict) and (r.get("r") or r.get("text")):
            lines.append(f"Reaction: {r.get('r') or '-'}" + (f": {r['text']}" if r.get("text") else ""))
        order = {"fix": 0, "typo": 1, "question": 2, "love": 3}
        for i, x in enumerate(sorted(by.get(n, []), key=lambda x: (order.get(x["kind"], 9), x.get("s", 1e9))), 1):
            quote = " ".join(str(x.get("quote") or "").split())
            flag = " [TEXT CHANGED: find it by meaning]" if x.get("where") in ("changed", "missing") else ""
            lines.append(f"{i}. {KIND_LABEL.get(x['kind'], x['kind'])}{flag}: \"{quote}\"")
            if x.get("text"):
                lines.append(f"   Note: {x['text']}")
        lines.append("")
    if not chs:
        lines.append("No open notes.")
    return "\n".join(lines).rstrip() + "\n"


@action("reading.notes_export")
def notes_export(ctx, book: str) -> dict:
    """Write the open notes as a fix list to app/notes-open.md and return the text (the page copies it)."""
    b = ctx.book(book)
    store.read(_notes_file(b), {}, strict=True)  # a damaged notes file must not become an empty fix list
    rx = store.read(store.book_file(b, "reactions"), {})
    reactions = (rx.get("chapters") or {}) if isinstance(rx, dict) else {}
    text = export_text(b, _resolved(b, _load_notes(b)), reactions)
    p = store.check(b.path / "app" / "notes-open.md")
    p.parent.mkdir(parents=True, exist_ok=True)
    store._atomic(p, text.encode("utf-8"))
    return {"path": str(p), "rel": "app/notes-open.md", "text": text,
            "count": sum(1 for x in _load_notes(b) if x.get("status") != "done")}


# ---- reactions, positions, prefs ------------------------------------------------------------------------------------
@action("reading.react")
def react(ctx, book: str, n: int, r: str = "", text: str = "") -> dict:
    b = ctx.book(book)
    n = _int(n, "chapter")
    if r and r not in REACTIONS:
        raise ValueError(f"reaction is one of {', '.join(REACTIONS)}")
    if n not in b.chapter_files():
        raise ValueError(f"chapter {n} has no file")
    val = {"r": r, "text": str(text or "")[:1000], "at": _now()}

    def upd(cur):
        cur = cur if isinstance(cur, dict) else {}
        ch = cur.setdefault("chapters", {})
        if not r and not val["text"]:
            ch.pop(str(n), None)
        else:
            ch[str(n)] = val
        return cur
    store.update(store.book_file(b, "reactions"), upd, {})
    return {"reaction": val if (r or val["text"]) else None}


@action("reading.pos")
def pos(ctx, book: str, n: int, frac: float) -> dict:
    """Remember how far chapter n was read (0..1)."""
    b = ctx.book(book)
    n = _int(n, "chapter")
    try:
        f = max(0.0, min(1.0, float(frac)))
    except (TypeError, ValueError):
        raise ValueError("frac is a number from 0 to 1") from None

    def upd(cur):
        cur = cur if isinstance(cur, dict) else {}
        cur.setdefault("pos", {})[str(n)] = round(f, 4)
        cur["last"] = n
        cur["at"] = _now()
        return cur
    store.update(store.book_file(b, "reading"), upd, {})
    return {"ok": True}


@action("reading.continue")
def continue_(ctx, book: str) -> dict:
    """The chapter to continue: the last one opened, or the next one if it was read to the end."""
    b = ctx.book(book)
    rd = _reading(b)
    chs = b.chapter_numbers()
    last = rd.get("last")
    if not chs:
        return {"n": None, "why": "No chapters yet."}
    if not isinstance(last, int) or last not in chs:
        return {"n": chs[0], "frac": 0, "fresh": True}
    f = float((rd.get("pos") or {}).get(str(last), 0) or 0)
    if f >= 0.97:
        later = [c for c in chs if c > last]
        if later:
            return {"n": later[0], "frac": 0, "after": last}
    return {"n": last, "frac": f, "at": rd.get("at")}


PREF_DEFAULTS = {"font": "serif", "size": 18, "width": 760, "theme": "auto", "voice": "", "rate": 1.0, "phone": False,
                 "leading": "normal", "spacing": "normal"}


def _clean_prefs(v: dict, base: dict | None = None) -> dict:
    """Reader settings with every bad or missing value taken from `base` (else the defaults)."""
    out = dict(base or PREF_DEFAULTS)
    if not isinstance(v, dict):
        return out
    if v.get("font") in ("serif", "sans", "book", "mono"):
        out["font"] = v["font"]
    for k, lo, hi, cast in (("size", 13, 30, int), ("width", 420, 1200, int), ("rate", 0.5, 2.5, float)):
        if k in v:
            try:
                out[k] = max(lo, min(hi, round(cast(v[k]), 2)))
            except (TypeError, ValueError):
                pass
    if v.get("theme") in ("auto", "dark", "light", "sepia"):
        out["theme"] = v["theme"]
    if v.get("leading") in ("tight", "normal", "loose"):
        out["leading"] = v["leading"]
    if v.get("spacing") in ("normal", "wide"):
        out["spacing"] = v["spacing"]
    if "voice" in v:
        out["voice"] = str(v.get("voice") or "")[:200]
    if "phone" in v:
        out["phone"] = bool(v.get("phone"))
    return out


@action("reading.prefs")
def prefs(ctx, values: dict | None = None) -> dict:
    """Reader settings (font, size, width, theme, voice, speed, phone preview), kept in settings under `reader`.
    With `values`, change them (unknown or bad values fall back to the defaults)."""
    cur = feat_settings.load().get("reader")
    if values is None:
        return {"prefs": _clean_prefs(cur)}
    if not isinstance(values, dict):
        raise ValueError("values must be an object")
    new = _clean_prefs(values, _clean_prefs(cur))
    feat_settings.set_(ctx, {"reader": new})
    return {"prefs": new}


# ---- versions and compare -------------------------------------------------------------------------------------------
def _draft_names(n: int) -> re.Pattern:
    return re.compile(rf"^(?:draft-{n:04d}(?:-[\w.-]+)?\.(?:md|txt)|chapter-{n}-[\w.-]+\.txt)$", re.I)


def _neighbours(book) -> tuple[set, set, set]:
    """(names of the novels beside this one, folders there that can't be looked into, folders of novels that can't be listed)."""
    novels, closed, unlisted = set(), set(), set()
    for f in {book.path.parent, store.PATHS["books"]}:
        try:
            for d in f.iterdir():
                try:
                    if (d / "book.yaml").is_file():
                        novels.add(d.name)
                except OSError as exc:
                    _log(f"_neighbours, {d.name}: {exc}")
                    closed.add(d.name)
        except FileNotFoundError:
            pass
        except OSError as exc:
            _log(f"_neighbours: {exc}")
            unlisted.add(f.name)
    return novels, closed, unlisted


def _backup_of(book, name: str, near=None) -> bool | None:
    """True when backup folder `name` ("<slug>" or "<slug>-<rest>") is this book's, not one of a book with a longer slug.
    None = that can't be told now, because a neighbour's folder can't be read. `near`: _neighbours(book)."""
    slug = book.path.name

    def fits(s):
        return name == s or (name.startswith(s) and name[len(s)] in "-_ .")

    def longer(names):
        return any(len(o) > len(slug) and fits(o) for o in names)
    if not fits(slug):
        return False
    if name == slug:
        return True
    novels, closed, unlisted = near or _neighbours(book)
    if longer(novels):
        return False
    return None if unlisted or longer(closed) else True


def _versions(book, n: int) -> tuple[list[dict], str]:
    """(every version of chapter n the app can find: [{id, label, kind, at}], newest groups first; what is left out and why,
    or "")."""
    out, left = [], []
    cp = book.chapter_files().get(n)
    if cp is not None:
        out.append({"id": "cur", "label": "Current chapter file", "kind": "current",
                    "at": time.strftime("%Y-%m-%d %H:%M", time.localtime(cp.stat().st_mtime))})
        try:
            for v in history.versions(cp):
                out.append({"id": "h:" + v["id"], "label": f"Saved version ({v.get('reason') or 'edit'})",
                            "kind": "history", "at": v["at"]})
        except Exception as exc:
            _log(f"_versions, history: {exc}")
            left.append("the saved versions of this chapter")
    bd = book.path / "briefs"
    if bd.is_dir():
        rx = _draft_names(n)
        for p in sorted(bd.iterdir()):
            if p.is_file() and rx.match(p.name):
                out.append({"id": "d:" + p.name, "label": f"Draft {p.name}", "kind": "draft",
                            "at": time.strftime("%Y-%m-%d %H:%M", time.localtime(p.stat().st_mtime))})
    slug = book.path.name
    want = f"chapters/{n:04d}.md"
    broot = store.PATHS["backups"].parent
    try:
        dirs = sorted(broot.iterdir(), reverse=True)
    except OSError as exc:
        log_unless_gone("_versions, backup folders", exc)
        if not isinstance(exc, FileNotFoundError):
            left.append("the backup folders")
        dirs = []
    near = _neighbours(book) if dirs else None
    for d in dirs:
        its = _backup_of(book, d.name, near)
        try:
            if its is False or not (d / want).is_file():
                continue
            at = time.strftime("%Y-%m-%d %H:%M", time.localtime((d / want).stat().st_mtime))
        except OSError as exc:
            _log(f"_versions, {d.name}: {exc}")
            left.append(f"the backup {d.name}")
            continue
        if its:
            out.append({"id": "k:" + d.name, "label": f"Backup {d.name}", "kind": "backup", "at": at})
        else:                                      # never show another novel's text as this one's
            closed = sorted(near[2] or (o for o in near[1] if len(o) > len(slug) and d.name.startswith(o)))
            left.append(f"the backup {d.name} (it may belong to another novel: the folder {', '.join(closed)} can't be read)")
    try:
        zips = sorted((z for z in store.PATHS["backups"].iterdir() if z.suffix.lower() == ".zip"), reverse=True)
    except OSError as exc:
        log_unless_gone("_versions, daily backups", exc)
        if not isinstance(exc, FileNotFoundError):
            left.append("the daily backups")
        zips = []
    for z in zips[:14]:
        try:
            with zipfile.ZipFile(z) as zf:
                if f"books/{slug}/{want}" in zf.namelist():  # the whole path: "king" must not find "demon-king"
                    out.append({"id": "z:" + z.name, "label": f"Daily backup {z.stem}", "kind": "backup",
                                "at": time.strftime("%Y-%m-%d %H:%M", time.localtime(z.stat().st_mtime))})
        except (OSError, zipfile.BadZipFile) as exc:
            _log(f"_versions, {z.name}: {exc}")
            left.append(f"the daily backup {z.stem}")
    more = f" and {len(left) - 5} more" if len(left) > 5 else ""
    return out, f"Not shown, because they can't be read now: {'; '.join(left[:5])}{more}." if left else ""


def _version_text(book, n: int, vid: str) -> str:
    vid = str(vid)
    cp = book.chapter_files().get(n)
    if vid == "cur":
        if cp is None:
            raise ValueError("chapter has no file")
        return _body_of(read_text(cp))
    kind, _, name = vid.partition(":")
    if not name or "/" in name or "\\" in name or ".." in name:
        raise ValueError("unknown version")
    if kind == "h" and cp is not None:
        return _body_of(history.read(cp, name))
    if kind == "d" and _draft_names(n).match(name):
        p = book.path / "briefs" / name
        if p.is_file():
            return _body_of(read_text(p))
    slug, want = book.path.name, f"chapters/{n:04d}.md"
    if kind == "k" and _backup_of(book, name):
        p = store.PATHS["backups"].parent / name / want
        if p.is_file():
            return _body_of(read_text(p))
    if kind == "z" and name.endswith(".zip"):
        z = store.PATHS["backups"] / name
        if z.is_file():
            with zipfile.ZipFile(z) as zf:
                m = f"books/{slug}/{want}"
                if m in zf.namelist():
                    return _body_of(zf.read(m).decode("utf-8-sig").replace("\r\n", "\n"))
    raise ValueError("unknown version")


@action("reading.versions")
def versions(ctx, book: str, n: int) -> dict:
    b = ctx.book(book)
    n = _int(n, "chapter")
    out, note = _versions(b, n)
    return {"n": n, "versions": out, "note": note}


_TOK = re.compile(r"\s+|\w+(?:['’]\w+)*|[^\w\s]", re.UNICODE)


def word_diff(a: str, b: str, cap: int = 60000) -> dict:
    """Word-level diff: ops [[op, text]] with op "=", "-" (only in a) or "+" (only in b)."""
    ta, tb = _TOK.findall(a), _TOK.findall(b)
    if len(ta) > cap or len(tb) > cap:
        raise ValueError("these versions are too long to compare")
    sm = difflib.SequenceMatcher(None, ta, tb, autojunk=False)
    ops, added, removed = [], 0, 0

    def push(op, toks):
        if not toks:
            return
        t = "".join(toks)
        if ops and ops[-1][0] == op:
            ops[-1][1] += t
        else:
            ops.append([op, t])
    for tag, i1, i2, j1, j2 in sm.get_opcodes():
        if tag == "equal":
            push("=", ta[i1:i2])
            continue
        if tag in ("replace", "delete"):
            push("-", ta[i1:i2])
            removed += sum(1 for t in ta[i1:i2] if t.strip())
        if tag in ("replace", "insert"):
            push("+", tb[j1:j2])
            added += sum(1 for t in tb[j1:j2] if t.strip())
    words = lambda t: len(re.findall(r"\w+(?:['’]\w+)*", t))
    return {"ops": ops, "added": added, "removed": removed, "same": not added and not removed,
            "words_a": words(a), "words_b": words(b)}


@action("reading.compare")
def compare(ctx, book: str, n: int, a: str, b: str) -> dict:
    bk = ctx.book(book)
    n = _int(n, "chapter")
    return word_diff(_version_text(bk, n, a), _version_text(bk, n, b))


# ---- blind draft picker ---------------------------------------------------------------------------------------------
_PAIR = re.compile(r"^draft-(\d{4})((?:-[\w.]+?)?)-([ab])\.md$", re.I)
_BLIND: dict[str, dict] = {}   # token -> {book, pair, sides {"L": path, "R": path}}; the page never sees paths


def _pairs(book) -> dict[str, dict]:
    """Draft pairs in briefs/: {pair_id: {ch, tag, a: path, b: path, key: path or None}}."""
    bd = book.path / "briefs"
    found: dict[str, dict] = {}
    if not bd.is_dir():
        return found
    for p in sorted(bd.iterdir()):
        m = _PAIR.match(p.name)
        if not m or not p.is_file():
            continue
        pid = f"{m.group(1)}{m.group(2).lower()}"
        d = found.setdefault(pid, {"ch": int(m.group(1)), "tag": m.group(2).lstrip("-")})
        d[m.group(3).lower()] = p
    out = {}
    for pid, d in found.items():
        if "a" in d and "b" in d:
            k = bd / f"draft-key-{pid}.txt"
            d["key"] = k if k.is_file() else None
            out[pid] = d
    return out


def _writers(key: Path | None) -> dict:
    """{"a": "Opus", "b": "Fable"} from a draft-key file ("A = Opus ..., B = Fable")."""
    out = {}
    if key is None:
        return out
    try:
        text = read_text(key)
    except (OSError, BookError) as exc:
        _log(f"_writers: {exc}")
        return out
    for letter, who in re.findall(r"\b([AB])\s*=\s*([A-Za-z][\w.-]*)", text):
        who = who.rstrip(".-")
        out.setdefault(letter.lower(), who[:1].upper() + who[1:])
    return out


def _picks(book) -> dict:
    raw = store.read(store.book_file(book, "picks"), {})
    return (raw.get("picks") or {}) if isinstance(raw, dict) else {}


def _judge_lines(book, ch: int) -> list[str]:
    p = book.path / "feedback" / "draft-picks.md"
    if not p.is_file():
        return []
    try:
        text = read_text(p)
    except (OSError, BookError) as exc:
        _log(f"_judge_lines: {exc}")
        return []
    rx = re.compile(rf"\bch(?:apter)?\.?\s*{ch}\b", re.I)
    return [ln.strip().lstrip("- ").strip() for ln in text.splitlines() if rx.search(ln)][:6]


def _reveal(book, pid: str, d: dict, pick: dict) -> dict:
    w = _writers(d.get("key"))
    other = "b" if pick["letter"] == "a" else "a"
    return {"pair": pid, "ch": d["ch"], "tag": d["tag"], "at": pick.get("at"), "why": pick.get("why", ""),
            "chose": {"letter": pick["letter"].upper(), "writer": w.get(pick["letter"], "unknown (no key file)"),
                      "file": "briefs/" + d[pick["letter"]].name},
            "other": {"letter": other.upper(), "writer": w.get(other, "unknown (no key file)"),
                      "file": "briefs/" + d[other].name},
            "in_chapter": _in_chapter(book, d), "judge": _judge_lines(book, d["ch"])}


def _in_chapter(book, d: dict) -> str | None:
    """Which draft letter matches the chapter file now (exact text), if any."""
    cp = book.chapter_files().get(d["ch"])
    if cp is None:
        return None
    try:
        cur = _body_of(read_text(cp))
        for letter in ("a", "b"):
            if _body_of(read_text(d[letter])) == cur:
                return letter.upper()
    except (OSError, BookError) as exc:
        _log(f"_in_chapter: {exc}")
    return None


@action("reading.drafts")
def drafts(ctx, book: str) -> dict:
    """The draft pairs. Before a pick: chapter and an opaque id only (no writer, no file name)."""
    b = ctx.book(book)
    picks = _picks(b)
    out = []
    for pid, d in sorted(_pairs(b).items()):
        item = {"pair": pid, "ch": d["ch"], "label": f"Chapter {d['ch']}" + (f" ({d['tag']})" if d["tag"] else "")}
        if pid in picks and picks[pid].get("letter") in ("a", "b"):
            item["picked"] = _reveal(b, pid, d, picks[pid])
        out.append(item)
    return {"pairs": out}


@action("reading.blind")
def blind(ctx, book: str, pair: str) -> dict:
    """Two drafts in random order, as "L" and "R". The page gets the text only."""
    b = ctx.book(book)
    d = _pairs(b).get(str(pair))
    if d is None:
        raise ValueError("no such draft pair")
    order = ["a", "b"]
    if secrets.randbelow(2):
        order.reverse()
    tok = secrets.token_hex(12)
    with _LOCK:
        if len(_BLIND) > 50:
            _BLIND.pop(next(iter(_BLIND)))
        _BLIND[tok] = {"book": str(b.path), "pair": str(pair), "sides": {"L": order[0], "R": order[1]}}
    side = {}
    for s, letter in (("L", order[0]), ("R", order[1])):
        text = _body_of(read_text(d[letter]))
        side[s] = {"text": text, "words": len(re.findall(r"\w+(?:['’]\w+)*", text))}
    return {"token": tok, "ch": d["ch"], "left": side["L"], "right": side["R"]}


@action("reading.pick")
def pick(ctx, book: str, token: str, side: str, why: str = "") -> dict:
    """Record the blind pick (in app/picks.json; nothing else changes) and reveal who wrote which."""
    b = ctx.book(book)
    with _LOCK:
        t = _BLIND.pop(str(token), None)
    if t is None or t["book"] != str(b.path):
        raise ValueError("this pick expired; open the pair again")
    if side not in ("L", "R"):
        raise ValueError("side is L or R")
    d = _pairs(b).get(t["pair"])
    if d is None:
        raise ValueError("the drafts are gone")
    letter = t["sides"][side]
    val = {"letter": letter, "why": str(why or "")[:1000], "at": _now()}

    def upd(cur):
        cur = cur if isinstance(cur, dict) else {}
        cur.setdefault("picks", {})[t["pair"]] = val
        return cur
    store.update(store.book_file(b, "picks"), upd, {})
    return {"picked": _reveal(b, t["pair"], d, val)}


# ---- cold reader diary ----------------------------------------------------------------------------------------------
@action("reading.diary")
def diary(ctx, book: str) -> dict:
    """The cold reader's diary per chapter (reader/NNNN.yaml), next to the plan for that chapter."""
    b = ctx.book(book)
    ds, bad = cold.diaries(b)
    plan = b.plan()
    rows = []
    for n, d in sorted(ds.items()):
        lists = {k: [cold.entry_text(x) for x in as_list(d.get(k)) if x] for k, _ in cold.LISTS}
        p = plan.get(n) or {}
        pl = {k: str(p[k]) for k in ("goal", "dread", "clash", "payoff_type", "hook_type") if p.get(k)}
        rows.append({"n": n, "lists": lists, "felt": str(d.get("felt") or ""), "plan": pl})
    return {"rows": rows, "labels": [[k, v] for k, v in cold.LISTS], "bad": [[n, m] for n, m in bad]}


# ---- find everywhere ------------------------------------------------------------------------------------------------
_TEXTS: dict[str, tuple] = {}   # path -> (mtime_ns, size, text)


def _text_cached(path: str, mtime: int, size: int) -> str:
    hit = _TEXTS.get(path)
    if hit and hit[0] == mtime and hit[1] == size:
        return hit[2]
    try:
        with open(path, encoding="utf-8-sig", errors="replace") as f:
            t = f.read()
    except OSError as exc:  # not kept, so the next search reads it again
        log_unless_gone("search", exc)
        return ""
    _TEXTS[path] = (mtime, size, t)
    return t


def _scan(folder: str, exts: tuple, deep: bool = False):
    try:
        with os.scandir(folder) as it:
            for e in it:
                if e.is_dir():
                    if deep:
                        yield from _scan(e.path, exts, True)
                elif e.name.lower().endswith(exts):
                    st = e.stat()
                    yield e.path, e.name, st.st_mtime_ns, st.st_size
    except OSError as exc:
        log_unless_gone("search", exc)


_NUM = re.compile(r"^(\d+)")
_NAME_LINE = re.compile(r"(?m)^name:\s*[\"']?(.+?)[\"']?\s*$")


def _fold(t: str) -> str:
    return re.sub(r"\s+", " ", t)


def _snip(text: str, s: int, e: int, pad: int = 70) -> dict:
    a, z = max(0, s - pad), min(len(text), e + pad)
    return {"pre": ("…" if a else "") + _fold(text[a:s]).lstrip(), "hit": _fold(text[s:e]),
            "post": _fold(text[e:z]).rstrip() + ("…" if z < len(text) else "")}


@action("reading.search")
def search(ctx, q: str, book: str | None = None, n: int | None = None, limit: int = 300) -> dict:
    """Find text in chapters, notes, facts and cards of every novel. For `book` (the open one) hits after chapter
    `n` (the slider) are left out and counted."""
    q = str(q or "").strip()
    from . import finding
    parsed = finding.parse(q)
    if parsed is not None:  # by:, at:, ch:, kind:, "exact words" or several words
        return finding.conditional(ctx, parsed, book, n, limit)
    if len(q) < 2:
        return {"results": [], "total": 0, "hidden": 0, "why": "Type at least 2 letters."}
    t0 = time.perf_counter()
    rx = re.compile(re.escape(q), re.I)
    from ..app import find_books
    books = find_books()
    cur = os.path.normcase(str(Path(book).resolve())) if book else None
    limit = max(1, min(1000, int(limit)))
    results, total, hidden, note = [], 0, 0, ""
    order = sorted(books, key=lambda x: 0 if cur and os.path.normcase(str(Path(x["path"]).resolve())) == cur else 1)
    for bk in order:
        root = str(Path(bk["path"]).resolve())
        is_cur = cur is not None and os.path.normcase(root) == cur
        cap = int(n) if is_cur and n is not None else None
        first = {}
        if is_cur and cap is not None:
            try:
                first = {i: e["first"] for i, e in ctx.story(bk["path"]).entities.items()}
            except Exception as exc:
                first = None  # unknown where any card appears: none may be shown past the slider
                note = "The story could not be replayed, so the matches in this book's cards are hidden."
                _log(f"search, first chapters of the cards: {exc}")

        def add(kind, ch, title, text, s, e, extra=None):
            nonlocal total
            total += 1
            if len(results) < limit:
                r = {"book": bk["path"], "label": bk["label"], "kind": kind, "ch": ch, "title": title,
                     **_snip(text, s, e)}
                if extra:
                    r.update(extra)
                results.append(r)

        for kind, folder, exts, deep in (("card", "canon", (".md",), True), ("chapter", "chapters", (".md",), False),
                                         ("fact", "facts", (".yaml", ".yml"), False)):
            for path, name, mt, sz in _scan(os.path.join(root, folder), exts, deep):
                text = _text_cached(path, mt, sz)
                ms = list(rx.finditer(text))
                if not ms:
                    continue
                if kind == "card":
                    eid = Path(name).stem
                    if cap is not None and (first is None or eid in first and (first[eid] is None or first[eid] > cap)):
                        hidden += len(ms)
                        continue
                    nm = _NAME_LINE.search(text)
                    title = nm.group(1) if nm else eid
                    for m in ms[:3]:
                        add(kind, None, title, text, m.start(), m.end(), {"id": eid})
                    total += max(0, len(ms) - 3)
                    continue
                num = _NUM.match(name)
                ch = int(num.group(1)) if num else None
                if cap is not None and ch is not None and ch > cap:
                    hidden += len(ms)
                    continue
                for m in ms[:3]:
                    add(kind, ch, f"Chapter {ch}" if ch is not None else name, text, m.start(), m.end())
                total += max(0, len(ms) - 3)
        nf = os.path.join(root, "app", "notes.json")
        if os.path.isfile(nf):
            try:  # the store reports a damaged notes file (and keeps a copy) instead of hiding it
                raw = store.read(nf, {})
            except ValueError:
                raw = {}
            for x in (raw.get("notes") or []) if isinstance(raw, dict) else []:
                if not isinstance(x, dict):
                    continue
                ch = x.get("ch")
                for field in ("text", "quote"):
                    t = str(x.get(field) or "")
                    m = rx.search(t)
                    if m:
                        if cap is not None and isinstance(ch, int) and ch > cap:
                            hidden += 1
                        else:
                            add("note", ch, f"Note on chapter {ch}", t, m.start(), m.end(), {"id": x.get("id")})
                        break
    out = {"results": results, "total": total, "hidden": hidden, "ms": round((time.perf_counter() - t0) * 1000, 1)}
    if note:
        out["note"] = note
    return out

