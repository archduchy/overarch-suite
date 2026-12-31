"""More for working with Claude: the rest of the chapter loop as buttons, what earlier jobs cost, saved prompts, keeping
or putting back single paragraphs of a job's edits, the brief inspector, findings to tick off and rules from notes.

Nothing here starts a job. A job starts only from the Start button of the window that shows its exact prompt
(workflow.job_start). Prose and style are written only through store.safe_write, on a click, with the old text kept."""
from __future__ import annotations

import codecs
import json
import os
import re
import time
import uuid
from difflib import SequenceMatcher, unified_diff
from pathlib import Path
from statistics import median

from . import _log, action, history, reading, store, user_message, world

COST_JOBS = 10           # "the last jobs of the same kind" in the cost line
USAGE_KEYS = ("input_tokens", "output_tokens", "cache_read_input_tokens", "cache_creation_input_tokens")
SKILL = "the novel-chapter skill (.claude/skills/novel-chapter/SKILL.md)"


# ---- shared ----------------------------------------------------------------------------------------------------------
def _int(v, what: str) -> int:
    if isinstance(v, bool):
        raise ValueError(f"{what} must be a number")
    try:
        return int(v)
    except (TypeError, ValueError, OverflowError):
        raise ValueError(f"{what} must be a number") from None


def _text(v, what: str, cap: int, need: bool = True, line: bool = True) -> str:
    """Typed text, trimmed; one line unless `line` is False."""
    if v is None:
        v = ""
    if not isinstance(v, str):
        raise ValueError(f"{what} must be text")
    out = " ".join(v.split()) if line else v.replace("\r\n", "\n").strip()
    if need and not out:
        raise ValueError(f"Write {what} first")
    if len(out) > cap:
        raise ValueError(f"{what[:1].upper() + what[1:]} is too long (the limit is {cap} characters)")
    return out


# ---- the rest of the chapter loop as buttons (S36) -------------------------------------------------------------------
LOOP = ("plan", "craft", "coldread", "ingest", "rollup")


def loop_step(book, pl: dict, kind: str, n=None) -> dict:
    """What a loop step would work on now: {n, key, range, blocked, warnings, note}. `pl` is workflow.pipeline_data."""
    last, waiting, rows = pl["last"], pl["not_ingested"], {r["n"]: r for r in pl["rows"]}
    out = {"n": None, "key": None, "range": None, "blocked": None, "warnings": [], "note": ""}
    if kind == "plan":
        plan = book.plan()
        k = last + 1
        while k in plan:
            k += 1
        out.update(n=k, note=f"Chapter {k}, the first one without a plan. Claude writes a proposal for you to approve.")
        if waiting:
            out["blocked"] = f"Chapter {waiting[0]} is not ingested yet. Ingest it first, so the plan rests on what happened."
    elif kind in ("craft", "coldread"):
        if n is None:
            n = last or None
        elif n not in rows or not rows[n]["written"]:
            raise ValueError("pick a written chapter")
        out["n"] = n
        out["note"] = ("Quotes the lines that hurt, read-only." if kind == "craft"
                       else "A first-time reader's diary, saved in reader/.")
        if n is None:
            out["blocked"] = "No chapter is written yet."
        elif kind == "craft" and rows[n]["steps"]["audited"] != "done":
            out["warnings"].append(f"The audit for chapter {n} is missing or older than the chapter. It counts the things "
                                   "this check leaves out.")
        elif kind == "coldread" and rows[n]["cold_read"]:
            out["warnings"].append(f"Chapter {n} already has a diary. It moves to briefs/reader-{n:04d}-old.yaml, so the "
                                   "reader starts fresh.")
    elif kind == "ingest":
        first = waiting[0] if waiting else None
        if n is None:
            n = first
        elif n not in rows or not rows[n]["written"]:
            raise ValueError("pick a written chapter")
        out["n"] = n
        if n is None:
            out["blocked"] = "Every written chapter is ingested." if last else "No chapter is written yet."
        elif first is not None and n > first:
            out["blocked"] = f"Chapter {first} is not ingested yet. Chapters are ingested in order."
        elif n != first:
            out["warnings"].append(f"Chapter {n} is already ingested. Claude updates its fact file.")
        if n is not None:
            out["note"] = f"Chapter {n}: records what happened in facts/{n:04d}.yaml and makes new cards."
            step = rows[n]["steps"]
            if step["checked"] != "done":
                out["warnings"].append(f"Chapter {n} has no fresh continuity check. Ingest makes its mistakes canon.")
    elif kind == "rollup":
        from ..brief import rollup_list
        from ..lint import prep_key
        due = sorted(rollup_list(book), key=lambda d: (["chunk", "arc", "volume"].index(d[0]), d[2][0]))
        if not due:
            out["blocked"] = "No rollup is due."
        else:
            what, key, (s, e) = due[0]
            out.update(key=prep_key(what, key), range=[s, e],
                       note=f"Summary of chapters {s} to {e} ({what}){f', {len(due)} due' if len(due) > 1 else ''}.")
            late = [k for k in waiting if s <= k <= e]
            if late:
                out["blocked"] = f"Chapter {late[0]} is not ingested yet, and the rollup covers it."
    else:
        raise ValueError(f"unknown step: {kind}")
    return out


def loop_job(book, pl: dict, kind: str, n, rel: str) -> dict:
    """A loop step with its exact prompt. The cold reader's prompt names only the book folder, the number and the pack."""
    step = loop_step(book, pl, kind, n)
    n, slug = step["n"], book.slug
    if step["blocked"] and n is None and step["key"] is None:
        raise ValueError(step["blocked"])
    num = f"{n:04d}" if n else ""
    cmd = f"python novel.py --book {slug}"
    if kind == "plan":
        done = f"Chapters 1-{pl['last']} are written and ingested." if pl["last"] else "No chapter is written yet."
        text = (f"Plan chapter {n} of the novel in {rel} (book slug `{slug}`), as in step 1 of {SKILL}: run the "
                f"`story-planner` agent for chapter {n} only. {done} Write the "
                f"proposal in {rel}/outline/ (plan.yaml, or the script that makes it when there is one) and run "
                f"`{cmd} lint`. Do not change the plan of any other chapter, write no prose, and do not brief, ingest or "
                "publish anything. End with the plan in plain words, the options at any key turn, and what needs my "
                "decision: I approve it before the chapter is written.")
    elif kind == "craft":
        text = (f"Craft check of chapter {n} of the novel in {rel} (book slug `{slug}`): do job 1, the span review, exactly "
                f"as .claude/agents/craft-judge.md describes it, on {rel}/chapters/{num}.md. You can only read files. "
                "Copy every quote word for word from the chapter, worst first, with the category and one short reason, and "
                "end with the reader-pull score. Rewrite nothing.")
    elif kind == "coldread":
        text = (f"Run the `cold-reader` agent on chapter {n} of the novel in {rel}. Give it exactly three things and "
                f"nothing else: the book folder {rel}, the chapter number {n}, and the pack briefs/read-{num}.md in that "
                "folder (made by the app just now). Do not open any other file of the book yourself, and tell the agent "
                f"nothing about the story. It writes {rel}/reader/{num}.yaml. When it is done, check that the file is "
                "there and report what the diary says, unchanged. Edit nothing else.")
    elif kind == "ingest":
        text = (f"Ingest chapter {n} of the novel in {rel} (book slug `{slug}`), as in step 11 of {SKILL}: run the "
                f"`ingester` agent on chapter {n} only. It writes {rel}/facts/{num}.yaml and any new cards in canon/. Then "
                f"run `{cmd} lint --chapter {n}` and fix the errors that fact file caused. Never change the chapter's "
                "prose, never invent details the text does not give, and do not touch any other chapter. End with a short "
                "report: new cards, threads, secrets, and anything uncertain.")
    else:
        key = step["key"]
        text = (f"Write one rollup summary for the novel in {rel} (book slug `{slug}`), as in step 12 of {SKILL}: run "
                f"`{cmd} rollup --prep {key}`, read the file it makes, and write the summary file it names, at the length "
                f"it asks for. Use only what the prep file and the chapters it covers say. Then run `{cmd} lint`. Write "
                "only that one summary and change nothing else. End with the path of the file.")
    return {**step, "prompt": text, "edit": kind != "craft"}


@action("claudeplus.steps")
def steps(ctx, book: str) -> dict:
    """The five loop buttons: what each would work on, and why it cannot run yet."""
    from .workflow import pipeline_data
    e = ctx._entry(book)
    pl = pipeline_data(e["book"], e["story"])
    return {"steps": {k: loop_step(e["book"], pl, k) for k in LOOP}}


# ---- what earlier jobs cost (S37) ------------------------------------------------------------------------------------
def _tokens(job: dict) -> int:
    from .workflow import _num
    u = job.get("usage") if isinstance(job.get("usage"), dict) else {}
    return sum(int(_num(u.get(k)) or 0) for k in USAGE_KEYS)


def _spread(values: list) -> dict | None:
    return {"median": median(values), "min": min(values), "max": max(values)} if values else None


def job_cost(kind: str, path: str, chapter=None) -> dict:
    """Median and range of the last finished jobs of this kind, and this chapter's total, from the saved records only."""
    from .workflow import _int as as_int, _num, _saved_jobs
    real = [x for x in _saved_jobs() if not x.get("dry") and _tokens(x) > 0]
    same = [x for x in real if x.get("kind") == kind and x.get("state") == "done"][-COST_JOBS:]
    mins = [(b - a) / 60 for a, b in ((_num(x.get("started")), _num(x.get("ended"))) for x in same)
            if a is not None and b is not None and b >= a]
    out = {"jobs": len(same), "tokens": _spread([_tokens(x) for x in same]), "minutes": _spread(mins), "chapter": None}
    if chapter is not None:
        def key(p):
            return os.path.normcase(str(Path(str(p or "")).resolve()))
        here = key(path)
        mine = [x for x in real if as_int(x.get("chapter")) == chapter and key(x.get("book")) == here]
        out["chapter"] = {"ch": chapter, "jobs": len(mine), "tokens": sum(_tokens(x) for x in mine)}
    return out


# ---- saved prompts (S38) ---------------------------------------------------------------------------------------------
BLANKS = ("book", "chapter", "character")
_BLANK = re.compile(r"\{(book|chapter|character)\}", re.I)
MAX_PROMPTS = 200


def _prompt_list(data) -> list[dict]:
    items = data.get("prompts") if isinstance(data, dict) else None
    return [{"id": str(x["id"]), "name": str(x.get("name") or "Prompt"), "text": x["text"],
             "blanks": sorted({b.lower() for b in _BLANK.findall(x["text"])}, key=BLANKS.index)}
            for x in (items if isinstance(items, list) else [])
            if isinstance(x, dict) and x.get("id") and isinstance(x.get("text"), str)]


def _prompt(id) -> dict:
    hit = next((x for x in _prompt_list(store.read(store.global_file("prompts"), {})) if x["id"] == str(id)), None)
    if not hit:
        raise ValueError("That saved prompt is gone")
    return hit


@action("claudeplus.prompts")
def prompts(ctx) -> dict:
    return {"prompts": sorted(_prompt_list(store.read(store.global_file("prompts"), {})), key=lambda x: x["name"].lower())}


@action("claudeplus.prompt_save")
def prompt_save(ctx, name: str, text: str, id: str | None = None) -> dict:
    """Add a saved prompt, or change the one with this id. Two prompts never share a name."""
    name, text = _text(name, "a name", 80), _text(text, "the prompt", 8000, line=False)
    new = str(id) if id else uuid.uuid4().hex[:12]

    def apply(cur):
        cur = cur if isinstance(cur, dict) else {}
        items = [x for x in (cur.get("prompts") if isinstance(cur.get("prompts"), list) else []) if isinstance(x, dict)]
        if any(str(x.get("name") or "").lower() == name.lower() and str(x.get("id")) != new for x in items):
            raise ValueError(f"There is already a prompt called {name}")
        old = next((x for x in items if str(x.get("id")) == new), None)
        if id and old is None:
            raise ValueError("That saved prompt is gone")
        if old is None:
            if len(items) >= MAX_PROMPTS:
                raise ValueError(f"There are already {MAX_PROMPTS} saved prompts. Delete one first")
            old = {"id": new}
            items.append(old)
        old.update(name=name, text=text)
        return {**cur, "prompts": items}
    store.update(store.global_file("prompts"), apply, {"prompts": []})
    return {"ok": True, "id": new}


@action("claudeplus.prompt_delete")
def prompt_delete(ctx, id: str) -> dict:
    _prompt(id)
    store.update(store.global_file("prompts"), lambda cur: {**cur, "prompts": [
        x for x in cur.get("prompts", []) if not (isinstance(x, dict) and str(x.get("id")) == str(id))]}, {"prompts": []})
    return {"ok": True}


@action("claudeplus.prompt_form")
def prompt_form(ctx, book: str, id: str, n=None) -> dict:
    """The blanks of a saved prompt with what they can be. Characters are the ones on the page by chapter n."""
    p = _prompt(id)
    bk = ctx.book(book)
    out = {**p, "book": bk.title, "chapter": None, "characters": []}
    st, n = world._story_at(ctx, book, n)
    out["chapter"] = max(1, n)
    if "character" in p["blanks"]:
        out["characters"] = sorted({e["name"] for e in st.entities.values() if e["type"] == "character"
                                    and e["first"] is not None and e["first"] <= n}, key=str.lower)
    return out


@action("claudeplus.prompt_fill")
def prompt_fill(ctx, book: str, id: str, values: dict | None = None) -> dict:
    """The exact text of a saved prompt with its blanks filled in. Every blank needs something."""
    p = _prompt(id)
    if values is not None and not isinstance(values, dict):
        raise ValueError("the blanks are not readable")
    got = {}
    for b in p["blanks"]:
        v = (values or {}).get(b)
        if b == "book" and v in (None, ""):
            v = ctx.book(book).title
        if b == "chapter":
            v = str(_int(v, "the chapter"))
            if int(v) < 1:
                raise ValueError("the chapter must be 1 or more")
        got[b] = _text(v, {"book": "the book", "character": "a character"}.get(b, b), 200)
    text = _BLANK.sub(lambda m: got[m.group(1).lower()], p["text"])
    if len(text) > 8000:
        raise ValueError("The prompt is too long with the blanks filled in (the limit is 8000 characters)")
    return {"text": text, "name": p["name"]}


# ---- accept a job's edits one by one (S34) ---------------------------------------------------------------------------
MAX_EDIT_FILE = 2_000_000
MAX_HUNKS = 400          # shown on one page; a file with more is put back whole
PAIR_MAX = 60            # paragraphs on each side that are matched one to one


def _decode(raw: bytes) -> tuple[str, bool]:
    """(text, had a byte order mark). Raises ValueError for a file that is not text."""
    bom = raw.startswith(codecs.BOM_UTF8)
    try:
        text = raw[3 if bom else 0:].decode("utf-8")
    except UnicodeDecodeError:
        text = "\0"
    if "\0" in text or len(raw) > MAX_EDIT_FILE:
        raise ValueError("This file is not text, or too big to go through by paragraph. Restore it whole instead.")
    return text, bom


def _units(text: str, prose: bool) -> list[str]:
    """The text cut into paragraphs (prose) or lines (YAML and the like), each with the line breaks after it."""
    lines = re.findall(r"[^\r\n]*(?:\r\n|\r|\n)|[^\r\n]+\Z", text)
    if not prose:
        return lines
    out: list[str] = []
    gap = True                                # the last line added was blank: a line with words starts a new paragraph
    for x in lines:
        if x.strip() and gap or not out:
            out.append(x)
        else:
            out[-1] += x
        gap = not x.strip()
    return out


def _bare(u: str) -> str:
    return "\n".join(x.rstrip() for x in u.splitlines()).strip("\n")


def _alike(a: str, b: str) -> float:
    """0 to 1: how much of the two paragraphs' words is shared."""
    x, y = a.lower().split(), b.lower().split()
    return SequenceMatcher(None, x, y, autojunk=False).ratio() if x and y else 0.0


def _hunks(old: list[str], new: list[str], prose: bool) -> list[dict]:
    """The differences, in order: {old: [i, j], new: [i, j]} as ranges of units. Paragraphs are matched one to one."""
    a, b = [_bare(u) for u in old], [_bare(u) for u in new]
    out = []
    for tag, i1, i2, j1, j2 in SequenceMatcher(None, a, b, autojunk=False).get_opcodes():
        if tag == "equal":
            continue
        ni, nj = i2 - i1, j2 - j1
        if not prose or tag != "replace" or ni * nj == 1 or max(ni, nj) > PAIR_MAX:
            out.append({"old": [i1, i2], "new": [j1, j2]})
            continue
        # best order-keeping match of similar paragraphs
        sim = [[_alike(a[i1 + i], b[j1 + j]) for j in range(nj)] for i in range(ni)]
        best = [[0.0] * (nj + 1) for _ in range(ni + 1)]
        for i in range(ni - 1, -1, -1):
            for j in range(nj - 1, -1, -1):
                pair = sim[i][j] + best[i + 1][j + 1] if sim[i][j] >= .3 else -1.0
                best[i][j] = max(best[i + 1][j], best[i][j + 1], pair)
        pairs, i, j = [], 0, 0
        while i < ni and j < nj:
            if sim[i][j] >= .3 and best[i][j] == sim[i][j] + best[i + 1][j + 1]:
                pairs.append((i, j))
                i, j = i + 1, j + 1
            elif best[i][j] == best[i + 1][j]:
                i += 1
            else:
                j += 1
        pi = pj = 0
        for i, j in [*pairs, (ni, nj)]:
            if i > pi or j > pj:
                out.append({"old": [i1 + pi, i1 + i], "new": [j1 + pj, j1 + j]})
            if i < ni:
                out.append({"old": [i1 + i, i1 + i + 1], "new": [j1 + j, j1 + j + 1]})
            pi, pj = i + 1, j + 1
    return out


def _mix(old: list[str], new: list[str], hunks: list[dict], back: set[int], eol: str, prose: bool) -> str:
    """The new text with the hunks in `back` as they were. Line breaks follow the file as it is now."""
    parts, pos = [], 0
    for k, h in enumerate(hunks):
        parts += new[pos:h["new"][0]]
        parts += [re.sub(r"\r\n|\r|\n", eol, u) for u in old[h["old"][0]:h["old"][1]]] if k in back \
            else new[h["new"][0]:h["new"][1]]
        pos = h["new"][1]
    parts += new[pos:]
    gap = eol * 2 if prose else eol
    for i, u in enumerate(parts[:-1]):        # a paragraph that was last in its file has no blank line after it
        have = len(re.findall(r"\r\n|\r|\n", u[len(u.rstrip()):]))
        if have * len(eol) < len(gap):
            parts[i] = u.rstrip("\r\n") + gap
    text = "".join(parts)
    whole = "".join(new)
    return text.rstrip("\r\n") + whole[len(whole.rstrip("\r\n")):] if text.strip() else text


def _job_file(id: str, rel: str) -> dict:
    """One changed file of a job: its path now, both texts as units, and the differences."""
    from .workflow import _job_rec
    rec = _job_rec(id)
    if not rec.get("snapshot"):
        raise ValueError("This job has no backup to compare with")
    rel = str(rel).replace("\\", "/")
    if rel.startswith("/") or ".." in rel.split("/") or ":" in rel:
        raise ValueError("bad file name")
    zf, man = history._snap(rec["snapshot"])
    with zf:
        folder = store.check(man["folder"])
        target = store.check(folder / rel)
        if folder not in target.parents:
            raise ValueError("bad file name")
        if rel not in man["files"]:
            raise ValueError("The job added this file. Remove it whole, or keep it.")
        before = zf.read("files/" + rel)
    if not target.is_file():
        raise ValueError("This file is gone. Restore it whole instead.")
    stamp = store.stamp(target)
    raw = target.read_bytes()
    (a, _), (b, bom) = _decode(before), _decode(raw)
    prose = target.suffix.lower() in (".md", ".txt", ".markdown")
    old, new = _units(a, prose), _units(b, prose)
    eols = re.findall(r"\r\n|\n|\r", b) or re.findall(r"\r\n|\n|\r", a) or ["\n"]
    return {"rec": rec, "rel": rel, "target": target, "stamp": stamp, "before": before, "now": raw, "bom": bom, "old": old,
            "new": new, "prose": prose, "eol": max(set(eols), key=eols.count), "hunks": _hunks(old, new, prose)}


def _unreadable(suffix: str, text: str) -> str | None:
    """Why a YAML, JSON or front matter file could not be read any more, or None."""
    from ..book import BookError, parse_yaml, split_frontmatter
    try:
        if suffix in (".yaml", ".yml"):
            parse_yaml(text, "the file")
        elif suffix == ".json":
            json.loads(text)
        elif suffix == ".md":
            split_frontmatter(text, "the file")
    except (BookError, ValueError) as exc:
        return str(exc)
    return None


@action("claudeplus.edits")
def edits(ctx, id: str, rel: str) -> dict:
    """What a job changed in one text file, paragraph by paragraph (line by line in YAML): old beside new."""
    f = _job_file(id, rel)
    ctx.book(f["rec"]["book"])
    out, pos = [], 0
    for k, h in enumerate(f["hunks"][:MAX_HUNKS]):
        out.append({"i": k, "same": h["new"][0] - pos, "old": "".join(f["old"][h["old"][0]:h["old"][1]]).strip("\r\n"),
                    "new": "".join(f["new"][h["new"][0]:h["new"][1]]).strip("\r\n")})
        pos = h["new"][1]
    return {"id": id, "rel": f["rel"], "stamp": f["stamp"], "book": f["rec"]["book"], "hunks": out,
            "after": len(f["new"]) - pos, "total": len(f["hunks"]), "unit": "paragraph" if f["prose"] else "line",
            "too_many": len(f["hunks"]) > MAX_HUNKS, "same": f["before"] == f["now"]}


@action("claudeplus.edits_save")
def edits_save(ctx, id: str, rel: str, stamp: str, back: list) -> dict:
    """Write the file with the differences in `back` as they were before the job. The text it replaces goes to history."""
    from .workflow import RUNNER
    if RUNNER.running():
        raise ValueError("Wait until the job has finished (or stop it) before you save")
    f = _job_file(id, rel)
    ctx.book(f["rec"]["book"])
    if not stamp or str(stamp) != f["stamp"]:
        raise store.Stale(f"{f['target'].name} changed on disk since it was opened; open it again")
    if not isinstance(back, list) or not back:
        raise ValueError("Pick at least one paragraph to put back")
    if len(f["hunks"]) > MAX_HUNKS:
        raise ValueError("This file has too many differences to go through. Restore it whole instead.")
    pick = {_int(k, "the paragraph") for k in back}
    if not pick <= set(range(len(f["hunks"]))):
        raise ValueError("That paragraph is not in the list")
    if len(pick) == len(f["hunks"]):
        data = f["before"]                    # everything put back: the file exactly as it was
    else:
        text = _mix(f["old"], f["new"], f["hunks"], pick, f["eol"], f["prose"])
        suffix = f["target"].suffix.lower()
        why = _unreadable(suffix, text)
        if why and not _unreadable(suffix, "".join(f["new"])):
            raise ValueError(f"Not saved: with these choices the file could no longer be read ({why})")
        data = (codecs.BOM_UTF8 if f["bom"] else b"") + text.encode("utf-8")
    r = store.safe_write(f["target"], data, f["stamp"], reason=f"some edits of the job of {history.when(id)} put back")
    return {**r, "rel": f["rel"], "put_back": len(pick), "kept": len(f["hunks"]) - len(pick)}


# ---- the brief inspector (S35) ---------------------------------------------------------------------------------------
def _brief_of(ctx, book: str, ch: int) -> dict:
    from ..brief import brief_parts
    st = ctx.story(book)
    if st.upto != ch - 1:
        st = None                             # not the memoised story: replay to the chapter before this one
    return brief_parts(ctx.book(book), ch, st)


@action("claudeplus.brief")
def brief(ctx, book: str, n=None) -> dict:
    """The brief of the chapter after the slider in parts, with what was left out. Builds it without writing a file."""
    from ..brief import tokens
    bk = ctx.book(book)
    written = bk.chapter_numbers()
    last = written[-1] if written else 0
    ch = last + 1 if n is None else max(0, min(_int(n, "the chapter"), last)) + 1
    d = _brief_of(ctx, book, ch)
    parts = []
    for p in d["parts"]:
        if not p["key"] or not p["text"].strip():
            continue
        now = "\n".join(p["lines"]).strip()
        parts.append({"key": p["key"], "title": p["title"], "text": p["text"].strip(), "locked": p["locked"],
                      "dropped": p["dropped"], "tokens": tokens(p["text"]),
                      "stays": now if p["dropped"] else "", "now": tokens(now) if p["dropped"] else tokens(p["text"])})
    whole = [{"key": k, "what": w or f"The full text of chapter {k[5:]}"} for k, w in d["whole"].items()
             if w or k.startswith("text:")]
    return {"ch": ch, "last": last, "written": ch in written, "planned": ch in bk.plan(), "tokens": tokens(d["text"]),
            "parts": parts, "left": d["left"], "whole": whole, "problem": d["problem"],
            "file": f"briefs/brief-{ch:04d}.md", "made": (bk.path / "briefs" / f"brief-{ch:04d}.md").is_file()}


@action("claudeplus.brief_set")
def brief_set(ctx, book: str, ch: int, key: str, how: str = "") -> dict:
    """Pin a part (nothing of it is cut), drop it, or ("") leave it to the brief again. For this chapter only."""
    bk, ch, key = ctx.book(book), _int(ch, "the chapter"), str(key or "")
    if how not in ("pin", "drop", ""):
        raise ValueError("choose pin or drop")
    last = max(bk.chapter_numbers(), default=0)
    if not 1 <= ch <= last + 1:
        raise ValueError(f"There is no brief for chapter {ch} yet")
    f = store.book_file(bk, "brief")
    if how:
        d = _brief_of(ctx, book, ch)
        part = next((p for p in d["parts"] if key and p["key"] == key and p["text"].strip()), None)
        if how == "drop":
            if part is None:
                raise ValueError("That part is not in this brief")
            if part["locked"]:
                raise ValueError(f"{part['title']} can't be dropped: {part['locked']}")
        elif not key or key not in d["whole"] and not any(x["key"] == key for x in d["left"]):
            raise ValueError("Nothing of that part was left out, so there is nothing to pin")

    def apply(cur):
        cur = cur if isinstance(cur, dict) else {}
        all_ = dict(cur["chapters"]) if isinstance(cur.get("chapters"), dict) else {}
        here = all_.get(str(ch)) if isinstance(all_.get(str(ch)), dict) else {}
        new = {k: [str(x) for x in (here.get(k) if isinstance(here.get(k), list) else []) if str(x) != key]
               for k in ("pin", "drop")}
        if how:
            new[how].append(key)
        all_.pop(str(ch), None)
        if new["pin"] or new["drop"]:
            all_[str(ch)] = {k: v for k, v in new.items() if v}
        return {**cur, "chapters": all_}
    if how or f.is_file():
        store.update(f, apply, {})
    return {"ok": True}


# ---- findings to tick off (S33) --------------------------------------------------------------------------------------
SOURCES = {"audit": "Audit", "judge": "Craft check", "continuity": "Continuity", "reader": "Cold reader",
           "session": "Session"}   # "session": suggestions a Claude session puts on the list through the link
STATES = ("open", "accepted", "rejected", "done")
MAX_FINDINGS = 12000
MAX_REPORT = 200_000
_FOLD = str.maketrans({"\u2018": "'", "\u2019": "'", "\u201c": '"', "\u201d": '"', "\u2026": "...", "\u2013": "-", "\u2014": "-",
                       "*": None})
_QUOTED = re.compile(r'\u201c([^\u201c\u201d\n]{3,600})\u201d|(?<![\w"])"([^"\n]{3,600})"(?!\w)')
_SEV = re.compile(r"\b(high|medium|low)\b", re.I)


def _fold(text: str) -> tuple[str, list[int]]:
    """Text with straight quotes, single spaces and no asterisks, and the place of every character in `text`."""
    out, idx, space = [], [], True
    for i, c in enumerate(text):
        if c.isspace():
            if space:
                continue
            c = " "
        space = c == " "
        for x in c.translate(_FOLD):
            out.append(x)
            idx.append(i)
    return "".join(out), idx


class _Finder:
    """Finds quotes in one chapter, whatever its quote marks, spaces and italics are."""

    def __init__(self, body: str):
        self.body = body
        self.text, self.idx = _fold(body)
        self.lower = self.text.lower()

    def find(self, quote: str) -> tuple[int, int] | None:
        q = _fold(quote)[0].strip()
        tries = [q, *sorted((x.strip() for x in re.split(r"\s*\[?\.\.\.+\]?\s*", q) if len(x.strip()) >= 12), key=len, reverse=True)[:2]]
        for t in tries:
            t = t.strip()
            if not t:
                continue
            i = self.text.find(t)
            if i < 0 and len(t) >= 12:
                i = self.lower.find(t.lower())
                if i < 0 and t[-1] in ",.;:":       # "a quote," in a report for "a quote." in the chapter
                    i = self.lower.find(t[:-1].lower())
                    t = t[:-1]
            if i >= 0:
                return self.idx[i], self.idx[i + len(t) - 1] + 1
        return None


def _key(quote: str, text: str = "") -> str:
    return _fold(quote)[0].strip().lower() or "=" + _fold(text)[0].strip().lower()[:80]


def _plain(t: str) -> str:
    return " ".join(re.sub(r"[*`]+|^\s*(?:[-+>]|\d+[.)]|#+)\s+", " ", t).split())


def split_report(text: str, finder: _Finder | None, only_found: bool = False) -> tuple[list[dict], int]:
    """A report cut into findings by its quotes: ([{quote, text, kind}], parts without a usable quote). A part is a list
    item, a table row or a paragraph. A quote that is in the chapter comes first; a part with none keeps its longest.
    Of a checklist (points marked PASS or FAIL) only the failed points count, with the lines indented under them."""
    parts, cur = [], []
    for line in text.replace("\r\n", "\n").replace("\r", "\n").split("\n"):
        starts = re.match(r"\s{0,3}(?:[-*+]|\d+[.)])\s+\S|\s*\||#{1,6}\s", line)
        if cur and (starts or not line.strip()):
            parts.append("\n".join(cur))
            cur = []
        if line.strip():
            cur.append(line)
    if cur:
        parts.append("\n".join(cur))
    out, without, head, failed, point = [], 0, "", False, ""
    checklist = len(re.findall(r"\b(?:PASS|FAIL)(?:ED|S)?\b", text)) >= 3
    for p in parts:
        if re.match(r"#{1,6}\s", p):
            head, failed = _plain(p)[:60], False
            continue
        if checklist:
            nested, fail = p[0].isspace() and not p.lstrip().startswith("|"), re.search(r"\bFAIL(?:ED|S)?\b", p)
            if not fail and not (nested and failed):
                failed = failed and nested
                continue
            failed = True
            if fail:                          # "57 PASS for the voice, FAIL on the dose: ...": the quotes after FAIL
                number = re.match(r"\s*(?:[-*+]\s+)?\**(\d{1,3})\b", p)
                point = f"Check {number.group(1)}" if number else ""
                if not p.lstrip().startswith("|"):
                    p = p[fail.start():]
        quotes = [a or b for a, b in _QUOTED.findall(p)]
        if p.lstrip().startswith(">"):
            quotes.append(_plain(p))
        if not checklist and re.search(r"\bPASS(?:ED)?\b", p) and not re.search(r"\bFAIL|NEEDS FIXES", p):
            quotes = []
        found = [q for q in quotes if finder and finder.find(q)]
        found = [q for q in found if len(re.findall(r"\w+", q)) > 1] or found[:1]   # "too" alone points nowhere
        use = list(dict.fromkeys(found))[:5] or ([] if only_found else sorted(quotes, key=len, reverse=True)[:1])
        if not use:
            without += not re.search(r"^\W*(?:PASS|NEEDS FIXES)\W*$", p.strip())
            continue
        sev, bold = _SEV.search(_QUOTED.sub("", p)[:60]), re.match(r"\s*(?:[-+*]\s|\d+[.)]\s)?\s*\*\*(.{2,40}?)\*\*", p)
        kind = point if point else sev.group(1).capitalize() if sev else bold.group(1).strip(" :.") if bold else head
        out += [{"quote": q.strip()[:600], "text": _plain(p)[:600], "kind": kind[:60]} for q in use]
    return out, without


def _findings(book, strict: bool = False) -> list[dict]:
    raw = store.read(store.book_file(book, "findings"), {}, strict=strict)
    items = raw.get("items") if isinstance(raw, dict) else None
    return [x for x in (items if isinstance(items, list) else []) if isinstance(x, dict) and x.get("id")
            and isinstance(x.get("ch"), int) and x.get("state") in STATES]


def _finder(book, ch: int) -> _Finder:
    return _Finder(reading._chapter(book, ch)["body"])


def _written(book, ch) -> int:
    ch = _int(ch, "the chapter")
    if ch not in book.chapter_files():
        raise ValueError(f"Chapter {ch} is not written yet")
    return ch


def _merge(book, ch: int, found: dict[str, list[dict]], auto: bool) -> dict:
    """Add findings per source. What was decided stays. Findings of an automatic source that are gone and were never
    decided are taken off the list."""
    added = gone = 0

    def apply(cur):
        nonlocal added, gone
        cur = cur if isinstance(cur, dict) else {}
        items = [x for x in (cur.get("items") if isinstance(cur.get("items"), list) else []) if isinstance(x, dict)]
        for source, new in found.items():
            have = {_key(str(x.get("quote") or ""), str(x.get("text") or "")): x for x in items
                    if x.get("ch") == ch and x.get("source") == source}
            keys = set()
            for f in new:
                k = _key(f["quote"], f["text"])
                if k in keys:
                    continue
                keys.add(k)
                if k in have:
                    if have[k].get("state") == "open":
                        have[k].update(text=f["text"], kind=f["kind"])
                    continue
                if len(items) >= MAX_FINDINGS:
                    raise ValueError(f"The list holds {MAX_FINDINGS} findings. Clear the finished ones first")
                added += 1
                items.append({"id": uuid.uuid4().hex[:12], "ch": ch, "source": source, "auto": auto, "state": "open",
                              "reason": "", "added": time.strftime("%Y-%m-%d"), **f})
            if auto:
                keep = [x for x in items if not (x.get("ch") == ch and x.get("source") == source and x.get("auto")
                                                 and x.get("state") == "open"
                                                 and _key(str(x.get("quote") or ""), str(x.get("text") or "")) not in keys)]
                gone += len(items) - len(keep)
                items = keep
        return {**cur, "items": items}
    store.update(store.book_file(book, "findings"), apply, {})
    return {"added": added, "gone": gone}


def _audit_findings(book, ch: int) -> list[dict]:
    from ..audit import _num, audit_chapter
    out = []
    for f in audit_chapter(book, ch)[1]:
        if not f.flagged:
            continue
        text = f"{f.label}: {_num(f.value)} {f.unit}, the limit is {_num(f.limit)}" + (f". {f.detail}" if f.detail else "")
        for q in f.quotes or [""]:
            q = re.sub(r"^\u00b6\d+:\s*", "", q)
            q = re.sub(r"\s*\(\u00d7\d+\)$", "", q)
            out.append({"quote": q, "text": text[:600], "kind": f.label[:60]})
    return out


def _diary_findings(diary: dict, finder: _Finder) -> list[dict]:
    from ..book import as_list
    from ..reader import LISTS, entry_text
    out = []
    for key, label in LISTS:
        for x in as_list(diary.get(key)):
            if isinstance(x, dict) and x.get("quote"):
                out.append({"quote": str(x["quote"])[:600], "text": str(x.get("why") or x.get("text") or label)[:600],
                            "kind": label})
            elif x:
                said = entry_text(x)
                hit = next((q for q in (a or b for a, b in _QUOTED.findall(said)) if finder.find(q)), None)
                if hit:
                    out.append({"quote": hit[:600], "text": _plain(said)[:600], "kind": label})
    return out


def _job_report(book, kind: str, ch: int) -> str:
    """What Claude said at the end of the last finished job of this kind for this chapter ("" when there is none)."""
    from .workflow import _saved_jobs
    here = os.path.normcase(str(Path(book.path).resolve()))
    for x in reversed(_saved_jobs()):
        if (x.get("kind") != kind or x.get("chapter") != ch or x.get("dry") or x.get("state") != "done"
                or os.path.normcase(str(Path(str(x.get("book") or "")).resolve())) != here):
            continue
        if not re.fullmatch(r"\d{8}-\d{6}-\d{3}-[a-z]+", str(x.get("id"))):
            return ""
        try:
            with open(store.PATHS["appdata"] / "jobs" / f"{x['id']}.jsonl", encoding="utf-8", errors="replace") as fh:
                for line in fh:
                    if '"result"' in line:
                        ev = json.loads(line)
                        if isinstance(ev, dict) and ev.get("type") == "result":
                            return str(ev.get("result") or "")[:MAX_REPORT]
        except FileNotFoundError:
            pass
        except (OSError, ValueError) as exc:
            _log(f"_job_report, {x['id']}: {exc}")
        return ""
    return ""


@action("claudeplus.findings")
def findings(ctx, book: str, n=None, ch=None) -> dict:
    """The findings of chapter `ch` (default: the one on the slider `n`; never a later one), each with its place in the text now, and how many every chapter has."""
    bk = ctx.book(book)
    files = bk.chapter_numbers()
    last = files[-1] if files else 0
    n = last if n is None else max(0, min(_int(n, "the chapter"), last))
    files = [k for k in files if k <= n]
    ch = files[-1] if files and ch not in files else ch if files else None
    counts: dict[int, dict] = {}
    here = []
    for x in _findings(bk):
        if x["ch"] > n:
            continue
        c = counts.setdefault(x["ch"], {"ch": x["ch"], **{s: 0 for s in STATES}})
        c[x["state"]] += 1
        if x["ch"] == ch:
            here.append(x)
    out, finder = [], None
    if here:
        body = reading._chapter(bk, ch)["body"]
        finder = _Finder(body)
        for x in here:
            q = str(x.get("quote") or "")
            hit = finder.find(q) if q else None
            out.append({**{k: x.get(k) or "" for k in ("id", "source", "kind", "text", "state", "reason")}, "quote": q,
                        "ch": ch, "s": reading._u16(body, hit[0]) if hit else None,
                        "where": "ok" if hit else "changed" if q else "chapter"})
        out.sort(key=lambda x: (STATES.index(x["state"]), x["s"] is None, x["s"] or 0))
    return {"n": n, "ch": ch, "items": out, "counts": [counts[k] for k in sorted(counts)], "sources": SOURCES,
            "chapters": files}


@action("claudeplus.findings_collect")
def findings_collect(ctx, book: str, ch: int) -> dict:
    """Run the audit and read the reports there are for this chapter: the reader's diary, the craft checklist, and what
    Claude reported in the last craft check and continuity check started from the app. No prose is changed."""
    bk = ctx.book(book)
    ch = _written(bk, ch)
    finder = _finder(bk, ch)
    found: dict[str, list[dict]] = {"audit": _audit_findings(bk, ch)}
    seen = ["the audit"]
    notes = []
    from ..reader import diaries
    ds, bad = diaries(bk)
    if ch in ds:
        found["reader"] = _diary_findings(ds[ch], finder)
        seen.append("the reader's diary")
    notes += [f"The diary could not be read: {why}" for k, why in bad if k == ch]
    judge = ""
    try:
        judge = (bk.path / "briefs" / f"checklist-{ch:04d}.md").read_text(encoding="utf-8", errors="replace")[:MAX_REPORT]
        seen.append("the craft checklist")
    except FileNotFoundError:
        pass
    except OSError as exc:
        notes.append(f"The craft checklist could not be read: {user_message(exc)}")
    rep = _job_report(bk, "craft", ch)
    if rep:
        seen.append("the last craft check")
    if judge or rep:
        found["judge"] = [*split_report(judge, finder, True)[0], *split_report(rep, finder, True)[0]]
    rep = _job_report(bk, "check", ch)
    if rep:
        seen.append("the last continuity check")
        found["continuity"] = split_report(rep, finder, True)[0]
    return {**_merge(bk, ch, found, True), "seen": seen, "notes": notes, "found": {k: len(v) for k, v in found.items()}}


@action("claudeplus.findings_paste")
def findings_paste(ctx, book: str, ch: int, source: str, text: str) -> dict:
    """Split a pasted report into findings by its quotes."""
    bk = ctx.book(book)
    ch = _written(bk, ch)
    if source not in SOURCES:
        raise ValueError("choose what kind of report it is")
    text = _text(text, "the report", MAX_REPORT, line=False)
    finder = _finder(bk, ch)
    got, without = split_report(text, finder)
    if not got:
        raise ValueError("There are no quotes in this report. A finding needs the line it is about, in quote marks")
    r = _merge(bk, ch, {source: got}, False)
    return {**r, "found": len(got), "without": without, "missing": sum(1 for f in got if not finder.find(f["quote"]))}


@action("claudeplus.finding_set")
def finding_set(ctx, book: str, id: str, state: str, reason: str = "") -> dict:
    """Decide a finding: accepted (to fix), rejected (with a reason if you like), done, or open again."""
    bk = ctx.book(book)
    if state not in STATES:
        raise ValueError("choose accept, reject or done")
    reason = _text(reason, "the reason", 300, need=False)

    def apply(cur):
        for x in (cur.get("items") or []) if isinstance(cur, dict) else []:
            if isinstance(x, dict) and x.get("id") == str(id):
                x["state"], x["reason"] = state, reason if state == "rejected" else ""
                return cur
        raise ValueError("That finding is gone")
    store.update(store.book_file(bk, "findings"), apply, {})
    return {"ok": True}


@action("claudeplus.findings_clear")
def findings_clear(ctx, book: str, ch: int, states: list) -> dict:
    """Take the chapter's findings in these states off the list."""
    bk, ch = ctx.book(book), _int(ch, "the chapter")
    if not isinstance(states, list) or not states or not set(map(str, states)) <= set(STATES):
        raise ValueError("choose which findings to clear")
    gone = 0

    def apply(cur):
        nonlocal gone
        cur = cur if isinstance(cur, dict) else {}
        items = cur.get("items") if isinstance(cur.get("items"), list) else []
        keep = [x for x in items if not (isinstance(x, dict) and x.get("ch") == ch and x.get("state") in states)]
        gone = len(items) - len(keep)
        return {**cur, "items": keep}
    store.update(store.book_file(bk, "findings"), apply, {})
    return {"ok": True, "gone": gone}


@action("claudeplus.fix_list")
def fix_list(ctx, book: str, n=None, ch=None) -> dict:
    """The accepted findings as a fix list for Claude: of one chapter, or of every chapter up to the slider."""
    bk = ctx.book(book)
    top = max(bk.chapter_numbers(), default=0) if n is None else _int(n, "the chapter")
    items = [x for x in _findings(bk, True) if x["state"] == "accepted" and x["ch"] <= top
             and (ch is None or x["ch"] == _int(ch, "the chapter"))]
    if not items:
        raise ValueError("No finding is accepted yet")
    out = [f"# Fix list: {bk.title}", "",
           "Findings the author accepted. Fix only these lines, keep the voice and every fact, and change nothing else. "
           "A line marked TEXT CHANGED is no longer in the chapter as quoted.", ""]
    for c in sorted({x["ch"] for x in items}):
        out.append(f"## Chapter {c} (chapters/{c:04d}.md)")
        finder = _finder(bk, c) if c in bk.chapter_files() else None
        k = 0
        for x in items:
            if x["ch"] != c:
                continue
            k += 1
            q = " ".join(str(x.get("quote") or "").split())
            gone = " [TEXT CHANGED]" if q and not (finder and finder.find(q)) else ""
            out.append(f"{k}. {SOURCES.get(x.get('source'), 'Finding')}{gone}: " + (f'"{q}"' if q else "the whole chapter"))
            if x.get("text"):
                out.append(f"   Why: {x['text']}")
        out.append("")
    return {"text": "\n".join(out).rstrip() + "\n", "count": len(items)}


# ---- from note to rule (S39) -----------------------------------------------------------------------------------------
RULES_HEAD = "Rules from notes"
MAX_PICK = 300


def _pickable(book, n: int) -> list[dict]:
    """Findings that were not rejected and reader notes, up to chapter n, newest chapters first."""
    out = [{"ref": "f:" + x["id"], "ch": x["ch"], "label": SOURCES.get(x.get("source"), "Finding"),
            "quote": str(x.get("quote") or ""), "text": str(x.get("text") or ""), "kind": str(x.get("kind") or "")}
           for x in _findings(book) if x["state"] != "rejected"]
    for x in reading._load_notes(book):
        ch = reading._int(x.get("ch") or 0, "chapter")
        out.append({"ref": "n:" + str(x["id"]), "ch": ch, "label": "Note", "quote": str(x.get("quote") or ""),
                    "text": str(x.get("text") or ""), "kind": ""})
    return sorted((x for x in out if x["ch"] <= n), key=lambda x: -x["ch"])


def _style(book) -> tuple[Path, str, bool]:
    p = store.check(book.path / "style.md")
    text, bom = _decode(p.read_bytes()) if p.is_file() else ("", False)
    return p, text, bom


def _sections(text: str) -> list[tuple[int, int, str]]:
    """The headings of a Markdown text: (line, level, title)."""
    out, fence = [], False
    for i, x in enumerate(text.splitlines()):
        if x.lstrip().startswith("```"):
            fence = not fence
        m = None if fence else re.match(r"(#{1,6})\s+(.+?)\s*#*$", x)
        if m:
            out.append((i, len(m.group(1)), m.group(2)))
    return out


def _with_rule(text: str, rule: str, section: str) -> str:
    """The style file with the rule as the last list item of `section` ("" = Rules from notes, made at the end)."""
    eol = "\r\n" if text.count("\r\n") * 2 > text.count("\n") else "\n"
    lines, heads = text.splitlines(), _sections(text)
    want = section or RULES_HEAD
    at = next((k for k, h in enumerate(heads) if h[2] == want), None)
    if at is None:
        if section:
            raise ValueError("That heading is not in the style file any more")
        while lines and not lines[-1].strip():
            lines.pop()
        lines += [*([""] if lines else []), f"## {RULES_HEAD}", "", f"- {rule}"]
        return eol.join(lines) + eol
    start, level, _ = heads[at]
    end = next((h[0] for h in heads[at + 1:]), len(lines))   # before the next heading, also a deeper one
    last = max((i for i in range(start, end) if lines[i].strip()), default=start)
    listed = bool(re.match(r"\s*(?:[-*+]|\d+[.)])\s", lines[last])) or lines[last].startswith("  ") and last > start
    lines[last + 1:last + 1] = [*([] if listed else [""]), f"- {rule}",
                                *([""] if last + 1 < len(lines) and lines[last + 1].strip() else [])]
    tail = eol if text.endswith(("\n", "\r")) or last + 2 >= len(lines) else ""
    return eol.join(lines) + tail


def _rule(v) -> str:
    return re.sub(r"^(?:[-*+]\s+)+", "", _text(v, "the rule", 400))


@action("claudeplus.rule_items")
def rule_items(ctx, book: str, n=None) -> dict:
    """What a rule can be made from, and the headings of the style file it can go under."""
    bk = ctx.book(book)
    top = max(bk.chapter_numbers(), default=0) if n is None else _int(n, "the chapter")
    items = _pickable(bk, top)
    p, text, _ = _style(bk)
    return {"items": items[:MAX_PICK], "more": max(0, len(items) - MAX_PICK), "exists": p.is_file(),
            "sections": list(dict.fromkeys(h[2] for h in _sections(text) if h[2] != RULES_HEAD)), "default": RULES_HEAD}


@action("claudeplus.rule_draft")
def rule_draft(ctx, book: str, refs: list) -> dict:
    """A first line for the rule, in the words of the picked notes and findings. Nothing is made up."""
    bk = ctx.book(book)
    if not isinstance(refs, list):
        raise ValueError("pick findings or notes first")
    want = {str(r) for r in refs}
    said: dict[str, list] = {}
    for x in _pickable(bk, 10 ** 9):
        t = " ".join(x["text"].split())
        bare = _QUOTED.sub(" ", t)            # the reason alone: without the quoted line and the finding's label
        bare = " ".join(bare.removeprefix(x["kind"]).split()).strip(" :;,.-")
        t = bare if len(bare) > 3 else t
        if x["ref"] in want and t:
            said.setdefault(t.lower().rstrip("."), [0, t])[0] += 1
    top = sorted(said.values(), key=lambda v: -v[0])
    rule = "; ".join(t.rstrip(".") for _, t in top[:3])[:400]
    return {"rule": rule[:1].upper() + rule[1:]}


@action("claudeplus.rule_preview")
def rule_preview(ctx, book: str, rule: str, refs: list | None = None, section: str = "") -> dict:
    """The change to style.md as a diff, with the examples the rule came from. Writes nothing."""
    bk = ctx.book(book)
    rule = _rule(rule)
    p, text, _ = _style(bk)
    stamp = store.stamp(p)
    if any(_plain(x).lower() == _plain(rule).lower() for x in text.splitlines()):
        raise ValueError("That rule is already in the style file")
    new = _with_rule(text, rule, str(section or ""))
    want = {str(r) for r in refs} if isinstance(refs, list) else set()
    diff = list(unified_diff(text.splitlines(), new.splitlines(), "style.md", "style.md with the rule", lineterm="", n=3))
    return {"stamp": stamp, "exists": p.is_file(), "diff": diff[2:202],
            "examples": [x for x in _pickable(bk, 10 ** 9) if x["ref"] in want][:50]}


@action("claudeplus.rule_add")
def rule_add(ctx, book: str, rule: str, stamp: str, section: str = "") -> dict:
    """Write the rule into style.md, if the file is still the one that was previewed. The old text goes to history."""
    bk = ctx.book(book)
    rule = _rule(rule)
    p, text, bom = _style(bk)
    if stamp is None or str(stamp) != store.stamp(p):
        raise store.Stale("style.md changed on disk since the preview; preview it again")
    new = _with_rule(text, rule, str(section or ""))
    return store.safe_write(p, (codecs.BOM_UTF8 if bom else b"") + new.encode("utf-8"), str(stamp), reason="rule added from notes")


@action("claudeplus.rule_undo")
def rule_undo(ctx, book: str, stamp: str, version: str | None = None) -> dict:
    """Take back the rule that was just added, while style.md is still as that left it."""
    bk = ctx.book(book)
    p = store.check(bk.path / "style.md")
    if not stamp or str(stamp) != store.stamp(p):
        raise store.Stale("style.md was changed again since; use Settings, Version history")
    if version:
        store.safe_write(p, history.read_bytes(p, str(version)), str(stamp), reason="rule taken back")
    else:                                     # the rule made the file: keep it as a version, then remove it
        history.save(p, None, "rule taken back")
        p.unlink()
    return {"ok": True}
