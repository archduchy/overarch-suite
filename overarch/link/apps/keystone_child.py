"Runs in Keystone's own Python, next to Keystone's own reading code (tools/novelkit), and answers one question about one book."
import difflib
import json
import math
import re
import sys
import time
from collections import Counter, defaultdict
from pathlib import Path

PAGE = 14_000
BREAK = "scene break"


class Bad(Exception):
    pass


# ---- reading -------------------------------------------------------------------------------------------------------------
class Shelf:
    """One book, read once: chapters as numbered paragraphs and scenes, and the story as its fact files tell it."""

    def __init__(self, folder: str):
        from novelkit.book import Book
        self.book = Book(Path(folder))
        self.numbers = self.book.chapter_numbers()
        self._body, self._story = {}, {}

    def chapter(self, n: int) -> dict:
        if n not in self.numbers:
            raise Bad(f"Chapter {n} is not written. Written: {spans(self.numbers) or 'none'}.")
        if n not in self._body:
            from novelkit.features.reading import _chapter
            c = _chapter(self.book, n)
            c["paras"] = paragraphs(c["body"])
            c["scenes"] = scenes(c["paras"])
            self._body[n] = c
        return self._body[n]

    def story(self, at=None):
        if at not in self._story:
            from novelkit.model import Story
            self._story[at] = Story(self.book, at)
        return self._story[at]

    def person(self, query: str, story) -> dict:
        ids = story.find(query)
        if not ids:
            raise Bad(f"Nobody and nothing is called “{query}” here. `entity` and `who` show the names.")
        if len(ids) > 1:
            raise Bad(f"“{query}” could be: {', '.join(ids[:12])}. Use one of these ids.")
        return story.entities[ids[0]]

    def between(self, chapters) -> list[int]:
        if not chapters:
            return self.numbers
        lo, dash, hi = chapters.partition("-")
        a = int(lo) if lo else 0
        b = int(hi) if hi else 10 ** 6 if dash else a
        out = [n for n in self.numbers if a <= n <= b]
        if not out:
            raise Bad(f"No chapter is written in {chapters}. Written: {spans(self.numbers) or 'none'}.")
        return out

    def quote(self, n, text: str, ids=(), story=None) -> dict:
        """The place in chapter n that a note is about: {ch, par, quote, sure}."""
        if n not in self.numbers:
            return {"ch": n, "par": None, "quote": "", "sure": False}
        from novelkit.features.canon import find_passage
        c, ents = self.chapter(n), (story or self.story()).entities
        r = find_passage(c["body"], text, [names(ents[i]) for i in ids if i in ents])
        if r["kind"] == "none":
            return {"ch": n, "par": None, "quote": "", "sure": False}
        p = next((p for p in reversed(c["paras"]) if p["at"] <= r["at"]), None)
        return {"ch": n, "par": p["n"] if p else None, "quote": cut(r["para"], 260), "sure": r["kind"] == "exact"}


def paragraphs(body: str) -> list[dict]:
    """Every block that isn't blank gets a number, scene breaks and boxes too: the way Keystone's audit counts."""
    from novelkit.audit import SCENE_BREAK
    out, at, n = [], 0, 0
    for block in re.split(r"(\n\s*\n)", body):
        if block.strip():
            n += 1
            one = [x for x in block.split("\n") if x.strip()]
            out.append({"n": n, "at": at, "text": block.strip(), "break": len(one) == 1 and bool(SCENE_BREAK.match(one[0]))})
        at += len(block)
    return out


def scenes(paras: list[dict]) -> list[dict]:
    out, cur = [], []
    for p in [*paras, {"break": True}]:
        if not p["break"]:
            cur.append(p)
        elif cur:
            out.append({"scene": len(out) + 1, "from": cur[0]["n"], "to": cur[-1]["n"], "paras": cur, "words": sum(count(x["text"]) for x in cur)})
            cur = []
    return out


def names(e: dict) -> list[str]:
    return [str(x) for x in [e["name"], *e["aliases"]] if str(x).strip()]


def named(e: dict):
    """A pattern for any of its names as whole words, longest first."""
    ns = sorted({x for x in names(e) if len(x) > 1}, key=len, reverse=True)
    return re.compile(r"(?<!\w)(?:" + "|".join(re.escape(x) for x in ns) + r")(?!\w)") if ns else re.compile(r"(?!)")


def count(t: str) -> int:
    return len(re.findall(r"\w+(?:['’]\w+)*", t))


def cut(t, most: int) -> str:
    t = " ".join(str(t).split())
    return t if len(t) <= most else t[:most - 1].rsplit(" ", 1)[0] + "…"


def spans(ns: list[int]) -> str:
    out = []
    for n in ns:
        if out and n == out[-1][1] + 1:
            out[-1][1] = n
        else:
            out.append([n, n])
    return ", ".join(str(a) if a == b else f"{a}-{b}" for a, b in out)


def place(q: dict) -> str:
    where = f"ch {q['ch']}" + (f" ¶{q['par']}" if q.get("par") else "")
    if not q["quote"]:
        return f"{where}: (no line found; read the chapter)"
    return f"{where}{'' if q.get('sure') else ', probably'}: “{q['quote']}”"


def pages(items: list, page: int, per: int) -> tuple[list, str]:
    most = max(1, math.ceil(len(items) / per))
    if page > most:
        raise Bad(f"There are only {most} pages.")
    return items[(page - 1) * per:page * per], f"Page {page} of {most}; the next one with page {page + 1}." if page < most else ""


# ---- a chapter ------------------------------------------------------------------------------------------------------------
def chapter(s: Shelf, a: dict) -> dict:
    n = a["chapter"]
    c = s.chapter(n)
    head = f"Chapter {n}" + (f": {c['title']}" if c["title"] else "")
    if a.get("scene") or a.get("paragraphs"):
        return passage(s, a, c, head)
    st = s.story(n)
    f = st.chapters.get(n) or {}
    who = lambda ids: ", ".join(st.entities[i]["name"] if i in st.entities else i for i in ids)
    out = [f"{head}. {sum(x['words'] for x in c['scenes'])} words, {len(c['scenes'])} scene{'s' * (len(c['scenes']) != 1)}."]
    if f:
        facts = [("Seen by", who([f["pov"]] if f["pov"] else [])), ("Where", who([f["location"]] if isinstance(f["location"], str) else [])),
                 ("When", str(f["date"] or "")), ("Present", who(f["present"])), ("Mentioned", who(f["mentioned"]))]
        out += [f"{k}: {v}." for k, v in facts if v]
        if f["flashback"]:
            out.append("It is a flashback.")
        if f["summary"]:
            out.append(f"Summary: {cut(f['summary'], 900)}")
    else:
        out.append("There is no fact file for this chapter, so who is there and what changes is not noted.")
    moved = [f"{e['name']}: {h['field']} {h['old'] if h['old'] is not None else '(nothing)'} → {h['new']}" for e in st.entities.values()
             for h in e["history"] if h["ch"] == n]
    threads = [f"{t.get('title') or t['id']} ({w})" for t in st.threads.values() for w in
               (["opened"] if t["planted"] == n else []) + (["touched"] if any(x["ch"] == n for x in t["touches"]) and t["planted"] != n else [])
               + (["closed"] if any(_ch(x) == n for x in [t.get("closed") or {}]) else [])]
    events = [f"{x['event']}" for x in st.timeline if x["ch"] == n]
    learnt = [f"“{cut(x['text'], 90)}” is new" for x in st.secrets.values() if x["created"] == n] + [
        f"{who([w])} learns “{cut(x['text'], 90)}”" for x in st.secrets.values() for w, k in x["known_by"].items() if k == n and x["created"] != n]
    for title, xs in (("Changes", moved), ("Threads", threads), ("Events", events), ("Secrets", learnt)):
        if xs:
            out.append(f"{title}: {'; '.join(cut(x, 160) for x in xs[:14])}{f'; and {len(xs) - 14} more' if len(xs) > 14 else ''}.")
    out.append("Scenes:")
    rows = []
    for x in c["scenes"]:
        here = [e["name"] for e in st.entities.values() if e["type"] == "character" and any(named(e).search(p["text"]) for p in x["paras"])]
        rows.append({"scene": x["scene"], "from": x["from"], "to": x["to"], "words": x["words"], "named": here})
        out.append(f"{x['scene']}. ¶{x['from']}-{x['to']}, {x['words']} words; {', '.join(here[:8]) or 'nobody named'}. “{cut(x['paras'][0]['text'], 110)}”")
    out.append(f'Read one with {{"book": "{s.book.path.name}", "chapter": {n}, "scene": 1}} or "paragraphs": "1-20".')
    return {"text": "\n".join(out), "data": {"chapter": n, "title": c["title"], "scenes": rows}}


def _ch(x) -> int:
    return x.get("ch") if isinstance(x, dict) else x


def passage(s: Shelf, a: dict, c: dict, head: str) -> dict:
    if a.get("scene"):
        if a["scene"] > len(c["scenes"]):
            raise Bad(f"This chapter has {len(c['scenes'])} scene{'s' * (len(c['scenes']) != 1)}.")
        x = c["scenes"][a["scene"] - 1]
        lo, hi, head = x["from"], x["to"], f"{head}, scene {a['scene']}"
    else:
        lo, dash, hi = a["paragraphs"].partition("-")
        lo = int(lo or 1)
        hi = int(hi) if hi else c["paras"][-1]["n"] if dash else lo
    got = [p for p in c["paras"] if lo <= p["n"] <= hi]
    if not got:
        raise Bad(f"The chapter has the paragraphs 1 to {c['paras'][-1]['n'] if c['paras'] else 0}.")
    out, size, nxt = [], 0, None
    for p in got:
        t = f"¶{p['n']} {p['text']}"
        if out and size + len(t) > PAGE:
            nxt = p["n"]
            break
        out.append(t if len(t) <= 4 * PAGE else t[:4 * PAGE] + "… (cut)")
        size += len(t)
    end = f"\n\nGoes on: \"paragraphs\": \"{nxt}-{hi}\"." if nxt else ""
    return {"text": f"{head}, ¶{got[0]['n']}-{(nxt or got[-1]['n'] + 1) - 1} of {c['paras'][-1]['n']}\n\n" + "\n\n".join(out) + end, "data": {"next": nxt}}


# ---- contradictions ----------------------------------------------------------------------------------------------------------
COLOUR = "black|brown|blue|green|grey|gray|hazel|amber|golden|gold|silver|red|violet|purple|white|blond|blonde|auburn|copper|dark|pale"
SAME = {"gray": "grey", "gold": "golden", "blonde": "blond"}
LOOKS = re.compile(rf"\b({COLOUR})(?:[ -]\w+)?[ -](eyes|hair)\b|\b(eyes|hair) (?:was|were|is|are) (?:\w+ )?({COLOUR})\b", re.I)
AGE = re.compile(r"\b(\d{1,3}|(?:twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety)(?:-(?:one|two|three|four|five|six|seven|eight|nine))?|ten|eleven|twelve|"
                 r"(?:thir|four|fif|six|seven|eigh|nine)teen)[ -]years?[ -]old\b", re.I)
SAID = r"(?:said|asked|replied|whispered|shouted|muttered|laughed|nodded|smiled|answered|called|snapped|sighed)"
FIXED = re.compile(r"eye|hair|height|birth|parent|father|mother|sibling|brother|sister|species|race|gender|blood|scar|hand", re.I)


def check_contradictions(s: Shelf, a: dict) -> dict:
    """Two places that don't agree, each with its line. From the fact files, and from a few things that can be read off the text."""
    st = s.story()
    ns = set(s.between(a.get("chapters")))
    only = s.person(a["who"], st)["id"] if a.get("who") else None
    out = []

    def add(kind, about, says, first, second, ids=()):
        if only and only not in ids:
            return
        if (first or {}).get("ch") in ns or (second or {}).get("ch") in ns:
            out.append({"kind": kind, "about": about, "says": says, "places": [x for x in (first, second) if x]})

    for i in st.issues:
        both = _issue(s, st, i)
        if both:
            add(*both)
    cast = [e for e in st.entities.values() if e["type"] == "character"]
    for e in cast:                                             # things of a person that don't change by themselves
        for h in e["history"]:
            if FIXED.search(h["field"]) and h["old"] not in (None, "") and str(h["old"]).lower() != str(h["new"]).lower() and not h.get("note"):
                before = [x for x in e["history"] if x["field"] == h["field"] and x["ch"] < h["ch"]]
                b = before[-1]["ch"] if before else e["first"]
                add("changed without a reason", e["name"], f"{h['field']}: {h['old']}, then {h['new']}", s.quote(b, f"{e['name']} {h['field']} {h['old']}", [e["id"]]),
                    s.quote(h["ch"], f"{e['name']} {h['field']} {h['new']}", [e["id"]]), [e["id"]])
    spot = {}
    for x in st.timeline:                                      # two places on one day
        if x.get("day") is None or not x.get("where") or (st.chapters.get(x["ch"]) or {}).get("flashback"):
            continue
        for w in x.get("who") or []:
            old = spot.setdefault((w, x["day"]), x)
            if old["where"] != x["where"] and old["ch"] != x["ch"]:
                nm = lambda i: st.entities[i]["name"] if i in st.entities else i
                add("two places on one day", nm(w), f"day {x['day']}: {nm(old['where'])} and {nm(x['where'])}; fine if there was time to travel",
                    s.quote(old["ch"], str(old["event"]), [w]), s.quote(x["ch"], str(x["event"]), [w]), [w])
    _from_text(s, st, cast, ns if a.get("text", True) else set(), add)
    for q in st.quotes:                                        # a noted line that the chapter no longer has
        if q["ch"] in ns and q["ch"] in s.numbers and _flat(q["text"]) not in _flat(s.chapter(q["ch"])["body"]):
            p = s.quote(q["ch"], q["text"], [q["who"]] if q["who"] else [])
            if not p["sure"]:
                add("noted line is not in the chapter", st.entities[q["who"]]["name"] if q["who"] in st.entities else "a line", f"the facts quote “{cut(q['text'], 160)}”", p, None, [q["who"]])
    seen, rows = set(), []
    for x in sorted(out, key=lambda x: x["places"][-1]["ch"]):
        k = (x["kind"], x["about"], x["says"])
        if k not in seen:
            seen.add(k)
            rows.append(x)
    here, more = pages(rows, a.get("page", 1), 15)
    lines = [f"{n}. {x['kind']}: {x['about']}. {x['says']}.\n   " + "\n   ".join(place(p) for p in x["places"])
             for n, x in enumerate(here, 1 + 15 * (a.get("page", 1) - 1))]
    top = f"{len(rows)} place{'s' * (len(rows) != 1)} to look at" if rows else "Nothing found that disagrees"
    none = [n for n in sorted(ns) if n not in st.chapters]
    end = ["These are candidates: read both places before you call one a mistake. Checked are the noted facts, and in the text only eye and hair "
           "colour, ages and people who speak after their death."]
    if none:
        end.append(f"No fact file for chapter {spans(none)}: there only the text was checked.")
    return {"text": "\n".join([top + ".", *lines, *end, *([more] if more else [])]), "data": {"found": rows}}


def _flat(t: str) -> str:
    from novelkit.features.canon import _norm
    return re.sub(r"[*_]", "", _norm(t))


def _issue(s: Shelf, st, i):
    """An issue of Keystone's own fact check as (kind, about, says, first place, second place, ids), or None: not about the story."""
    e, t, x = st.entities.get(i.ref), st.threads.get(i.ref), st.secrets.get(i.ref)
    if i.code == "time-backward":
        best = max((c for c in st.chapters.values() if c["n"] < i.ch and c["day"] is not None and not c["flashback"]), key=lambda c: c["day"], default=None)
        say = lambda c: s.quote(c["n"], f"{c['date'] or ''} {c['summary'][:200]}", c["present"][:2])
        return ("time runs backwards", f"chapter {i.ch}", i.msg.split(";")[0], say(best) if best else None, say(st.chapters[i.ch]), st.chapters[i.ch]["present"])
    if i.code == "dead-present" and e:
        return ("dead but there", e["name"], i.msg.split(";")[0], s.quote(e["died"], f"{e['name']} died dead killed", [e["id"]]) if e["died"] else None,
                _speaks(s, i.ch, e) or s.quote(i.ch, e["name"], [e["id"]]), [e["id"]])
    if i.code == "new-not-new" and e:
        return ("introduced twice", e["name"], f"new in ch {i.ch}, but there since ch {e['first']}", _speaks(s, e["first"], e), _speaks(s, i.ch, e), [e["id"]])
    if i.code in ("thread-after-close", "thread-closed-twice") and t:
        c = t.get("closed") or {}
        return ("goes on after its end", t.get("title") or t["id"], i.msg, s.quote(_ch(c), str(c.get("outcome") or c.get("note") or t.get("title") or ""), t.get("about") or []),
                s.quote(i.ch, " ".join(str(y.get("note") or "") for y in t["touches"] if y["ch"] == i.ch) or str(t.get("title") or ""), t.get("about") or []), t.get("about") or [])
    if i.code == "secret-relearned" and e:
        k = re.search(r"learns '([^']+)' again \(already knew since ch (\d+)", i.msg)
        x = st.secrets.get(k.group(1)) if k else None
        if x:
            return ("learns it twice", e["name"], f"“{cut(x['text'], 120)}”", s.quote(int(k.group(2)), x["text"], [e["id"]]), s.quote(i.ch, x["text"], [e["id"]]), [e["id"], *x["about"]])
    if i.code in ("secret-twice", "secret-revealed-twice") and x:
        return ("comes out twice", f"“{cut(x['text'], 90)}”", i.msg, s.quote(x["created"] if i.code == "secret-twice" else x["public"], x["text"], x["about"]),
                s.quote(i.ch, x["text"], x["about"]), x["about"])
    return None


def _speaks(s: Shelf, n, e: dict):
    """The first line of chapter n that names somebody; one where they say or do something comes first."""
    if n not in s.numbers:
        return {"ch": n, "par": None, "quote": "", "sure": False}
    pat, hit = named(e), None
    for p in s.chapter(n)["paras"]:
        m = pat.search(p["text"])
        if m:
            hit = hit or p
            if re.search(pat.pattern + rf"\s+{SAID}\b|\b{SAID}\s+" + pat.pattern, p["text"]):
                hit = p
                break
    return {"ch": n, "par": hit["n"], "quote": cut(hit["text"], 260), "sure": True} if hit else {"ch": n, "par": None, "quote": "", "sure": False}


def _from_text(s, st, cast, ns, add):
    """Eye and hair colour and age as the text gives them, counted only where one person can be meant."""
    if not ns:
        return
    pats = [(e, named(e)) for e in cast]
    seen = defaultdict(list)
    for n in s.numbers:
        flash = (st.chapters.get(n) or {}).get("flashback")
        for p in s.chapter(n)["paras"]:
            before = set()                                     # who the paragraph has named so far, for "her eyes"
            for line in re.split(r"(?<=[.!?…])[\"”']?\s+", p["text"]):
                who = [e for e, q in pats if q.search(line)]
                before |= {e["id"] for e in who}
                finds = [(m.group(2) or m.group(3), m.group(1) or m.group(4)) for m in LOOKS.finditer(line)] + [("age", m.group(1)) for m in AGE.finditer(line)]
                if not finds:
                    continue
                if not who and len(before) == 1 and re.search(r"\b(?:his|her|he|she|their|they)\b", line, re.I):
                    who = [st.entities[next(iter(before))]]
                if len(who) != 1:
                    continue
                for what, v in finds:
                    if what != "age" or not flash:
                        seen[(who[0]["id"], what.lower())].append((n, SAME.get(v.lower(), v.lower()), {"ch": n, "par": p["n"], "quote": cut(line, 260), "sure": True}))
        for e, q in pats:
            if e["died"] and n > e["died"] and not flash and e["id"] not in (st.chapters.get(n) or {}).get("present", []) and st.is_dead(e):
                for p in s.chapter(n)["paras"]:
                    if re.search(q.pattern + rf"\s+{SAID}\b", p["text"]):
                        add("speaks after their death", e["name"], f"died in ch {e['died']}; a memory or a mention is fine", s.quote(e["died"], f"{e['name']} died dead killed", [e["id"]]),
                            {"ch": n, "par": p["n"], "quote": cut(p["text"], 260), "sure": True}, [e["id"]])
                        break
    for (eid, what), xs in seen.items():
        first = xs[0]
        for x in xs[1:]:
            if x[1] == first[1] or {x[1], first[1]} & {"dark", "pale"}:
                continue
            say = f"{what}: {first[1]}, then {x[1]}" + ("; fine if that much time went by" if what == "age" else "")
            add("described differently", st.entities[eid]["name"], say, first[2], x[2], [eid])


# ---- who knows what ------------------------------------------------------------------------------------------------------------
def knows(s: Shelf, a: dict) -> dict:
    st = s.story(a.get("at"))
    nm = lambda i: st.entities[i]["name"] if i in st.entities else i
    now = f"as of chapter {a['at']}" if a.get("at") is not None else "as of the newest chapter"
    secrets = list(st.secrets.values())
    if a.get("secret"):
        q = a["secret"].lower()
        secrets = [x for x in secrets if x["id"].lower() == q] or [x for x in secrets if q in x["id"].lower() or q in x["text"].lower()]
        if not secrets:
            raise Bad(f"No secret like “{a['secret']}” {now}. There are: {', '.join(st.secrets) or 'none'}.")
    out, rows = [], []
    if a.get("who"):
        e = s.person(a["who"], st)
        can = [(x, x["known_by"].get(e["id"])) for x in secrets]
        yes = [(x, k or x["public"], k is None) for x, k in can if k is not None or x["public"] is not None]
        no = [x for x, k in can if k is None and x["public"] is None]
        out.append(f"{e['name']} {now} knows {len(yes)} of {len(secrets)} noted secrets.")
        for x, k, pub in sorted(yes, key=lambda y: y[1]):
            q = s.quote(k, x["text"], [e["id"], *x["about"]], st)
            rows.append({"secret": x["id"], "knows": True, "since": k, "public": pub, "place": q})
            out.append(f"- knows {x['id']}, since ch {k}{' (it became public)' if pub else ''}: {cut(x['text'], 160)}\n  {place(q)}")
        for x in no:
            rows.append({"secret": x["id"], "knows": False, "others": sorted(x["known_by"])})
            out.append(f"- does NOT know {x['id']}{' (it is about them)' if e['id'] in x['about'] else ''}: {cut(x['text'], 160)} Known to: {', '.join(nm(w) for w in x['known_by']) or 'nobody'}.")
        there = [n for n in e["appearances"]]
        out.append(f"On the page in chapter {spans(there) or '(none)'}. What was said and done there {e['name']} can know too; it isn't noted as a secret.")
        told = [q for q in st.quotes if q.get("to") == e["id"]][-5:]
        out += [f"Told by {nm(q['who'])} in ch {q['ch']}: “{cut(q['text'], 160)}”" for q in told]
    else:
        out.append(f"{len(secrets)} secret{'s' * (len(secrets) != 1)} {now}.")
        for x in secrets[:30]:
            who = [f"{nm(w)} (ch {k})" for w, k in sorted(x["known_by"].items(), key=lambda y: y[1])]
            q = s.quote(x["created"], x["text"], x["about"], st)
            rows.append({"secret": x["id"], "known_by": x["known_by"], "public": x["public"], "reader": x["reader"], "place": q})
            out.append(f"- {x['id']}: {cut(x['text'], 200)}\n  Known to: {', '.join(who) or 'nobody'}. {'Public since ch ' + str(x['public']) if x['public'] is not None else 'Not public'}. "
                       f"Reader: {x['reader'] or 'not noted'}.\n  {place(q)}")
        if len(secrets) > 30:
            out.append(f"and {len(secrets) - 30} more; ask for one with `secret` or for one person with `who`.")
    out.append("This comes from the fact files. If a chapter has none, what is learned there is missing.")
    return {"text": "\n".join(out), "data": {"secrets": rows}}


# ---- style -----------------------------------------------------------------------------------------------------------------------
def style(s: Shelf, a: dict) -> dict:
    from novelkit import audit
    cfg = audit.load_settings(s.book)
    if not a.get("text") and not a.get("chapter"):
        p = s.book.path / "style.md"
        rules = p.read_text(encoding="utf-8-sig", errors="replace").strip() if p.is_file() else ""
        part, more = pages([rules[i:i + PAGE] for i in range(0, len(rules), PAGE)] or [""], a.get("page", 1), 1)
        look = {k: s.book.config.get(k) for k in ("genre", "pov", "tense", "words_per_chapter") if s.book.config.get(k)}
        own = f"Allowed words of this book: {', '.join(sorted(cfg['allow']))[:600]}." if cfg["allow"] else ""
        ex = s.book.path / "style" / "exemplars"
        ex = sorted(x.name for x in ex.glob("*.md")) if ex.is_dir() else []
        return {"text": re.sub(r"\n{3,}", "\n\n", "\n".join(x for x in (f"Style of this book. {'; '.join(f'{k}: {v}' for k, v in look.items())}.", "", part[0] or "It has no style.md.", "", own,
                f"Passages in the target voice: style/exemplars/{', '.join(ex)}." if ex else "", more,
                "Check a text against the measurable part of it with `text`, `file` or `chapter`."))), "data": {"limits": cfg["limits"]}}
    if a.get("text"):
        t = audit.Text(a["text"], cfg["quotes"])
        if t.words < 20:
            raise Bad("That is under 20 words of prose; nothing can be measured on it.")
        found, what = audit.check_text(t, cfg, names=audit._canon_name_tokens(s.book)), "Your text"
    else:
        s.chapter(a["chapter"])
        t, found = audit.audit_chapter(s.book, a["chapter"], cfg)
        what = f"Chapter {a['chapter']}"
    num = lambda v: f"{v:g}" if not isinstance(v, float) else f"{round(v, 2):g}"
    bad = [f for f in found if f.flagged]
    out = [f"{what}: {t.words} words, {len(bad)} of {len(found)} measured things are over their limit."]
    for f in bad:
        out.append(f"- {f.label}: {num(f.value)} {f.unit}, limit {num(f.limit)}.{' ' + cut(f.detail, 240) if f.detail else ''}")
        out += [f"    {cut(q, 200)}" for q in f.quotes[:4]]
    banned = sorted({m.group(0) for m in audit.BANNED_RE.finditer(t.prose)})
    if banned:
        out.append(f"- A name the owner banned: {', '.join(banned)}.")
    if t.words < 400:
        out.append("It is short: one hit weighs a lot here, so take rates per 1000 words loosely.")
    out.append("¶ numbers count every block. This measures habits of wording only; point of view, tense and the rules in style.md you have to check by reading.")
    return {"text": "\n".join(out), "data": {"words": t.words, "banned": banned, "over": [{"code": f.code, "label": f.label, "value": f.value, "limit": f.limit, "quotes": f.quotes[:10]} for f in bad]}}


# ---- versions ----------------------------------------------------------------------------------------------------------------------
def versions(s: Shelf, a: dict) -> dict:
    from novelkit.features.reading import _version_text, _versions
    n = a["chapter"]
    vs = _versions(s.book, n)
    vs, left = vs if isinstance(vs, tuple) else (vs, "")  # since Keystone 1.3.2 it also says what could not be read
    if not vs:
        raise Bad(f"There is no version of chapter {n}. Written: {spans(s.numbers) or 'none'}." + (f" {left}" if left else ""))
    ids = [v["id"] for v in vs]
    if not a.get("a") and not a.get("b") and not a.get("compare"):
        return {"text": f"{len(vs)} version{'s' * (len(vs) != 1)} of chapter {n}:\n" + "\n".join(f"- {v['id']}: {v['label']}, {when(v['at'])}" for v in vs[:60])
                + ('\nTwo side by side: {"a": "<older id>", "b": "cur"}.' if len(vs) > 1 else "") + (f"\n{left}" if left else ""), "data": {"versions": vs}}
    b = a.get("b") or "cur"
    one = a.get("a") or next((i for i in ids if i != b), None)
    for v in (one, b):
        if v not in ids:
            raise Bad(f"There is no version “{v}” of chapter {n}. There are: {', '.join(ids[:20])}.")
    old, new = _version_text(s.book, n, one), _version_text(s.book, n, b)
    A, B = paragraphs(old), paragraphs(new)
    rows = []
    for tag, i1, i2, j1, j2 in difflib.SequenceMatcher(None, [p["text"] for p in A], [p["text"] for p in B], autojunk=False).get_opcodes():
        if tag != "equal":
            rows += _pairs(A[i1:i2], B[j1:j2])
    here, more = pages(rows, a.get("page", 1), 12)
    name = {v["id"]: v["label"] for v in vs}
    if left:
        more = f"{more}\n{left}" if more else left
    out = [f"Chapter {n}: A = {one} ({name[one]}), B = {b} ({name[b]}). {count(old)} → {count(new)} words; {len(rows)} paragraph{'s' * (len(rows) != 1)} differ, "
           f"{len(B) - sum(1 for x in rows if x['b'])} are the same."]
    for x in here:
        if x["a"] and x["b"]:
            out.append(f"\nA ¶{x['a']}: {x['old']}\nB ¶{x['b']}: {x['new']}")
        else:
            out.append(f"\n{'only in A ¶' + str(x['a']) if x['a'] else 'only in B ¶' + str(x['b'])}: {cut(x['old'] or x['new'], 1500)}")
    if rows:
        out.append("\n[-gone-] and {+new+} mark the words that changed.")
    return {"text": "\n".join([*out, *([more] if more else [])]), "data": {"a": one, "b": b, "changed": len(rows)}}


def _pairs(xs: list, ys: list) -> list[dict]:
    """Changed paragraphs of both sides, matched to the one they are most like, in reading order."""
    out, j = [], 0
    alike = lambda p, q: difflib.SequenceMatcher(None, p["text"].split(), q["text"].split(), autojunk=False).ratio()
    for p in xs:
        best = max(((alike(p, q), -k) for k, q in enumerate(ys[j:j + 12])), default=(0, 0))
        if best[0] >= 0.35:
            k = j - best[1]
            out += [{"a": None, "b": q["n"], "old": "", "new": q["text"]} for q in ys[j:k]]
            o, w = _marked(p["text"], ys[k]["text"])
            out.append({"a": p["n"], "b": ys[k]["n"], "old": o, "new": w})
            j = k + 1
        else:
            out.append({"a": p["n"], "b": None, "old": p["text"], "new": ""})
    return out + [{"a": None, "b": q["n"], "old": "", "new": q["text"]} for q in ys[j:]]


def _marked(a: str, b: str) -> tuple[str, str]:
    x, y, left, right = a.split(), b.split(), [], []
    for tag, i1, i2, j1, j2 in difflib.SequenceMatcher(None, x, y, autojunk=False).get_opcodes():
        u, v = " ".join(x[i1:i2]), " ".join(y[j1:j2])
        if u:
            left.append(u if tag == "equal" else f"[-{u}-]")
        if v:
            right.append(v if tag == "equal" else "{+" + v + "+}")
    return " ".join(left), " ".join(right)


def when(t) -> str:
    'Details left out.'
    m = re.match(r"(\d{4}-\d\d-\d\d)[T ](\d\d):(\d\d)", str(t or ""))
    if not m:
        return str(t or "")
    h = int(m.group(2))
    return f"{m.group(1)} {h % 12 or 12}:{m.group(3)} {'PM' if h > 11 else 'AM'}"


def _par(s: Shelf, n: int, text: str, at=None):
    """The number of the paragraph that holds this text."""
    c = s.chapter(n)
    if at is None:
        at = c["body"].find(text) if text else -1
    return next((p["n"] for p in reversed(c["paras"]) if p["at"] <= at), None) if at >= 0 else None


def notes(s: Shelf, a: dict) -> dict:
    from novelkit.features.reading import _load_notes, _resolved
    xs = [x for x in _load_notes(s.book) if (not a.get("chapter") or x.get("ch") == a["chapter"]) and (a.get("which", "open") == "all" or x.get("status", "open") == a.get("which", "open"))]
    rows = []
    for x in _resolved(s.book, xs):
        par = _par(s, x["ch"], x.get("now") or "") if x["where"] in ("ok", "moved") else None
        rows.append({"id": x["id"], "chapter": x["ch"], "paragraph": par, "kind": x["kind"], "text": x["text"] or "", "quote": x["quote"] or "", "status": x["status"], "where": x["where"]})
    rows.sort(key=lambda r: (r["chapter"], r["paragraph"] or 10 ** 6))
    here, more = pages(rows, a.get("page", 1), 30)
    odd = {"moved": " (the line has moved)", "changed": " (the line has changed since)", "missing": " (the chapter is gone)"}
    out = [f"{len(rows)} note{'s' * (len(rows) != 1)} of the owner{'' if a.get('which', 'open') == 'all' else ' that ' + ('is' if len(rows) == 1 else 'are') + ' ' + a.get('which', 'open')}."]
    out += [f"- ch {r['chapter']}{' ¶' + str(r['paragraph']) if r['paragraph'] else ''}, {r['kind']}{odd.get(r['where'], '')}: {cut(r['text'], 500) or '(no words)'} | “{cut(r['quote'], 200)}”" for r in here]
    if rows:
        out.append("Notes are the owner's: only they tick one off. Answer one with `suggest`.")
    return {"text": "\n".join([*out, *([more] if more else [])]), "data": {"notes": here}}


SOURCE = "session"
KINDS = {"wording": "Wording", "continuity": "Continuity", "cut": "Cut", "add": "Add", "question": "Question", "note": "Note"}


def suggest(s: Shelf, a: dict) -> dict:
    'Details left out.'
    from novelkit.features import claudeplus, store
    n = a["chapter"]
    c = s.chapter(n)
    finder = claudeplus._Finder(c["body"])
    new, wrong = [], []
    for k, x in enumerate(a["items"], 1):
        if x.get("quote"):
            spot = finder.find(x["quote"])
            if not spot:
                wrong.append(f"{k}: this line is not in chapter {n}: “{cut(x['quote'], 80)}”")
                continue
            quote = " ".join(c["body"][spot[0]:spot[1]].split())[:600]
            par = _par(s, n, "", spot[0])
        else:
            p = next((p for p in c["paras"] if p["n"] == x["paragraph"] and not p["break"]), None)
            if not p:
                wrong.append(f"{k}: chapter {n} has no paragraph {x['paragraph']} (1 to {c['paras'][-1]['n']}, scene breaks don't count as one)")
                continue
            par, quote = p["n"], " ".join(p["text"].split())[:300]
            while quote and not finder.find(quote):
                quote = quote[:-20]
        say = " ".join(x["why"].split())
        if x.get("instead"):
            say = f"Suggested: “{' '.join(x['instead'].split())}” Why: {say}"
        new.append({"quote": quote, "text": say, "kind": f"{KINDS[x.get('kind', 'wording')]}, from {a['by']}"[:60], "par": par})
    if wrong:
        raise Bad("Nothing was put on the list. " + "; ".join(wrong) + ".")
    f = store.book_file(s.book, "findings")
    key = lambda x: (x.get("ch"), claudeplus._key(str(x.get("quote") or ""), str(x.get("text") or "")))
    mine = {key(x): x for x in claudeplus._findings(s.book, True) if x.get("source") == SOURCE}
    keys = [key({"ch": n, **x}) for x in new]
    if len(set(keys)) < len(keys):
        raise Bad("Two of these are about the same line. Put them into one.")
    for k, x in zip(keys, new):
        old = mine.get(k)
        if old and old["state"] != "open":
            word = {"accepted": "accepted", "rejected": "rejected", "done": "ticked off"}[old["state"]]
            raise Bad(f"The owner has already {word} a suggestion for “{cut(x['quote'], 80)}”{': ' + old['reason'] if old.get('reason') else ''}. Theirs stands; nothing was put on the list.")
        if old and not a.get("replace") and old.get("text") != x["text"]:
            raise Bad(f"There is an open suggestion for “{cut(x['quote'], 80)}” ({old.get('kind')}): {cut(old.get('text'), 200)} Give replace: true to put yours in its place.")
    put = [{k: v for k, v in x.items() if k != "par"} for x in new]
    if a.get("dry_run"):
        return {"text": f"Would put {len(put)} on the list of chapter {n}. Nothing was written.", "data": {"suggestions": new}}
    before = [x["id"] for x in claudeplus._findings(s.book, True)]
    for again in range(4):                                     # the app may save the same list in the same moment: look, and add what is missing
        claudeplus._merge(s.book, n, {SOURCE: put}, False)
        time.sleep(0.15)
        now = {key(x): x for x in claudeplus._findings(s.book, True) if x.get("source") == SOURCE}
        if all(k in now and now[k].get("text") == x["text"] for k, x in zip(keys, new)):
            break
    else:
        raise Bad("Keystone was writing its list at the same time and the suggestions did not stay. Try again.")
    lost = set(before) - {x["id"] for x in claudeplus._findings(s.book, True)}
    ids = [now[k]["id"] for k in keys]
    return {"text": f"{len(ids)} suggestion{'s' * (len(ids) != 1)} on Keystone's list of findings for chapter {n}, open: ¶{', ¶'.join(str(x['par']) for x in new)}. The chapter itself is unchanged; the owner "
            "accepts or rejects them in Keystone (Findings)." + (f" {len(lost)} other entries went in the same moment, which was not this tool." if lost else ""), "data": {"ids": ids}}


def suggestions(s: Shelf, a: dict) -> dict:
    from novelkit.features import claudeplus
    which = a.get("which", "all")
    xs = [x for x in claudeplus._findings(s.book, True) if (a.get("all_sources") or x.get("source") == SOURCE) and (not a.get("chapter") or x["ch"] == a["chapter"])
          and (which == "all" or x["state"] == which) and ("ids" not in a or x["id"] in a["ids"])]
    xs.sort(key=lambda x: (x["ch"], x["state"]))
    here, more = pages(xs, a.get("page", 1), 40 if "ids" in a else 30)
    say = {"open": "open", "accepted": "accepted, to fix", "rejected": "rejected", "done": "done"}
    tally = Counter(x["state"] for x in xs)
    out = [f"{len(xs)} on the list" + (": " + ", ".join(f"{v} {say[k]}" for k, v in tally.items()) if xs else "") + "."]
    for x in here:
        out.append(f"- ch {x['ch']}, {say[x['state']]}{': ' + x['reason'] if x.get('reason') else ''} | {x.get('kind') or x.get('source')} | “{cut(x.get('quote'), 140)}” | {cut(x.get('text'), 300)}")
    return {"text": "\n".join([*out, *([more] if more else [])]), "data": {"suggestions": here}}


# ---- finding a scene ----------------------------------------------------------------------------------------------------------------------
NEAR = """fight battle duel clash brawl combat struggle attack strike sword blade
kiss embrace hug love lips tender hold
die death dead kill killed murder corpse grave funeral buried mourn
cry tears weep sob wept grief sorrow sad
angry anger rage fury furious shout yell glare temper
afraid fear scared terror fright dread tremble panic
laugh smile grin joke chuckle happy joy
betray betrayal traitor treason deceive lie lied trick false
secret hidden hide conceal reveal confess confession truth admit
promise oath vow swear swore word pledge
run flee escape chase pursue fled hunt
wound hurt blood bleed injury pain scar heal
king queen throne crown prince princess emperor court
money gold coin coins pay debt silver rich poor price
food eat meal dinner bread hungry supper feast drink wine tavern inn
night dark midnight moon stars evening dusk
morning dawn sunrise early
rain storm thunder lightning wind snow cold winter
fire flame burn burning ash smoke
sea ship boat sail water river lake shore
road journey travel walk ride horse path leave depart
home house room door return
letter message note write read book scroll
child boy girl son daughter baby young
mother father parents brother sister family
friend ally companion trust
magic spell power energy curse enchant
sleep dream wake nightmare bed
argue argument quarrel dispute disagree refuse
teach learn train training master student lesson practice
apologise apologize sorry forgive forgiveness regret guilt
gift present give gave given offer
prison cell chain captive prisoner jail locked cage
wedding marry marriage bride husband wife
sick ill illness fever poison medicine doctor healer
alone lonely silence quiet empty"""


def find_scene(s: Shelf, a: dict) -> dict:
    from novelkit.features.canon import _stem, _words
    st = s.story()
    near = defaultdict(set)
    for row in NEAR.split("\n"):
        g = {_stem(w) for w in row.split()}
        for w in g:
            near[w] |= g
    text, who = a.get("about") or "", []
    for e in st.entities.values():
        if e["type"] != "unknown" and named(e).search(text):
            who.append(e)
            text = named(e).sub(" ", text)
    for w in a.get("who") or []:
        e = s.person(w, st)
        if e not in who:
            who.append(e)
    want = list(dict.fromkeys(_words(text)))
    if not want and not who:
        raise Bad("Say what happens in it or who is there; only small words were left of this.")
    place_ = s.person(a["where"], st) if a.get("where") else None
    rows, seen = [], Counter()
    for n in s.between(a.get("chapters")):
        for x in s.chapter(n)["scenes"]:
            ws = [Counter(_words(p["text"])) for p in x["paras"]]
            alls = sum(ws, Counter())
            hit = {w: (w,) if alls[w] else tuple(sorted(near[w] & set(alls))) for w in want}
            hit = {w: v for w, v in hit.items() if v}
            for w in hit:
                seen[w] += 1
            rows.append((n, x, ws, hit, [e for e in who if any(named(e).search(p["text"]) for p in x["paras"])],
                         bool(place_ and any(named(place_).search(p["text"]) for p in x["paras"]))))
    total, found = len(rows), []
    for n, x, ws, hit, there, at_place in rows:
        if who and not there or place_ and not at_place and not hit:
            continue
        score = sum(math.log(1 + total / seen[w]) * (1 if v == (w,) else 0.45) for w, v in hit.items())
        if want and not hit:
            continue
        score = score * (0.4 + 0.6 * len(hit) / max(1, len(want))) + 1.2 * len(there) / max(1, len(who)) + 0.8 * at_place
        look = {y for v in hit.values() for y in v}
        best = max(range(len(ws)), key=lambda i: (sum(1 for y in look if ws[i][y]) + 0.5 * sum(1 for e in there if named(e).search(x["paras"][i]["text"])), -i))
        found.append({"chapter": n, "scene": x["scene"], "from": x["from"], "to": x["to"], "score": round(score, 2), "paragraph": x["paras"][best]["n"], "line": cut(x["paras"][best]["text"], 240),
                      "words": [w if v == (w,) else f"{w} (related: {', '.join(v[:3])})" for w, v in hit.items()], "who": [e["name"] for e in there]})
    found.sort(key=lambda r: (-r["score"], r["chapter"]))
    top = found[:a.get("most", 8)]
    out = [f"{len(found)} of {total} scenes fit; the {len(top)} likeliest:" if found else f"None of {total} scenes has these words" + (" with these people." if who else ".")]
    for r in top:
        why = "; ".join(x for x in (", ".join(r["words"]), " and ".join(r["who"])) if x)
        out.append(f"- ch {r['chapter']}, scene {r['scene']} (¶{r['from']}-{r['to']}): {why}\n  ¶{r['paragraph']} “{r['line']}”")
    out.append("This matches words, their stems, a small list of related words, and names. It does not understand the text: read the candidates with `chapter`, and try other words if none fits.")
    return {"text": "\n".join(out), "data": {"scenes": top}}


TOOLS = {f.__name__: f for f in (chapter, check_contradictions, knows, style, versions, notes, suggest, suggestions, find_scene)}


def answer(req: dict) -> dict:
    from novelkit.book import BookError
    try:
        return TOOLS[req["tool"]](Shelf(req["book"]), req["args"])
    except Bad as e:
        return {"refused": str(e)}
    except BookError as e:
        return {"refused": f"Keystone can't read this book: {e}"}
    except Exception as e:                                                      # Keystone's own sentence, or what broke
        plain = type(e) is ValueError or type(e).__name__ in ("Damaged", "Stale")
        return {"refused": str(e) if plain else f"{type(e).__name__} while reading the book: {e}"}


if __name__ == "__main__":
    sys.path.insert(0, sys.argv[1])
    sys.stdout.reconfigure(encoding="utf-8")
    print(json.dumps(answer(json.loads(sys.stdin.buffer.read().decode("utf-8"))), ensure_ascii=False, default=str))
