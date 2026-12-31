"""Feature registry for the Overarch app.

Each module in this package registers actions with `@action("group.name")`; the page calls them through the one
bridge method `Api.x(name, args)`, which runs `dispatch()`. An action is `fn(ctx, **args) -> dict`. Any exception
becomes `{"error": "..."}` (and goes to app.log). A module that fails to import is listed in `IMPORT_ERRORS`
(shown on the Settings page) and never stops the app from opening.
"""
from __future__ import annotations

import importlib
import inspect
import re
import pkgutil
import shutil
import sys
import threading
import traceback
from pathlib import Path

from ..book import BookError, read_text, split_frontmatter

ACTIONS: dict[str, callable] = {}
IMPORT_ERRORS: list[dict] = []
_LOADED = False
_LOAD_LOCK = threading.Lock()


def action(name: str):
    """Register `fn(ctx, **args) -> dict` as action `name` (e.g. "stats.series")."""
    def deco(fn):
        ACTIONS[str(name)] = fn
        return fn
    return deco


def load_all() -> list[dict]:
    """Import every module in this package once. Returns IMPORT_ERRORS ([{module, error}])."""
    global _LOADED
    with _LOAD_LOCK:
        if _LOADED:
            return IMPORT_ERRORS
        _LOADED = True
        import typing  # noqa: F401  whole before two actions run side by side: `dataclass` (the market lab) reads a half-loaded one as it is and fails
        for info in sorted(pkgutil.iter_modules([str(Path(__file__).parent)]), key=lambda m: m.name):
            if info.name.startswith("_"):
                continue
            try:
                importlib.import_module(f"{__name__}.{info.name}")
            except Exception as exc:  # a broken module must not stop the app
                IMPORT_ERRORS.append({"module": info.name, "error": f"{type(exc).__name__}: {exc}",
                                      "trace": traceback.format_exc(limit=6)})
    return IMPORT_ERRORS


class Ctx:
    """What an action gets. `book(path)` / `story(path)` / `issues(path)` validate the path against the app's book
    list (Api._allowed) and return the app's memoised objects: callers must not mutate them.
    `dry` is True in self-tests: no processes, browsers, servers or network."""

    def __init__(self, api):
        self.api = api
        from .. import app as _app
        self.root = _app.ROOT
        self.dry = bool(getattr(api, "_dry", False))
        self._ok: set[str] = set()  # paths already checked by _allowed in this action (one Ctx per action)

    def _entry(self, path) -> dict:
        from . import store
        path = str(path)
        if path not in self._ok:
            self.api._allowed(path)
            self._ok.add(path)
        m = self.api._entry(path)
        store.allow_root(m["book"].path)
        return m

    def book(self, path):
        return self._entry(path)["book"]

    def story(self, path):
        return self._entry(path)["story"]

    def issues(self, path):
        return self._entry(path)["issues"]


# errors the features raise on purpose carry a sentence for the user; anything else is a bug, logged in app.log
_PLAIN = (ValueError, OSError, RuntimeError, LookupError, TypeError, BookError)


def user_message(exc: BaseException) -> str:
    'The one place an exception becomes the text the user sees:'
    text = re.sub(r"^\s*(?:[A-Za-z_.]+(?:Error|Exception)):\s*", "", str(exc)).strip()
    if isinstance(exc, OSError) and getattr(exc, "strerror", None):
        text = exc.strerror + (f": {exc.filename}" if getattr(exc, "filename", None) else "")
    if isinstance(exc, KeyError):
        text = f"{text} is missing" if text else ""
    if not text:
        text = "Something went wrong"
    if not isinstance(exc, _PLAIN):
        text += " (an unexpected error; the details are in app.log)"
    text = text[0].upper() + text[1:]
    return text if text.endswith((".", "!", "?", ")")) else text + "."


# ---- one bad file must not take a screen down -----------------------------------------------------------------------
NOT_UTF8, NOT_OPENED = "not UTF-8", "not opened"


def loose_text(path) -> tuple[str | None, str]:
    """(text, "") for a good file; (text with replacement marks, NOT_UTF8) for one in another encoding; (None,
    NOT_OPENED) for one that can't be read now. For screens that show many files; saving and exporting stay strict."""
    try:
        try:
            return read_text(path), ""
        except BookError:
            return Path(path).read_text(encoding="utf-8-sig", errors="replace"), NOT_UTF8
    except OSError:
        return None, NOT_OPENED


def loose_chapter(book, n: int) -> tuple[str | None, str, str]:
    """(body, title, why) of chapter n, read with `loose_text`."""
    p = book.chapter_files().get(n)
    if p is None:
        return "", "", ""
    text, why = loose_text(p)
    if text is None:
        return None, "", why
    try:
        meta, body = split_frontmatter(text, p.name)
    except BookError:  # as Book.chapter_body does
        _log()
        meta, body = {}, text
    title = meta.get("title")
    return body.strip(), str(title).strip() if title is not None else "", why


def bad_note(bad: dict, what: str = "Chapter") -> str | None:
    """Plain words for {chapter or file name: why} from the readers above (None when there is nothing to say)."""
    out = []
    for why in (NOT_UTF8, NOT_OPENED):
        xs = [str(k) for k in sorted(bad) if bad[k] == why]
        if not xs:
            continue
        one = len(xs) == 1
        more = f" and {len(xs) - 8} more" if len(xs) > 8 else ""
        head = f"{what if one else what + 's'} {', '.join(xs[:8])}{more} {'is' if one else 'are'}"
        out.append(f"{head} not saved as UTF-8 text, so some letters may be wrong. Open {'it' if one else 'them'} in an "
                   f"editor and save {'it' if one else 'them'} as UTF-8." if why == NOT_UTF8 else
                   f"{head} left out because {'it' if one else 'they'} could not be opened. Close other programs that "
                   f"use {'it' if one else 'them'}, then press Refresh.")
    return " ".join(out) or None


def dispatch(api, name: str, args=None) -> dict:
    """Run action `name` with keyword `args` (a dict). Never raises."""
    load_all()
    name = str(name)
    fn = ACTIONS.get(name)
    if fn is None:
        return {"error": f"unknown action: {name}"}
    if args is None:
        args = {}
    if not isinstance(args, dict):
        return {"error": "args must be an object"}
    kw = {str(k): v for k, v in args.items()}
    try:
        inspect.signature(fn).bind(None, **kw)
    except TypeError as exc:
        return {"error": f"bad arguments for {name}: {exc}"}
    from . import store
    try:
        out = fn(Ctx(api), **kw)
    except store.Damaged as exc:  # a damaged store: nothing was written; the message says where the copy is
        out = {"error": str(exc), "damaged_file": str(exc.path or "")}
    except Exception as exc:
        _log()
        return _with_damage({"error": user_message(exc)})
    if out is None:
        out = {"ok": True}
    elif not isinstance(out, dict):
        out = {"value": out}
    return _with_damage(out)


def _with_damage(out: dict) -> dict:
    """Add `_damaged` (damaged stores, each with a plain message) so the page can tell the user once per file."""
    from . import store
    if store._DAMAGED:
        d = store.damaged()
        if d:
            out = dict(out)
            out["_damaged"] = d
    return out


def _log(message: str | None = None):
    try:
        from ..app import _log as log
        log(message)
    except Exception:  # an error that can't be logged must not stop the save that reports it: print both
        print(message or "", traceback.format_exc(), sep="\n", file=sys.stderr)


def rm_tree(path) -> None:
    """Delete a folder. One that is not there is fine; what cannot be deleted stays and is logged."""
    def failed(_f, p, info):
        if not isinstance(info[1], FileNotFoundError):
            _log(f"could not be deleted: {p}: {info[1]}")
    shutil.rmtree(path, onerror=failed)


def log_unless_gone(where: str, exc: OSError) -> None:
    """Log a file that is left out because it can't be read. One that is simply gone needs no entry."""
    if not isinstance(exc, FileNotFoundError):
        _log(f"{where}: {exc}")
