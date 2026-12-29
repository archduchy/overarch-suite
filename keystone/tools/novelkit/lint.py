"""Whole-book consistency checks."""
from __future__ import annotations

import bisect
import re

from .audit import BANNED_RE
from .book import NO_PAYOFF, Book, as_list
from .metrics import shape
from .model import DEAD_STATES, ENGINE_KEYS, Issue, Story, is_sheet, sort_issues
from .reader import diaries


def _norm(name: str) -> str:
    return re.sub(r"[^a-z0-9]+", " ", name.lower()).strip()


def edit_distance(a: str, b: str, limit: int = 2) -> int:
    """Levenshtein distance, giving up early once it is past `limit`."""
    if abs(len(a) - len(b)) > limit:
        return limit + 1
    prev = list(range(len(b) + 1))
    for i, ca in enumerate(a, 1):
        cur = [i]
        for j, cb in enumerate(b, 1):
            cur.append(min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (ca != cb)))
        if min(cur) > limit:
            return limit + 1
        prev = cur
    return prev[-1]


def _within_one_edit(a: str, b: str) -> bool:
    """edit_distance(a, b, 1) <= 1 in linear time."""
    if len(a) > len(b):
        a, b = b, a
    if len(b) - len(a) > 1:
        return False
    i = 0
    while i < len(a) and a[i] == b[i]:
        i += 1
    if len(a) == len(b):
        return a[i + 1:] == b[i + 1:]
    return a[i:] == b[i + 1:]


def name_matches(story: Story, candidate: str) -> list[tuple[str, str, str]]:
    """Known names that equal, contain or nearly match `candidate`: (kind, entity id, name)."""
    c = _norm(candidate)
    out = []
    if not c:
        return out
    for e in story.entities.values():
        for nm in [e["name"], *e["aliases"]]:
            n = _norm(nm)
            if not n:
                continue
            if n == c:
                out.append(("same", e["id"], nm))
            elif len(c) >= 4 and len(n) >= 4 and edit_distance(n, c) <= (1 if min(len(n), len(c)) < 8 else 2):
                out.append(("near", e["id"], nm))
            elif (set(c.split()) & set(n.split())) and len(c.split()) + len(n.split()) > 2:
                out.append(("shares a word", e["id"], nm))
    return out


def _name_issues(story: Story) -> list[Issue]:
    issues = []
    owners: dict[str, set[str]] = {}
    for e in story.entities.values():
        if e["type"] == "unknown":
            continue
        for nm in {e["name"], *e["aliases"]}:
            n = _norm(nm)
            if BANNED_RE.search(str(nm).title()):
                issues.append(Issue("error", "banned-name", f"'{nm}' ({e['id']}) uses a name the user banned "
                                    "(Kael, Kaelen, Elara, Vale, Vance, Voss): pick another", ref=e["id"]))
            if n:
                owners.setdefault(n, set()).add(e["id"])
    for n, ids in sorted(owners.items()):
        if len(ids) > 1:
            issues.append(Issue("warn", "name-clash", f"'{n}' is a name or alias of {', '.join(sorted(ids))}",
                                ref=n))
    names = sorted(owners)
    # Only names whose lengths differ by at most one can be one edit apart: compare within those length buckets,
    # in the same (sorted name) order as a plain all-pairs loop.
    by_len: dict[int, list[int]] = {}
    for i, a in enumerate(names):
        if len(a) >= 4:
            by_len.setdefault(len(a), []).append(i)
    for i, a in enumerate(names):
        if len(a) < 4:
            continue
        near = []
        for size in (len(a) - 1, len(a), len(a) + 1):
            bucket = by_len.get(size, ())
            near += bucket[bisect.bisect_right(bucket, i):]
        for j in sorted(near):
            b = names[j]
            if owners[a] & owners[b]:
                continue
            if _within_one_edit(a, b):
                issues.append(Issue("info", "name-near",
                                    f"'{a}' ({', '.join(sorted(owners[a]))}) and '{b}' ({', '.join(sorted(owners[b]))}) "
                                    "are one letter apart; readers may mix them up", ref=f"{a}|{b}"))
    return issues


def prep_key(kind: str, key: str) -> str:
    return {"arc": key, "volume": f"vol-{key}", "chunk": f"ch-{key}"}[kind]


def rollups_due(book: Book, last_written: int) -> list[tuple[str, str, list[int]]]:
    """Rollup summaries that should exist by now: (kind, key, [start, end])."""
    due = []
    covered: set[int] = set()
    finished_arcs: set[int] = set()
    for a in book.outline()["arcs"]:
        s, e = a["chapters"]
        if e <= last_written:
            finished_arcs.update(range(s, e + 1))
            if book.summary("arc", a["id"]) is None:
                due.append(("arc", a["id"], [s, e]))
            else:
                covered.update(range(s, e + 1))
    for v in book.outline()["volumes"]:
        rng = v.get("chapters")
        if rng and rng[1] <= last_written:
            if book.summary("volume", v["n"]) is None:
                due.append(("volume", str(v["n"]), rng))
            else:
                covered.update(range(rng[0], rng[1] + 1))
    for s, e in book.chunks():
        covered.update(range(s, e + 1))
    # Long arcs still in progress (or chapters with no arc): ask for a chunk rollup per `chunk_rollup_size`
    # chapters once they are older than the summary window, so briefs never have to drop them.
    size = max(5, int(book.config["chunk_rollup_size"]))
    limit = last_written - int(book.config["summary_window"])
    run: list[int] = []
    run_arc = None
    for c in range(1, limit + 1):
        if c in covered or c in finished_arcs:
            run = []
            continue
        arc = book.arc_for(c)
        arc_id = arc["id"] if arc else None
        if run and (c != run[-1] + 1 or arc_id != run_arc):
            run = []
        run_arc = arc_id
        run.append(c)
        if len(run) == size:
            due.append(("chunk", f"{run[0]:04d}-{run[-1]:04d}", [run[0], run[-1]]))
            run = []
    return due


def _craft_issues(book: Book) -> list[Issue]:
    """Chapter-contract checks on hook and payoff types: what the fact file recorded, else what the plan asked."""
    cfg = book.config
    hook_types = {str(x).lower() for x in as_list(cfg.get("hook_types"))}
    payoff_types = {str(x).lower() for x in as_list(cfg.get("payoff_types"))}
    nums = sorted(set(book.plan()) | set(book.facts()))
    shapes = {n: {k: v.lower() for k, v in shape(book, n).items()} for n in nums}
    out: list[Issue] = []
    written = max(book.chapter_numbers(), default=0)

    def level(n: int) -> str:  # chapters already out can't change: keep their notes quiet
        return "warn" if n >= written else "info"

    for n in nums:
        h, p = shapes[n]["hook_type"], shapes[n]["payoff_type"]
        if h and hook_types and h not in hook_types:
            out.append(Issue("info", "unknown-hook-type", f"hook_type '{h}' is not in book.yaml `hook_types`", n, h))
        if p and payoff_types and p not in payoff_types:
            out.append(Issue("info", "unknown-payoff-type", f"payoff_type '{p}' is not in book.yaml `payoff_types`",
                             n, p))
        prev = shapes.get(n - 1, {}).get("hook_type", "")
        if h and h == prev:
            out.append(Issue(level(n), "hook-repeat", f"ends on the same hook type as ch {n - 1} ('{h}'); rotate them",
                             n, h))
        else:
            recent = [shapes[k]["hook_type"] for k in range(n - 4, n + 1) if k in shapes]
            if h and recent.count(h) >= 3:
                out.append(Issue("info", "hook-overused", f"'{h}' ends {recent.count(h)} of the last 5 chapters",
                                 n, h))
    limit = int(cfg.get("max_chapters_without_payoff", 3))
    run: list[int] = []
    for n in nums + [None]:
        p = shapes[n]["payoff_type"] if n is not None else ""
        if n is not None and p in NO_PAYOFF and (not run or run[-1] == n - 1):
            run.append(n)
            continue
        if len(run) > limit:
            out.append(Issue(level(run[-1]), "payoff-drought", f"ch {run[0]}-{run[-1]}: {len(run)} chapters in a row with no "
                             f"payoff (payoff_type none/setup); readers need something delivered", run[-1]))
        run = [n] if n is not None and p in NO_PAYOFF else []
    for n, plan in book.plan().items():
        if n > written:
            missing = [k for k in ("goal", "payoff_type", "hook_type", "dread") if not plan.get(k)]
            if missing:
                out.append(Issue("info", "plan-no-contract", f"plan has no {', '.join(missing)}", n))
    return out


def _flat(text: str) -> str:
    """Text for exact-quote checks: one kind of quote mark, dash and space."""
    text = re.sub(r"\s*(?:--+|[\u2012-\u2015]|(?<=\s)-(?=\s))\s*", "-", text.replace("\u2026", "..."))
    text = re.sub(r"[\u2018\u2019]", "'", re.sub(r"[\u201c\u201d]", '"', text))
    return re.sub(r"\s+", " ", text).strip().lower()


def _turn_issues(book: Book, n: int, plan: dict, written: int) -> list[Issue]:
    """A big turn needs the obvious ideas thrown out and real planted details under it."""
    out = []
    want = int(book.config["turn_rejected_ideas"])
    have = len([x for x in as_list(plan.get("rejected")) if x])
    if have < want:
        out.append(Issue("warn", "turn-obvious", f"the planned turn lists {have} of {want} `rejected` ideas; write down "
                         "the most predictable versions first and throw them out", n))
    good: set[tuple[int, str]] = set()
    for r in as_list(plan.get("rests_on")):
        ch, quote = (r.get("ch"), r.get("quote")) if isinstance(r, dict) else (None, None)
        flat = _flat(str(quote or ""))
        if not isinstance(ch, int) or len(flat) < 12:  # shorter "quotes" match anywhere
            out.append(Issue("warn", "turn-bad-detail", f"`rests_on` needs `ch` and an exact `quote` of a few words: {r!r}", n))
        elif ch >= n:
            out.append(Issue("warn", "turn-bad-detail", f"`rests_on` points at ch {ch}, which is not before the turn", n))
        elif ch in book.chapter_files():
            if flat in _flat(book.chapter_body(ch)):
                good.add((ch, flat))
            else:
                out.append(Issue("warn", "turn-quote-missing", f"ch {ch} does not contain the planted line "
                                 f"\"{str(quote)[:80]}\"", n))
        elif ch <= written:
            out.append(Issue("warn", "turn-bad-detail", f"`rests_on` points at ch {ch}, which has no file", n))
        else:
            good.add((ch, flat))  # still to be written; checked again once it is
    need = int(book.config["turn_planted_details"])
    if len(good) < need:
        out.append(Issue("warn", "turn-unplanted", f"the planned turn rests on {len(good)} of {need} planted details, so it "
                         "will feel like a cheat; plant more in earlier chapters or pick another turn", n))
    return out


def _sheet_issues(book: Book, story: Story) -> list[Issue]:
    """Every character needs a character sheet before being written into a story."""
    unwritten = book.chapter_files()
    first: dict[str, int] = {}
    for n, p in sorted(book.plan().items()):
        if n in unwritten:
            continue
        for c in [*as_list(p.get("pov")), *as_list(p.get("cast"))]:
            if isinstance(c, str):
                first.setdefault(c, n)
    out: list[Issue] = []
    for e in story.entities.values():
        if e["type"] != "character" or is_sheet(e["body"]):
            continue
        if e["id"] in first:
            out.append(Issue("warn", "no-character-sheet",
                             f"{e['name']} is planned for ch {first[e['id']]} but has no character sheet; write the "
                             f"sheet before writing them into the story ({e['card']})", first[e["id"]], e["id"]))
        elif e["appearances"] or e["mentions"]:
            out.append(Issue("info", "no-character-sheet",
                             f"{e['name']} has no character sheet ({e['card']}); they only appear in chapters "
                             "already written", None, e["id"]))
    return out


def _story_issues(book: Book, story: Story) -> list[Issue]:
    """Suspense and emotional weight: reader knowledge, character engines, earned losses, big turns, cold reader."""
    cfg = book.config
    out: list[Issue] = []
    written = max(book.chapter_numbers(), default=0)
    soon = int(cfg["due_soon_window"])
    plans = book.plan()

    for s in story.secrets.values():
        if s["reader"] is None and s["public"] is None:
            out.append(Issue("warn" if s["created"] >= story.upto else "info", "reader-unrecorded",
                             f"secret '{s['id']}' doesn't say whether the reader knows it "
                             "(`reader: hidden | suspects | knows`)", s["created"], s["id"]))

    coming_cast = {c for n, p in plans.items() if n > written
                   for c in [*as_list(p.get("cast")), *as_list(p.get("pov"))] if isinstance(c, str)}
    for e in story.entities.values():
        if e["type"] != "character" or "major" not in e["tags"] or story.is_dead(e):
            continue
        missing = [k for k in ENGINE_KEYS if not e["engine"].get(k)]
        if missing:
            out.append(Issue("warn" if e["id"] in coming_cast else "info", "no-engine",
                             f"{e['name']} (major) has no engine {', '.join(missing)} on the card", ref=e["id"]))

    need = int(cfg["bonds_before_loss"])
    planned: set[tuple[str, int]] = set()
    for n, p in plans.items():
        loss = p.get("loss")
        if not loss:
            continue
        bad = "warn" if n >= written else "info"
        who = (loss.get("who") or p.get("pov")) if isinstance(loss, dict) else None
        lost = loss.get("lost") if isinstance(loss, dict) else None
        if not (isinstance(who, str) and isinstance(lost, str)):
            out.append(Issue(bad, "bad-loss", "`loss` needs `who` (default: the pov) and `lost`, as entity ids", n))
            continue
        for x in (who, lost):
            if x not in story.entities:
                out.append(Issue(bad, "outline-unknown-id", f"planned loss has unknown id '{x}'", n, x))
        planned.add((lost, n))
        got = len({b["ch"] for b in story.bond_moments(who, lost, before=n)})
        if got < need:
            level = "info" if n < written or n - written > soon else "warn"
            out.append(Issue(level, "loss-unearned", f"{who} loses {lost}, but only {got} of {need} earlier chapters show "
                             "a shared moment (`bonds`); add small, ordinary ones first", n, lost))
    for e in story.entities.values():
        if (e["type"] != "character" or not e["died"] or "major" not in e["tags"] or (e["id"], e["died"]) in planned
                or {"antagonist", "villain"} & set(e["tags"])):
            continue
        per: dict[str, set[int]] = {}
        for b in story.bonds:
            if b["ch"] < e["died"] and e["id"] in (b["a"], b["b"]):
                per.setdefault(b["b"] if b["a"] == e["id"] else b["a"], set()).add(b["ch"])
        got = max((len(v) for v in per.values()), default=0)
        if got < need:
            out.append(Issue("warn" if e["died"] >= written else "info", "loss-unearned",
                             f"{e['name']} (major) dies, but at most {got} of {need} earlier chapters show a shared "
                             "moment with any one person (`bonds`)", e["died"], e["id"]))

    for n, p in plans.items():
        if p.get("turn") and n >= written:
            out += _turn_issues(book, n, p, written)

    read, bad = diaries(book)
    for n, msg in bad:
        out.append(Issue("warn", "reader-unreadable", msg, n))
    if read:
        n = max(read)
        if not [x for x in as_list(read[n].get("fears")) if x]:
            quiet = shape(book, n)["hook_type"] == "quiet"
            out.append(Issue("info" if quiet or n < written else "warn", "reader-no-fear",
                             "the cold reader fears nothing after this chapter, so there is no suspense to carry them "
                             "on", n))
    return out


# What a price or a wound looks like in a fact file's own words. Wide on purpose: a check that stays quiet too often is
# better than one that nags about a chapter that did pay.
_PRICE = re.compile(r"""\b(?:los[et]s?|losing|loss(?:es)?|dead|dies|died|death|kill(?:s|ed)?|destroy(?:s|ed)?|broken?|breaks|
    shatter\w*|ruin(?:s|ed)?|burn(?:s|ed|t)?|stolen|steals?|gone|sacrific\w*|gives?\s+up|gave\s+up|pa(?:id|ys)|price|cost(?:s|ly)?|
    ow(?:es?|ed|ing)|debts?|indebted|blood|bleed\w*|injur\w*|wound\w*|hurts?|scar(?:s|red)?|maim\w*|crippl\w*|poison\w*|curse[ds]?|
    exhaust\w*|collaps\w*|weak(?:er|ened)?|expel\w*|exil\w*|banish\w*|betray\w*|enem(?:y|ies)|captur\w*|missing|
    severed|blind(?:ed)?|forfeit\w*|surrender\w*|unconscious)\b""", re.I | re.X)
_WOUND = re.compile(r"""\b(?:injur\w*|wound\w*|hurts?|maim\w*|crippl\w*|poison\w*|blind(?:ed)?|broken|severed|burn(?:s|ed|t)|
    lost\s+(?:an?|his|her|their|the|one)\s+(?:\w+\s+)?(?:arm|leg|hand|eye|finger|foot|ear)s?)\b""", re.I | re.X)
_HEALING = re.compile(r"""\b(?:heal\w*|recover\w*|mend\w*|bandag\w*|limp\w*|scar(?:s|red)?|ach(?:es?|ing)|pain\w*|physician|
    healer|medicine|stitch\w*|splint|cured?)\b""", re.I | re.X)
_LOST = {"lost", "stolen", "destroyed", "broken", "burned", "shattered", "sold", "sunk"}
_WIN = {"win", "victory", "reversal", "breakthrough"}
COST_WINDOW, AFTERMATH_WINDOW, MEANING_CHAPTERS, THEME_RUN = 2, 5, 3, 10


def _said(f: dict) -> list[tuple[str, set[str]]]:
    """Everything a fact file records in words: (text, the entity ids it is about)."""
    def ids(*xs):
        return {x for v in xs for x in as_list(v) if isinstance(x, str)}

    def words(d, *keys):
        return " ".join(str(d[k]) for k in keys if d.get(k) not in (None, ""))
    out = [(str(f.get("summary") or ""), set())]
    for c in as_list(f.get("changes")):
        if isinstance(c, dict) and not str(c.get("field") or "").startswith("engine."):   # "engine.wound" is no wound
            out.append((words(c, "field", "value", "note").replace("_", " "), ids(c.get("id"))))
    for x in as_list(f.get("facts")):
        if isinstance(x, dict):
            out.append((words(x, "text"), ids(x.get("id"))))
    for key in ("relationships", "bonds"):
        for x in as_list(f.get(key)):
            if isinstance(x, dict):
                out.append((words(x, "value", "kind", "text", "note"), ids(x.get("a"), x.get("b"))))
    for x in as_list(f.get("timeline")):
        if isinstance(x, dict):
            out.append((words(x, "event"), ids(x.get("who"), x.get("where"))))
    for x in as_list(f.get("quotes")):
        if isinstance(x, dict):
            out.append((words(x, "why", "text"), ids(x.get("who"), x.get("to"))))
    for key, keys in (("threads", ("open", "touch", "close")), ("secrets", ("new", "learn", "reveal"))):
        block = f.get(key)
        for k in keys if isinstance(block, dict) else ():
            for x in as_list(block.get(k)):
                if isinstance(x, dict):
                    out.append((words(x, "kind", "title", "text", "note"), ids(x.get("about"), x.get("who"))))
    return out


def _names_in(e: dict, text: str) -> bool:
    return any(n and re.search(rf"(?<!\w){re.escape(n)}(?!\w)", text, re.I) for n in [e["name"], *e["aliases"]])


def _price_paid(book: Book, facts: dict, n: int) -> bool:
    f = facts.get(n) or {}
    if shape(book, n)["hook_type"] == "victory-cost" or (book.plan().get(n) or {}).get("loss"):
        return True
    if any(isinstance(c, dict) and isinstance(c.get("delta"), (int, float)) and c["delta"] < 0
           for c in as_list(f.get("changes"))):
        return True
    return any(_PRICE.search(t) for t, _ in _said(f))


def _cost_issues(book: Book) -> list[Issue]:
    """A win nobody paid for. Checked once the chapters a price could still come in are recorded."""
    facts = book.facts()
    last = max(facts, default=0)
    out = []
    for n, f in facts.items():
        kind = shape(book, n)["payoff_type"]
        if kind not in _WIN or f.get("flashback") or n + COST_WINDOW > last:
            continue
        if not any(_price_paid(book, facts, c) for c in range(n, n + COST_WINDOW + 1)):
            out.append(Issue("info", "story-cost", f"this chapter ends in a {kind}, and nothing in it or the "
                             f"{COST_WINDOW} chapters after it says what it cost", n))
    return out


def _aftermath_issues(book: Book, story: Story) -> list[Issue]:
    """A death, a loss or a wound that nobody comes back to."""
    facts = book.facts()
    last = max(facts, default=0)
    hits: dict[tuple[int, str], tuple[str, str]] = {}     # (chapter, id) -> (death | loss | wound, the field that said so)
    for n, f in facts.items():
        if f.get("flashback") or n + AFTERMATH_WINDOW > last:
            continue
        for c in as_list(f.get("changes")):
            if not (isinstance(c, dict) and isinstance(c.get("id"), str) and c["id"] in story.entities):
                continue
            field, value = str(c.get("field") or "").lower(), str(c.get("value") or "").strip().lower()
            if field == "status" and value in DEAD_STATES and story.entities[c["id"]]["type"] == "character":
                hits[(n, c["id"])] = ("death", field)
            elif field == "status" and value in (_LOST | DEAD_STATES):
                hits[(n, c["id"])] = ("loss", field)
            elif not field.startswith("engine.") and re.search(r"status|condition|health|injur|wound", field) \
                    and _WOUND.search(f"{value} {field if value else ''}") \
                    and not re.match(r"(?:none|no|healed|cured|fine|false)\b", value):
                hits.setdefault((n, c["id"]), ("wound", field))
        loss = (book.plan().get(n) or {}).get("loss")
        lost = loss.get("lost") if isinstance(loss, dict) else None
        if isinstance(lost, str) and lost in story.entities:
            hits.setdefault((n, lost), ("loss", ""))
    said: dict[int, list] = {}
    out = []
    for (n, eid), (kind, field) in sorted(hits.items()):
        e, trace = story.entities[eid], False
        for c in range(n + 1, n + AFTERMATH_WINDOW + 1):
            f = facts.get(c)
            if f is None:
                continue
            if c not in said:
                said[c] = _said(f)
            there = eid in (*as_list(f.get("present")), *as_list(f.get("mentioned")), f.get("pov"))
            # someone hurt goes on being there, so only words about a wound, or a change of the same thing, count for them
            if kind == "wound":
                trace = any((there or eid in ids or _names_in(e, text)) and (_WOUND.search(text) or _HEALING.search(text))
                            for text, ids in said[c]) or \
                    any(isinstance(x, dict) and x.get("id") == eid and str(x.get("field") or "").lower() == field
                        for x in as_list(f.get("changes")))
            else:
                trace = there or any(eid in ids or _names_in(e, text) for text, ids in said[c])
            if trace:
                break
        if not trace:
            what = {"death": f"{e['name']} dies here", "loss": f"{e['name']} is lost here",
                    "wound": f"{e['name']} is hurt here"}[kind]
            out.append(Issue("info", "story-aftermath", f"{what}, and none of the next {AFTERMATH_WINDOW} chapters "
                             "comes back to it", n, eid))
    return out


def _meaning_issues(book: Book, story: Story) -> list[Issue]:
    """An object that keeps coming up but never comes to mean anything else. Only for books that record `meaning`."""
    facts = book.facts()
    means: dict[str, list[tuple[int, str]]] = {}
    for n, f in facts.items():
        for x in as_list(f.get("facts")):
            if isinstance(x, dict) and isinstance(x.get("id"), str) and str(x.get("meaning") or "").strip():
                means.setdefault(x["id"], []).append((n, str(x["meaning"]).strip()))
    items = {eid: got for eid, got in means.items()
             if eid in story.entities and story.entities[eid]["type"] == "item" and len({_norm(m) for _, m in got}) == 1}
    if not items:
        return []
    seen: dict[str, set[int]] = {eid: set() for eid in items}
    for n, f in facts.items():
        ids = {x for k in ("present", "mentioned") for x in as_list(f.get(k)) if isinstance(x, str)}
        for _, about in _said(f):
            ids |= about
        for eid in ids & items.keys():
            seen[eid].add(n)
    out = []
    for eid, got in items.items():
        chs = sorted(c for c in seen[eid] if c >= got[0][0])
        if len(chs) >= MEANING_CHAPTERS:
            out.append(Issue("info", "story-meaning", f"{story.entities[eid]['name']} comes up in {len(chs)} chapters "
                             f"and always means the same: {got[0][1]}", chs[-1], eid))
    return out


def _theme_issues(book: Book) -> list[Issue]:
    """The theme's question argued from one side only for a long stretch. Only for books with a `theme` in book.yaml."""
    theme = book.config.get("theme")
    sides = {_norm(str(s)): str(s) for s in as_list(theme.get("sides")) if s not in (None, "")} \
        if isinstance(theme, dict) else {}
    if len(sides) < 2:
        return []
    out: list[Issue] = []
    run: list[int] = []
    prev = None
    plans = sorted(book.plan().items())
    for n, p in [*plans, (None, {})]:
        side = _norm(str(p.get("side"))) if p.get("side") not in (None, "") else None
        if side is not None and side not in sides:
            out.append(Issue("info", "story-theme", f"this plan argues for “{p['side']}”, which is not one of the "
                             "theme's sides", n))
            side = None
        if run and (side != prev or n != run[-1] + 1):
            if len(run) >= THEME_RUN:
                out.append(Issue("info", "story-theme", f"chapters {run[0]} to {run[-1]} all argue for “{sides[prev]}”; "
                                 "let another side win one", run[-1]))
            run = []
        if side is not None:
            run.append(n)
        prev = side
    return out


def _check_issues(book: Book, story: Story) -> list[Issue]:
    """The four story checks (P5): quiet notes only, and silent until a book asks for them or uses their fields."""
    out = []
    if book.config.get("story_checks") is True:
        out += _cost_issues(book) + _aftermath_issues(book, story)
    return out + _meaning_issues(book, story) + _theme_issues(book)


def lint(book: Book, story: Story | None = None) -> list[Issue]:
    story = story or Story(book)
    cfg = book.config
    issues: list[Issue] = list(story.issues)
    chapters = book.chapter_numbers()
    facts = book.facts()

    # files
    for n in chapters:
        if n in book.failed_facts:
            issues.append(Issue("error", "facts-unreadable",
                                "the fact file exists but could not be read, so this chapter is missing from canon; "
                                "fix the file (see load-error), don't overwrite it", n))
        elif n not in facts:
            issues.append(Issue("warn", "not-ingested", "chapter has no fact file; run the ingest step", n))
    for n in facts:
        if n not in book.chapter_files():
            issues.append(Issue("warn", "facts-without-chapter", f"facts/{n:04d}.yaml has no chapter file", n))
    if chapters:
        missing = sorted(set(range(chapters[0], chapters[-1] + 1)) - set(chapters))
        if chapters[0] != 1:
            missing = list(range(1, chapters[0])) + missing
        for n in missing[:50]:
            issues.append(Issue("warn", "chapter-gap", "no chapter file with this number", n))

    # summaries
    for n, ch in story.chapters.items():
        words = len(ch["summary"].split())
        if words == 0:
            issues.append(Issue("warn", "no-summary", "fact file has no `summary`", n))
        elif words > 250:
            issues.append(Issue("info", "long-summary", f"summary is {words} words (aim for 80-200)", n))
    last_written = chapters[-1] if chapters else 0
    for kind, key, rng in rollups_due(book, last_written):
        issues.append(Issue("warn", "rollup-due",
                            f"{kind} '{key}' (ch {rng[0]}-{rng[1]}) needs a rollup summary; "
                            f"run `novel.py rollup --prep {prep_key(kind, key)}`", ref=f"{kind}:{key}"))

    # outline sanity
    arcs = book.outline()["arcs"]
    for a, b in zip(arcs, arcs[1:]):
        if b["chapters"][0] <= a["chapters"][1]:
            issues.append(Issue("warn", "arc-overlap", f"arcs '{a['id']}' and '{b['id']}' overlap", ref=b["id"]))
    for a in arcs:
        for cid in as_list(a.get("cast")):
            if not isinstance(cid, str):
                issues.append(Issue("warn", "bad-plan", f"arc '{a['id']}' cast needs plain ids, got {cid!r}", ref=a["id"]))
            elif cid not in story.entities:
                issues.append(Issue("warn", "outline-unknown-id", f"arc '{a['id']}' cast has unknown id '{cid}'",
                                    ref=str(cid)))
    for n, p in book.plan().items():
        for cid in [*as_list(p.get("cast")), *as_list(p.get("pov"))]:
            if not isinstance(cid, str):
                issues.append(Issue("warn", "bad-plan", f"cast and pov need plain ids, got {cid!r}", n))
            elif cid not in story.entities:
                issues.append(Issue("warn", "outline-unknown-id", f"plan cast has unknown id '{cid}'", n, str(cid)))
        for tid in as_list(p.get("threads")):
            if not isinstance(tid, str):
                issues.append(Issue("warn", "bad-plan", f"threads need plain ids, got {tid!r}", n))
            elif tid not in story.threads and n <= story.upto + 1:
                issues.append(Issue("info", "plan-unknown-thread", f"plan names thread '{tid}', not opened yet", n,
                                    str(tid)))

    issues += _craft_issues(book)
    issues += _story_issues(book, story)
    issues += _sheet_issues(book, story)
    issues += _check_issues(book, story)

    # threads and characters over time
    now = story.upto
    for t in story.open_threads():
        state = story.thread_state(t, now)
        if state == "overdue":
            issues.append(Issue("warn", "thread-overdue",
                                f"'{t['id']}' ({t['title']}) should have paid off by ch {t['due'][1]}", ref=t["id"]))
        elif state == "stale":
            issues.append(Issue("info", "thread-stale",
                                f"'{t['id']}' ({t['title']}) untouched since ch {story.last_touch(t)}", ref=t["id"]))
        if t["due"] is None:
            issues.append(Issue("info", "thread-no-due", f"'{t['id']}' has no payoff window (`due`)", t["planted"],
                                t["id"]))
    stale_after = int(cfg["stale_character_after"])
    for e in story.entities.values():
        if e["type"] == "unknown":
            continue
        used = e["appearances"] or e["mentions"] or e["history"] or e["facts"] or e["first"] is not None
        if not used and now > 0:
            issues.append(Issue("info", "unused-card", f"{e['name']} has a card but has not appeared yet", ref=e["id"]))
        if "major" in e["tags"] and not story.is_dead(e) and e["last"] is not None and now - e["last"] > stale_after:
            issues.append(Issue("info", "absent-major", f"{e['name']} (major) last on the page in ch {e['last']}",
                                ref=e["id"]))

    issues += _name_issues(story)
    # last, so errors from every file read above (outline, plan, chapters) are included
    book.chunks()
    for where, msg, ch in book.load_errors:
        issues.append(Issue("error", "load-error", f"{where}: {msg}", ch, where))

    ignore = [str(x) for x in (cfg.get("lint_ignore") or [])]
    if ignore:
        issues = [i for i in issues if not any(i.code == x or i.key == x or i.key.startswith(x + ":") for x in ignore)]
    return sort_issues(issues)
