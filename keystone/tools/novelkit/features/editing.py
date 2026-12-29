"""In-app editing (package H, feature 55): edit a chapter's prose from the reader and a character, place or thing card
from its card. Nothing here runs on its own: every write is one explicit Save (or Undo) click.

- Saves go through `store.safe_write`, so a file that changed on disk since it was opened is refused (the page shows
  both versions and lets the user choose) and the old version is kept in history.
- Bytes outside the edit stay byte for byte: a chapter's front matter is never sent to the page, a UTF-8 BOM is kept,
  and every line the user did not change keeps its own line ending (`merge_lines`). Files that are not UTF-8 are
  refused rather than re-encoded.
- Card text is validated (front matter must parse, the id may not change, `initial` / `engine` must be mappings)
  before it is saved.
- A chapter that already has a fact file gets a "changed since ingest" flag in `app/edits.json`. Its facts are never
  touched; the flag clears when the chapter is ingested again (the fact file changes) or the text goes back.
- The page reports unsaved edits (`edit.dirty`); while there are some, closing the app window is held and the page
  asks first.
"""
from __future__ import annotations

import difflib
import hashlib
import re
import threading
import time
from pathlib import Path

from . import _log, action, history, store
from ..book import ENTITY_DIRS, FRONTMATTER, BookError, WORD, parse_yaml

BOM = "﻿"
EM = "—"
MAX_TEXT = 2_000_000          # characters; a chapter is ~10k, a card ~2k
_NL = re.compile(r"\r\n|\n|\r")
_DIRTY = {"on": False, "what": "", "hooked": set()}
_DIRTY_LOCK = threading.Lock()


# ---- text helpers ------------------------------------------------------------------------------------------------
def _decode(raw: bytes, name: str) -> tuple[str, str]:
    """(bom, text) of a file's bytes. Refuses anything that is not UTF-8, so a save never re-encodes it."""
    try:
        text = raw.decode("utf-8")
    except UnicodeDecodeError:
        raise ValueError(f"{name} is not saved as UTF-8 text, so it can't be edited here (re-save it as UTF-8)") from None
    if text.startswith(BOM):
        return BOM, text[1:]
    return "", text


def _lines(text: str) -> list[tuple[str, str]]:
    """[(content, ending)] with each line's own ending ("\\r\\n", "\\n", "\\r" or "" for an unterminated last line)."""
    out, i = [], 0
    for m in _NL.finditer(text):
        out.append((text[i:m.start()], m.group()))
        i = m.end()
    if i < len(text):
        out.append((text[i:], ""))
    return out


def _main_ending(lines: list[tuple[str, str]]) -> str:
    counts: dict[str, int] = {}
    for _, e in lines:
        if e:
            counts[e] = counts.get(e, 0) + 1
    return max(counts, key=counts.get) if counts else "\n"


def merge_lines(orig: str, new: str) -> str:
    """`new` (as a textarea gives it: line ends normalised) laid onto `orig`: lines that did not change keep their
    original ending byte for byte; changed or added lines get the file's usual ending."""
    a, b = _lines(orig), _lines(new.replace("\r\n", "\n").replace("\r", "\n"))
    usual = _main_ending(a)
    ends: list[str | None] = [None] * len(b)
    sm = difflib.SequenceMatcher(None, [x[0] for x in a], [x[0] for x in b], autojunk=False)
    for tag, i1, i2, j1, j2 in sm.get_opcodes():
        if tag in ("equal", "replace"):  # a rewritten line keeps the ending its old line had
            for k in range(min(i2 - i1, j2 - j1)):
                ends[j1 + k] = a[i1 + k][1]
    out = []
    for j, (content, end) in enumerate(b):
        if end:
            end = ends[j] or usual
        out.append(content + end)
    return "".join(out)


def words(text: str) -> int:
    return len(WORD.findall(text))


def _lf(text: str) -> str:
    return text.replace("\r\n", "\n").replace("\r", "\n")


def _hash(raw: bytes) -> str:
    return hashlib.sha1(raw).hexdigest()[:16]


def _text_arg(v, name: str) -> str:
    if not isinstance(v, str):
        raise ValueError(f"{name} must be text")
    if len(v) > MAX_TEXT:
        raise ValueError(f"{name} is too long")
    return v


def _int(v, name: str) -> int:
    if isinstance(v, bool):
        raise ValueError(f"{name} must be a whole number")
    try:
        return int(v)
    except (TypeError, ValueError):
        raise ValueError(f"{name} must be a whole number") from None


# ---- chapters ----------------------------------------------------------------------------------------------------
def _chapter_path(b, n: int) -> Path:
    files = b.chapter_files()
    if n not in files:
        raise ValueError(f"chapter {n} has no file yet")
    return store.check(files[n])


def _split_chapter(raw: bytes, name: str) -> tuple[str, str, str]:
    """(bom, head, body): head is the front matter exactly as on disk (may be ""), body everything after it."""
    bom, text = _decode(raw, name)
    m = FRONTMATTER.match(text)
    if not m:
        return bom, "", text
    return bom, text[:m.end()], text[m.end():]


def _title(head: str) -> str:
    m = FRONTMATTER.match(head) if head else None
    if not m:
        return ""
    try:
        meta = parse_yaml(m.group(1), "front matter") or {}
    except BookError:
        return ""
    return str(meta.get("title") or "") if isinstance(meta, dict) else ""


def _edits_file(b) -> Path:
    return store.book_file(b, "edits")


def _flag_state(b, n: int, entry: dict) -> bool:
    """True while chapter n is "changed since ingest": its fact file is the one it had at the edit, and the text still
    differs from what was ingested."""
    if not isinstance(entry, dict):
        return False
    fp = b.facts_path(n)
    if not fp.is_file() or store.stamp(fp) != entry.get("facts_stamp"):
        return False
    try:
        return _hash(_chapter_path(b, n).read_bytes()) != entry.get("ingest_hash")
    except (OSError, ValueError):
        return False


def _note_edit(b, n: int, before: bytes) -> tuple[bool, bool]:
    """Record (or clear) the changed-since-ingest flag after a save of chapter n. Facts are never touched.
    -> (flag, lost). The chapter is saved by now, so a mark that can't be written never raises: `lost` says so."""
    fp = b.facts_path(n)
    if not fp.is_file():
        return False, False
    fstamp, now, flag = None, None, {}

    def upd(cur):
        cur = cur if isinstance(cur, dict) else {}
        chs = cur.setdefault("chapters", {})
        if not isinstance(chs, dict):
            raise store.Damaged("app/edits.json does not hold a list of chapters")
        e = chs.get(str(n))
        if not isinstance(e, dict) or e.get("facts_stamp") != fstamp:  # first edit since this ingest
            e = {"ingest_hash": _hash(before), "facts_stamp": fstamp, "first": time.strftime("%Y-%m-%d %H:%M")}
        e["at"] = time.strftime("%Y-%m-%d %H:%M")
        if now == e["ingest_hash"]:
            chs.pop(str(n), None)
            flag["on"] = False
        else:
            chs[str(n)] = e
            flag["on"] = True
        return cur
    try:
        fstamp = store.stamp(fp)
        now = _hash(_chapter_path(b, n).read_bytes())
        store.update(_edits_file(b), upd, {})
    except (ValueError, OSError):
        _log()
        e = _edit_entries(b).get(str(n))
        if fstamp and isinstance(e, dict) and e.get("facts_stamp") == fstamp:  # marked by an earlier edit: still right
            return _flag_state(b, n, e), False
        return now != _hash(before), True
    return flag.get("on", False), False


def _edit_entries(b) -> dict:
    d = store.read(_edits_file(b), {})
    chs = d.get("chapters") if isinstance(d, dict) else None
    return chs if isinstance(chs, dict) else {}


def flags(b) -> list[dict]:
    out = []
    for k, e in _edit_entries(b).items():
        try:
            n = int(k)
        except ValueError:
            continue
        if _flag_state(b, n, e):
            out.append({"n": n, "at": e.get("at", ""), "first": e.get("first", "")})
    return sorted(out, key=lambda x: x["n"])


@action("edit.chapter_open")
def chapter_open(ctx, book: str, n: int) -> dict:
    """Chapter n's prose for the editor (front matter stays on the server), with its change stamp."""
    b = ctx.book(book)
    n = _int(n, "chapter")
    p = _chapter_path(b, n)
    raw = p.read_bytes()
    bom, head, body = _split_chapter(raw, p.name)
    body = _lf(body)
    ingested = b.facts_path(n).is_file()
    entry = _edit_entries(b).get(str(n))
    return {"n": n, "title": _title(head), "body": body, "stamp": store.stamp(p), "ingested": ingested,
            "changed_since_ingest": _flag_state(b, n, entry), "words": words(body), "em_dashes": body.count(EM),
            "rel": b.rel(p)}


@action("edit.chapter_save")
def chapter_save(ctx, book: str, n: int, body: str, stamp: str) -> dict:
    """Save the edited prose of chapter n. `stamp` is the one chapter_open (or a stale answer) gave. A file that
    changed since then is not written: the answer has `stale` and the text now on disk."""
    b = ctx.book(book)
    n = _int(n, "chapter")
    body = _text_arg(body, "body")
    p = _chapter_path(b, n)
    raw = p.read_bytes()
    if store.stamp(p) != str(stamp):
        return _stale_chapter(p, raw)
    bom, head, old_body = _split_chapter(raw, p.name)
    text = bom + head + merge_lines(old_body, body)
    try:
        r = store.safe_write(p, text, str(stamp), reason=f"edited chapter {n} in the app")
    except store.Stale:
        return _stale_chapter(p, p.read_bytes())
    flag, lost = _note_edit(b, n, raw) if not r.get("unchanged") else (_flag_state(
        b, n, _edit_entries(b).get(str(n))), False)
    out = {"ok": True, "stamp": r["stamp"], "version": r.get("version"), "unchanged": bool(r.get("unchanged")),
           "changed_since_ingest": flag, "ingested": b.facts_path(n).is_file(), "words": words(body),
           "em_dashes": body.count(EM)}
    if lost:
        out["note"] = ("The chapter is saved, but the app could not record that it changed since its facts were written. "
                       f"Ingest chapter {n} again.")
    return out


def _stale_chapter(p: Path, raw: bytes) -> dict:
    _, _, body = _split_chapter(raw, p.name)
    return {"stale": True, "disk": _lf(body), "stamp": store.stamp(p),
            "error_text": f"{p.name} changed on disk since you opened it. Nothing was saved."}


# ---- cards -------------------------------------------------------------------------------------------------------
def _card_path(ctx, book: str, eid: str) -> Path:
    b = ctx.book(book)
    eid = str(eid)
    ent = b.entities().get(eid)
    if ent is None:
        raise ValueError("no card with that id")
    p = (b.path / ent["path"]).resolve()
    canon = (b.path / "canon").resolve()
    if canon not in p.parents or p.suffix.lower() != ".md" or p.parent.name not in ENTITY_DIRS:
        raise ValueError("that card is not in canon/")
    return store.check(p)


def check_card(text: str, eid: str, stem: str) -> list[str]:
    """Problems that block saving a card (empty list = fine)."""
    probs = []
    m = FRONTMATTER.match(text)
    if not m:
        return ["The card must start with front matter: a line with ---, the YAML fields, then another ---."]
    try:
        meta = parse_yaml(m.group(1), "front matter")
    except BookError as exc:
        return [str(exc).replace("front matter: ", "")]
    if meta is None:
        meta = {}
    if not isinstance(meta, dict):
        return ["The front matter must be a list of fields (name: value)."]
    new_id = str(meta.get("id") or stem)
    if new_id != eid:
        probs.append(f"The id must stay '{eid}': fact files and other cards point to it.")
    if "name" in meta and (meta["name"] is None or not str(meta["name"]).strip()):
        probs.append("name can't be empty.")
    for k in ("initial", "engine"):
        if meta.get(k) is not None and not isinstance(meta.get(k), dict):
            probs.append(f"{k} must be a group of fields (key: value lines indented under it).")
    for k in ("aliases", "tags"):
        v = meta.get(k)
        if v is not None and not isinstance(v, (list, str)):
            probs.append(f"{k} must be a list like [a, b].")
    return probs


@action("edit.card_open")
def card_open(ctx, book: str, id: str) -> dict:
    p = _card_path(ctx, book, id)
    raw = p.read_bytes()
    _, text = _decode(raw, p.name)
    b = ctx.book(book)
    return {"id": str(id), "name": b.entities()[str(id)]["name"], "text": _lf(text), "stamp": store.stamp(p),
            "rel": b.rel(p), "em_dashes": text.count(EM)}


@action("edit.card_check")
def card_check(ctx, book: str, id: str, text: str) -> dict:
    p = _card_path(ctx, book, id)
    probs = check_card(_lf(_text_arg(text, "text")), str(id), p.stem)
    return {"ok": not probs, "problems": probs}


@action("edit.card_save")
def card_save(ctx, book: str, id: str, text: str, stamp: str) -> dict:
    p = _card_path(ctx, book, id)
    text = _text_arg(text, "text")
    probs = check_card(_lf(text), str(id), p.stem)
    if probs:
        return {"ok": False, "problems": probs}
    raw = p.read_bytes()
    if store.stamp(p) != str(stamp):
        return _stale_card(p, raw)
    bom, old = _decode(raw, p.name)
    try:
        r = store.safe_write(p, bom + merge_lines(old, text), str(stamp), reason=f"edited card {id} in the app")
    except store.Stale:
        return _stale_card(p, p.read_bytes())
    return {"ok": True, "stamp": r["stamp"], "version": r.get("version"), "unchanged": bool(r.get("unchanged"))}


def _stale_card(p: Path, raw: bytes) -> dict:
    _, text = _decode(raw, p.name)
    return {"stale": True, "disk": _lf(text), "stamp": store.stamp(p),
            "error_text": f"{p.name} changed on disk since you opened it. Nothing was saved."}


# ---- undo, flags, unsaved changes --------------------------------------------------------------------------------
@action("edit.undo")
def undo(ctx, book: str, version: str, stamp: str, n: int | None = None, id: str | None = None) -> dict:
    """Put back the version a save replaced (the save's `version`), if the file is still as that save left it.
    The undone text is kept in history too, so the undo can itself be undone from Settings."""
    b = ctx.book(book)
    if n is not None:
        n = _int(n, "chapter")
        p = _chapter_path(b, n)
    elif id is not None:
        p = _card_path(ctx, book, id)
    else:
        raise ValueError("say which chapter (n) or card (id)")
    if store.stamp(p) != str(stamp):
        return {"stale": True, "error_text": "The file changed again after your save, so undo was not done. "
                                             "Settings, version history, has every version."}
    before = p.read_bytes()
    old = history.read_bytes(p, str(version))  # bytes: an undo puts back exactly what was there
    r = store.safe_write(p, old, str(stamp), reason="undo of an app edit")
    out = {"ok": True, "stamp": r["stamp"], "version": r.get("version")}
    if n is not None:
        out["changed_since_ingest"], lost = _note_edit(b, n, before)
        if lost:
            out["note"] = ("The old text is back, but the app could not record whether it still matches its facts. If it "
                           f"differs from the text you ingested, ingest chapter {n} again.")
        _, _, body = _split_chapter(p.read_bytes(), p.name)
        out["body"] = _lf(body)
    else:
        out["text"] = _lf(_decode(p.read_bytes(), p.name)[1])
    return out


@action("edit.flags")
def flags_action(ctx, book: str) -> dict:
    """Chapters edited in the app after they were ingested (their facts may now be out of date)."""
    return {"changed": flags(ctx.book(book))}


def _on_closing(window=None):
    """pywebview `closing` handler: hold the close while the page has unsaved edits and let the page ask."""
    with _DIRTY_LOCK:
        dirty = _DIRTY["on"]
    if not dirty:
        return True
    if window is not None:  # evaluate_js waits for the UI thread, which is busy running this handler
        threading.Thread(target=lambda: _ask(window), daemon=True).start()
    return False


def _ask(window):
    try:
        window.evaluate_js("window.__oaEditClose&&window.__oaEditClose()")
    except Exception:
        pass


def _hook_windows():
    try:
        import webview
    except ImportError:
        return
    for w in list(getattr(webview, "windows", []) or []):
        if id(w) in _DIRTY["hooked"]:
            continue
        try:
            w.events.closing += _on_closing
            _DIRTY["hooked"].add(id(w))
        except Exception:
            pass


@action("edit.dirty")
def dirty(ctx, on: bool, what: str = "") -> dict:
    """The page says whether an editor has unsaved changes. While it does, closing the window waits for the page."""
    with _DIRTY_LOCK:
        _DIRTY["on"] = bool(on)
        _DIRTY["what"] = str(what)[:200]
    if on and not ctx.dry:
        _hook_windows()
    return {"ok": True, "dirty": bool(on)}
