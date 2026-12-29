"""Term list for a translation (F28, batch H5): one word per name or term and language, for whoever translates the novel.

  terms.state      the languages and the open list          terms.lang        add, rename or remove a language, or open one
  terms.fill       add the names of the glossary            terms.set         one term: the word to use, a note, keep as is
  terms.add        one term of your own                     terms.drop        take one term off the list
  terms.check      a translated chapter against the list    terms.export      CSV or a text block

Nothing here translates: the cells start empty and only the user fills them. Everything is in `app/translation.json`, which
holds no chapter numbers (so a split or join leaves it alone).
"""
from __future__ import annotations

import csv
import difflib
import io
import re
import unicodedata
import uuid
from pathlib import Path

from . import action, comfort, publishing, release, store

MAX_TERMS = 5000
MAX_LANGS = 30
MAX_TEXT = 400_000
_LANG = re.compile(r"l-[0-9a-f]{8}")
_WORD = re.compile(r"\w+(?:['’\-]\w+)*")
_NO_SPACES = re.compile(r"[\u3040-\u30ff\u3400-\u9fff\uf900-\ufaff\u0e00-\u0e7f\u1000-\u109f\u1780-\u17ff]")   # no spaces between words


def _file(bk) -> Path:
    return store.book_file(bk, "translation")


def _clean(v, most: int, what: str) -> str:
    if v is None:
        return ""
    if not isinstance(v, str):
        raise ValueError(f"{what} must be text.")
    s = re.sub(r"\s+", " ", re.sub(r"[\x00-\x1f\x7f-\x9f\ud800-\udfff]", " ", v)).strip()
    if len(s) > most:
        raise ValueError(f"{what} can have {most} signs at most.")
    return s


def _data(cur) -> dict:
    """The file with everything of a wrong kind left out."""
    cur = cur if isinstance(cur, dict) else {}
    langs = []
    for x in cur.get("languages") if isinstance(cur.get("languages"), list) else []:
        if isinstance(x, dict) and _LANG.fullmatch(str(x.get("id"))) and isinstance(x.get("name"), str):
            t = x.get("terms") if isinstance(x.get("terms"), dict) else {}
            langs.append({"id": x["id"], "name": x["name"][:60], "terms": {
                str(k): {"name": str(v["name"])[:200], "section": str(v.get("section") or "own")[:30], "to": str(v.get("to") or "")[:200],
                         "note": str(v.get("note") or "")[:300], "keep": v.get("keep") is True}
                for k, v in t.items() if isinstance(v, dict) and v.get("name")}})
    return {"languages": langs, "open": str(cur.get("open") or "")}


def _pick(d: dict, lang: str) -> dict:
    x = next((x for x in d["languages"] if x["id"] == lang), None)
    if x is None:
        raise ValueError("That language is not in the list any more.")
    return x


def _change(bk, fn) -> None:
    def go(cur):
        d = _data(cur)
        fn(d)
        return d
    store.update(_file(bk), go, {})


_ORDER = [k for k, _ in release.SECTIONS] + ["own"]


def _rows(x: dict) -> list[dict]:
    rows = [{"id": k, **v, "label": dict(release.SECTIONS).get(v["section"], "Your own terms")} for k, v in x["terms"].items()]
    rows.sort(key=lambda r: (_ORDER.index(r["section"]) if r["section"] in _ORDER else len(_ORDER), r["name"].lower()))
    return rows


@action("terms.state")
def state(ctx, book: str, n: int | None = None) -> dict:
    bk = ctx.book(book)
    d = _data(store.read(_file(bk), {}))
    x = next((x for x in d["languages"] if x["id"] == d["open"]), d["languages"][0] if d["languages"] else None)
    rows = _rows(x) if x else []
    return {"languages": [{"id": y["id"], "name": y["name"], "terms": len(y["terms"])} for y in d["languages"]],
            "open": x["id"] if x else "", "rows": rows, "ready": sum(1 for r in rows if r["to"] or r["keep"]),
            "chapters": [{"n": c, "title": publishing._title_of(bk, c)} for c in publishing._chapters(bk, n)]}


@action("terms.lang")
def lang(ctx, book: str, do: str, id: str = "", name: str = "") -> dict:
    bk = ctx.book(book)
    if do not in ("add", "rename", "remove", "open"):
        raise ValueError("That is not something this list can do.")
    name = _clean(name, 60, "The language")
    if do in ("add", "rename") and not name:
        raise ValueError("Type the language first.")
    new = f"l-{uuid.uuid4().hex[:8]}"

    def go(d):
        if do in ("add", "rename") and any(x["name"].lower() == name.lower() and x["id"] != id for x in d["languages"]):
            raise ValueError(f"{name} is in the list already.")
        if do == "add":
            if len(d["languages"]) >= MAX_LANGS:
                raise ValueError(f"{MAX_LANGS} languages are the most.")
            d["languages"].append({"id": new, "name": name, "terms": {}})
            d["open"] = new
            return
        x = _pick(d, id)
        if do == "rename":
            x["name"] = name
        elif do == "open":
            d["open"] = id
        else:
            d["languages"].remove(x)
            d["open"] = d["languages"][0]["id"] if d["languages"] else ""
    _change(bk, go)
    return {"ok": True, "id": new if do == "add" else id}


@action("terms.fill")
def fill(ctx, book: str, lang: str, n: int | None = None) -> dict:
    """Add the glossary's names that are not on the list yet, with an empty cell. What is filled in stays."""
    bk = ctx.book(book)
    rows = [r for r in release.glossary_rows(bk, release._upto(bk, None, n)) if r["found"]]
    if not rows:
        raise ValueError("The glossary has no names yet. They come from the facts saved when a chapter is ingested.")
    count = [0, 0]

    def go(d):
        t = _pick(d, lang)["terms"]
        have = {v["name"].lower() for k, v in t.items() if k.startswith("own:")}
        for r in rows:
            if r["id"] in t:
                count[1] += t[r["id"]]["name"] != r["name"]
                t[r["id"]].update(name=r["name"], section=r["section"])
            elif r["name"].lower() not in have:
                if len(t) >= MAX_TERMS:
                    raise ValueError(f"{MAX_TERMS:,} terms are the most.")
                t[r["id"]] = {"name": r["name"], "section": r["section"], "to": "", "note": "", "keep": False}
                count[0] += 1
    _change(bk, go)
    return {"ok": True, "added": count[0], "renamed": count[1]}


@action("terms.set")
def set_(ctx, book: str, lang: str, id: str, to: str | None = None, note: str | None = None, keep: bool | None = None) -> dict:
    bk = ctx.book(book)
    to = None if to is None else _clean(to, 200, "The word")
    note = None if note is None else _clean(note, 300, "The note")
    if keep is not None and not isinstance(keep, bool):
        raise ValueError("Keep as is can only be on or off.")
    out = {}

    def go(d):
        t = _pick(d, lang)["terms"].get(str(id))
        if t is None:
            raise ValueError("That term is not on the list any more.")
        t.update({k: v for k, v in (("to", to), ("note", note), ("keep", keep)) if v is not None})
        out.update(t)
    _change(bk, go)
    return {"ok": True, "term": out}


@action("terms.add")
def add(ctx, book: str, lang: str, name: str) -> dict:
    bk = ctx.book(book)
    name = _clean(name, 200, "The term")
    if not name:
        raise ValueError("Type the term first.")

    def go(d):
        t = _pick(d, lang)["terms"]
        if any(v["name"].lower() == name.lower() for v in t.values()):
            raise ValueError(f"{name} is on the list already.")
        if len(t) >= MAX_TERMS:
            raise ValueError(f"{MAX_TERMS:,} terms are the most.")
        t["own:" + uuid.uuid4().hex[:8]] = {"name": name, "section": "own", "to": "", "note": "", "keep": False}
    _change(bk, go)
    return {"ok": True}


@action("terms.drop")
def drop(ctx, book: str, lang: str, id: str, back: dict | None = None) -> dict:
    """Take one term off; `back` is what this answered before (the undo)."""
    bk = ctx.book(book)
    was = {}

    def go(d):
        t = _pick(d, lang)["terms"]
        if back is not None:
            if str(id) not in t and isinstance(back, dict):
                t.update(_data({"languages": [{"id": lang, "name": "x", "terms": {str(id): back}}]})["languages"][0]["terms"])
            return
        if str(id) not in t:
            raise ValueError("That term is not on the list any more.")
        was.update(t.pop(str(id)))
    _change(bk, go)
    return {"ok": True, "was": was}


# --------------------------------------------------------------------------------------------------------- the check
def _fold(s: str) -> str:
    return re.sub(r"\s+", " ", unicodedata.normalize("NFC", s)).replace("’", "'").casefold()


def _count(needle: str, text: str) -> int:
    """How often a word or name is in the text. It has to start a word; its end is free, because many languages change it."""
    if not needle:
        return 0
    if _NO_SPACES.search(needle):
        return text.count(needle)
    return len(re.findall(rf"(?<!\w){re.escape(needle)}", text))


def _whole(needle: str, text: str) -> int:
    if _NO_SPACES.search(needle):
        return text.count(needle)
    return len(re.findall(rf"(?<!\w){re.escape(needle)}(?!\w)", text)) if needle else 0


def _near(want: str, groups: dict, text: str) -> str:
    """Another way the text writes `want`: the closest run of as many words, or "" when nothing is close."""
    k = len(_WORD.findall(want)) or 1
    if _NO_SPACES.search(want) or k > 5 or len(want) < 3:
        return ""
    if k not in groups:
        words = _WORD.findall(text)
        groups[k] = list(dict.fromkeys(" ".join(words[i:i + k]) for i in range(len(words) - k + 1)))
    low = {_fold(x): x for x in reversed(groups[k])}
    got = difflib.get_close_matches(want, [x for x in low if abs(len(x) - len(want)) <= 3 and x[:1] == want[:1]], 1, 0.75)
    return low[got[0]] if got else ""


@action("terms.check")
def check(ctx, book: str, lang: str, chapter: int, text: str = "") -> dict:
    """Which terms of chapter `chapter` are missing in its translation `text`, or are written another way."""
    bk = ctx.book(book)
    if type(chapter) is not int or chapter not in bk.chapter_numbers():
        raise ValueError("Pick a written chapter.")
    if not isinstance(text, str) or not text.strip():
        raise ValueError("Paste the translated chapter first.")
    if len(text) > MAX_TEXT:
        raise ValueError(f"That text is too long for one chapter. The most is {MAX_TEXT:,} signs.")
    x = _pick(_data(store.read(_file(bk), {})), lang)
    source, done = _fold(bk.chapter_body(chapter)), _fold(text)
    ents = ctx.story(book).entities
    rows, groups, open_, used = [], {}, 0, 0
    for r in _rows(x):
        e = ents.get(r["id"][2:]) if r["id"].startswith("e:") else None
        names = [r["name"], *(str(a) for a in (e or {}).get("aliases") or [] if len(str(a)) > 2)]
        there = max(_whole(_fold(a), source) for a in names)
        if not there:
            continue
        used += 1
        want = r["name"] if r["keep"] else r["to"]
        if not want:
            open_ += 1
            rows.append({"name": r["name"], "want": "", "state": "empty", "there": there, "here": 0, "as": "", "note": r["note"]})
            continue
        here = _count(_fold(want), done)
        if here:
            continue
        left = _fold(want) != _fold(r["name"]) and _whole(_fold(r["name"]), done)
        near = "" if left else _near(_fold(want), groups, text)
        rows.append({"name": r["name"], "want": want, "state": "source" if left else "other" if near else "missing",
                     "there": there, "here": 0, "as": r["name"] if left else near, "note": r["note"]})
    order = ["other", "source", "missing", "empty"]
    rows.sort(key=lambda r: (order.index(r["state"]), -r["there"], r["name"].lower()))
    return {"chapter": chapter, "language": x["name"], "used": used, "empty": open_,
            "right": used - len(rows), "rows": rows}


# ------------------------------------------------------------------------------------------------------------ export
def _cell(s: str) -> str:
    """A table program runs a cell that starts with one of these signs as a formula."""
    return "'" + s if s.startswith(("=", "+", "-", "@", "\t", "\r")) else s


def _block(title: str, x: dict, rows: list[dict]) -> str:
    out = [f"{title}: terms for the translation into {x['name']}", "",
           "Please use these words every time. \"Keep\" means the name stays as it is."]
    at = None
    for r in rows:
        if r["label"] != at:
            at = r["label"]
            out += ["", at]
        out.append(f"{r['name']} = {'keep' if r['keep'] else r['to'] or '(open)'}" + (f"  ({r['note']})" if r["note"] else ""))
    return "\n".join(out) + "\n"


@action("terms.export")
def export(ctx, book: str, lang: str, fmt: str) -> dict:
    """`csv` saves a table in the exports folder, `text` gives the block to copy."""
    bk = ctx.book(book)
    x = _pick(_data(store.read(_file(bk), {})), lang)
    rows = _rows(x)
    if not rows:
        raise ValueError("The list is empty.")
    if fmt == "text":
        return {"text": _block(bk.title, x, rows), "terms": len(rows)}
    if fmt != "csv":
        raise ValueError("Pick CSV or text.")
    buf = io.StringIO()
    w = csv.writer(buf)
    w.writerow(["Term", x["name"], "Keep as is", "Note", "Kind"])
    for r in rows:
        w.writerow([_cell(v) for v in (r["name"], r["name"] if r["keep"] else r["to"], "yes" if r["keep"] else "", r["note"], r["label"])])
    r = comfort._save(ctx, f"{Path(bk.path).name}-terms-{x['name']}", "csv", ("\ufeff" + buf.getvalue()).encode("utf-8"))
    return {**r, "terms": len(rows)}
