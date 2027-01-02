"Keystone's tools for Claude beyond its command line (link/small.py has books, status, search, entity, who, threads, secrets, timeline and lint):"
from __future__ import annotations

import json
from pathlib import Path

from .. import folders
from ..safe import Refused, choice, flag, inside, many, number, obj, path, python_exe, run, text
from ..small import AT, BOOK, RANGE, _books
from ..tool import Tool

HERE = Path(__file__).resolve().parent
CH = number("chapter", 1, 99999)
PAGE = number("page of a long answer", 1, 9999)
SPAN = text('chapters: "12", "3-20", "40-" or "-10"', 11, pattern=RANGE)


def _ask(app, tool: str, a: dict, cancel) -> dict:
    if a["book"] not in _books(app):
        raise Refused(f"There is no book “{a['book']}”. There are: {', '.join(_books(app)) or 'none'}.")
    code = inside(app.folder, "tools")
    if not (code / "novelkit" / "book.py").is_file():
        raise Refused("This Keystone has no tools/novelkit.")
    said = run([python_exe(app), "-I", "-B", str(HERE / "keystone_child.py"), str(code)], app.folder, 120,
               json.dumps({"tool": tool, "book": str(inside(app.folder, "books", a["book"])), "args": a}), cancel)
    r = json.loads(said)
    if r.get("refused"):
        raise Refused(r["refused"])
    return r


def _tool(name: str):
    return lambda app, a, cancel: _ask(app, name, a, cancel)


def _style(app, a, cancel):
    if sum(1 for k in ("text", "file", "chapter") if a.get(k)) > 1:
        raise Refused("Give one of `text`, `file` or `chapter`.")
    if a.get("file"):
        p = folders.read_path(a["file"], (".md", ".txt"))
        if p.stat().st_size > 1_000_000:
            raise Refused("That file is over 1 MB; check one chapter at a time.")
        a = {**a, "text": p.read_text(encoding="utf-8-sig", errors="replace")}
        if not a["text"].strip():
            raise Refused("That file is empty.")
    return _ask(app, "style", a, cancel)


def _compare(app, a, cancel):
    return _ask(app, "versions", {**a, "compare": True}, cancel)


def _suggest(app, a, cancel):
    for n, x in enumerate(a["items"], 1):
        if bool(x.get("quote")) == bool(x.get("paragraph")):
            raise Refused(f"Suggestion {n} needs either `quote` (a line from the chapter) or `paragraph` (its number).")
    return _ask(app, "suggest", a, cancel)


def _suggest_now(app, a, r) -> str:
    return "" if a.get("dry_run") else "\n" + _ask(app, "suggestions", {"book": a["book"], "chapter": a["chapter"], "ids": r["data"]["ids"]}, None)["text"]


def health(app) -> list[str]:
    try:
        ok = (inside(app.folder, "tools") / "novelkit" / "book.py").is_file()
    except (Refused, OSError):
        ok = False
    return [] if ok else ["Keystone's reading code (tools/novelkit) is not there, so its tools can't answer."]


VERSION = text("version id, as `versions` lists it", 200)
TOOLS = [
    Tool("chapter", "One part of a chapter at a time. Without `scene` or `paragraphs`: its map (scenes with their paragraph numbers, who is there, what changes, threads, events, secrets). With one: the text itself, every paragraph with its number.",
         obj(("book", "chapter"), book=BOOK, chapter=CH, scene=number("this scene's text", 1, 999),
             paragraphs=text('these paragraphs\' text: "5", "5-20" or "5-"', 11, pattern=r"[0-9]{1,5}(-[0-9]{0,5})?")), _tool("chapter")),
    Tool("find_scene", "Finds a scene by what happens in it: words, their stems, related words, who is there, where. It matches words and doesn't understand the text; you get candidates with a line each to read.",
         obj(("book",), book=BOOK, about=text("what happens, in a few plain words", 400), who=many("everybody listed raises a scene; at least one of them is in it", text("name or id", 100), 8), where=text("a place, by name or id", 100),
             chapters=SPAN, most=number("how many candidates (8)", 1, 30)), _tool("find_scene")),
    Tool("check_contradictions", "Places in a book that don't agree, both quoted: the dead who are there, time running backwards, two places on one day, threads that go on after their end, looks and ages described differently, noted lines that are gone. Candidates to read, not verdicts.",
         obj(("book",), book=BOOK, chapters=SPAN, who=text("only about this person or thing", 100), text=flag("also read the text itself (yes); false: the noted facts only"), page=PAGE), _tool("check_contradictions")),
    Tool("knows", "Who knows what, and since when, with the line where it was learned. Give `who` for one person (also what they don't know), `secret` for one secret, `at` for the state at a chapter.",
         obj(("book",), book=BOOK, who=text("name or id", 100), secret=text("a secret's id or words from it", 200), at=AT), _tool("knows")),
    Tool("style", "The style rules of a book, or a check against its measurable limits (worn phrases, repeated openings, sentence rhythm, banned names): of new text, of a file, or of a chapter.",
         obj(("book",), book=BOOK, text=text("new text to check", 200_000), file=path("a .md or .txt file to check"), chapter=number("check this written chapter", 1, 99999), page=PAGE), _style),
    Tool("versions", "Every version of a chapter Keystone still has: saved versions, drafts, backups.", obj(("book", "chapter"), book=BOOK, chapter=CH), _tool("versions")),
    Tool("compare_versions", "Two versions of a chapter side by side as text: only the paragraphs that differ, with the changed words marked. Without ids: the newest older one against the chapter as it is.",
         obj(("book", "chapter"), book=BOOK, chapter=CH, a=VERSION, b=VERSION, page=PAGE), _compare),
    Tool("notes", "The notes the owner left on single lines, with chapter and paragraph number.",
         obj(("book",), book=BOOK, chapter=number("only this chapter", 1, 99999), which=choice("open unless told otherwise", "open", "done", "all"), page=PAGE), _tool("notes")),
    Tool("suggest", "Puts suggestions about lines of a chapter on Keystone's list of findings, where the owner accepts or rejects each one. The chapter itself is never changed.",
         obj(("book", "chapter", "by", "items"), book=BOOK, chapter=CH, by=text("who you are, in a word or two (shown to the owner)", 30),
             items={"type": "array", "minItems": 1, "maxItems": 40, "description": "one per line of the chapter", "items": obj(
                 ("why",), quote=text("the line, word for word from the chapter", 600), paragraph=number("or its paragraph number", 1, 99999), instead=text("your wording", 1500),
                 why=text("the reason, short", 500), kind=choice("wording unless told otherwise", "wording", "continuity", "cut", "add", "question", "note"))},
             replace=flag("put yours in the place of an open suggestion for the same line"), dry_run=flag("only say what would be put there")), _suggest, changes=True, now=_suggest_now),
    Tool("suggestions", "What became of the suggestions: open, accepted, rejected (with the owner's reason) or done.",
         obj(("book",), book=BOOK, chapter=number("only this chapter", 1, 99999), which=choice("all unless told otherwise", "open", "accepted", "rejected", "done", "all"),
             all_sources=flag("also what the audit, the craft check and the cold reader found"), page=PAGE), _tool("suggestions")),
]
