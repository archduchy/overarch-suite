"""Replay the per-chapter fact files into story state at any chapter."""
from __future__ import annotations

import re
from collections import Counter
from dataclasses import dataclass

from .book import Book, as_list

DEAD_STATES = {"dead", "deceased", "destroyed", "killed", "executed"}
# What drives a character (a card's `engine:`; a fact-file change to `engine.<key>` updates it).
ENGINE_KEYS = {"want": "wants", "fear": "fears", "wound": "wound", "false_belief": "wrongly believes",
               "line": "swears never to"}
READER = "reader"  # reserved id: the audience, in `secrets` known_by / learn
READER_STATES = ("hidden", "suspects", "knows")
# A character sheet is a card body with all three of these headings (full list: docs/facts-schema.md).
SHEET_HEADINGS = ("In one line", "Temper", "Voice")


def is_sheet(body: str) -> bool:
    """True when a card body is a full character sheet: it has the headings In one line, Temper and Voice."""
    found = {m.group(1).strip().lower() for m in re.finditer(r"^##[ \t]+(.+?)[ \t]*$", body or "", re.M)}
    return all(h.lower() in found for h in SHEET_HEADINGS)


LEVEL_ORDER = {"error": 0, "warn": 1, "info": 2}


@dataclass
class Issue:
    level: str  # error | warn | info
    code: str
    msg: str
    ch: int | None = None
    ref: str = ""

    @property
    def key(self) -> str:
        return f"{self.code}:{'' if self.ch is None else self.ch}:{self.ref}"

    def line(self) -> str:
        where = f"ch {self.ch}: " if self.ch is not None else ""
        return f"[{self.level}] {self.code}: {where}{self.msg}"

    def as_dict(self) -> dict:
        return {"level": self.level, "code": self.code, "msg": self.msg, "ch": self.ch, "ref": self.ref}


def is_number(v) -> bool:
    return isinstance(v, (int, float)) and not isinstance(v, bool)


def _due(v):
    """Normalise a payoff window to [start|None, end]; 'bad' if unreadable."""
    if v is None:
        return None
    if is_number(v):
        return [None, int(v)]
    if isinstance(v, list) and len(v) == 2 and all(is_number(x) for x in v):
        return [int(v[0]), int(v[1])]
    return "bad"


def fmt_value(v) -> str:
    if isinstance(v, float) and v.is_integer():
        v = int(v)
    return str(v)


class Story:
    """Story state after replaying chapters 1..upto."""

    def __init__(self, book: Book, upto: int | None = None):
        self.book = book
        self.config = book.config
        facts = book.facts()
        self.last_ingested = max(facts) if facts else 0
        self.upto = self.last_ingested if upto is None else upto
        self.entities: dict[str, dict] = {}
        self.threads: dict[str, dict] = {}
        self.secrets: dict[str, dict] = {}
        self.timeline: list[dict] = []
        self.quotes: list[dict] = []
        self.bonds: list[dict] = []
        self.chapters: dict[int, dict] = {}
        self.issues: list[Issue] = []
        self._max_day = None
        for card in book.entities().values():
            self.entities[card["id"]] = self._blank(card)
            if card["id"] == READER:
                self.issue("error", "reserved-id", "the id 'reader' means the audience; give this card another id",
                           ref=READER)
            for k in card.get("engine", {}):
                if k not in ENGINE_KEYS:
                    self.issue("warn", "engine-unknown-key", f"{card['path']}: engine key '{k}' is not one of "
                               f"{', '.join(ENGINE_KEYS)}", ref=card["id"])
        for n, f in facts.items():
            if n > self.upto:
                break
            self._apply(n, f)

    # ---- helpers -----------------------------------------------------------
    @staticmethod
    def _blank(card: dict) -> dict:
        return {
            "id": card["id"], "name": card["name"], "type": card["type"],
            "aliases": list(card.get("aliases", [])), "tags": list(card.get("tags", [])),
            "card": card.get("path"), "body": card.get("body", ""),
            "initial": dict(card.get("initial", {})), "fields": dict(card.get("initial", {})),
            "engine": dict(card.get("engine", {})),
            "history": [], "facts": [], "appearances": [], "mentions": [], "pov": [],
            "first": None, "last": None, "died": None, "relationships": {},
        }

    def issue(self, level, code, msg, ch=None, ref=""):
        self.issues.append(Issue(level, code, msg, ch, ref))

    def _ent(self, eid, n, ctx):
        if not isinstance(eid, str) or not eid.strip():
            self.issue("error", "bad-id", f"{ctx}: an entity id must be a non-empty string, got {eid!r}", n)
            return None
        e = self.entities.get(eid)
        if e is None:
            e = self._blank({"id": eid, "name": eid, "type": "unknown"})
            self.entities[eid] = e
            self.issue("error", "unknown-entity",
                       f"'{eid}' ({ctx}) has no card in canon/; create it with `novel.py new-entity`", n, eid)
        return e

    @staticmethod
    def is_dead(e: dict) -> bool:
        return str(e["fields"].get("status", "")).lower() in DEAD_STATES

    @staticmethod
    def _first(e, n):
        if e["first"] is None or n < e["first"]:
            e["first"] = n

    # ---- replay ------------------------------------------------------------
    def _apply(self, n: int, f: dict):
        if f.get("chapter") is not None and f.get("chapter") != n:
            self.issue("warn", "chapter-mismatch", f"fact file says `chapter: {f.get('chapter')}`", n)
        flash = bool(f.get("flashback"))
        present = [x for x in as_list(f.get("present"))]
        mentioned = [x for x in as_list(f.get("mentioned"))]
        changes = as_list(f.get("changes"))
        status_changed = {c["id"] for c in changes if isinstance(c, dict) and c.get("field") == "status"
                          and isinstance(c.get("id"), str)}

        day = f.get("day")
        if day is not None and not is_number(day):
            self.issue("warn", "bad-day", f"`day` should be a number, got {day!r}", n)
            day = None
        if day is not None and not flash:
            if self._max_day is not None and day < self._max_day:
                self.issue("warn", "time-backward",
                           f"day {fmt_value(day)} is before day {fmt_value(self._max_day)} reached earlier; "
                           "set `flashback: true` if this is on purpose", n)
            self._max_day = day if self._max_day is None else max(self._max_day, day)

        pov = f.get("pov")
        if pov is not None:
            e = self._ent(pov, n, "pov")
            if e is not None:
                e["pov"].append(n)
                if pov not in present:
                    present.append(pov)

        for eid in present:
            e = self._ent(eid, n, "present")
            if e is None:
                continue
            if not flash and eid not in status_changed and self.is_dead(e):
                since = f" since ch {e['died']}" if e["died"] else ""
                self.issue("warn", "dead-present",
                           f"{e['name']} is {e['fields'].get('status')}{since} but is on the page; "
                           "use `flashback: true` or a status change", n, eid)
            if n not in e["appearances"]:
                e["appearances"].append(n)
            self._first(e, n)
            e["last"] = n if e["last"] is None else max(e["last"], n)
        for eid in mentioned:
            e = self._ent(eid, n, "mentioned")
            if e is not None:
                if n not in e["mentions"]:
                    e["mentions"].append(n)
                self._first(e, n)
        for eid in as_list(f.get("new")):
            e = self._ent(eid, n, "new")
            if e is None:
                continue
            if e["first"] is not None and e["first"] < n:
                self.issue("warn", "new-not-new", f"'{eid}' is listed as new but already appeared in ch {e['first']}",
                           n, eid)
            self._first(e, n)

        self.chapters[n] = {
            "n": n, "title": str(f.get("title") or ""), "pov": pov if isinstance(pov, str) else None,
            "date": f.get("date"), "day": day, "location": f.get("location"),
            "summary": str(f.get("summary") or "").strip(), "flashback": flash,
            "present": [p for p in present if isinstance(p, str)],
            "mentioned": [p for p in mentioned if isinstance(p, str)],
        }
        loc = f.get("location")
        if isinstance(loc, str) and loc in self.entities:
            self._first(self.entities[loc], n)

        for c in changes:
            self._change(n, c)
        for item in as_list(f.get("facts")):
            if not (isinstance(item, dict) and item.get("id") and item.get("text")):
                self.issue("error", "bad-fact", f"a fact needs `id` and `text`: {item!r}", n)
                continue
            e = self._ent(item["id"], n, "facts")
            if e is not None:
                e["facts"].append({"ch": n, "text": str(item["text"]), "pin": bool(item.get("pin"))})
        for r in as_list(f.get("relationships")):
            self._relationship(n, r)
        self._threads(n, f.get("threads"))
        self._secrets(n, f.get("secrets"), pov)
        for b in as_list(f.get("bonds")):
            self._bond(n, b)
        for ev in as_list(f.get("timeline")):
            if not (isinstance(ev, dict) and ev.get("event")):
                self.issue("error", "bad-timeline", f"a timeline entry needs `event`: {ev!r}", n)
                continue
            who = [w for w in as_list(ev.get("who")) if self._ent(w, n, "timeline") is not None]
            self.timeline.append({"ch": n, "event": str(ev["event"]), "where": ev.get("where"), "who": who,
                                  "day": ev.get("day", day), "date": ev.get("date", f.get("date"))})
        for q in as_list(f.get("quotes")):
            if not (isinstance(q, dict) and q.get("text")):
                self.issue("error", "bad-quote", f"a quote needs `text`: {q!r}", n)
                continue
            who, to = (q[k] if q.get(k) and self._ent(q[k], n, f"quote {k}") is not None else None
                       for k in ("who", "to"))
            self.quotes.append({"ch": n, "who": who, "to": to, "text": str(q["text"]),
                                "why": q.get("why", "")})

    def _change(self, n, c):
        if not (isinstance(c, dict) and c.get("id") and c.get("field")):
            self.issue("error", "bad-change", f"a change needs `id` and `field`: {c!r}", n)
            return
        e = self._ent(c["id"], n, "change")
        if e is None:
            return
        field = str(c["field"])
        if field == "engine":
            if isinstance(c.get("value"), dict):
                for k, v in c["value"].items():
                    self._change(n, {"id": c["id"], "field": f"engine.{k}", "value": v, "note": c.get("note")})
            else:
                self.issue("error", "bad-change", f"{e['name']}: change one part of the engine, e.g. "
                           "`field: engine.want`", n, c["id"])
            return
        store, key = e["fields"], field
        if field.startswith("engine."):
            store, key = e["engine"], field.split(".", 1)[1]
            if key not in ENGINE_KEYS:
                self.issue("warn", "engine-unknown-key",
                           f"{e['name']}: '{field}' is not one of {', '.join('engine.' + k for k in ENGINE_KEYS)}",
                           n, c["id"])
        old = store.get(key)
        if "delta" in c:
            d = c["delta"]
            if not is_number(d):
                self.issue("error", "bad-delta", f"{e['name']}.{field}: delta must be a number, got {d!r}", n, c["id"])
                return
            if old is None:
                base = 0
                self.issue("info", "delta-unset", f"{e['name']}.{field} had no value; the delta started from 0",
                           n, c["id"])
            elif not is_number(old):
                self.issue("error", "delta-non-number",
                           f"{e['name']}.{field} is {old!r}, so a delta can't be added", n, c["id"])
                return
            else:
                base = old
            new = base + d
        elif "value" in c:
            new = c["value"]
        else:
            self.issue("error", "bad-change", f"{e['name']}.{field}: a change needs `value` or `delta`", n, c["id"])
            return
        if new is None:
            store.pop(key, None)
        else:
            store[key] = new
        e["history"].append({"ch": n, "field": field, "old": old, "new": new, "note": str(c.get("note") or "")})
        if field == "status":
            was_dead = str(old or "").lower() in DEAD_STATES
            now_dead = str(new or "").lower() in DEAD_STATES
            if now_dead and not was_dead:
                e["died"] = n
            elif was_dead and not now_dead:
                e["died"] = None

    def _relationship(self, n, r):
        if not (isinstance(r, dict) and r.get("a") and r.get("b")):
            self.issue("error", "bad-relationship", f"a relationship needs `a` and `b`: {r!r}", n)
            return
        ea, eb = self._ent(r["a"], n, "relationship"), self._ent(r["b"], n, "relationship")
        if ea is None or eb is None:
            return
        entry = {"ch": n, "a": r["a"], "b": r["b"], "value": r.get("value"), "note": str(r.get("note") or "")}
        ea["relationships"].setdefault(r["b"], []).append(entry)
        if r["a"] != r["b"]:
            eb["relationships"].setdefault(r["a"], []).append(entry)

    def _bond(self, n, b):
        if not (isinstance(b, dict) and b.get("a") and b.get("b") and b.get("text")):
            self.issue("error", "bad-bond", f"a bond moment needs `a`, `b` and `text`: {b!r}", n)
            return
        if self._ent(b["a"], n, "bond") is None or self._ent(b["b"], n, "bond") is None:
            return
        self.bonds.append({"ch": n, "a": b["a"], "b": b["b"], "kind": str(b.get("kind") or "moment"),
                           "text": str(b["text"])})

    def _threads(self, n, block):
        if block is None:
            return
        if not isinstance(block, dict):
            self.issue("error", "bad-threads", "`threads` must have open/touch/close lists", n)
            return
        for t in as_list(block.get("open")):
            if not (isinstance(t, dict) and t.get("id")):
                self.issue("error", "bad-thread", f"an opened thread needs `id`: {t!r}", n)
                continue
            tid = str(t["id"])
            prev = self.threads.get(tid)
            if prev is not None:
                if prev["closed"] is None:
                    self.issue("warn", "thread-reopen",
                               f"thread '{tid}' opened again; it has been open since ch {prev['planted']}", n, tid)
                else:
                    self.issue("info", "thread-reopened", f"closed thread '{tid}' reopened", n, tid)
                    prev["closures"][-1]["reopened"] = n
                    prev["closed"] = None
                    prev["touches"].append({"ch": n, "note": "reopened. " + str(t.get("note") or "")})
                continue
            due = _due(t.get("due"))
            if due == "bad":
                self.issue("warn", "bad-due", f"thread '{tid}': `due` should be [start, end] or an end chapter", n, tid)
                due = None
            about = [a for a in as_list(t.get("about")) if self._ent(a, n, f"thread {tid}") is not None]
            self.threads[tid] = {"id": tid, "title": str(t.get("title") or tid), "kind": str(t.get("kind") or "thread"),
                                 "planted": n, "due": due, "note": str(t.get("note") or ""), "about": about,
                                 "touches": [], "closed": None, "closures": []}
        for t in as_list(block.get("touch")):
            tid = t if isinstance(t, str) else (t.get("id") if isinstance(t, dict) else None)
            if not tid:
                self.issue("error", "bad-thread", f"a touched thread needs `id`: {t!r}", n)
                continue
            th = self.threads.get(str(tid))
            if th is None:
                self.issue("error", "thread-unknown", f"touches thread '{tid}', which was never opened", n, str(tid))
                continue
            if th["closed"]:
                self.issue("warn", "thread-after-close", f"touches thread '{tid}', closed in ch {th['closed']['ch']}",
                           n, str(tid))
            note = t.get("note", "") if isinstance(t, dict) else ""
            th["touches"].append({"ch": n, "note": str(note or "")})
        for t in as_list(block.get("close")):
            tid = t if isinstance(t, str) else (t.get("id") if isinstance(t, dict) else None)
            if not tid:
                self.issue("error", "bad-thread", f"a closed thread needs `id`: {t!r}", n)
                continue
            th = self.threads.get(str(tid))
            if th is None:
                self.issue("error", "thread-unknown", f"closes thread '{tid}', which was never opened", n, str(tid))
                continue
            if th["closed"]:
                self.issue("warn", "thread-closed-twice", f"thread '{tid}' already closed in ch {th['closed']['ch']}",
                           n, str(tid))
                continue
            d = t if isinstance(t, dict) else {}
            th["closed"] = {"ch": n, "outcome": str(d.get("outcome") or "paid"), "note": str(d.get("note") or "")}
            th["closures"].append({**th["closed"], "reopened": None})

    def _tell_reader(self, sec, n, state, note=""):
        sec["reader"] = state
        sec["reader_log"].append({"ch": n, "state": state, "note": str(note or "")})

    def _secrets(self, n, block, pov=None):
        if block is None:
            return
        if not isinstance(block, dict):
            self.issue("error", "bad-secrets", "`secrets` must have new/learn/reveal/reader lists", n)
            return
        explicit: set[str] = set()  # secrets whose reader state this chapter sets by hand
        for s in as_list(block.get("new")):
            if not (isinstance(s, dict) and s.get("id") and s.get("text")):
                self.issue("error", "bad-secret", f"a new secret needs `id` and `text`: {s!r}", n)
                continue
            sid = str(s["id"])
            if sid in self.secrets:
                self.issue("warn", "secret-twice", f"secret '{sid}' already created in ch {self.secrets[sid]['created']}",
                           n, sid)
                continue
            known_by = as_list(s.get("known_by"))
            known = {w: n for w in known_by if w != READER and self._ent(w, n, f"secret {sid}") is not None}
            about = [a for a in as_list(s.get("about")) if self._ent(a, n, f"secret {sid}") is not None]
            self.secrets[sid] = {"id": sid, "text": str(s["text"]), "created": n, "known_by": known,
                                 "about": about, "public": None, "log": [], "reader": None, "reader_log": []}
            state = "knows" if READER in known_by else s.get("reader")
            if state is not None:
                if state in READER_STATES:
                    explicit.add(sid)
                    self._tell_reader(self.secrets[sid], n, state)
                else:
                    self.issue("error", "bad-reader-state",
                               f"secret '{sid}': `reader` must be one of {', '.join(READER_STATES)}, got {state!r}",
                               n, sid)
        for s in as_list(block.get("reader")):
            sec = self.secrets.get(str(s.get("id"))) if isinstance(s, dict) else None
            if not isinstance(s, dict) or s.get("state") not in READER_STATES:
                self.issue("error", "bad-reader-state",
                           f"`secrets.reader` needs `id` and `state` ({', '.join(READER_STATES)}): {s!r}", n)
                continue
            if sec is None:
                self.issue("error", "secret-unknown", f"the reader learns of secret '{s.get('id')}', which was never "
                           "created", n, str(s.get("id")))
                continue
            explicit.add(sec["id"])
            self._tell_reader(sec, n, s["state"], s.get("note"))
        for s in as_list(block.get("learn")):
            if not (isinstance(s, dict) and s.get("id") and s.get("who")):
                self.issue("error", "bad-secret", f"`learn` needs `id` and `who`: {s!r}", n)
                continue
            sec = self.secrets.get(str(s["id"]))
            if sec is None:
                self.issue("error", "secret-unknown", f"someone learns secret '{s['id']}', which was never created",
                           n, str(s["id"]))
                continue
            for w in as_list(s["who"]):
                if w == READER:
                    explicit.add(sec["id"])
                    self._tell_reader(sec, n, "knows", s.get("note"))
                    continue
                # Readers learn what the POV character learns, unless the fact file says it was withheld.
                if w == pov and sec["id"] not in explicit and sec["reader"] != "knows":
                    self._tell_reader(sec, n, "knows", "learned with the POV character")
                if self._ent(w, n, f"secret {sec['id']}") is None:
                    continue
                if w in sec["known_by"]:
                    self.issue("info", "secret-relearned",
                               f"{w} learns '{sec['id']}' again (already knew since ch {sec['known_by'][w]})", n, w)
                    continue
                sec["known_by"][w] = n
                sec["log"].append({"ch": n, "who": w, "note": str(s.get("note") or "")})
        for s in as_list(block.get("reveal")):
            sid = s if isinstance(s, str) else (s.get("id") if isinstance(s, dict) else None)
            sec = self.secrets.get(str(sid)) if sid else None
            if sec is None:
                self.issue("error", "secret-unknown", f"reveals secret '{sid}', which was never created", n, str(sid))
                continue
            if sec["reader"] != "knows" and sec["id"] not in explicit:
                self._tell_reader(sec, n, "knows", "revealed")
            if sec["public"] is None:
                sec["public"] = n
            else:
                self.issue("info", "secret-revealed-twice",
                           f"secret '{sec['id']}' was already public since ch {sec['public']}", n, sec["id"])
            note = s.get("note", "") if isinstance(s, dict) else ""
            sec["log"].append({"ch": n, "who": "(public)", "note": "revealed. " + str(note or "")})

    # ---- questions ---------------------------------------------------------
    def last_touch(self, t: dict) -> int:
        return t["touches"][-1]["ch"] if t["touches"] else t["planted"]

    def thread_state(self, t: dict, now: int | None = None) -> str:
        now = self.upto if now is None else now
        if t["closed"]:
            return t["closed"]["outcome"]
        due = t["due"]
        if due and now > due[1]:
            return "overdue"
        if now - self.last_touch(t) > int(self.config["stale_thread_after"]):
            return "stale"
        if due and (due[0] is not None and now >= due[0]):
            return "due"
        if due and due[1] - now <= int(self.config["due_soon_window"]):
            return "due"
        return "open"

    def open_threads(self) -> list[dict]:
        return [t for t in self.threads.values() if not t["closed"]]

    def knows(self, eid: str) -> list[tuple[dict, int | str]]:
        out = []
        for s in self.secrets.values():
            if eid in s["known_by"]:
                out.append((s, s["known_by"][eid]))
            elif s["public"] is not None:
                out.append((s, f"public ch {s['public']}"))
        return out

    def bond_moments(self, a: str, b: str, before: int | None = None) -> list[dict]:
        """Recorded shared moments between two entities, in either order."""
        return [x for x in self.bonds if {x["a"], x["b"]} == {a, b} and (before is None or x["ch"] < before)]

    @staticmethod
    def reader_note(sec: dict) -> str:
        """The newest note on what the reader noticed, as ` (ch 7: ...)`, or nothing."""
        noted = [x for x in sec["reader_log"] if x["note"]]
        return f" (ch {noted[-1]['ch']}: {noted[-1]['note']})" if noted else ""

    def reader_position(self, sec: dict, cast: list[str]) -> str:
        """What a secret does to the reader in a scene with this cast, and how to use it."""
        def names(ids):
            return ", ".join(self.entities[i]["name"] for i in ids if i in self.entities)

        chars = [c for c in cast if c in self.entities and self.entities[c]["type"] == "character"
                 and not self.is_dead(self.entities[c])]
        knows, blind = [c for c in chars if c in sec["known_by"]], [c for c in chars if c not in sec["known_by"]]
        state = sec["reader"]
        if state is None:
            return "not recorded (set it in the fact file: hidden, suspects or knows)"
        if state == "knows":
            return (f"KNOWS → suspense: let the reader watch {names(blind)} act without it" if blind
                    else "KNOWS, and so does this whole cast")
        hint = "SUSPECTS → feed the doubt, don't confirm it" if state == "suspects" else "does NOT know"
        if knows:
            return f"{hint} → mystery: never state it, but leave a fair clue in how {names(knows)} behaves"
        return hint if state == "suspects" else f"{hint} → never state it; any clue must look like something else"

    def current_relationships(self, e: dict) -> list[tuple[str, dict]]:
        return [(other, entries[-1]) for other, entries in e["relationships"].items()]

    def find(self, query: str) -> list[str]:
        """Resolve an id, name or alias (case-insensitive) to entity ids; falls back to substring."""
        q = query.strip().lower()
        if q in self.entities:
            return [q]
        exact, partial = [], []
        for e in self.entities.values():
            names = [e["id"], e["name"], *e["aliases"]]
            lowered = [x.lower() for x in names]
            if q in lowered:
                exact.append(e["id"])
            elif any(q in x for x in lowered):
                partial.append(e["id"])
        return exact or partial


class NameIndex:
    """Finds known entity names and aliases in prose."""

    def __init__(self, entities: dict[str, dict]):
        self.map: dict[str, set[str]] = {}
        for e in entities.values():
            for nm in [e["name"], *e["aliases"]]:
                nm = (nm or "").strip()
                if len(nm) >= 2:
                    self.map.setdefault(nm.lower(), set()).add(e["id"])
        names = sorted(self.map, key=len, reverse=True)
        self.rx = (re.compile(r"(?<![\w])(" + "|".join(re.escape(x) for x in names) + r")(?![\w])", re.I)
                   if names else None)

    def scan(self, text: str) -> Counter:
        found: Counter = Counter()
        if self.rx is None:
            return found
        for m in self.rx.finditer(text):
            for eid in self.map.get(m.group(1).lower(), ()):
                found[eid] += 1
        return found

    def known(self, name: str) -> bool:
        return name.lower() in self.map


def sort_issues(issues: list[Issue]) -> list[Issue]:
    return sorted(issues, key=lambda i: (LEVEL_ORDER.get(i.level, 9), i.ch if i.ch is not None else -1, i.code))
