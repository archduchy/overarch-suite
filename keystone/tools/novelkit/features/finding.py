"""Finding things (batch B): reader bookmarks, first and last lines, repeated phrases, find and replace across chapters
and search with conditions.

Bookmarks, the replace record and nothing else go to the book's `app/` folder. The only writes to chapters are the
explicit "Replace" and "Undo the whole replacement" clicks, through `store.safe_write` with the stamp of the preview;
every byte outside the replaced words stays as it was.
"""
from __future__ import annotations

import heapq
import os
import re
import secrets
import threading
from collections import Counter
from itertools import compress
from pathlib import Path

from . import _log, action, editing, history, log_unless_gone, loose_chapter, reading, store, world
from ..book import BookError, as_list, parse_yaml, split_frontmatter
from ..model import NameIndex

HIT_CAP = 2000
PLACE_CAP = 200
PHRASE_CAP = 200
SHORTEST, LONGEST, FLOOR = 3, 8, 3   # words in a phrase; the fewest uses worth counting
NEW_CHAPTERS = 25
CHOICES = (3, 5, 8)
COMMON = world.STOP | set("""went came back over under then than too very well much many make made take took look looked
turned himself herself itself themselves once again still even though through down up away off around before after
there's that's it's don't didn't couldn't wouldn't wasn't isn't i'm i'd i'll i've he's she's you're we're they're can't
won't nothing something anything everything someone anyone""".split())
_LOCK = threading.Lock()


def _int(v, name: str) -> int:
    try:
        return int(v)
    except (TypeError, ValueError):
        raise ValueError(f"{name} must be a whole number") from None


def _upto(b, upto) -> int:
    """The slider's chapter; None means every chapter."""
    return 10 ** 9 if upto is None else max(0, _int(upto, "chapter"))


def _sigs(b) -> dict:
    """{chapter file path: (mtime, size)} from one folder listing (a stat per file is slow on Windows)."""
    out = {}
    try:
        with os.scandir(b.chapters_dir) as it:
            for e in it:
                st = e.stat()
                out[e.path] = (st.st_mtime_ns, st.st_size)
    except OSError as exc:
        log_unless_gone("_sigs", exc)
    return out


def _fold(t: str) -> str:
    return re.sub(r"\s+", " ", t)


def _entities(ctx, path) -> dict:
    """The story's entities, or none when the facts can't be replayed (the text features still work)."""
    try:
        return ctx.story(path).entities
    except Exception as exc:
        _log(f"_entities: {exc}")
        return {}


def _cards(b) -> list:
    """The entity cards alone (names and types), without replaying the story."""
    try:
        return list(b.entities().values())
    except Exception as exc:
        _log(f"_cards: {exc}")
        return []


# ---- bookmarks ---------------------------------------------------------------------------------------------------
def _marks(b) -> list[dict]:
    raw = store.read(store.book_file(b, "bookmarks"), {})
    xs = raw.get("bookmarks") if isinstance(raw, dict) else None
    return [x for x in (xs or []) if isinstance(x, dict) and x.get("id") and isinstance(x.get("ch"), int)]


@action("finding.bookmarks")
def bookmarks(ctx, book: str, upto: int | None = None) -> dict:
    """Bookmarks by chapter, each found again in the text as it is now. Chapters after the slider are only counted."""
    b = ctx.book(book)
    cap = _upto(b, upto)
    out, hidden, chapters = [], 0, {}
    for x in sorted(_marks(b), key=lambda x: (x["ch"], x.get("start", 0))):
        n = x["ch"]
        if n > cap:
            hidden += 1
            continue
        if n not in chapters:
            try:
                chapters[n] = reading._chapter(b, n)
            except (ValueError, BookError, OSError):
                chapters[n] = None
        c = chapters[n]
        row = {"id": x["id"], "ch": n, "label": x.get("label", ""), "quote": x.get("quote", ""),
               "created": x.get("created", ""), "where": "missing"}
        if c:
            s, e, row["where"] = reading.resolve(x, c["body"], c["hash"])
            if s >= 0:
                row["s"], row["e"] = reading._u16(c["body"], s), reading._u16(c["body"], e)
        out.append(row)
    return {"bookmarks": out, "hidden": hidden}


@action("finding.bookmark_add")
def bookmark_add(ctx, book: str, n: int, start: int, end: int, label: str = "", quote: str = "") -> dict:
    """Bookmark the text between UTF-16 offsets start..end of chapter n (anchored like a note)."""
    b = ctx.book(book)
    n = _int(n, "chapter")
    c = reading._chapter(b, n)
    body = c["body"]
    s16, e16 = _int(start, "start"), _int(end, "end")
    if not 0 <= s16 < e16 <= reading._u16(body, len(body)):
        raise ValueError("there is no text there to bookmark")
    s, e = reading._cp(body, s16), reading._cp(body, e16)
    if not 0 <= s < e <= len(body):
        raise ValueError("there is no text there to bookmark")
    e = min(e, s + 300)
    q = body[s:e]
    if quote and not quote.replace("\r", "").startswith(q):
        raise ValueError("the chapter changed since it was opened; open it again")
    mark = {"id": secrets.token_hex(6), "ch": n, "label": " ".join(str(label or "").split())[:120], "quote": q,
            "before": body[max(0, s - reading.CONTEXT):s], "after": body[e:e + reading.CONTEXT], "start": s,
            "hash": c["hash"], "created": reading._now()}

    def add(cur):
        cur = cur if isinstance(cur, dict) else {}
        cur.setdefault("bookmarks", []).append(mark)
        return cur
    store.update(store.book_file(b, "bookmarks"), add, {})
    return {"id": mark["id"]}


@action("finding.bookmark_del")
def bookmark_del(ctx, book: str, id: str) -> dict:
    b = ctx.book(book)
    gone = []

    def rm(cur):
        cur = cur if isinstance(cur, dict) else {}
        xs = cur.get("bookmarks", [])
        keep = [x for x in xs if not (isinstance(x, dict) and x.get("id") == id)]
        if len(keep) != len(xs):
            gone.append(1)
        cur["bookmarks"] = keep
        return cur
    store.update(store.book_file(b, "bookmarks"), rm, {})
    if not gone:
        raise ValueError("no such bookmark")
    return {"ok": True}


# ---- first and last lines ----------------------------------------------------------------------------------------
_END = re.compile(r"(?<!\bMr)(?<!\bMrs)(?<!\bMs)(?<!\bDr)(?<!\bSt)[.!?…]+[\"'”’)\]*_]*(?=\s+[^a-z\s]|\s*$)")
_WORDS = re.compile(r"[^\W_]+(?:['’][^\W_]+)*")
WEATHER = set("""morning night evening noon midnight dawn dusk rain snow sun sunlight wind sky cold heat fog mist storm
cloud clouds winter summer spring autumn day week month year later hour""".split())
_LINE_CACHE: dict = {}


def _sentences(body: str) -> tuple | None:
    """((start, end) of the first sentence, (start, end) of the last) of the prose; headings and scene breaks skipped."""
    paras, pos = [], 0
    for line in body.split("\n"):
        t = line.strip()
        if t and not t.startswith("#") and any(c.isalnum() for c in t):
            paras.append((pos + len(line) - len(line.lstrip()), t))
        pos += len(line) + 1
    if not paras:
        return None

    def spans(at, t):
        out, i = [], 0
        for m in _END.finditer(t):
            out.append((at + i, at + m.end()))
            i = m.end()
            while i < len(t) and t[i].isspace():
                i += 1
        if i < len(t):
            out.append((at + i, at + len(t)))
        return out
    return spans(*paras[0])[0], spans(*paras[-1])[-1]


def _line(b, n: int, path, sig: tuple) -> dict:
    key = str(path)
    hit = _LINE_CACHE.get(key)
    if hit and hit[0] == sig:
        return hit[1]
    body, _, why = loose_chapter(b, n)
    row = {"n": n, "why": why}
    sp = _sentences(body) if body else None
    if sp:
        for k, (s, e) in zip(("first", "last"), sp):
            row[k] = {"text": _fold(body[s:e])[:400], "s": reading._u16(body, s), "e": reading._u16(body, e)}
    _LINE_CACHE[key] = (sig, row)
    return row


def _opening(text: str, names: set) -> str:
    if text[:1] in "\"“'‘":
        return "dialogue"
    ws = [w.lower().replace("’", "'") for w in _WORDS.findall(text)[:8]]
    if not ws:
        return ""
    if ws[0] == "i" or ws[0].startswith("i'"):
        return '"I"'
    if ws[0].split("'")[0] in names:
        return "a name"
    return "weather or time" if WEATHER.intersection(ws) else ""


def _ending(text: str) -> str:
    t = text.rstrip("*_ ")
    if t.endswith(("\"", "”")):
        return "dialogue"
    if t.endswith("?"):
        return "a question"
    if t.endswith(("…", "...", "-", "—")):
        return "a break off"
    return ""


def _listing(ns: list, me: int) -> str:
    xs = [str(n) for n in ns if n != me]
    more = f" and {len(xs) - 4} more" if len(xs) > 4 else ""
    return ("chapter " if len(xs) == 1 else "chapters ") + ", ".join(xs[:4]) + more


def _runs(rows: list, kinds: list) -> list:
    """Indexes of rows inside a run of three or more of the same kind."""
    out, i = [], 0
    while i < len(rows):
        j = i
        while j + 1 < len(rows) and kinds[j + 1] == kinds[i]:
            j += 1
        if kinds[i] and j - i >= 2:
            out += [(k, j - i + 1) for k in range(i, j + 1)]
        i = j + 1
    return out


@action("finding.lines")
def lines(ctx, book: str, upto: int | None = None) -> dict:
    """The first and last sentence of every written chapter up to the slider, with repeats marked."""
    b = ctx.book(book)
    cap = _upto(b, upto)
    names = set()
    for e in _cards(b):
        if e.get("type") == "character":
            for nm in [e["name"], *e.get("aliases", [])]:
                for w in str(nm).lower().split():
                    if w not in COMMON and w not in reading.COMMON:
                        names.add(w)
    sigs = _sigs(b)
    rows = [dict(_line(b, n, p, sigs.get(str(p)))) for n, p in b.chapter_files().items() if n <= cap]
    rows = [r for r in rows if "first" in r]
    for r in rows:
        r["flags_first"], r["flags_last"] = [], []
    for side, flags, kind_of, say, pick in (
            ("first", "flags_first", lambda t: _opening(t, names), "opening with", lambda w: w[:2]),
            ("last", "flags_last", _ending, "ending on", lambda w: w[-2:])):
        same: dict = {}
        for r in rows:
            ws = [w.lower().replace("’", "'") for w in _WORDS.findall(r[side]["text"])]
            r["_k"] = " ".join(pick(ws)) if len(ws) >= 2 else ""
            if r["_k"]:
                same.setdefault(r["_k"], []).append(r["n"])
        for r in rows:
            ns = same.get(r.pop("_k"), [])
            if len(ns) > 1:
                edge = "starts" if side == "first" else "ends"
                r[flags].append(f"{edge} with the same two words as {_listing(ns, r['n'])}")
        for i, length in _runs(rows, [kind_of(r[side]["text"]) for r in rows]):
            kind = kind_of(rows[i][side]["text"])
            rows[i][flags].append(f"{length} chapters in a row {say} {kind}")
    return {"rows": rows}


# ---- repeated phrases --------------------------------------------------------------------------------------------
_TOKEN = re.compile(r"[^\W_]+(?:['’][^\W_]+)*|[.!?…\"“”\n]")
_BREAKS = set(".!?…\"“”\n")
_VOCAB: dict = {}
_WORDLIST: list = [""]                       # id -> word; 0 marks a sentence or paragraph break
_TOKENS: dict = {}                            # path -> (sig, ids, three-word keys)
_PHRASES: dict = {}                           # (book, scope) -> (fingerprint, {least: (rows, how many in all)})
_TOTALS: dict = {}                            # (book, scope) -> (three-word counts, {path: keys counted}, the repeats)
BITS = 21


def _tokens(b, n: int, path, sig: tuple) -> tuple[list, list]:
    """(word ids with 0 at every break, the key of the three words starting at each place, 0 where they cross one)."""
    hit = _TOKENS.get(str(path))
    if hit and hit[0] == sig:
        return hit[1], hit[2]
    body = loose_chapter(b, n)[0] or ""
    ids = []
    for t in _TOKEN.findall(body.lower().replace("’", "'")):
        if t in _BREAKS:
            if ids and ids[-1]:
                ids.append(0)
            continue
        i = _VOCAB.get(t)
        if i is None:
            i = _VOCAB[t] = len(_WORDLIST)
            _WORDLIST.append(t)
        ids.append(i)
    if ids and ids[-1]:
        ids.append(0)
    keys = [(x << BITS | y) << BITS | z if x and y and z else 0 for x, y, z in zip(ids, ids[1:], ids[2:])]
    keys += [0] * (len(ids) - len(keys))
    _TOKENS[str(path)] = (sig, ids, keys)
    return ids, keys


def _count(docs: list, often: dict | None = None) -> dict:
    """Every phrase of 3 to 8 words used FLOOR times or more: {length: {word ids: [count, count of its most used
    one-word-longer form]}}. A phrase can only repeat if its shorter parts do, so each length is built on the last."""
    T: list = []
    K: list = []
    for ids, keys in docs:
        T += ids
        K += keys
    if often is None:
        often = {k: c for k, c in Counter(K).items() if c >= FLOOR}
    often.pop(0, None)
    ids_of: list = []                      # phrase number -> its words
    number: dict = {}
    level: dict = {}
    for key in often:
        number[key] = len(ids_of)
        ids_of.append((key >> 2 * BITS, key >> BITS & (1 << BITS) - 1, key & (1 << BITS) - 1))
    at = {i: number[K[i]] for i in compress(range(len(K)), map(number.__contains__, K))}
    found = {SHORTEST: {p: [often[k], 0] for k, p in number.items()}}
    for length in range(SHORTEST + 1, LONGEST + 1):
        keys = {i: p << BITS | T[i + length - 1] for i, p in at.items() if i + 1 in at}
        total = Counter(keys.values())
        below = found[length - 1]
        number, level = {}, {}
        for key, c in total.items():
            if c < FLOOR:
                continue
            words = ids_of[key >> BITS] + (key & (1 << BITS) - 1,)
            number[key] = len(ids_of)
            ids_of.append(words)
            level[number[key]] = [c, 0]
        if not level:
            break
        at = {i: number[k] for i, k in keys.items() if k in number}
        found[length] = level
    return {length: {ids_of[p]: v for p, v in lv.items()} for length, lv in found.items()}


def _cover(found: dict) -> list:
    """[(words, count, covered)] where covered is the use count of the most used phrase one word longer."""
    out = []
    for length, level in found.items():
        longer = found.get(length + 1, {})
        for words, v in longer.items():
            for part in (words[:-1], words[1:]):
                hit = level.get(part)
                if hit and v[0] > hit[1]:
                    hit[1] = v[0]
    slid: dict = {}                        # an 8 word window that only slid one word along the same longer run
    for words, v in found.get(LONGEST, {}).items():
        slid.setdefault((words[1:], v[0]), []).append(words)
    for length, level in found.items():
        for words, (c, covered) in level.items():
            if length == LONGEST and any(w != words for w in slid.get((words[:-1], c), ())):
                continue
            out.append((words, c, covered))
    return out


def _totals(key, files: list, docs: list) -> dict:
    """{three-word key: count} of those used FLOOR times or more; the counts are kept and only the changed files
    are counted again."""
    total, kept, often = _TOTALS.get(key) or (Counter(), {}, {})
    now = {str(p): keys for (_n, p), (_ids, keys) in zip(files, docs)}
    touched: set = set()
    for path, keys in list(kept.items()):
        if now.get(path) is not keys:       # edited, removed or past the slider: its old words go
            total.subtract(keys)
            del kept[path]
            touched.update(keys)
    fresh = not kept and not touched
    for path, keys in now.items():
        if path not in kept:
            total.update(keys)
            kept[path] = keys
            if not fresh:
                touched.update(keys)
    if fresh:
        often = {k: c for k, c in total.items() if c >= FLOOR}
    for k in touched:
        if total[k] >= FLOOR:
            often[k] = total[k]
        else:
            often.pop(k, None)
    if len(_TOTALS) > 3:
        _TOTALS.pop(next(iter(_TOTALS)))
    _TOTALS[key] = (total, kept, often)
    often.pop(0, None)
    return often


def _shortlist(rows: list, names: set) -> dict:
    """{least: (the rows to show, how many there are)} for each choice on the page."""
    nameless = {i for i in range(1, len(_WORDLIST)) if _WORDLIST[i] in names or _WORDLIST[i] in COMMON}
    out = {}
    for least in CHOICES:
        keep = [r for r in rows if r[1] >= least and not (r[2] >= least and r[1] - r[2] < least)
                and not nameless.issuperset(r[0])]
        top = heapq.nsmallest(PHRASE_CAP, keep, key=lambda r: (-r[1] * len(r[0]), -len(r[0]), r[0]))
        out[least] = ([{"text": " ".join(_WORDLIST[i] for i in r[0]), "count": r[1]} for r in top], len(keep))
    return out


def _phrase_files(b, scope: str, cap: int) -> list:
    files = [(n, p) for n, p in b.chapter_files().items() if n <= cap]
    return files[-NEW_CHAPTERS:] if scope == "new" else files


def _name_words(b) -> set:
    out = set()
    for e in _cards(b):
        for nm in [e["name"], *e.get("aliases", [])]:
            out.update(w.lower().replace("’", "'") for w in _WORDS.findall(str(nm)))
    return out


@action("finding.phrases")
def phrases(ctx, book: str, upto: int | None = None, scope: str = "all", least: int = 3) -> dict:
    """Phrases of 3 to 8 words used at least `least` times, longest first where one holds another."""
    b = ctx.book(book)
    cap = _upto(b, upto)
    least = _int(least, "uses")
    if least not in CHOICES:
        raise ValueError("uses is 3, 5 or 8")
    if scope not in ("all", "new"):
        raise ValueError("scope is all or new")
    files = _phrase_files(b, scope, cap)
    names = _name_words(b)
    with _LOCK:
        key = (str(b.path), scope)
        sigs = _sigs(b)
        now = (tuple((n, sigs.get(str(p))) for n, p in files), frozenset(names))
        hit = _PHRASES.get(key)
        if hit and hit[0] == now:
            short = hit[1]
        else:
            docs = [_tokens(b, n, p, sigs.get(str(p))) for n, p in files]
            short = _shortlist(_cover(_count(docs, _totals(key, files, docs))), names)
            if len(_PHRASES) > 3:
                _PHRASES.pop(next(iter(_PHRASES)))
            _PHRASES[key] = (now, short)
    out, total = short[least]
    return {"phrases": out, "total": total, "chapters": len(files)}


def _phrase_rx(phrase: str):
    words = [w for w in _WORDS.findall(str(phrase))][:LONGEST]
    if not words:
        return None
    gap = r"(?:[^\w.!?…\"“”\n]|_)+"
    body = gap.join(re.escape(w).replace("'", "['’]") for w in words)
    return re.compile(rf"(?<![^\W_]){body}(?![^\W_])", re.I)


@action("finding.places")
def places(ctx, book: str, phrase: str, upto: int | None = None, scope: str = "all") -> dict:
    """Every place a phrase stands, with the words around it."""
    b = ctx.book(book)
    rx = _phrase_rx(phrase)
    if rx is None:
        raise ValueError("no phrase given")
    out, total = [], 0
    for n, _p in _phrase_files(b, scope, _upto(b, upto)):
        body = loose_chapter(b, n)[0] or ""
        i = 0
        while True:
            m = rx.search(body, i)
            if not m:
                break
            total += 1
            if len(out) < PLACE_CAP:
                out.append({"ch": n, "s": reading._u16(body, m.start()), "e": reading._u16(body, m.end()),
                            **reading._snip(body, m.start(), m.end(), 60)})
            i = m.start() + 1
    return {"places": out, "total": total}


# ---- find and replace --------------------------------------------------------------------------------------------
def _quote_rx(text: str) -> str:
    """`text` as a pattern where straight and curly quotes and apostrophes match each other."""
    return "".join("['’‘]" if c in "'’‘" else "[\"“”]" if c in "\"“”" else re.escape(c) for c in text)


def _find_rx(find: str, words: bool, case: bool, keep: bool):
    forms = [find]
    if case and keep:
        forms = list(dict.fromkeys([find, find.upper(), find.lower()]))
    body = "(?:" + "|".join(_quote_rx(f) for f in forms) + ")"
    if words:
        if find[:1].isalnum():
            body = r"(?<![^\W_])" + body
        if find[-1:].isalnum():
            body += r"(?![^\W_])"
    return re.compile(body, 0 if case else re.I)


def _replacement(hit: str, new: str, keep: bool, find: str) -> str:
    """The new text in the capitals of the place it goes to. Capitals typed in `new` are lowered only where the text is
    lower case although `find` was typed with capitals."""
    if keep:
        letters = [c for c in hit if c.isalpha()]
        if len(letters) > 1 and all(c.isupper() for c in letters):
            new = new.upper()
        elif letters and all(c.islower() for c in letters) and find != find.lower():
            new = new.lower()
        elif letters and letters[0].isupper():
            new = new[:1].upper() + new[1:]
    if "’" in hit:
        new = new.replace("'", "’")
    return new


def _terms(find: str, replace: str) -> tuple[str, str]:
    if not isinstance(find, str) or not find.strip():
        raise ValueError("type the text to find")
    if not isinstance(replace, str):
        raise ValueError("the replacement must be text")
    if len(find) > 200 or len(replace) > 200:
        raise ValueError("that text is too long (200 characters at most)")
    if "\n" in find + replace or "\r" in find + replace:
        raise ValueError("find and replace work inside one line")
    if find == replace:
        raise ValueError("the replacement is the same as the text to find")
    return find, replace


def _read_chapter(b, n: int) -> tuple[Path, str, bytes, str, str, str]:
    """(path, stamp, bytes, bom, front matter, body) with the body exactly as on disk."""
    p = editing._chapter_path(b, n)
    stamp = store.stamp(p)
    raw = p.read_bytes()
    bom, head, body = editing._split_chapter(raw, p.name)
    return p, stamp, raw, bom, head, body


def _shape(body: str, s: int, e: int, find: str) -> str:
    before, after = body[s - 1:s], body[e:e + 2]
    if before.isalnum() or after[:1].isalnum():
        return "inside a longer word"
    if after[:1] in ("'", "’") and (after[1:2].lower() == "s" or find[-1:].lower() == "s"):
        return "possessive"
    if before == "-" or after[:1] == "-":
        return "part of a hyphenated word"
    return ""


@action("finding.replace_preview")
def replace_preview(ctx, book: str, find: str, replace: str, words: bool = True, case: bool = False,
                    keep: bool = True, first: int | None = None, last: int | None = None) -> dict:
    """Every place the text stands in the chapters first..last, old and new. Nothing is written."""
    b = ctx.book(book)
    find, replace = _terms(find, replace)
    lo = 1 if first in (None, "") else _int(first, "first chapter")
    hi = 10 ** 9 if last in (None, "") else _int(last, "last chapter")
    rx = _find_rx(find, bool(words), bool(case), bool(keep))
    hits, chapters, total, bad = [], {}, 0, []
    for n in b.chapter_files():
        if not lo <= n <= hi:
            continue
        try:
            _p, stamp, _raw, _bom, _head, body = _read_chapter(b, n)
        except (ValueError, OSError):
            bad.append(n)
            continue
        for i, m in enumerate(rx.finditer(body)):
            total += 1
            if len(hits) >= HIT_CAP:
                continue
            s, e = m.span()
            snip = reading._snip(body, s, e, 50)
            hits.append({"id": f"{n}:{i}", "ch": n, "pre": snip["pre"], "hit": m.group(), "post": snip["post"],
                         "new": _replacement(m.group(), replace, bool(keep), find), "shape": _shape(body, s, e, find)})
            info = chapters.setdefault(str(n), {"stamp": stamp, "count": 0})
            info["count"] += 1
    return {"hits": hits, "chapters": chapters, "total": total, "cap": HIT_CAP, "unread": bad}


def _leftovers(b, find: str, words: bool) -> dict:
    """Cards and fact files that still hold the old text (they are not changed)."""
    rx = _find_rx(find, words, False, False)
    cards, facts = [], []
    for eid, e in b.entities().items():
        text = editing._decode((b.path / e["path"]).read_bytes(), e["path"])[1]
        c = len(rx.findall(text))
        if c:
            cards.append({"id": eid, "name": e["name"], "count": c})
    folder = b.path / "facts"
    if folder.is_dir():
        for p in sorted(folder.iterdir()):
            m = re.match(r"(\d+)\.ya?ml$", p.name)
            if m:
                c = len(rx.findall(p.read_text(encoding="utf-8", errors="replace")))
                if c:
                    facts.append({"ch": int(m.group(1)), "file": "facts/" + p.name, "count": c})
    return {"cards": cards, "facts": facts, "total": sum(x["count"] for x in cards + facts)}


def _record(b) -> dict:
    d = store.read(store.book_file(b, "replace"), {})
    return d if isinstance(d, dict) and isinstance(d.get("files"), list) else {}


@action("finding.replace_apply")
def replace_apply(ctx, book: str, find: str, replace: str, chapters: dict, words: bool = True, case: bool = False,
                  keep: bool = True, off: list | None = None) -> dict:
    """Replace the previewed hits that are still ticked. `chapters` is the preview's {n: {stamp, count}}; a file that
    changed since the preview is left alone and named."""
    b = ctx.book(book)
    find, replace = _terms(find, replace)
    if not isinstance(chapters, dict) or not chapters:
        raise ValueError("preview first")
    off = {str(x) for x in as_list(off)}
    rx = _find_rx(find, bool(words), bool(case), bool(keep))
    record = {"at": reading._now(), "find": find, "replace": replace, "words": bool(words), "files": []}
    done, skipped, failed, marked, count = [], [], [], [], 0
    for key in sorted(chapters, key=lambda k: _int(k, "chapter")):
        n, info = _int(key, "chapter"), chapters[key]
        if not isinstance(info, dict):
            raise ValueError("preview first")
        shown = _int(info.get("count"), "count")
        if all(f"{n}:{i}" in off for i in range(shown)):
            continue
        try:
            p, stamp, raw, bom, head, body = _read_chapter(b, n)
            if stamp != str(info.get("stamp")):
                skipped.append(n)
                continue
            parts, last, here = [], 0, 0
            for i, m in enumerate(rx.finditer(body)):
                if i >= shown:
                    break
                if f"{n}:{i}" in off:
                    continue
                parts += [body[last:m.start()], _replacement(m.group(), replace, bool(keep), find)]
                last, here = m.end(), here + 1
            parts.append(body[last:])
            r = store.safe_write(p, bom + head + "".join(parts), stamp,
                                 reason=f"replaced text in chapter {n} in the app")
        except store.Stale:
            skipped.append(n)
            continue
        except (ValueError, OSError) as exc:
            failed.append({"ch": n, "why": str(exc)})
            continue
        if r.get("unchanged"):
            continue
        done.append(n)
        count += here
        record["files"].append({"n": n, "version": r["version"], "stamp": r["stamp"]})
        store.write(store.book_file(b, "replace"), record)   # after each file, so an interrupted run can be undone
        flag, lost = editing._note_edit(b, n, raw)
        if flag or lost:
            marked.append(n)
    return {"count": count, "done": done, "skipped": skipped, "failed": failed, "marked": marked,
            "files": [{"chapter": f["n"], "version": f["version"], "stamp": f["stamp"]} for f in record["files"]],
            "left": _leftovers(b, find, bool(words)) if done else {"cards": [], "facts": [], "total": 0}}


@action("finding.replace_state")
def replace_state(ctx, book: str) -> dict:
    r = _record(ctx.book(book))
    if not r.get("files"):
        return {"last": None}
    return {"last": {"at": r.get("at"), "find": r.get("find"), "replace": r.get("replace"),
                     "chapters": [f["n"] for f in r["files"]]}}


@action("finding.replace_undo")
def replace_undo(ctx, book: str) -> dict:
    """Put back every chapter of the last replacement that was not edited since. A chapter whose file could not be
    read or written (locked by another program) stays in the record, so the undo can be pressed again."""
    b = ctx.book(book)
    r = _record(b)
    if not r.get("files"):
        raise ValueError("there is no replacement to undo")
    back, edited, failed, left = [], [], [], []
    for f in r["files"]:
        n = f["n"]
        try:
            p = editing._chapter_path(b, n)
            if store.stamp(p) != f["stamp"]:
                edited.append(n)
                continue
            now = p.read_bytes()
            store.safe_write(p, history.read_bytes(p, f["version"]), f["stamp"], reason="undo of a replacement")
        except store.Stale:
            edited.append(n)
            continue
        except (ValueError, OSError) as exc:
            failed.append({"ch": n, "why": str(exc)})
            left.append(f)
            continue
        back.append(n)
        editing._note_edit(b, n, now)
    store.write(store.book_file(b, "replace"), {**r, "files": left} if left else {"files": []})
    return {"back": back, "edited": edited, "failed": failed}


# ---- search with conditions --------------------------------------------------------------------------------------
_PART = re.compile(r"""(?P<key>by|at|ch|kind):\s*(?:"(?P<kq>[^"]*)"|“(?P<kc>[^”]*)”|(?P<kv>\S*))
                       |"(?P<q>[^"]*)"|“(?P<c>[^”]*)”|(?P<w>\S+)""", re.X | re.I)
KINDS = ("chapter", "note", "fact", "card")
GUESS = "Who is speaking is a guess from the tags next to each quote."


def parse(q: str) -> dict | None:
    """The conditions in a search line, or None for a plain one-word search (handled as before)."""
    cond, words, phrases_ = {}, [], []
    for m in _PART.finditer(q):
        if m.group("key"):
            v = next(x for x in (m.group("kq"), m.group("kc"), m.group("kv"), "") if x is not None)
            cond[m.group("key").lower()] = v.strip()
        elif m.group("w") is not None:
            words.append(m.group("w"))
        else:
            t = (m.group("q") if m.group("q") is not None else m.group("c")).strip()
            if t:
                phrases_.append(t)
    if not cond and not phrases_ and len(words) <= 1:
        return None
    return {"cond": cond, "words": words, "phrases": phrases_}


def _named(entities: dict, kind: str, name: str) -> set:
    want = name.lower().replace("’", "'")
    return {i for i, e in entities.items() if e.get("type") == kind
            and want in {str(x).lower().replace("’", "'") for x in [i, e["name"], *e.get("aliases", [])]}}


def _at_chapters(b, ids: set, name: str) -> set:
    want = {x.lower() for x in ids} | {name.lower()}
    out = set()
    for n, f in b.facts().items():
        vals = [f.get("location")] if isinstance(f, dict) else []
        for c in as_list(f.get("changes")) if isinstance(f, dict) else []:
            if isinstance(c, dict) and c.get("field") == "location":
                vals.append(c.get("value"))
        if any(str(v).lower() in want for v in vals if v):
            out.add(n)
    for n, p in b.chapter_files().items():
        info = b.chapter_info(n)
        v = (info or {}).get("meta", {}).get("location")
        if v and any(str(x).lower() in want for x in as_list(v)):
            out.add(n)
    return out


def _blocks(text: str, by_line: bool):
    """(start, block) of each paragraph (or line)."""
    pat = r"[^\n]+" if by_line else r"[^\n]+(?:\n(?![ \t\r]*\n)[^\n]+)*"
    for m in re.finditer(pat, text):
        if m.group().strip():
            yield m.start(), m.group()


def conditional(ctx, parsed: dict, book: str | None, n: int | None, limit: int) -> dict:
    """reading.search with conditions: by:, at:, ch:, kind:, "exact words", and words anywhere in one paragraph."""
    cond = parsed["cond"]
    empty = {"results": [], "total": 0, "hidden": 0}

    def hint(text):
        return {**empty, "why": text}
    lo, hi = 1, None
    if "ch" in cond:
        m = re.fullmatch(r"(\d+)(?:\s*-\s*(\d+))?", cond["ch"])
        if not m:
            return hint("Write chapters as ch:12 or ch:100-200.")
        lo, hi = int(m.group(1)), int(m.group(2) or m.group(1))
    kinds = set(KINDS)
    if "kind" in cond:
        k = cond["kind"].lower().rstrip("s")
        if k not in KINDS:
            return hint("kind: is one of chapter, note, fact or card.")
        kinds = {k}
    pats = [re.compile(r"\s+".join(_quote_rx(x) for x in p.split()), re.I) for p in parsed["phrases"]]
    pats += [re.compile(_quote_rx(w), re.I) for w in parsed["words"]]

    from ..app import find_books
    books = find_books()
    cur = os.path.normcase(str(Path(book).resolve())) if book else None
    mine = [x for x in books if os.path.normcase(str(Path(x["path"]).resolve())) == cur]
    speaker = here = None
    note = []
    if "by" in cond or "at" in cond:
        if not mine:
            return hint("Open a novel first: by: and at: search the open novel.")
        books = mine
        note.append("Searching this novel only.")
        ents = _entities(ctx, book)
        cap_ = None if n is None else int(n)
        if cap_ is not None:           # a name the reader has not met yet stays unknown
            ents = {i: e for i, e in ents.items() if e.get("first") is None or e["first"] <= cap_}
        if "by" in cond:
            speaker = _named(ents, "character", cond["by"])
            if not speaker:
                return hint(f"No character called {cond['by']} here. Pick one with \"Said by\"."
                            if cond["by"] else "Type a name after by:, or pick one with \"Said by\".")
            cast = {i: e for i, e in ents.items() if e.get("type") == "character"}
            ni = NameIndex(cast)
            rxs = world._speaker_rx(ni, set(cast))
            kinds &= {"chapter"}
            note.append(GUESS)
        if "at" in cond:
            ids = _named(ents, "place", cond["at"])
            if not ids:
                return hint(f"No place called {cond['at']} here. Pick one with \"Place\"."
                            if cond["at"] else "Type a place after at:, or pick one with \"Place\".")
            here = _at_chapters(ctx.book(book), ids, cond["at"])
    if "ch" in cond or here is not None:
        kinds -= {"card"}

    books = sorted(books, key=lambda x: 0 if os.path.normcase(str(Path(x["path"]).resolve())) == cur else 1)
    limit = max(1, min(1000, int(limit)))
    results, total, hidden = [], 0, 0
    for bk in books:
        root = str(Path(bk["path"]).resolve())
        is_cur = os.path.normcase(root) == cur
        cap = int(n) if is_cur and n is not None else None
        first = {}
        if is_cur and cap is not None:
            first = {i: e["first"] for i, e in _entities(ctx, bk["path"]).items()}

        def take(kind, ch, title, text, spans, extra=None, held=False):
            """Count one match per span of `spans` [(start, end)]; keep the first three of a file."""
            nonlocal total, hidden
            if held or (cap is not None and ch is not None and ch > cap):
                hidden += len(spans)
                return
            total += len(spans)
            for s, e in spans[:3]:
                if len(results) < limit:
                    results.append({"book": bk["path"], "label": bk["label"], "kind": kind, "ch": ch, "title": title,
                                    **reading._snip(text, s, e), **(extra or {})})

        def wanted(ch):
            if "ch" in cond and (ch is None or not lo <= ch <= hi):
                return False
            return here is None or ch in here

        def found(block, at):
            """The span of the first term when every term is in the block, else None."""
            ms = [p.search(block) for p in pats]
            if not all(ms):
                return None
            if ms:
                return at + ms[0].start(), at + ms[0].end()
            return at, at + min(len(block), 80)

        def matches(text, by_line):
            out = []
            for at, block in _blocks(text, by_line):
                sp = found(block, at)
                if sp:
                    out.append(sp)
                    if not pats:          # no words: one match per file, its opening
                        break
            return out

        if "card" in kinds:
            for path, name, mt, sz in reading._scan(os.path.join(root, "canon"), (".md",), True):
                text = reading._text_cached(path, mt, sz)
                spans = matches(text, False)
                if spans:
                    eid = Path(name).stem
                    nm = reading._NAME_LINE.search(text)
                    held = cap is not None and eid in first and (first[eid] is None or first[eid] > cap)
                    take("card", None, nm.group(1) if nm else eid, text, spans, {"id": eid}, held)
        for kind, folder, exts in (("chapter", "chapters", (".md",)), ("fact", "facts", (".yaml", ".yml"))):
            if kind not in kinds:
                continue
            for path, name, mt, sz in reading._scan(os.path.join(root, folder), exts, False):
                num = reading._NUM.match(name)
                ch = int(num.group(1)) if num else None
                if not wanted(ch):
                    continue
                text = reading._text_cached(path, mt, sz)
                if speaker:
                    try:
                        _, text = split_frontmatter(text, name)
                    except BookError:
                        pass
                    spans, i = [], 0
                    for line in world._extract(text, ni, set(cast), rxs):
                        s = text.find(line["text"], i)
                        if s < 0:
                            continue
                        i = s + len(line["text"])
                        if line["who"] in speaker:
                            sp = found(line["text"], s)
                            if sp:
                                spans.append(sp)
                else:
                    spans = matches(text, kind == "fact")
                if spans:
                    take(kind, ch, f"Chapter {ch}" if ch is not None else name, text, spans)
        nf = os.path.join(root, "app", "notes.json")
        if "note" in kinds and os.path.isfile(nf):
            try:
                raw = store.read(nf, {})
            except ValueError:
                raw = {}
            for x in (raw.get("notes") or []) if isinstance(raw, dict) else []:
                if not isinstance(x, dict):
                    continue
                ch = x.get("ch") if isinstance(x.get("ch"), int) else None
                text = "\n".join(str(x.get(k) or "") for k in ("text", "quote")).strip()
                if not wanted(ch) or not text:
                    continue
                sp = found(text, 0)
                if sp:
                    take("note", ch, f"Note on chapter {ch}", text, [sp], {"id": x.get("id")})
    out = {"results": results, "total": total, "hidden": hidden}
    if note:
        out["note"] = " ".join(note)
    return out


@action("finding.search_names")
def search_names(ctx, book: str, upto: int | None = None) -> dict:
    """Names for the "Said by" and "Place" lists: only those met by the slider's chapter."""
    b = ctx.book(book)
    cap = _upto(b, upto)
    people, places_ = [], []
    for e in _entities(ctx, book).values():
        if e.get("first") is not None and e["first"] > cap or cap == 0:
            continue
        if e.get("type") == "character":
            people.append(e["name"])
        elif e.get("type") == "place":
            places_.append(e["name"])
    return {"people": sorted(people, key=str.lower), "places": sorted(places_, key=str.lower)}
