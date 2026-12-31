"""Safe revision and close reading: what a revision breaks, facts that disagree, the novel's own spelling list, the scenes
of every chapter, and the second pane of the reader.

Everything here is worked out by rules from the novel's own files; nothing asks an AI. No prose and no canon is ever
written: the only files written are app/clashes.json (judged pairs), app/spelling.json (the word list) and, on a click,
the rework list that features/canon.py owns."""
from __future__ import annotations

import bisect
import functools
import hashlib
import re
import threading
import time
import uuid
from collections import OrderedDict
from datetime import date

from .. import audit
from ..book import as_list
from ..model import READER
from . import _log, action, canon, editing, finding, history, log_unless_gone, loose_chapter, publishing, reading, store, world
from .canon import _int, _name, _norm, _show, _stem

LATER_CAP = 12


# ---- What a revision breaks ------------------------------------------------------------------------------------------
_TOK = re.compile(r"\d+(?:[.,]\d+)*|[^\W\d_]+(?:'[^\W\d_]+)*")
_QM = str.maketrans({"‘": "'", "’": "'", "“": '"', "”": '"'})


@functools.lru_cache(maxsize=8192)
def _tokens(line: str) -> frozenset:
    """The words of a line that carry meaning, cut to their stem. Numbers count whatever their length."""
    return frozenset(w if w[0].isdigit() else _stem(w) for w in _TOK.findall(_norm(line))
                     if w[0].isdigit() or (len(w) >= 3 and w not in world.STOP))


def _exact(s: str) -> str:
    """Text for a word for word comparison: quote marks straight, spaces folded, capitals kept."""
    return " ".join(str(s).translate(_QM).split())


class _Body:
    """A chapter's text cut into paragraphs, ready to be asked for many passages."""

    def __init__(self, body: str):
        self.at, self.lines = [], []
        pos = 0
        for line in body.split("\n"):
            if line.strip():
                self.at.append(pos)
                self.lines.append(line)
            pos += len(line) + 1
        self.body = body
        self.starts, parts, p = [], [], 0
        for line in self.lines:
            s = _exact(line)
            self.starts.append(p)
            parts.append(s)
            p += len(s) + 1
        self.flat = " ".join(parts)
        self.toks = [_tokens(x) for x in self.lines]

    def where(self, i: int) -> int:
        """Paragraph number -> its place in the text the page holds."""
        return reading._u16(self.body, self.at[i])

    def quote(self, words: str) -> int | None:
        """The paragraph where the exact words start."""
        w = _exact(words).strip('"').strip().rstrip(".,!?;:")
        if not w:
            return None
        for needle in (w, w[0].swapcase() + w[1:]):
            m = re.search(r"(?<!\w)" + re.escape(needle) + r"(?!\w)", self.flat)
            if m:
                return bisect.bisect_right(self.starts, m.start()) - 1
        return None


def _item(kind: str, text: str, who: str = "", look: str = "", ids=(), quote: bool = False) -> dict:
    raw = "\x00".join((kind, who, text))
    return {"key": hashlib.sha1(raw.encode("utf-8", "replace")).hexdigest()[:12], "kind": kind, "text": text, "who": who,
            "look": look or text, "ids": [i for i in ids if i], "quote": quote, "later": []}


def _later(it: dict, ch, why: str) -> None:
    if isinstance(ch, int) and all(x["ch"] != ch for x in it["later"]):
        it["later"].append({"ch": ch, "why": why})


def _same_words(a: str, b: str) -> bool:
    a, b = (_norm(x).strip('" .,!?') for x in (a, b))
    return bool(a and b) and (a in b or b in a)


def _taken(book, st, n: int) -> list[dict]:
    """Everything the fact file of chapter n took from its text, with the later chapters that rest on it."""
    out = []
    for q in st.quotes:
        if q["ch"] == n:
            out.append(_item("quote", str(q["text"]), _name(st, q["who"]) if q["who"] else "", quote=True))
    for k, p in sorted(book.plan().items()):
        for r in as_list(p.get("rests_on")) if isinstance(p, dict) and k > n else []:
            if not isinstance(r, dict) or r.get("ch") != n or not str(r.get("quote") or "").strip():
                continue
            it = next((x for x in out if x["quote"] and _same_words(x["text"], r["quote"])), None)
            if it is None:
                out.append(it := _item("quote", str(r["quote"]), "", quote=True))
            _later(it, k, "its plan rests on these words")
    for e in st.entities.values():
        if e["id"] == READER:
            continue
        own = frozenset().union(*(_tokens(x) for x in (e["name"], *map(str, e["aliases"]))))
        for f in e["facts"]:
            if f["ch"] != n:
                continue
            it = _item("fact", str(f["text"]), e["name"], ids=[e["id"]])
            mine = _tokens(str(f["text"])) - own
            for g in e["facts"]:
                if g["ch"] > n and len(mine & (_tokens(str(g["text"])) - own)) >= 2:
                    _later(it, g["ch"], "a later fact says more about it")
            out.append(it)
        for i, h in enumerate(e["history"]):
            if h["ch"] != n:
                continue
            label = h["field"].replace("engine.", "").replace("_", " ")
            new = _show(st, h["new"])
            it = _item("change", f"{label}: {_show(st, h['old'])} → {new}" + (f" ({h['note']})" if h["note"] else ""),
                       e["name"], look=f"{label} {new} {h['note'] or ''}", ids=[e["id"]])
            nxt = next((x for x in e["history"][i + 1:] if x["field"] == h["field"] and x["ch"] > n), None)
            if nxt:
                _later(it, nxt["ch"], f"changes the {label} from here")
            out.append(it)
        for other, rows in e["relationships"].items():
            for i, r in enumerate(rows):
                if r["ch"] == n and r["a"] == e["id"]:
                    it = _item("change", f"with {_name(st, other)}: {_show(st, r['value'])}", e["name"],
                               look=f"{_show(st, r['value'])} {r['note'] or ''}", ids=[e["id"], other])
                    if i + 1 < len(rows):
                        _later(it, rows[i + 1]["ch"], "changes this again")
                    out.append(it)
    for s in st.secrets.values():
        after = sorted([(x["ch"], f"{_name(st, x['who'])} learns it" if x["who"] != "(public)" else "it comes out")
                        for x in s["log"]] + [(x["ch"], "the reader learns more") for x in s["reader_log"]],
                       key=lambda x: x[0])
        if s["created"] == n:
            it = _item("secret", str(s["text"]), ids=s["about"])
            for ch, why in after:
                if ch > n:
                    _later(it, ch, why)
            out.append(it)
        for x in s["log"]:
            if x["ch"] == n:
                who = "Everyone" if x["who"] == "(public)" else _name(st, x["who"])
                out.append(_item("secret", f"{who} learns: {s['text']}" + (f" ({x['note']})" if x["note"] else ""),
                                 look=f"{s['text']} {x['note'] or ''}", ids=[*s["about"], x["who"]]))
    for t in st.threads.values():
        steps = [(x["ch"], "comes back to it") for x in t["touches"]] + [(c["ch"], "closes it") for c in t["closures"]]
        steps.sort(key=lambda x: x[0])
        if t["planted"] == n:
            it = _item("thread", f"opened: {t['title']}", look=f"{t['title']} {t['note'] or ''}", ids=t["about"])
            for ch, why in steps:
                if ch > n:
                    _later(it, ch, why)
            out.append(it)
        for x in t["touches"]:
            if x["ch"] == n:
                it = _item("thread", f"{t['title']}: {x['note'] or 'comes up again'}", look=f"{x['note'] or ''} {t['title']}",
                           ids=t["about"])
                for c in t["closures"]:
                    if c["ch"] > n:
                        _later(it, c["ch"], "closes it")
                out.append(it)
        for c in t["closures"]:
            if c["ch"] == n:
                out.append(_item("thread", f"closed: {t['title']}" + (f" ({c['note']})" if c["note"] else ""),
                                 look=f"{c['note'] or ''} {t['title']}", ids=t["about"]))
    seen, uniq = set(), []
    for it in out:
        if it["key"] not in seen:
            seen.add(it["key"])
            it["later"].sort(key=lambda x: x["ch"])
            uniq.append(it)
    return uniq


def _settle(st, items: list[dict], base: _Body) -> None:
    """Find each item in the text its facts were taken from. What is not found there is never called missing later."""
    for it in items:
        it["kind0"], it["need"] = "none", frozenset()
        if it["quote"]:
            if base.quote(it["text"]) is not None:
                it["kind0"] = "exact"
            continue
        names = [[e["name"], *map(str, e["aliases"])] for i in it["ids"] if (e := st.entities.get(i))]
        own = frozenset().union(*(_tokens(x) for g in names for x in g)) if names else frozenset()
        said = re.findall(r'"([^"]{8,})"', _exact(it["look"]))
        if said and all(base.quote(q) is not None for q in said):
            it["kind0"], it["said"] = "exact", said
            continue
        got = canon.find_passage(base.body, it["look"], names)
        if got["at"] is None:
            continue
        toks = _tokens(got["para"])
        need = (_tokens(it["look"]) - own) & toks
        if not need:  # only the names matched: that says nothing about this fact
            continue
        it["kind0"], it["need"] = "guess", need


def _state(it: dict, text: _Body) -> dict:
    """here: still there. changed: a passage like it is there, without some of its words. gone: no such passage."""
    if it["kind0"] == "none":
        return {"state": "unknown"}
    if it["kind0"] == "exact":
        at = [text.quote(q) for q in it.get("said") or [it["text"]]]
        return {"state": "gone"} if None in at else {"state": "here", "at": text.where(at[0])}
    need, best, where = it["need"], 0, None
    for i, toks in enumerate(text.toks):
        hit = len(need & toks)
        if hit > best:
            best, where = hit, i
            if hit == len(need):
                return {"state": "here", "at": text.where(i)}
    if where is None or best * 2 < len(need):
        return {"state": "gone"}
    return {"state": "changed", "at": text.where(where), "lost": _said(it["look"], need - text.toks[where])}


def _said(look: str, lost) -> list[str]:
    """The lost stems as the words the fact used."""
    out = []
    for w in _TOK.findall(look.translate(_QM)):
        if _tokens(w) & lost and w.lower() not in [x.lower() for x in out]:
            out.append(w)
    return out[:4]


_OPEN: OrderedDict = OrderedDict()   # token -> {"book", "n", "items"} of the chapters open in the editor
_OPEN_LOCK = threading.Lock()


def _ingest_text(b, n: int) -> tuple[str, bool]:
    """The chapter as it was when its facts were taken: an older version when it was edited in the app since, else the
    text on disk. The second value says whether it is the older one."""
    p = editing._chapter_path(b, n)
    raw = p.read_bytes()
    entry = editing._edit_entries(b).get(str(n))
    if editing._flag_state(b, n, entry):
        for v in history.versions(p)[:200]:
            try:
                old = history.read_bytes(p, v["id"])
            except (OSError, ValueError, KeyError) as exc:
                _log(f"_ingest_text, version {v.get('id')}: {exc}")
                continue
            if editing._hash(old) == entry.get("ingest_hash"):
                return editing._lf(editing._split_chapter(old, p.name)[2]), True
    return editing._lf(editing._split_chapter(raw, p.name)[2]), False


def _open(ctx, book: str, n: int) -> tuple[str, dict]:
    b = ctx.book(book)
    st = ctx.story(book)
    items = _taken(b, st, n) if b.facts_path(n).is_file() else []
    base, older = _ingest_text(b, n)
    _settle(st, items, _Body(base))
    got = {"book": str(book), "n": n, "items": items, "older": older}
    token = uuid.uuid4().hex[:12]
    with _OPEN_LOCK:
        _OPEN[token] = got
        while len(_OPEN) > 6:
            _OPEN.popitem(last=False)
    return token, got


@action("revise.rests")
def rests(ctx, book: str, n: int) -> dict:
    """What the story has on file from chapter n, and which later chapters rest on each piece."""
    b = ctx.book(book)
    n = _int(n, "The chapter")
    if n not in b.chapter_files():
        raise ValueError(f"Chapter {n} has no text yet")
    token, got = _open(ctx, book, n)
    files = b.chapter_files()
    rows = []
    for it in got["items"]:
        later = [{**x, "written": x["ch"] in files} for x in it["later"]]
        rows.append({"key": it["key"], "kind": it["kind"], "text": it["text"], "who": it["who"], "found": it["kind0"],
                     "later": later[:LATER_CAP], "more": max(0, len(later) - LATER_CAP)})
    return {"token": token, "n": n, "ingested": b.facts_path(n).is_file(), "items": rows, "older": got["older"]}


@action("revise.check")
def check(ctx, book: str, n: int, body: str, token: str = "") -> dict:
    """The same pieces looked up in the text as it is being typed."""
    n = _int(n, "The chapter")
    body = editing._text_arg(body, "body")
    with _OPEN_LOCK:
        got = _OPEN.get(str(token))
    if not got or got["book"] != str(book) or got["n"] != n:
        token, got = _open(ctx, book, n)
    text = _Body(body)
    return {"token": token, "states": {it["key"]: _state(it, text) for it in got["items"]}}


@action("revise.repeats")
def repeats(ctx, book: str, n: int, token: str = "") -> dict:
    """Later chapters that say a quote of chapter n again, word for word. Reads the text of the later chapters."""
    n = _int(n, "The chapter")
    with _OPEN_LOCK:
        got = _OPEN.get(str(token))
    if not got or got["book"] != str(book) or got["n"] != n:
        token, got = _open(ctx, book, n)
    rx = {}
    for it in got["items"]:
        words = _exact(it["text"]).strip('" .,!?;:').split()
        if it["quote"] and len(words) >= 3:
            gap = r"\s+".join(re.escape(w).replace("'", "['’‘]").replace('"', '["“”]') for w in words)
            rx[it["key"]] = re.compile(r"(?<!\w)" + gap + r"(?!\w)", re.I)
    out: dict = {k: [] for k in rx}
    if rx:
        for ch, p in sorted(ctx.book(book).chapter_files().items()):
            if ch <= n:
                continue
            try:
                s = p.stat()
            except OSError as exc:
                log_unless_gone("repeats", exc)
                continue
            text = reading._text_cached(str(p), s.st_mtime_ns, s.st_size)
            for k, r in rx.items():
                if len(out[k]) < LATER_CAP and r.search(text):
                    out[k].append(ch)
    return {"chapters": {k: v for k, v in out.items() if v}}


@action("revise.to_revision")
def to_revision(ctx, book: str, rows: list) -> dict:
    """Put several chapters on the rework list, each with its reason. Chapters without text are left out and named."""
    b = ctx.book(book)
    if not isinstance(rows, list) or not rows:
        raise ValueError("Choose at least one chapter")
    if len(rows) > 100:
        raise ValueError("That is more than 100 chapters")
    files, want, skipped = b.chapter_files(), OrderedDict(), []
    for r in rows:
        if not isinstance(r, dict):
            raise ValueError("Each chapter needs a number and a reason")
        ch, reason = _int(r.get("ch"), "The chapter"), " ".join(str(r.get("reason") or "").split())[:400]
        if not reason:
            raise ValueError("Write why it needs work first")
        if ch in files:
            want[ch] = reason
        else:
            skipped.append(ch)
    new = sum(not canon.revision_add(ctx, book, ch, reason)["already"] for ch, reason in want.items())
    return {"ok": True, "added": new, "already": len(want) - new, "skipped": sorted(set(skipped))}


# ---- small choices the page remembers --------------------------------------------------------------------------------
PANES = ("plan", "sheet", "chapter", "notes", "facts")
LOOK = {"rests": True, "open": False, "pane": "plan", "step": 2}


def _clean_look(v, base: dict) -> dict:
    out = dict(base)
    if isinstance(v, dict):
        out.update({k: v[k] for k in ("rests", "open") if isinstance(v.get(k), bool)})
        if v.get("pane") in PANES:
            out["pane"] = v["pane"]
        if v.get("step") in (1, 2, 3) and not isinstance(v.get("step"), bool):
            out["step"] = v["step"]
    return out


@action("revise.look")
def look(ctx, values: dict | None = None) -> dict:
    """What is open beside the text and how wide it is, for every novel. With `values`, change it."""
    path = store.global_file("revise")
    if values is None:
        return {"look": _clean_look(store.read(path, {}), LOOK)}
    if not isinstance(values, dict):
        raise ValueError("values must be an object")
    return {"look": store.update(path, lambda cur: _clean_look(values, _clean_look(cur, LOOK)), {})}


# ---- Facts that disagree ---------------------------------------------------------------------------------------------
# Rules only. A claim is one checkable thing a sentence says about its person, place or thing: a count, a colour, a side
# of the body, an age, a compass direction, or that something is not so. Two claims about the same noun clash when no
# reading of both can be true. When in doubt the pair is left out: a missed clash costs less than a list nobody reads.
CLASH_CAP = 100
_UNITS = {w: i for i, w in enumerate("zero one two three four five six seven eight nine ten eleven twelve thirteen "
                                     "fourteen fifteen sixteen seventeen eighteen nineteen".split())}
_TENS = {w: 10 * i for i, w in enumerate("twenty thirty forty fifty sixty seventy eighty ninety".split(), 2)}
_BIG = {"hundred": 100, "thousand": 1000, "million": 1_000_000}
_COLOUR = {w: g for g, ws in {
    "grey": "grey gray silver silvery ashen", "brown": "brown hazel chestnut", "black": "black ebony jet",
    "white": "white ivory snowy", "blue": "blue azure sapphire", "green": "green emerald", "red": "red crimson scarlet ruby",
    "gold": "gold golden blond blonde yellow amber", "purple": "purple violet lilac", "orange": "orange copper", "pink": "pink",
}.items() for w in ws.split()}
_NEAR = {frozenset(x) for x in (("grey", "white"), ("gold", "orange"), ("gold", "brown"), ("red", "orange"),
                                ("grey", "blue"), ("red", "brown"), ("pink", "red"), ("purple", "blue"), ("blue", "green"))}
_BODY = set("hand arm leg foot eye ear shoulder knee cheek brow eyebrow wrist ankle thumb finger palm temple hip thigh "
            "forearm elbow lung horn wing paw jaw hair skin beard".split())
_CLOTHES = set("robe cloak dress coat shirt sash ribbon hat boot shoe glove belt gown uniform tunic scarf clothes light "
               "flame smoke sky glow ink".split())
_VOLATILE = set("day week month year hour minute second time moment night morning step pace breath word coin stone silver "
                "gold copper tael point level drop bow blow strike lesson chapter page mile li meal cup bowl".split())
_PERSON = set("man woman boy girl guard stranger merchant king queen mother father brother sister son daughter wife "
              "husband friend master disciple elder servant soldier child baby uncle aunt grandfather grandmother cousin "
              "nephew niece twin someone somebody anyone people men women rival enemy he's she's".split())
_SMALL = world.STOP | set("the of to in on at by for with from and or is are was were has have had been be being very "
                          "quite rather still always never each every both all some any no not since until while where who "
                          "which that this these those his her its their my your our per than then".split())
_IRREGULAR = {"men": "man", "women": "woman", "children": "child", "people": "person", "teeth": "tooth", "feet": "foot",
              "mice": "mouse", "wolves": "wolf", "knives": "knife", "lives": "life", "wives": "wife", "leaves": "leaf",
              "halves": "half", "thieves": "thief", "horses": "horse", "houses": "house", "geese": "goose"}
_ROUGH = re.compile(r"\b(?:about|around|nearly|almost|roughly|some|maybe|perhaps|seems?|seemed|looks?|looked|thinks?|thought|"
                    r"believes?|believed|claims?|claimed|says?|said|pretends?|pretended|lied about|lies about|rumou?rs?|supposedly|"
                    r"at least|at most|over|under|more than|less than|fewer than|up to|if|would|could|might|may|dreams?|"
                    r"dreamed|dreamt|disguised|disguise|painted|dyed)\b")
_TURN = re.compile(r"\b(?:now|no longer|became|becomes|become|turned|turns|since then|grew|grown|regrew|regrown|lost|loses|"
                   r"used to|once|formerly|anymore|any more|after|before|until|already|learned|learns|learnt|new|gained|"
                   r"gains|gave|gives|sold|broke|breaks|healed|heals|finally|by then)\b")
_NOT = re.compile(r"\b(?:(cannot|can't|can not|could not|couldn't)|has no|have no|had no|hasn't any|has never had an?)\b")
_ANY_NOT = re.compile(r"\b(?:not|no|none|nor|neither|never|without|nobody|nothing|cannot)\b|n't\b")
_WHO = set("he she it they who and also".split())
_WEAK = set("know want need say speak tell see think like come leave mind trust help talk look seem feel hear find keep "
            "take give show try believe understand remember make thing something anything".split())
_DIRS = {"north": "south", "south": "north", "east": "west", "west": "east"}
_CTOK = re.compile(r"\d+(?:,\d{3})*(?:\.\d+)?|[^\W\d_]+(?:'[^\W\d_]+)?|[^\w\s]")


def _noun(w: str) -> str:
    """One thing from its plural: "steps" -> "step", "eyes" -> "eye"."""
    w = w[:-2] if w.endswith("'s") else w.strip("'")
    if w in _IRREGULAR:
        return _IRREGULAR[w]
    if len(w) > 4 and w.endswith("ies"):
        return w[:-3] + "y"
    if len(w) > 4 and w.endswith(("ches", "shes", "sses", "xes", "zes")):
        return w[:-2]
    if len(w) > 3 and w.endswith("s") and not w.endswith(("ss", "us", "is")):
        return w[:-1]
    return w


def _plural(w: str) -> bool:
    return w in _IRREGULAR or _noun(w) != w and not w.endswith("'s")


def _number(toks: list[str], i: int) -> tuple[float | None, int]:
    """The number that starts at token i, in digits or in words, and how many tokens it takes."""
    if toks[i][0].isdigit():
        try:
            return float(toks[i].replace(",", "")), 1
        except ValueError:
            return None, 0
    total, cur, j, seen = 0, 0, i, False
    while j < len(toks):
        w = toks[j]
        if w in _UNITS:
            cur += _UNITS[w]
        elif w in _TENS:
            cur += _TENS[w]
        elif w in _BIG and (seen or j > 0 and toks[j - 1] == "a"):
            cur = max(cur, 1) * _BIG[w]
            if w != "hundred":
                total, cur = total + cur, 0
        elif w == "and" and seen and toks[j - 1] in _BIG and j + 1 < len(toks) and toks[j + 1] in (_UNITS | _TENS):
            pass
        else:
            break
        seen = True
        j += 1
    return (float(total + cur), j - i) if seen else (None, 0)


def _content(toks) -> set:
    return {_noun(t) for t in toks if t[0].isalpha() and len(t) > 2 and t not in _SMALL and t not in _UNITS
            and t not in _TENS and t not in _BIG}


@functools.lru_cache(maxsize=20000)
def _claims(text: str, place: bool, own: tuple, others: tuple = ()) -> tuple:
    """Every claim in one fact or card text: (kind, noun, values, context, details, words)."""
    out = []
    low = str(text).translate(_QM).lower().replace("\u2011", "-")
    low = re.sub(r"\b([a-z]+)-(eye|hair|skin|beard)(?:e?d)\b", r"\1 \2", low).replace("-", " ")
    for s in re.split(r"[.!?;\n]+", low):
        toks = _CTOK.findall(s)
        if not toks or len(toks) > 80:
            continue
        ctx = _content(toks) - set(own)
        rough = bool(_ROUGH.search(s))
        foreign = next((i for i, t in enumerate(toks) if _noun(t) in _PERSON or t in others or
                        t.endswith("'s") and _noun(t) not in own), len(toks))
        base = {"ctx": ctx, "turn": bool(_TURN.search(s)), "size": len(ctx)}
        colours: dict = {}
        for i, t in enumerate(toks):
            # ages
            val, k = _number(toks, i) if (t[0].isdigit() or t in _UNITS or t in _TENS or t in _BIG) else (None, 0)
            if val is not None and (i == 0 or toks[i - 1] not in (*_UNITS, *_TENS, *_BIG)):
                rest = toks[i + k:i + k + 5]
                before = toks[max(0, i - 3):i]
                if rest[:2] in (["years", "old"], ["year", "old"]) or before[-1:] == ["aged"] or before[-2:] == ["age", ":"]:
                    if not rough and i < foreign and not set(before) & {"when", "at", "since", "until", "was", "were"}:
                        out.append({**base, "kind": "age", "noun": "age", "vals": (val,), "mods": frozenset()})
                    continue
                # counts: the number, up to two describing words, and a plural noun
                if val != 1 and not rough and not set(before[-1:]) & {"another", "other", "first", "last", "next", "chapter",
                                                                      "took", "takes", "number", "day", "level", "year"}:
                    run = []
                    for w in rest[:3]:
                        if not w[0].isalpha() or w in _SMALL or w in ("more", "other", "of", "else"):
                            break
                        run.append(w)
                        if _plural(w):
                            break
                    if run and _plural(run[-1]) and _noun(run[-1]) not in own:
                        noun = _noun(run[-1])
                        had = i < foreign and bool({"has", "have", "had", "with", "there", "owns", "keeps", ":", "are"}
                                                   & set(before)) or i == 0
                        out.append({**base, "kind": "count", "noun": noun, "vals": (val,), "had": had or place,
                                    "mods": frozenset(_noun(w) for w in run[:-1]), "ctx": ctx - {noun}, "word": run[-1]})
            # colours
            g = _COLOUR.get(t)
            if g and i < foreign and not rough:
                nxt = [w for w in toks[i + 1:i + 5]]
                noun, mods, at = None, [], i
                for w in nxt:
                    if w in _COLOUR or w == "and":
                        continue
                    if not w[0].isalpha() or w in _SMALL:
                        break
                    mods.append(_noun(w))
                    if _noun(w) in _BODY or _plural(w):
                        break
                if mods:
                    noun = mods[-1]
                elif i >= 2 and toks[i - 1] in ("is", "are", "was", "were", ":") or i >= 3 and toks[i - 1] in ("very", "deep", "dark", "pale", "light", "bright"):
                    j = i - 1
                    while j > 0 and toks[j] in ("is", "are", "was", "were", ":", "very", "deep", "dark", "pale", "light", "bright"):
                        j -= 1
                    noun, at = (_noun(toks[j]) if toks[j][0].isalpha() and toks[j] not in _SMALL else None), j
                if noun and noun not in _CLOTHES and noun not in own and (place or noun in _BODY):
                    side = next((w for w in toks[max(0, at - 2):at] if w in ("left", "right")), "")
                    colours.setdefault((noun, side), set()).add(g)
            # sides of the body
            if t in ("left", "right") and i + 1 < len(toks) and _noun(toks[i + 1]) in _BODY and i < foreign and not rough \
                    and not {"left", "right"} <= set(toks):
                part = _noun(toks[i + 1])
                out.append({**base, "kind": "side", "noun": part, "vals": (t,), "mods": frozenset(),
                            "ctx": ctx - {"left", "right", part}})
            if t in ("left", "right") and toks[i + 1:i + 2] == ["handed"] and i < foreign and not rough:
                out.append({**base, "kind": "hand", "noun": "handed", "vals": (t,), "mods": frozenset()})
            # compass directions, for places and things only: people move
            if place and t in _DIRS and not rough and toks[i + 1:i + 2] == ["of"]:
                to = next((_noun(w) for w in toks[i + 2:i + 5] if w[0].isalpha() and w not in _SMALL), None)
                if to:
                    out.append({**base, "kind": "direction", "noun": to, "vals": (t,), "mods": frozenset()})
            elif place and t in _DIRS and not rough and {"faces", "facing", "opens"} & set(toks[max(0, i - 3):i]):
                out.append({**base, "kind": "direction", "noun": "face", "vals": (t,), "mods": frozenset(),
                            "ctx": ctx - {"face", t}, "facing": True})
        for (noun, side), gs in colours.items():
            out.append({**base, "kind": "colour", "noun": noun, "vals": tuple(sorted(gs)), "mods": frozenset({side} - {""})})
        # something is not so. Only two plain shapes: "cannot swim" against "swims", "has no sister" against "her sister"
        if rough:
            continue
        m = _NOT.search(s)
        lead = [t for t in _CTOK.findall(s[:m.start()] if m else s) if t[0].isalpha()]
        if m:
            said, word = [], []
            for w in _CTOK.findall(s[m.end():]):
                if not w[0].isalpha() or len(said) == 3 or (said and w in ("and", "or", "but", "because", "since", "when", "if")):
                    break
                word.append(w)
                if w not in _SMALL and len(w) > 2:
                    said.append(_stem(w))
            if said and said[0] not in {_stem(x) for x in _WEAK} and all(t in own or t in _WHO for t in lead):
                out.append({**base, "kind": "not", "noun": " ".join(said), "vals": (False,), "mods": frozenset(),
                            "need": frozenset(said), "can": bool(m[1]), "first": said[0], "word": f"{m[0]} {' '.join(word)}"})
        elif not _ANY_NOT.search(s):
            while lead and (lead[0] in own or lead[0] in _WHO):
                lead.pop(0)
            can = lead[:1] in (["can"], ["could"])
            verb = lead[1] if can and len(lead) > 1 else lead[0] if lead and lead[0].endswith(("s", "ed")) else ""
            has = {_stem(w) for i, t in enumerate(toks) if t in ("his", "her", "their", "its", "has", "have", "had")
                   for w in toks[i + 1:i + 4]}
            out.append({**base, "kind": "so", "noun": "", "vals": (True,), "mods": frozenset(), "verb": _stem(verb) if verb else "",
                        "has": has, "need": frozenset(_tokens(s))})
    return tuple(out)


def _fits(a: dict, b: dict, gap) -> tuple[float, str] | None:
    """Do two claims about the same person or thing clash? -> (how sure, why). a is the earlier one."""
    k = a["kind"]
    shared = a["ctx"] & b["ctx"]
    if k == "not" or b["kind"] == "not":
        n, y = (a, b) if k == "not" else (b, a)
        if y["kind"] != "so" or not n["need"] <= y["need"] or (y["verb"] != n["first"] if n["can"] else
                                                               not n["need"] <= y["has"]):
            return None
        return 1.5 + len(n["need"]), f"One says \"{n['word']}\", the other says it is so"
    if k != b["kind"] or a["noun"] != b["noun"] or set(a["vals"]) & set(b["vals"]):
        return None
    noun = a["noun"]
    if k == "count":
        if a["mods"] and b["mods"] and not a["mods"] & b["mods"]:
            return None
        if noun in _VOLATILE and len(shared) < 2 and not (a["had"] and b["had"] and noun == "step"):
            return None
        if len(shared) < 2 - a["had"] - b["had"]:
            return None
        return 2 + min(3, len(shared)), f"{_show_num(a['vals'][0])} {a['word']} or {_show_num(b['vals'][0])} {b['word']}"
    if k == "colour":
        if a["mods"] != b["mods"]:
            return None
        near = any(frozenset((x, y)) in _NEAR for x in a["vals"] for y in b["vals"])
        if near and noun not in ("eye",):
            return None
        if noun not in _BODY and not shared - {noun}:
            return None  # a hall can have a red door and a black one
        return (3.5 if noun in _BODY else 1.5) + min(2, len(shared - {noun})) * .5 - (1 if near else 0), \
            f"{'eyes' if noun == 'eye' else noun}: {' and '.join(a['vals'])} or {' and '.join(b['vals'])}"
    if k == "side":
        if not shared - _BODY:
            return None
        return 3.5 + len(shared), f"left or right {noun}, and both speak of the {sorted(shared - _BODY)[0]}"
    if k == "hand":
        return 4, "left-handed or right-handed"
    if k == "direction":
        if b["vals"][0] != _DIRS[a["vals"][0]] and not a.get("facing"):
            return None
        if a.get("facing") and not shared:
            return None
        what = f"faces {a['vals'][0]} or {b['vals'][0]}" if a.get("facing") else \
            f"{a['vals'][0]} or {b['vals'][0]} of the same {noun}"
        return 2.5 + min(2, len(shared)), what
    if k == "age":
        x, y = a["vals"][0], b["vals"][0]
        if y < x:
            return 4, f"{_show_num(x)} years old first, {_show_num(y)} later"
        if gap == 0 or gap is not None and y - x > gap / 365 + 1:
            return 3, f"{_show_num(x)} or {_show_num(y)} years old" + ("" if gap == 0 else ", and too little time passes between")
    return None


def _show_num(v: float) -> str:
    return str(int(v)) if v == int(v) else str(v)


_SAID = re.compile(r'"[^"\n]*(?:"|$)|\u201c[^\u201d\n]*(?:\u201d|$)')


def _statements(st, e: dict) -> list[dict]:
    """The texts about one person, place or thing: card lines (chapter 0) and recorded facts, oldest first."""
    out = []
    for f, v in (e.get("initial") or {}).items():
        if isinstance(v, (str, int, float)) and not isinstance(v, bool) and f not in ("status", "location"):
            out.append({"ch": 0, "text": f"{str(f).replace('_', ' ')}: {_show(st, v)}"})
    for line in str(e.get("body") or "").split("\n"):
        s = _SAID.sub(" ", line.replace("*", "")).strip().lstrip("-> ").strip()  # what they say aloud is not a fact
        if s and not line.lstrip().startswith("#"):
            for part in re.split(r"(?<=[.!?;])\s+", s):
                if len(part) > 3:
                    out.append({"ch": 0, "text": part})
    out += [{"ch": f["ch"], "text": str(f["text"])} for f in e["facts"]]
    return out


def _explained(e: dict, a: dict, b: dict, ca: dict, cb: dict) -> bool:
    """A recorded change between the two, about the same thing, accounts for the difference."""
    if cb["turn"] or ca["turn"] and re.search(r"\b(?:used to|once|formerly|before)\b", a["text"].lower()):
        return True
    about = {_stem(w) for w in (cb["noun"] or ca["noun"]).split()} | {ca["noun"], cb["noun"]}
    for h in e["history"]:
        if a["ch"] < h["ch"] <= b["ch"]:
            said = _tokens(f"{h['field'].replace('_', ' ')} {h['old'] or ''} {h['new'] or ''} {h['note'] or ''}")
            if said & about:
                return True
    return False


def _pair_key(eid: str, a: str, b: str) -> str:
    return hashlib.sha1("\x00".join((eid, *sorted((_norm(a), _norm(b))))).encode("utf-8", "replace")).hexdigest()[:16]


def _clashes(st) -> list[dict]:
    names = {t for e in st.entities.values() if e["type"] == "character"
             for x in (e["name"], *map(str, e["aliases"])) for t in _norm(x).split() if len(t) > 2 and t not in _SMALL}
    days = {n: c.get("day") for n, c in st.chapters.items() if isinstance(c.get("day"), (int, float))}
    out = []
    for e in st.entities.values():
        if e["id"] == READER:
            continue
        own = {t for x in (e["name"], *map(str, e["aliases"])) for t in _norm(x).split() if t not in _SMALL}
        rows = _statements(st, e)
        if len(rows) < 2:
            continue
        own_t = tuple(sorted(own | {_noun(t) for t in own}))
        by: dict = {}
        so, nots = [], []
        for r in rows:
            others = tuple(sorted(names & set(_norm(r["text"]).split()) - own))
            for c in _claims(r["text"], e["type"] != "character", own_t, others):
                if c["kind"] == "so":
                    so.append((r, c))
                elif c["kind"] == "not":
                    nots.append((r, c))
                else:
                    by.setdefault((c["kind"], c["noun"]), []).append((r, c))
        pairs = [(x, y) for g in by.values() for i, x in enumerate(g) for y in g[i + 1:]]
        pairs += [(x, y) if x[0]["ch"] <= y[0]["ch"] else (y, x) for x in nots for y in so if x[1]["need"] <= y[1]["need"]]
        best: dict = {}
        for (ra, ca), (rb, cb) in pairs:
            if ra is rb or _norm(ra["text"]) == _norm(rb["text"]):
                continue
            da, db = days.get(ra["ch"]), days.get(rb["ch"])
            gap = 0 if ra["ch"] == rb["ch"] else db - da if da is not None and db is not None else None
            hit = _fits(ca, cb, gap)
            if not hit or ra["ch"] != rb["ch"] and _explained(e, ra, rb, ca, cb):
                continue
            key = _pair_key(e["id"], ra["text"], rb["text"])
            if key not in best or hit[0] > best[key]["score"]:
                best[key] = {"key": key, "id": e["id"], "name": e["name"], "type": e["type"], "score": hit[0], "why": hit[1],
                             "kind": ca["kind"] if ca["kind"] != "so" else "not",
                             "a": {"ch": ra["ch"], "text": ra["text"]}, "b": {"ch": rb["ch"], "text": rb["text"]}}
        out += best.values()
    out.sort(key=lambda x: (-x["score"], x["b"]["ch"], x["name"], x["key"]))
    return out


def _judged(book) -> dict:
    d = store.read(store.book_file(book, "clashes"), {})
    d = d.get("judged") if isinstance(d, dict) else None
    return {k: v for k, v in d.items() if isinstance(v, dict)} if isinstance(d, dict) else {}


_CLASH_CACHE: dict = {}


def _all_clashes(ctx, book: str) -> list[dict]:
    st = ctx.story(book)
    hit = _CLASH_CACHE.get(str(book))
    if hit is None or hit[0] is not st:
        _CLASH_CACHE.clear()
        hit = _CLASH_CACHE[str(book)] = (st, _clashes(st))
    return hit[1]


@action("revise.clashes")
def clashes(ctx, book: str) -> dict:
    """Pairs of facts or card lines that cannot both be true, best first, and the ones already judged."""
    b = ctx.book(book)
    done, files = _judged(b), b.chapter_files()
    rows = [{**x, "a": {**x["a"], "written": x["a"]["ch"] in files}, "b": {**x["b"], "written": x["b"]["ch"] in files}}
            for x in _all_clashes(ctx, book)]
    open_ = [x for x in rows if x["key"] not in done]
    judged = [{**x, "reason": str(done[x["key"]].get("reason") or ""), "at": str(done[x["key"]].get("at") or "")}
              for x in rows if x["key"] in done]
    return {"rows": open_[:CLASH_CAP], "total": len(open_), "judged": judged[:CLASH_CAP], "judged_total": len(judged),
            "written": bool(files)}


@action("revise.clash_set")
def clash_set(ctx, book: str, key: str, judged: bool = True, reason: str = "") -> dict:
    """"Not a clash", with a reason if there is one, or back in the list."""
    b = ctx.book(book)
    reason = canon._line(reason, "The reason", need=False)
    key = str(key)
    if not isinstance(judged, bool):
        raise ValueError("judged must be yes or no")
    if judged and all(x["key"] != key for x in _all_clashes(ctx, book)):
        raise ValueError("That pair is no longer in the list. Press Refresh")

    def change(cur):
        cur = cur if isinstance(cur, dict) else {}
        d = cur.get("judged") if isinstance(cur.get("judged"), dict) else {}
        if judged:
            d[key] = {"reason": reason, "at": date.today().isoformat()}
        else:
            d.pop(key, None)
        return {**cur, "judged": d}

    store.update(store.book_file(b, "clashes"), change, {})
    return {"ok": True}


# ---- reading the chapters a bit at a time ----------------------------------------------------------------------------
READ_BUDGET = 0.5


def _by_chapter(b, upto, cache: dict, version, make, budget) -> tuple[dict, int, int]:
    """{chapter: make(n, body)} up to the slider, kept in memory by file stamp. A long novel is read over several calls:
    each stops after `budget` seconds. -> (the rows so far, chapters still to read, chapters in all)."""
    cap, sigs = finding._upto(b, upto), finding._sigs(b)
    files = {n: p for n, p in b.chapter_files().items() if n <= cap}
    out, missing, t0, did = {}, 0, time.perf_counter(), False
    for n, p in files.items():
        key, sig = str(p), (sigs.get(str(p)), version)
        hit = cache.get(key)
        if hit is None or hit[0] != sig:
            if did and time.perf_counter() - t0 > budget:  # always at least one, so every call gets further
                missing += 1
                continue
            did = True
            hit = cache[key] = (sig, make(n, loose_chapter(b, n)[0] or ""))
        out[n] = hit[1]
    return out, missing, len(files)


# ---- the novel's own spelling list -----------------------------------------------------------------------------------
# There is no dictionary here. The list holds words that are right in this novel, and only words that come close to a
# listed one are shown.
SPELL_CAP, PLACES_CAP, WORDS_CAP = 100, 12, 5000
_WORD = re.compile(r"\b[^\W\d_]+(?:['’\-][^\W\d_]+)*\b")
_PAIR = re.compile(r"(?<![\w'’\-])([^\W\d_]+)(?=[ ]([^\W\d_]+)\b)")
_PLAIN_WORDS = world.STOP | finding.COMMON | reading.COMMON
_CALENDAR = frozenset("monday tuesday wednesday thursday friday saturday sunday mondays tuesdays wednesdays thursdays fridays saturdays "
                      "sundays january february march april may june july august september october november december".split())
_SPELL: dict = {}


def _bare(w: str) -> str:
    w = w.replace("’", "'").strip("'-")
    return w[:-2] if w.endswith("'s") else w


def _spell_row(_n: int, body: str) -> tuple:
    """The different words of a chapter, and the pairs of capitalised words that stand next to each other."""
    words = frozenset(map(_bare, set(_WORD.findall(body))))
    pairs = frozenset((x, y) for x, y in set(_PAIR.findall(body)) if x[0].isupper() and y[0].isupper())
    return words, pairs, {}  # and, filled in later, {found spelling: its places}


def _spell_words(b) -> list[str]:
    d = store.read(store.book_file(b, "spelling"), {})
    ws = d.get("words") if isinstance(d, dict) else None
    return sorted({" ".join(w.split()) for w in ws if isinstance(w, str) and w.strip()},
                  key=str.lower) if isinstance(ws, list) else []


def _slips(w: str) -> int:
    """How many wrong letters still count as the same word."""
    return 0 if len(w) < 4 else 1 if len(w) < 8 else 2


def _distance(a: str, b: str, most: int) -> int:
    """Letters added, left out, changed or swapped with their neighbour; anything above `most` is most + 1."""
    if abs(len(a) - len(b)) > most:
        return most + 1
    two, one = None, list(range(len(b) + 1))
    for i, x in enumerate(a, 1):
        cur = [i]
        for j, y in enumerate(b, 1):
            v = min(one[j] + 1, cur[j - 1] + 1, one[j - 1] + (x != y))
            if two is not None and j > 1 and x == b[j - 2] and a[i - 2] == y:
                v = min(v, two[j - 2] + 1)
            cur.append(v)
        if min(cur) > most:
            return most + 1
        two, one = one, cur
    return one[-1]


def _without(w: str, k: int) -> set:
    """w and every form of it with up to k letters left out."""
    out = layer = {w}
    for _ in range(k):
        layer = {x[:i] + x[i + 1:] for x in layer for i in range(len(x))}
        out = out | layer
    return out


def _near_misses(words: list[str], seen: set, pairs: set) -> dict:
    """{found: listed word} for everything in the text that comes close to a listed word and is not listed itself."""
    parts = {_bare(p).lower(): _bare(p) for w in words for p in w.split() if _bare(p)}
    lows = {w for w in seen if w[:1].islower()}
    index: dict = {}
    for low, p in parts.items():
        if low in _PLAIN_WORDS or not _WORD.fullmatch(p) or _slips(low) == 0 or p[0].islower() and len(low) < 6:
            continue
        for v in _without(low, _slips(low)):
            index.setdefault(v, set()).add(low)
    found: dict = {}
    for t in seen:
        low = t.lower()
        if len(low) < 3 or low in parts or low in _PLAIN_WORDS or low.rstrip("s") in parts or not index:
            continue
        best = None
        for v in _without(low, 2 if len(low) > 6 else 1):
            for w in index.get(v, ()):
                if parts[w][0].isupper() and (t[0].islower() or low in lows):
                    continue  # an ordinary word that happens to look like a name
                if low in (w + "s", w + "es", w + "ed", w + "ing", w + "d", w + "ly", w + "y") or w in (low + "s", low + "es"):
                    continue
                k = _distance(low, w, _slips(w))
                if k <= _slips(w) and (best is None or (k, w) < best):
                    best = (k, w)
        if best:
            found[t] = parts[best[1]]
    listed, first, second = set(), {}, {}
    for w in words:
        ps = [_bare(p) for p in w.split()]
        for x, y in zip(ps, ps[1:]):
            if x[:1].isupper() and y[:1].isupper():
                listed.add((x, y))
                first.setdefault(x, set()).add(y)
                second.setdefault(y, set()).add(x)
    for x, y in pairs:
        y = _bare(y)
        if (x, y) in listed:
            continue
        if (y, x) in listed:
            found[f"{x} {y}"] = f"{y} {x}"
            continue
        if (x, y.removesuffix("s")) in listed or (x, y + "s") in listed:
            continue
        near = [(d, f"{x} {w}") for w in first.get(x, ()) if y.lower() not in parts and len(y) > 2
                and (d := _distance(y.lower(), w.lower(), max(1, _slips(w)))) <= max(1, _slips(w))]
        near += [(d, f"{w} {y}") for w in second.get(y, ()) if x.lower() not in parts and len(x) > 2
                 and (d := _distance(x.lower(), w.lower(), max(1, _slips(w)))) <= max(1, _slips(w))]
        if near:
            found[f"{x} {y}"] = min(near)[1]
    return found


def _spell_places(n: int, body: str, words: list[str]) -> dict:
    """{found spelling: every place it stands in this chapter}. In "Lin Fang" the pair counts, not "Fang" as well."""
    out: dict = {k: [] for k in words}
    rx = re.compile(r"(?<![\w'’\-])(" + "|".join(re.escape(k).replace("'", "['’]") for k in sorted(words, key=len, reverse=True))
                    + r")(?![\w\-]|['’](?!s\b)\w)")
    for m in rx.finditer(body):
        s = max(body.rfind("\n", 0, m.start()) + 1, m.start() - 70)
        e = body.find("\n", m.end())
        e = min(e if e >= 0 else len(body), m.end() + 70)
        out[m[1].replace("’", "'")].append({
            "ch": n, "s": reading._u16(body, m.start()), "e": reading._u16(body, m.end()),
            "pre": body[s:m.start()], "hit": m[1], "post": body[m.end():e]})
    return out


def _from_later(ctx, book: str, upto) -> set:
    """Names of people, places and things that first appear after the slider's chapter."""
    if upto is None:
        return set()
    cap = canon._int(upto, "The chapter")
    ents = [e for e in ctx.story(book).entities.values() if e["id"] != READER]
    names = lambda es: {str(x) for e in es for x in (e["name"], *e["aliases"])}  # noqa: E731
    return names(e for e in ents if e["first"] is not None and e["first"] > cap) - names(
        e for e in ents if e["first"] is None or e["first"] <= cap)


@action("revise.spelling")
def spelling(ctx, book: str, upto: int | None = None, seconds: float = READ_BUDGET) -> dict:
    """The novel's word list and what comes close to it in the chapters up to the slider."""
    b = ctx.book(book)
    words = _spell_words(b)
    later = _from_later(ctx, book, upto)
    shown = [w for w in words if w not in later]
    out = {"words": shown, "hidden": len(words) - len(shown), "rows": [], "total": 0, "missing": 0, "chapters": 0}
    if not words:
        return out
    rows, out["missing"], out["chapters"] = _by_chapter(b, upto, _SPELL, 0, _spell_row, _seconds(seconds))
    if out["missing"]:
        return out
    seen = set().union(*(r[0] for r in rows.values())) if rows else set()
    pairs = set().union(*(r[1] for r in rows.values())) if rows else set()
    found = _near_misses(words, seen, pairs)
    hide = {_bare(p) for w in later for p in w.split()} - {_bare(p) for w in shown for p in w.split()}
    found = {k: v for k, v in found.items() if not set(v.split()) & hide}
    if not found:
        return out
    budget, t0 = _seconds(seconds), time.perf_counter()
    pairs_of = {tuple(k.split()): k for k in found if " " in k}
    got: dict = {}
    for n, (ws, ps, hits) in rows.items():
        want = {k for k in ws if k in found} | ({pairs_of[p] for x, y in ps if (p := (x, _bare(y))) in pairs_of} if pairs_of else set())
        todo = [k for k in want if k not in hits]
        if todo:
            if time.perf_counter() - t0 > budget:
                out["missing"] += 1
                continue
            hits.update(_spell_places(n, loose_chapter(b, n)[0] or "", todo))
        for k in want:
            if hits[k]:
                r = got.setdefault(k, {"found": k, "word": found[k], "count": 0, "chapters": 0, "places": []})
                r["count"] += len(hits[k])
                r["chapters"] += 1
                r["places"] += hits[k][:PLACES_CAP - len(r["places"])]
    if out["missing"]:
        return out
    ranked = sorted(got.values(), key=lambda r: (r["places"][0]["ch"], r["found"]))
    out.update(rows=ranked[:SPELL_CAP], total=len(ranked))
    return out


def _seconds(v) -> float:
    try:
        return max(0.05, min(60.0, float(v)))
    except (TypeError, ValueError):
        return READ_BUDGET


def _word_list(v, what: str) -> list[str]:
    if not isinstance(v, list):
        raise ValueError(f"{what} must be a list of words")
    out = []
    for w in v:
        w = canon._line(w, "a word", cap=80)
        if not any(c.isalpha() for c in w):
            raise ValueError(f"\"{w}\" has no letters in it")
        out.append(w.replace("’", "'"))
    return out


@action("revise.spelling_set")
def spelling_set(ctx, book: str, add: list | None = None, remove: list | None = None) -> dict:
    """Add words to the novel's list, or take them out."""
    b = ctx.book(book)
    add, remove = _word_list(add or [], "The words to add"), set(_word_list(remove or [], "The words to remove"))
    had = set(_spell_words(b))
    if len(had | set(add)) > WORDS_CAP:
        raise ValueError(f"The list holds at most {WORDS_CAP} words")

    def change(cur):
        cur = cur if isinstance(cur, dict) else {}
        old = {w for w in cur.get("words") or [] if isinstance(w, str)} if isinstance(cur.get("words"), list) else set()
        return {**cur, "words": sorted((old | set(add)) - remove, key=str.lower)}

    now = store.update(store.book_file(b, "spelling"), change, {})["words"]
    return {"ok": True, "added": len(set(now) - had), "removed": len(had - set(now)), "count": len(now)}


@action("revise.spelling_seed")
def spelling_seed(ctx, book: str) -> dict:
    """Fill the list from the cards: names, other names, and words the card texts write with a capital."""
    b = ctx.book(book)
    names, bodies = set(), []
    for e in finding._cards(b):
        for x in (e.get("name"), *as_list(e.get("aliases"))):
            x = " ".join(str(x or "").replace("’", "'").split())
            if any(c.isupper() for c in x) and 1 < len(x) <= 80:
                names.add(x)
        bodies.append(_SAID.sub(" ", re.sub(r"(?m)^#.*$|[*_`]", " ", str(e.get("body") or "").replace("’", "'"))))
    text = "\n".join(bodies)
    lows = {w for w in _WORD.findall(text) if w[0].islower()}
    parts = {_bare(p).lower() for x in names for p in x.split()}
    terms = set()
    for m in re.finditer(r"[^\W\d_a-z][^\W\d_]*(?:['\-][^\W\d_]+)*(?: [^\W\d_a-z][^\W\d_]*(?:['\-][^\W\d_]+)*)*", text):
        ws = m[0].split()
        if reading.Names._starts_sentence(text, m.start()) or text[max(0, m.start() - 2):m.start()] in ("- ", "> "):
            ws = ws[1:]  # the first word of a sentence always has a capital
        ws = [_bare(w) for w in ws]
        while ws and ws[0].lower() in _PLAIN_WORDS:
            ws = ws[1:]
        if ws and len(ws) <= 4 and not all(w.lower() in _PLAIN_WORDS or w.lower() in lows or w.lower() in parts
                                             or w.lower() in _CALENDAR or len(w) > 4 and w.isupper() for w in ws) \
                and any(len(w) > 2 for w in ws):
            terms.add(" ".join(ws))
    return spelling_set(ctx, book, add=sorted(names | terms)[:WORDS_CAP])


# ---- the scenes of every chapter -------------------------------------------------------------------------------------
_BREAK = re.compile(audit.SCENE_BREAK.pattern + "|" + publishing._SCENE.pattern)
_SCENES: dict = {}


def scene_spans(body: str) -> list[tuple[int, int]]:
    """Where each scene of a chapter starts and ends: cut at the break marks, a chapter without one is one scene."""
    out, start, at = [], 0, 0
    for line in body.split("\n"):
        if _BREAK.match(line):
            out.append((start, at))
            start = at + len(line) + 1
        at += len(line) + 1
    out.append((start, len(body)))
    return [(s, e) for s, e in out if _WORD.search(body[s:e])]


class _Finder:
    """Counts names in a text. Longer names win over the shorter ones inside them."""

    def __init__(self, names):
        self.forms, self.map, self.version = {}, names.map, uuid.uuid4().hex
        for f, ids in sorted(names.map.items(), key=lambda x: -len(x[0])):
            first = re.match(r"\w+", f)
            if first and len(ids) == 1:
                self.forms.setdefault(first[0], []).append((f, next(iter(ids)), f in names.common))

    def count(self, text: str) -> dict:
        out, done = {}, 0
        for m in re.finditer(r"(?<![\w'’\-])\w+", text):
            at = m.start()
            if at < done:
                continue
            for f, eid, common in self.forms.get(m[0], ()):
                end = at + len(f)
                if text.startswith(f, at) and not re.match(r"[\w\-]", text[end:end + 1]) \
                        and not (common and reading.Names._starts_sentence(text, at)):
                    out[eid] = out.get(eid, 0) + 1
                    done = end
                    break
        return out


@action("revise.scenes")
def scenes(ctx, book: str, upto: int | None = None, seconds: float = READ_BUDGET) -> dict:
    """Every scene up to the slider: where it starts, how long it is, and who and what place it names."""
    b = ctx.book(book)
    names = reading._names_for(ctx, book)
    finder = _SCENES.get("finder")
    if finder is None or finder.map != names.map:  # a changed fact file that adds no name keeps what was counted
        finder = _SCENES["finder"] = _Finder(names)

    def make(_n, body):
        out = []
        for s, e in scene_spans(body):
            text = body[s:e]
            s += len(text) - len(text.lstrip())
            first = " ".join(body[s:min(e, s + 200)].split())
            out.append({"s": reading._u16(body, s), "words": editing.words(text), "found": finder.count(text),
                        "first": first[:90].rsplit(" ", 1)[0] + "…" if len(first) > 90 else first})
        return out

    rows, missing, total = _by_chapter(b, upto, _SCENES.setdefault("rows", {}), finder.version, make, _seconds(seconds))
    out = {"scenes": [], "names": {}, "missing": missing, "chapters": total}
    if missing:
        return out
    st = ctx.story(book)
    kind = lambda i: st.entities[i]["type"] if i in st.entities else ""  # noqa: E731
    for n, scs in sorted(rows.items()):
        c = st.chapters.get(n) or {}
        file_people = [p for p in as_list(c.get("present")) if kind(p) == "character"]
        loc = c.get("location") if c.get("location") in st.entities else None
        pov = c.get("pov") if c.get("pov") in st.entities else None
        for i, x in enumerate(scs):
            people = sorted((p for p in x["found"] if kind(p) == "character"), key=lambda p: -x["found"][p])
            places = sorted((p for p in x["found"] if kind(p) == "place"), key=lambda p: -x["found"][p])
            alone = len(scs) == 1
            # one scene: the fact file speaks for it. More than one: it speaks for the chapter, so its word is a guess here
            place, sure = (loc, alone) if loc and (alone or loc in places or not places) else (places[0], False) if places \
                else (None, False)
            row = {"ch": n, "i": i + 1, "of": len(scs), "s": x["s"], "first": x["first"], "words": x["words"], "people": people,
                   "also": [p for p in file_people if p not in people] if alone else [], "place": place, "place_sure": sure,
                   "pov": pov, "pov_sure": alone}
            out["scenes"].append(row)
            for p in (*people, *row["also"], place, pov):
                if p:
                    out["names"][p] = st.entities[p]["name"]
    return out


# ---- the second pane beside the chapter being read -------------------------------------------------------------------
NOTES_CAP = 60


def _sheet_parts(body: str) -> tuple[str, str]:
    """(the card text, the parts under a heading that says SPOILER). A part ends at the next heading of its level."""
    keep, held, level = [], [], 0
    for line in body.replace("\r", "").split("\n"):
        h = re.match(r"(#{1,6})\s", line)
        if h and (not level or len(h[1]) <= level):
            level = len(h[1]) if "spoiler" in line.lower() else 0
        (held if level else keep).append(line)
    return "\n".join(keep).strip(), "\n".join(held).strip()


@action("revise.pane")
def pane(ctx, book: str, n: int, what: str, ref: str = "") -> dict:
    """What the second pane shows beside chapter n. Nothing in it comes from a later chapter. The plan is on the page."""
    b, n = ctx.book(book), _int(n, "The chapter")
    if what not in PANES or what == "plan":
        raise ValueError("Pick a character sheet, a chapter, the notes or the facts")
    ref = canon._line(ref, "ref", cap=200) if ref not in (None, "") else ""
    out: dict = {"n": n, "what": what}
    if what == "sheet":
        st = reading._story_at(ctx, book, max(0, n))
        cast = sorted((e for e in world._chars(st) if e["first"] is not None and e["first"] <= n), key=lambda e: e["name"].lower())
        out["options"] = [{"id": e["id"], "name": e["name"]} for e in cast]
        ids = [x["id"] for x in out["options"]]
        if not ids:
            return out
        pov = (st.chapters.get(n) or {}).get("pov")
        eid = ref if ref in ids else pov if pov in ids else max(cast, key=lambda e: len(e["appearances"]))["id"]
        out["card"] = next(iter(reading.name_card(ctx, book, n, [eid])["cards"]), None)
        card = next((c for c in finding._cards(b) if c.get("id") == eid), {})
        out["ref"], (out["body"], out["held"]) = eid, _sheet_parts(str(card.get("body") or ""))
    elif what == "chapter":
        files = [k for k in sorted(b.chapter_files()) if k < n]
        out["options"] = [{"id": str(k), "name": f"Chapter {k}"} for k in files]
        if files:
            k = int(ref) if ref.isdigit() and int(ref) in files else files[-1]
            body, title, why = loose_chapter(b, k)
            out.update(ref=str(k), title=title or "", body=body or "", error_text=why or "")
    elif what == "notes":
        at = lambda x: int(x["ch"]) if str(x.get("ch", "")).isdigit() else n + 1  # noqa: E731
        done = lambda x: x.get("status") == "done"  # noqa: E731
        rows = reading._load_notes(b)
        here = [x for x in rows if at(x) == n]
        before = sorted((x for x in rows if at(x) < n and not done(x)), key=lambda x: -at(x))
        row = lambda x: {"id": x["id"], "ch": at(x), "kind": x.get("kind"), "text": str(x.get("text") or ""),  # noqa: E731
                         "quote": str(x.get("quote") or ""), "done": done(x), "s": x.get("s")}
        out.update(here=sorted(map(row, reading._resolved(b, here)), key=lambda x: (x["s"] is None, x["s"] or 0)),
                   before=[row(x) for x in reading._resolved(b, before[:NOTES_CAP])], before_total=len(before))
    else:
        st = reading._story_at(ctx, book, n)
        c = st.chapters.get(n)
        out["ingested"] = b.facts_path(n).is_file() and c is not None
        if out["ingested"]:
            name = lambda i: st.entities[i]["name"] if i in st.entities else str(i)  # noqa: E731
            out["head"] = [[k, v] for k, v in (
                ("Point of view", name(c["pov"]) if c.get("pov") else ""), ("Place", name(c["location"]) if c.get("location") else ""),
                ("Date", str(c.get("date") or "")), ("There", ", ".join(name(i) for i in as_list(c.get("present"))))) if v]
            out["summary"] = str(c.get("summary") or "").strip()
            out["items"] = [{"kind": x["kind"], "who": x["who"], "text": x["text"]} for x in _open(ctx, book, n)[1]["items"]] \
                if n in b.chapter_files() else []
    return out
