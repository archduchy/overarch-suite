"""Characters and world (package E): the "Cast" and "World" views in the Story group.

Actions (all read-only on canon; the only things written are app/map.json, app/portraits.json and app/media/):
  world.depth(path, n)            36  engine (want, fear, wound, false belief, line) at chapter n, who lacks parts
  world.cardinfo(path)            36, 42  engine from the cards + portrait thumbnails, for the entity card hook
  world.relations(path, n, a, b)  37  pairs, and one pair's bonds, relationship changes and shared chapters
  world.screen(path, n)           38  appearances per chapter, who vanished, who dominates
  world.voices(path, n)           39  each character's spoken lines and simple measurements
  world.map_get / map_place / map_image      40  world map, who is where at n, journeys
  world.power(path, n)            41  levels, skills, items and money from recorded state
  world.portraits / portrait_set / portrait_clear   42  user-picked pictures, re-encoded with Pillow
  world.names(path, style, count, seed) / world.name_check(path, name)   43  offline name generator + clash check

A reader of the slider's chapter n only ever sees what was recorded up to n.
"""
from __future__ import annotations

import base64
import binascii
import hashlib
import io
import os
import random
import re
import threading
import time
from collections import Counter, OrderedDict
from pathlib import Path

from . import _log, action, bad_note, log_unless_gone, loose_chapter, store
from ..audit import BANNED_RE
from ..lint import name_matches
from ..model import ENGINE_KEYS, READER, NameIndex, Story, is_number

ENGINE_LABELS = {"want": "Want", "fear": "Fear", "wound": "Wound", "false_belief": "False belief", "line": "Line"}
MAX_UPLOAD = 12 * 1024 * 1024
MAX_PIXELS = 40_000_000
PORTRAIT_SIDE = 512
THUMB_SIDE = 160
MAP_SIDE = 2000
ALLOWED_FORMATS = {"PNG", "JPEG", "GIF", "WEBP", "BMP"}


# ---- shared helpers ------------------------------------------------------------------------------------------------
_CACHE: "OrderedDict[tuple, tuple]" = OrderedDict()
_CLOCK = threading.Lock()


def _n(n, hi: int) -> int:
    """The chapter from the slider, clamped to 0..hi (None or junk means the latest)."""
    try:
        v = int(n)
    except (TypeError, ValueError):
        return hi
    return max(0, min(v, hi))


def _story_at(ctx, path, n):
    """(story replayed to chapter n, n). The app's memoised story when n is the latest."""
    full = ctx.story(path)
    n = _n(n, full.upto)
    if n >= full.upto:
        return full, n
    book = ctx.book(path)
    key = (str(path), n)
    with _CLOCK:
        hit = _CACHE.get(key)
        if hit and hit[0] is book:
            _CACHE.move_to_end(key)
            return hit[1], n
    st = Story(book, n)
    with _CLOCK:
        _CACHE[key] = (book, st)
        while len(_CACHE) > 6:
            _CACHE.popitem(last=False)
    return st, n


def _chars(st: Story) -> list[dict]:
    return [e for e in st.entities.values() if e["type"] == "character" and e["id"] != READER]


def _short(e: dict) -> dict:
    return {"id": e["id"], "name": e["name"]}


def _val(v):
    if isinstance(v, (str, int, float, bool)) or v is None:
        return v
    return str(v)


# ---- 36 character depth --------------------------------------------------------------------------------------------
def _engine_row(e: dict) -> dict:
    eng = e["engine"]
    have = {k: str(eng[k]).strip() for k in ENGINE_KEYS if str(eng.get(k) or "").strip()}
    changes = [{"ch": h["ch"], "key": h["field"].split(".", 1)[1], "old": _val(h["old"]), "new": _val(h["new"]),
                "note": h["note"]} for h in e["history"] if h["field"].startswith("engine.")]
    return {"id": e["id"], "name": e["name"], "tags": e["tags"], "major": "major" in e["tags"], "engine": have,
            "missing": [k for k in ENGINE_KEYS if k not in have], "changes": changes}


@action("world.depth")
def depth(ctx, path: str, n: int | None = None) -> dict:
    """Engine of every character at chapter n (card values plus later `engine.*` changes)."""
    st, n = _story_at(ctx, path, n)
    rows = [_engine_row(e) for e in _chars(st)]
    rows.sort(key=lambda r: (not r["major"], r["name"].lower()))
    major = [r for r in rows if r["major"]]
    return {"n": n, "keys": [{"key": k, "label": ENGINE_LABELS.get(k, k), "verb": v} for k, v in ENGINE_KEYS.items()],
            "rows": rows, "lacking": [{"id": r["id"], "name": r["name"], "missing": r["missing"]}
                                      for r in major if r["missing"]],
            "major": len(major), "complete": sum(1 for r in major if not r["missing"])}


@action("world.cardinfo")
def cardinfo(ctx, path: str) -> dict:
    """What the entity card hook needs, independent of the slider: engine from the cards and portrait thumbnails."""
    st = ctx.story(path)
    book = ctx.book(path)
    cards = book.entities()
    base = {}
    for eid, c in cards.items():
        eng = c.get("engine") or {}
        if isinstance(eng, dict):
            base[eid] = {k: str(v) for k, v in eng.items() if k in ENGINE_KEYS and str(v or "").strip()}
    return {"engine": base, "portraits": _thumbs(book), "major": [e["id"] for e in _chars(st) if "major" in e["tags"]]}


# ---- 37 relationships over time -------------------------------------------------------------------------------------
def _pair_key(a, b):
    return tuple(sorted((a, b)))


@action("world.relations")
def relations(ctx, path: str, n: int | None = None, a: str | None = None, b: str | None = None) -> dict:
    st, n = _story_at(ctx, path, n)
    chars = {e["id"]: e for e in _chars(st)}
    shared: Counter = Counter()
    for c in st.chapters.values():
        pres = sorted({p for p in c["present"] if p in chars})
        for i, x in enumerate(pres):
            for y in pres[i + 1:]:
                shared[(x, y)] += 1
    bonds: Counter = Counter()
    for bd in st.bonds:
        if bd["a"] in chars and bd["b"] in chars and bd["a"] != bd["b"]:
            bonds[_pair_key(bd["a"], bd["b"])] += 1
    rel_last: dict = {}
    for e in chars.values():
        for other, lst in e["relationships"].items():
            if other in chars and lst:
                k = _pair_key(e["id"], other)
                if k not in rel_last or lst[-1]["ch"] >= rel_last[k]["ch"]:
                    rel_last[k] = lst[-1]
    keys = set(shared) | set(bonds) | set(rel_last)
    pairs = [{"a": k[0], "b": k[1], "shared": shared.get(k, 0), "bonds": bonds.get(k, 0),
              "now": _val(rel_last[k]["value"]) if k in rel_last else None} for k in keys]
    pairs.sort(key=lambda p: (-(p["shared"] + 3 * p["bonds"] + (5 if p["now"] else 0)), p["a"], p["b"]))
    out = {"n": n, "people": sorted((_short(e) for e in chars.values()), key=lambda x: x["name"].lower()),
           "pairs": pairs[:60], "pair_total": len(pairs), "detail": None}
    if a and b:
        if a not in chars or b not in chars or a == b:
            return {**out, "detail": {"error": "Pick two different characters."}}
        ea, eb = chars[a], chars[b]
        k = _pair_key(a, b)
        rels = [r for r in ea["relationships"].get(b, []) if r["ch"] <= n]
        seen, rel_list = set(), []
        for r in rels:
            sig = (r["ch"], str(r["value"]), r["note"], r["a"])
            if sig in seen:
                continue
            seen.add(sig)
            rel_list.append({"ch": r["ch"], "value": _val(r["value"]), "note": r["note"], "a": r["a"], "b": r["b"]})
        bl = [{"ch": x["ch"], "kind": x["kind"], "text": x["text"], "a": x["a"], "b": x["b"]}
              for x in st.bonds if _pair_key(x["a"], x["b"]) == k]
        chs = []
        both = []
        for c in sorted(st.chapters):
            pres = set(st.chapters[c]["present"])
            ina, inb = a in pres, b in pres
            chs.append([c, (1 if ina else 0) | (2 if inb else 0)])
            if ina and inb:
                both.append(c)
        out["detail"] = {"a": _short(ea), "b": _short(eb), "relationships": rel_list, "bonds": bl, "shared": both,
                         "chapters": chs,
                         "titles": {c: st.chapters[c]["title"] for c in both[:200]}}
    return out


# ---- 38 screen time ------------------------------------------------------------------------------------------------
@action("world.screen")
def screen(ctx, path: str, n: int | None = None, top: int = 24) -> dict:
    st, n = _story_at(ctx, path, n)
    top = max(3, min(int(top or 24), 60))
    chars = _chars(st)
    done = [c for c in sorted(st.chapters) if c <= n]
    total = len(done)
    if not total or not chars:
        return {"n": n, "empty": True, "total": total, "rows": [], "cols": [], "cells": [], "vanished": [],
                "dominant": []}
    size = max(1, -(-total // 60))                       # at most 60 columns
    buckets = [done[i:i + size] for i in range(0, total, size)]
    cols = [str(b[0]) if len(b) == 1 else f"{b[0]}-{b[-1]}" for b in buckets]
    stats = []
    for e in chars:
        ap = [c for c in e["appearances"] if c <= n]
        stats.append((len(ap), e, ap))
    stats.sort(key=lambda t: (-t[0], t[1]["name"].lower()))
    shown = [t for t in stats if t[0]][:top]
    cells, rows = [], []
    for cnt, e, ap in shown:
        s = set(ap)
        cells.append([sum(1 for c in b if c in s) for b in buckets])
        rows.append({"id": e["id"], "name": e["name"], "chapters": cnt, "share": round(cnt / total, 3),
                     "first": ap[0], "last": ap[-1], "gap": n - ap[-1],
                     "pov": len([c for c in e["pov"] if c <= n]),
                     "mentions": len([c for c in e["mentions"] if c <= n]), "dead": Story.is_dead(e)})
    limit = max(8, round(total * 0.15))
    vanished = [{"id": r["id"], "name": r["name"], "last": r["last"], "gap": r["gap"], "chapters": r["chapters"]}
                for cnt, e, ap in stats if cnt >= 3
                for r in [{"id": e["id"], "name": e["name"], "last": ap[-1], "gap": n - ap[-1], "chapters": cnt}]
                if r["gap"] >= limit and not Story.is_dead(e)]
    vanished.sort(key=lambda r: -r["gap"])
    dom = [r for r in rows if r["share"] >= 0.5][:5]
    return {"n": n, "empty": False, "total": total, "size": size, "cols": cols, "rows": rows, "cells": cells,
            "vanished": vanished[:30], "vanish_after": limit, "dominant": dom,
            "hidden": max(0, len([t for t in stats if t[0]]) - len(shown))}


# ---- 39 voice check ------------------------------------------------------------------------------------------------
VERBS = ("said|says|asked|asks|replied|replies|answered|answers|whispered|whispers|shouted|shouts|muttered|mutters|"
         "called|cried|snapped|added|told|murmured|growled|sighed|laughed|yelled|demanded|warned|insisted|"
         "continued|explained|offered|suggested|admitted|agreed|breathed|barked|hissed|stammered|spoke|began|"
         "declared|announced|protested|questioned|retorted|responded|remarked|observed|noted|exclaimed|urged|"
         "pleaded|begged|thought|chuckled|scoffed|sneered|cut in|interrupted")
QUOTE_RX = re.compile(r"“([^”\n]+)”|\"([^\"\n]+)\"")
SPEECH_END = re.compile(r"[.!?,…—\-–;:]['’]?$")
CONTRACTION = re.compile(r"\b(?:\w+n't|\w+'(?:ll|re|ve|d|m)|(?:it|that|there|he|she|here|what|who|let|how|where)'s)\b",
                         re.I)
WORD = re.compile(r"[A-Za-z][A-Za-z'’-]*")
STOP = set("""a about after again all also am an and any are as at be because been before being but by can could did do
does done down for from get got had has have he her here hers him his how i if in into is it its just me more my no not
now of off on one only or other our out over said she so some than that the their them then there these they this those
to too up us was we were what when where which who why will with would yes you your youre dont im ill ive cant wont
thats its let lets like go going know see say just still one two""".split())
def _speaker_rx(ni: NameIndex, only: set[str]):
    names = sorted((nm for nm, ids in ni.map.items() if ids & only), key=len, reverse=True)
    if not names:
        return None
    alt = "|".join(re.escape(x) for x in names)
    name = rf"(?<![\w])(?P<name>{alt})(?![\w])"
    adv = r"(?:\w+ly\s+|\w+\s+)?"
    lead = r"^[\s,.\-\u2013\u2014]*"
    after_a = re.compile(rf"{lead}{name}\s+{adv}(?:{VERBS})\b", re.I)
    after_b = re.compile(rf"{lead}(?:{VERBS})\s+{name}", re.I)
    before = re.compile(rf"{name}\s+{adv}(?:{VERBS})[\s,:\-\u2013\u2014]*$", re.I)
    return after_a, after_b, before


def _extract(text: str, ni: NameIndex, only: set[str], rxs) -> list[dict]:
    """Spoken lines of one chapter: {text, who: id|None, how}. A speaker is named only from a tag right next to the
    quote ("..." Lin Feng said / Lin Feng said, "...") or the same speaker continuing across a tag. Pronoun tags and
    bare quotes stay unattributed."""
    out = []
    after_rx, after_rx2, before_rx = rxs if rxs else (None, None, None)
    for para in text.split("\n"):
        ms = list(QUOTE_RX.finditer(para))
        prev_who, prev_by_after = None, False
        for i, m in enumerate(ms):
            line = (m.group(1) or m.group(2) or "").strip()
            if not line or not SPEECH_END.search(line):
                prev_who, prev_by_after = None, False
                continue                       # a quoted term or title, not speech
            before_txt = para[(ms[i - 1].end() if i else 0):m.start()]
            after_txt = para[m.end():(ms[i + 1].start() if i + 1 < len(ms) else len(para))]
            who, how = None, "none"
            if after_rx:
                bm = before_rx.search(before_txt[-90:])
                if bm:
                    ids = ni.map.get(bm.group("name").lower(), set()) & only
                    if len(ids) == 1:
                        who, how = next(iter(ids)), "tag before"
                if who is None:
                    am = after_rx.match(after_txt[:90]) or after_rx2.match(after_txt[:90])
                    if am:
                        nm = am.groupdict().get("name")
                        ids = ni.map.get((nm or "").lower(), set()) & only
                        if len(ids) == 1:
                            who, how = next(iter(ids)), "tag after"
                if who is None and prev_who and prev_by_after and i and re.search(r"[,:.]\s*$", before_txt) \
                        and re.match(r"^[\s,.]*\w", before_txt):
                    who, how = prev_who, "continues"
            prev_who, prev_by_after = who, how in ("tag after", "continues")
            out.append({"text": line, "who": who, "how": how})
    return out


_VOICE_CACHE: dict = {}


def _chapter_lines(ctx, path, book, ni, only, sig) -> tuple[dict[int, list], dict[int, str]]:
    """Spoken lines per chapter, cached per chapter file (size and mtime) and per cast, and {n: why} for chapters that
    were hard to read."""
    cache = _VOICE_CACHE.setdefault(str(path), {})
    if cache.get("sig") != sig:
        cache.clear()
        cache["sig"] = sig
    per = cache.setdefault("per", {})
    rxs = _speaker_rx(ni, only)
    files = book.chapter_files()
    res, bad = {}, {}
    for n, p in files.items():
        try:
            stt = p.stat()
            stamp = (stt.st_mtime_ns, stt.st_size)
        except OSError as exc:
            log_unless_gone("voices", exc)
            continue
        hit = per.get(n)
        if hit is None or hit[0] != stamp:
            body, _, why = loose_chapter(book, n)
            if body is None:
                bad[n] = why
                continue
            hit = (stamp, _extract(body, ni, only, rxs), why)
            per[n] = hit
        res[n] = hit[1]
        if hit[2]:
            bad[n] = hit[2]
    return res, bad


def _measure(lines: list[dict]) -> dict:
    words = [w.lower().replace("’", "'") for ln in lines for w in WORD.findall(ln["text"])]
    nw = len(words)
    lens = [len(WORD.findall(ln["text"])) for ln in lines]
    cont = sum(len(CONTRACTION.findall(ln["text"].replace("’", "'"))) for ln in lines)
    q = sum(1 for ln in lines if ln["text"].rstrip("\"'’ ").endswith("?"))
    ex = sum(1 for ln in lines if ln["text"].rstrip("\"'’ ").endswith("!"))
    cnt = Counter(w.strip("'-") for w in words if len(w.strip("'-")) >= 3 and w.strip("'-") not in STOP)
    fav = [[w, c] for w, c in cnt.most_common(40) if c >= 2][:8]
    return {"lines": len(lines), "words": nw, "avg": round(nw / len(lines), 1) if lines else 0,
            "longest": max(lens, default=0), "contractions": round(100 * cont / nw, 1) if nw else 0,
            "questions": round(100 * q / len(lines)) if lines else 0,
            "exclaims": round(100 * ex / len(lines)) if lines else 0, "fav": fav}


@action("world.voices")
def voices(ctx, path: str, n: int | None = None, ids: list | None = None, per: int = 3) -> dict:
    st, n = _story_at(ctx, path, n)
    book = ctx.book(path)
    chars = _chars(st)
    only = {e["id"] for e in chars}
    if not only:
        return {"n": n, "empty": "No characters yet.", "rows": [], "unattributed": {"count": 0, "samples": []}}
    ni = NameIndex({e["id"]: e for e in chars})
    sig = hashlib.sha1("|".join(sorted(f"{k}:{v}" for k, v in ni.map.items() for v in sorted(v))).encode(
        "utf-8", "replace")).hexdigest()
    by_ch, bad = _chapter_lines(ctx, path, book, ni, only, sig)
    note = bad_note({c: w for c, w in bad.items() if c <= n})
    mine: dict[str, list] = {}
    un_count, un_samples, total = 0, [], 0
    how_n: Counter = Counter()
    for c in sorted(by_ch):
        if c > n:
            break
        for ln in by_ch[c]:
            total += 1
            how_n[ln["how"]] += 1
            if ln["who"]:
                mine.setdefault(ln["who"], []).append({**ln, "ch": c})
            else:
                un_count += 1
                if len(un_samples) < 6:
                    un_samples.append({"ch": c, "text": ln["text"][:140]})
    per = max(1, min(int(per or 3), 8))
    rows = []
    for e in chars:
        lines = mine.get(e["id"], [])
        if not lines:
            continue
        m = _measure(lines)
        pick = [x for x in lines if len(WORD.findall(x["text"])) >= 4][:per] or lines[:per]
        rows.append({"id": e["id"], "name": e["name"], **m,
                     "samples": [{"ch": x["ch"], "text": x["text"][:160]} for x in pick]})
    rows.sort(key=lambda r: (-r["lines"], r["name"].lower()))
    if ids:
        want = {str(i) for i in ids}
        rows = [r for r in rows if r["id"] in want]
    return {"n": n, "empty": None if total else "No quoted speech found in the chapters up to here.",
            "rows": rows, "total": total, "attributed": total - un_count, "how": dict(how_n),
            "unattributed": {"count": un_count, "share": round(100 * un_count / total) if total else 0,
                             "samples": un_samples},
            "note": note,
            "rule": (note + " " if note else "") +
                    "A line counts for a character only when a tag next to it names them (\"...\" Lin Feng said, or "
                    "Lin Feng said, \"...\"), or they carry on across a tag. 'He said', 'she said' and bare "
                    "quotes are not guessed."}


# ---- 40 world map --------------------------------------------------------------------------------------------------
def _places(st: Story) -> list[dict]:
    return [e for e in st.entities.values() if e["type"] == "place"]


def _read_map(book) -> dict:
    d = store.read(store.book_file(book, "map"), {})
    if not isinstance(d, dict):
        d = {}
    pl = d.get("places") if isinstance(d.get("places"), dict) else {}
    clean = {}
    for k, v in pl.items():
        if isinstance(v, dict) and all(isinstance(v.get(c), (int, float)) for c in ("x", "y")):
            clean[str(k)] = {"x": min(1.0, max(0.0, float(v["x"]))), "y": min(1.0, max(0.0, float(v["y"])))}
    img = d.get("image") if isinstance(d.get("image"), str) else None
    if img and not re.fullmatch(r"map\.(?:png|jpg)", img):  # only the names map_image writes: never a path elsewhere
        img = None
    return {"image": img, "aspect": d.get("aspect") if isinstance(d.get("aspect"), (int, float)) else None,
            "places": clean}


def _data_uri(p: Path) -> str | None:
    try:
        raw = store.check(p).read_bytes()
    except FileNotFoundError:
        return None
    except (OSError, ValueError) as exc:
        _log(f"_data_uri, {p.name}: {exc}")
        return None
    mime = "image/jpeg" if raw[:3] == b"\xff\xd8\xff" else "image/png"
    return f"data:{mime};base64," + base64.b64encode(raw).decode("ascii")


@action("world.map_get")
def map_get(ctx, path: str, n: int | None = None, who: str | None = None) -> dict:
    st, n = _story_at(ctx, path, n)
    book = ctx.book(path)
    mp = _read_map(book)
    places = _places(st)
    pids = {e["id"] for e in places}
    placed = {k: v for k, v in mp["places"].items() if k in pids}
    chars = _chars(st)
    here: dict[str, list] = {}
    elsewhere = []
    for e in chars:
        loc = e["fields"].get("location")
        if loc is None or str(loc).strip() == "":
            continue
        item = {"id": e["id"], "name": e["name"], "dead": Story.is_dead(e)}
        if loc in pids:
            here.setdefault(loc, []).append(item)
        else:
            elsewhere.append({**item, "where": str(loc)})
    journeys = []
    for e in chars:
        if who and e["id"] != who:
            continue
        prev = e["initial"].get("location")
        for h in e["history"]:
            if h["field"] != "location":
                continue
            frm, to = h["old"] if h["old"] is not None else prev, h["new"]
            prev = to
            if frm in pids and to in pids and frm != to:
                journeys.append({"who": e["id"], "name": e["name"], "from": frm, "to": to, "ch": h["ch"]})
    journeys.sort(key=lambda j: j["ch"])
    img = None
    if mp["image"]:
        img = _data_uri(Path(book.path) / "app" / "media" / mp["image"])
    return {"n": n, "image": img, "aspect": mp["aspect"] or 1.6, "has_image": bool(img),
            "places": [{"id": e["id"], "name": e["name"], "first": e["first"], "placed": e["id"] in placed,
                        **(placed.get(e["id"]) or {})} for e in places],
            "here": here, "elsewhere": elsewhere, "journeys": journeys[-300:], "journey_total": len(journeys),
            "people": [_short(e) for e in chars]}


@action("world.map_place")
def map_place(ctx, path: str, id: str, x: float | None = None, y: float | None = None) -> dict:
    """Put a place on the map at (x, y) as fractions of the canvas, or take it off when x and y are empty."""
    st = ctx.story(path)
    book = ctx.book(path)
    if id not in {e["id"] for e in _places(st)}:
        raise ValueError("that is not a place in this book")
    if (x is None) != (y is None):
        raise ValueError("give both x and y, or neither")
    if x is not None:
        if not (is_number(x) and is_number(y)) or not (0 <= x <= 1 and 0 <= y <= 1):
            raise ValueError("x and y are between 0 and 1")

    def apply(cur):
        cur = cur if isinstance(cur, dict) else {}
        pl = cur.get("places") if isinstance(cur.get("places"), dict) else {}
        if x is None:
            pl.pop(id, None)
        else:
            pl[id] = {"x": round(float(x), 4), "y": round(float(y), 4)}
        cur["places"] = pl
        return cur
    store.update(store.book_file(book, "map"), apply, {})
    return {"ok": True}


def _decode(data) -> bytes:
    if not isinstance(data, str) or not data:
        raise ValueError("no picture was sent")
    if data.startswith("data:"):
        data = data.split(",", 1)[-1]
    if len(data) > MAX_UPLOAD * 4 // 3 + 16:
        raise ValueError("That file is over 12 MB.")
    try:
        raw = base64.b64decode(data, validate=False)
    except (binascii.Error, ValueError):
        raise ValueError("The picture could not be read.")
    if len(raw) > MAX_UPLOAD:
        raise ValueError("That file is over 12 MB.")
    return raw


def _open_image(raw: bytes):
    """A checked Pillow image: a real picture of an allowed type and sane size."""
    from PIL import Image
    Image.MAX_IMAGE_PIXELS = MAX_PIXELS
    try:
        probe = Image.open(io.BytesIO(raw))
        fmt = probe.format
        probe.verify()
        if fmt not in ALLOWED_FORMATS:
            raise ValueError("Use a PNG, JPEG, GIF, WebP or BMP picture.")
        im = Image.open(io.BytesIO(raw))
        if im.width * im.height > MAX_PIXELS:
            raise ValueError("That picture is too large (over 40 megapixels).")
        im.load()
        try:  # phone photos: turn them the way the camera was held
            from PIL import ImageOps
            im = ImageOps.exif_transpose(im)
        except Exception as exc:
            _log(f"_open_image, turning the picture: {exc}")
    except ValueError:
        raise
    except Exception:                                   # corrupt, truncated, or not a picture at all
        raise ValueError("That file is not a picture the app can read.")
    return im


def _flat(im, alpha: bool):
    mode = "RGBA" if alpha else "RGB"
    if im.mode in ("P", "LA", "PA") or (im.mode == "P" and "transparency" in im.info):
        im = im.convert("RGBA")
    if alpha:
        return im.convert("RGBA")
    if im.mode in ("RGBA", "LA"):
        from PIL import Image
        bg = Image.new("RGB", im.size, (255, 255, 255))
        bg.paste(im.convert("RGBA"), mask=im.convert("RGBA").split()[-1])
        return bg
    return im.convert(mode)


def _media(book) -> Path:
    return store.check(Path(book.path) / "app" / "media" / "x").parent


@action("world.map_image")
def map_image(ctx, path: str, data: str | None = None, clear: bool = False) -> dict:
    """Use a picture as the map backdrop (re-encoded, at most 2000 px a side), or go back to the blank canvas."""
    book = ctx.book(path)
    mf = store.book_file(book, "map")
    old = _read_map(book).get("image")
    media = _media(book)
    if clear or not data:
        def drop(cur):
            cur = cur if isinstance(cur, dict) else {}
            cur["image"] = None
            cur["aspect"] = None
            return cur
        store.update(mf, drop, {})
        if old:
            try:
                store.check(media / old).unlink()
            except OSError as exc:
                log_unless_gone("map_image", exc)
        return {"ok": True, "image": None}
    im = _open_image(_decode(data))
    from PIL import Image
    alpha = im.mode in ("RGBA", "LA", "PA") or "transparency" in im.info
    im = _flat(im, alpha)
    im.thumbnail((MAP_SIDE, MAP_SIDE), Image.LANCZOS)
    name = "map.png" if alpha else "map.jpg"
    buf = io.BytesIO()
    if alpha:
        im.save(buf, "PNG", optimize=True)
    else:
        im.save(buf, "JPEG", quality=88, optimize=True)
    media.mkdir(parents=True, exist_ok=True)
    if (media / name).is_file():  # replacing a picture of the same name: keep the old one in version history
        from . import history
        history.save(media / name, None, "map picture replaced")
    store.write_bytes(media / name, buf.getvalue())

    def setimg(cur):
        cur = cur if isinstance(cur, dict) else {}
        cur["image"] = name
        cur["aspect"] = round(im.width / im.height, 4)
        return cur
    store.update(mf, setimg, {})  # point map.json at the new picture first, then remove the old one
    if old and old != name:
        try:
            store.check(media / old).unlink()
        except OSError as exc:
            log_unless_gone("map_image", exc)
    return {"ok": True, "image": name, "width": im.width, "height": im.height}


# ---- 41 power tracker -----------------------------------------------------------------------------------------------
KINDS = [("level", "Levels and ranks", r"realm|level|rank|stage|tier|cultivation|grade|class|power|rating|\blv\b"),
         ("money", "Money", r"stone|gold|coin|money|cash|silver|copper|currency|credit|wealth|fund|fortune|crystal|"
                            r"dollar|yuan|points?\b"),
         ("skill", "Skills", r"skill|technique|spell|ability|abilities|talent|move|art$|arts$|style"),
         ("item", "Items", r"item|weapon|sword|inventory|equip|artifact|gear|armou?r|relic|treasure|pill|tool")]
SKIP_FIELDS = {"status", "location", "alive", "name"}


def _kind(field: str, values) -> str | None:
    f = field.lower()
    for k, _label, rx in KINDS:
        if re.search(rx, f):
            return k
    if any(is_number(v) for v in values):
        return "number"
    return None


@action("world.power")
def power(ctx, path: str, n: int | None = None) -> dict:
    st, n = _story_at(ctx, path, n)
    reads = [{"kind": k, "label": label, "words": rx.replace("\\b", "").replace("?", "").replace("\\", "").split("|")}
             for k, label, rx in KINDS]
    series = []
    for e in st.entities.values():
        if e["type"] == "unknown" or e["id"] == READER:
            continue
        fields: dict[str, list] = {}
        for k, v in e["initial"].items():
            if k not in SKIP_FIELDS:
                fields.setdefault(k, []).append({"ch": 0, "value": _val(v), "note": "start"})
        for h in e["history"]:
            f = h["field"]
            if f in SKIP_FIELDS or f.startswith("engine."):
                continue
            fields.setdefault(f, [])
            if not fields[f] and h["old"] is not None:
                fields[f].append({"ch": 0, "value": _val(h["old"]), "note": "start"})
            fields[f].append({"ch": h["ch"], "value": _val(h["new"]), "note": h["note"]})
        for f, pts in fields.items():
            kind = _kind(f, [p["value"] for p in pts])
            if kind is None:
                continue
            nums = all(is_number(p["value"]) or p["value"] is None for p in pts)
            cur = pts[-1]["value"] if pts else None
            series.append({"id": e["id"], "name": e["name"], "type": e["type"], "field": f, "kind": kind,
                           "numeric": nums, "current": cur, "changes": len(pts) - (1 if pts[0]["ch"] == 0 else 0),
                           "points": pts[:300]})
    series.sort(key=lambda s: ([k for k, *_ in KINDS].index(s["kind"]) if s["kind"] in [k for k, *_ in KINDS] else 9,
                               s["name"].lower(), s["field"]))
    system = any(s["kind"] in ("level", "money", "skill", "item") for s in series)
    return {"n": n, "system": system, "reads": reads, "series": series[:600], "total": len(series),
            "kinds": [{"kind": k, "label": label} for k, label, _ in KINDS] + [{"kind": "number", "label": "Other numbers"}]}


# ---- 42 portraits ----------------------------------------------------------------------------------------------------
_THUMBS: dict = {}


def _pfile(book) -> Path:
    return store.book_file(book, "portraits")


def _pname(eid: str) -> str:
    return "portrait-" + hashlib.sha1(eid.encode("utf-8")).hexdigest()[:12] + ".png"


def _thumbs(book) -> dict:
    d = store.read(_pfile(book), {})
    out = {}
    if not isinstance(d, dict):
        return out
    media = _media(book)
    for eid, rec in d.items():
        name = rec.get("file") if isinstance(rec, dict) else None
        if not name or not re.match(r"^portrait-[0-9a-f]{12}\.png$", name):
            continue
        p = media / name
        try:
            key = (str(p), p.stat().st_mtime_ns)
        except OSError as exc:
            log_unless_gone("_thumbs", exc)
            continue
        uri = _THUMBS.get(key)
        if uri is None:
            try:
                from PIL import Image
                with Image.open(p) as im:  # closed at once: Windows can't replace or remove an open file
                    im.thumbnail((THUMB_SIDE, THUMB_SIDE), Image.LANCZOS)
                    buf = io.BytesIO()
                    im.save(buf, "PNG", optimize=True)
                uri = "data:image/png;base64," + base64.b64encode(buf.getvalue()).decode("ascii")
            except Exception as exc:
                _log(f"_thumbs, {name}: {exc}")
                continue
            if len(_THUMBS) > 400:
                _THUMBS.clear()
            _THUMBS[key] = uri
        out[eid] = uri
    return out


@action("world.portraits")
def portraits(ctx, path: str) -> dict:
    st = ctx.story(path)
    book = ctx.book(path)
    th = _thumbs(book)
    rows = [{"id": e["id"], "name": e["name"], "type": e["type"], "image": th.get(e["id"]), "tags": e["tags"]}
            for e in st.entities.values() if e["type"] in ("character", "faction", "place", "item")
            and e["id"] != READER]
    rows.sort(key=lambda r: (r["type"] != "character", r["name"].lower()))
    return {"rows": rows, "have": len(th), "max_mb": MAX_UPLOAD // (1024 * 1024)}


@action("world.portrait_set")
def portrait_set(ctx, path: str, id: str, data: str) -> dict:
    """Save a picture for an entity: checked with Pillow, cropped square, 512 px, re-encoded as PNG in app/media/."""
    st = ctx.story(path)
    book = ctx.book(path)
    if id not in st.entities or st.entities[id]["type"] == "unknown":
        raise ValueError("that character has no card")
    im = _flat(_open_image(_decode(data)), True)
    from PIL import Image
    w, h = im.size
    s = min(w, h)
    im = im.crop(((w - s) // 2, (h - s) // 2, (w - s) // 2 + s, (h - s) // 2 + s))
    if s > PORTRAIT_SIDE:
        im = im.resize((PORTRAIT_SIDE, PORTRAIT_SIDE), Image.LANCZOS)
    buf = io.BytesIO()
    im.save(buf, "PNG", optimize=True)
    media = _media(book)
    media.mkdir(parents=True, exist_ok=True)
    name = _pname(id)
    if (media / name).is_file():  # the old picture stays in version history
        from . import history
        history.save(media / name, None, "portrait replaced")
    store.write_bytes(media / name, buf.getvalue())

    def apply(cur):
        cur = cur if isinstance(cur, dict) else {}
        cur[id] = {"file": name, "at": time.strftime("%Y-%m-%d %H:%M")}
        return cur
    store.update(_pfile(book), apply, {})
    return {"ok": True, "image": _thumbs(book).get(id)}


@action("world.portrait_clear")
def portrait_clear(ctx, path: str, id: str) -> dict:
    book = ctx.book(path)
    media = _media(book)

    def apply(cur):
        cur = cur if isinstance(cur, dict) else {}
        cur.pop(id, None)
        return cur
    store.update(_pfile(book), apply, {})
    try:
        if (media / _pname(id)).is_file():
            from . import history
            history.save(media / _pname(id), None, "portrait removed")
        store.check(media / _pname(id)).unlink()
    except OSError as exc:
        log_unless_gone("portrait_clear", exc)
    return {"ok": True}


# ---- 43 name generator -----------------------------------------------------------------------------------------------
STYLES = {
    "eastern": {"label": "Eastern fantasy",
                "first": "Lin Feng Mei Wei Chen Zhao Yun Xue Hao Jian Qing Long Shan Bai Tian Ming Rui Yu Ling Han Jin Lan "
                         "Shu Xiao Zhen Bo Hua Kai Ren".split(),
                "last": "Li Wang Zhang Liu Chen Yang Huang Zhou Wu Xu Sun Ma Zhu Hu Guo He Gao Luo Song Tang Han Feng".split(),
                "shape": "{last} {a}{b}|{last} {a}|{a}{b}|Elder {last}"},
    "elvish": {"label": "Elvish and old",
               "onset": "Ael Thal Sil Ner Ily Fae Ara Eli Lor Mir Syl Quen Vael Ith Elen Ori".split(),
               "mid": "an ar el ia or yn ith ae il en".split(),
               "end": "wen riel dor las wyn thir iel ion ael ys".split(),
               "shape": "{o}{m}{e}|{o}{e}|{o}{m}{m}{e}"},
    "medieval": {"label": "Medieval Western",
                 "onset": "Al Ed Gar Os Wil Ber Cuth Hugh Rad Thor Wulf Ger Ans Bald Leof Dun Ced".split(),
                 "end": "ric ward win mund bert helm ulf ard wick gar red stan hild burga wyn".split(),
                 "shape": "{o}{e}|{o}{e}|{o}{e}son"},
    "harsh": {"label": "Harsh and stony",
              "onset": "Gr Dor Kr Thr Brak Zug Rok Mog Drak Gor Skar Bur Hrod Ulg Vak".split(),
              "mid": "u o a og ar ak ug".split(),
              "end": "k gash nar dak mok rim gul zog bar thak".split(),
              "shape": "{o}{m}{e}|{o}{m}{e}|{o}{e}"},
    "japanese": {"label": "Japanese style",
                 "syl": "ka ri shi to mi na yo ha ki su ta ke ro sa ma ren yu a i ko ji".split(),
                 "last": "Sato Tanaka Mori Hayashi Kuroda Fujita Aoki Kimura Ishida Nakano Takeda Sakai".split(),
                 "shape": "{last} {s}{s}|{last} {s}{s}{s}|{s}{s}{s}"},
    "place": {"label": "Places",
              "pre": "Raven Ash Stone Iron Silver Grey Red Black Frost Storm Oak Thorn Mist Gold Dawn Hollow".split(),
              "suf": "moor ford haven gate hold fall reach wick mere crest watch field peak".split(),
              "shape": "{p}{u}|{p}{u}|The {p} {w}"},
}
PLACE_WORDS = "Gate Bridge Spire Throne Market Hall Keep Grove".split()


def _build(style: str, rng: random.Random) -> str:
    s = STYLES[style]
    shape = rng.choice(s["shape"].split("|"))
    pick = lambda k: rng.choice(s[k])  # noqa: E731
    if style == "eastern":
        out = shape.format(last=pick("last"), a=pick("first"), b=pick("first").lower())
    elif style == "japanese":
        out = shape.format(last=pick("last"), s="{s}").replace("{s}", "\0")
        parts = out.split("\0")
        out = parts[0] + "".join(pick("syl") + (parts[i + 1] if i + 1 < len(parts) else "") for i in range(len(parts) - 1))
        out = " ".join(w.capitalize() if w.islower() else w for w in out.split(" "))
    elif style == "place":
        out = shape.format(p=pick("pre"), u=pick("suf"), w=rng.choice(PLACE_WORDS))
    else:
        out = shape.format(o=pick("onset"), m=pick("mid") if "mid" in s else "", e=pick("end"))
    return out[:1].upper() + out[1:]


def _check(story: Story, ni: NameIndex, name: str) -> list[dict]:
    """Problems with a candidate name: [{kind, id, name}] for same, near-miss and shared-word matches."""
    out = [{"kind": k, "id": i, "name": nm} for k, i, nm in name_matches(story, name)]
    if BANNED_RE.search(name.title()):
        out.insert(0, {"kind": "banned", "id": "", "name": "your list of banned names"})
    if not out and ni.known(name):
        out.append({"kind": "same", "id": sorted(ni.map[name.lower()])[0], "name": name})
    first = name.split()[0].lower() if name.split() else ""
    if first and len(first) >= 3:                       # same first name as someone already there
        for e in story.entities.values():
            for nm in [e["name"], *e["aliases"]]:
                parts = nm.lower().split()
                if parts and parts[0] == first and not any(o["id"] == e["id"] for o in out):
                    out.append({"kind": "same first name", "id": e["id"], "name": nm})
    return out


@action("world.names")
def names(ctx, path: str, style: str = "eastern", count: int = 12, seed: int | None = None) -> dict:
    if style not in STYLES:
        raise ValueError("style is one of: " + ", ".join(STYLES))
    count = max(1, min(int(count or 12), 40))
    st = ctx.story(path)
    ni = NameIndex(st.entities)
    rng = random.Random(seed if seed is not None else time.time_ns())
    good, seen, skipped = [], set(), []
    for _ in range(count * 40):
        nm = _build(style, rng)
        if nm.lower() in seen:
            continue
        seen.add(nm.lower())
        probs = _check(st, ni, nm)
        hard = [p for p in probs if p["kind"] in ("same", "near", "banned")]
        if hard:
            if len(skipped) < 6:
                skipped.append({"name": nm, "problems": probs})
            continue
        good.append({"name": nm, "problems": probs, "clear": not probs})
        if len(good) >= count:
            break
    return {"style": style, "styles": [{"id": k, "label": v["label"]} for k, v in STYLES.items()],
            "names": good, "skipped": skipped, "checked": len(seen)}


@action("world.name_check")
def name_check(ctx, path: str, name: str) -> dict:
    name = str(name or "").strip()
    if len(name) < 2 or len(name) > 80:
        raise ValueError("type a name of 2 to 80 characters")
    st = ctx.story(path)
    ni = NameIndex(st.entities)
    probs = _check(st, ni, name)
    return {"name": name, "problems": probs,
            "clear": not probs}
