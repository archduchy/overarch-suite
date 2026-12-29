"""Context packs: what a session needs to write, ingest or check one chapter."""
from __future__ import annotations

import json
import re
from collections import Counter

from .book import Book, BookError, as_list, read_text
from .lint import name_matches, prep_key, rollups_due
from .metrics import shape
from .model import ENGINE_KEYS, NameIndex, Story, fmt_value, is_sheet

# Words that start a capitalised run without being part of a name.
FUNCTION_WORDS = set("""
A An The And But Or Nor For So Yet If Then When While Where Why How What Who Whom Whose Which That This These Those
I Me My Mine We Us Our You Your He Him His She Her It Its They Them Their There Here Now Not No Yes Oh Ah Eh Hm Hmm
Chapter Day Night Morning Evening Today Tomorrow Yesterday One Two Three Four Five Six Seven Eight Nine Ten
Monday Tuesday Wednesday Thursday Friday Saturday Sunday Spring Summer Autumn Winter Still Even Just Only
After Before Again Once Perhaps Maybe Although Though Because Since Until Unless Whether Every Each All Some Any
Okay Ok Well Right Wait Look Come Go Let Please Thanks Thank Damn Hey Huh Later Soon Meanwhile Suddenly
""".split())
# Titles belong to a name ("Elder Qin") but are not a name on their own.
TITLES = set("""
Mr Mrs Ms Miss Sir Madam Lady Lord King Queen Prince Princess Emperor Empress Duke Duchess Count Baron General
Captain Commander Master Young Old Elder Grand Great Senior Junior Brother Sister Uncle Aunt Father Mother Teacher
Saint Sect Patriarch Matriarch Doctor Professor Steward Guard Disciple
""".split())

# Quotes with these `why` values always stay in briefs, however old.
BINDING_QUOTES = {"oath", "vow", "promise", "prophecy", "curse", "contract", "bet", "threat", "last words"}

CAP_RUN = re.compile(r"\b([A-Z][a-z][\w’'-]*(?:[ ][A-Z][a-z][\w’'-]*){0,2})")
SENTENCE_END = re.compile(r"(^|[.!?:;…—\n]|[\"“‘(\[])\s*$")


def demote(text: str, level: int = 4) -> str:
    """Push Markdown headings in embedded text below the brief's own section headings."""
    return re.sub(r"^#{1,6}[ \t]", "#" * level + " ", text, flags=re.M)


def tokens(text: str) -> int:
    return len(text) // 4


def _fields_line(e: dict) -> str:
    if not e["fields"]:
        return "(no tracked fields)"
    return " · ".join(f"{k}: {fmt_value(v)}" for k, v in e["fields"].items())


def _history_line(h: dict) -> str:
    old = "(unset)" if h["old"] is None else fmt_value(h["old"])
    new = "(cleared)" if h["new"] is None else fmt_value(h["new"])
    note = f" ({h['note']})" if h["note"] else ""
    return f"- ch {h['ch']} {h['field']}: {old} → {new}{note}"


def entity_block(story: Story, e: dict, *, history: int | None = None, facts: int | None = None,
                 card_chars: int | None = None, rel_ids: set | None = None) -> str:
    """Everything known about one entity, as of story.upto."""
    cfg = story.config
    history = int(cfg["history_in_brief"]) if history is None else history
    facts = int(cfg["facts_in_brief"]) if facts is None else facts
    card_chars = int(cfg["card_chars_in_brief"]) if card_chars is None else card_chars
    tags = f" [{', '.join(e['tags'])}]" if e["tags"] else ""
    dead = f" (DEAD since ch {e['died']})" if story.is_dead(e) and e["died"] else (" (DEAD)" if story.is_dead(e) else "")
    lines = [f"### {e['name']} (`{e['id']}`): {e['type']}{tags}{dead}"]
    if e["aliases"]:
        lines.append(f"Also called: {', '.join(e['aliases'])}")
    lines.append(f"**State after ch {story.upto}:** {_fields_line(e)}")
    drives = [f"{label} {e['engine'][k]}" if k != "wound" else f"{label}: {e['engine'][k]}"
              for k, label in ENGINE_KEYS.items() if e["engine"].get(k)]
    if drives:
        lines.append("**What drives them** (never said outright; it shows in what they choose): " + " · ".join(drives))
    elif "major" in e["tags"] and e["type"] == "character":
        lines.append("**What drives them:** not on the card yet (`engine:` want, fear, wound, false_belief, line)")
    seen = []
    if e["first"] is not None:
        seen.append(f"first seen ch {e['first']}")
    if e["last"] is not None:
        seen.append(f"last on the page ch {e['last']}")
    if e["appearances"]:
        seen.append(f"{len(e['appearances'])} appearances")
    if e["pov"]:
        seen.append(f"POV in {len(e['pov'])} chapters")
    if e["died"]:
        seen.append(f"died ch {e['died']}")
    if seen:
        lines.append("Seen: " + ", ".join(seen))
    if e["type"] == "unknown":
        lines.append("**No card exists for this id.**")
    body = e["body"].strip()
    if body:
        if card_chars and len(body) > card_chars:
            body = body[:card_chars].rstrip() + f"\n…(card cut; full card: {e['card']})"
        lines += ["", demote(body), ""]
    if e["history"] and history:
        shown = e["history"][-history:]
        more = len(e["history"]) - len(shown)
        lines.append("Recent changes" + (f" ({more} older: `novel.py state {e['id']}`)" if more else "") + ":")
        lines += [_history_line(h) for h in shown]
    if e["facts"] and facts:
        pinned = [x for x in e["facts"] if x.get("pin")]
        rest = [x for x in e["facts"] if not x.get("pin")]
        shown = rest[-facts:]
        more = len(rest) - len(shown)
        if pinned:
            lines.append("Permanent facts:")
            lines += [f"- ch {x['ch']}: {x['text']}" for x in pinned]
        if shown:
            lines.append("Established facts" + (f" ({more} older: `novel.py state {e['id']}`)" if more else "") + ":")
            lines += [f"- ch {x['ch']}: {x['text']}" for x in shown]
    rels = story.current_relationships(e)
    if rel_ids is not None:
        rels = [r for r in rels if r[0] in rel_ids] or rels[-5:]
    if rels:
        lines.append("Relationships:")
        for other, r in rels:
            name = story.entities[other]["name"] if other in story.entities else other
            note = f" ({r['note']})" if r["note"] else ""
            lines.append(f"- {name}: {r['value']} (since ch {r['ch']}){note}")
    known = story.knows(e["id"])
    if known:
        lines.append("Knows: " + "; ".join(f"`{s['id']}` ({when if isinstance(when, str) else 'ch ' + str(when)})"
                                           for s, when in known))
    return "\n".join(lines).rstrip() + "\n"


def compact_line(story: Story, e: dict) -> str:
    last = f", last on page ch {e['last']}" if e["last"] else ""
    return f"- **{e['name']}** (`{e['id']}`, {e['type']}): {_fields_line(e)}{last}"


def _thread_line(story: Story, t: dict, now: int) -> str:
    due = ""
    if t["due"]:
        due = f", due ch {t['due'][0] or '?'}-{t['due'][1]}"
    state = story.thread_state(t, now)
    last = story.last_touch(t)
    note = f". Last: {t['touches'][-1]['note']}" if t["touches"] and t["touches"][-1]["note"] else ""
    return f"- [{state}] `{t['id']}` {t['title']} ({t['kind']}, planted ch {t['planted']}{due}, last touched ch {last}){note}"


def story_so_far(book: Book, story: Story, n: int, full: bool = False) -> tuple[str, list[str]]:
    cfg = book.config
    window = int(cfg["summary_window"])
    cap = 10 ** 9 if full else int(cfg["max_chapter_summaries"])
    notes: list[str] = []
    blocks: list[tuple[int, str]] = []
    covered: set[int] = set()
    for v in book.outline()["volumes"]:
        rng = v.get("chapters")
        if rng and rng[1] < n:
            text = book.summary("volume", v["n"])
            if text:
                blocks.append((rng[0], f"### Volume {v['n']}: {v.get('title', '')} (ch {rng[0]}-{rng[1]})\n{text}\n"))
                covered.update(range(rng[0], rng[1] + 1))
    for a in book.outline()["arcs"]:
        s, e = a["chapters"]
        if e < n and not set(range(s, e + 1)) <= covered:
            text = book.summary("arc", a["id"])
            if text:
                blocks.append((s, f"### Arc: {a.get('title', a['id'])} (ch {s}-{e})\n{text}\n"))
                covered.update(range(s, e + 1))
    for s, e in book.chunks():
        if e < n and not set(range(s, e + 1)) <= covered:
            text = book.summary("chunk", f"{s:04d}-{e:04d}")
            if text:
                blocks.append((s, f"### Chapters {s}-{e}\n{text}\n"))
                covered.update(range(s, e + 1))
    blocks.sort(key=lambda b: b[0])
    recent_start = n - window
    chosen = [c for c in sorted(story.chapters) if c < n and (c not in covered or c >= recent_start)]
    if len(chosen) > cap:
        dropped = chosen[:-cap]
        chosen = chosen[-cap:]
        notes.append(f"Chapter summaries {dropped[0]}-{dropped[-1]} were left out (no rollup covers them). "
                     "Write the missing rollups: `novel.py rollup`.")
    out = [text for _, text in blocks]
    if chosen:
        out.append("### Chapter by chapter")
        for c in chosen:
            ch = story.chapters[c]
            where = ", ".join(str(x) for x in (ch["date"], ch["location"]) if x)
            head = f"**Ch {c}{': ' + ch['title'] if ch['title'] else ''}**" + (f" ({where})" if where else "")
            out.append(f"{head}: {ch['summary'] or '(no summary)'}")
    return "\n".join(out), notes


def pick_cast(book: Book, story: Story, n: int, plan: dict) -> tuple[list[str], list[str]]:
    """(full-card cast, others to show as one line)."""
    main: list[str] = []

    def add(lst, eid):
        if isinstance(eid, str) and eid in story.entities and eid not in lst:
            lst.append(eid)

    add(main, plan.get("pov"))
    for c in as_list(plan.get("cast")):
        add(main, c)
    loss = plan.get("loss")
    if isinstance(loss, dict):
        add(main, loss.get("who"))
        add(main, loss.get("lost"))
    plan_text = " ".join(str(x) for x in [*as_list(plan.get("beats")), plan.get("notes") or "",
                                           plan.get("turn") or "", plan.get("clash") or ""])
    for eid, _ in NameIndex(story.entities).scan(plan_text).most_common():
        add(main, eid)
    prev = story.chapters.get(n - 1)
    if not main and prev:
        add(main, prev["pov"])
        for eid in prev["present"]:
            add(main, eid)
    others: list[str] = []
    for k in range(n - 1, n - 4, -1):
        ch = story.chapters.get(k)
        if ch:
            for eid in ch["present"]:
                if eid not in main:
                    add(others, eid)
    return main, others


def canon_warnings(book: Book, story: Story, n: int) -> list[str]:
    """A loud section listing anything that makes the canon before chapter n incomplete or wrong."""
    lines = [f"- {x}" for x in book.canon_gaps(n)]
    lines += [f"- {i.line()}" for i in story.issues if i.level == "error"][:20]
    if not lines:
        return []
    return ["## ⚠ Canon problems: fix these first (the canon below is incomplete or wrong until then)", *lines, ""]


def sheet_warnings(story: Story, cast: list[str]) -> list[str]:
    """A loud line for every cast member whose card is not a character sheet."""
    bad = [story.entities[c] for c in cast if story.entities[c]["type"] == "character"
           and not is_sheet(story.entities[c]["body"])]
    if not bad:
        return []
    return ["## ⚠ No character sheet: write the sheet before writing them into this chapter",
            *[f"- {e['name']} (`{e['id']}`): card {e['card']} has no sheet (needs `## In one line`, `## Temper`, "
              "`## Voice`; see docs/facts-schema.md)" for e in bad], ""]


PLAN_FIELDS = [("pov", "pov"), ("cast", "cast"), ("goal", "goal (what the POV character wants this chapter)"),
               ("beats", "beats"),
               ("clash", "clash (two people who both have a point)"),
               ("dread", "dread (what the reader should be afraid of by the end; show the danger, don't name the fear)"),
               ("turn", "the turn (the big surprise: make it land through the planted details)"),
               ("rests_on", "the turn rests on these planted details"),
               ("loss", "loss (draw on the shared moments below)"),
               ("payoff_type", "payoff (what the chapter delivers)"),
               ("hook_type", "hook (how the chapter ends)"), ("seeded_details", "plant these details for later"),
               ("props", "names, places and objects to use (don't invent defaults)"),
               ("threads", "threads to touch"), ("words", "target words"), ("notes", "notes")]


# Planning notes the drafting brief leaves out: showing the obvious ideas would only suggest them.
PLAN_HIDDEN = {"rejected"}


def plan_value(v) -> str:
    """A plan field as text; mappings such as {ch: 3, quote: ...} read as `ch 3, quote "..."`."""
    if isinstance(v, list):
        return ("; " if any(isinstance(x, dict) for x in v) else ", ").join(plan_value(x) for x in v)
    if isinstance(v, dict):
        return ", ".join(f'{k} "{x}"' if k == "quote" else f"{k} {plan_value(x)}" for k, x in v.items())
    return str(v)


def _bond_line(story: Story, b: dict) -> str:
    a, c = (story.entities[x]["name"] for x in (b["a"], b["b"]))
    return f"- ch {b['ch']}, {a} and {c} ({b['kind']}): {b['text']}"


def bond_block(book: Book, story: Story, n: int, cast: set[str], parts: Parts | None = None) -> list[str]:
    """Shared moments this cast can draw on, and bonds a later chapter needs (without saying why)."""
    mine = [b for b in story.bonds if (b["a"] in cast or b["b"] in cast)
            and all(x in cast or story.is_dead(story.entities[x]) for x in (b["a"], b["b"]))]
    out = Parts() if parts is None else parts
    if mine:
        out.part("moments", "Shared moments")
        shown = mine[-20:]
        if len(mine) > 20 and out.cut("moments", f"{len(mine) - 20} older shared moments", "only the newest 20 go in"):
            shown = mine
        out += ["## Shared moments (reuse the habits, jokes and objects; let their meaning change)",
                *([f"({len(mine) - len(shown)} older ones: `novel.py state <id>`)"] if len(mine) > len(shown) else []),
                *[_bond_line(story, b) for b in shown], ""]
    need = int(book.config["bonds_before_loss"])
    build: dict[tuple[str, str], int] = {}
    for m, p in sorted(book.plan().items()):
        loss = p.get("loss")
        if m <= n or not isinstance(loss, dict):
            continue
        who, lost = loss.get("who") or p.get("pov"), loss.get("lost")
        if not (isinstance(who, str) and isinstance(lost, str)) or not {who, lost} <= set(story.entities):
            continue
        if any(story.is_dead(story.entities[x]) for x in (who, lost)):
            continue
        got = len({b["ch"] for b in story.bond_moments(who, lost)})
        if got < need and {who, lost} & cast:
            build.setdefault((who, lost), got)
    if build:
        out.part("build", "Bonds to build")
        out.append("## Bonds to build (a small ordinary moment if the scene has room; no foreshadowing)")
        out += [f"- {story.entities[a]['name']} and {story.entities[b]['name']}: {got} of {need} chapters so far"
                for (a, b), got in build.items()]
        out.append("")
    return out


def brief_choices(book: Book, n: int) -> tuple[set, set, str]:
    """(parts to keep whole, parts to leave out, problem) the author set for chapter n in app/brief.json. Without that
    file nothing changes."""
    try:
        data = json.loads(read_text(book.path / "app" / "brief.json"))
        here = (data.get("chapters") or {}).get(str(n)) or {}
        pin, drop = ({str(x) for x in as_list(here.get(k)) if x} for k in ("pin", "drop"))
        return pin - drop, drop, ""
    except FileNotFoundError:
        return set(), set(), ""
    except (OSError, ValueError, AttributeError, BookError):
        return set(), set(), "app/brief.json could not be read, so no part was pinned or dropped."


class Parts(list):
    """The brief's lines, with a mark where each part starts and a list of what its budget left out. With no pin and no
    drop the lines are exactly the ones added."""

    def __init__(self, pin=(), drop=()):
        super().__init__()
        self.pin, self.drop = set(pin), set(drop)
        self.marks: list[tuple] = []
        self.left: list[dict] = []
        self.whole: dict[str, str] = {}

    def part(self, key: str, title: str, locked: str = "", keep: list[str] | None = None):
        """The lines from here belong to `key`. `locked` says why it can't be dropped; `keep` stays when it is."""
        self.marks.append((len(self), key, title, locked, keep or []))

    def cut(self, key: str, what: str, why: str) -> bool:
        """The budget leaves something out of `key`. True when the author pinned that part, so it stays whole."""
        if key in self.pin:
            self.whole[key] = what
            return True
        self.left.append({"key": key, "what": what, "why": why})
        return False

    def finish(self, problem: str = "") -> list[dict]:
        """The parts in order: {key, title, text, locked, dropped, pinned, lines}; `lines` go into the brief."""
        out = []
        for (start, key, title, locked, keep), end in zip(self.marks, [*(m[0] for m in self.marks[1:]), len(self)]):
            lines = list(self[start:end])
            dropped = bool(lines) and bool(key) and key in self.drop and not locked
            out.append({"key": key, "title": title, "text": "\n".join(lines), "locked": locked, "dropped": dropped,
                        "pinned": key in self.whole, "lines": keep if dropped else lines})
        said = [f"{word}: {', '.join(p['title'] for p in out if p[k])}"
                for k, word in (("pinned", "kept whole"), ("dropped", "left out")) if any(p[k] for p in out)]
        if said:
            out[0]["lines"] = [*out[0]["lines"], f"The author chose the parts for this chapter by hand: {'; '.join(said)}.\n"]
        if problem:
            out[0]["lines"] = [*out[0]["lines"], problem + "\n"]
        return out


def exemplar_block(book: Book, full: bool = False) -> list[str]:
    """Passages in the target voice (style/exemplars/*.md), capped by `exemplar_chars_in_brief` unless `full`."""
    folder = book.path / "style" / "exemplars"
    files = sorted(p for p in folder.glob("*.md") if p.name.lower() != "readme.md") if folder.is_dir() else []
    if not files:
        return []
    cap = 10 ** 9 if full else int(book.config.get("exemplar_chars_in_brief", 12000))
    out = ["## Voice examples",
           "Match the voice, rhythm and paragraphing of these passages. They are examples of *how* to write: don't "
           "reuse their events, names or images.", ""]
    used = 0
    for p in files:
        text = read_text(p).strip()
        if used + len(text) > cap:
            text = text[:max(0, cap - used)].rsplit("\n\n", 1)[0]
            if not text:
                break
        out += [f"### {p.stem}", demote(text), ""]
        used += len(text)
        if used >= cap:
            break
    return out


WHOLE = {"history": 10 ** 6, "facts": 10 ** 6, "card_chars": 0}   # entity_block with nothing cut


def _quote_line(story: Story, q: dict) -> str:
    who = story.entities.get(q["who"], {}).get("name", q["who"] or "?")
    to = f" to {story.entities.get(q['to'], {}).get('name', q['to'])}" if q["to"] else ""
    why = f" [{q['why']}]" if q["why"] else ""
    return f"- ch {q['ch']}, {who}{to}{why}: \"{q['text']}\""


def _cast_cuts(book: Book, story: Story, e: dict) -> list[str]:
    """What entity_block leaves out of a cast member because of the limits in book.yaml."""
    cfg, out = book.config, []
    size, cap = len(e["body"].strip()), int(cfg["card_chars_in_brief"])
    if cap and size > cap:
        out.append(f"{size - cap} of {size} characters of the card")
    older = len(e["history"]) - int(cfg["history_in_brief"])
    if older > 0:
        out.append(f"{older} older change{'s' if older != 1 else ''}")
    older = len([x for x in e["facts"] if not x.get("pin")]) - int(cfg["facts_in_brief"])
    if older > 0:
        out.append(f"{older} older fact{'s' if older != 1 else ''}")
    return out


def brief_parts(book: Book, n: int, story: Story | None = None) -> dict:
    """The brief for chapter n in parts, without writing it: {text, parts, left, whole, problem}. `left` is what the budget
    left out, `whole` what a pin brought back.
    The author's pins and drops for this chapter (app/brief.json) are applied."""
    cfg = book.config
    story = Story(book, upto=n - 1) if story is None else story
    plan = book.plan().get(n) or {}
    arc = book.arc_for(n)
    vol = book.volume_for(n)
    pin, drop, problem = brief_choices(book, n)
    out = Parts(pin, drop)
    out.part("head", "Heading", "it says which chapter this is")
    out.append(f"# Brief: {book.title}, chapter {n}")
    out.append(f"Genre: {cfg.get('genre') or '-'} · POV: {cfg.get('pov')} · tense: {cfg.get('tense')} · "
               f"target length: ~{plan.get('words') or cfg.get('words_per_chapter')} words")
    through = max(story.chapters, default=0)
    out.append(f"Canon replayed from fact files through ch {through}. Nothing later is included.\n")

    out.part("problems", "Problems to fix first", "it warns about canon that is wrong or missing")
    out += canon_warnings(book, story, n)
    out += sheet_warnings(story, pick_cast(book, story, n, plan)[0])

    style_p = book.path / "style.md"
    if style_p.is_file():
        out.part("style", "Style guide")
        out += ["## Style guide", demote(read_text(style_p).strip(), 3), ""]
    examples, every = exemplar_block(book), exemplar_block(book, True)
    if examples:
        out.part("examples", "Voice examples")
        if len("\n".join(examples)) < len("\n".join(every)) and out.cut(
                "examples", f"{len(chr(10).join(every)) - len(chr(10).join(examples))} characters of voice examples",
                f"the limit is {cfg.get('exemplar_chars_in_brief', 12000)} characters (exemplar_chars_in_brief)"):
            examples = every
    out += examples

    out.part("plan", "This chapter's plan", "the chapter is written from it")
    out.append("## This chapter's plan")
    if vol:
        out.append(f"Volume {vol['n']}: {vol.get('title', '')}")
    if arc:
        s, e = arc["chapters"]
        out.append(f"Arc **{arc.get('title', arc['id'])}** (ch {s}-{e}, this is {n - s + 1} of {e - s + 1})")
        if arc.get("goal"):
            out.append(f"Arc goal: {arc['goal']}")
        if arc.get("beats"):
            out.append("Arc beats: " + " → ".join(str(b) for b in as_list(arc["beats"])))
        for k, label in (("promise", "Arc promise to the reader"), ("power_change", "Power or status change")):
            if arc.get(k):
                out.append(f"{label}: {arc[k]}")
    if plan:
        for k, label in PLAN_FIELDS:
            if plan.get(k):
                out.append(f"- {label}: {plan_value(plan[k])}")
        known = {k for k, _ in PLAN_FIELDS} | PLAN_HIDDEN
        for k, v in plan.items():
            if k not in known and v:
                out.append(f"- {k}: {plan_value(v)}")
    else:
        out.append("(No plan for this chapter in outline/plan.yaml.)")
    recent = [(k, shape(book, k)) for k in range(max(1, n - 5), n)]
    recent = [(k, s) for k, s in recent if s["hook_type"] or s["payoff_type"]]
    if recent:
        out.append("Recent chapter shapes (vary them): " + "; ".join(
            f"ch {k} {s['payoff_type'] or '?'} → {s['hook_type'] or '?'}" for k, s in recent))
    out.append("")

    so_far, notes = story_so_far(book, story, n)
    if notes and out.cut("sofar", notes[0].split(" were left out")[0], "no rollup covers them, and at most "
                         f"{cfg['max_chapter_summaries']} chapter summaries go in (max_chapter_summaries)"):
        so_far, notes = story_so_far(book, story, n, True)
    out.part("sofar", "The story so far")
    out.append("## The story so far")
    out += [f"> {x}" for x in notes]
    out.append(so_far or "(Nothing yet: this is the opening.)")
    out.append("")

    recent = int(cfg["recent_full_chapters"])
    older = [k for k in range(1, n - recent) if f"text:{k}" in pin]
    for k in range(max(1, n - recent - 5), n - recent):
        if k in book.chapter_files():
            out.cut(f"text:{k}", f"The full text of chapter {k}",
                    f"only the last {recent} chapter{'s' if recent != 1 else ''} go in word for word (recent_full_chapters)")
    for k in [*older, *range(max(1, n - recent), n)]:
        body = book.chapter_body(k)
        if body:
            if k in older:
                out.whole[f"text:{k}"] = ""
            out.part(f"text:{k}", f"Chapter {k}, word for word")
            title = story.chapters.get(k, {}).get("title") or (book.chapter_info(k) or {}).get("meta", {}).get("title", "")
            out += [f"## Full text of chapter {k}{': ' + title if title else ''}", demote(body), ""]

    main, others = pick_cast(book, story, n, plan)
    out.part("", "")
    out.append("## Cast for this chapter")
    if not main:
        out.append("(No cast found: add `cast:` to the chapter plan.)")
    cast_set = set(main)
    for eid in main:
        e = story.entities[eid]
        cuts = _cast_cuts(book, story, e)
        whole = bool(cuts) and out.cut(f"cast:{eid}", f"{e['name']}: " + ", ".join(cuts), "the limits per person in book.yaml "
                                       "(card_chars_in_brief, history_in_brief, facts_in_brief)")
        fixed = [f"- ch {x['ch']}: {x['text']}" for x in e["facts"] if x.get("pin")]
        out.part(f"cast:{eid}", e["name"], keep=[f"### {e['name']} (`{eid}`)", "Permanent facts:", *fixed, ""] if fixed else [])
        out.append(entity_block(story, e, rel_ids=cast_set, **WHOLE if whole else {}))
    if others:
        out.part("others", "Also on the page lately")
        out.append("Also on the page in the last 3 chapters:")
        for eid in others:
            e = story.entities[eid]
            full = out.cut(f"cast:{eid}", f"{e['name']}: all but one line", "not in this chapter's cast")
            out.append(entity_block(story, e, **WHOLE) if full else compact_line(story, e))
            if full:
                out.whole["others"] = ""
    out.part("", "")
    out.append("")
    bond_block(book, story, n, cast_set, out)

    open_t = story.open_threads()
    if open_t:
        planned = {str(x) for x in as_list(plan.get("threads"))}
        involved = cast_set
        rank = {"overdue": 0, "due": 1, "stale": 3, "open": 4}

        def key(t):
            r = rank.get(story.thread_state(t, n), 5)
            if t["id"] in planned:
                r = -1
            elif set(t["about"]) & involved and r > 2:
                r = 2
            return (r, t["planted"])

        open_t.sort(key=key)
        hot = [t for t in open_t if key(t)[0] <= 2]
        cold = [t for t in open_t if key(t)[0] > 2]
        out.part("threads", "Open threads")
        out.append(f"## Open threads ({len(open_t)})")
        out += [_thread_line(story, t, n) for t in hot]
        if cold:
            out.append("Other open threads:")
            top = 40
            if len(cold) > 40 and out.cut("threads", f"{len(cold) - 40} open threads",
                                          "only 40 that are not due and not about this cast go in"):
                top = len(cold)
            out += [_thread_line(story, t, n) for t in cold[:top]]
            if len(cold) > top:
                out.append(f"- …and {len(cold) - 40} more (`novel.py threads`)")
        out.append("")

    rel_secrets = [s for s in story.secrets.values()
                   if s["public"] is None and (set(s["known_by"]) & cast_set or set(s["about"]) & cast_set)]
    if rel_secrets:
        out.part("secrets", "Secrets")
        out.append("## Secrets involving this cast (who must NOT act on what they don't know)")
        for s in rel_secrets:
            knows = [story.entities[w]["name"] for w in s["known_by"] if w in story.entities]
            blind = [story.entities[c]["name"] for c in main if c not in s["known_by"]]
            out.append(f"- `{s['id']}`: {s['text']}\n  knows: {', '.join(knows) or 'nobody'}"
                       f" | in this cast and does NOT know: {', '.join(blind) or '-'}"
                       f"\n  the reader: {story.reader_position(s, main)}{story.reader_note(s)}")
        out.append("")

    quotes = [q for q in story.quotes if q["who"] in cast_set or q["to"] in cast_set]
    if quotes:
        keep = [q for q in quotes if str(q["why"]).lower() in BINDING_QUOTES]
        rest = [q for q in quotes if q not in keep]
        recent = rest[-12:]
        if len(rest) > 12 and out.cut("quotes", f"{len(rest) - 12} older quotes", "only the newest 12 go in, plus every "
                                      "oath, promise, prophecy and the like"):
            recent = rest
        head = "## Exact words on record (oaths, promises, prophecies)"
        out.part("quotes", "Exact words on record", "" if rest else "oaths, promises and prophecies always stay in",
                 [head, *[_quote_line(story, q) for q in keep], ""] if keep else [])
        out.append(head)
        shown = [q for q in quotes if q in keep or q in recent]
        if len(shown) < len(quotes):
            out.append(f"({len(quotes) - len(shown)} older lines not shown: `novel.py search` finds them)")
        for q in shown:
            out.append(_quote_line(story, q))
        out.append("")

    if story.timeline or story.chapters:
        out.part("time", "Where we are in time")
        out.append("## Where we are in time")
        prev = story.chapters.get(n - 1)
        if prev:
            out.append(f"End of ch {n - 1}: day {fmt_value(prev['day']) if prev['day'] is not None else '?'}"
                       f"{', ' + str(prev['date']) if prev['date'] else ''}"
                       f"{', at ' + str(prev['location']) if prev['location'] else ''}")
        events = story.timeline[-5:]
        if len(story.timeline) > 5 and out.cut("time", f"{len(story.timeline) - 5} older events", "only the newest 5 go in"):
            events = story.timeline
        for ev in events:
            day = f"day {fmt_value(ev['day'])}, " if ev["day"] is not None else ""
            out.append(f"- ch {ev['ch']} ({day}{ev['where'] or '?'}): {ev['event']}")
        out.append("")

    if plan.get("rejected"):
        out.left.append({"key": "", "what": "The ideas the plan rejected", "why": "showing them would suggest them"})
    parts = out.finish(problem)
    text = "\n".join(x for p in parts for x in p["lines"]).rstrip() + "\n"
    return {"text": text, "parts": parts, "left": out.left, "whole": out.whole, "problem": problem}


def build_brief(book: Book, n: int) -> tuple[str, str]:
    text = brief_parts(book, n)["text"]
    book.briefs_dir.mkdir(parents=True, exist_ok=True)
    path = book.briefs_dir / f"brief-{n:04d}.md"
    path.write_text(text, encoding="utf-8")
    return book.rel(path), text


def name_candidates(text: str, index: NameIndex) -> tuple[list[tuple[str, int]], list[tuple[str, int]]]:
    """Capitalised word runs that look like names: (unknown, partly known)."""
    mid: Counter = Counter()
    total: Counter = Counter()
    for m in CAP_RUN.finditer(text):
        words = re.sub(r"[’']s$", "", m.group(1)).split()
        if index is not None and index.known(" ".join(words)):
            continue  # e.g. the alias "the Peak"
        lead = 0
        while lead < len(words) and words[lead] in FUNCTION_WORDS:
            lead += 1
        words = words[lead:]
        if not words or all(w in TITLES or w in FUNCTION_WORDS for w in words):
            continue
        name = " ".join(words)
        total[name] += 1
        start = m.start() + len(" ".join(m.group(1).split()[:lead])) + (1 if lead else 0)
        if lead or not SENTENCE_END.search(text[max(0, start - 3):start]):
            mid[name] += 1
    unknown, partial = [], []
    for name, count in total.most_common():
        if not mid[name] or index.known(name):
            continue
        if any(index.known(w) for w in name.split()):
            partial.append((name, count))
        else:
            unknown.append((name, count))
    return unknown, partial


def ingest_prep(book: Book, n: int) -> tuple[str, str]:
    if n not in book.chapter_files():
        raise ValueError(f"chapter {n} has no file in chapters/")
    story = Story(book, upto=n - 1)
    body = book.chapter_body(n)
    index = NameIndex(story.entities)
    found = index.scan(body)
    unknown, partial = name_candidates(body, index)
    info = book.chapter_info(n) or {"meta": {}, "words": 0}
    prev = story.chapters.get(n - 1)
    out = [f"# Ingest prep: chapter {n}",
           f"Chapter file: `{book.rel(book.chapter_path(n))}` ({info['words']} words)",
           f"Write: `{book.rel(book.facts_path(n))}` in the format of `docs/facts-schema.md`.", ""]
    out += canon_warnings(book, story, n)
    if book.facts_path(n).exists():
        out.append(f"⚠ A fact file for ch {n} already exists. Update it instead of starting over.\n")
    if prev:
        out.append(f"Previous chapter ended on day {fmt_value(prev['day']) if prev['day'] is not None else '?'}"
                   f"{', ' + str(prev['date']) if prev['date'] else ''}"
                   f"{', at ' + str(prev['location']) if prev['location'] else ''}.\n")
    out.append("## Known entities named in this chapter (count)")
    for eid, c in found.most_common():
        e = story.entities[eid]
        dead = " **DEAD**" if story.is_dead(e) else ""
        out.append(f"- `{eid}` {e['name']} ×{c}{dead}: {_fields_line(e)}")
    if not found:
        out.append("(none)")
    out.append("\n## Possible new names (no card yet). Check each and make a card if it is a real entity")
    out += [f"- {nm} ×{c}" for nm, c in unknown[:40]] or ["(none spotted)"]
    if partial:
        out.append("\n## Names that partly match a known name. Same entity or a new one?")
        for nm, c in partial[:25]:
            hits = ", ".join(f"{k} `{eid}`" for k, eid, _ in name_matches(story, nm)[:3])
            out.append(f"- {nm} ×{c} ({hits})")
    out.append("\n## Open threads (touch or close these by id)")
    out += [_thread_line(story, t, n) for t in sorted(story.open_threads(), key=lambda t: t["planted"])] or ["(none)"]
    out.append("\n## Secrets (learn/reveal by id)")
    for s in story.secrets.values():
        pub = f", public since ch {s['public']}" if s["public"] else ""
        out.append(f"- `{s['id']}`: {s['text']} (known by: {', '.join(s['known_by']) or '-'}{pub}; "
                   f"reader: {s['reader'] or 'not recorded'})")
    if not story.secrets:
        out.append("(none)")
    out.append("\n## All entity ids")
    by_type: dict[str, list[str]] = {}
    for e in story.entities.values():
        alias = f" / {', '.join(e['aliases'])}" if e["aliases"] else ""
        by_type.setdefault(e["type"], []).append(f"`{e['id']}` {e['name']}{alias}")
    for t, items in sorted(by_type.items()):
        out.append(f"- **{t}**: " + "; ".join(items))
    present = [eid for eid in found if story.entities[eid]["type"] == "character"]
    out += ["", "## Starting skeleton", "```yaml", f"chapter: {n}",
            f"title: {json.dumps(str(info['meta'].get('title', '')), ensure_ascii=False)}", "pov: ", "date: ",
            f"day: {fmt_value(prev['day']) if prev and prev['day'] is not None else ''}", "location: ",
            f"payoff_type: {(book.plan().get(n) or {}).get('payoff_type') or ''}   # what the chapter delivered",
            f"hook_type: {(book.plan().get(n) or {}).get('hook_type') or ''}   # how it actually ends",
            "summary: >", "  ", f"present: [{', '.join(present)}]", "mentioned: []", "new: []", "changes: []",
            "facts: []", "relationships: []",
            "bonds: []   # small shared moments: {a: , b: , kind: joke|habit|object|favour|confidence, text: }",
            "threads: {open: [], touch: [], close: []}",
            "secrets: {new: [], learn: [], reveal: [], reader: []}   # new secrets need reader: hidden|suspects|knows",
            "timeline: []", "quotes: []", "```"]
    text = "\n".join(out) + "\n"
    book.briefs_dir.mkdir(parents=True, exist_ok=True)
    path = book.briefs_dir / f"ingest-{n:04d}.md"
    path.write_text(text, encoding="utf-8")
    return book.rel(path), text


def checkpack(book: Book, n: int) -> tuple[str, str]:
    """Canon as it stood before chapter n, for every entity chapter n touches: the continuity reviewer's input."""
    if n not in book.chapter_files():
        raise ValueError(f"chapter {n} has no file in chapters/")
    before = Story(book, upto=n - 1)
    body = book.chapter_body(n)
    plan = book.plan().get(n) or {}
    f = book.facts().get(n) or {}
    ids: list = []
    ids += as_list(f.get("pov")) + as_list(plan.get("pov")) + as_list(plan.get("cast"))
    for key in ("present", "mentioned", "new"):
        ids += as_list(f.get(key))
    ids += list(NameIndex(before.entities).scan(body))
    for key, fields in (("changes", ("id",)), ("facts", ("id",)), ("relationships", ("a", "b")),
                        ("bonds", ("a", "b")),
                        ("quotes", ("who", "to")), ("timeline", ("who",))):
        for item in as_list(f.get(key)):
            if isinstance(item, dict):
                for fld in fields:
                    ids += as_list(item.get(fld))
    sec_block = f.get("secrets") if isinstance(f.get("secrets"), dict) else {}
    for item in as_list(sec_block.get("learn")):
        if isinstance(item, dict):
            ids += as_list(item.get("who"))
    ids += as_list(f.get("location"))
    ids = [i for i in dict.fromkeys(x for x in ids if isinstance(x, str)) if i in before.entities]
    cast = set(ids)
    thread_block = f.get("threads") if isinstance(f.get("threads"), dict) else {}
    named_threads = set(str(x) for x in as_list(plan.get("threads")))
    for key in ("touch", "close"):
        for t in as_list(thread_block.get(key)):
            named_threads.add(str(t.get("id") if isinstance(t, dict) else t))
    named_secrets = {str(x.get("id")) for x in as_list(sec_block.get("learn")) + as_list(sec_block.get("reveal"))
                     if isinstance(x, dict)} | {str(x) for x in as_list(sec_block.get("reveal")) if isinstance(x, str)}

    out = [f"# Continuity pack: chapter {n}",
           f"Canon as it stood at the END of ch {n - 1}. Chapter {n} must not contradict it unless the chapter",
           "clearly shows the change happening. Chapter text: " + f"`{book.rel(book.chapter_path(n))}`.",
           f"Fact file for ch {n}: " + (f"`{book.rel(book.facts_path(n))}`" if f else "not written yet."),
           f"If you search earlier chapters or fact files, only use chapters before {n}.", ""]
    out += canon_warnings(book, before, n)
    if plan:
        out.append("## Plan for this chapter")
        out += [f"- {k}: {plan_value(v)}" for k, v in plan.items() if v and k not in PLAN_HIDDEN]
        out.append("")
    prev = before.chapters.get(n - 1)
    if prev:
        out.append(f"## End of ch {n - 1}")
        out.append(f"Day {fmt_value(prev['day']) if prev['day'] is not None else '?'}"
                   f"{', ' + str(prev['date']) if prev['date'] else ''}"
                   f"{', at ' + str(prev['location']) if prev['location'] else ''}. Summary: {prev['summary']}")
        tail = book.chapter_body(n - 1)[-1500:]
        if tail:
            out += ["Last lines:", "> " + tail.replace("\n", "\n> "), ""]
    out.append("## Entities in this chapter (all facts, full history)")
    for eid in ids:
        out.append(entity_block(before, before.entities[eid], history=10_000, facts=10_000, card_chars=0,
                                rel_ids=cast))
    bonds = [b for b in before.bonds if b["a"] in cast or b["b"] in cast]
    if bonds:
        out.append("## Shared moments on record (habits, jokes, objects)")
        out += [*[_bond_line(before, b) for b in bonds], ""]
    secrets = [s for s in before.secrets.values()
               if set(s["about"]) & cast or set(s["known_by"]) & cast or s["id"] in named_secrets]
    if secrets:
        out.append("## Secrets: who knew what before this chapter")
        for s in secrets:
            knows = ", ".join(f"{w} (ch {c})" for w, c in s["known_by"].items()) or "nobody"
            pub = f" (public since ch {s['public']})" if s["public"] else ""
            out.append(f"- `{s['id']}`: {s['text']}; known by: {knows}{pub}; "
                       f"reader: {s['reader'] or 'not recorded'}{before.reader_note(s)}")
            out += [f"    - ch {x['ch']}: {x['who']} learned it: {x['note']}" for x in s["log"] if x["note"]]
    threads = [t for t in before.threads.values()
               if (not t["closed"] and set(t["about"]) & cast) or t["id"] in named_threads]
    if threads:
        out.append("\n## Threads about these entities, or planned/touched in this chapter")
        for t in threads:
            out.append(_thread_line(before, t, n))
            out += [f"    - ch {x['ch']}: {x['note']}" for x in t["touches"] if x["note"]]
    quotes = [q for q in before.quotes if q["who"] in cast or q["to"] in cast]
    if quotes:
        out.append("\n## Exact words on record")
        out += [f"- ch {q['ch']} {q['who']}{' to ' + q['to'] if q['to'] else ''}: \"{q['text']}\"" for q in quotes]
    text = "\n".join(out) + "\n"
    book.briefs_dir.mkdir(parents=True, exist_ok=True)
    path = book.briefs_dir / f"check-{n:04d}.md"
    path.write_text(text, encoding="utf-8")
    return book.rel(path), text


def rollup_prep(book: Book, key: str) -> tuple[str, str]:
    """Collect the summaries a rollup is written from. key: an arc id, vol-<n> or ch-<start>-<end>."""
    m = re.fullmatch(r"ch-(\d+)-(\d+)", key)
    if key.startswith("vol-"):
        vn = key[4:]
        vol = next((v for v in book.outline()["volumes"] if str(v["n"]) == vn), None)
        if not vol or not vol.get("chapters"):
            raise ValueError(f"no volume {vn} with a chapter range in outline/arcs.yaml")
        s, e = vol["chapters"]
        target = book.summary_path("volume", vol["n"])
        title = f"Volume {vn}: {vol.get('title', '')}"
        words = "600-1200"
    elif m:
        s, e = int(m.group(1)), int(m.group(2))
        if s > e:
            raise ValueError("chunk start is after its end")
        target = book.summary_path("chunk", f"{s:04d}-{e:04d}")
        title = f"Chapters {s}-{e}"
        words = "200-400"
    else:
        arc = next((a for a in book.outline()["arcs"] if a["id"] == key), None)
        if not arc:
            raise ValueError(f"no arc '{key}' in outline/arcs.yaml (or use vol-<n> / ch-<start>-<end>)")
        s, e = arc["chapters"]
        target = book.summary_path("arc", key)
        title = f"Arc {arc.get('title', key)}"
        words = "300-600"
    story = Story(book, upto=e)  # canon as it stood at the end of the range, nothing later
    out = [f"# Rollup prep: {title} (ch {s}-{e})",
           f"Write `{book.rel(target)}`: {words} words. Cover what changed, who rose or fell, what was revealed,",
           "which threads opened or closed, and where everyone stands at the end. Later sessions read this INSTEAD",
           "of these chapters, so leave out nothing a later chapter could contradict.", ""]
    subs = []
    if key.startswith("vol-"):
        subs = [(f"Arc {a.get('title', a['id'])}", a["chapters"], book.summary("arc", a["id"]))
                for a in book.outline()["arcs"] if s <= a["chapters"][0] and a["chapters"][1] <= e]
    elif not m:
        subs = [(f"Chapters {cs}-{ce}", [cs, ce], book.summary("chunk", f"{cs:04d}-{ce:04d}"))
                for cs, ce in book.chunks() if s <= cs and ce <= e]
    for label, rng, text in subs:
        out += [f"## {label} (ch {rng[0]}-{rng[1]})", text or "(no summary yet: write it first)", ""]
    out.append("## Chapter summaries")
    for c in range(s, e + 1):
        ch = story.chapters.get(c)
        out.append(f"**Ch {c}{': ' + ch['title'] if ch and ch['title'] else ''}**: "
                   f"{ch['summary'] if ch else '(not ingested)'}")
    out.append("\n## Threads planted, touched or closed in this range (state as of ch " + str(e) + ")")
    for t in story.threads.values():
        if (s <= t["planted"] <= e or any(s <= x["ch"] <= e for x in t["touches"])
                or (t["closed"] and s <= t["closed"]["ch"] <= e)):
            out.append(_thread_line(story, t, e))
    out.append("\n## State changes in this range")
    for ent in story.entities.values():
        hs = [h for h in ent["history"] if s <= h["ch"] <= e]
        if hs:
            out.append(f"**{ent['name']}**")
            out += [_history_line(h) for h in hs]
    text = "\n".join(out) + "\n"
    book.briefs_dir.mkdir(parents=True, exist_ok=True)
    path = book.briefs_dir / f"rollup-{key}.md"
    path.write_text(text, encoding="utf-8")
    return book.rel(path), text


def rollup_list(book: Book) -> list[tuple[str, str, list[int]]]:
    chapters = book.chapter_numbers()
    return rollups_due(book, chapters[-1] if chapters else 0)
