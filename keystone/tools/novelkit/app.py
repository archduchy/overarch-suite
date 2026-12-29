"""Desktop app (Keystone): the story bible in its own window (pywebview), with a book picker, refresh and chapter reader.

Start it with `NovelBible.pyw` (the desktop shortcut does) or `python novel.py app`. All data comes from
`viewer.bible_data()`; this file only finds books and serves them to the page.
"""
from __future__ import annotations

import collections
import os
import sys
import threading
import time
import traceback
from pathlib import Path

from . import features, fsig, research, winmotion
from .features import beta as feat_beta
from .features import history as feat_history
from .features import settings as feat_settings
from .features import store as feat_store
from .book import BOOKS_DIR, Book, BookError, list_books, read_text, split_frontmatter
from .lint import lint
from .model import Story
from .viewer import bible_data, book_stats, build_view, library_data, render_page

ROOT = BOOKS_DIR.parent
DEMO = ROOT / "tools" / "tests" / "fixtures" / "demo"
LOG = Path(os.environ.get("NOVELKIT_LOG") or ROOT / "app.log")  # the tests point it at a temp file (tests/_log_guard.py)
LOG_CAP = 200_000  # bytes; past this the oldest half of app.log is dropped
TASK_TTL = 60  # seconds the scheduled-task lookup (a ~1.3 s PowerShell call) is reused
_LOG_LOCK = threading.Lock()


def _tree_sig(root: Path, max_depth: int = 16):
    """Every file under a book folder with its mtime and size (folders by name), except .cache/ and app/ (the app's own
    notes and data, so saving one never rebuilds the story): any edit, new file,
    deletion or rename changes it. One os.scandir per folder (a few ms for a 1,200-chapter book). None if unreadable."""
    out = []
    stack = [(str(root), 0)]
    try:
        while stack:
            d, depth = stack.pop()
            if depth > max_depth:
                return None
            with os.scandir(d) as it:
                for e in it:
                    if e.is_dir():
                        if depth == 0 and e.name in (".cache", "app"):
                            continue
                        out.append((e.path, -1, -1))
                        stack.append((e.path, depth + 1))
                    else:
                        st = e.stat()
                        out.append((e.path, st.st_mtime_ns, st.st_size))
    except OSError:
        return None
    return frozenset(out)


def find_books() -> list[dict]:
    """Every book the app can open: those in books/, then the demo book (sample canon)."""
    found = [{"path": str(p), "label": _label(p)} for p in list_books()]
    if (DEMO / "book.yaml").is_file():
        found.append({"path": str(DEMO), "label": _demo_label()})
    return found


def _label(path: Path) -> str:
    try:
        return Book(path).title
    except Exception:  # BookError, or book.yaml locked by an editor or sync client for a moment
        return path.name


def _demo_label() -> str:
    title = _label(DEMO)
    return title if "demo" in title.lower() else f"{title} (demo)"


def library_books() -> list[Path]:
    """Novels for the All novels view: those in books/, or the demo book while there is none."""
    real = list_books()
    return real if real else ([DEMO] if (DEMO / "book.yaml").is_file() else [])


def default_book(books: list[dict]) -> str:
    """The Settings page's default book, else books/.current if it names a listed book, else the first real book,
    else the demo."""
    try:
        want = feat_settings.load().get("default_book") or ""
    except Exception:
        want = ""
    if want:
        for b in books:
            if Path(b["path"]).name == want:
                return b["path"]
    current = BOOKS_DIR / ".current"
    if current.is_file():
        want = current.read_text(encoding="utf-8").strip()
        for b in books:
            if Path(b["path"]).name == want and Path(b["path"]) != DEMO:
                return b["path"]
    return books[0]["path"] if books else ""


class Api:
    """Methods the page calls as `pywebview.api.<name>(...)`. Paths must come from find_books().
    dry_scrape=True makes the Research tab's Run button start a stand-in command instead of the real scraper."""

    def __init__(self, dry_scrape: bool = False):
        self._dry = bool(dry_scrape)  # features' ctx.dry: no processes, browsers, servers or network
        self._scrape = research.ScrapeRunner(dry_run=dry_scrape)
        self._guard = threading.Lock()
        self._locks: dict[str, threading.Lock] = {}
        self._memo: dict[str, dict] = {}
        self._task: tuple[float, dict] | None = None
        self._research = fsig.Memo(2)

    def _book(self, path: str) -> Book:
        self._allowed(path)
        return Book(path)

    @staticmethod
    def _allowed(path: str):
        """Raise BookError unless `path` is one of find_books()'s books. The same set as find_books (books/ plus the
        demo), without reading every book's title: this runs on every bridge call."""
        want = Path(path).resolve()
        if want == DEMO.resolve() and (DEMO / "book.yaml").is_file():
            return
        if want not in {p.resolve() for p in list_books()}:
            raise BookError("unknown book")

    # ---- per-book memo: Refresh with no edits, and All novels after Overview, reuse the work ----------------
    def _lock_for(self, root: Path):
        key = os.path.normcase(str(root))
        with self._guard:
            return key, self._locks.setdefault(key, threading.Lock())

    def _fresh_entry(self, root: Path, key: str) -> dict:
        """The memo entry {sig, book, story, issues} for `root`, rebuilt if any file changed. Call under its lock."""
        sig = _tree_sig(root)
        m = self._memo.get(key)
        if m is None or sig is None or m["sig"] != sig:
            self._memo.pop(key, None)
            book = Book(root)
            story = Story(book)
            m = {"sig": sig, "book": book, "story": story, "issues": lint(book, story)}
            if sig is not None:
                self._memo[key] = m
        return m

    def _entry(self, path) -> dict:
        """{book, story, issues} for a book (memoised like _built). The caller validates the path (_allowed)."""
        root = Path(path).resolve()
        key, lock = self._lock_for(root)
        with lock:
            return self._fresh_entry(root, key)

    def _built(self, path, part: str) -> dict:
        """bible_data ("bible") or book_stats ("stats") for the book at `path`. The Book, its replayed Story and lint
        issues are kept and reused while no file under the book changes (_tree_sig); one lock per book, so two
        threads asking for the same book compute it once. Results are shared: callers must not mutate them."""
        root = Path(path).resolve()
        key, lock = self._lock_for(root)
        with lock:
            m = self._fresh_entry(root, key)
            book = m["book"]
            if part == "bible":
                if "bible" not in m:
                    m["bible"] = bible_data(book, m["story"], m["issues"])
                    book.save()
                return m["bible"]
            today = time.strftime("%Y-%m-%d")  # book_stats' "pace" counts back from today
            if m.get("stats_day") != today:
                m["stats"], m["stats_day"] = book_stats(book, m["story"], m["issues"]), today
            return m["stats"]

    def books(self) -> dict:
        try:
            books = find_books()
            return {"books": books, "current": default_book(books), "novels": len(library_books())}
        except Exception as exc:
            _log()
            return {"books": [], "current": "", "novels": 0, "error": features.user_message(exc)}

    def library(self) -> dict:
        try:
            return library_data(library_books(), stats=lambda p: self._built(p, "stats"))
        except Exception as exc:
            _log()
            return {"error": features.user_message(exc)}

    # ---- Research tab (scraper data; see research.py) -------------------------
    def research(self) -> dict:
        """The Research tab's data. Kept while none of its inputs changes: the scraper's data folder, the research
        notes, the scraper's README/dashboard/report code, and each novel's book.yaml and style.md (the "compare with
        my books" part). Shared like _built's results (1.8 MB; a copy would cost more than the check): never mutate it."""
        try:
            paths = library_books()
            sc, rt = research.SCRAPER, research.ROOT
            sig = (fsig.tree(sc / "data", *(rt / d for d in research.NOTE_DIRS)),
                   fsig.files(sc / "README.md", sc / "dashboard.html", sc / "wn_report.py"),
                   tuple(fsig.files(p / "book.yaml", p / "style.md") for p in paths))

            def make():
                books = []
                for p in paths:
                    try:
                        books.append(Book(p))
                    except BookError:
                        pass
                return research.research_data(sc, books=books, root=rt)
            return self._research.get((str(sc), str(rt)), sig, make)
        except Exception as exc:
            _log()
            return {"error": features.user_message(exc)}

    def research_book(self, book_id: str) -> dict:
        try:
            return research.book_detail(str(book_id))
        except Exception as exc:
            _log()
            return {"error": features.user_message(exc)}

    def research_note(self, rel: str) -> dict:
        try:
            return research.read_note(str(rel))
        except Exception as exc:
            _log()
            return {"error": features.user_message(exc)}

    def scrape_start(self, mode: str, day: str | None = None) -> dict:
        try:
            return self._scrape.start(str(mode), str(day) if day else None)
        except Exception as exc:
            _log()
            return {"error": features.user_message(exc)}

    def scrape_status(self) -> dict:
        try:
            return self._scrape.status()
        except Exception as exc:
            _log()
            return {"error": features.user_message(exc)}

    def scrape_task(self) -> dict:
        try:
            now = time.monotonic()
            hit = self._task
            if hit and now - hit[0] < TASK_TTL:
                return dict(hit[1])
            out = research.scheduled_task()
            if "error" not in out:
                self._task = (now, dict(out))
            return out
        except Exception as exc:
            _log()
            return {"error": features.user_message(exc)}

    def open_url(self, url: str) -> dict:
        """Open a webnovel.com book page, or the scraper's own dashboard/README, in the default browser."""
        try:
            import webbrowser
            url = str(url)
            local = {"dashboard": research.SCRAPER / "dashboard.html", "readme": research.SCRAPER / "README.md"}
            if url in local:
                if not local[url].is_file():
                    return {"error": "not found"}
                webbrowser.open(local[url].as_uri())
                return {"ok": True}
            if not url.startswith(research.SITE) or any(c in url for c in "\"\n\r\t\0 <>"):
                return {"error": "only webnovel.com links are opened"}
            webbrowser.open(url)
            return {"ok": True}
        except Exception as exc:
            _log()
            return {"error": features.user_message(exc)}

    def load(self, path: str) -> dict:
        try:
            self._allowed(path)
            return self._built(path, "bible")
        except BookError as exc:
            return {"error": str(exc)}
        except Exception as exc:  # shown in the window instead of a blank page
            _log()
            return {"error": features.user_message(exc)}

    def chapter(self, path: str, n: int) -> dict:
        try:
            book = self._book(path)
            n = int(n)
            if n not in book.chapter_files():
                return {"error": "no such chapter"}
            # one read of the file, without loading the book's parse cache (what chapter_info + chapter_body give)
            p = book.chapter_files()[n]
            text = read_text(p)
            try:
                meta, body = split_frontmatter(text, book.rel(p))
            except BookError:
                meta, body = {}, text
            return {"n": n, "title": meta.get("title", ""), "body": body.strip()}
        except BookError as exc:
            return {"error": str(exc)}
        except Exception as exc:
            _log()
            return {"error": features.user_message(exc)}

    # ---- features: the one bridge method for every feature module (see features/__init__.py) ----
    def x(self, name: str, args: dict | None = None) -> dict:
        """Run feature action `name` with `args`; errors come back as {"error": ...}."""
        return features.dispatch(self, name, args)

    def _apply_theme(self, dark: bool) -> None:
        """Retint the window caption after the Settings page switches the theme."""
        h = _CHROME["hwnd"]
        if h:
            _tint(h, bool(dark))
            if _FS["on"]:  # full screen keeps no border and square corners
                _border(h, False)
                _corners(h, 1)

    # ---- window chrome (the page draws its own title bar when _CHROME["on"]) ----
    # These run on pywebview's JS-call threads, so they only PostMessage to the window (never Invoke/destroy).
    def win_state(self) -> dict:
        h = _CHROME["hwnd"]
        try:
            mx = bool(h and _u32().IsZoomed(h))
        except Exception:
            mx = False
        st = _STAGE.get("s")
        return {"chrome": bool(_CHROME["on"]), "max": mx, "fullscreen": bool(_FS["on"]), "hidden": bool(_FS["hidden"]),
                "taskbarOver": bool(_FS["above"] and _taskbar_over(h)),
                # the window morph's curve and duration (winmotion reads them from page/95-motion.*), Windows' own
                # animation switches, and whether the stage is up (the self-test waits for it to go)
                "motion": {"ease": winmotion._TOK["ease"], "ms": winmotion.DUR_MS, **winmotion.anim_settings()},
                "stage": {"ok": bool(st and st.ok), "active": bool(st and (st.run is not None or st.hand is not None)),
                          "error": st.error if st else "off"},
                **_rects(h)}

    def win_frame(self, w: int, hgt: int, fs: bool) -> dict:
        """The page has drawn a frame at w x hgt device pixels with body.fs == fs. During a full-screen switch this
        uncloaks the window once that frame matches the window's new client size and state."""
        h, seq = _CHROME["hwnd"], _FS["seq"]
        shown = staged = False
        try:
            if h and _FS["hidden"] and _FS["moved"] == seq:  # never before the switch has resized the window
                cw, ch = _client_size(h)
                if abs(int(w) - cw) <= 2 and abs(int(hgt) - ch) <= 2 and bool(fs) == bool(_FS["on"]):
                    st = _STAGE.get("s")
                    if st and st.ready(seq):  # with the stage up, it reveals at the end of its morph
                        staged = True
                    else:
                        shown = _fs_reveal(seq, "frame")
        except Exception:
            _log()
        # staged (review finding 7): the stage has the matching frame, so the page stops asking (each call crossed the
        # bridge to the UI thread while the stage was pacing its morph)
        return {"fullscreen": bool(_FS["on"]), "hidden": bool(_FS["hidden"]), "shown": shown, "staged": staged}

    def win_drag(self, edge: str = "move") -> dict:
        """Hand a title-bar drag (edge "move") or top-edge resize ("n", "nw", "ne", ...) back to Windows."""
        h, edge = _CHROME["hwnd"], str(edge)
        if not (_CHROME["on"] and h and edge in _HT) or _FS["on"]:
            return {"ok": False}
        u = _u32()
        if not (u.GetAsyncKeyState(2 if u.GetSystemMetrics(23) else 1) & 0x8000):  # button already released
            return {"ok": False}
        if edge != "move" and u.IsZoomed(h):
            return {"ok": False}
        from ctypes import byref, wintypes
        pt = wintypes.POINT()
        u.GetCursorPos(byref(pt))
        # ReleaseCapture only works on the thread that owns the capture, so the wndproc does it on the UI thread.
        u.PostMessageW(h, 0x00A1, _HT[edge], ((pt.y & 0xFFFF) << 16) | (pt.x & 0xFFFF))  # WM_NCLBUTTONDOWN
        return {"ok": True}

    def win_min(self) -> dict:
        return _post(0x0112, 0xF020)  # WM_SYSCOMMAND SC_MINIMIZE

    def win_zoom(self) -> dict:
        h = _CHROME["hwnd"]
        if _FS["on"]:  # the green light leaves full screen first
            return self.win_fullscreen()
        return _post(0x0112, 0xF120 if (h and _u32().IsZoomed(h)) else 0xF030)  # SC_RESTORE / SC_MAXIMIZE

    def win_fullscreen(self) -> dict:
        """Toggle true full screen (covers the window's monitor, taskbar included). With the custom chrome the
        work runs on the UI thread through the wndproc; with the native frame it runs here."""
        h = _CHROME["hwnd"]
        if not h:
            return {"ok": False}
        if _CHROME["on"]:
            return _post(_WM_FULLSCREEN, 0)
        try:
            _fs_toggle(h)
            return {"ok": True}
        except Exception:
            _log()
            return {"ok": False}

    def win_close(self) -> dict:
        return _post(0x0010, 0)  # WM_CLOSE


def _log(message: str | None = None):
    """Append the current traceback (or `message`) to app.log (several threads may log at once); keeps the file under LOG_CAP."""
    body = (str(message) + "\n") if message else traceback.format_exc()
    text = f"--- {time.strftime('%Y-%m-%d %H:%M:%S')} [{threading.current_thread().name}]\n{body}"
    with _LOG_LOCK:
        try:
            if LOG.is_file() and LOG.stat().st_size + len(text) > LOG_CAP:
                old = LOG.read_text(encoding="utf-8", errors="replace")
                old = old[len(old) // 2:]
                cut = old.find("\n--- ")  # start the kept half at an entry
                LOG.write_text(old[cut + 1:] if cut >= 0 else "", encoding="utf-8")
            with open(LOG, "a", encoding="utf-8") as f:
                f.write(text)
        except OSError:
            pass


# ---- custom window chrome (Windows only) ------------------------------------------------------------
# The native frame stays (resize borders, snap, shadow, rounded corners); a WM_NCCALCSIZE subclass turns the
# caption into client area so the page can draw an Apple-style title bar. Drag and top-edge resize go back to
# Windows via WM_NCLBUTTONDOWN. The caption/border colours are always tinted to the page, so even with the
# subclass off (NOVELKIT_NATIVE_FRAME=1, or a failure) there is no red bar.
_CHROME: dict = {"on": False, "hwnd": 0, "keep": []}  # keep: wndproc callbacks, referenced forever (never GC'd)
_HT = {"move": 2, "w": 10, "e": 11, "n": 12, "nw": 13, "ne": 14}  # HTCAPTION, HTLEFT, HTRIGHT, HTTOP, ...


def _is_dark() -> bool:
    """Dark is the app's look whatever the Windows theme. OVERARCH_THEME=light (or dark) wins; otherwise the
    Settings page's theme; the default is dark."""
    env = feat_settings.env_theme()
    if env:
        return env != "light"
    try:
        return feat_settings.load().get("theme") != "light"
    except Exception:
        return True


def _u32():
    """A PRIVATE user32 with full 64-bit signatures. Never set argtypes on ctypes.windll.user32: pywebview
    shares that one untyped."""
    u = getattr(_u32, "dll", None)
    if u is not None:
        return u
    import ctypes
    from ctypes import wintypes as W
    u = ctypes.WinDLL("user32", use_last_error=True)
    vp, lr, pt, rc = ctypes.c_void_p, ctypes.c_ssize_t, ctypes.POINTER(W.POINT), ctypes.POINTER(W.RECT)
    for name, args, res in (
            ("GetWindowLongPtrW", [W.HWND, ctypes.c_int], vp),
            ("SetWindowLongPtrW", [W.HWND, ctypes.c_int, vp], vp),
            ("CallWindowProcW", [vp, W.HWND, W.UINT, W.WPARAM, W.LPARAM], lr),
            ("SetWindowPos", [W.HWND, W.HWND, ctypes.c_int, ctypes.c_int, ctypes.c_int, ctypes.c_int, W.UINT], W.BOOL),
            ("PostMessageW", [W.HWND, W.UINT, W.WPARAM, W.LPARAM], W.BOOL),
            ("IsZoomed", [W.HWND], W.BOOL),
            ("IsIconic", [W.HWND], W.BOOL),
            ("GetDpiForWindow", [W.HWND], W.UINT),
            ("GetSystemMetricsForDpi", [ctypes.c_int, W.UINT], ctypes.c_int),
            ("GetSystemMetrics", [ctypes.c_int], ctypes.c_int),
            ("GetCursorPos", [pt], W.BOOL),
            ("GetAsyncKeyState", [ctypes.c_int], ctypes.c_short),
            ("ReleaseCapture", [], W.BOOL),
            ("ClientToScreen", [W.HWND, pt], W.BOOL),
            ("GetWindowRect", [W.HWND, rc], W.BOOL),
            ("GetClientRect", [W.HWND, rc], W.BOOL),
            ("ShowWindow", [W.HWND, ctypes.c_int], W.BOOL),
            ("MonitorFromWindow", [W.HWND, W.DWORD], W.HMONITOR),
            ("GetMonitorInfoW", [W.HMONITOR, vp], W.BOOL),
            ("GetAncestor", [W.HWND, W.UINT], W.HWND),
            ("GetWindow", [W.HWND, W.UINT], W.HWND),
            ("GetClassNameW", [W.HWND, W.LPWSTR, ctypes.c_int], ctypes.c_int),
            ("SetWinEventHook", [W.DWORD, W.DWORD, W.HMODULE, vp, W.DWORD, W.DWORD, W.DWORD], vp),
            ("UnhookWinEvent", [vp], W.BOOL),
            ("GetWindowPlacement", [W.HWND, vp], W.BOOL),
            ("SetWindowPlacement", [W.HWND, vp], W.BOOL)):
        f = getattr(u, name)
        f.argtypes, f.restype = args, res
    _u32.dll = u
    return u


def _dwm():
    """A private dwmapi (pywebview sets its own argtypes on windll.dwmapi)."""
    dwm = getattr(_dwm, "dll", None)
    if dwm is None:
        import ctypes
        from ctypes import wintypes as W
        dwm = ctypes.WinDLL("dwmapi")
        for name in ("DwmSetWindowAttribute", "DwmGetWindowAttribute"):
            f = getattr(dwm, name)
            f.argtypes, f.restype = [W.HWND, W.DWORD, ctypes.c_void_p, W.DWORD], ctypes.c_long
        _dwm.dll = dwm
    return dwm


def _tint(hwnd: int, dark: bool) -> None:
    """Match the DWM caption, border and caption text to the page (COLORREF is 0x00BBGGRR)."""
    import ctypes
    dwm = _dwm()
    for attr, val in ((20, int(dark)),                                   # DWMWA_USE_IMMERSIVE_DARK_MODE
                      (35, 0x000C0A0A if dark else 0x00F7F5F5),          # DWMWA_CAPTION_COLOR (#0a0a0c, the top bar)
                      (34, 0x00332A2A if dark else 0x00D6D1D1),          # DWMWA_BORDER_COLOR (#2a2a33, --line)
                      (36, 0x00F5F1F1 if dark else 0x001F1D1D),          # DWMWA_TEXT_COLOR (#f1f1f5, --ink)
                      (33, 2)):                                          # DWMWA_WINDOW_CORNER_PREFERENCE: round
        dwm.DwmSetWindowAttribute(hwnd, attr, ctypes.byref(ctypes.c_int(val)), 4)


# hidden/seq: the window is cloaked during a switch until the page has drawn at the new size (no stretched frame).
# log: cloak/reveal events with times (ms since the epoch), read by the self-test.
_FS: dict = {"on": False, "style": 0, "exstyle": 0, "place": None, "hidden": False, "seq": 0, "moved": 0, "hook": None, "above": False,
           "log": collections.deque(maxlen=64)}
_FS_LOCK = threading.Lock()
# seconds: show the window anyway if the page never reports a frame. The page reports one 50-180 ms after the resize
# normally, but 220-290 ms with its main thread stalled and more on a loaded machine; at 0.4 s the timer won such a race
# now and then and showed the stretched frame the cloak exists to hide (a `fullscreen` self-test failure, 2026-12-19).
# The page keeps reporting frames for 1 s after a switch (fsFrame in bible_page.html), so the net matches that.
_FS_REVEAL_TIMEOUT = 1.0
_WM_FULLSCREEN = 0x8051  # WM_APP + 0x51: Api.win_fullscreen -> _fs_toggle on the UI thread
_WM_FS_SHOWN = 0x8052  # WM_APP + 0x52: _fs_reveal -> _mark_fullscreen on the UI thread
_WM_STAGE_END = 0x8053  # WM_APP + 0x53: the stage's morph has ended (wParam: seq) -> uncloak under it, taskbar, handed
# The window morph (fifteenth pass, winmotion.py): a stage window shows the app's picture while the real window is
# cloaked for a size switch, warps it to the new rect on the page's curve, and hands over on a frame where both match.
_STAGE: dict = {"s": None}


def _stage_start() -> None:
    """Start the stage thread (its own message loop and windows); off with NOVELKIT_STAGE=0 or without the chrome."""
    if not winmotion.enabled() or _STAGE["s"] is not None:
        return
    try:
        _STAGE["s"] = winmotion.Stage(hidden=_HIDDEN["on"], on_end=_stage_end, taskbar_over=_stage_taskbar,
                                      reveal=lambda seq, why: _fs_reveal(seq, why))
        if not _STAGE["s"].ok:
            _log(f"stage off: {_STAGE['s'].error}")
    except Exception:
        _log()


def _stage_end(seq: int) -> None:
    """Stage thread: its hand-over picture covers the new rect at scale 1; the UI thread uncloaks under it."""
    h = _CHROME["hwnd"]
    if not (h and _u32().PostMessageW(h, _WM_STAGE_END, int(seq), 0)):
        _fs_reveal(seq, "stage")
        st = _STAGE.get("s")
        if st:
            st.handed(seq)


def _stage_taskbar() -> bool:
    """Stage thread, before it goes: in full screen, is a taskbar still above the page? Then raise the page again."""
    h = _CHROME["hwnd"]
    over = bool(h and _FS["on"] and _taskbar_over(h))
    if over:
        _u32().PostMessageW(h, _WM_FS_SHOWN, 0, 0)
    return over


def _stage_path(h: int, why: str) -> str:
    """'stage', or 'cloak: ...' when a monitor the switch starts or ends on has another DPI than the system's (the
    process is only system-DPI-aware, so the pictures would be mis-sized there; review 2026-12-20, finding 5)."""
    import ctypes
    rects = []
    try:
        WINDOWPLACEMENT, _ = _structs()
        wp = WINDOWPLACEMENT()
        wp.length = ctypes.sizeof(wp)
        if _u32().GetWindowPlacement(h, ctypes.byref(wp)):  # where a restore goes
            rects.append((wp.rcNormal.left, wp.rcNormal.top, wp.rcNormal.right, wp.rcNormal.bottom))
        if _FS["on"] and _FS.get("place") is not None:  # where leaving full screen goes
            n = _FS["place"].rcNormal
            rects.append((n.left, n.top, n.right, n.bottom))
        d = winmotion.monitor_dpis(h, rects)
    except Exception:
        _log()
        return "stage"
    return winmotion.dpi_path(d["system"], d["monitors"])


def _stage_begin(h: int, seq: int, why: str) -> bool:
    st = _STAGE.get("s")
    if not (st and st.ok and _CHROME["on"]):
        _STAGE["path"] = "cloak: stage off"
        return False
    path = os.environ.get("NOVELKIT_STAGE_PATH") if _HIDDEN["on"] else None  # the self-test's mixed-DPI round
    path = path or _stage_path(h, why)
    _STAGE["path"] = path
    if path != "stage":
        _log(f"window switch {why}: {path}")
        st.cancel("mixed-dpi")  # a stage still up from the last switch goes too
        return False
    try:
        return st.begin(h, seq, why)
    except Exception:
        _log()
        return False


def _stage_cancel(why: str) -> bool:
    """Minimize (or close) during a morph: the real window is shown and the stage goes at once, so Windows' minimize
    animation plays on the real window and no picture stays up (review 2026-12-20, finding 8)."""
    st = _STAGE.get("s")
    if not (st and (st.run is not None or st.hand is not None or st.shown)):
        return False
    try:
        _fs_reveal(_FS["seq"], why)
        return st.cancel(why)
    except Exception:
        _log()
        return False


def _border(h: int, on: bool) -> None:
    """The 1 px DWM border: none in full screen (DWMWA_COLOR_NONE), the theme's colour otherwise."""
    import ctypes
    try:
        if on:
            _tint(h, _is_dark())
        else:
            _dwm().DwmSetWindowAttribute(h, 34, ctypes.byref(ctypes.c_uint(0xFFFFFFFE)), 4)
    except Exception:
        _log()


def _structs():
    from ctypes import Structure, c_uint
    from ctypes import wintypes as W

    class WINDOWPLACEMENT(Structure):
        _fields_ = [("length", c_uint), ("flags", c_uint), ("showCmd", c_uint), ("ptMin", W.POINT),
                    ("ptMax", W.POINT), ("rcNormal", W.RECT)]

    class MONITORINFO(Structure):
        _fields_ = [("cbSize", W.DWORD), ("rcMonitor", W.RECT), ("rcWork", W.RECT), ("dwFlags", W.DWORD)]
    return WINDOWPLACEMENT, MONITORINFO


def _monitor_rect(h: int, work: bool = False):
    import ctypes
    _, MONITORINFO = _structs()
    mi = MONITORINFO()
    mi.cbSize = ctypes.sizeof(mi)
    if not _u32().GetMonitorInfoW(_u32().MonitorFromWindow(h, 2), ctypes.byref(mi)):  # MONITOR_DEFAULTTONEAREST
        return None
    return (mi.rcMonitor, mi.rcWork) if work else mi.rcMonitor


def _rects(h: int) -> dict:
    """Window rect and its monitor's rect, in physical pixels [left, top, right, bottom] (for win_state)."""
    try:
        from ctypes import byref, wintypes
        if not h:
            return {}
        rc = wintypes.RECT()
        _u32().GetWindowRect(h, byref(rc))
        m = _monitor_rect(h)
        return {"rect": [rc.left, rc.top, rc.right, rc.bottom], "monitor": [m.left, m.top, m.right, m.bottom] if m else None}
    except Exception:
        _log()
        return {}


def _fs_toggle(h: int) -> None:
    """True full screen on the monitor the window is on: drop the caption/frame styles and cover rcMonitor (the
    taskbar steps aside for a window that covers its whole monitor). Leaving restores the styles and the exact
    placement saved on entry (normal rect + maximised state), so a round trip never moves or grows the window.

    The window is cloaked (DWMWA_CLOAK) for the switch: otherwise DWM shows the WebView's last frame stretched to
    the new size for ~30 ms (2-8 frames) until Chromium draws at the new size, which looks like the page zooming
    in (or out, on leaving) and then snapping to fit. The page calls Api.win_frame after it has drawn at the new
    size, which uncloaks; a timer uncloaks anyway after _FS_REVEAL_TIMEOUT."""
    import ctypes
    WINDOWPLACEMENT, _ = _structs()
    u = _u32()
    m = None
    if not _FS["on"]:
        mw = _monitor_rect(h, work=True)
        if mw is None:
            return
        m, work = mw
    seq = _size_cloak(h, "fs-out" if _FS["on"] else "fs-in")
    _FS["own"] = True  # our own moves: not held to the monitor rect
    try:
        if not _FS["on"]:
            wp = WINDOWPLACEMENT()
            wp.length = ctypes.sizeof(wp)
            u.GetWindowPlacement(h, ctypes.byref(wp))
            _FS.update(place=wp, style=u.GetWindowLongPtrW(h, -16) or 0, exstyle=u.GetWindowLongPtrW(h, -20) or 0, on=True)
            # WS_CAPTION stays (fifteenth pass): Windows plays its minimize and restore animation only for a window with
            # a caption, and without it minimizing from full screen was an instant vanish. WS_THICKFRAME goes (review
            # 2026-12-20, finding 6): no snapping (Win+Left/Right) or sizing of a full-screen window; SC_MOVE/SC_SIZE
            # are refused in the wndproc and any other move or size is held to the monitor rect (WM_WINDOWPOSCHANGING).
            # With _FS on, WM_NCCALCSIZE makes the whole window client area, the border and rounded corners are off
            # (_border, _corners) and DWM draws no non-client parts (DWMWA_NCRENDERING_POLICY = DISABLED): no shadow
            # spilling onto a neighbouring monitor.
            u.SetWindowLongPtrW(h, -16, _FS["style"] & ~0x00040000)       # minus WS_THICKFRAME
            u.SetWindowLongPtrW(h, -20, _FS["exstyle"] & ~0x00020301)    # minus the edge ex-styles
            _nc_policy(h, 1)
            _border(h, False)
            _corners(h, 1)  # square corners while full screen
            if u.IsZoomed(h):
                # SW_RESTORE first (SW_SHOWNOACTIVATE in the hidden self-test). One SetWindowPlacement straight to the
                # monitor rect was tried (fifteenth pass): the page then never drew at the new size (WinForms kept its
                # layout) and the switch waited for the reveal timer, so the two steps stay; both happen under the
                # stage or the cloak.
                u.ShowWindow(h, 4 if _HIDDEN["on"] else 9)
            # FRAMECHANGED | SHOWWINDOW | NOCOPYBITS (never blit the old client bits into the new rect). HWND_TOPMOST
            # puts the page above the taskbar; _fs_level takes that back while another window is in use.
            u.SetWindowPos(h, -1 if _CHROME["on"] else 0, m.left, m.top, m.right - m.left, m.bottom - m.top,
                           0x0020 | 0x0040 | 0x0100 | (0x0010 if _HIDDEN["on"] else 0))
            _fs_watch(h, True)
        else:
            _FS["on"] = _FS["above"] = False
            _fs_watch(h, False)
            u.SetWindowPos(h, -2, 0, 0, 0, 0, 0x0002 | 0x0001 | 0x0010)  # HWND_NOTOPMOST; NOMOVE | NOSIZE | NOACTIVATE
            u.SetWindowLongPtrW(h, -16, _FS["style"])
            u.SetWindowLongPtrW(h, -20, _FS["exstyle"])
            _nc_policy(h, 0)
            if _FS["place"] is not None:
                if _HIDDEN["on"] and _FS["place"].showCmd == 1:
                    _FS["place"].showCmd = 4  # SW_SHOWNOACTIVATE: the hidden self-test window never activates
                u.SetWindowPlacement(h, ctypes.byref(_FS["place"]))
            # FRAMECHANGED | NOMOVE | NOSIZE | NOZORDER | NOACTIVATE | NOCOPYBITS
            u.SetWindowPos(h, None, 0, 0, 0, 0, 0x0020 | 0x0002 | 0x0001 | 0x0004 | 0x0010 | 0x0100)
            _corners(h, 2)
            _border(h, True)
    finally:
        _FS["own"] = False
        _size_moved(h, seq)


def _size_cloak(h: int, why) -> int:
    """Cloak the window for a size switch (full screen, or maximize/restore when why == "zoom"); returns its seq.
    With the stage (winmotion), the app's picture is put on screen first, on the window's exact client rect."""
    with _FS_LOCK:
        _FS["seq"] += 1
        seq = _FS["seq"]
        _FS["hidden"] = True
    staged = _stage_begin(h, seq, str(why or "")) if why else False
    try:
        _cloak(h, True)
    except Exception:
        _log()
    e = {"ev": "cloak", "t": time.time() * 1000, "seq": seq, "to": not _FS["on"], "stage": staged, "path": _STAGE.get("path")}
    if why:
        e["why"] = why
    _FS["log"].append(e)
    return seq


def _size_moved(h: int, seq: int) -> None:
    """The switch has resized the window: from now a matching page frame (win_frame) uncloaks it (or, with the stage,
    starts the end of its morph), or the timer does."""
    st = _STAGE.get("s")
    wait = _FS_REVEAL_TIMEOUT
    staged = bool(st and st.engaged(seq))
    if staged:  # before _FS["moved"]: a page frame that comes in between must find the run already moved
        st.moved(seq, winmotion.client_rect(h))
    _FS["moved"] = seq
    _FS["log"].append({"ev": "moved", "t": time.time() * 1000, "seq": seq, "client": list(_client_size(h))})
    if staged:
        wait += (winmotion.DUR_MS + winmotion.LATE_LIMIT_MS + winmotion.HAND_LIMIT_MS) / 1000  # the stage's own nets first
    t = threading.Timer(wait, _fs_reveal, (seq, "timeout"))
    t.daemon = True
    t.start()


def _nc_policy(h: int, policy: int) -> None:
    """DWMWA_NCRENDERING_POLICY: 1 (DISABLED, no frame or shadow: full screen), 0 (USEWINDOWSTYLE, as Windows does)."""
    try:
        import ctypes
        _dwm().DwmSetWindowAttribute(h, 2, ctypes.byref(ctypes.c_int(policy)), 4)
    except Exception:
        _log()


def _corners(h: int, pref: int) -> None:
    try:
        import ctypes
        _dwm().DwmSetWindowAttribute(h, 33, ctypes.byref(ctypes.c_int(pref)), 4)
    except Exception:
        _log()


def _cloak(h: int, on: bool) -> None:
    """DWMWA_CLOAK: hide the window from the screen while DWM keeps composing it (the WebView keeps drawing).
    A hidden self-test window stays cloaked for its whole life; the app's own cloak state is kept for its checks."""
    import ctypes
    _HIDDEN["cloak"] = bool(on)
    _dwm().DwmSetWindowAttribute(h, 13, ctypes.byref(ctypes.c_int(int(on or _HIDDEN["on"]))), 4)


def _is_cloaked(h: int) -> bool:
    import ctypes
    if _HIDDEN["on"]:
        return _HIDDEN["cloak"]  # what the app asked for; the window itself is always cloaked
    v = ctypes.c_int(0)
    _dwm().DwmGetWindowAttribute(h, 14, ctypes.byref(v), 4)  # DWMWA_CLOAKED
    return bool(v.value)


def _client_size(h: int) -> tuple[int, int]:
    from ctypes import byref, wintypes
    rc = wintypes.RECT()
    _u32().GetClientRect(h, byref(rc))
    return rc.right - rc.left, rc.bottom - rc.top


def _fs_reveal(seq: int, why: str, inline: bool = False) -> bool:
    """Show the window again after a size switch (any thread), unless a newer switch has started. inline (UI thread,
    the stage's hand-over): the taskbar is dealt with right here, while the stage still covers the screen."""
    with _FS_LOCK:
        if not _FS["hidden"] or seq != _FS["seq"]:
            return False
        _FS["hidden"] = False
    h = _CHROME["hwnd"]
    try:
        _cloak(h, False)
    except Exception:
        _log()
    e = {"ev": "reveal", "t": time.time() * 1000, "why": why, "seq": seq}
    try:
        e["client"] = list(winmotion.client_rect(h) or [])
    except Exception:
        pass
    _FS["log"].append(e)
    if inline:
        try:
            if _FS["on"]:
                _fs_level(h, h)
            _mark_fullscreen(h, _FS["on"])
        except Exception:
            _log()
    elif not (_CHROME["on"] and _u32().PostMessageW(h, _WM_FS_SHOWN, 0, 0)):
        _mark_fullscreen(h, _FS["on"])
    st = _STAGE.get("s")
    if st:
        st.revealed(seq, why)
    return True


def _fs_watch(h: int, on: bool) -> None:
    """While full screen, follow which window is in use (UI thread only: the callback needs its message loop)."""
    import ctypes
    from ctypes import wintypes as W
    u = _u32()
    if _FS["hook"]:
        u.UnhookWinEvent(_FS["hook"][0])
        _FS["hook"] = None
    if not (on and _CHROME["on"]):
        return

    def changed(_hook, _event, fg, *_):
        try:
            if _FS["on"] and fg:
                _fs_level(h, fg)
        except Exception:
            _log()

    cb = ctypes.WINFUNCTYPE(None, ctypes.c_void_p, W.DWORD, W.HWND, W.LONG, W.LONG, W.DWORD, W.DWORD)(changed)
    hook = u.SetWinEventHook(3, 3, None, ctypes.cast(cb, ctypes.c_void_p), 0, 0, 0)  # EVENT_SYSTEM_FOREGROUND
    if hook:
        _FS["hook"] = (hook, cb)  # the callback must outlive the hook


def _fs_level(h: int, fg: int) -> None:
    """Above the taskbar while the app (or its own dialog) is in use or the work is on another monitor; behind the
    window in use when that one is on the same monitor, so Alt+Tab and the Start menu behave as usual."""
    u = _u32()
    if u.GetAncestor(fg, 3) == h or u.MonitorFromWindow(fg, 2) != u.MonitorFromWindow(h, 2):  # GA_ROOTOWNER
        after = -1  # HWND_TOPMOST
    elif (u.GetWindowLongPtrW(fg, -20) or 0) & 8:
        after = -2  # HWND_NOTOPMOST: the window in use is topmost itself
    else:
        after = fg  # right behind it
    _FS["above"] = after == -1
    u.SetWindowPos(h, after, 0, 0, 0, 0, 0x0002 | 0x0001 | 0x0010 | 0x0200)  # NOMOVE | NOSIZE | NOACTIVATE | NOOWNERZORDER


def _taskbar_over(h: int) -> bool:
    """Is a taskbar of this window's monitor drawn above the window? (The self-test asks.)"""
    import ctypes
    u, x = _u32(), h
    name = ctypes.create_unicode_buffer(64)
    for _ in range(2000):
        x = u.GetWindow(x, 3)  # GW_HWNDPREV: the next window up
        if not x:
            return False
        u.GetClassNameW(x, name, 64)
        if name.value in ("Shell_TrayWnd", "Shell_SecondaryTrayWnd") and u.MonitorFromWindow(x, 2) == u.MonitorFromWindow(h, 2):
            return True
    return False


def _mark_fullscreen(h: int, on: bool) -> bool:
    """Tell the taskbar that this window is (no longer) full screen: ITaskbarList2::MarkFullscreenWindow. Windows
    works this out by itself only for a window it can see change size, and ours is cloaked while it does, so the
    taskbar used to stay on top of the page. Call it once the window is uncloaked."""
    import ctypes
    try:
        ole = ctypes.WinDLL("ole32")
        guid = ctypes.c_ubyte * 16
        clsid, iid = guid(), guid()
        ole.CLSIDFromString(ctypes.c_wchar_p("{56FDF344-FD6D-11d0-958A-006097C9A090}"), clsid)  # TaskbarList
        ole.CLSIDFromString(ctypes.c_wchar_p("{602D4995-B13A-429b-A66E-1935E44F4317}"), iid)  # ITaskbarList2
        hr0 = ole.CoInitializeEx(None, 2)  # already done on the UI thread; a JS-call thread needs it
        obj = ctypes.c_void_p()
        try:
            if ole.CoCreateInstance(clsid, None, 1, iid, ctypes.byref(obj)) or not obj.value:
                return False
            vt = ctypes.cast(ctypes.cast(obj, ctypes.POINTER(ctypes.c_void_p))[0], ctypes.POINTER(ctypes.c_void_p))
            call = lambda i, *types: ctypes.WINFUNCTYPE(ctypes.c_long, ctypes.c_void_p, *types)(vt[i])
            try:
                return call(3)(obj) == 0 and call(8, ctypes.c_void_p, ctypes.c_int)(obj, h, int(bool(on))) == 0
            finally:
                call(2)(obj)  # Release
        finally:
            if hr0 in (0, 1):
                ole.CoUninitialize()
    except Exception:
        _log()
        return False


def _install_chrome(hwnd: int) -> None:
    """Subclass the form so its caption becomes client area. Runs on the UI thread (before_show)."""
    import ctypes
    from ctypes import wintypes as W
    u = _u32()
    old = u.GetWindowLongPtrW(hwnd, -4)  # GWLP_WNDPROC
    if not old:
        raise OSError("GetWindowLongPtrW(GWLP_WNDPROC) failed")
    ours = set(_HT.values())
    WNDPROC = ctypes.WINFUNCTYPE(ctypes.c_ssize_t, W.HWND, W.UINT, W.WPARAM, W.LPARAM)

    class WINDOWPOS(ctypes.Structure):
        _fields_ = [("hwnd", W.HWND), ("after", W.HWND), ("x", ctypes.c_int), ("y", ctypes.c_int),
                    ("cx", ctypes.c_int), ("cy", ctypes.c_int), ("flags", W.UINT)]

    nest = [0]  # depth of WM_WINDOWPOSCHANGED handling

    def proc(h, msg, wp, lp):
        if _HIDDEN["on"]:
            if msg == 0x0046 and lp:  # WM_WINDOWPOSCHANGING
                try:
                    WINDOWPOS.from_address(lp).flags |= 0x0010  # SWP_NOACTIVATE
                except Exception:
                    _log()
            elif msg == 0x0021:  # WM_MOUSEACTIVATE
                return 3  # MA_NOACTIVATE
            elif msg == 0x0006 and (wp & 0xFFFF):  # WM_ACTIVATE (active or click-active): counted, the gate is 0
                _HIDDEN["activations"] = _HIDDEN.get("activations", 0) + 1
                _HIDDEN.setdefault("activationLog", []).append({"t": round(time.time() * 1000), "wp": int(wp & 0xFFFF),
                                                                "fs": bool(_FS["on"]), "zoomed": bool(u.IsZoomed(h))})
        if msg == 0x0047:  # WM_WINDOWPOSCHANGED
            nest[0] += 1
            try:
                return u.CallWindowProcW(old, h, msg, wp, lp)
            finally:
                nest[0] -= 1
        if msg == 0x0046 and lp and _FS["on"] and not _FS.get("own") and not u.IsIconic(h):
            # Full screen: the window stays on its monitor rect (no snap, keyboard move or size, other app's move).
            # Minimizing (to -32000) and coming back to the monitor rect go through.
            try:
                wpos = WINDOWPOS.from_address(lp)
                m = _monitor_rect(h)
                if m is not None and (wpos.flags & 0x0003) != 0x0003 and wpos.x > -32000:
                    rc = W.RECT()
                    u.GetWindowRect(h, ctypes.byref(rc))
                    x, y = (rc.left, rc.top) if wpos.flags & 0x0002 else (wpos.x, wpos.y)            # SWP_NOMOVE
                    cx, cy = (rc.right - rc.left, rc.bottom - rc.top) if wpos.flags & 0x0001 else (wpos.cx, wpos.cy)  # SWP_NOSIZE
                    if (x, y, cx, cy) != (m.left, m.top, m.right - m.left, m.bottom - m.top):
                        wpos.flags |= 0x0003
                        _FS["held"] = _FS.get("held", 0) + 1
            except Exception:
                _log()
        if msg == 0x0046 and nest[0] and lp:  # WM_WINDOWPOSCHANGING nested in WM_WINDOWPOSCHANGED
            # WinForms' RestoreWindowBoundsIfNecessary re-applies the size saved at maximize as a CLIENT size,
            # converted with a standard caption, so every maximize/restore would grow the window by the caption
            # height. Windows has already restored the right rect: keep it.
            try:
                if not (u.IsZoomed(h) or u.IsIconic(h)):
                    WINDOWPOS.from_address(lp).flags |= 0x0003  # SWP_NOSIZE|SWP_NOMOVE
            except Exception:
                _log()
            return u.CallWindowProcW(old, h, msg, wp, lp)
        if msg == 0x0083 and wp and _FS["on"] and not u.IsIconic(h):  # full screen: the client area is the whole window
            return 0  # (not when minimized: the 160x28 minimized rect then became the page's size, cause F, fifteenth pass)
        if msg == 0x0005:  # WM_SIZE: back from minimized in full screen, the page goes back above the taskbar (only
            # then: during a switch the window is cloaked, and marking it full screen while cloaked left the taskbar on top)
            if wp == 1:
                _FS["wasMin"] = True
            elif _FS.pop("wasMin", False) and _FS["on"] and _CHROME["on"] and not _FS["hidden"]:
                u.PostMessageW(h, _WM_FS_SHOWN, 0, 0)
        if msg == 0x0084 and _FS["on"]:  # full screen keeps WS_THICKFRAME (for the minimize animation): no resize edges
            return 1  # HTCLIENT
        if msg == 0x0112 and _FS["on"] and (wp & 0xFFF0) in (0xF030, 0xF120, 0xF010, 0xF000) and not u.IsIconic(h):
            return 0  # maximize/restore/move/size of a full-screen window (Win+Up, the system menu): ignored
        if msg == 0x0112 and (wp & 0xFFF0) == 0xF020:  # SC_MINIMIZE during a morph: the real window, no picture left
            _stage_cancel("minimize")
        if msg == _WM_STAGE_END:  # the stage's hand-over picture covers the new rect: uncloak under it, then the taskbar
            try:
                _fs_reveal(int(wp), "stage", inline=True)
            except Exception:
                _log()
            st = _STAGE.get("s")
            if st:
                st.handed(int(wp))
            return 0
        if msg == 0x0112 and (wp & 0xFFF0) in (0xF030, 0xF120) and not _FS["on"]:  # WM_SYSCOMMAND maximize/restore
            # The zoom light, a title-bar double-click, Win+Up/Down and the system menu all come here. Like a
            # full-screen switch, the window is cloaked until the page has drawn at the new size: otherwise DWM
            # shows the old frame stretched to the new size (icons and text go long or tall for a few frames).
            seq = 0
            try:
                if not u.IsIconic(h) and bool(u.IsZoomed(h)) == ((wp & 0xFFF0) == 0xF120):
                    seq = _size_cloak(h, "zoom")
            except Exception:
                _log()
            try:
                return u.CallWindowProcW(old, h, msg, wp, lp)
            finally:
                if seq:
                    _size_moved(h, seq)
        if msg == _WM_FULLSCREEN:
            try:
                _fs_toggle(h)
            except Exception:
                _log()
            return 0
        if msg == _WM_FS_SHOWN:
            try:
                if _FS["on"]:
                    _fs_level(h, h)  # again: raising it while cloaked can leave it under the taskbar
                _mark_fullscreen(h, _FS["on"])
            except Exception:
                _log()
            return 0
        if msg == 0x0083 and wp:  # WM_NCCALCSIZE: default insets keep the side/bottom resize borders
            r = W.RECT.from_address(lp)
            top = r.top
            u.CallWindowProcW(old, h, msg, wp, lp)
            try:
                extra = 0
                if u.IsZoomed(h):  # maximized windows hang off-screen by the frame; keep the page on screen
                    dpi = u.GetDpiForWindow(h)
                    extra = u.GetSystemMetricsForDpi(33, dpi) + u.GetSystemMetricsForDpi(92, dpi)
                r.top = top + extra  # SM_CYFRAME + SM_CXPADDEDBORDER
            except Exception:
                _log()
            return 0
        try:
            if msg == 0x00A1 and wp in ours:  # WM_NCLBUTTONDOWN from win_drag: free the WebView's capture here
                u.ReleaseCapture()
            elif msg == 0x0082:  # WM_NCDESTROY: unhook before the form goes away; the stage goes with the window
                u.SetWindowLongPtrW(h, -4, old)
                st = _STAGE.get("s")
                if st:
                    _STAGE["s"] = None
                    st.close()
                _CHROME["on"], _CHROME["hwnd"] = False, 0
        except Exception:
            _log()
        return u.CallWindowProcW(old, h, msg, wp, lp)

    cb = WNDPROC(proc)
    _CHROME["keep"].append(cb)  # a collected callback would crash the app on the next message
    u.SetWindowLongPtrW(hwnd, -4, ctypes.cast(cb, ctypes.c_void_p))
    u.SetWindowPos(hwnd, None, 0, 0, 0, 0, 0x0027)  # NOSIZE|NOMOVE|NOZORDER|FRAMECHANGED


def _post(msg: int, wp: int) -> dict:
    h = _CHROME["hwnd"]
    if not h:
        return {"ok": False}
    return {"ok": bool(_u32().PostMessageW(h, msg, wp, 0))}


def _nc_top_ok():
    """True when the client area starts at the window's top edge (no caption). None if unknown or maximized."""
    h = _CHROME["hwnd"]
    if not h:
        return None
    from ctypes import byref, wintypes
    u = _u32()
    if u.IsZoomed(h):
        return None
    pt, rc = wintypes.POINT(0, 0), wintypes.RECT()
    if not (u.ClientToScreen(h, byref(pt)) and u.GetWindowRect(h, byref(rc))):
        return None
    return pt.y == rc.top


ICON = Path(__file__).resolve().parents[1] / "keystone.ico"
BETA = feat_beta.build(ROOT)  # this folder's build info when it is the beta (see features/beta.py), else None
APP_ID = "Overarch.StoryBible.2" + (".Beta" if BETA else "")


def _app_identity() -> dict:
    """Taskbar identity: our own AppUserModelID (so Windows groups the window as Keystone, not python) and the
    Keystone icon for webview.start(icon=...), which the WinForms backend puts on the form."""
    try:
        import ctypes
        ctypes.WinDLL("shell32").SetCurrentProcessExplicitAppUserModelID(ctypes.c_wchar_p(APP_ID))
    except Exception:
        _log()
    return {"icon": str(ICON)} if ICON.is_file() else {}


PROFILE = ROOT / ".webview"


def _profile_kw() -> dict:
    """webview.start() arguments for the profile folder ({} = pywebview's own temp folder, deleted on close)."""
    in_test = bool(_HIDDEN["on"] or _ST.get("tmp"))
    want = os.environ.get("NOVELKIT_WEBVIEW_PROFILE") if in_test else None
    if in_test and (not want or Path(want).resolve() == PROFILE.resolve()):
        return {}  # a test never uses the app's own profile, even when the variable names it
    path = Path(want) if want else PROFILE
    try:
        path.mkdir(exist_ok=True)
        if not os.access(path, os.W_OK):
            return {}
    except OSError:
        _log()
        return {}
    try:
        from webview.platforms import edgechromium

        def clear_user_data(self):  # pywebview deletes the folder in private mode; ours is kept (only shut down)
            try:
                from System import Convert
                from System.Diagnostics import Process
                pid = Convert.ToInt32(self.webview.CoreWebView2.BrowserProcessId)
                self.webview.Dispose()
                Process.GetProcessById(pid).WaitForExit(3000)  # the browser writes its caches on the way out
            except Exception:
                pass
        edgechromium.EdgeChrome.clear_user_data = clear_user_data
    except Exception:
        _log()
        return {}
    return {"storage_path": str(path)}


def _set_relaunch(hwnd: int) -> None:
    """Per-window taskbar properties, so a pinned Keystone keeps its name and icon and relaunches the app
    (otherwise Windows pins pythonw.exe with the Python logo). ctypes COM: SHGetPropertyStoreForWindow ->
    IPropertyStore.SetValue (vtable 6) / Commit (7). Keys: PKEY_AppUserModel_{ID 5, RelaunchCommand 2,
    RelaunchIconResource 3, RelaunchDisplayNameResource 4}. Best effort: failures only go to the log."""
    try:
        import ctypes
        import uuid
        from ctypes import wintypes as W

        class GUID(ctypes.Structure):
            _fields_ = [("b", ctypes.c_byte * 16)]

        def guid(s):
            g = GUID()
            ctypes.memmove(g.b, uuid.UUID(s).bytes_le, 16)
            return g

        class PKEY(ctypes.Structure):
            _fields_ = [("fmtid", GUID), ("pid", W.DWORD)]

        class PROPVARIANT(ctypes.Structure):
            _fields_ = [("vt", ctypes.c_ushort), ("r1", ctypes.c_ushort), ("r2", ctypes.c_ushort),
                        ("r3", ctypes.c_ushort), ("p", ctypes.c_void_p), ("pad", ctypes.c_void_p)]

        root = Path(__file__).resolve().parents[2]
        exe = Path(sys.executable)
        pyw = exe.with_name("pythonw.exe") if exe.with_name("pythonw.exe").is_file() else exe
        values = {5: APP_ID, 2: f'"{pyw}" "{root / "NovelBible.pyw"}"', 4: "Keystone beta" if BETA else "Keystone"}
        if ICON.is_file():
            values[3] = f"{ICON},0"
        store = ctypes.c_void_p()
        hr = ctypes.WinDLL("shell32").SHGetPropertyStoreForWindow(
            W.HWND(hwnd), ctypes.byref(guid("886d8eeb-8cf2-4446-8d02-cdba1dbdcf99")), ctypes.byref(store))
        if hr != 0 or not store:
            return
        vt = ctypes.cast(store, ctypes.POINTER(ctypes.POINTER(ctypes.c_void_p))).contents
        set_value = ctypes.WINFUNCTYPE(ctypes.c_long, ctypes.c_void_p, ctypes.POINTER(PKEY),
                                       ctypes.POINTER(PROPVARIANT))(vt[6])
        commit = ctypes.WINFUNCTYPE(ctypes.c_long, ctypes.c_void_p)(vt[7])
        release = ctypes.WINFUNCTYPE(ctypes.c_ulong, ctypes.c_void_p)(vt[2])
        fmt = guid("9f4c2855-9f79-4b39-a8d0-e1d42de1d5f3")
        keep = []
        try:
            # the ID goes last: Windows reads the relaunch keys when the ID is set
            for pid in sorted(values, key=lambda k: k == 5):
                buf = ctypes.create_unicode_buffer(values[pid])
                keep.append(buf)
                pv = PROPVARIANT(vt=31, p=ctypes.cast(buf, ctypes.c_void_p))  # VT_LPWSTR
                set_value(store, ctypes.byref(PKEY(fmt, pid)), ctypes.byref(pv))
            commit(store)
        finally:
            release(store)
    except Exception:
        _log()


_HIDDEN: dict = {"on": False, "cloak": False}
_HIDDEN_ARGS = ("--disable-features=ElasticOverscroll,CalculateNativeWinOcclusion --disable-backgrounding-occluded-windows "
                "--disable-renderer-backgrounding --disable-background-timer-throttling")


def _hide_setup() -> None:
    """Before the self-test's webview starts: WebView2 (its own browser process, private mode) gets the no-occlusion
    switches. pywebview sets AdditionalBrowserArguments itself; the environment variable takes precedence over it."""
    os.environ["WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS"] = _HIDDEN_ARGS + " " + os.environ.get("NOVELKIT_TRY_ARGS", "")  # measuring only


def _hide_window(hwnd: int) -> None:
    """Cloak, never activate, no taskbar button (WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE, no WS_EX_APPWINDOW)."""
    import ctypes
    u = ctypes.WinDLL("user32", use_last_error=True)
    u.GetWindowLongPtrW.restype = ctypes.c_ssize_t
    u.GetWindowLongPtrW.argtypes = [ctypes.c_void_p, ctypes.c_int]
    u.SetWindowLongPtrW.restype = ctypes.c_ssize_t
    u.SetWindowLongPtrW.argtypes = [ctypes.c_void_p, ctypes.c_int, ctypes.c_ssize_t]
    ex = u.GetWindowLongPtrW(hwnd, -20)
    u.SetWindowLongPtrW(hwnd, -20, (ex | 0x80 | 0x08000000) & ~0x40000)
    _dwm().DwmSetWindowAttribute(hwnd, 13, ctypes.byref(ctypes.c_int(1)), 4)


def _fg() -> int:
    import ctypes
    u = ctypes.WinDLL("user32")
    u.GetForegroundWindow.restype = ctypes.c_void_p
    return int(u.GetForegroundWindow() or 0)


def _refresh_hz(hwnd: int) -> int:
    """The refresh rate of the monitor the window is on (0 when unknown)."""
    import ctypes
    from ctypes import wintypes as W

    class MI(ctypes.Structure):
        _fields_ = [("cbSize", W.DWORD), ("rcMonitor", W.RECT), ("rcWork", W.RECT), ("dwFlags", W.DWORD), ("szDevice", W.WCHAR * 32)]

    class DM(ctypes.Structure):
        _fields_ = [("dmDeviceName", W.WCHAR * 32), ("dmSpecVersion", W.WORD), ("dmDriverVersion", W.WORD), ("dmSize", W.WORD),
                    ("dmDriverExtra", W.WORD), ("dmFields", W.DWORD), ("pos", ctypes.c_long * 2), ("dmDisplayOrientation", W.DWORD),
                    ("dmDisplayFixedOutput", W.DWORD), ("dmColor", ctypes.c_short), ("dmDuplex", ctypes.c_short),
                    ("dmYResolution", ctypes.c_short), ("dmTTOption", ctypes.c_short), ("dmCollate", ctypes.c_short),
                    ("dmFormName", W.WCHAR * 32), ("dmLogPixels", W.WORD), ("dmBitsPerPel", W.DWORD), ("dmPelsWidth", W.DWORD),
                    ("dmPelsHeight", W.DWORD), ("dmDisplayFlags", W.DWORD), ("dmDisplayFrequency", W.DWORD)]
    try:
        u = ctypes.WinDLL("user32")
        u.MonitorFromWindow.restype = ctypes.c_void_p
        u.MonitorFromWindow.argtypes = [ctypes.c_void_p, W.DWORD]
        u.GetMonitorInfoW.argtypes = [ctypes.c_void_p, ctypes.c_void_p]
        u.EnumDisplaySettingsW.argtypes = [ctypes.c_wchar_p, W.DWORD, ctypes.c_void_p]
        mi = MI()
        mi.cbSize = ctypes.sizeof(MI)
        u.GetMonitorInfoW(u.MonitorFromWindow(hwnd, 2), ctypes.byref(mi))
        dm = DM()
        dm.dmSize = ctypes.sizeof(DM)
        if u.EnumDisplaySettingsW(mi.szDevice, 0xFFFFFFFF, ctypes.byref(dm)):  # ENUM_CURRENT_SETTINGS
            return int(dm.dmDisplayFrequency)
    except Exception:
        _log()
    return 0


# Measured in the hidden window before the suites run: the frame rate over ~1 s of rAF, the page's visibility, and a
# real screen change (its shapes' run, start to finish, on the full clock).
_HIDDEN_JS = r"""(async()=>{const r={};window.__hidden=null;try{
 const fps=()=>new Promise(res=>{let n=0,t0=0;const f=ts=>{if(!t0)t0=ts;n++;if(ts-t0<1000)requestAnimationFrame(f);else res(+((n-1)*1000/(ts-t0)).toFixed(1))};requestAnimationFrame(f)});
 for(let i=0;i<60&&!(window.D&&D.entities);i++)await new Promise(s=>setTimeout(s,100));
 await fps();r.fps=await fps();r.visibility=document.visibilityState;r.hidden=document.hidden;r.hasFocus=document.hasFocus();
 const g=OA.groups().find(x=>x!=="Overview"&&x!=="Settings")||"Story",was=OA.tab();
 const b=document.querySelector(`#tabs button[data-g="${CSS.escape(g)}"]`);const before=new Set(document.getAnimations());
 if(b){b.click();await new Promise(s=>setTimeout(s,30));const an=document.getAnimations().filter(a=>!before.has(a)&&a.effect&&a.effect.getTiming().duration>=300);
  const a=an.sort((x,y)=>y.effect.getTiming().duration-x.effect.getTiming().duration)[0];
  if(a){const D=a.effect.getTiming().duration,t0=performance.now();let n=0,on=true;const f=()=>{if(!on)return;n++;requestAnimationFrame(f)};requestAnimationFrame(f);
   try{await a.finished}catch(e){}on=false;const ms=performance.now()-t0;r.morph={duration:D,ms:+ms.toFixed(0),frames:n,fps:+(n*1000/Math.max(1,ms)).toFixed(1)}}
  else r.morph={none:true}}
 await new Promise(s=>setTimeout(s,500));OA.go(was);await new Promise(s=>setTimeout(s,700))}catch(e){r.error=String(e&&e.stack||e)}window.__hidden=r})()"""


_TRACE_KEY = {"ProxyMain::BeginMainFrame", "ProxyImpl::Commit", "LayerTreeHostImpl::ActivateSyncTree", "Display::DrawAndSwap",
              "ProxyImpl::ScheduledActionDraw", "Layerize", "UpdateLayoutTree", "FunctionCall", "TimerFire"}


def _trace_detail(ev: list, t0: float, upto: float = 260.0) -> dict:
    """Where the first frames of a change go (fourth pass, 2026-12-19): from a detail trace, the events of each thread
    in the first `upto` ms after the click (summed by name), the long ones in order, and the raster per layer."""
    import collections
    import json
    names = {(e.get("pid"), e.get("tid")): (e.get("args") or {}).get("name", "") for e in ev if e.get("ph") == "M" and e.get("name") == "thread_name"}
    per: dict = collections.defaultdict(collections.Counter)
    long_: list = []
    layers: dict = collections.defaultdict(lambda: [0, 0.0])
    for e in ev:
        if e.get("ph") != "X" or "dur" not in e:
            continue
        t = (e["ts"] - t0) / 1000
        if t < -5 or t > upto:
            continue
        th = names.get((e.get("pid"), e.get("tid")), str(e.get("tid")))
        d = e["dur"] / 1000
        per[th][e["name"]] += d
        if (d >= 1.5 or d >= .3 and e["name"] in _TRACE_KEY) and th != "GpuVSyncThread" and not e["name"].endswith("RunTask"):
            nm = e["name"][:48]
            if nm in ("FunctionCall", "TimerFire", "EventDispatch"):  # which script ran (name, file tail, line)
                dt = (e.get("args") or {}).get("data") or {}
                nm += " " + " ".join(str(x) for x in (dt.get("functionName") or dt.get("type") or "", str(dt.get("url") or "")[-28:], dt.get("lineNumber") or "") if x)
            long_.append([round(t, 1), round(d, 1), th[:18], nm[:110]])
        if e["name"] in ("RasterTask", "TaskSetFinishedTaskImpl") or "Raster" in e["name"]:
            td = ((e.get("args") or {}).get("tileData") or {})
            lid = td.get("layerId")
            if lid is not None:
                layers[lid][0] += 1
                layers[lid][1] += d
    top = {th: [[n, round(v, 1)] for n, v in c.most_common(10)] for th, c in per.items() if sum(c.values()) >= 2}
    lay = sorted(([k, v[0], round(v[1], 1)] for k, v in layers.items()), key=lambda x: -x[2])
    pipes = [[round((e["ts"] - t0) / 1000, 1), e.get("name", "")[:60], str((e.get("args") or {}).get("label", ""))[:300]] for e in ev
             if e.get("name") == "DeviceBase::APICreateRenderPipelineAsync" and e.get("ph") in ("X", "B", "i", "I", "n") and -5 <= (e["ts"] - t0) / 1000 <= upto]
    fxc = [e["dur"] / 1000 for e in ev if "CompileShader" in e.get("name", "") and e.get("ph") == "X" and "dur" in e]
    return {"fxc": len(fxc), "fxcMs": round(sum(fxc), 1), "pipes": pipes[:40], "threads": top, "long": sorted(long_)[:600], "rasterLayers": len(lay), "rasterTop": lay[:12],
            "rasterMs": round(sum(x[2] for x in lay), 1)}


def _trace_cpu(ev: list, t0: float, upto: float = 120.0) -> dict:
    """Wall time against thread CPU time of the top-level tasks of the threads that make a frame, in the first `upto`
    ms after the click (eleventh pass). A task whose wall time is far above its CPU time waited: for another process
    (the thread was not scheduled), for a lock or for the GPU. Only events with both `dur` and `tdur` count."""
    import collections
    names = {(e.get("pid"), e.get("tid")): (e.get("args") or {}).get("name", "") for e in ev if e.get("ph") == "M" and e.get("name") == "thread_name"}
    keep = ("CrRendererMain", "CrGpuMain", "VizCompositorThread", "Compositor", "CrBrowserMain")
    acc: dict = collections.defaultdict(lambda: [0.0, 0.0, 0, 0.0])  # wall, cpu, tasks, end of the last outer task
    for e in sorted((e for e in ev if e.get("ph") == "X" and "dur" in e and "tdur" in e and e.get("name", "").endswith("RunTask")),
                    key=lambda e: e["ts"]):
        t = (e["ts"] - t0) / 1000
        if t < 0 or t > upto:
            continue
        th = names.get((e.get("pid"), e.get("tid")), "")
        if th not in keep:
            continue
        a = acc[th]
        if e["ts"] < a[3]:  # nested in a task already counted
            continue
        a[3] = e["ts"] + e["dur"]
        a[0] += e["dur"] / 1000
        a[1] += e["tdur"] / 1000
        a[2] += 1
    return {th: {"wall": round(a[0], 1), "cpu": round(a[1], 1), "tasks": a[2]} for th, a in acc.items() if a[2]}


def _hidden_check(window, watch: dict) -> dict:
    """The proof that the hidden window renders like a visible one (see _HIDDEN_JS); watch holds the foreground samples."""
    out: dict = {"on": _HIDDEN["on"]}
    window.evaluate_js(_HIDDEN_JS)
    got = None
    for _ in range(100):
        time.sleep(0.1)
        got = window.evaluate_js("window.__hidden||null")
        if got:
            break
    out.update(got or {"error": "no result"})
    h = _CHROME.get("hwnd") or 0
    out["hz"] = _refresh_hz(h) if h else 0
    out["cloaked"] = _HIDDEN["on"] and bool(_is_cloaked_real(h))
    m = out.get("morph") or {}
    want = 0.9 * out["hz"] if out["hz"] else 54
    out["fpsOk"] = (out.get("fps") or 0) >= want
    out["morphOk"] = bool(m.get("duration")) and m.get("ms", 0) >= 0.9 * m["duration"] and m.get("ms", 0) <= m["duration"] + 250
    # the morph's own frame rate is main-thread bound (79-120 fps hidden; the cohere runs count as many frames per change hidden as visible): recorded, not gated
    out["ok"] = (not _HIDDEN["on"]) or (out["fpsOk"] and out["morphOk"] and out.get("visibility") == "visible" and out["cloaked"])
    return out


def _is_cloaked_real(h: int) -> bool:
    import ctypes
    v = ctypes.c_int(0)
    _dwm().DwmGetWindowAttribute(h, 14, ctypes.byref(v), 4)
    return bool(v.value)


class _FgWatch:
    """Watches the foreground window while the self-test runs: the hidden window must never be in front, not even for
    one frame. Three nets: an EVENT_SYSTEM_FOREGROUND hook (every switch, however brief, on its own message loop),
    polling every 2 ms, and the wndproc's count of WM_ACTIVATE (an activation even where Windows' foreground lock
    kept it from reaching the front, so a run on an idle machine cannot pass by luck)."""

    def __init__(self):
        self.stop, self.first, self.ours, self.changes, self.n = threading.Event(), _fg(), 0, 0, 0
        self.hook_ours, self.hook_events, self.hook_on, self.tid = 0, 0, False, 0
        _HIDDEN.setdefault("activations", 0)  # counted from the first show on (the window exists before this)
        threading.Thread(target=self._run, daemon=True).start()
        threading.Thread(target=self._hook, daemon=True).start()

    def _ours(self, f: int) -> bool:
        h = _CHROME.get("hwnd")
        return bool(h and f == h)

    def _run(self):
        import ctypes
        u = ctypes.WinDLL("user32")
        u.GetClassNameW.argtypes = [ctypes.c_void_p, ctypes.c_wchar_p, ctypes.c_int]
        u.GetWindowThreadProcessId.argtypes = [ctypes.c_void_p, ctypes.c_void_p]
        u.SetForegroundWindow.argtypes = [ctypes.c_void_p]
        t0, last, prev = time.time(), self.first, self.first
        self.log, self.handed = [], 0
        while not self.stop.wait(0.002):
            f = _fg()
            self.n += 1
            if f != last:
                self.changes += 1
                if len(self.log) < 12:  # what came to the front, when, and whose it is (for the report)
                    buf, pid = ctypes.create_unicode_buffer(64), ctypes.c_ulong(0)
                    u.GetClassNameW(f, buf, 64); u.GetWindowThreadProcessId(f, ctypes.byref(pid))
                    self.log.append({"ms": round((time.time() - t0) * 1000), "ours": self._ours(f), "ownProcess": pid.value == os.getpid(),
                                     "cls": buf.value, "hwnd": _CHROME.get("hwnd") or 0, "f": int(f or 0)})
                if not self._ours(last):
                    prev = last
                last = f
            if self._ours(f):
                self.ours += 1
                # never left there: the window the user had in front gets it back at once (we hold the foreground
                # right now, so Windows allows it); the gate still fails, this only keeps the user's keyboard focus
                if _HIDDEN["on"] and prev and u.SetForegroundWindow(prev):
                    self.handed += 1

    def _hook(self):
        import ctypes
        from ctypes import wintypes as W
        u = ctypes.WinDLL("user32")
        u.SetWinEventHook.restype = ctypes.c_void_p
        u.SetWinEventHook.argtypes = [W.DWORD, W.DWORD, ctypes.c_void_p, ctypes.c_void_p, W.DWORD, W.DWORD, W.DWORD]
        u.UnhookWinEvent.argtypes = [ctypes.c_void_p]
        k32 = ctypes.WinDLL("kernel32")
        self.tid = k32.GetCurrentThreadId()

        def seen(_hook, _event, hwnd, *_):
            self.hook_events += 1
            if self._ours(int(hwnd or 0)):
                self.hook_ours += 1

        cb = ctypes.WINFUNCTYPE(None, ctypes.c_void_p, W.DWORD, W.HWND, W.LONG, W.LONG, W.DWORD, W.DWORD)(seen)
        hook = u.SetWinEventHook(3, 3, None, ctypes.cast(cb, ctypes.c_void_p), 0, 0, 0)  # EVENT_SYSTEM_FOREGROUND, out of context
        self.hook_on = bool(hook)
        msg = W.MSG()
        try:
            while u.GetMessageW(ctypes.byref(msg), None, 0, 0) > 0:
                u.TranslateMessage(ctypes.byref(msg))
                u.DispatchMessageW(ctypes.byref(msg))
        finally:
            if hook:
                u.UnhookWinEvent(hook)

    def report(self) -> dict:
        self.stop.set()
        if self.tid:
            import ctypes
            ctypes.WinDLL("user32").PostThreadMessageW(self.tid, 0x0012, 0, 0)  # WM_QUIT ends the hook's loop
        acts = int(_HIDDEN.get("activations") or 0)
        return {"samples": self.n, "oursInFront": self.ours, "foregroundChanges": self.changes,
                "hook": self.hook_on, "hookEvents": self.hook_events, "hookOursInFront": self.hook_ours,
                "activations": acts, "refusedActivations": int(_HIDDEN.get("refused") or 0), "activationLog": list(_HIDDEN.get("activationLog") or [])[:10],
                "foregroundSame": _fg() == self.first, "changeLog": list(getattr(self, "log", [])), "handedBack": getattr(self, "handed", 0),
                "ok": self.ours == 0 and self.hook_ours == 0 and self.hook_on and (acts == 0 or not _HIDDEN["on"])}


_BOOT: dict = {}  # epoch ms of the startup phases, filled by _open_window (read by the self-test)


def _no_focus_on_show() -> None:
    """Hidden self-test only: pywebview's Shown handler calls webview.Focus(), and SetFocus activates the top-level
    window whatever its WS_EX_NOACTIVATE; a just-started process may take the foreground, so the hidden window came to
    the front ~100 ms after it opened (frames and pileup runs, 2026-12-19). Here the handler only signals 'shown'."""
    try:
        from webview.platforms import winforms as wf
        form = wf.BrowserView.BrowserForm
        if getattr(form, "_oa_nofocus", False):
            return

        def on_shown(self, *_):
            if not getattr(wf, "is_cef", False):
                self.shown.set()

        form.on_shown = on_shown
        # The form became the foreground window while pywebview built it (before before_show, so before the cloak, the
        # NOACTIVATE checks and the wndproc; fgprobe 2026-12-19). A CBT hook on the UI thread, set just before the form
        # is built, refuses every activation of that thread's windows while the self-test is hidden.
        init = form.__init__

        def __init__(self, *a, **k):
            _no_activate_thread()
            init(self, *a, **k)

        form.__init__ = __init__
        form._oa_nofocus = True
    except Exception:
        _log()


def _no_activate_thread() -> None:
    """WH_CBT on the calling (UI) thread: HCBT_ACTIVATE is refused while _HIDDEN is on (once per thread)."""
    import ctypes
    k32 = ctypes.WinDLL("kernel32")
    tid = k32.GetCurrentThreadId()
    if tid in _HIDDEN.setdefault("cbt", {}):
        return
    u = ctypes.WinDLL("user32")
    HOOKPROC = ctypes.WINFUNCTYPE(ctypes.c_ssize_t, ctypes.c_int, ctypes.c_size_t, ctypes.c_ssize_t)
    u.CallNextHookEx.argtypes = [ctypes.c_void_p, ctypes.c_int, ctypes.c_size_t, ctypes.c_ssize_t]
    u.CallNextHookEx.restype = ctypes.c_ssize_t
    u.SetWindowsHookExW.argtypes = [ctypes.c_int, ctypes.c_void_p, ctypes.c_void_p, ctypes.c_uint]
    u.SetWindowsHookExW.restype = ctypes.c_void_p

    def proc(code, wp, lp):
        if code == 5 and _HIDDEN["on"]:  # HCBT_ACTIVATE: refused
            _HIDDEN["refused"] = _HIDDEN.get("refused", 0) + 1
            return 1
        return u.CallNextHookEx(None, code, wp, lp)

    cb = HOOKPROC(proc)
    h = u.SetWindowsHookExW(5, ctypes.cast(cb, ctypes.c_void_p), None, tid)  # WH_CBT, this thread only
    _HIDDEN["cbt"][tid] = (h, cb)  # kept: a collected callback would crash the thread


def _first_paint(page: str) -> str:
    """The page with the saved text size already in it, so it doesn't start at 100 % and jump when the settings answer."""
    try:
        size = int(feat_settings.load().get("text_size") or 100)
    except Exception:
        return page
    return page if size == 100 else page.replace("</head>", f"<style>:root{{--oa-zoom:{size / 100:g}}}</style></head>", 1)


def _open_window(title: str, api, extra_modules: list[dict] | None = None, **kw):
    """Create the window (used by main() and the self-test). Chrome is set up in before_show, which pywebview
    runs synchronously on the UI thread after the form exists and before it is shown."""
    import webview
    dark = _is_dark()
    page = _first_paint(render_page("Keystone", None, app=True, extra_modules=extra_modules))
    if not dark:
        page = page.replace('<html lang="en">', '<html lang="en" class="light">', 1)
    if BETA:
        page = page.replace('<html lang="en"', '<html data-beta="1" lang="en"', 1)
    if _HIDDEN["on"]:
        kw["focus"] = False  # pywebview adds WS_EX_NOACTIVATE
    win = webview.create_window(title, html=page, js_api=api, width=1280, height=860, shadow=False,
                                background_color="#111115" if dark else "#f5f5f7", **kw)
    _BOOT["created"] = time.time() * 1000  # startup phases (self-test): the page is built, the window object exists
    if _HIDDEN["on"]:
        _no_focus_on_show()  # after "created": loading .NET here is the form's time, not the app's preparation

    def before_show():
        _BOOT["form"] = time.time() * 1000  # the WinForms form exists (.NET is up); WebView2 boots after this
        try:
            hwnd = int(win.native.Handle.ToInt64())
            _CHROME["hwnd"] = hwnd
            if _HIDDEN["on"]:
                try:
                    _hide_window(hwnd)  # before the first Show: it never flashes
                except Exception:
                    _log()
            _set_relaunch(hwnd)
            _tint(hwnd, dark)
            if os.environ.get("NOVELKIT_NATIVE_FRAME") != "1":
                _install_chrome(hwnd)
                _CHROME["on"] = True
                threading.Thread(target=_stage_start, name="overarch-stage-start", daemon=True).start()
        except Exception:
            _CHROME["on"] = False
            _log()

    win.events.before_show += before_show
    return win


_WINDOW_JS = r"""window.__winGate=async(opt)=>{opt=opt||{};const sleep=ms=>new Promise(r=>setTimeout(r,ms)),fs={rounds:[]};let cel=null;
 try{const eq=(x,y)=>JSON.stringify(x)===JSON.stringify(y),s0=await pywebview.api.win_state();fs.before=s0.rect;fs.button=!!document.getElementById("wfull");
  const MO=s0.motion||{ease:[.35,0,.15,1],ms:440};fs.motion=MO;fs.stage=s0.stage;const staged=!!(s0.stage&&s0.stage.ok);fs.staged=staged;
  const now=()=>performance.timeOrigin+performance.now();
  /* the page's own curve, read from the browser (a paused animation on EASE), to check the stage's path against */
  cel=document.createElement("i");cel.style.cssText="position:fixed;left:0;top:0;width:1px;height:1px;pointer-events:none;visibility:hidden";document.body.appendChild(cel);
  const can=cel.animate([{transform:"translateX(0px)"},{transform:"translateX(10000px)"}],{duration:MO.ms,easing:`cubic-bezier(${MO.ease.join(",")})`,fill:"both"});can.pause();
  const curveAt=t=>{can.currentTime=Math.max(0,Math.min(MO.ms,t));return new DOMMatrix(getComputedStyle(cel).transform).m41/10000};
  /* watch(fn): the page's frames (rAF, device px) and 1 ms samples in Python of the window's logical cloak, client size,
     whether the stage shows the app's picture and whether a taskbar is above the full-screen window, while fn runs and
     until 320 ms after the window is back (and the stage gone). Gates (fifteenth pass): holeMs (cloaked with no stage
     picture: what the user saw as the flash), taskbarOverMs, bad (on screen with a frame of another size), the stage's
     hand-over rect against the window's client rect at the reveal (px), its path against the page's curve, its pace. */
  const watch=async(fn,kind)=>{const fr=[];let go=true;const f=()=>{fr.push([now(),Math.round(innerWidth*devicePixelRatio),Math.round(innerHeight*devicePixelRatio)]);if(go)requestAnimationFrame(f)};
   requestAnimationFrame(f);const p0=await pywebview.api.selftest_probe(true);await sleep(60);const t0=now(),v=await fn();
   let ws=null;for(let i=0;i<80;i++){ws=await pywebview.api.win_state();if(!ws.hidden&&!(ws.stage&&ws.stage.active))break;await sleep(40)}
   await new Promise(r=>requestAnimationFrame(()=>r()));
   const q=document.getElementById("wtitle"),qb=q&&q.getBoundingClientRect(),titleOff=qb&&qb.width?+Math.abs((qb.left+qb.right)/2-innerWidth/2).toFixed(2):null;
   await sleep(320);go=false;const p=await pywebview.api.selftest_probe(false);
   let j=-1,bad=0,cloaked=0,hole=0,tb=0,stageMs=0,pt=null;
   for(const[t,c,w,h,sg,tbo]of p.samples){while(j+1<fr.length&&fr[j+1][0]<=t)j++;const dt=pt==null?0:t-pt;pt=t;
    if(c){cloaked++;if(!sg)hole+=dt}else if(!sg&&j>=0&&(Math.abs(fr[j][1]-w)>2||Math.abs(fr[j][2]-h)>2))bad++;
    if(sg)stageMs+=dt;if(tbo&&!c&&!sg)tb+=dt}
   const sq=p0&&p0.seq!=null?p0.seq:null,ev=p.log.filter(e=>sq!=null?e.seq>sq:e.t>=t0),rv=ev.filter(e=>e.ev==="reveal");
   const o={v,kind,bad,cloaked,samples:p.samples.length,frames:fr.length,sizesSeen:new Set(fr.filter(x=>x[0]>=t0).map(x=>x[1]+"x"+x[2])).size,
    events:ev.map(e=>e.ev+(e.why?":"+e.why:"")),holeMs:Math.round(hole),stageMs:Math.round(stageMs),taskbarOverMs:Math.round(tb),shownAfterMs:rv.length?Math.round(rv[0].t-t0):null,titleOff,hz:p.hz};
   const runs=((p.stage&&p.stage.runs)||[]).filter(r=>sq!=null&&r.seq>sq);o.runs=runs.length;const sr=runs.find(r=>r.r1)||runs[0]||null;
   if(sr){const cl=rv.length?rv[rv.length-1].client:null;
    o.hand={rect:sr.handRect||null,client:cl,px:cl&&sr.handRect?Math.max(...cl.map((x,i)=>Math.abs(x-sr.handRect[i]))):null,with:sr.handWith||null,pixels:sr.handPixels||null,end:sr.end||null,
     holdMs:sr.handT!=null?Math.round(sr.handT-MO.ms):null,snapMs:sr.snapMs,anim:sr.anim,newPicture:((sr.ev||[]).find(e=>e[0]==="newPicture")||[])[2]||null,taskbarOverAtEnd:sr.taskbarOverAtEnd,
     ev:(sr.ev||[]).map(e=>e[0]+"@"+Math.round(e[1]-t0)),input:sr.input||null};
    /* the stage takes the clicks on the old and the new rect (review finding 4): its region holds both, it says
       HTCLIENT and eats the mouse activation (the hidden test's stage stays click-through, reported as clickThrough) */
    const inR=(o2,i2)=>!!(o2&&i2&&o2[0]<=i2[0]&&o2[1]<=i2[1]&&o2[2]>=i2[2]&&o2[3]>=i2[3]),I=sr.input;
    o.hand.inputOk=!!(I&&I.hit===1&&I.eats&&inR(I.cover,sr.r0)&&(!sr.r1||inR(I.cover,sr.r1)));
    if(sr.r1&&sr.frames&&sr.frames.length&&sr.anim&&sr.seqs.length===1){let err=0;for(const fm of sr.frames){const e=curveAt(fm[1]);for(let i=0;i<4;i++)err=Math.max(err,Math.abs(fm[2+i]-(sr.r0[i]+(sr.r1[i]-sr.r0[i])*e)))}
     const iv=[];for(let i=1;i<sr.frames.length;i++)iv.push(sr.frames[i][0]-sr.frames[i-1][0]);iv.sort((a,b)=>a-b);const per=1000/(p.hz||60),cross=sr.frames.filter(fm=>fm[6]>0&&fm[6]<1);
     o.path={frames:sr.frames.length,errPx:+err.toFixed(2),endsOnTarget:eq(sr.handRect,sr.r1),crossFrames:cross.length,crossFromMs:cross.length?Math.round(cross[0][1]):null,
      pace:{periodMs:+per.toFixed(2),median:+(iv[iv.length>>1]||0).toFixed(2),p95:+(iv[Math.floor(iv.length*.95)]||0).toFixed(2),max:+(iv[iv.length-1]||0).toFixed(2)}};
     o.path.pace.ok=o.path.pace.p95<=1.5*per&&o.path.pace.max<=2*per+.5;if(!o.path.pace.ok)o.paceWarn=true;
     /* job C (sixteenth pass): per morph step, our own code (state, thumbnails) against the DwmFlush wait */
     if(sr.steps&&sr.steps.length){const st3=k=>{const v=sr.steps.map(x=>x[k]).sort((a,b)=>a-b);return{median:+(v[v.length>>1]).toFixed(2),p95:+(v[Math.floor(v.length*.95)]).toFixed(2),max:+(v[v.length-1]).toFixed(2)}};
      o.path.pace.own=st3(0);o.path.pace.flush=st3(1);o.path.pace.steps=sr.steps.length}}}
   const revealOk=rv.length===1&&(rv[0].why==="frame"||rv[0].why==="stage");
   o.stageOk=!staged||!!(sr&&o.hand.px===0&&o.hand.end==="handed"&&(!o.hand.pixels||o.hand.pixels.ok)&&o.hand.holdMs!=null&&o.hand.holdMs<=150&&rv.length&&rv[0].why==="stage"
    &&(!sr.anim||(o.path&&o.path.errPx<=1&&o.path.endsOnTarget))&&o.hand.inputOk);
   o.paths=[...new Set(ev.filter(e=>e.ev==="cloak").map(e=>e.path||"?"))];
   o.ok=bad===0&&o.holeMs===0&&o.taskbarOverMs===0&&cloaked>0&&p.samples.length>=100&&ev.some(e=>e.ev==="cloak")&&revealOk&&(titleOff==null||titleOff<=1)&&o.stageOk;
   return o};
  /* a round whose window ended up on another monitor (Windows moved it, or someone did: seen once at x=-1920) is run
     once more where the window now is; each round must come back to the rect it started from */
  const m0=JSON.stringify(s0.monitor);
  for(let k=0,again=0;k<3;k++){const b0=(await pywebview.api.win_state()).rect,r={max:k===2};if(r.max){const z=await watch(()=>pywebview.api.win_zoom(),"maximize");r.zoomIn=z;r.maxBefore=!!(await pywebview.api.win_state()).max}
   const w1=await watch(toggleFs,"fs-in");r.on=w1.v;r.enter=w1;const s1=await pywebview.api.win_state();r.state=s1.fullscreen;r.taskbarOver=s1.taskbarOver;r.rect=s1.rect;r.monitor=s1.monitor;r.bodyFs=document.body.classList.contains("fs");
   const sc=document.getElementById("scroller").getBoundingClientRect(),cb=document.getElementById("chromebar").getBoundingClientRect();
   r.hold=await pywebview.api.selftest_fs_hold();
   r.holdOk=!!(r.hold.ok&&eq(r.hold.rect,r.hold.monitor)&&!r.hold.thickframe&&r.hold.caption&&!r.hold.ncRendering);
   r.barVisible=cb.height>0;r.underBar=sc.top>=cb.bottom-1&&Math.abs(sc.bottom-innerHeight)<=1;r.inner=[innerWidth,innerHeight];
   const w2=await watch(toggleFs,"fs-out");r.off=w2.v===false;r.leave=w2;const s2=await pywebview.api.win_state();r.after=s2.rect;r.stateOff=s2.fullscreen===false;r.bodyOff=!document.body.classList.contains("fs");
   if(r.max){r.maxAfter=!!s2.max;const z=await watch(()=>pywebview.api.win_zoom(),"restore");r.zoomOut=z;r.after=(await pywebview.api.win_state()).rect}
   r.sizesSeen=w1.sizesSeen;
   r.clean=w1.ok&&w2.ok&&(!r.max||(r.zoomIn.ok&&r.zoomOut.ok));
   r.ok=r.state===true&&!r.taskbarOver&&r.bodyFs&&eq(r.rect,r.monitor)&&r.barVisible&&r.underBar&&r.off&&r.stateOff&&r.bodyOff&&eq(r.after,b0)&&r.clean&&r.holdOk&&(!r.max||(r.maxBefore&&r.maxAfter));
   r.otherMonitor=JSON.stringify(r.monitor)!==m0;
   if(!r.ok&&r.otherMonitor&&!again){again=1;fs.movedRound=r;const ws=await pywebview.api.win_state();if(ws.max){await pywebview.api.win_zoom();await sleep(600)}k--;continue}
   fs.rounds.push(r)}
  if(staged){/* Windows' client-area animations off: the switch is one frame, still with no hole */
   await pywebview.api.selftest_stage_anim(false);try{const a1=await watch(toggleFs,"fs-in, animations off"),a2=await watch(toggleFs,"fs-out, animations off");
    fs.animOff={enter:a1,leave:a2,ok:a1.ok&&a2.ok&&!!a1.hand&&a1.hand.anim===false}}finally{await pywebview.api.selftest_stage_anim(true)}
   /* a second click 120 ms into the morph: it turns round from where it is, and ends back where it started */
   const b1=(await pywebview.api.win_state()).rect;
   const w=await watch(async()=>{const p1=toggleFs();await sleep(120);const p2=toggleFs();await p1;await p2},"double click");await sleep(300);const s=await pywebview.api.win_state();
   if(document.body.classList.contains("fs")!==!!s.fullscreen)await refreshFs();
   fs.double={holeMs:w.holeMs,taskbarOverMs:w.taskbarOverMs,bad:w.bad,runs:w.runs,events:w.events,fullscreen:s.fullscreen,rectBack:eq(s.rect,b1),hand:w.hand||null,
    ok:w.holeMs===0&&w.bad===0&&w.taskbarOverMs===0&&s.fullscreen===false&&!s.hidden&&!(s.stage&&s.stage.active)&&eq(s.rect,b1)}}
  {/* minimize and back, in a window and in full screen: the minimize animation needs WS_CAPTION (kept in full screen
     since the fifteenth pass); the page's size before and after, and whether it changed while minimized (cause F) */
   const mn={};let rs=0;const onr=()=>rs++,sz=()=>[innerWidth,innerHeight,document.visibilityState];addEventListener("resize",onr);
   try{for(const inFs of[false,true]){if(inFs)await watch(toggleFs,"fs-in for minimize");const o={before:sz()};rs=0;
     o.min=await pywebview.api.selftest_minimize("min");await sleep(400);o.during=sz();o.resizesWhileMin=rs;
     o.restore=await pywebview.api.selftest_minimize("restore");await sleep(500);o.after=sz();o.resizes=rs;const s=await pywebview.api.win_state();
     o.state={fullscreen:s.fullscreen,taskbarOver:s.taskbarOver,rect:s.rect,monitor:s.monitor};
     o.sizeKept=o.after[0]===o.before[0]&&o.after[1]===o.before[1];o.pageResizedWhileMin=o.during[0]!==o.before[0]||o.during[1]!==o.before[1];
     o.ok=!!(o.min.iconic&&o.min.caption&&!o.restore.iconic&&o.sizeKept&&!o.pageResizedWhileMin&&(!inFs||(s.fullscreen&&eq(s.rect,s.monitor)&&!s.taskbarOver)));mn[inFs?"fullscreen":"normal"]=o;
     if(inFs)await watch(toggleFs,"fs-out after minimize")}}finally{removeEventListener("resize",onr)}
   if(staged){/* minimize 150 ms into a morph (the SC_MINIMIZE path): the real window shown, the stage gone at once */
    const o={};const p1=toggleFs();await sleep(150);o.min=await pywebview.api.selftest_minimize("min-mid");await p1;await sleep(300);
    o.restore=await pywebview.api.selftest_minimize("restore");await sleep(500);let s=await pywebview.api.win_state();
    if(s.fullscreen)await watch(toggleFs,"fs-out after mid-morph minimize");s=await pywebview.api.win_state();if(document.body.classList.contains("fs")!==!!s.fullscreen)await refreshFs();
    const m=o.min.mid||{};o.ok=!!(o.min.iconic&&m.activeBefore&&m.cancelled&&!m.activeAfter&&!m.hidden&&!o.restore.iconic&&!s.fullscreen&&!s.hidden);mn.midMorph=o}
   mn.ok=!!(mn.normal&&mn.normal.ok&&mn.fullscreen&&mn.fullscreen.ok&&(!staged||(mn.midMorph&&mn.midMorph.ok)));fs.minimize=mn}
  const all=[];for(const r of fs.rounds)for(const k of["zoomIn","enter","leave","zoomOut"])if(r[k])all.push(r[k]);if(fs.animOff)all.push(fs.animOff.enter,fs.animOff.leave);
  fs.summary={switches:all.length,holeMsMax:Math.max(0,...all.map(x=>x.holeMs)),holeMsSum:all.reduce((s,x)=>s+x.holeMs,0),taskbarOverMsMax:Math.max(0,...all.map(x=>x.taskbarOverMs)),
   badMax:Math.max(0,...all.map(x=>x.bad)),handPxMax:Math.max(0,...all.map(x=>x.hand&&x.hand.px!=null?x.hand.px:0)),holdMsMax:Math.max(0,...all.map(x=>x.hand&&x.hand.holdMs!=null?x.hand.holdMs:0)),
   pathErrMax:Math.max(0,...all.map(x=>x.path?x.path.errPx:0)),paceP95Max:Math.max(0,...all.map(x=>x.path?x.path.pace.p95:0)),paceMax:Math.max(0,...all.map(x=>x.path?x.path.pace.max:0)),
   ownP95Max:Math.max(0,...all.map(x=>x.path&&x.path.pace.own?x.path.pace.own.p95:0)),ownMedMax:Math.max(0,...all.map(x=>x.path&&x.path.pace.own?x.path.pace.own.median:0)),flushP95Max:Math.max(0,...all.map(x=>x.path&&x.path.pace.flush?x.path.pace.flush.p95:0)),
   shownAfterMsMax:Math.max(0,...all.map(x=>x.shownAfterMs||0)),titleOffMax:Math.max(0,...all.map(x=>x.titleOff||0)),failed:all.filter(x=>!x.ok).map(x=>x.kind)};
  /* job C (sixteenth pass): the morph's pace is DWM's (the wait in DwmFlush), which a hidden run cannot gate; our own
     code per step is reported beside it (median 0.17 ms, p95 0.29-0.59 ms on a quiet machine, p95 8.6 ms with other
     apps busy), a warning only: under load it measures the machine, not the code */
  fs.summary.ownWarn=fs.summary.ownP95Max>1.5;
  fs.ok=fs.rounds.length===3&&fs.rounds.every(r=>r.ok)&&(!opt.chrome||fs.button)&&(!staged||(fs.animOff&&fs.animOff.ok&&fs.double&&fs.double.ok))&&fs.minimize.ok}
 catch(e){fs.error=String(e&&e.stack||e);fs.ok=false}finally{if(cel)cel.remove()}
 return fs}"""
_WINDOW_ONLY_JS = r"""(async()=>{const sleep=ms=>new Promise(r=>setTimeout(r,ms));for(let i=0;i<150&&!(window.D&&D.entities);i++)await sleep(100);
 await sleep(800);const r={};try{const s=await pywebview.api.win_state();r.window=await __winGate({chrome:!!(s&&s.chrome)})}catch(e){r.window={ok:false,error:String(e)}}window.__result=r})()"""


_SELFTEST_JS = r"""(async()=>{
 const sleep=ms=>new Promise(r=>setTimeout(r,ms)),errs=[],out={};window.__partial=out;
 window.addEventListener("error",e=>errs.push(String(e.message)));
 window.addEventListener("unhandledrejection",e=>errs.push("unhandled promise: "+String(e.reason&&e.reason.message||e.reason)));
 /* theme sweep: every visible control must have the app's look, never the browser's own (compared with the same
    controls in a blank frame, so "default" means exactly what the browser would draw) */
 const UA=(()=>{const f=document.createElement("iframe");f.style.cssText="position:fixed;left:-9999px;top:0;width:500px;height:300px";document.body.appendChild(f);const d=f.contentDocument;
  d.open();d.write('<!doctype html><body><select><option>x</option></select><input><input type=search><input type=number><input type=date><input type=time><input type=checkbox><input type=radio><input type=range><input type=color><textarea></textarea><button>b</button><a href="#x">a</a><details><summary>s</summary></details><progress></progress><meter></meter><fieldset></fieldset>');d.close();
  const o={},w=f.contentWindow;for(const e of [...d.body.querySelectorAll("*")]){const c=w.getComputedStyle(e),k=uaKey(e);if(o[k])continue;
   o[k]={bw:c.borderTopWidth,bs:c.borderTopStyle,bc:c.borderTopColor,bg:c.backgroundColor,ff:c.fontFamily,col:c.color,ap:c.appearance,disp:c.display}}f.remove();return o})();
 function uaKey(e){const t=e.tagName.toLowerCase();return t==="input"?"input:"+(e.getAttribute("type")||"text").toLowerCase():t}
 const SWEEP={n:0,controls:0,problems:[],seen:new Set(),modals:[]};
 window.__sweep=(root,label)=>{const out=[],bodyFF=getComputedStyle(document.body).fontFamily;
  for(const e of root.querySelectorAll("select,input,textarea,button,a[href],summary,progress,meter,fieldset")){
   const r=e.getBoundingClientRect(),c=getComputedStyle(e);if(r.width<1||r.height<1||c.visibility==="hidden"||e.closest("[hidden]")||e.type==="hidden")continue;
   if(e.closest("#gcv,.gcanvas"))continue;
   let k=uaKey(e);if(k.startsWith("input:")&&!UA[k])k="input:text";const ua=UA[k];if(!ua)continue;SWEEP.controls++;
   const nm=(e.id?"#"+e.id:"")+(typeof e.className==="string"&&e.className?"."+e.className.trim().split(/\s+/).join("."):"")||e.textContent.trim().slice(0,20);
   const bad=[];
   /* a button keeps appearance:auto in its computed style even when styled; its default look is caught by the border/background checks */
   if(!["a","summary","fieldset","meter","button"].includes(k)&&ua.ap!=="none"&&c.appearance!=="none")bad.push("native look");
   if(parseFloat(c.borderTopWidth)>0&&c.borderTopWidth===ua.bw&&c.borderTopStyle===ua.bs&&c.borderTopColor===ua.bc)bad.push("default border");
   if(ua.bg!=="rgba(0, 0, 0, 0)"&&c.backgroundColor===ua.bg&&c.backgroundImage==="none")bad.push("default background");
   if(c.fontFamily===ua.ff&&c.fontFamily!==bodyFF)bad.push("default font");
   if(k==="a"&&(c.color==="rgb(0, 0, 238)"||c.color==="rgb(85, 26, 139)"))bad.push("default link colour");
   if(k==="summary"&&c.display==="list-item"&&getComputedStyle(e,"::marker").content!=="none")bad.push("default disclosure triangle");
   if(k==="select"){if(!/url\(/.test(c.backgroundImage))bad.push("no arrow");if(parseFloat(c.borderTopWidth)>0||parseFloat(c.borderLeftWidth)>0)bad.push("border");
    if(parseFloat(c.paddingRight)<16)bad.push("text runs under the arrow (padding-right "+c.paddingRight+")")}
   if(bad.length){const key=label.replace(/ \((dark|light)\)$/,"")+"|"+nm+"|"+bad.join(",")+"|"+(document.documentElement.classList.contains("light")?"l":"d");
    if(!SWEEP.seen.has(key)){SWEEP.seen.add(key);out.push({at:label,el:k+" "+nm,bad})}}}
  SWEEP.problems.push(...out);return out};
 new MutationObserver(ms=>{for(const m of ms)for(const n of m.addedNodes)if(n.nodeType===1&&n.classList.contains("oamodal"))setTimeout(async()=>{
  /* not while the dialog (or anything) is still opening: two theme flips mid-animation were the 12-14 ms frame that the
     frame gate (__popFrames) measured in every dialog opening of the full self-test (tenth pass) */
  for(let i=0;i<40&&document.getAnimations().some(a=>a.playState==="running"&&a.effect&&a.effect.getTiming().iterations!==Infinity);i++)await sleep(50);
  if(!n.isConnected)return;
  const t=(n.querySelector(".oamhead,h3,.oamtitle")||{}).textContent||"(untitled)";const was=document.documentElement.classList.contains("light");
  const b=[...__sweep(n,"dialog "+t.trim().slice(0,40)+(was?" (light)":" (dark)"))];document.documentElement.classList.toggle("light",!was);
  b.push(...__sweep(n,"dialog "+t.trim().slice(0,40)+(was?" (dark)":" (light)")));document.documentElement.classList.toggle("light",was);SWEEP.modals.push(t.trim().slice(0,40))},150)}).observe(document.body,{childList:true});
 for(let i=0;i<100&&!(D&&D.entities);i++)await sleep(100);
 if(!(D&&D.entities)){window.__result={ok:false,why:"book never loaded",errs};return}
 const main=document.getElementById("main"),at=document.getElementById("at"),pt=()=>document.getElementById("pageTitle").textContent;
 const sbBad=new Set();let sbN=0;
 /* gaps between neighbouring controls in the rows where buttons sit side by side (fails under 6 px) */
 window.__gaps=(label)=>{const rows=[".tright",".ctrls",".rbar","body.gfull .titlerow"],res=[];
  for(const sel of rows)for(const row of document.querySelectorAll(sel)){const kids=[...row.children].filter(e=>{const r=e.getBoundingClientRect(),c=getComputedStyle(e);return r.width>0&&r.height>0&&c.visibility!=="hidden"&&c.display!=="none"&&c.position!=="absolute"&&c.position!=="fixed"});
   for(let i=1;i<kids.length;i++){const a=kids[i-1].getBoundingClientRect(),b=kids[i].getBoundingClientRect();
    if(Math.min(a.bottom,b.bottom)-Math.max(a.top,b.top)<4)continue;/* wrapped onto another line */
    const gap=Math.round((Math.max(a.left,b.left)-Math.min(a.right,b.right))*10)/10,nm=e=>e.id?"#"+e.id:(e.className&&typeof e.className==="string"?"."+e.className.split(" ")[0]:e.tagName.toLowerCase());
    res.push({at:label,row:sel,pair:nm(kids[i-1])+" | "+nm(kids[i]),gap})}}
  return res};
 const gapRes=[];
 /* second row centred under the main bar: per group, |centre(#subtabs) - centre(#tabs)| (clamped rows only need to stay inside) */
 window.__centres=(label)=>{const res=[],was=tab;for(const g of OA.groups().filter(x=>x!=="Settings")){const b=document.querySelector(`#tabs button[data-g="${CSS.escape(g)}"]`);if(!b)continue;b.click();
   const st=document.getElementById("subtabs");if(!document.getElementById("subrow").classList.contains("on"))continue;
   const t=document.getElementById("tabs").getBoundingClientRect(),s=st.getBoundingClientRect(),r=document.getElementById("subrow").getBoundingClientRect();
   const d=Math.round(((s.left+s.width/2)-(t.left+t.width/2))*10)/10,clamped=s.left<=r.left+16.5||s.right>=r.right-16.5;
   res.push({at:label,group:g,diff:d,clamped,inside:s.left>=-.5&&s.right<=innerWidth+.5,ok:(clamped||Math.abs(d)<=1)&&s.left>=-.5&&s.right<=innerWidth+.5})}
  OA.go(was);return res};
 const sbCheck=()=>{const els=[document.documentElement,document.body,...[...document.querySelectorAll("*")].filter(e=>{const c=getComputedStyle(e);return/(auto|scroll)/.test(c.overflowX+" "+c.overflowY)})];
  sbN=Math.max(sbN,els.length);for(const e of els){const c=getComputedStyle(e);if(c.scrollbarColor!=="auto"||c.scrollbarWidth!=="auto")sbBad.add(e.id||String(e.className)||e.tagName)}};
 out.landing=pt();
 /* startup: wait until Today has painted with its data and no bridge call is in flight for 400 ms */
 {for(let i=0;i<100&&!("Today" in OA.perf().first);i++)await sleep(50);let quiet=0;for(let i=0;i<100&&quiet<8;i++){await sleep(50);quiet=OA.perf().busy?0:quiet+1}
  const p=OA.perf(),hold=p.first.Today??null;
  out.startup={todayPaint:hold,idle:p.idle,calls:p.calls.filter(c=>hold==null||c.at<=Math.max(hold,p.idle)).map(c=>c.name+":"+c.ms),origin:p.origin,bridge:p.bridge,dom:p.dom,
   loaders:[...new Set(p.calls.map(c=>c.name))]}}
 {let ws=null;try{ws=await pywebview.api.win_state()}catch(e){ws={error:String(e)}}
  const tb=document.getElementById("tbar"),wt=document.getElementById("wtitle"),w0=innerWidth,h0=innerHeight;
  const c={state:ws,bar:!!tb&&tb.offsetHeight>0,lights:tb?tb.querySelectorAll(".tl button").length:0,title:(()=>{const w=wt&&wt.querySelector(".oaw");return w&&w.getBoundingClientRect().width>0?w.getAttribute("aria-label"):null})(),mark:!!wt&&!!wt.querySelector(".oam")&&wt.querySelector(".oam").getBoundingClientRect().width>0,
   oneLine:new Set([...document.querySelectorAll("#tabs button")].map(b=>b.offsetTop)).size===1};
  if(ws&&ws.chrome){try{await pywebview.api.win_zoom();await sleep(600);c.max=!!(await pywebview.api.win_state()).max;await pywebview.api.win_zoom();await sleep(600);
    c.back=Math.abs(innerWidth-w0)<=2&&Math.abs(innerHeight-h0)<=2;c.size=[w0,h0,innerWidth,innerHeight]}catch(e){c.zoomError=String(e)}}
  {const lb=tb?tb.querySelector(".lights"):null,r=lb?lb.getBoundingClientRect():null;
   c.rightGap=r?Math.round(innerWidth-r.right):null;{const w=document.getElementById("wtitle"),q=w&&w.getBoundingClientRect();c.titleOff=q&&q.width?Math.abs((q.left+q.right)/2-innerWidth/2):99}c.lightsRight=!!r&&r.width>0&&c.rightGap<=20&&r.left>innerWidth/2;
   c.lightOrder=lb?[...lb.querySelectorAll("button")].sort((x,y)=>x.getBoundingClientRect().left-y.getBoundingClientRect().left).map(x=>x.id).join():""}
  {/* the in-app mark is the open book and the blue dot only (the 2026-12-23 logo: two shapes): no tile (no <rect>, no shape covering the 1024 box) */
   const sym=document.getElementById("oamark"),tmp=document.createElementNS("http://www.w3.org/2000/svg","svg");
   tmp.setAttribute("viewBox","0 0 1024 1024");tmp.setAttribute("style","position:fixed;left:-3000px;top:0;width:1024px;height:1024px");tmp.innerHTML=sym?sym.innerHTML:"";document.body.appendChild(tmp);
   const o=tmp.getBoundingClientRect(),big=[...tmp.querySelectorAll("path,rect,circle,ellipse,polygon")].filter(e=>{const b=e.getBoundingClientRect();return b.left<=o.left+1&&b.top<=o.top+1&&b.right>=o.right-1&&b.bottom>=o.bottom-1}).length;
   /* exactly one drawing visible: the dark one by default, the slimmer light one under <html class="light"> */
   const shown=[...tmp.querySelectorAll(".oamk-d,.oamk-l")].filter(e=>{const b=e.getBoundingClientRect();return b.width>0&&b.height>0}).map(e=>e.getAttribute("class"));
   const vis=[...tmp.querySelectorAll("path,circle")].filter(e=>{const b=e.getBoundingClientRect();return b.width>0&&b.height>0}).length;
   const light=document.documentElement.classList.contains("light");
   c.markTile={rects:sym?sym.querySelectorAll("rect").length:-1,fullBox:big,shapes:vis,shown,oneMark:shown.length===1&&shown[0]===(light?"oamk-l":"oamk-d"),
    uses:[...document.querySelectorAll('use[href="#oamark"]')].map(u=>{const b=u.closest("svg").getBoundingClientRect();return b.width>0?Math.round(b.width):0})};tmp.remove();
   {/* the book and dot take the theme's ink and blue (CSS variables resolve inside the symbol) */
    const pr=document.createElement("i");pr.style.cssText="color:var(--ink);border-color:var(--blue)";document.body.appendChild(pr);const want=[getComputedStyle(pr).color,getComputedStyle(pr).borderTopColor];pr.remove();
    const k=light?".oamk-l ":".oamk-d ",g=sym&&sym.querySelector(k+".oamg"),d=sym&&sym.querySelector(k+".oamd");c.markTile.fills=[g?getComputedStyle(g).fill:null,d?getComputedStyle(d).fill:null];c.markTile.want=want;
    c.markTile.themed=c.markTile.fills[0]===want[0]&&c.markTile.fills[1]===want[1]}
   c.noTile=!!sym&&c.markTile.rects===0&&big===0&&c.markTile.shapes===2&&c.markTile.themed&&c.markTile.oneMark}
  c.ok=c.oneLine&&!!ws&&!ws.error&&(!ws.chrome||(c.bar&&c.lights===3&&c.lightsRight&&c.lightOrder==="wmin,wzoom,wclose"&&c.titleOff<=1&&c.max===true&&c.back===true&&c.title==="Keystone"&&c.mark&&c.noTile));out.chrome=c}
 {const st=out.chrome&&out.chrome.state;out.fullscreen=await __winGate({chrome:!!(st&&st.chrome)})}
 {const ag=document.querySelector('#tabs button[data-g="All novels"]');if(ag)ag.click();
  for(let i=0;i<150&&!L;i++)await sleep(100);await sleep(100);const lb={tab:pt(),cards:main.querySelectorAll(".lcard").length,broken:main.querySelectorAll(".lcard.broken").length,
   kpis:main.querySelectorAll(".kpi").length,bars:main.querySelectorAll(".hrow").length,lines:main.querySelectorAll(".lchart path").length,sparks:main.querySelectorAll(".lcard .spk").length,
   sliderHidden:document.querySelector(".atctl").offsetParent===null,totals:L&&L.totals?{books:L.totals.books,broken:L.totals.broken,chapters:L.totals.chapters}:L};
  sbCheck();const cards=[...main.querySelectorAll(".lcard[data-book]")];
  if(cards.length>=2){const A=cards[0].dataset.book,B=cards[1].dataset.book,sel=document.getElementById("book");
   cards[1].click();for(let i=0;i<80&&cur!==B;i++)await sleep(100);await sleep(150);lb.opened={tab:pt(),isB:cur===B,title:document.getElementById("ttl").textContent,picker:sel.value===B};
   at.value=2;at.dispatchEvent(new Event("input"));await sleep(50);
   sel.value=A;sel.dispatchEvent(new Event("change"));for(let i=0;i<80&&cur!==A;i++)await sleep(100);await sleep(150);const atA=+at.value;
   sel.value=B;sel.dispatchEvent(new Event("change"));for(let i=0;i<80&&cur!==B;i++)await sleep(100);await sleep(150);
   lb.slider={B:+at.value,A:atA,max:+at.max};sel.value="__all__";sel.dispatchEvent(new Event("change"));await sleep(150);lb.pickerAll=pt();
   [...document.querySelectorAll("#tabs button")].find(b=>b.textContent==="Overview").click();await sleep(80);at.value=at.max;at.dispatchEvent(new Event("input"))}
  lb.ok=lb.tab==="All novels"&&lb.cards>=3&&lb.broken===1&&lb.sparks>=2&&lb.lines>=2&&!!lb.opened&&lb.opened.isB&&lb.opened.tab==="Overview"&&lb.slider.B===2&&lb.slider.A===lb.slider.max&&lb.pickerAll==="All novels";
  out.library=lb}
 out.title=document.getElementById("ttl").textContent;out.books=[...document.getElementById("book").options].map(o=>o.textContent);
 out.slider={max:+at.max,value:+at.value};
 /* leaf views sit in groups: click the group, then the view in the second row (Settings is the gear) */
 const click=n=>{const g=OA.groupOf(n);if(g==="Settings"){if(n==="Settings")document.getElementById("oagear").click();else OA.go(n);return}
  const gb=document.querySelector(`#tabs button[data-g="${CSS.escape(g)}"]`);if(gb&&OA.groupOf(tab)!==g)gb.click();
  const b=document.querySelector(`#subtabs button[data-t="${CSS.escape(n)}"]`);if(b)b.click();else if(tab!==n)OA.go(n)};
 const waitLoad=async()=>{for(let i=0;i<100&&OA.loading();i++)await sleep(50);await sleep(60)};
 {const nv={},gb=()=>[...document.querySelectorAll("#tabs button")].map(b=>b.dataset.g),sub=()=>document.getElementById("subrow"),subOn=()=>sub().classList.contains("on"),
   leafBtns=()=>[...document.querySelectorAll("#subtabs button")].map(b=>b.dataset.t),onG=()=>(document.querySelector("#tabs button.on")||{dataset:{}}).dataset.g||null;
  nv.groups=gb();nv.withViews=OA.groups().filter(g=>g!=="Settings");nv.allShown=JSON.stringify(nv.groups)===JSON.stringify(nv.withViews);
  nv.noEmpty=nv.groups.every(g=>OA.leaves(g).length>0);
  document.querySelector('#tabs button[data-g="Story"]').click();await sleep(60);nv.storyLeaves=leafBtns();nv.storyRow=subOn();
  document.querySelector('#subtabs button[data-t="Threads"]').click();await sleep(60);nv.threads={tab,group:onG(),subOn:(document.querySelector("#subtabs button.on")||{}).textContent,title:pt()};
  document.querySelector('#tabs button[data-g="Overview"]').click();await sleep(60);nv.overviewRowHidden=!subOn()&&tab==="Overview";
  document.querySelector('#tabs button[data-g="Story"]').click();await sleep(60);nv.backToLast=tab;
  {const qi=document.getElementById("q");qi.value="/chars ";qi.dispatchEvent(new Event("input"));await sleep(60);nv.slash={tab,group:onG()};const tk=document.getElementById("tok");if(!tk.hidden)tk.click();qi.value="";qi.dispatchEvent(new Event("input"));qi.blur()}
  const kp=main.querySelector("[data-tab]");click("Overview");await sleep(60);const k2=main.querySelector('.kpi[data-tab="Threads"]');if(k2){k2.click();await sleep(60);nv.dataTab={tab,group:onG()}}
  document.getElementById("oagear").click();await sleep(80);await waitLoad();nv.gear={tab,sliderHidden:document.querySelector(".atctl").offsetParent===null,gearOn:document.getElementById("oagear").classList.contains("on"),lens:document.querySelector("#tabs .lens").style.opacity};
  nv.centres=__centres("default");document.documentElement.style.setProperty("--oa-zoom","1.4");nv.centres.push(...__centres("text 140%"));document.documentElement.style.setProperty("--oa-zoom","1");
  nv.rows=[];for(const g of nv.withViews){const gbtn=document.querySelector(`#tabs button[data-g="${CSS.escape(g)}"]`);if(!gbtn)continue;gbtn.click();await sleep(60);
   const st=document.getElementById("subtabs"),lv=OA.leaves(g),row={group:g,leaves:lv.length,width:innerWidth};
   if(lv.length>1){row.fits=st.scrollWidth<=st.clientWidth+1;row.fade=st.classList.contains("ovf");const sr=st.getBoundingClientRect();
    row.leafSeen=[];for(const n of [lv[lv.length-1],lv[0]]){const b=st.querySelector(`button[data-t="${CSS.escape(n)}"]`);b.click();await sleep(60);
     const b2=document.querySelector(`#subtabs button[data-t="${CSS.escape(n)}"]`),r=b2.getBoundingClientRect(),s2=document.getElementById("subtabs").getBoundingClientRect();row.leafSeen.push(r.left>=s2.left-1&&r.right<=s2.right+1)}
    row.ok=(row.fits||row.fade)&&row.leafSeen.every(Boolean)&&sr.right<=innerWidth+1}else row.ok=true;nv.rows.push(row)}
  click("Overview");await sleep(60);
  nv.ok=nv.rows.every(r=>r.ok)&&nv.centres.length>0&&nv.centres.every(c=>c.ok)&&nv.allShown&&nv.noEmpty&&nv.storyRow&&JSON.stringify(nv.storyLeaves)===JSON.stringify(OA.leaves("Story"))&&nv.threads.tab==="Threads"&&nv.threads.group==="Story"&&nv.threads.subOn==="Threads"
   &&nv.overviewRowHidden&&nv.backToLast==="Threads"&&nv.slash.tab==="Characters"&&nv.slash.group==="Story"&&!!nv.dataTab&&nv.dataTab.tab==="Threads"&&nv.dataTab.group==="Story"
   &&nv.gear.tab==="Settings"&&nv.gear.sliderHidden&&nv.gear.gearOn;out.nav=nv}
 /* every registered view, generically: opens, no JS error, not empty; then again with the slider at 0 */
 {const vr=[],walk=async(at0)=>{for(const v of OA.views()){if(at0&&v.global)continue;const e0=errs.length,t0=performance.now();click(v.name);await sleep(40);await waitLoad();
    const txt=main.innerText.trim(),bad=!!main.querySelector(".oa-verr,.oaw-verr"),expect=/^Selftest broken/.test(v.name);
    const r={name:v.name,group:v.group,module:v.module,at0,tab:tab===v.name,chars:txt.length,errors:errs.slice(e0),viewError:bad,ms:Math.round(performance.now()-t0)};
    r.ok=r.tab&&r.chars>0&&!r.errors.length&&(expect?bad:!bad);if(!at0)sbCheck();vr.push(r)}};
  await walk(false);const amax=+at.max;click("Overview");await sleep(40);at.value=0;at.dispatchEvent(new Event("input"));await sleep(60);await walk(true);
  click("Overview");await sleep(40);at.value=amax;at.dispatchEvent(new Event("input"));await sleep(60);
  out.views={count:OA.views().length,list:vr,ok:vr.length>0&&vr.every(r=>r.ok)&&OA.views().length>=13}}
 /* inner section switches (seg2 rows a module draws in its view): click every button once, then the first one again.
    Settings is left out: its seg2 rows save settings (checked on their own below). */
 {const sw=[],key=b=>{const g=b.closest(".seg2");return(g.id||g.className)+"|"+b.textContent.trim()};
  /* who changed the tab: real input that landed in this window (the user's mouse or keys), or the code that drew it */
  const who=[],real=e=>{if(e.isTrusted)who.push("real "+e.type+" on "+String(e.target&&(e.target.id||e.target.className||e.target.tagName)).slice(0,60))},r0=render;
  for(const t of["click","keydown"])window.addEventListener(t,real,true);
  render=function(){if(tab==="All novels")who.push(String(new Error("drawn").stack).split("\n").slice(2,6).join(" < ").slice(0,500));return r0.apply(this,arguments)};
  for(const v of OA.views()){if(v.name==="Settings"||/^Selftest/.test(v.name))continue;click(v.name);await sleep(40);await waitLoad();
   const first=[...main.querySelectorAll(".seg2 button.on")].map(key),done=new Set(first),r={name:v.name,clicked:[],errors:[],viewError:false};const e0=errs.length;
   for(let k=0;k<40;k++){const b=[...main.querySelectorAll(".seg2 button:not([disabled])")].find(x=>!done.has(key(x)));if(!b)break;done.add(key(b));r.clicked.push(key(b));
    b.click();await sleep(60);await waitLoad();if(tab!==v.name){r.left=tab;r.who=who.slice(-4);click(v.name);await sleep(40);await waitLoad()}if(main.querySelector(".oa-verr,.oaw-verr"))r.viewError=true}
   for(const k of first){const b=[...main.querySelectorAll(".seg2 button")].find(x=>key(x)===k);if(b&&!b.classList.contains("on")){b.click();await sleep(60);await waitLoad()}}
   r.errors=errs.slice(e0);r.ok=!r.errors.length&&!r.viewError&&!r.left;if(r.clicked.length)sw.push(r)}
  render=r0;for(const t of["click","keydown"])window.removeEventListener(t,real,true);
  out.sections={views:sw.length,clicks:sw.reduce((a,r)=>a+r.clicked.length,0),bad:sw.filter(r=>!r.ok),ok:sw.every(r=>r.ok)};click("Overview");await sleep(60)}

 {const mo={};out.motion=mo;const MO=OA.motion,e0=errs.length;
  if(!MO){mo.ok=false;mo.error="no OA.motion"}else{mo.mode=MO.mode();const far=[],plans=[];
   const skip=t=>!t||!t.closest||!!t.closest("#oa-old,#oa-win,.oa-win,.oa-pill,#oa-under,#oa-shapes,#oa-flat,.oa-rims,#subtabs,#oa-subbar,.tabs,.seg2,#ddmenu,.titlerow");/* windows (.oa-win boxes) and pill windows (.oa-pill clippers, pillRun) move their edges, not content; the title row's items glide after the title *//* #oa-subbar: the second row's bar is placed by a translate from the row's left; it stays centred (unit test) */
   const look=()=>{for(const a of document.getAnimations()){const t=a.effect&&a.effect.target;if(a.playState!=="running"||skip(t)||!a.effect.getKeyframes)continue;
     /* travel = how far a frame's offset lies from the last frame's (a bar placed by a translate from its row's left is not travelling) */
     const pos=k=>{const m=String(k.translate||"").match(/(-?[\d.]+)px(?:\s+(-?[\d.]+)px)?/),tf=String(k.transform||"").match(/translate(?:X)?\((-?[\d.]+)px(?:,\s*(-?[\d.]+)px)?/);
      const w=k.width?parseFloat(k.width)/2:0;return[(m?+m[1]:0)+(tf?+tf[1]:0)+w,(m?+(m[2]||0):0)+(tf?+(tf[2]||0):0)]};/* a bar that changes width: its centre */
     const ks=a.effect.getKeyframes();if(ks.length<2)continue;const e=pos(ks[ks.length-1]);
     for(const k of ks){const p=pos(k),d=Math.hypot(p[0]-e[0],p[1]-e[1]);if(d>41){far.push(((t.id?"#"+t.id:"")+"."+String(t.className||t.tagName)).slice(0,50)+" "+Math.round(d)+"px");break}}}};
   const pt=document.getElementById("pageTitle");let titleMoves=0;
   for(const n of["Characters","Timeline","Overview","Graph","Today","Overview"]){click(n);await sleep(30);look();
    for(const a of pt?pt.getAnimations():[])for(const k of a.effect.getKeyframes())if(k.translate&&k.translate!=="0px 0px"&&k.translate!=="none"||/translate/.test(k.transform||""))titleMoves++;
    await sleep(120);look();await waitLoad();await sleep(500);const lp=MO.lastPlan();if(lp&&lp.acts)plans.push(lp.acts.length)}
   const t=OA.toast("Selftest motion toast");await sleep(20);mo.toastTransform=getComputedStyle(t).transform;
   await sleep(900);mo.leftovers=MO.leftovers();
   if(mo.leftovers.running){const by={};for(const a of document.getAnimations()){if(a.playState!=="running")continue;const t=a.effect&&a.effect.target,p=t&&t.parentElement&&t.parentElement.parentElement;
     const k=(t?t.tagName+"."+String(t.className||"").slice(0,30):"?")+" in "+(p?(p.id?"#"+p.id:"")+"."+String(p.className||p.tagName).slice(0,30):"?");by[k]=by[k]||{n:0,dur:a.effect.getTiming().duration,ct:Math.round(a.currentTime),pending:a.pending,start:a.startTime==null?null:Math.round(document.timeline.currentTime-a.startTime)};by[k].n++}
    mo.runningNow=by;mo.lastPlan=MO.lastPlan&&MO.lastPlan();mo.toastOn=!!document.querySelector("#oatoasts .oatoast.on")}mo.far=far.slice(0,6);mo.titleMoves=titleMoves;mo.plans=plans;mo.errors=errs.slice(e0);
   mo.ok=!far.length&&!titleMoves&&mo.toastTransform==="none"&&mo.leftovers.running===0&&mo.leftovers.ghostHosts===0&&mo.leftovers.closing===0
    &&!mo.errors.length&&(mo.mode!=="full"||plans.length>0)}}

 {const eb={frames:0,shells:0,worst:0,fails:[],views:0,viewWorst:0,cut:{},pinBad:[]},ic={frames:0,checked:0,worst:0,fails:[]},co={checked:0,worst:0,fails:[]},e0=errs.length;
  const nm=e=>(e.tagName.toLowerCase()+(e.id?"#"+e.id:"")+(typeof e.className==="string"&&e.className.trim()?"."+e.className.trim().split(/\s+/).slice(0,2).join("."):"")).slice(0,60);
  const ins=(el,r)=>{const m=/inset\(\s*([-\d.]+)px(?:\s+([-\d.]+)px)?(?:\s+([-\d.]+)px)?(?:\s+([-\d.]+)px)?/.exec(getComputedStyle(el).clipPath||"");
   if(!m)return{l:r.left,t:r.top,r:r.right,b:r.bottom};const t=+m[1],ri=m[2]!=null?+m[2]:t,b=m[3]!=null?+m[3]:t,l=m[4]!=null?+m[4]:ri;return{l:r.left+l,t:r.top+t,r:r.right-ri,b:r.bottom-b}};
  const shellBox=sh=>{const c=sh.children;if(c.length<9)return null;const tl=c[5].getBoundingClientRect(),br=c[8].getBoundingClientRect(),z=(sh._E||0)+(sh._R||2);if(tl.width<.5||!z)return null;
   const k=tl.width/z;return{l:tl.left+(sh._E||0)*k,t:tl.top+(sh._E||0)*k,r:br.left+(sh._R||2)*k,b:br.top+(sh._R||2)*k}};
  const gapOf=(a,b)=>Math.max(Math.abs(a.l-b.l),Math.abs(a.t-b.t),Math.abs(a.r-b.r),Math.abs(a.b-b.b));
  const rimmed=cs=>(cs.boxShadow&&cs.boxShadow!=="none"&&!/^(rgba\([^)]*,\s*0\)\s*)?(0px\s*){2,4}$/.test(cs.boxShadow))||["Top","Right","Bottom","Left"].some(d=>parseFloat(cs["border"+d+"Width"])>0&&cs["border"+d+"Style"]!=="none"&&!/rgba\([^)]*,\s*0\)|transparent/.test(cs["border"+d+"Color"]));
  const SKIPI="#oa-old,#oa-under,#oa-shapes,#oa-flat,.oa-rims,.lchart,.oachart,.oaw-map,.oatl-ov,.stepw,.spk,.oaphqr,#gcv,.gcanvas";
  const sample=(label)=>{eb.frames++;ic.frames++;
   for(const sh of document.querySelectorAll(".oa-rims>div")){const el=sh._oaBody;if(!el||!el.isConnected)continue;const s=shellBox(sh);if(!s)continue;eb.shells++;
    /* a panel shown through its corner windows (ninth pass): the body is the windows' rectangle, and the rim and the
       windows run unpinned (compositor) from one start */
    const W=sh._oaWinBox;if(W){if(!W.wins||!W.A.isConnected)continue;eb.winShells=(eb.winShells||0)+1;const ra=W.wins[0].getBoundingClientRect(),rc=W.wins[2].getBoundingClientRect(),b={l:ra.left,t:ra.top,r:rc.right,b:rc.bottom};
     /* the copy lies exactly on the panel (its content never moves) */
     {const q=W.copy.getBoundingClientRect(),p=el.getBoundingClientRect(),g2=gapOf({l:q.left,t:q.top,r:q.right,b:q.bottom},{l:p.left,t:p.top,r:p.right,b:p.bottom});eb.copyWorst=Math.max(eb.copyWorst||0,g2);
      if(g2>1&&eb.fails.length<12)eb.fails.push({at:label,el:nm(el)+" (copy)",gap:Math.round(g2*10)/10,copy:[q.left,q.top,q.right,q.bottom].map(Math.round),body:[p.left,p.top,p.right,p.bottom].map(Math.round)})}
     /* corners (tenth pass): the drawn outline is the four windows' rectangle, each window rounding its corner with its
        radius times its drawn scale; no corner may be sharper (or squarer) than a rounded box of that size allows,
        min(R, w/2, h/2), in any frame, the first frames of an opening included (an outline under 2 px thick is a line
        with no corner to see: the windows' scale stops at .1 there) */
     {const wa=W.wins[0],R0=parseFloat(getComputedStyle(wa).borderTopLeftRadius)||0,lw=wa.offsetWidth;
      if(R0&&lw){const sc=ra.width/lw,re=R0*sc,w=b.r-b.l,h=b.b-b.t;if(w>=2&&h>=2){const id=Math.min(R0,w/2,h/2),d=re-id;co.checked++;co.worst=Math.max(co.worst,Math.abs(d));
       if(Math.abs(d)>.5&&co.fails.length<12)co.fails.push({at:label,el:nm(el),drawn:Math.round(re*10)/10,ideal:Math.round(id*10)/10,w:Math.round(w),h:Math.round(h)})}}}
     if(b.r-b.l<1||b.b-b.t<1)continue;const g=gapOf(s,b);eb.worst=Math.max(eb.worst,g);if(g>1&&eb.fails.length<12)eb.fails.push({at:label,el:nm(el)+" (window)",gap:Math.round(g*10)/10,shell:[s.l,s.t,s.r,s.b].map(Math.round),body:[b.l,b.t,b.r,b.b].map(Math.round)});
     if(!sh._pinChecked){sh._pinChecked=1;const wa=W.anims[0],sa=sh.children[5].getAnimations()[0],pin=a=>!!a&&a.effect.getKeyframes().some(k=>k["--oa-pin"]!=null);
      if(wa&&sa&&(pin(wa)||pin(sa)||(wa.startTime!=null&&sa.startTime!=null&&Math.abs(wa.startTime-sa.startTime)>.5))&&eb.pinBad.length<8)eb.pinBad.push({at:label,el:nm(el)+" (window)",body:pin(wa),rim:pin(sa),dt:wa.startTime!=null&&sa.startTime!=null?Math.round((wa.startTime-sa.startTime)*10)/10:null})}
     continue}
    const r=el.getBoundingClientRect(),c=ins(el,r),b={l:Math.max(c.l,r.left),t:Math.max(c.t,r.top),r:Math.min(c.r,r.right),b:Math.min(c.b,r.bottom)};if(b.r-b.l<1||b.b-b.t<1)continue;
    const g=gapOf(s,b);eb.worst=Math.max(eb.worst,g);if(g>1&&eb.fails.length<12){const rd=v=>Math.round(v),ba=el.getAnimations().find(a=>a.effect.getKeyframes().some(k=>k.clipPath)),sa=sh.children[5].getAnimations()[0];
     eb.fails.push({at:label,el:nm(el),gap:Math.round(g*10)/10,shell:[s.l,s.t,s.r,s.b].map(rd),body:[b.l,b.t,b.r,b.b].map(rd),clip:getComputedStyle(el).clipPath.slice(0,60),rim:el.classList.contains("oa-rim"),
      bodyAnim:ba?{state:ba.playState,ct:Math.round(ba.currentTime),dur:ba.effect.getTiming().duration}:null,shellAnim:sa?{state:sa.playState,ct:Math.round(sa.currentTime),dur:sa.effect.getTiming().duration}:null,
      shells:document.querySelectorAll(".oa-rims>div").length,layers:document.querySelectorAll(".oa-rims").length})}
    if(!sh._pinChecked){sh._pinChecked=1;const ba=el.getAnimations().find(a=>a.effect.getKeyframes().some(k=>k.clipPath)),sa=sh.children[5].getAnimations()[0];
     const pin=a=>!!a&&a.effect.getKeyframes().some(k=>k["--oa-pin"]!=null);
     if(ba&&sa&&(!pin(ba)||!pin(sa)||(ba.startTime!=null&&sa.startTime!=null&&Math.abs(ba.startTime-sa.startTime)>.5))&&eb.pinBad.length<8)eb.pinBad.push({at:label,el:nm(el),body:pin(ba),rim:pin(sa),dt:ba.startTime!=null&&sa.startTime!=null?Math.round((ba.startTime-sa.startTime)*10)/10:null})}}
   for(const sh of document.querySelectorAll("#oa-shapes>div")){const el=sh._oaPiece;if(!el||!el.isConnected)continue;const s=shellBox(sh);if(!s)continue;eb.views++;
    const c=ins(el,el.getBoundingClientRect());eb.viewWorst=Math.max(eb.viewWorst,gapOf(s,c))}
   for(const a of document.getAnimations()){const t=a.effect&&a.effect.target;if(a.playState!=="running"||!t||a.effect.pseudoElement||t.closest("#oa-old,#oa-under,#oa-shapes,#oa-flat,.oa-rims")||t.classList.contains("oa-rim")||t.classList.contains("oa-bare"))continue;
    if(!a.effect.getKeyframes().some(k=>k.clipPath&&k.clipPath!=="none"))continue;const cs=getComputedStyle(t);if(!rimmed(cs))continue;
    const r=t.getBoundingClientRect(),c=ins(t,r);if(c.l>r.left+1||c.t>r.top+1||c.r<r.right-1||c.b<r.bottom-1){const k=nm(t);eb.cut[k]=(eb.cut[k]||0)+1}}
   const memo=new Map(),chain=e=>{if(!e||e===document.documentElement)return[1,0,0,1];if(memo.has(e))return memo.get(e);let[a,b,c,d]=chain(e.parentElement);const cs=getComputedStyle(e);
     if(cs.scale&&cs.scale!=="none"){const p=cs.scale.split(/\s+/).map(parseFloat),sx=p[0],sy=p.length>1?p[1]:p[0];[a,b,c,d]=[a*sx,b*sx,c*sy,d*sy]}
     if(cs.transform&&cs.transform!=="none"){const m=new DOMMatrix(cs.transform);[a,b,c,d]=[a*m.a+c*m.b,b*m.a+d*m.b,a*m.c+c*m.d,b*m.c+d*m.d]}
     const v=[a,b,c,d];memo.set(e,v);return v};
   for(const e of document.querySelectorAll("svg,select")){const r=e.getBoundingClientRect();if(r.width<4||r.height<4||r.bottom<0||r.top>innerHeight)continue;
    if(e.tagName==="svg"&&(r.width>64||r.height>64||e.getAttribute("preserveAspectRatio")==="none"))continue;if(e.closest(SKIPI))continue;ic.checked++;
    const[a,b,c,d]=chain(e),x=Math.hypot(a,b),y=Math.hypot(c,d),off=x&&y?Math.max(x/y,y/x)-1:0;ic.worst=Math.max(ic.worst,off);
    if(off>.05&&ic.fails.length<12)ic.fails.push({at:label,el:nm(e)+" in "+nm(e.parentElement),off:Math.round(off*1000)/1000})}};
  let go=true,lab="start";const tick=()=>{if(!go)return;try{sample(lab)}catch(e){errs.push("emboss probe: "+e.message);go=false;return}requestAnimationFrame(tick)};requestAnimationFrame(tick);
  try{
   for(const n of["Characters","Timeline","Overview"]){lab="tab "+n;click(n);await sleep(450);await waitLoad()}
   lab="tabs fast";click("Characters");await sleep(70);click("Overview");await sleep(70);click("Timeline");await sleep(700);await waitLoad();click("Overview");await sleep(600);await waitLoad();
   lab="book picker";const bk=document.getElementById("book");bk.dispatchEvent(new MouseEvent("mousedown",{bubbles:true,cancelable:true}));await sleep(450);
   document.dispatchEvent(new KeyboardEvent("keydown",{key:"Escape",bubbles:true,cancelable:true}));await sleep(450);
   lab="dialog";const p=OA.confirm("Selftest emboss?");await sleep(450);document.dispatchEvent(new KeyboardEvent("keydown",{key:"Escape",bubbles:true,cancelable:true}));await p;await sleep(450);
   lab="reader";click("Chapters");await waitLoad();await sleep(300);const row=main.querySelector("tr.clk");if(row){row.click();await sleep(650);document.getElementById("rclose").click();await sleep(550)}
   lab="all novels";const ag=document.querySelector('#tabs button[data-g="All novels"]');if(ag){ag.click();for(let i=0;i<60&&!L;i++)await sleep(100);await sleep(650);lab="back to book";click("Overview");await waitLoad();await sleep(650)}
   lab="scroll while opening";const sc=document.getElementById("scroller");click("Characters");await sleep(90);sc.scrollTop+=140;await sleep(120);sc.scrollTop+=60;await sleep(500);await waitLoad();sc.scrollTop=0;
   lab="toast";OA.toast("Selftest emboss toast");await sleep(3950);
   click("Overview");await waitLoad();await sleep(500)}catch(e){errs.push("emboss run: "+e.message)}
  go=false;lab="at rest";sample("at rest");
  const cut=Object.entries(eb.cut).map(([k,v])=>({el:k,frames:v}));eb.cut=cut;eb.worst=Math.round(eb.worst*10)/10;eb.viewWorst=Math.round(eb.viewWorst*10)/10;ic.worst=Math.round(ic.worst*1000)/1000;eb.errors=errs.slice(e0);
  eb.ok=eb.frames>100&&!eb.fails.length&&!cut.length&&!eb.pinBad.length&&!eb.errors.length&&(OA.motion.mode()!=="full"||eb.shells>0&&(eb.winShells||0)>0);ic.ok=ic.frames>100&&ic.checked>0&&!ic.fails.length;
  co.worst=Math.round(co.worst*10)/10;co.ok=OA.motion.mode()!=="full"||co.checked>0&&!co.fails.length;
  out.emboss=eb;out.icons=ic;out.corners=co}

 {const fr={},bk=document.getElementById("book"),pill=bk.closest(".pill"),ring=e=>{if(!e)return null;const c=getComputedStyle(e);return c.outlineStyle!=="none"&&parseFloat(c.outlineWidth)>0?c.outlineStyle+" "+c.outlineWidth:null};
  bk.dispatchEvent(new PointerEvent("pointerdown",{bubbles:true,cancelable:true,pointerType:"mouse"}));bk.dispatchEvent(new MouseEvent("mousedown",{bubbles:true,cancelable:true}));await sleep(350);
  fr.open={sel:ring(bk),pill:ring(pill),fv:bk.matches(":focus-visible")};
  const it=document.querySelector('#ddmenu .ddi[aria-selected=true]');if(it)it.click();else document.dispatchEvent(new KeyboardEvent("keydown",{key:"Escape",bubbles:true,cancelable:true}));await sleep(400);
  fr.after={sel:ring(bk),pill:ring(pill),fv:bk.matches(":focus-visible"),focused:document.activeElement===bk};
  document.dispatchEvent(new KeyboardEvent("keydown",{key:"Tab",bubbles:true}));bk.blur();bk.focus();await sleep(60);
  fr.keys={sel:ring(bk),pillOutline:pill?getComputedStyle(pill).outlineStyle:null,fv:bk.matches(":focus-visible")};
  const auto=[];for(const e of[...document.querySelectorAll("#main select,#main button,#main input,#q,#at,#tabs button,#oagear,#refresh")].filter(x=>{const r=x.getBoundingClientRect();return r.width>0&&r.height>0}).slice(0,40)){
   e.focus();if(document.activeElement!==e)continue;const c=getComputedStyle(e);if(c.outlineStyle==="auto")auto.push(nm(e))}
  if(document.activeElement&&document.activeElement.blur)document.activeElement.blur();document.body.dispatchEvent(new PointerEvent("pointerdown",{bubbles:true,pointerType:"mouse"}));
  fr.browserRing=auto;fr.ok=!fr.open.sel&&!fr.open.pill&&!fr.after.sel&&!fr.after.pill&&!fr.keys.sel&&fr.keys.pillOutline!=="auto"&&!auto.length;out.focusRing=fr}
 /* one cohesive morph (2026-12-19): every change starts on one frame with one curve and one duration, at most 8 shapes,
    no own rim in flight, no jumps, ends at rest; also when a change is cut short */
 try{out.cohere=await __cohere({})}catch(e){out.cohere={ok:false,why:String(e)}}
 try{out.hold=await __hold()}catch(e){out.hold={ok:false,why:String(e)}}
 /* frame times of screen changes at 1,400 and 2,560 px (2026-12-19, "it feels a little bit choppy"; the rule is smooth at
    240 Hz): presented frames (DevTools trace of the GPU process's swaps) at 240 a second or more and no gap over 12 ms
    while shapes move; requestAnimationFrame p95 within 17 ms as the main-thread gate */
 try{const W0=outerWidth,H0=outerHeight,fr={};await pywebview.api.selftest_resize(1400,900);await sleep(900);fr.w1400=await __frames({});fr.pop1400=await __popFrames();
  await pywebview.api.selftest_resize(2560,1300);await sleep(1100);fr.w2560=await __frames({});fr.pop2560=await __popFrames();await pywebview.api.selftest_resize(W0,H0);await sleep(900);
  fr.summary={p50:[fr.w1400.summary.p50,fr.w2560.summary.p50],p95:[fr.w1400.summary.p95,fr.w2560.summary.p95],max:[fr.w1400.summary.max,fr.w2560.summary.max],notCompositor:[...new Set(fr.w1400.summary.notCompositor.concat(fr.w2560.summary.notCompositor))],
   warmOk:[fr.w1400.warmOk,fr.w2560.warmOk],firstOk:[fr.w1400.firstOk,fr.w2560.firstOk],firstCeilOk:[fr.w1400.firstCeilOk,fr.w2560.firstCeilOk],firstCeil:fr.w1400.firstCeil,first:[fr.w1400.summary.first,fr.w2560.summary.first],pop:[fr.pop1400.summary,fr.pop2560.summary],popOk:[fr.pop1400.ok,fr.pop2560.ok]};
  /* the first visit's warning, never silent: one line per width that is over 50 / 12 */
  {const w=[["1400",fr.w1400.firstWarn],["2560",fr.w2560.firstWarn]].filter(x=>x[1]).map(x=>x[0]+" px: "+x[1]);fr.firstWarn=w.length?w.join(" | "):null}
  /* a warm change measured twice (load outside the app), with both attempts */
  {const w=[["1400",fr.w1400.retried],["2560",fr.w2560.retried]].flatMap(x=>(x[1]||[]).map(t=>x[0]+" px: "+t));fr.warmRetried=w.length?w:null}
  for(const k of["w1400","w2560"])fr[k]={ok:fr[k].ok,warmOk:fr[k].warmOk,firstOk:fr[k].firstOk,firstCeilOk:fr[k].firstCeilOk,firstWarn:fr[k].firstWarn,firstWorst:fr[k].firstWorst,retried:fr[k].retried,summary:fr[k].summary,idle:fr[k].idle,changes:fr[k].changes.map(c=>({name:c.name,ok:c.ok,rafOk:c.rafOk,retried:c.retried,attempts:c.attempts,at:c.at,bg:c.bg,firstMs:c.firstMs,anims:c.anims,frames:c.frames,p50:c.p50,p95:c.p95,max:c.max,renderP95:c.renderP95,present:c.present,loaf:c.loaf})),
   first:(fr[k].first||[]).map(c=>({name:c.name,ok:c.ok,at:c.at,bg:c.bg,firstMs:c.firstMs,anims:c.anims,present:c.present}))};
  fr.ok=fr.w1400.ok&&fr.w2560.ok&&fr.pop1400.ok&&fr.pop2560.ok;out.frames=fr}catch(e){out.frames={ok:false,why:String(e)}}
 /* core helpers: toast, modal + confirm (Escape and OK), commands, charts, module errors, hooks */
 {const c={};OA.toast("Selftest toast");await sleep(30);c.toast=!!document.querySelector("#oatoasts .oatoast");
  const p1=OA.confirm("Selftest?");await sleep(60);c.modal=!!document.querySelector(".oamodal");document.dispatchEvent(new KeyboardEvent("keydown",{key:"Escape",bubbles:true,cancelable:true}));
  c.escClosed=!document.querySelector(".oamodal");c.escValue=await p1;
  const p2=OA.confirm("Selftest?");await sleep(60);document.querySelector('.oamodal [data-oaclose="yes"]').click();c.yes=await p2;
  window.__cmd=0;OA.command({title:"Selftest command",keys:"Ctrl+Alt+J",run(){window.__cmd++}});
  document.dispatchEvent(new KeyboardEvent("keydown",{key:"j",ctrlKey:true,altKey:true,bubbles:true,cancelable:true}));c.cmdKey=window.__cmd===1;
  c.cmdRun=OA.runCommand("Selftest command")&&window.__cmd===2;c.cmdList=OA.commands().some(x=>x.title==="Go to Characters");
  let dup=null;try{OA.command({title:"x",keys:"ctrl+k",run(){}})}catch(e){dup=String(e.message)}c.reservedRefused=!!dup;
  const ch=OA.chart,tmp=document.createElement("div");tmp.innerHTML=ch.line([{name:"a",ys:[1,null,3]},{name:"b",ys:[2,2,2]}],{xs:["x","y","z"]})+ch.bars([{label:"A",value:3,ch:1},{label:"B",value:1}])
   +ch.bars([{label:"A",value:3}],{vertical:true})+ch.heat([{date:"2026-12-01",value:3},{date:"2026-12-09",value:1}])+ch.heat([[1,2],[0,4]],{rows:["r1","r2"],cols:["c1","c2"]})+ch.strip([{ch:1,value:2},{ch:2,value:5}]);
  c.charts={svgs:tmp.querySelectorAll("svg").length,tips:tmp.querySelectorAll("[data-oatip]").length,rows:tmp.querySelectorAll(".hrow").length,cells:tmp.querySelectorAll(".oacell.clk").length,
   empty:[ch.line([]),ch.bars([]),ch.heat([]),ch.strip([])].every(h=>/class="empty"/.test(h)),noHex:!/#[0-9a-f]{3,6}\b/i.test(tmp.innerHTML)};
  c.chartsOk=c.charts.svgs===3&&c.charts.tips>=10&&c.charts.rows===2&&c.charts.cells===2&&c.charts.empty&&c.charts.noHex;
  const me=OA.errors().map(e=>e.module);c.moduleErrors=me;c.skipped=me.includes("98-selftest-syntax.js")&&me.includes("99-selftest-throws.js");
  c.goodModule=OA.views().some(v=>v.name==="Selftest view");
  click("Overview");await sleep(60);c.overviewCard=!!main.querySelector(".oacard")&&/Selftest card/.test(main.innerText);
  click("Characters");await sleep(60);c.entityCard=main.querySelectorAll(".card .selftest-ec").length>0;click("Overview");await sleep(40);
  c.ok=c.toast&&c.modal&&c.escClosed&&c.escValue===false&&c.yes===true&&c.cmdKey&&c.cmdRun&&c.cmdList&&c.reservedRefused&&c.chartsOk&&c.skipped&&c.goodModule&&c.overviewCard&&c.entityCard;out.core=c}
 {click("Characters");await sleep(80);const sb=main.querySelector("[data-sheet]"),rd=document.getElementById("reader"),r={button:!!sb,oneLine:!!main.querySelector(".card .oneline")};
  if(sb){sb.click();await sleep(120);const rb=document.getElementById("rbody");r.opened=rd.classList.contains("on");r.heading=!!rb.querySelector("h2")&&/In one line/.test(rb.innerText);r.title=document.getElementById("rtitle").textContent;
   document.dispatchEvent(new KeyboardEvent("keydown",{key:"Escape",bubbles:true}));await sleep(80);r.escClosed=!rd.classList.contains("on");
   sb.click();await sleep(80);document.getElementById("rclose").click();await sleep(60);r.closeClosed=!rd.classList.contains("on")}
  r.ok=r.button&&r.oneLine&&r.opened&&r.heading&&r.escClosed&&r.closeClosed;out.characterSheet=r}
 /* the character card with everything at once (on the second book, so its portrait list loads after the picture is set):
    sheet button + one line, "no sheet" chip, Character depth (50-world), portrait, Edit card (85-edit); no overlaps, all work */
 {const cc={},home=cur,other=[...document.getElementById("book").options].map(o=>o.value).find(v=>v&&v!=="__all__"&&v!==cur&&!/broken/.test(v));
  if(other){const cv=document.createElement("canvas");cv.width=cv.height=48;const g=cv.getContext("2d");g.fillStyle="#4b76ff";g.fillRect(0,0,48,48);
   const ps=await OA.call("world.portrait_set",{path:other,id:"lin-feng",data:cv.toDataURL("image/png")});cc.portraitSaved=!ps.error;
   OA.go("Characters",{book:other});for(let i=0;i<60&&cur!==other;i++)await sleep(100);at.value=at.max;at.dispatchEvent(new Event("input"));await sleep(150);
   for(let i=0;i<40&&!main.querySelector('.card[data-id="lin-feng"] img.oaw-face');i++){await sleep(100);if(i===10)render()}
   const lf=main.querySelector('.card[data-id="lin-feng"]'),ml=main.querySelector('.card[data-id="mei-ling"]');
   cc.sheetBtn=!!lf&&lf.querySelectorAll("[data-sheet]").length===1&&!!lf.querySelector(".oneline");cc.depth=!!lf&&!!lf.querySelector("details.oaw-ec");
   cc.portrait=!!lf&&!!lf.querySelector(".ehead .av img.oaw-face");cc.edit=!!lf&&lf.querySelectorAll('[data-oaedit-card="lin-feng"]').length===1;
   cc.noSheetChip=!!ml&&!!ml.querySelector(".chip.nosheet")&&!ml.querySelector("[data-sheet]")&&!!ml.querySelector('[data-oaedit-card="mei-ling"]');
   if(lf){const bs=[...lf.querySelectorAll("button,summary,.chip")].filter(e=>e.getBoundingClientRect().width>0).map(e=>e.getBoundingClientRect());let ov=0;
    for(let i=0;i<bs.length;i++)for(let j=i+1;j<bs.length;j++){const a=bs[i],b=bs[j];if(a.left<b.right-1&&b.left<a.right-1&&a.top<b.bottom-1&&b.top<a.bottom-1)ov++}cc.overlaps=ov;
    const dt=lf.querySelector("details.oaw-ec");if(dt){dt.querySelector("summary").click();await sleep(60);cc.depthOpens=dt.open}
    lf.querySelector("[data-sheet]").click();await sleep(150);cc.sheetOpens=document.getElementById("reader").classList.contains("on");document.getElementById("rclose").click();await sleep(80);
    lf.querySelector('[data-oaedit-card="lin-feng"]').click();for(let i=0;i<40&&!document.querySelector(".oamodal #oaceTa");i++)await sleep(50);
    cc.editOpens=/lin-feng/.test((document.querySelector(".oamodal #oaceTa")||{}).value||"");document.dispatchEvent(new KeyboardEvent("keydown",{key:"Escape",bubbles:true,cancelable:true}));await sleep(150);
    cc.editClosed=!document.querySelector(".oamodal")}
   OA.go("Overview",{book:home});for(let i=0;i<60&&cur!==home;i++)await sleep(100);at.value=at.max;at.dispatchEvent(new Event("input"));await sleep(100)}
  cc.ok=!!other&&cc.portraitSaved&&cc.sheetBtn&&cc.depth&&cc.portrait&&cc.edit&&cc.noSheetChip&&cc.overlaps===0&&cc.depthOpens!==false&&cc.sheetOpens&&cc.editOpens&&cc.editClosed;out.characterCard=cc}
 click("Characters");const cardsMax=main.querySelectorAll(".card").length;
 at.value=1;at.dispatchEvent(new Event("input"));await sleep(80);const cards1=main.querySelectorAll(".card").length;
 out.charactersAtMaxVsCh1=[cardsMax,cards1];
 at.value=at.max;at.dispatchEvent(new Event("input"));
 click("Overview");await sleep(80);
 const tip=document.getElementById("tip");
 out.overview={bars:main.querySelectorAll("#plot .col").length,tip:tip?tip.textContent:null,tipShown:!!tip&&tip.offsetWidth>0,
  kpis:main.querySelectorAll(".kpi").length,stepLine:!!main.querySelector(".stepw path.line"),dots:main.querySelectorAll(".dot.on").length,
  peak:(main.querySelector(".peak")||{}).textContent||null,striped:main.querySelectorAll(".srow .fill").length,insight:(main.querySelector(".insight .big")||{}).textContent||null,
  title:document.getElementById("pageTitle").textContent,hOverflow:document.documentElement.scrollWidth>innerWidth};
 {const cs=e=>getComputedStyle(e),bar=main.querySelector("#plot .col:not(.sel) .bar"),sb=main.querySelector("#plot .col.sel .bar"),ab=main.querySelector(".abar"),av=main.querySelector(".arow .av");
  const ch={hatch:!!bar&&/repeating-linear-gradient/.test(cs(bar).backgroundImage),pills:main.querySelectorAll("#plot .bar u").length,
   selSolid:!!sb&&!/repeating/.test(cs(sb).backgroundImage)&&cs(sb).boxShadow!=="none",
   stripe:!!main.querySelector(".stepw pattern#pkv")&&!!main.querySelector('.stepw path[fill="url(#pkv)"]'),
   appHatch:!!ab&&/repeating-linear-gradient/.test(cs(ab).backgroundImage),avSquare:!!av&&parseFloat(cs(av).borderTopLeftRadius)<parseFloat(cs(av).width)/2};
  ch.ok=ch.hatch&&ch.pills>0&&ch.selSolid&&ch.stripe&&ch.appHatch&&ch.avSquare;out.charts=ch}
 const q=document.getElementById("q");q.value="wu";q.dispatchEvent(new Event("input"));await sleep(80);
 out.searchChips=main.querySelectorAll(".hit").length;out.suggestions=document.querySelectorAll("#sugs .sug").length;
 q.dispatchEvent(new KeyboardEvent("keydown",{key:"Enter"}));await sleep(700);
 out.jump={tab:document.getElementById("pageTitle").textContent,flashed:!!main.querySelector(".flash"),query:q.value};
 q.value="/threads ";q.dispatchEvent(new Event("input"));await sleep(80);
 out.slash={tab:document.getElementById("pageTitle").textContent,token:document.getElementById("tok").textContent,columns:main.querySelectorAll(".kcol").length};
 document.getElementById("tok").click();q.value="";q.dispatchEvent(new Event("input"));q.blur();
 {const xs={},sg=()=>[...document.querySelectorAll("#sugs .sug")].map(x=>x.querySelector("em").textContent+":"+x.querySelector("b").textContent);
  click("Overview");await sleep(60);q.focus();q.value="pipel";q.dispatchEvent(new Event("input"));await sleep(80);xs.view=sg();
  q.dispatchEvent(new KeyboardEvent("keydown",{key:"Enter"}));await sleep(150);await waitLoad();xs.jumped=tab;
  q.focus();q.value="continue rea";q.dispatchEvent(new Event("input"));await sleep(80);xs.command=sg();q.value="";q.dispatchEvent(new Event("input"));q.blur();
  document.dispatchEvent(new KeyboardEvent("keydown",{key:"K",ctrlKey:true,shiftKey:true,bubbles:true,cancelable:true}));await sleep(120);xs.palette=!!document.querySelector(".oamodal #oapalq");
  document.dispatchEvent(new KeyboardEvent("keydown",{key:"Escape",bubbles:true,cancelable:true}));await sleep(60);xs.paletteClosed=!document.querySelector(".oamodal");
  {const X=document.getElementById("explore"),bt=document.getElementById("xmin"),sz=()=>{const r=X.getBoundingClientRect();return[Math.round(r.width),Math.round(r.height)]},big=sz(),red=matchMedia("(prefers-reduced-motion:reduce)").matches||document.hidden;
   bt.click();await sleep(110);const mid=sz();bt.click();const turn=sz();await sleep(600);const back=sz();bt.click();await sleep(600);const small=sz();bt.click();await sleep(600);const again=sz();
   xs.min={big,mid,turn,back,small,again,left:X.getAnimations().length,ok:small[0]<big[0]&&small[1]<big[1]&&String(back)===String(big)&&String(again)===String(big)&&!X.classList.contains("xgo")&&(red||(mid[0]<big[0]&&mid[0]>small[0]&&Math.abs(turn[0]-mid[0])<40))}}
  xs.ok=xs.min.ok&&xs.view.includes("View:Pipeline")&&xs.jumped==="Pipeline"&&xs.command.includes("Command:Continue reading")&&xs.palette&&xs.paletteClosed;out.explore=xs;click("Overview");await sleep(60)}
 click("Graph");await sleep(400);const cv=document.getElementById("gcv");
 out.graph={...(window.__graph||{}),canvas:cv?[cv.width,cv.height]:null,chips:main.querySelectorAll(".gchip").length};
 if(cv){const r=cv.getBoundingClientRect(),N=D.graph.nodes,i=N.findIndex(x=>x.id==="e:lin-feng"),p=G.pos[N[i].id];
  const sx=r.left+r.width/2+G.ox+p.x*G.z,sy=r.top+r.height/2+G.oy+p.y*G.z;
  cv.dispatchEvent(new MouseEvent("mousemove",{clientX:sx,clientY:sy,bubbles:true}));out.graph.hover=G.hover===i;
  await sleep(250);{const g=window.__graph||{},nn=v=>v===undefined?null:v;
   out.graph.obs={labels:nn(g.labels),draw:nn(g.draw),tick:nn(g.tick),hl:typeof G.hl==="number"?G.hl:null,
    sliders:document.querySelectorAll("#gset input[type=range]").length,settings:!!document.getElementById("gset")}}
  {const p2=G.pos[N[i].id],cx=r.left+r.width/2+G.ox+p2.x*G.z,cy=r.top+r.height/2+G.oy+p2.y*G.z;  /* the layout is live: re-read, no await before dispatch */
   cv.dispatchEvent(new MouseEvent("mousemove",{clientX:cx,clientY:cy,bubbles:true}));
   cv.dispatchEvent(new MouseEvent("mousedown",{clientX:cx,clientY:cy,button:0,bubbles:true}));window.dispatchEvent(new MouseEvent("mouseup",{clientX:cx,clientY:cy}))}await sleep(100);
  out.graph.clickSelects=G.sel;out.graph.sidePanel=!!document.querySelector("#gside.on .card");sbCheck();
  {const gs=document.getElementById("gside").getBoundingClientRect(),N2=D.graph.nodes;let hidden=0;
   for(const i of G.V.idx){const p=G.pos[N2[i].id],x=r.left+r.width/2+G.ox+p.x*G.z,y=r.top+r.height/2+G.oy+p.y*G.z;if(x<r.left||x>gs.left||y<r.top||y>r.bottom)hidden++}
   out.graph.nodesUnderPanelOrClipped=hidden}
  main.querySelector('[data-ge="appears"]').click();await sleep(150);out.graph.edgesWithoutAppearances=window.__graph.edges;main.querySelector('[data-ge="appears"]').click();await sleep(100)}
 {const th=D.graph.nodes.find(x=>x.group==="thread");if(th){G.focus=th.id;click("Graph");await sleep(200);main.querySelector('[data-gn="thread"]').click();await sleep(200);
   out.graph.hiddenFocus={focus:G.focus===undefined?null:G.focus,hint:!!document.getElementById("ghint")};
   out.graph.hiddenFocus.ok=out.graph.hiddenFocus.focus===null&&out.graph.hiddenFocus.hint===true;main.querySelector('[data-gn="thread"]').click();await sleep(150)}}
 {/* full bleed: the canvas fills the window width and everything under the top bar, before, during and after full screen */
  const gfx=()=>{const c=document.getElementById("gcv"),r=c?c.getBoundingClientRect():null,bar=document.getElementById("chromebar").getBoundingClientRect().height,sc=document.getElementById("scroller");
   const v={w:r?Math.round(r.width):0,h:r?Math.round(r.height):0,inner:[innerWidth,innerHeight],bar:Math.round(bar),pageScroll:sc.scrollHeight>sc.clientHeight,title:getComputedStyle(document.getElementById("pageTitle")).display,
    crisp:!!c&&c.width===Math.round(c.clientWidth*devicePixelRatio)&&c.height===Math.round(c.clientHeight*devicePixelRatio),
    controls:["refresh","book","at","gset"].every(id=>{const e=document.getElementById(id),b=e&&e.getBoundingClientRect();return!!b&&b.width>0&&r&&b.top>=r.top-1&&b.bottom<=r.top+(innerWidth>1600?80:110)})};
   v.ok=!!r&&v.w>=.98*innerWidth&&v.h>=innerHeight-bar-2&&!v.pageScroll&&v.title==="none"&&v.crisp&&v.controls;return v};
  /* starts from a plain window: full screen of a maximized window is no wider, which this check would read as a failure */
  let unmax=false;if(window.pywebview&&APP){try{const s=await pywebview.api.win_state();if(s&&s.max&&!s.fullscreen){await pywebview.api.win_zoom();await sleep(600);unmax=true}}catch(e){}}
  click("Graph");await sleep(300);const gf={before:gfx(),unmaximizedFirst:unmax};
  if(window.pywebview&&APP){await toggleFs();await sleep(350);gf.fullscreen=gfx();gf.centres=__centres("full screen");await sleep(250);await toggleFs();await sleep(350);gf.after=gfx()}
  click("Characters");await sleep(80);gf.otherTabCard=!document.body.classList.contains("gfull")&&getComputedStyle(document.getElementById("pageTitle")).display!=="none";
  gf.centresOk=!gf.centres||(gf.centres.length>0&&gf.centres.every(c=>c.ok));gf.ok=gf.centresOk&&gf.before.ok&&(!gf.fullscreen||(gf.fullscreen.ok&&gf.after.ok&&gf.fullscreen.w>gf.before.w))&&gf.otherTabCard;out.graphFull=gf}
 click("Threads");await sleep(60);const gb=main.querySelector(".gbtn");if(gb){gb.click();await sleep(400);
  out.graphButton={tab:document.getElementById("pageTitle").textContent,focus:window.__graph.focus,nodes:window.__graph.nodes}}
 q.value="mei";q.dispatchEvent(new Event("input"));await sleep(80);q.dispatchEvent(new KeyboardEvent("keydown",{key:"Enter"}));await sleep(300);
 out.graphSearch={tab:document.getElementById("pageTitle").textContent,sel:G.sel};document.querySelector('[data-gunfocus]')&&document.querySelector('[data-gunfocus]').click();
 document.getElementById("refresh").click();await sleep(800);out.afterRefresh=document.getElementById("ttl").textContent;
 click("Chapters");await sleep(60);const row=main.querySelector("tr.clk");
 if(row){row.click();/* the chapter's text comes over the bridge: wait for it (a fixed 500 ms was too short on a loaded machine), then let the reader settle */
  {const t0=performance.now(),rdy=()=>document.getElementById("reader").classList.contains("on")&&document.getElementById("rtitle").textContent.startsWith("Chapter");while(!rdy()&&performance.now()-t0<10000)await sleep(50);await sleep(500)}
  out.reader={open:document.getElementById("reader").classList.contains("on"),
  title:document.getElementById("rtitle").textContent,chars:document.getElementById("rbody").textContent.length};
  {const hit=()=>{const b=document.getElementById("rclose").getBoundingClientRect();return document.elementFromPoint(b.left+b.width/2,b.top+b.height/2)===document.getElementById("rclose")};const rd=document.getElementById("reader");out.reader.closeHit=hit();const rbd=document.getElementById("rbody");rbd.scrollTop=400;await sleep(80);out.reader.closeHitScrolled=hit();rbd.scrollTop=0}
  {document.getElementById("rclose").click();const md="# Title\n\n"+Array.from({length:60},(_,i)=>`### Gaps ${i}\n\n- bullet **bold** \`code\` <b>x</b>\n- second *it* [l](https://www.webnovel.com/book/1)\n\n1. one\n2. two\n`).join("\n");
   openDoc("claude levers and training",mdHtml(md),true);rbody.classList.add("md");await sleep(300);
   const rp=document.querySelector(".rpanel"),rbar=document.querySelector(".rbar"),cbar=document.getElementById("chromebar"),bd=document.getElementById("rbody");
   const chk=async lab=>{const res=[];for(const f of [0,.5,1]){bd.scrollTop=f*(bd.scrollHeight-bd.clientHeight);await sleep(80);
     const hb=rbar.getBoundingClientRect().bottom,sh=rp.getBoundingClientRect(),bb=bd.getBoundingClientRect();let minTop=1e9;
     const w=document.createTreeWalker(bd,NodeFilter.SHOW_TEXT);let n;while(n=w.nextNode()){if(!n.textContent.trim())continue;const r=document.createRange();r.selectNodeContents(n);
      for(const q of r.getClientRects()){if(q.bottom>bb.top&&q.top<bb.bottom&&q.height>0)minTop=Math.min(minTop,q.top)}}
     // text clipped by overflow still reports rects above bb.top; what matters is that the body box itself starts at the header bottom and is clipped
     res.push({f,bodyTop:bb.top,hb,sheetTop:sh.top,barBottom:cbar.getBoundingClientRect().bottom,sheetBottom:sh.bottom,vh:innerHeight,clipped:getComputedStyle(bd).overflowY==="auto"&&getComputedStyle(rp).overflow==="hidden",
      ok:bb.top>=hb-.5&&sh.top>=cbar.getBoundingClientRect().bottom-.5&&sh.bottom<=innerHeight+.5&&getComputedStyle(bd).overflowY==="auto"&&getComputedStyle(rp).overflow==="hidden"})}
    return res};
   const md1={normal:await chk("normal")};const fsb=document.getElementById("wfull");if(fsb){fsb.click();await sleep(700);md1.full=await chk("full");fsb.click();await sleep(700)}
   md1.markdown={h:bd.querySelectorAll("h3").length,li:bd.querySelectorAll("li").length,code:bd.querySelectorAll("code").length,link:!!bd.querySelector('a[data-url^="https://www.webnovel.com/"]'),rawHash:bd.textContent.includes("###"),injected:!!bd.querySelector("b")&&bd.innerHTML.includes("&lt;b&gt;")};
   md1.ok=Object.values(md1).every(v=>Array.isArray(v)?v.every(x=>x.ok):true)&&md1.markdown.h===60&&md1.markdown.code>0&&md1.markdown.link&&!md1.markdown.rawHash&&md1.markdown.injected;
   out.readerLayout=md1;document.getElementById("rclose").click()}
  {const bk=document.getElementById("book"),dd={};let fired=0;const cnt=()=>fired++;bk.addEventListener("change",cnt);const orig=bk.selectedIndex;
   /* the menu closes on a window resize or blur (by design): open it once the window has kept its size for 300 ms
      (the reader's full-screen round trip just before can still be settling), and say why if it closed anyway */
   {let w=innerWidth,h=innerHeight,still=0;for(let i=0;i<40&&still<6;i++){await sleep(50);if(innerWidth===w&&innerHeight===h)still++;else{still=0;w=innerWidth;h=innerHeight}}}
   const why=[],onR=()=>why.push("resize"),onB=()=>why.push("blur");addEventListener("resize",onR);addEventListener("blur",onB);
   bk.dispatchEvent(new MouseEvent("mousedown",{bubbles:true,cancelable:true}));await sleep(300);removeEventListener("resize",onR);removeEventListener("blur",onB);dd.closedBy=why;
   const m=document.getElementById("ddmenu"),cs=m&&getComputedStyle(m),r=m&&m.getBoundingClientRect();
   dd.visible=!!m&&cs.display!=="none"&&r.width>0&&r.height>0;dd.blur=!!cs&&(cs.backdropFilter||cs.webkitBackdropFilter||"none")!=="none";dd.radius=cs?parseFloat(cs.borderTopLeftRadius):0;
   dd.items=m?[...m.querySelectorAll('[role=option]')].map(x=>x.textContent.replace("\u2713","").trim()):[];const opts=[...bk.options].map(o=>o.textContent.trim());
   dd.all=opts.length>0&&JSON.stringify(dd.items)===JSON.stringify(opts);dd.inside=!!r&&r.left>=0&&r.top>=0&&r.right<=innerWidth&&r.bottom<=innerHeight;dd.role=m&&m.getAttribute("role");
   dd.selMarked=!!m&&m.querySelectorAll('[aria-selected=true]').length===1;
   const alt=opts.findIndex((_,i)=>i!==orig&&!bk.options[i].disabled);
   if(alt>=0){m.querySelector('.ddi[data-i="'+alt+'"]').click();await sleep(300);dd.changeFired=fired>=1&&bk.selectedIndex===alt;
    bk.dispatchEvent(new MouseEvent("mousedown",{bubbles:true,cancelable:true}));await sleep(200);document.querySelector('#ddmenu .ddi[data-i="'+orig+'"]').click();await sleep(500)}
   dd.closed=getComputedStyle(document.getElementById("ddmenu")).display==="none";
   document.dispatchEvent(new KeyboardEvent("keydown",{key:"ArrowDown",bubbles:true}));bk.dispatchEvent(new KeyboardEvent("keydown",{key:"ArrowDown",bubbles:true,cancelable:true}));await sleep(150);
   dd.keyOpen=getComputedStyle(document.getElementById("ddmenu")).display!=="none";document.dispatchEvent(new KeyboardEvent("keydown",{key:"Escape",bubbles:true,cancelable:true}));await sleep(100);
   dd.escClosed=getComputedStyle(document.getElementById("ddmenu")).display==="none";
   bk.removeEventListener("change",cnt);dd.restored=bk.selectedIndex===orig;
   dd.ok=dd.visible&&dd.blur&&dd.radius>=12&&dd.all&&dd.inside&&dd.role==="listbox"&&dd.selMarked&&dd.changeFired&&dd.closed&&dd.keyOpen&&dd.escClosed&&dd.restored;out.dropdown=dd}
  document.getElementById("rclose").click()}else out.reader="no clickable chapter row";
 {const pc={},rd=()=>document.getElementById("reader").classList.contains("on"),rb=document.getElementById("rbody");
  click("Chapters");await sleep(100);q.value="";q.dispatchEvent(new Event("input"));await sleep(80);
  const r5=main.querySelector('tr[data-ch="5"]');pc.row5=!!r5;pc.row5Planned=!!r5&&/Planned/.test(r5.textContent)&&r5.classList.contains("clk");pc.arcHeaders=main.querySelectorAll("tr.arch").length;
  pc.badge=!!main.querySelector('tr[data-ch="5"] .pl')&&/beat/.test(r5.textContent);
  q.value="old wu's grave";q.dispatchEvent(new Event("input"));await sleep(120);pc.searchHit=!!main.querySelector('tr[data-ch="5"]')&&!main.querySelector('tr[data-ch="1"]');
  q.value="";q.dispatchEvent(new Event("input"));await sleep(120);
  const r5b=main.querySelector('tr[data-ch="5"]');if(r5b){r5b.click();await sleep(400);pc.r5Open=rd();pc.r5Plan=!!rb.querySelector(".rplan .card")&&/Planned, not written/.test(rb.textContent)&&/Old Wu's grave/.test(rb.textContent)&&!rb.querySelector(".rprose");
   pc.r5Cast=rb.querySelectorAll(".rplan .chip").length>0;document.getElementById("rclose").click()}
  const r1=main.querySelector('tr[data-ch="1"]');if(r1){r1.click();await sleep(500);pc.r1Open=rd();pc.r1Plan=!!rb.querySelector(".rplan")&&/Arc/.test(rb.textContent);pc.r1Prose=((rb.querySelector(".rprose")||{}).textContent||"").length>50;
   pc.planFirst=!!rb.querySelector(".rplan")&&rb.firstElementChild===rb.querySelector(".rplan");document.getElementById("rclose").click()}
  pc.ok=!!(pc.row5&&pc.row5Planned&&pc.arcHeaders>0&&pc.badge&&pc.searchHit&&pc.r5Open&&pc.r5Plan&&pc.r5Cast&&pc.r1Open&&pc.r1Plan&&pc.r1Prose&&pc.planFirst);out.plan=pc}
 {const rh={ev:[]};OA.reader.on("open",s=>rh.ev.push("open:"+s.kind+":"+s.n));OA.reader.on("close",s=>rh.ev.push("close:"+s.n));
  window.__tool=0;OA.reader.tool({title:"Selftest tool",run(s){window.__tool=s.n}});click("Chapters");await sleep(80);const r1=main.querySelector('tr[data-ch="1"]');
  if(r1){r1.click();for(let i=0;i<40&&!document.querySelector('.rbar .oatool[title="Selftest tool"]');i++)await sleep(50);const tb=document.querySelector('.rbar .oatool[title="Selftest tool"]');rh.tool=!!tb;gapRes.push(...__gaps("reader bar"));if(tb)tb.click();rh.toolRan=window.__tool===1;
   document.getElementById("rnext").click();await sleep(400);document.getElementById("rclose").click();await sleep(80)}
  rh.toolGone=!document.querySelector('.rbar .oatool[title="Selftest tool"]');const i1=rh.ev.indexOf("open:chapter:1"),i2=rh.ev.indexOf("open:chapter:2"),i3=rh.ev.indexOf("close:2");
  rh.ok=rh.tool&&rh.toolRan&&rh.toolGone&&i1>=0&&i2>i1&&i3>i2&&!rh.ev.slice(i1,i3).some(e=>e.startsWith("close"));out.readerHooks=rh}
 {const st={},H=window.__selftest||{};click("Settings");await sleep(60);await waitLoad();st.cards=main.querySelectorAll(".oaset section.card").length;st.modulesListed=/99-selftest-throws\.js/.test(main.innerText);
  const lt=main.querySelector('[data-oas-theme="light"]');if(lt){lt.click();for(let i=0;i<40&&!document.documentElement.classList.contains("light");i++)await sleep(50);st.light=document.documentElement.classList.contains("light");
   await waitLoad();main.querySelector('[data-oas-theme="dark"]').click();for(let i=0;i<40&&document.documentElement.classList.contains("light");i++)await sleep(50);st.darkAgain=!document.documentElement.classList.contains("light")}
  const saved=await OA.call("settings.get");st.savedTheme=saved.settings&&saved.settings.theme;
  const bad=await OA.call("settings.set",{values:{text_size:999}});st.badRefused=!!bad.error;const unk=await OA.call("no.such.action",{});st.unknown=!!unk.error;
  await waitLoad();const fr=[...main.querySelectorAll("tr.oasfile")].find(r=>r.textContent.includes(H.rel||"\u0000"));st.fileRow=!!fr;
  if(fr){fr.click();for(let i=0;i<40&&!document.querySelector(".oamodal [data-oas-diff]");i++)await sleep(50);const md=document.querySelector(".oamodal");st.versions=md?md.querySelectorAll("[data-oas-restore]").length:0;
   md.querySelector("[data-oas-diff]").click();for(let i=0;i<40&&!document.querySelector(".oadiff");i++)await sleep(50);st.diff=!!document.querySelector(".oadiff .a")&&!!document.querySelector(".oadiff .d");
   document.dispatchEvent(new KeyboardEvent("keydown",{key:"Escape",bubbles:true,cancelable:true}));await sleep(50);
   md.querySelector("[data-oas-restore]").click();for(let i=0;i<40&&!document.querySelector('.oamodal [data-oaclose="yes"]');i++)await sleep(50);document.querySelector('.oamodal [data-oaclose="yes"]').click();
   for(let i=0;i<60&&document.querySelector(".oamodal");i++)await sleep(50);const v2=await OA.call("history.versions",{path:H.path});st.afterRestore=(v2.versions||[]).length;
   st.undoable=(v2.versions||[]).some(v=>/before restoring/.test(v.reason))}
  st.ok=st.cards>=6&&st.modulesListed&&st.light&&st.darkAgain&&st.savedTheme==="dark"&&st.badRefused&&st.unknown&&st.fileRow&&st.versions===1&&st.diff&&st.afterRestore===2&&st.undoable;out.settings=st;click("Overview");await sleep(60)}
 click("Research");for(let i=0;i<150&&!(R&&!busy.res);i++)await sleep(100);await sleep(150);
 {const rs={tab:pt(),hasData:!!(R&&R.has_data),error:R&&R.error||null,sections:main.querySelectorAll("section.card").length,rising:main.querySelectorAll(".lrow[data-bid]").length,
   freqBars:main.querySelectorAll(".hrow").length,climbers:main.querySelectorAll(".clrow").length,boardRows:main.querySelectorAll("tr.rrow").length,notes:main.querySelectorAll(".lrow[data-note]").length,
   compare:(R&&R.compare||[]).length,sliderHidden:document.querySelector(".atctl").offsetParent===null};sbCheck();
  const row=main.querySelector("tr.rrow");if(row){row.click();for(let i=0;i<50&&!document.getElementById("reader").classList.contains("on");i++)await sleep(100);await sleep(100);
   rs.detail={open:document.getElementById("reader").classList.contains("on"),title:document.getElementById("rtitle").textContent,openLink:!!document.querySelector('#rbody [data-url^="https://www.webnovel.com/"]'),prevHidden:document.getElementById("rprev").hidden};sbCheck();document.getElementById("rclose").click()}
  const nt=main.querySelector(".lrow[data-note]");if(nt){nt.click();for(let i=0;i<50&&!document.getElementById("reader").classList.contains("on");i++)await sleep(100);await sleep(100);
   rs.note={open:document.getElementById("reader").classList.contains("on"),chars:document.getElementById("rbody").textContent.length};document.getElementById("rclose").click()}
  const rb=document.getElementById("rboard");if(rb&&rb.options.length>1){rb.value=rb.options[1].value;rb.dispatchEvent(new Event("change"));await sleep(100);rs.boardSwitch={board:RB,rows:main.querySelectorAll("tr.rrow").length}}
  q.value="zzzz-no-such-book";q.dispatchEvent(new Event("input"));await sleep(80);rs.filteredRows=main.querySelectorAll("tr.rrow").length;q.value="";q.dispatchEvent(new Event("input"));q.blur();await sleep(80);
  main.querySelector('[data-scrape="quick"]').click();await sleep(200);const second=await pywebview.api.scrape_start("quick",null);rs.secondStart=second.error||"started twice";
  for(let i=0;i<80&&(!SS||!SS.job||SS.running);i++)await sleep(200);for(let i=0;i<100&&!(R&&!busy.res);i++)await sleep(100);await sleep(200);
  rs.scrape={exit:SS&&SS.exit,meaning:SS&&SS.meaning,dry:!!(SS&&SS.job&&SS.job.dry_run),console:SS&&SS.console,shown:(document.getElementById("scrape")||{}).innerText||""};
  for(let i=0;i<100&&(!RT||RT.pending);i++)await sleep(100);rs.task=RT;rs.taskLine=(document.getElementById("rtask")||{}).textContent||"";
  rs.ok=rs.tab==="Research"&&!rs.error&&(rs.notes>0||!rs.hasData)&&(rs.hasData?rs.boardRows>0&&rs.freqBars>0&&!!(rs.detail&&rs.detail.open&&rs.detail.openLink)&&rs.filteredRows===0:true)
   &&rs.scrape.exit===0&&rs.scrape.dry&&/already running/.test(rs.secondStart)&&/exit 0/.test(rs.scrape.shown)&&(rs.notes>0?!!(rs.note&&rs.note.open&&rs.note.chars>0):true)&&rs.sliderHidden;
  out.research=rs}
 {sbCheck();const inl=[...document.querySelectorAll("[style]")].filter(e=>/scrollbar-(width|color)/i.test(e.getAttribute("style"))).length;
  const walk=(rules,sup)=>[...rules].flatMap(r=>r instanceof CSSStyleRule?((r.style.scrollbarWidth||r.style.scrollbarColor)&&!sup?[r.selectorText]:[]):r.cssRules?walk(r.cssRules,sup||r instanceof CSSSupportsRule):[]);
  const std=[...document.styleSheets].flatMap(sh=>walk(sh.cssRules,false));
  const ws=[...document.styleSheets].flatMap(sh=>[...sh.cssRules]).filter(r=>r.selectorText&&r.selectorText.includes("::-webkit-scrollbar"));
  out.scrollbar={checked:sbN,standardPropsSet:[...sbBad],inlineStyles:inl,unguardedRules:std,webkitRules:ws.length,ok:sbBad.size===0&&inl===0&&std.length===0&&ws.length>=4}}
 {const sc=document.getElementById("scroller"),cb=document.getElementById("chromebar"),se=document.scrollingElement;
  const r={scrollerTop:sc?Math.round(sc.getBoundingClientRect().top):null,barBottom:cb?Math.round(cb.getBoundingClientRect().bottom):null,
   docScroll:se.scrollHeight,inner:innerHeight,scrolls:!!sc&&sc.scrollHeight>sc.clientHeight};
  r.ok=!!sc&&!!cb&&r.scrollerTop>=r.barBottom&&r.docScroll<=r.inner;out.scrollUnderBar=r}
 {const rgb=c=>(c.match(/[\d.]+/g)||[]).map(Number),lin=v=>{v/=255;return v<=.03928?v/12.92:Math.pow((v+.055)/1.055,2.4)},
   lum=c=>{const[r,g,b]=rgb(c);return .2126*lin(r)+.7152*lin(g)+.0722*lin(b)},alpha=c=>{const a=rgb(c);return a.length>3?a[3]:1};
  const sc=document.getElementById("scroller"),bodyBg=getComputedStyle(document.body).backgroundColor,scBg=getComputedStyle(sc).backgroundColor,canvas=alpha(scBg)>0?scBg:bodyBg;
  const probe=document.createElement("div");probe.className="card";main.appendChild(probe);const cardBg=getComputedStyle(probe).backgroundColor,ink=getComputedStyle(probe).color;probe.remove();
  const L1=lum(ink),L2=lum(cardBg),cr=(Math.max(L1,L2)+.05)/(Math.min(L1,L2)+.05);
  out.theme={canvas,card:cardBg,ink,canvasLum:+lum(canvas).toFixed(4),contrast:+cr.toFixed(2),light:document.documentElement.classList.contains("light")};
  out.theme.ok=out.theme.canvasLum<.1&&cr>=12;
  const rt=matchMedia("(prefers-reduced-transparency: reduce)").matches,bf=id=>{const e=document.getElementById(id);return e?getComputedStyle(e).backdropFilter:null};
  const on=document.querySelector("#tabs button.on"),ln=document.querySelector("#tabs .lens");
  const gl={chromebar:bf("chromebar"),tabs:bf("tabs"),explore:bf("explore"),lens:!!ln,refraction:document.documentElement.classList.contains("lgref"),reducedTransparency:rt,
   lensOnTab:!!on&&!!ln&&parseFloat(ln.style.width)===on.offsetWidth&&ln.style.transform===`translateX(${on.offsetLeft}px)`};
  {const cb=document.getElementById("chromebar"),hosts=[...document.querySelectorAll(".tabs,.explore,.pill,.iconbtn,.gfocus,.lights,.rbar")];
   gl.barImage=getComputedStyle(cb).backgroundImage;gl.barNoRadial=!/radial-gradient/.test(gl.barImage);
   gl.spotsLit=hosts.filter(e=>getComputedStyle(e,"::after").opacity!=="0"&&!e.matches(":hover")).map(e=>e.id||String(e.className));gl.spots=hosts.length}
  gl.ok=gl.lens&&gl.lensOnTab&&gl.barNoRadial&&gl.spotsLit.length===0&&(rt||[gl.chromebar,gl.tabs,gl.explore].every(v=>!!v&&v!=="none"));out.glass=gl}
 {const z0=getComputedStyle(document.documentElement).getPropertyValue("--oa-zoom");gapRes.push(...__gaps("normal"));
  document.documentElement.style.setProperty("--oa-zoom","1.4");await sleep(80);gapRes.push(...__gaps("text 140%"));
  click("Graph");await sleep(250);gapRes.push(...__gaps("graph full-bleed"));
  click("Chapters");await sleep(80);{const r1=main.querySelector('tr[data-ch="1"]');if(r1){r1.click();for(let i=0;i<40&&!document.getElementById("reader").classList.contains("on");i++)await sleep(50);await sleep(250);
   out.readerTools=[...document.querySelectorAll(".rbar .oatool")].map(b=>b.title);gapRes.push(...__gaps("reader bar 140%"));document.getElementById("rclose").click();await sleep(80)}}
  click("Overview");await sleep(60);
  document.documentElement.style.setProperty("--oa-zoom",z0||"1");
  out.gaps={list:gapRes,min:gapRes.length?Math.min(...gapRes.map(g=>g.gap)):null,ok:gapRes.length>0&&gapRes.every(g=>g.gap>=6)}}
 /* review finding 1: Ctrl+Shift+K "Chapter N" / "Continue reading" over unsaved edits asks first */
 {const ue={},rd=()=>document.getElementById("reader").classList.contains("on");click("Chapters");await sleep(100);
  const r1=main.querySelector('tr[data-ch="1"]');if(r1){r1.click();for(let i=0;i<40&&!rd();i++)await sleep(50);await sleep(200);
   const eb=[...document.querySelectorAll(".rbar .oatool")].find(b=>b.title==="Edit");ue.editTool=!!eb;if(eb){eb.click();for(let i=0;i<60&&!document.getElementById("oaedTa");i++)await sleep(50)}
   const ta=document.getElementById("oaedTa");ue.editor=!!ta;
   /* the editor's own text (notes, pills, buttons) uses the app font in both themes; only the chapter text keeps the reading font */
   if(ta){const h=document.documentElement,wasL=h.classList.contains("light"),txt=[...document.querySelectorAll("#rbody .oaednote,#rbody .oaedbar .pill,#rbody .oaedbar .pbtn")];
    const fc=()=>{const bf=getComputedStyle(document.body).fontFamily;return txt.length>=4&&txt.every(e=>getComputedStyle(e).fontFamily===bf)&&getComputedStyle(ta).fontFamily!==bf};
    h.classList.toggle("light",false);ue.appFontDark=fc();h.classList.toggle("light",true);ue.appFontLight=fc();h.classList.toggle("light",wasL);
    ue.noteFont=txt.length?getComputedStyle(txt.find(e=>e.classList.contains("oaednote"))||txt[0]).fontFamily.slice(0,40):null}
   if(ta){ta.value+=" selftest edit";ta.dispatchEvent(new Event("input"));await sleep(80);
    const ask=async(fn,ans)=>{const pr=fn();for(let i=0;i<40&&!document.querySelector('.oamodal [data-oaclose="'+ans+'"]');i++)await sleep(50);const m=document.querySelector(".oamodal");
     const asked=!!m&&/not saved/.test(m.textContent);if(m)m.querySelector('[data-oaclose="'+ans+'"]').click();await pr;await sleep(250);return asked};
    ue.chapterAsked=await ask(()=>openChapter(2),"no");ue.keptAfterNo=!!document.getElementById("oaedTa")&&/selftest edit/.test(document.getElementById("oaedTa").value);
    ue.docAsked=await ask(()=>openDoc("Selftest doc","doc body",false),"no");ue.keptAfterDocNo=!!document.getElementById("oaedTa");
    ue.discardAsked=await ask(()=>openChapter(2),"yes");ue.movedOn=rd()&&rch===2&&!document.getElementById("oaedTa")}
   document.getElementById("rclose").click();await sleep(120)}
  ue.ok=ue.editTool&&ue.editor&&ue.appFontDark&&ue.appFontLight&&ue.chapterAsked&&ue.keptAfterNo&&ue.docAsked&&ue.keptAfterDocNo&&ue.discardAsked&&ue.movedOn;out.unsavedEdits=ue}
 /* keyboard and dialogs (audit 2026-12-21): Escape on an open list keeps the dialog, Tab stays inside it, typed text is asked about,
    a double click opens one dialog, clickable rows work from the keyboard, quick Next presses all count */
 {const kb={},key=(k,t)=>t.dispatchEvent(new KeyboardEvent("keydown",{key:k,bubbles:true,cancelable:true})),n=()=>document.querySelectorAll(".oamodal").length;
  try{click("Overview");await sleep(80);const h='<select id="stkS"><option>a</option><option>b</option></select><input id="stkT">';
   const m=OA.modal(h,{title:"Selftest dialog"});OA.modal(h,{title:"Selftest dialog"});await sleep(150);kb.oneDialog=n()===1;
   document.getElementById("stkS").dispatchEvent(new MouseEvent("mousedown",{bubbles:true,cancelable:true}));await sleep(200);
   if(DD.sel){key("Escape",document.body);await sleep(150);kb.escapeListOnly=n()===1&&!DD.sel}else kb.escapeListOnly="list closed by a focus change";
   document.activeElement&&document.activeElement.blur();key("Tab",document.body);kb.tabInside=!!document.activeElement.closest(".oamodal");
   const t=document.getElementById("stkT");t.value="typed";t.dispatchEvent(new Event("input",{bubbles:true}));key("Escape",document.body);await sleep(250);kb.typedKept=!!document.getElementById("stkT")&&n()===2;
   const no=document.querySelector('.oamodal [data-oaclose="no"]');if(no)no.click();await sleep(250);kb.typedStill=(document.getElementById("stkT")||{}).value==="typed";m.close();await sleep(250);
   const ch=D.chapters.filter(c=>c.words).map(c=>c.n);await openChapter(ch[0]);await sleep(150);const nx=document.getElementById("rnext"),k=Math.min(2,ch.length-1);
   for(let i=0;i<k;i++)nx.click();for(let i=0;i<40&&rch!==ch[k];i++)await sleep(50);kb.quickNext=rch===ch[k];document.getElementById("rclose").click();await sleep(250);
   click("Chapters");await sleep(100);key("Tab",document.getElementById("scroller"));const row=main.querySelector('tr[tabindex="0"]');kb.rowFocusable=!!row;
   if(row){key("Enter",row);for(let i=0;i<40&&!OA.reader.isOpen();i++)await sleep(50);kb.rowOpens=OA.reader.isOpen();document.getElementById("rclose").click();await sleep(250)}}catch(e){kb.error=String(e&&e.stack||e)}
  kb.ok=!kb.error&&["oneDialog","escapeListOnly","tabInside","typedKept","typedStill","quickNext","rowFocusable","rowOpens"].every(x=>!!kb[x]);out.keyboard=kb}
 /* every view, in dark and light: the theme sweep; every visible dropdown: its list opens centred under the control */
 {const views=OA.views(),checked=[],unreach=[],ddc=[],overflow=[];
  const ddCheck=async(sel,label)=>{let by=[];const op=async()=>{let lost=false;const f=e=>{lost=true;by.push(e.type)};addEventListener("blur",f);addEventListener("resize",f);sel.dispatchEvent(new MouseEvent("mousedown",{bubbles:true,cancelable:true}));await sleep(320);removeEventListener("blur",f);removeEventListener("resize",f);return lost};
   for(let k=0;k<3&&await op()&&!DD.sel;k++); /* a list closes on purpose when another window takes the focus or the window changes size: open it again */
   const m=document.getElementById("ddmenu");if(!m||getComputedStyle(m).display==="none"){ddc.push({at:label,el:sel.id||sel.className,opened:false,closedBy:by,focus:document.hasFocus(),ok:false});return}
   const r=m.getBoundingClientRect(),a=(sel.closest(".pill")||sel).getBoundingClientRect(),pad=8;
   const diff=Math.round(((r.left+r.width/2)-(a.left+a.width/2))*10)/10,edge=r.left<=pad+.5||r.right>=innerWidth-pad-.5,inside=r.left>=-.5&&r.top>=-.5&&r.right<=innerWidth+.5&&r.bottom<=innerHeight+.5;
   ddc.push({at:label,el:sel.id||sel.className||"select",diff,edge,inside,ok:inside&&(edge||Math.abs(diff)<=1)});
   document.dispatchEvent(new KeyboardEvent("keydown",{key:"Escape",bubbles:true,cancelable:true}));await sleep(120)};
  for(const v of views){let ok=true;try{click(v.name);await waitLoad();await sleep(180)}catch(e){ok=false}
   const shown=OA.tab()===v.name||pt()===v.name;if(!ok||!shown){unreach.push(v.name);continue}
   main.querySelectorAll("details").forEach(d=>d.open=true);await sleep(40);checked.push(v.name);
   const was=document.documentElement.classList.contains("light"),sc=document.getElementById("scroller");
   const side=lab=>{const w=sc.scrollWidth-sc.clientWidth;if(w>1){const r=sc.getBoundingClientRect();const wide=[...main.querySelectorAll("*")].filter(e=>e.getBoundingClientRect().right>r.right+1&&!e.closest(".gcanvas,#gcv"))
     .map(e=>e.tagName.toLowerCase()+(typeof e.className==="string"&&e.className?"."+e.className.trim().split(/\s+/)[0]:"")).slice(-4);overflow.push({at:v.name+" "+lab,px:w,wide})}};
   __sweep(document,v.name+(was?" (light)":" (dark)"));side(was?"light":"dark");
   document.documentElement.classList.toggle("light",!was);await sleep(30);__sweep(document,v.name+(was?" (dark)":" (light)"));side(was?"dark":"light");document.documentElement.classList.toggle("light",was);
   {const z0=getComputedStyle(document.documentElement).getPropertyValue("--oa-zoom");document.documentElement.style.setProperty("--oa-zoom","1.4");await sleep(60);side("text 140%");document.documentElement.style.setProperty("--oa-zoom",z0||"1");await sleep(20)}
   const sels=[...document.querySelectorAll("select")].filter(x=>{const r=x.getBoundingClientRect();return!x.closest("#oa-old,#oa-win,#oa-shapes")&&r.width>0&&r.height>0&&!x.disabled&&r.top>=0&&r.bottom<=innerHeight&&getComputedStyle(x).visibility!=="hidden"}).slice(0,4);
   for(const x of sels)await ddCheck(x,v.name)}
  for(const side of ["left","right"]){const host=document.createElement("div");host.style.cssText=`position:fixed;top:120px;${side}:2px;z-index:150`;
   host.innerHTML='<select id="sted'+side+'"><option>A long option name that makes the list wider than the control</option><option>B</option></select>';document.body.appendChild(host);
   await ddCheck(host.firstChild,"window edge "+side);host.remove()}
  {const dt=[...document.styleSheets].flatMap(sh=>{try{return[...sh.cssRules]}catch(e){return[]}}).some(r=>r.selectorText&&/calendar-picker-indicator/.test(r.selectorText)&&!/\.(oastin|pb|oaset)\b/.test(r.selectorText));
   if(!dt)SWEEP.problems.push({at:"global",el:"input:date/time",bad:["picker icon has no app rule"]})}
  click("Overview");await sleep(80);
  const dd2=ddc;out.themeSweep={views:checked.length,checkedViews:checked,unreachable:unreach,dialogs:[...new Set(SWEEP.modals)],controls:SWEEP.controls,problems:SWEEP.problems.slice(0,400),problemCount:SWEEP.problems.length,sideways:overflow,ok:SWEEP.problems.length===0&&unreach.length===0&&overflow.length===0};
  out.dropdownCentre={checked:dd2.length,fails:dd2.filter(x=>!x.ok),edges:dd2.filter(x=>/window edge/.test(x.at)),ok:dd2.length>2&&dd2.every(x=>x.ok)}}
 /* click-through item 1: every view on a book with no chapters (empty copy, and one fresh from the wizard): no JS errors */
 {const eb={books:[]};const e0=errs.length,m0=OA.errors().length;let more={};try{more=await pywebview.api.selftest_more_books()}catch(e){more={error:String(e)}}
  eb.made=!!(more.made&&!more.made.error);document.getElementById("refresh").click();for(let i=0;i<60&&![...document.getElementById("book").options].some(o=>o.value===more.wizard);i++)await sleep(100);await waitLoad();
  for(const p of [more.empty,more.wizard]){const bk=document.getElementById("book");if(![...bk.options].some(o=>o.value===p)){eb.books.push({path:p,listed:false});continue}
   bk.value=p;bk.dispatchEvent(new Event("change"));for(let i=0;i<80&&!(D&&cur===p);i++)await sleep(100);await waitLoad();const seen=[],bad=[];
   for(const v of OA.views()){if(/^Selftest/.test(v.name))continue;const ea=errs.length,ma=OA.errors().length;try{click(v.name);await waitLoad();await sleep(120)}catch(e){bad.push({view:v.name,err:String(e)})}
    seen.push(v.name);if(errs.length>ea||OA.errors().length>ma)bad.push({view:v.name,errs:errs.slice(ea),module:OA.errors().slice(ma).map(x=>x.module+": "+(x.error||x.message||""))})}
   eb.books.push({path:p,listed:true,loaded:cur===p,views:seen.length,bad})}
  const bk=document.getElementById("book");bk.value=bk.options[1].value;bk.dispatchEvent(new Event("change"));await waitLoad();click("Overview");await sleep(100);
  eb.newErrors=errs.slice(e0);eb.newModuleErrors=OA.errors().slice(m0).map(x=>x.module+": "+(x.error||x.message||""));
  eb.ok=eb.made&&eb.books.length===2&&eb.books.every(b=>b.listed&&b.loaded&&b.views>5&&!b.bad.length)&&!eb.newErrors.length&&!eb.newModuleErrors.length;out.emptyBooks=eb}

 {let pu={ok:false};try{const rb=await pywebview.api.selftest_real_books(),want=(rb.paths||[])[0];if(want&&window.__pileup){document.getElementById("refresh").click();
   for(let i=0;i<60&&![...document.getElementById("book").options].some(o=>o.value===want);i++)await sleep(100);await waitLoad();
   const bk=document.getElementById("book");bk.value=want;bk.dispatchEvent(new Event("change"));for(let i=0;i<100&&cur!==want;i++)await sleep(100);await waitLoad();await sleep(400);
   pu=await __pileup({});pu.book=want;pu.runs=pu.runs.map(r=>({name:r.name,ok:r.ok,maxShells:r.maxShells,outsideCol:r.outsideCol,xMove:r.xMove,xMean:r.xMean,xMeanCalm:r.xMeanCalm||0,stallFrames:r.stallFrames||0,retried:r.retried||false,firstAttempt:r.firstAttempt,travelMax:r.travelMax,fails:(r.fails||[]).slice(0,4)}))}else pu.why="no real book or no probe"}
  catch(e){pu={ok:false,why:String(e&&e.stack||e)}}out.pileup=pu}

 {let ho={ok:false};try{if(window.__handover&&D&&cur){const W0=outerWidth,H0=outerHeight;ho={book:cur};await pywebview.api.selftest_resize(1400,900);await sleep(900);ho.w1400=await __handover({});
   await pywebview.api.selftest_resize(2560,1300);await sleep(1200);ho.w2560=await __handover({});await pywebview.api.selftest_resize(W0,H0);await sleep(900);
   ho.bad=[...(ho.w1400.changes||[]),...(ho.w2560.changes||[])].filter(c=>!c.ok).map(c=>c.name);ho.ok=!!(ho.w1400.ok&&ho.w2560.ok)}else ho.why="no probe or no book"}
  catch(e){ho={ok:false,why:String(e&&e.stack||e)}}out.handover=ho}

 {let ol={ok:false};try{if(window.__overlay&&D&&cur){const W0=outerWidth,H0=outerHeight;ol={book:cur};window.__overlayLim=(window.__selftest||{}).olim;
   await pywebview.api.selftest_resize(1400,900);await sleep(900);ol.w1400=await __overlay({});
   await pywebview.api.selftest_resize(2560,1300);await sleep(1200);ol.w2560=await __overlay({});await pywebview.api.selftest_resize(W0,H0);await sleep(900);
   ol.bad=[...(ol.w1400.changes||[]),...(ol.w2560.changes||[])].filter(c=>!c.ok).map(c=>c.name);ol.summary=[ol.w1400.summary,ol.w2560.summary];
   for(const k of["w1400","w2560"])if(ol[k]){delete ol[k].changes}ol.ok=!!(ol.w1400.ok&&ol.w2560.ok)}else ol.why="no probe or no book"}
  catch(e){ol={ok:false,why:String(e&&e.stack||e)}}out.overlay=ol}
 out.errors=errs;window.__result=out})().catch(e=>{window.__result={ok:false,why:"selftest script threw: "+String(e&&e.stack||e),partial:window.__partial||null}})"""


_PILEUP_JS = r"""window.__pileup=async(opt)=>{opt=opt||{};
 const sleep=ms=>new Promise(r=>setTimeout(r,ms)),main=document.getElementById("main"),sc=document.getElementById("scroller"),MO=OA.motion,errs=[],res={runs:[]};
 const onErr=e=>errs.push(String(e.message||e));window.addEventListener("error",onErr);
 let seed=opt.seed||7,BASE0=[];const rnd=()=>{seed=(seed*1103515245+12345)%2147483648;return seed/2147483648};
 const nm=e=>(e.tagName.toLowerCase()+(e.id?"#"+e.id:"")+(typeof e.className==="string"&&e.className.trim()?"."+e.className.trim().split(/\s+/).slice(0,2).join("."):"")+(e.dataset&&e.dataset.k?"["+e.dataset.k+"]":"")).slice(0,70);
 const go=n=>{const g=OA.groupOf(n);const gb=document.querySelector(`#tabs button[data-g="${CSS.escape(g)}"]`);if(gb&&OA.groupOf(OA.tab())!==g)gb.click();
  if(OA.tab()===n)return;const b=document.querySelector(`#subtabs button[data-t="${CSS.escape(n)}"]`);if(b)b.click();else OA.go(n)};
 const waitLoad=async()=>{for(let i=0;i<120&&OA.loading();i++)await sleep(50)};
 const busy=ms=>{const t=performance.now();while(performance.now()-t<ms){}};
 /* the drawn box of a shell (its corner slices), without its shadow */
 const shellBox=sh=>{const c=sh.children;if(c.length<9)return null;const tl=c[5].getBoundingClientRect(),br=c[8].getBoundingClientRect(),z=(sh._E||0)+(sh._R||2);if(tl.width<.01||!z)return null;
  const k=tl.width/z;return{l:tl.left+(sh._E||0)*k,t:tl.top+(sh._E||0)*k,r:br.left+(sh._R||2)*k,b:br.top+(sh._R||2)*k}};
 const ins=(el,r)=>{const m=/inset\(\s*([-\d.]+)px(?:\s+([-\d.]+)px)?(?:\s+([-\d.]+)px)?(?:\s+([-\d.]+)px)?/.exec(getComputedStyle(el).clipPath||"");
  if(!m)return 1;const t=+m[1],b=m[3]!=null?+m[3]:t;return r.height>0?Math.max(0,r.height-Math.max(0,t)-Math.max(0,b))/r.height:0};
 const TRACK=".card,.lcard,.kpi,section,.tcard,.hit,table,h2,h3,.chead";
 const tracked=()=>[...main.querySelectorAll(TRACK)].slice(0,240).concat([...document.querySelectorAll(".titlerow .ctrls>*,#pageTitle,#refresh")]);
 const visRect=e=>{const r=e.getBoundingClientRect();return r.width>0&&r.height>0&&r.bottom>0&&r.top<innerHeight?r:null};
 /* one run: act() does the clicks; every frame is sampled until settle */
 async function runOnce(name,act,o){o=o||{};const R={name,frames:0,travelMax:0,xMean:0,maxShells:0,maxRims:0,maxLeaving:0,maxSq:0,twoShellsOneBox:0,twoTitles:0,shellTooBig:0,shellOutsideBoth:0,outsideCol:0,xMove:0,fails:[],tabs:[]};
  const e0=errs.length,full=()=>OA.tab()==="Graph"||document.body.classList.contains("gfull");let on=true,stalls=[];
  const fail=(k,v)=>{if(R.fails.length<14)R.fails.push(Object.assign({k,tab:OA.tab(),f:R.frames},v))};
  let lastT=0,gap=0,sinceStall=9,afterStall=false;
  const sample=()=>{R.frames++;{const n=performance.now();gap=lastT?n-lastT:0;lastT=n;if(gap>=50){R.stallFrames=(R.stallFrames||0)+1;sinceStall=0}else sinceStall++;afterStall=sinceStall<=2}const shells=[...document.querySelectorAll("#oa-shapes>div:not(.oa-win),#oa-flat>div")],rims=[...document.querySelectorAll(".oa-rims>div")],lv=document.querySelectorAll(".oa-leaving").length;
   R.maxShells=Math.max(R.maxShells,shells.length);R.maxRims=Math.max(R.maxRims,rims.length);R.maxLeaving=Math.max(R.maxLeaving,lv);R.maxSq=Math.max(R.maxSq,shells.filter(s=>s.classList.contains("oa-sq")).length);
   const mr=main.getBoundingClientRect(),col={l:mr.left,r:mr.right},per=new Map();
   for(const sh of shells.concat(rims)){const p=sh._oaPiece||sh._oaBody;if(p&&sh.classList.contains("oa-shell")){per.set(p,(per.get(p)||0)+1)}
    const b=shellBox(sh),S=sh._S;if(!b||b.r-b.l<.5||b.b-b.t<.5)continue;
    /* against every sample of its path, not only the ends (sixth pass): a tile of a group runs joined to its
       neighbours (its box widened by half of each gap) until two thirds of the time, then divides, so in between it
       lies up to half a gap outside both its start and its end box by design; that gave the full run's intermittent
       "fast changes (stalled)" shellOutsideBoth 4-5 px (same in 4 runs of the fifth pass, 1 of 3 of the sixth) */
    if(S&&S.length>1){const a={left:Math.min(...S.map(s=>s.left)),width:0},z={left:Math.max(...S.map(s=>s.left+s.width)),width:0};a.width=z.left-a.left;z.left=a.left;z.width=a.width;a.height=z.height=Math.max(...S.map(s=>s.height));
     const mw=Math.max(...S.map(s=>s.width)),mh=Math.max(...S.map(s=>s.height)),ow=b.r-b.l-mw,oh=b.b-b.t-mh;
     if(ow>1||oh>1){R.shellTooBig=Math.max(R.shellTooBig,ow,oh);fail("shellTooBig",{w:Math.round(b.r-b.l),h:Math.round(b.b-b.t),from:[a.width,a.height].map(Math.round),to:[z.width,z.height].map(Math.round),cls:sh.className})}
     const ul=Math.min(a.left,z.left),ur=Math.max(a.left+a.width,z.left+z.width),out=Math.max(ul-b.l,b.r-ur);
     if(out>1){R.shellOutsideBoth=Math.max(R.shellOutsideBoth,out);fail("shellOutsideBoth",{by:Math.round(out),box:[b.l,b.r].map(Math.round),from:[a.left,a.left+a.width].map(Math.round),to:[z.left,z.left+z.width].map(Math.round),cls:sh.className})}}
    if(!full()&&!sh.closest(".oa-rims")){const out=Math.max(col.l-b.l,b.r-col.r);if(out>1){R.outsideCol=Math.max(R.outsideCol,out);fail("outsideCol",{by:Math.round(out),box:[b.l,b.r].map(Math.round),col:[col.l,col.r].map(Math.round),cls:sh.className,piece:sh._oaPiece?nm(sh._oaPiece):null})}}}
   for(const[p,n]of per)if(n>1){R.twoShellsOneBox++;fail("twoShellsOneBox",{piece:nm(p),n})}
   /* the second row's labels shown as a copy in a pill window (sixth pass): every copied label on its real label (1 px) */
   {const real=[...document.querySelectorAll("#subtabs>button")];for(const cl of document.querySelectorAll(".oa-pillc>.subtabs")){const bs=[...cl.querySelectorAll(":scope>button")];R.labelCopies=(R.labelCopies||0)+1;
     bs.forEach((b,i)=>{const q=b.getBoundingClientRect(),r=real[i]&&real[i].getBoundingClientRect();if(!r)return;const d=Math.max(Math.abs(q.left-r.left),Math.abs(q.top-r.top),Math.abs(q.width-r.width));
      if(d>(R.labelOff||0))R.labelOff=+d.toFixed(2);if(d>1)fail("labelOff",{by:+d.toFixed(1),label:b.textContent.slice(0,20)})})}}

   /* eighteenth pass: each frame's gap to the one before is kept (gap). Every union hands over to its tiles in its own
      timer task; after a stall those queued tasks can run between two frames, and a frame can then count some groups
      as tiles and others as unions: a mix no calm frame shows (one full run met it: 4 shapes, mean 9.9 px). A frame up
      to two frames after a gap of 50 ms or more counts as stalled; xMeanCalm is the worst mean over the other frames */
   {let sum=0,k=0;const parts=[];for(const sh of shells){const S=sh._S;if(!S||S.length<2||!sh.classList.contains("oa-shell"))continue;const a=S[0],z=S[S.length-1];
     const ex=(c0,w0,c1,w1)=>{const d=c0-c1,q=Math.abs(w0-w1)/2;return Math.sign(d)*Math.max(0,Math.abs(d)-q)},tx=ex(a.left+a.width/2,a.width,z.left+z.width/2,z.width),ty=ex(a.top+a.height/2,a.height,z.top+z.height/2,z.height),tv=Math.hypot(tx,ty);
     if(tv>R.travelMax){R.travelMax=+tv.toFixed(1);if(tv>41)fail("travel",{by:Math.round(tv),cls:sh.className,piece:sh._oaPiece?nm(sh._oaPiece):null})}sum+=tx;k++;
     parts.push([Math.round(tx),sh.className.replace(/oa-/g,""),[a.left,a.width,z.left,z.width].map(Math.round)])}
    if(k){const m=Math.abs(sum/k);if(!afterStall)R.xMeanCalm=Math.max(R.xMeanCalm||0,+m.toFixed(2));if(m>R.xMean){R.xMean=+m.toFixed(2);if(m>4)fail("xMean",{by:+m.toFixed(1),n:k,gap:+gap.toFixed(1),afterStall,parts})}}}
   const winRect=e=>{const r=e.getBoundingClientRect();let l=r.left,t=r.top,R=r.right,B=r.bottom;for(let p=e.parentElement;p;p=p.parentElement){if(!p.classList.contains("oa-win")&&!p.classList.contains("oa-winb"))continue;const q=p.getBoundingClientRect();l=Math.max(l,q.left);t=Math.max(t,q.top);R=Math.min(R,q.right);B=Math.min(B,q.bottom)}return{l,t,R,B,f:r.width*r.height?Math.max(0,R-l)*Math.max(0,B-t)/(r.width*r.height):0}};
   const tShown=t=>t.id==="pageTitle"?(getComputedStyle(t).visibility!=="hidden"&&+getComputedStyle(t).opacity>.9&&ins(t,t.getBoundingClientRect())>.9):winRect(t).f>.9;
   /* page titles fully visible at once (since 2026-12-19 a title in flight is a copy in a window: .oa-tclone) */
   let tv=0;for(const t of[document.getElementById("pageTitle"),...document.querySelectorAll(".oa-tclone")]){if(!t||!t.isConnected)continue;const r=t.getBoundingClientRect();if(!r.width)continue;
    if(tShown(t))tv++}
   if(tv>1){R.twoTitles++;/* what each title is doing, so a failure says which path left two of them up */
    const why=[document.getElementById("pageTitle"),...document.querySelectorAll(".oa-tclone")].filter(t=>t&&t.isConnected).map(t=>{const cs=getComputedStyle(t);
     return{el:t.id||t.className||t.tagName,text:t.textContent.slice(0,24),op:+(+cs.opacity).toFixed(2),clip:cs.clipPath.slice(0,40),cls:t.className,
      anims:t.getAnimations().map(a=>a.playState+(a.pending?"/pending":"")+"@"+Math.round(+a.currentTime||0))}});
    fail("twoTitles",{n:tv,why,running:MO.running(),chrome:MO.running("chrome")})}
   /* a run drawn before its start time (after a stall its frame can come a hair early) must show its first frame,
      never the rest state: with fill "none" that frame showed both page titles at once */
   for(const a of MO.anims())if(a.playState==="running"&&a.currentTime<0&&a.effect&&a.effect.getTiming().fill==="none"){R.restEarly=(R.restEarly||0)+1;fail("restEarly",{at:+(+a.currentTime).toFixed(2)});break}
   /* animated boxes of the page outside the column */
   if(!full())for(const a of main.getAnimations({subtree:true})){const t=a.effect&&a.effect.target;if(!t||a.playState!=="running")continue;const r=t.getBoundingClientRect();if(!r.width)continue;
    const out=Math.max(col.l-r.left,r.right-col.r);if(out>1&&!t.closest(".oatl-ov,.tscroll,.oaw-map")){R.outsideCol=Math.max(R.outsideCol,out);fail("animOutsideCol",{by:Math.round(out),el:nm(t)})}}
   /* sideways: an element's drawn x-centre against where layout puts it (offsetLeft ignores transforms), per frame */
   /* the title row's items glide after the title's width (allowed past 40 px, like the selection pills): not counted */
   for(const e of tracked()){if(e.closest(".titlerow"))continue;const r=visRect(e),op=e.offsetParent;if(!r||!op)continue;const q=op.getBoundingClientRect(),d=Math.abs((r.left+r.width/2-q.left)-(e.offsetLeft+op.clientLeft+e.offsetWidth/2));
    if(d>R.xMove){R.xMove=d;R.xMoveEl=nm(e)+" in "+OA.tab()}if(d>41){let why=[];if(R.fails.length<3)for(let a=e;a&&a!==main.parentElement;a=a.parentElement){const cs=getComputedStyle(a);if(cs.translate!=="none"||cs.scale!=="none"||cs.transform!=="none"||a.getAnimations().length)why.push(nm(a)+" t="+cs.translate+" s="+cs.scale+" tf="+cs.transform.slice(0,40)+" an="+a.getAnimations().map(x=>Object.keys(x.effect.getKeyframes()[0]||{}).join("/")).join(","))}
    fail("xMove",{el:nm(e),by:Math.round(d),why})}}};
  const tick=()=>{if(!on)return;try{sample()}catch(e){errs.push("pileup probe: "+e.message);on=false;return}requestAnimationFrame(tick)};requestAnimationFrame(tick);
  if(o.stall){const st=()=>{if(!on)return;const ms=50+Math.round(rnd()*350);stalls.push(ms);busy(ms);setTimeout(st,60+Math.round(rnd()*260))};setTimeout(st,20+Math.round(rnd()*120))}
  try{await act(R)}catch(e){errs.push(name+": "+e.message)}
  const tEnd=performance.now();o.stall=false;on=false;await sleep(30);
  /* settle: load done, then 1 s (longest run 480 ms + its timer) */
  await waitLoad();lastT=0;sinceStall=9;afterStall=false;on=true;requestAnimationFrame(tick);await sleep(1000);on=false;await sleep(20);
  R.stalls=stalls.length;R.settleMs=Math.round(performance.now()-tEnd);
  /* left at rest */
  const inlNow=()=>[...document.querySelectorAll("body *")].filter(e=>e.style&&(e.style.transform||e.style.translate||e.style.scale||e.style.clipPath||e.style.opacity)&&!e.closest("#oa-old,#oa-win,#oa-under,#oa-shapes,#oa-flat,.oa-rims")).map(e=>nm(e)+" {"+e.getAttribute("style").slice(0,60)+"}");
  const inl=inlNow(),outM=[...document.querySelectorAll("body *")].filter(e=>!main.contains(e)&&e.style&&(e.style.transform||e.style.translate||e.style.scale||e.style.clipPath||e.style.opacity)&&!e.closest("#oa-old,#oa-win,#oa-under,#oa-shapes,#oa-flat,.oa-rims")).map(e=>nm(e)+" {"+e.getAttribute("style").slice(0,60)+"}").filter(x=>!BASE0.includes(x)&&!/^\w+\.(lens|oa-sublens|oa-seglens|oa-ddglide)\b/.test(x));
  const left={old:document.querySelectorAll("#oa-old>*").length,win:document.querySelectorAll("#oa-win>*").length,shells:document.querySelectorAll("#oa-under>div,#oa-shapes>div,#oa-flat>div").length,rims:document.querySelectorAll(".oa-rims>div").length,rimLayers:document.querySelectorAll(".oa-rims").length,leaving:document.querySelectorAll(".oa-leaving").length,
   ghosts:document.querySelectorAll(".oa-ghost").length,ddshape:document.querySelectorAll(".oa-ddshape").length,veil:document.querySelectorAll(".oa-veil").length,
   classes:[...document.querySelectorAll(".oa-winhide,.oa-shelled,.oa-bare,.oa-rim,.oa-closing,.oa-veiled,.oa-barmorph,.oa-labhide,.oa-xclip")].map(nm),running:MO.running(),
   docRunning:document.getAnimations().filter(a=>a.playState==="running"&&a.effect&&a.effect.getTiming().iterations!==Infinity).map(a=>nm(a.effect.target)).slice(0,8),
   mainAnims:main.getAnimations({subtree:true}).filter(a=>a.playState!=="finished"&&a.effect&&a.effect.getTiming().iterations!==Infinity).length,inline:inl,inlineOutside:outM};
  /* every box where it is after a plain re-render with motion off (1 px) */
  const geo=()=>{const m=main.getBoundingClientRect();return tracked().map(e=>{const r=e.getBoundingClientRect();return{e:nm(e),v:[r.left-m.left,r.top-m.top,r.width,r.height]}})};
  const rest=geo();
  const S=OA.settings||(OA.settings={}),had="motion" in S,was=S.motion;S.motion="off";const stOld=sc.scrollTop;try{render()}finally{if(had)S.motion=was;else delete S.motion}sc.scrollTop=stOld;
  const plain=geo();{const base=inlNow();for(const x of base){const i=left.inline.indexOf(x);if(i>=0)left.inline.splice(i,1)}}let diff=0,dEl=null;if(plain.length!==rest.length){diff=999;dEl="count "+rest.length+" vs "+plain.length}
  else rest.forEach((g,i)=>{const d=Math.max(...g.v.map((v,k)=>Math.abs(v-plain[i].v[k])));if(d>diff){diff=d;dEl=g.e+" "+JSON.stringify(g.v.map(Math.round))+" vs "+JSON.stringify(plain[i].v.map(Math.round))}});
  R.rectDiff=Math.round(diff*10)/10;R.rectDiffEl=diff>1?dEl:null;R.left=left;R.errors=errs.slice(e0);
  R.leftClean=!left.old&&!left.win&&!left.shells&&!left.rims&&!left.rimLayers&&!left.leaving&&!left.ghosts&&!left.ddshape&&!left.veil&&!left.classes.length&&!left.running&&!left.docRunning.length&&!left.mainAnims&&!left.inline.length&&!left.inlineOutside.length;
  R.outsideCol=Math.round(R.outsideCol);R.xMove=Math.round(R.xMove*10)/10;R.shellTooBig=Math.round(R.shellTooBig);R.shellOutsideBoth=Math.round(R.shellOutsideBoth);
  R.okButXMean=R.leftClean&&R.rectDiff<=1&&!R.twoShellsOneBox&&!R.twoTitles&&!R.restEarly&&R.shellTooBig<=1&&R.shellOutsideBoth<=1&&R.outsideCol<=1&&R.xMove<=41&&R.travelMax<=41&&!(R.labelOff>1)&&!R.errors.length;
  R.ok=R.okButXMean&&R.xMean<=4;return R}
 /* eighteenth pass: a run that fails only on the mean sideways move, and only in the two frames after a gap of 50 ms or
    more (a stall: timers that queued up during it run between two frames), is measured once
    more; both attempts are kept (res.retried) and the second decides. A real pile-up shows in calm frames too
    (xMeanCalm), and is never re-measured */
 async function runOne(name,act,o){let R=await runOnce(name,act,Object.assign({},o||{}));
  if(!R.ok&&R.okButXMean&&R.stallFrames&&!((R.xMeanCalm||0)>4)){const R1=R;R=await runOnce(name,act,Object.assign({},o||{}));R.retried=true;
   R.firstAttempt={xMean:R1.xMean,xMeanCalm:R1.xMeanCalm||0,stallFrames:R1.stallFrames,fails:R1.fails.slice(0,3)};
   (res.retried||(res.retried=[])).push(name+": xMean "+R1.xMean+" in a stalled frame (calm frames "+(R1.xMeanCalm||0)+"), again "+R.xMean+(R.ok?" ok":" failed"))}
  res.runs.push(R);return R}
 const A=opt.views||["Today","Overview","Characters","Overview","Today","Timeline","Overview"];
 const startAt=async v=>{go(v);await waitLoad();await sleep(700)};
 const fast=async(R,n)=>{for(let i=0;i<n;i++){const v=A[i%A.length];R.tabs.push(v);go(v);await sleep(30+Math.round(rnd()*230))}};
 const interrupt=async(R,from,to,ts)=>{for(const t of ts){await startAt(from);go(to);await sleep(t);go(from);await sleep(80);await waitLoad();await sleep(650)}};
 const reRender=async(R,ts)=>{for(const t of ts){await startAt("Today");go("Overview");await sleep(t);render();await sleep(t%3===0?40:10);render();await waitLoad();await sleep(650)}};
 try{
  await startAt("Today");BASE0=[...document.querySelectorAll("body *")].filter(e=>!main.contains(e)&&e.style&&(e.style.transform||e.style.translate||e.style.scale||e.style.clipPath||e.style.opacity)&&!e.closest("#oa-old,#oa-win,#oa-under,#oa-shapes,#oa-flat,.oa-rims")).map(e=>nm(e)+" {"+e.getAttribute("style").slice(0,60)+"}");
  if(opt.quick){await startAt("Today");await runOne("interrupted Today>Overview",R=>interrupt(R,"Today","Overview",[0,60,200]),{})}
  for(const stall of opt.quick||opt.only?[]:[false,true]){const tag=stall?" (stalled)":"";
   await runOne("fast changes"+tag,R=>fast(R,stall?12:16),{stall});await startAt("Today");
   await runOne("interrupted Today>Overview"+tag,R=>interrupt(R,"Today","Overview",stall?[0,60,140,260,400]:[0,30,60,90,120,160,200,250,300,360,420]),{stall});
   await runOne("interrupted Overview>Today"+tag,R=>interrupt(R,"Overview","Today",stall?[20,100,220,340]:[10,50,100,150,200,280,380]),{stall});
   await runOne("re-render mid-change"+tag,R=>reRender(R,[20,70,150,260,380]),{stall});
   await runOne("scrolled"+tag,async R=>{for(const[a,b]of[["Overview","Today"],["Today","Overview"],["Overview","Characters"]]){await startAt(a);sc.scrollTop=Math.min(260,sc.scrollHeight);await sleep(120);go(b);await sleep(150);go(a);await sleep(500);await waitLoad();await sleep(500)}sc.scrollTop=0},{stall})}
  /* the page scrolled a few px sideways when a change starts (sixth pass, 2026-12-19): the change clips #main sideways
     (xclip), which clamps that scroll to 0 at the next layout. A change that read the scroll before that clamp drew
     every shell 3-4 px off its boxes; the full self-test met it after other tests left the page so, the narrow run never
     did. Here a selftest-only rule makes #main 8 px too wide (clipped like any overflow while a change runs) */
  if(!opt.quick){const R=await runOne("scrolled sideways",async R=>{const st=document.createElement("style");st.textContent="#main::after{content:'';display:block;width:calc(100vw + 8px);height:1px;margin-top:-1px}";
   document.head.appendChild(st);R.sideStart=0;
   try{for(const[a,b]of[["Today","Overview"],["Overview","Today"],["Overview","Characters"],["Characters","Today"]]){await startAt(a);sc.scrollLeft=3;await sleep(30);R.sideStart=Math.max(R.sideStart,sc.scrollLeft);go(b);await sleep(520);await waitLoad();await sleep(300)}}
   finally{st.remove();sc.scrollLeft=0}},{});
   if(!(R.sideStart>=2)){R.ok=false;R.fails.push({k:"sideNotScrolled",at:R.sideStart})}}
  if(opt.refresh!==false&&!opt.quick&&!opt.only)await runOne("data refresh mid-change",async R=>{for(const t of[40,160,300]){await startAt("Today");go("Overview");await sleep(t);document.getElementById("refresh").click();await sleep(900);await waitLoad()}})}
 catch(e){errs.push("pileup: "+e.message)}

 const titleRun=async(name,seq)=>{const T={name,frames:0,cover:0,twoOpen:0,clone:0,pop:0,maxStep:0,span:0,first:0,fails:[]},pt=document.getElementById("pageTitle"),rf=document.getElementById("refresh");
  const tf=(k,v)=>{if(T.fails.length<8)T.fails.push(Object.assign({k,f:T.frames},v))};
  const textRight=el=>{const rg=document.createRange();rg.selectNodeContents(el);const q=rg.getBoundingClientRect();return q.width?q.right:-1e9};
  const winRect=e=>{const r=e.getBoundingClientRect();let l=r.left,t=r.top,R=r.right,B=r.bottom;for(let p=e.parentElement;p;p=p.parentElement){if(!p.classList.contains("oa-win")&&!p.classList.contains("oa-winb"))continue;const q=p.getBoundingClientRect();l=Math.max(l,q.left);t=Math.max(t,q.top);R=Math.min(R,q.right);B=Math.min(B,q.bottom)}return{l,t,R,B,f:r.width*r.height?Math.max(0,R-l)*Math.max(0,B-t)/(r.width*r.height):0}};
  const shown=el=>{const cs=getComputedStyle(el);return cs.visibility!=="hidden"&&+cs.opacity>.02&&ins(el,el.getBoundingClientRect())>.02};
  const names=new Set(OA.views().map(v=>v.name).concat(["All novels"]));
  const visRight=()=>{let x=-1e9;const p=pt.getBoundingClientRect();if(p.width&&shown(pt))x=Math.max(x,Math.min(textRight(pt),p.right));
   for(const g of document.querySelectorAll(".oa-tclone")){const v=winRect(g);if(v.f<=.02)continue;x=Math.max(x,Math.min(textRight(g),v.R))}return x};
  const x0=rf.getBoundingClientRect().left;let done=false,prev=null,lastAnim=null,quiet=0;const xs=[];
  /* straight to the view (a group's tab button would pass through its first tab, e.g. the full-bleed Graph with no title) */
  (async()=>{for(const[v,ms]of seq){OA.go(v);await sleep(ms)}await waitLoad();done=true})();
  const t0=performance.now();
  while(performance.now()-t0<5000){await new Promise(r=>requestAnimationFrame(r));T.frames++;const b=rf.getBoundingClientRect(),p=pt.getBoundingClientRect(),anim=pt.getAnimations().length>0||!!document.querySelector(".oa-tghost,.oa-tclone");
   xs.push(b.left);if(b.width){const vr=visRight();if(b.left<vr-1){T.cover++;tf("cover",{btn:Math.round(b.left),text:Math.round(vr)})}}
   let open=0;for(const t of[pt,...document.querySelectorAll(".oa-tclone")]){const r=t.getBoundingClientRect();if(r.width&&(t===pt?shown(pt)&&+getComputedStyle(t).opacity>.5&&ins(t,r)>.5:winRect(t).f>.5))open++}
   if(open>1){T.twoOpen++;tf("twoOpen",{n:open})}
   for(const e of document.querySelectorAll(".oa-leaving"))if(!e.closest(".titlerow")&&names.has(e.textContent.trim())){T.clone++;tf("clone",{text:e.textContent.trim()})}
   if(prev&&prev.anim&&!anim){const d=Math.max(Math.abs(prev.b.left-b.left),Math.abs(prev.p.width-p.width),Math.abs(prev.p.left-p.left));if(d>1){T.pop++;tf("pop",{by:Math.round(d*10)/10})}}
   prev={anim,b,p};if(anim)lastAnim=b.left;if(done&&!anim&&!M_running()){if(++quiet>6)break}else quiet=0}
  const x1=rf.getBoundingClientRect().left;T.span=Math.round((Math.max(x0,...xs)-Math.min(x0,...xs))*10)/10;
  for(let i=0;i<xs.length;i++){const st=Math.abs(xs[i]-(i?xs[i-1]:x0));if(st>T.maxStep)T.maxStep=Math.round(st*10)/10}
  T.first=Math.round(Math.abs((xs[0]??x0)-x0)*10)/10;T.last=lastAnim==null?0:Math.round(Math.abs(lastAnim-x1)*10)/10;T.trip=Math.round(Math.abs(x1-x0)*10)/10;
  T.ok=T.frames>5&&!T.cover&&!T.twoOpen&&!T.clone&&!T.pop&&T.first<=1&&T.maxStep<=Math.max(2,T.span/4+1);await sleep(300);return T};
 const M_running=()=>{try{return MO.running()>0}catch(e){return false}};
 if(opt.only)res.title={ok:true,skipped:true};else try{const vs=OA.views().map(v=>v.name).filter(n=>!/^Selftest|Graph/.test(n)),long=vs.slice().sort((a,b)=>b.length-a.length)[0],tr=[];
  const has=n=>vs.includes(n)||n==="All novels";
  await startAt("Today");
  for(const[a,b]of[["Today","Overview"],["Overview","Today"],["Today","All novels"],["All novels","Overview"],["Overview",long]]){if(!has(a)||!has(b))continue;await startAt(a);tr.push(await titleRun(a+" > "+b,[[b,0]]))}
  await startAt("Today");tr.push(await titleRun("fast double Today > Overview > "+long,[["Overview",120],[long,0]]));
  await startAt(long);tr.push(await titleRun("fast double "+long+" > Today > All novels",[["Today",90],["All novels",0]]));
  res.title={runs:tr,ok:tr.length>=6&&tr.every(t=>t.ok)}}
 catch(e){errs.push("title: "+e.message);res.title={ok:false,why:String(e)}}
 window.removeEventListener("error",onErr);
 const mx=k=>Math.max(0,...res.runs.map(r=>+r[k]||0));
 res.summary={maxShells:mx("maxShells"),maxRims:mx("maxRims"),maxLeaving:mx("maxLeaving"),outsideCol:mx("outsideCol"),xMove:mx("xMove"),xMean:mx("xMean"),travelMax:mx("travelMax"),shellTooBig:mx("shellTooBig"),shellOutsideBoth:mx("shellOutsideBoth"),
  twoShellsOneBox:mx("twoShellsOneBox"),twoTitles:mx("twoTitles"),restEarly:mx("restEarly"),rectDiff:mx("rectDiff"),labelOff:mx("labelOff"),labelCopies:res.runs.reduce((a,r)=>a+(r.labelCopies||0),0),notClean:res.runs.filter(r=>!r.leftClean).map(r=>r.name),bad:res.runs.filter(r=>!r.ok).map(r=>r.name)};
 res.errors=errs;res.ok=res.runs.length>=(opt.only?1:opt.quick?1:opt.refresh===false?10:11)&&res.runs.every(r=>r.ok)&&!!(res.title&&res.title.ok)&&!errs.length;return res}"""

_COHERE_JS = r"""window.__cohere=async(opt)=>{opt=opt||{};window.__hvN=window.__hvN||0;
 const sleep=ms=>new Promise(r=>setTimeout(r,ms)),raf=()=>new Promise(r=>requestAnimationFrame(r)),main=document.getElementById("main"),MO=OA.motion,errs=[],out={changes:[]};
 const go=n=>{const g=OA.groupOf(n);const gb=document.querySelector(`#tabs button[data-g="${CSS.escape(g)}"]`);if(gb&&OA.groupOf(OA.tab())!==g)gb.click();
  if(OA.tab()===n)return;const b=document.querySelector(`#subtabs button[data-t="${CSS.escape(n)}"]`);if(b)b.click();else OA.go(n)};
 const waitLoad=async()=>{for(let i=0;i<120&&OA.loading();i++)await sleep(50)};
 const startAt=async v=>{go(v);await waitLoad();await sleep(800)};
 const LY="#oa-shapes>div:not(.oa-win),#oa-flat>div";
 const shellBox=sh=>{const c=sh.children;if(c.length<9)return null;const tl=c[5].getBoundingClientRect(),br=c[8].getBoundingClientRect(),z=(sh._E||0)+(sh._R||2);if(tl.width<.01||!z)return null;
  const k=tl.width/z;return{l:tl.left+(sh._E||0)*k,t:tl.top+(sh._E||0)*k,r:br.left+(sh._R||2)*k,b:br.top+(sh._R||2)*k}};
 const comps=bs=>{const p=bs.map((_,i)=>i),f=i=>p[i]===i?i:(p[i]=f(p[i]));for(let i=0;i<bs.length;i++)for(let j=i+1;j<bs.length;j++){const a=bs[i],b=bs[j];
   if(a.l<=b.r+1&&b.l<=a.r+1&&a.t<=b.b+1&&b.t<=a.b+1||a.g!=null&&a.g===b.g)p[f(i)]=f(j)}return new Set(bs.map((_,i)=>f(i))).size};
 /* fourteenth pass: shapes of one group (the same _grp: a row dividing or merging along its seams) are one grouped shape;
    the full self-test's own "Selftest view" (one card in Stats) is never taken for the Stats screen */
 const views=OA.views().map(v=>v.name),pick=g=>{try{return OA.leaves(g).find(n=>views.includes(n)&&n!=="Graph"&&!/^Selftest/.test(n))}catch(e){return null}};
 const stats=pick("Stats")||"Overview",story=views.includes("Characters")?"Characters":pick("Story")||"Today";
 async function change(name,from,to,o){o=o||{};await startAt(from);const D=(MO.tokens().warp||440);
  const C={name,from,to,stepOld:0,appearMax:0,appearEl:null,frames:0,shellsMax:0,shapesMax:0,shapesMax23:0,ownRim:0,stepMax:0,stepEl:null,jumpMax:0,jumpRatio:0,lastDiff:0,lastEl:null,dts:[]};
  const before=new Set(document.getAnimations()),tr=[],cur=new Map(),seenA=new Map();let seedA=false,fromOld=false,on=true,prevT=0,prevB=[],tStart=0;

  const hv={h:0,v:0,prev:new Map(),pairs:new Map(),fr:[],sideMs:0,sideN:0,ts:0};
  /* where a shell is drawn now, from its samples and its run's progress (zero-size shapes too) */
  const sBox=sh=>{const S=sh._S,a=sh.children[0]&&sh.children[0].getAnimations()[0];if(!S||!S.length||!a)return null;const p=a.effect.getComputedTiming().progress;if(p==null)return null;
   let q=S[S.length-1];for(let i=1;i<S.length;i++)if(S[i].t>=p){const x=S[i-1],y=S[i],f=(p-x.t)/Math.max(1e-6,y.t-x.t),l=(u,v)=>u+(v-u)*f;q={left:l(x.left,y.left),top:l(x.top,y.top),width:l(x.width,y.width),height:l(x.height,y.height)};break}
   const sc=sh._scroll,dx=sc?sh._sx-sc.scrollLeft:0,dy=sc?sh._sy-sc.scrollTop:0;return{l:q.left+dx,t:q.top+dy,r:q.left+dx+q.width,b:q.top+dy+q.height}};
  let prevA=[...main.querySelectorAll(".card,.lcard,.kpi,section,.tcard,.hit,table")].map(e=>e.getBoundingClientRect()).filter(r=>r.width>0&&r.height>0&&r.bottom>0&&r.top<innerHeight).map(r=>({l:r.left,t:r.top,r:r.right,b:r.bottom}));
  const tick=ts=>{if(!on)return;C.frames++;if(!tStart)tStart=ts;if(prevT)C.dts.push([+(ts-prevT).toFixed(1),ts-tStart]);prevT=ts;
   const shs=[...document.querySelectorAll(LY)],bs=[];C.shellsMax=Math.max(C.shellsMax,shs.length);
   {const L=[],now=new Map();for(const sh of shs){const b=sBox(sh);if(!b)continue;const k=(sh._hvId||(sh._hvId=++window.__hvN))+":"+sh._gen;now.set(k,b);const p=hv.prev.get(k);
     if(p){hv.h+=Math.abs(b.l-p.l)+Math.abs(b.r-p.r);hv.v+=Math.abs(b.t-p.t)+Math.abs(b.b-p.b)}if(b.b-b.t>4&&b.r-b.l>4)L.push([k,b])}
    hv.prev=now;const act=[];
    for(const[ka,a]of L)for(const[kc,c]of L){if(ka===kc||a.l>c.l||(a.l===c.l&&ka>kc))continue;const vo=Math.min(a.b,c.b)-Math.max(a.t,c.t);if(vo<.5*Math.min(a.b-a.t,c.b-c.t))continue;
     const gap=c.l-a.r;if(gap<-1||gap>64)continue;const pk=ka+"|"+kc,g=Math.max(0,gap),P=hv.pairs.get(pk);
     if(P){if(g>.5&&Math.abs(g-P.g)>.05)act.push(P);P.g=g;P.min=Math.min(P.min,g);P.max=Math.max(P.max,g)}else hv.pairs.set(pk,{g,min:g,max:g,at:Math.round(ts-tStart),b:[a.l,a.t,a.r,a.b,c.l,c.t,c.r,c.b].map(Math.round)})}
    /* a seam counts once the whole run is known: only one that opens or closes by 4 px or more (seen after the run) */
    const dt=hv.ts?ts-hv.ts:0;hv.ts=ts;if(act.length&&ts-tStart<=D+20)hv.fr.push([dt,act])}
   const A=[];for(const sh of shs){const b=sBox(sh);if(!b)continue;A.push(b);if(seenA.get(sh)===sh._gen)continue;seenA.set(sh,sh._gen);
    /* design point 6: a shape that first shows starts at (within 40 px of) a shape drawn in the frame before (the old
       screen's boxes at the first frame), never on its own far from everything */
    if(!seedA){seedA=true;fromOld=true;const lp=MO.lastPlan();if(lp&&lp.oldR&&lp.oldR.length)prevA=lp.oldR.map(r=>({l:r.left,t:r.top,r:r.left+r.width,b:r.top+r.height}))}
    if(prevA.length){let m=1e9;for(const q of prevA){const dx=Math.max(0,q.l-b.r,b.l-q.r),dy=Math.max(0,q.t-b.b,b.t-q.b);m=Math.min(m,Math.hypot(dx,dy))}
     /* against the old screen (nothing drawn as a shape yet) the old box closes up to TRAVEL towards it while the new one
        opens up to TRAVEL out of its own edge, so they meet within 2 x TRAVEL; against drawn shapes: within TRAVEL */
     const k=fromOld?"appear0":"appear";if(m>(C[k+"Max"]||0)){C[k+"Max"]=+m.toFixed(1);C[k+"El"]={cls:sh.className,at:Math.round(ts-tStart),b:[b.l,b.t,b.r,b.b].map(Math.round)}}}}
   fromOld=false;
   prevA=A.length?A:prevA;
   const nb=[];for(const sh of shs){const b=shellBox(sh);if(!b)continue;b.g=sh._grp;bs.push(b);let e=cur.get(sh);if(!e||e.gen!==sh._gen){e={gen:sh._gen,S:sh._S,fr:[],ts:[],end:(sh._t0||0)+(sh._dur||0),cls:sh.className,rim:!!(sh._lk&&!sh._lk.solo&&((sh._lk.sh||[]).length||sh._lk.bw))}/* a solo shell (eighth pass) draws its rim on the layer's levels, under every fill: not a rim of its own */;cur.set(sh,e);tr.push(e)}if(!e.fr.length)nb.push([b,e]);e.fr.push(b);e.ts.push(ts)}

   if(bs.length){const n=comps(bs);C.shapesMax=Math.max(C.shapesMax,n);if(ts-tStart<D*2/3)C.shapesMax23=Math.max(C.shapesMax23,n);if(ts-tStart>=D/3&&ts-tStart<=D*2/3)C.shapesMid=Math.max(C.shapesMid||0,n)}
   if(prevB.length)for(const b of bs){if(b.r-b.l<4||b.b-b.t<4)continue;let m=1e9;for(const q of prevB)m=Math.min(m,Math.max(Math.abs(b.l-q.l),Math.abs(b.t-q.t),Math.abs(b.r-q.r),Math.abs(b.b-q.b)));if(m<1e9&&m>C.jumpMax)C.jumpMax=m}
   for(const u of document.querySelectorAll("#oa-under>div")){C.underMax=Math.max(C.underMax||0,1);if(!u._front||!u._front.isConnected)C.orphanUnder=(C.orphanUnder||0)+1}
   prevB=bs;requestAnimationFrame(tick)};
  /* design point 5: at the first animated frame the old content still shows where its shape still is (each old piece
     laid again in #oa-old, at most half of it cut away at its first keyframe, its run just started) */
  const oldProbe=()=>{const ol=document.getElementById("oa-old");if(ol&&ol._hold&&ol.children.length)return{pieces:1,held:true,minShown:1,progress:0};
   /* old windows live in #oa-old, or among the shapes in #oa-shapes (solo surface, seventeenth pass) */
   const els=[...(ol?ol.querySelectorAll("*"):[]),...document.querySelectorAll("#oa-shapes>.oa-win *")].filter(e=>e.style.visibility==="visible"&&e._oaShape0);let min=1,pmax=0,worst=null;
   for(const e of els){const a=e._oaWinA&&e._oaWinA.getAnimations()[0];if(!a){min=0;worst=String(e.className).slice(0,30)+" no run";continue}pmax=Math.max(pmax,a.effect.getComputedTiming().progress||0);
    const r=e._oaBase,w=e._oaWin0;if(!r||!w||!r.width||!r.height)continue;
    /* shown: the part of the piece its window's first frame leaves visible, against the part its shape covers then */
    const s0=e._oaShape0,ix=(a0,a1,b0,b1)=>Math.max(0,Math.min(a1,b1)-Math.max(a0,b0));
    const vis=ix(Math.max(r.left,w.l),Math.min(r.left+r.width,w.r),s0.left,s0.left+s0.width)*ix(Math.max(r.top,w.T),Math.min(r.top+r.height,w.B),s0.top,s0.top+s0.height),
     want=ix(r.left,r.left+r.width,s0.left,s0.left+s0.width)*ix(r.top,r.top+r.height,s0.top,s0.top+s0.height);if(want<1)continue;
    const q=vis/want;if(q<min){min=q;worst=String(e.className).slice(0,30)}}
   return{pieces:els.length,minShown:+min.toFixed(2),progress:+pmax.toFixed(3),worst}};
  window.__oaHandProbe=[];requestAnimationFrame(tick);go(to);if(o.cut!=null){await sleep(o.cut);go(from)}await raf();if(o.cut==null)C.oldAt0=oldProbe();await raf();
  /* motion only: a CSS colour transition (a tab's background) is not a moving shape; counted apart */
  const an0=document.getAnimations().filter(a=>!before.has(a)&&a.effect&&a.effect.getTiming().iterations!==Infinity),colour=a=>a.transitionProperty&&/color|background|border|shadow|fill|stroke/.test(a.transitionProperty);
  const an=an0.filter(a=>!colour(a));C.colourTransitions=an0.length-an.length;
  C.odd=an.filter(a=>a.effect.getTiming().easing!==an[0].effect.getTiming().easing||Math.round(a.effect.getTiming().duration)!==D).slice(0,6).map(a=>{const t=a.effect.target;return(t?(t.id||t.className||t.tagName):"?").toString().slice(0,40)+" "+a.effect.getTiming().easing.slice(0,24)+" "+Math.round(a.effect.getTiming().duration)+" "+(a.transitionProperty||a.animationName||"")});
  await Promise.race([Promise.all(an.map(a=>a.ready.catch(()=>0))),sleep(300)]);
  const st=an.map(a=>a.startTime).filter(x=>x!=null).map(Number);C.anims=an.length;C.startSpread=st.length?Math.round(Math.max(...st)-Math.min(...st)):null;
  C.starts=new Set(st.map(x=>Math.round(x))).size;
  const ez=new Set(),kz=new Set(),du=new Set();let baked=0;for(const a of an){const t=a.effect.getTiming();ez.add(t.easing);du.add(Math.round(+t.duration));
   const kf=a.effect.getKeyframes();if(kf.length>3)baked++;for(const k of kf)if(k.easing&&k.easing!=="linear")kz.add(k.easing)}
  C.easings=[...ez];C.kfEasings=[...kz];C.durations=[...du].sort((a,b)=>a-b);C.baked=baked;
  await waitLoad();await sleep(D+500);on=false;
  /* thirteenth pass: a joined group's union shell hands over to its tiles; at that frame every outer corner of the union
     lies within 1 px of a tile's corner (handOver: the worst, px; hands: how many hand-overs ran) */
  {const hp=window.__oaHandProbe||[];window.__oaHandProbe=null;C.hands=hp.length;C.handOver=hp.length?Math.max(...hp.map(x=>x.max)):0;C.handAt=hp.map(x=>x.progress);C.handTiles=hp.map(x=>x.tiles+"/"+x.of)}
  try{const lp=MO.lastPlan()||{};const k={};for(const a of lp.acts||[])k[a]=(k[a]||0)+1;C.plan={acts:k,squeeze:lp.squeeze,merge:lp.merge,open:lp.open,text:lp.text,groups:lp.groups,leaving:lp.leaving,unions:lp.unions};C.sideways=lp.sideways||0;C.widthMax=Math.round(lp.widthMax||0);C.meanShift=lp.meanShift||0}catch(e){}
  for(const e of tr){if(e.rim)C.ownRim++;const S=e.S;if(!S||S.length<2||e.fr.length<2)continue;const a=S[0],z=S[S.length-1];
   const ed=[["l",a.left,z.left],["t",a.top,z.top],["r",a.left+a.width,z.left+z.width],["b",a.top+a.height,z.top+z.height]];
   /* a jump: an edge step bigger than 1/8 of its trip in one 60 Hz frame. A frame that took longer may move that much
      more (the step is scaled by 16.7 ms / its time); slow frames themselves are counted in frameMs and animMs.
      One pixel of each step is measuring tolerance (slice boxes land on whole pixels). stepOld: the first pass's rule (steps up to 3 px and frames over 20 ms
      not counted), for comparison */
   for(const[k,s0,s1]of ed){const trip=Math.abs(s1-s0);for(let i=1;i<e.fr.length;i++){const dt=e.ts[i]-e.ts[i-1],st=Math.abs(e.fr[i][k]-e.fr[i-1][k]),r=Math.max(0,st-1)/Math.max(trip,1)*Math.min(1,16.7/Math.max(dt,1)),ro=st<=3||dt>20?0:st/Math.max(trip,1);
     if(ro>C.stepOld)C.stepOld=+ro.toFixed(3);if(r>C.stepMax){C.stepMax=+r.toFixed(3);C.stepEl={k,step:+st.toFixed(1),trip:+trip.toFixed(1),dt:+dt.toFixed(1),cls:e.cls}}}
    const ld=Math.abs(e.fr[e.fr.length-1][k]-s1);if(e.cls.indexOf("oa-sq")<0&&e.ts[e.ts.length-1]>=e.end-25&&ld>C.lastDiff){C.lastDiff=+ld.toFixed(2);C.lastEl={k,cls:e.cls}}}}
  const d=C.dts.map(x=>x[0]).sort((a,b)=>a-b);C.frameMs={n:d.length,p50:d[Math.floor(d.length/2)]||0,p95:d[Math.floor(d.length*.95)]||0,max:d[d.length-1]||0,over20:d.filter(x=>x>20).length};
  /* the frames while shapes move (after the first, which holds the render itself, up to the end of the run) */
  {const a=C.dts.filter(x=>x[1]>x[0]+1&&x[1]<=D+17).map(x=>x[0]);C.animMs={n:a.length,over20:a.filter(x=>x>20).length,max:a.length?Math.max(...a):0}}delete C.dts;
  C.tracked=tr.length;const cut=o.cut!=null;
  /* the two axes (fourteenth pass): side = boxes of the old and the new screen that have a box beside them (rows
     overlapping by half the smaller height, not overlapping sideways), share = left/right edge movement over all edge
     movement, sideShare = the part of the duration a sideways merge or split is on screen, gapMax = the largest seam
     that opened or closed (px). The gate holds wherever either screen has two boxes side by side */
  {const lp=MO.lastPlan()||{},sb=rs=>{const q=(rs||[]).filter(r=>r.height>4&&r.width>4&&r.top<innerHeight);return q.filter(a=>q.some(b=>b!==a&&(b.left>=a.left+a.width-1||a.left>=b.left+b.width-1)&&Math.min(a.top+a.height,b.top+b.height)-Math.max(a.top,b.top)>=.5*Math.min(a.height,b.height))).length};
   let amp=0;for(const P of hv.pairs.values())if(P.max>.5)amp=Math.max(amp,P.max-P.min);
   for(const[dt,ps]of hv.fr){const q=ps.filter(P=>P.max-P.min>=4);for(const P of q)P.ms=(P.ms||0)+dt;if(q.length){hv.sideMs+=dt;hv.sideN=Math.max(hv.sideN,q.length)}}
   C.axes={h:Math.round(hv.h),v:Math.round(hv.v),share:+(hv.h/Math.max(1,hv.h+hv.v)).toFixed(3),sideShare:+(hv.sideMs/D).toFixed(3),sideN:hv.sideN,gapMax:+amp.toFixed(1),oldSide:sb(lp.oldR),newSide:sb(lp.newR),groups:[lp.og,lp.ng],seams:[...hv.pairs.values()].filter(P=>P.max-P.min>=4).sort((x,y)=>(y.ms||0)-(x.ms||0)).slice(0,6).map(P=>[Math.round(P.ms||0),+P.min.toFixed(1),+P.max.toFixed(1),P.at,P.b])};
   C.axes.applies=!cut&&Math.max(C.axes.oldSide,C.axes.newSide)>=2}
  /* the design's checks: one start frame, one curve, one duration; at most 8 shapes until the last third; no shape with
     its own rim or shadow; the last frame at rest (1 px); both axes (bothAxes, above). The old jump rule (an edge step
     over 1/8 of its trip) is gone since the fourteenth pass: stepMax is still measured, and the hand-over is checked
     by __handover (last drawn frame against the first rest frame, text included), which the full self-test runs */
  C.checks={oneStart:C.startSpread==null||C.startSpread<=17,oneCurve:C.easings.length<=1&&!C.kfEasings.length,oneDuration:C.durations.length<=1,
   fewShapes:(C.shapesMid||0)<=8,seamless:C.handOver<=1,noOwnRim:!C.ownRim,underJoined:!C.orphanUnder,bothAxes:!C.axes.applies||C.axes.share>=.3&&C.axes.sideShare>=1/3,atRest:cut||C.lastDiff<=1,nearDrawn:(C.appearMax||0)<=41,oldShown:cut||!C.oldAt0||!Object.keys((C.plan||{}).acts||{}).some(k=>!/^enter/.test(k))||C.oldAt0.pieces>0&&C.oldAt0.minShown>=.5&&C.oldAt0.progress<=.2};
  C.ok=Object.values(C.checks).every(Boolean);out.changes.push(C);return C}
 /* fourteenth pass: every screen the user names (Today, Overview, Characters, Readers, All novels, a Stats view) and two
    second-row changes (a leaf to its neighbour in the same group) */
 const leaves=g=>{try{return OA.leaves(g).filter(n=>views.includes(n)&&n!=="Graph"&&!/^Selftest/.test(n))}catch(e){return[]}},st2=leaves(OA.groupOf(stats)).find(n=>n!==stats),sy2=leaves(OA.groupOf(story)).find(n=>n!==story);
 try{const seq=(opt.seq||[["Today","Overview"],["Overview",story],[story,"Readers"],["Readers","Today"],["Today","All novels"],["All novels","Overview"],["Overview",stats],[stats,story],[stats,st2],[story,sy2],["Overview","Today"]]).filter(([a,b])=>a&&b&&views.includes(a)&&views.includes(b));
  for(const[a,b]of seq)if(a!==b)await change(a+" > "+b,a,b);
  if(!opt.noCut)for(const t of opt.cuts||[60,160,280])await change("cut at "+t+" ms: Today > Overview > Today","Today","Overview",{cut:t})}
 catch(e){errs.push(String(e&&e.stack||e))}
 /* openings (review finding 6, twelfth pass): a dialog with its dim, a dropdown menu and the explore suggestions each
    start on one clock: every run they start has the one duration and one curve (the dim's 280 ms against the panel's
    440 ms, menus at 360 ms and a staged suggestions bar on three curves were the old state) */
 if(!opt.noOpen)try{const D=(MO.tokens().warp||440),nz=s=>String(s||"").replace(/\s+/g,"").replace(/(^|[,(])0\./g,"$1.");
  const opening=async(name,open,close)=>{const before=new Set(document.getAnimations());await open();await raf();await raf();
   const an=document.getAnimations().filter(a=>!before.has(a)&&a.effect&&a.effect.getTiming().iterations!==Infinity&&!(a.transitionProperty&&/color|background|border|shadow|fill|stroke/.test(a.transitionProperty)));
   const ez=new Set(),du=new Set(),kz=new Set(),who=[];for(const a of an){const t=a.effect.getTiming(),ks=new Set(a.effect.getKeyframes().slice(0,-1).map(k=>nz(k.easing||"linear")));
    /* a CSS animation carries its curve on its keyframes (animation-timing-function): one curve there is the run's curve */
    let e=nz(t.easing);if(e==="linear"&&a.animationName&&ks.size===1)e=[...ks][0];else for(const k of ks)if(k!=="linear")kz.add(k);ez.add(e);du.add(Math.round(+t.duration));const g=a.effect.target;who.push(((g&&(g.id||g.className))||"?").toString().slice(0,24)+" "+e.slice(0,26)+" "+Math.round(+t.duration))}
   await sleep(D+150);try{await close()}catch(e){}await sleep(D+150);
   const O={name,anims:an.length,easings:[...ez],kfEasings:[...kz],durations:[...du].sort((a,b)=>a-b),who:who.slice(0,8)};
   O.ok=an.length>0&&du.size===1&&du.has(D)&&ez.size===1&&kz.size===0;return O};
  await startAt("Overview");const op=out.openings=[];
  op.push(await opening("dialog with its dim",()=>{const m=document.createElement("div");m.className="oamodal";m.id="oa-st-modal";m.innerHTML='<div class="oampanel"><h3>Selftest</h3><p>One clock.</p></div>';document.body.appendChild(m)},
   ()=>{const m=document.getElementById("oa-st-modal");if(m)m.remove()}));
  const sel=document.getElementById("book");
  op.push(await opening("dropdown menu",()=>{ddOpen(sel)},()=>{ddClose()}));
  const qi=document.getElementById("q");
  op.push(await opening("explore suggestions",()=>{qi.value="a";suggest()},()=>{qi.value="";hideSugs()}));
  out.openingsOk=op.every(o=>o.ok);if(!out.openingsOk)out.badOpenings=op.filter(o=>!o.ok).map(o=>o.name)}catch(e){errs.push("openings: "+String(e&&e.stack||e))}
 const cs=out.changes,mx=k=>Math.max(0,...cs.map(c=>+c[k]||0));
 out.summary={stepOld:mx("stepOld"),stepEl:(cs.slice().sort((x,y)=>y.stepMax-x.stepMax)[0]||{}).stepEl,appearMax:mx("appearMax"),appear0Max:mx("appear0Max"),appearEl:(cs.slice().sort((x,y)=>y.appearMax-x.appearMax)[0]||{}).appearEl,shapesMid:mx("shapesMid"),shellsMax:mx("shellsMax"),shapesMax:mx("shapesMax"),shapesMax23:mx("shapesMax23"),ownRim:mx("ownRim"),stepMax:mx("stepMax"),jumpMax:+mx("jumpMax").toFixed(1),lastDiff:mx("lastDiff"),
  startSpread:mx("startSpread"),easings:[...new Set(cs.flatMap(c=>c.easings))],kfEasings:[...new Set(cs.flatMap(c=>c.kfEasings))],durations:[...new Set(cs.flatMap(c=>c.durations))].sort((a,b)=>a-b),
  animFrames:cs.reduce((a,c)=>a+c.animMs.n,0),animOver20:cs.reduce((a,c)=>a+c.animMs.over20,0),animMax:Math.max(0,...cs.map(c=>c.animMs.max)),
  frameP95:mx("frameP95"),over20:cs.reduce((a,c)=>a+c.frameMs.over20,0),frameMax:Math.max(0,...cs.map(c=>c.frameMs.max)),frameP95:Math.max(0,...cs.map(c=>c.frameMs.p95))};
 /* the widest width change and the sideways merge count, kept as numbers (they were the gate before the fourteenth pass) */
 out.summary.widthMax=mx("widthMax");out.summary.sideways=cs.reduce((a,c)=>a+(c.sideways||0),0);out.summary.meanShiftMax=Math.max(0,...cs.map(c=>Math.abs(c.meanShift||0)));
 /* fourteenth pass: per change, not per run (the old rule, some width change of 20 px and one sideways merge anywhere in
    the run, passed while the user saw none): every change where either screen has two boxes side by side moves at
    least 30 % of its edge movement sideways and shows a sideways merge or split for a third of its duration */
 out.horizontal={ok:cs.every(c=>c.checks.bothAxes),widthMax:out.summary.widthMax,sideways:out.summary.sideways,
  table:cs.filter(c=>c.axes).map(c=>[c.name,c.axes.share,c.axes.sideShare,c.axes.gapMax,c.axes.oldSide+"/"+c.axes.newSide,c.axes.applies?(c.checks.bothAxes?"ok":"FAIL"):"n/a"])};
 out.errors=errs;out.width=innerWidth;out.bad=cs.filter(c=>!c.ok).map(c=>c.name+": "+Object.entries(c.checks).filter(([k,v])=>!v).map(([k])=>k).join(","));
 out.ok=cs.length>=5&&!out.bad.length&&!errs.length&&out.horizontal.ok&&(opt.noOpen||out.openingsOk===true);return out}"""

_COHERE_ONLY_JS = r"""(async()=>{const sleep=ms=>new Promise(r=>setTimeout(r,ms));for(let i=0;i<150&&!(window.D&&D.entities);i++)await sleep(100);
 for(let i=0;i<100&&OA.loading();i++)await sleep(50);await sleep(800);
 try{const bk=document.getElementById("book"),want=(window.__selftest||{}).book;if(want&&bk.value!==want){bk.value=want;bk.dispatchEvent(new Event("change"));for(let i=0;i<100&&cur!==want;i++)await sleep(100);await sleep(500)}
  const r={book:cur},T0=performance.now(),mark=k=>{(r.steps=r.steps||[]).push([k,Math.round(performance.now()-T0)])};window.__partial=r;
  await pywebview.api.selftest_resize(1400,900);await sleep(900);r.w1400=await __cohere({});mark("w1400");
  await pywebview.api.selftest_resize(2560,1300);await sleep(1200);r.w2560=await __cohere({noCut:true});mark("w2560");
  /* the same changes with the one-surface filter off: what the joined rim and shadow cost per frame */
  /* the same changes with the first pass's layer filter, and with no rim at all: what each way of drawing one surface
     costs per frame (a second round of each, as frame counts per round are small) */
  const cmp={};r.surfaces=cmp;
  for(const w of[2560,1400]){if(w===1400){await pywebview.api.selftest_resize(1400,900);await sleep(900)}
   for(let k=0;k<(window.__selftest.reps!=null?window.__selftest.reps:2);k++)for(const m of["solo","under","filter","none"]){window.__oaSurface=m;let x;try{x=await __cohere({noCut:true,noOpen:true})}finally{window.__oaSurface=null}
    const c=cmp[w+" "+m]||(cmp[w+" "+m]={frames:0,over20:0,max:0,stepMax:0,ok:true});c.frames+=x.summary.animFrames;c.over20+=x.summary.animOver20;c.max=Math.max(c.max,x.summary.animMax);c.stepMax=Math.max(c.stepMax,x.summary.stepMax);c.ok=c.ok&&x.ok;mark(w+" "+m)}}
  for(const c of Object.values(cmp))c.share=+(100*c.over20/Math.max(1,c.frames)).toFixed(2);
  window.__result=r}catch(e){window.__result={ok:false,why:String(e&&e.stack||e)}}})()"""

_HANDOVER_JS = r"""window.__handover=async(opt)=>{opt=opt||{};const sleep=ms=>new Promise(r=>setTimeout(r,ms)),MO=OA.motion,errs=[],out={changes:[]};
 const click=n=>{const g=OA.groupOf(n);const gb=document.querySelector(`#tabs button[data-g="${CSS.escape(g)}"]`);if(gb&&OA.groupOf(OA.tab())!==g)gb.click();
  const b=document.querySelector(`#subtabs button[data-t="${CSS.escape(n)}"]`);if(b)b.click();else if(OA.tab()!==n)OA.go(n)};
 const busy=()=>!!document.querySelector("#oa-win>div,#oa-shapes>div,#oa-flat>div,#oa-old>div");
 const settle=async()=>{for(let i=0;i<100&&OA.loading();i++)await sleep(50);for(let i=0;i<80&&busy();i++)await sleep(50);await sleep(400)};
 const R=e=>{const r=e.getBoundingClientRect();return[r.left,r.top,r.width,r.height]};
 const rg=document.createRange(),lines=t=>{rg.selectNodeContents(t);return[...rg.getClientRects()].filter(r=>r.width>0).map(r=>[r.left,r.top,r.width,r.height])};
 const cls=e=>(e.tagName+"."+String(e.className&&e.className.baseVal!=null?e.className.baseVal:e.className||"").replace(/\boa-\S+/g,"").trim().replace(/\s+/g,".")).slice(0,40);
 /* a box a person can see: a fill, border, shadow or outline, or a picture; an unpainted wrapper's box is not drawn */
 const painted=e=>{if(/^(IMG|CANVAS|SVG|VIDEO|INPUT|SELECT|TEXTAREA|BUTTON)$/i.test(e.tagName)||e instanceof SVGElement)return true;const s=getComputedStyle(e);
  return s.backgroundImage!=="none"||!/rgba\(0, 0, 0, 0\)|transparent/.test(s.backgroundColor)||parseFloat(s.borderTopWidth)+parseFloat(s.borderBottomWidth)+parseFloat(s.borderLeftWidth)+parseFloat(s.borderRightWidth)>0||s.boxShadow!=="none"||(s.outlineStyle!=="none"&&parseFloat(s.outlineWidth)>0)};
 const snap=root=>{const L=[];const walk=n=>{if(L.length>3000)return;if(n.nodeType===1){L.push(["e",n.tagName,R(n),cls(n),n,painted(n)]);for(const k of n.childNodes)walk(k)}
   else if(n.nodeType===3&&n.data.trim())L.push(["t","#t",lines(n),n.data.trim().slice(0,24)])};walk(root);return L};
 const ed=(a,b)=>({e:Math.max(Math.abs(a[0]-b[0]),Math.abs(a[1]-b[1]),Math.abs(a[0]+a[2]-b[0]-b[2]),Math.abs(a[1]+a[3]-b[1]-b[3])),s:Math.max(Math.abs(a[2]-b[2]),Math.abs(a[3]-b[3])),
   d:[+(b[0]-a[0]).toFixed(1),+(b[1]-a[1]).toFixed(1),+(b[2]-a[2]).toFixed(1),+(b[3]-a[3]).toFixed(1)]});
 const cmp=(A,B)=>{const r={edge:0,size:0,text:0,rewrap:0,n:0,mis:A.length!==B.length?"len "+A.length+"/"+B.length:null,worst:null,wd:null,over1:0};const n=Math.min(A.length,B.length);
  for(let i=0;i<n;i++){const a=A[i],b=B[i];if(a[0]!==b[0]||a[1]!==b[1]){r.mis="at "+i+" "+a[1]+"/"+b[1];break}r.n++;
   const pairs=a[0]==="e"?(b[5]||a[5]?[[a[2],b[2]]]:[]):a[2].length!==b[2].length?(r.rewrap++,[]):a[2].map((x,k)=>[x,b[2][k]]);
   for(const[x,y]of pairs){const d=ed(x,y);if(d.e>1||d.s>1)r.over1++;if(a[0]==="t")r.text=Math.max(r.text,d.e);if(d.e>r.edge){r.edge=d.e;r.worst=a[0]==="e"?a[3]:"text '"+a[3]+"'";r.wd=d.d;if(a[0]==="e"){r._a=a[4];r._b=b[4]}}r.size=Math.max(r.size,d.s)}}
  r.edge=+r.edge.toFixed(2);r.size=+r.size.toFixed(2);r.text=+r.text.toFixed(2);
  /* the first pair, from the worst element up, whose computed styles differ: why the copy is laid out otherwise */
  if(r._a&&r._b&&r.edge>1){const P=["display","position","box-sizing","width","height","min-height","max-height","font-size","line-height","font-family","font-weight","margin-top","margin-bottom","padding-top","padding-bottom","grid-template-columns","grid-template-rows","grid-auto-rows","flex","flex-direction","align-items","align-self","columns","column-count","white-space","overflow","aspect-ratio","zoom","border-top-width","gap","row-gap"];
   let x=r._a,y=r._b;const diffs=[];for(let k=0;k<8&&x&&y&&x.nodeType===1&&y.nodeType===1;k++,x=x.parentElement,y=y.parentElement){const sx=getComputedStyle(x),sy=getComputedStyle(y),d={};for(const q of P)if(sx.getPropertyValue(q)!==sy.getPropertyValue(q))d[q]=[sx.getPropertyValue(q),sy.getPropertyValue(q)];if(Object.keys(d).length)diffs.push([cls(x),cls(y),d]);if(diffs.length>=3)break}r.why=diffs}
  delete r._a;delete r._b;return r};
 const fill=sh=>{const k=sh.classList.contains("oa-lv")?[sh.children[0],sh.children[9]]:[...sh.children];let l=1e9,t=1e9,rr=-1e9,b=-1e9;
  for(const e of k){if(!e)continue;const q=e.getBoundingClientRect();if(!q.width||!q.height)continue;l=Math.min(l,q.left);t=Math.min(t,q.top);rr=Math.max(rr,q.right);b=Math.max(b,q.bottom)}
  /* the fill cross stands inside the border (soloFrames: hi), so the box is the cross plus the piece's border */
  const bw=sh.classList.contains("oa-lv")&&sh._oaPiece?parseFloat(getComputedStyle(sh._oaPiece).borderTopWidth)||0:0;return l<1e9?[l-bw,t-bw,rr-l+2*bw,b-t+2*bw]:null};
 /* what can be seen of a box: cut to the scroller's visible area (a shell is drawn only there) */
 const vis=r=>{const s=document.getElementById("scroller"),v=s?s.getBoundingClientRect():{left:0,top:0,right:innerWidth,bottom:innerHeight};const l=Math.max(r[0],v.left),t=Math.max(r[1],v.top),rr=Math.min(r[0]+r[2],v.right),b=Math.min(r[1]+r[3],v.bottom);return[l,t,Math.max(0,rr-l),Math.max(0,b-t)]};
 const change=async(name,a,b,late)=>{click(a);await settle();await sleep(300);
  const C={name,frames:0,wins:0,shells:0,both:0,neither:0,noLast:0,win:[],sh:[],drift:[]};const W=new Map(),S=new Map(),UN=new Map(),done=[];let go=true;
  const tick=()=>{if(!go)return;try{C.frames++;
    for(const A of document.querySelectorAll("#oa-win>div")){const ow=A._oaOwner,cp=A._oaCopy;if(!ow||!cp)continue;let e=W.get(A);if(!e){W.set(A,e={ow,cp,s:null,p:null,r0:snap(ow),c0:null,f:C.frames});C.wins++}else if(!e.c0){e.c0=snap(cp);const k=cmp(e.c0,snap(ow));e.k0=[k.edge,k.size,k.worst,k.wd,k.why]}
     if(!ow.classList.contains("oa-winhide"))C.both++;
     const an=A.getAnimations()[0],p=an?an.effect.getComputedTiming().progress:null;if(p!=null&&p>=.85){e.s=snap(cp);e.p=p}}
    for(const sh of document.querySelectorAll("#oa-shapes>.oa-shell,#oa-flat>.oa-shell")){if(sh._pend&&(!UN.has(sh)||UN.get(sh).gen!==sh._gen))UN.set(sh,{f:C.frames,gen:sh._gen});const ow=sh._oaPiece;if(!ow||sh._pend)continue;let e=S.get(sh);if(!e||e.gen!==sh._gen){if(e&&e.gen!==sh._gen)S.set({},e);S.set(sh,e={ow,gen:sh._gen,box:null,p:null,rad:null,f:C.frames});C.shells++}
     const an=sh.children[0]&&sh.children[0].getAnimations()[0],p=an?an.effect.getComputedTiming().progress:null;if(p!=null&&p>=.85){e.box=fill(sh);e.p=p}}
    /* a run re-aimed (content that grew mid-change) hands its piece to a new window or shell, not to the real piece: only
       the last one's end is a hand-over */
    const later=(M,e)=>{for(const[x,f]of M)if(x!==e&&f.ow===e.ow&&f.f>e.f&&(x.isConnected&&(f.gen==null||x._gen===f.gen)))return true;
     if(M===S)for(const[u,f]of UN)if(f.f>e.f&&u._gen===f.gen&&u.isConnected&&u._pend&&u._pend.some(x=>x.el===e.ow))return true;return false};
    for(const[A,e]of[...W])if(!A.isConnected){W.delete(A);if(later(W,e)){C.reaimed=(C.reaimed||0)+1;continue}if(!e.s){C.noLast++;continue}
     const hid=e.ow.classList.contains("oa-winhide")||!e.ow.isConnected;if(hid)C.neither++;const s=snap(e.ow),r=cmp(e.s,s);r.piece=cls(e.ow);{const g=cmp(e.r0,s);r.late=[g.edge,g.size,g.worst,g.wd];r.copy0=e.k0;delete r.why}r.p=+(e.p||0).toFixed(3);C.win.push(r);done.push([e.ow,s])}
    for(const[sh,e]of[...S])if(!sh.isConnected||sh._gen!==e.gen){S.delete(sh);if(later(S,e)){C.reaimed=(C.reaimed||0)+1;continue}if(!e.box||!e.ow.isConnected)continue;const d=ed(vis(e.box),vis(R(e.ow)));const J={piece:cls(e.ow),edge:+d.e.toFixed(2),size:+d.s.toFixed(2),d:d.d,p:+(e.p||0).toFixed(3)};C.sh.push(J);
     if(J.edge>1&&(window.__selftest||{}).hoDiag){const ow=e.ow,look=()=>({sh:[...document.querySelectorAll("#oa-shapes>div,#oa-flat>div,#oa-under>div")].filter(x=>x._oaPiece===ow||x._pend&&x._pend.some(y=>y.el===ow)).map(x=>x.className+(x._pend?"(pend)":"")),
       win:[...document.querySelectorAll("#oa-win>div")].filter(x=>x._oaOwner===ow).length,cls:ow.className,run:MO.running?[MO.running("view"),MO.running("view-sh"),MO.running("view-sq")]:null});J.at=look();requestAnimationFrame(()=>requestAnimationFrame(()=>{J.at2=look()}))}}
   }catch(err){errs.push(name+": "+err.message);go=false;return}requestAnimationFrame(tick)};
  requestAnimationFrame(tick);click(b);
  /* late: a line added to the new screen's first card that many ms after the click (content arriving mid-change) */
  if(late)setTimeout(()=>{const k=[...main.querySelectorAll(".card")].find(e=>{const r=e.getBoundingClientRect();return r.width>0&&r.top<innerHeight});
   if(k){const p=document.createElement("p");p.className="oa-stlate";p.textContent="Selftest late line, added while the screen changes, to see it re-aimed";k.appendChild(p)}},late);
  await settle();go=false;
  /* late content: the same pieces 400 ms after the change ended */
  await sleep(400);for(const[el,s]of done)if(el.isConnected){const r=cmp(s,snap(el));if(r.edge>1||r.size>1||r.rewrap)C.drift.push({piece:cls(el),edge:r.edge,size:r.size,rewrap:r.rewrap,worst:r.worst,wd:r.wd})}
  const mx=(L,k)=>L.reduce((m,x)=>Math.max(m,x[k]||0),0);
  C.max={winEdge:mx(C.win,"edge"),winSize:mx(C.win,"size"),text:mx(C.win,"text"),rewrap:C.win.reduce((n,x)=>n+x.rewrap,0),shEdge:mx(C.sh,"edge"),shSize:mx(C.sh,"size"),
   over1:C.win.reduce((n,x)=>n+x.over1,0),mismatch:C.win.filter(x=>x.mis).length};
  C.win.sort((x,y)=>y.edge-x.edge);C.sh.sort((x,y)=>y.edge-x.edge);C.win=C.win.slice(0,6);C.sh=C.sh.slice(0,6);C.drift=C.drift.slice(0,6);
  C.ok=C.max.winEdge<=1&&C.max.winSize<=1&&!C.max.rewrap&&C.max.shEdge<=1&&C.max.shSize<=1&&!C.both&&!C.neither&&!C.drift.length&&C.wins>0;
  out.changes.push(C);return C};
 if(!MO||MO.mode()!=="full"){out.ok=true;out.skipped=MO?MO.mode():"no motion";return out}
 const names=new Set(OA.views().map(v=>v.name));
 const seq=(opt.seq||[["Today","Overview"],["Overview","Characters"],["Characters","Readers"],["Readers","Today"],["Today","All novels"],["All novels","Overview"],["Overview","Today"]]).filter(([a,b])=>names.has(a)&&names.has(b));
 out.missing=(opt.seq||[]).length?[]:["Today","Overview","Characters","Readers","All novels"].filter(n=>!names.has(n));
 /* narrowing (measuring only): NOVELKIT_HANDOVER_ONLY=pops, late or fonts runs that part alone */
 const only=((window.__selftest||{}).hoOnly||"");
 /* the tab rows' fonts first, so its first change is the page's first change after start-up (2026-12-21) */
 if(!opt.seq&&(!only||only==="fonts")&&window.__fontHand){try{out.fonts=await __fontHand({});if(out.fonts.error)errs.push("fonts: "+out.fonts.error)}catch(e){errs.push("fonts: "+String(e&&e.stack||e))}}
 if(!only)for(const[a,b]of seq){try{await change(a+" > "+b,a,b)}catch(e){errs.push(String(e&&e.stack||e))}}
 /* sixteenth pass: content that grows while a change runs (a late section, a list that fills in) must be re-aimed, not
    snapped to at the end: a line is added to the first card of the new screen 120 ms and 330 ms after the click */
 if(!opt.seq&&only!=="pops"&&only!=="fonts"&&names.has("Today")&&names.has("Overview"))for(const ms of[120,330]){try{
   const C=await change("late "+ms+" ms: Today > Overview","Today","Overview",ms);C.late=ms}catch(e){errs.push(String(e&&e.stack||e))}}
 /* openings and closings (menus, dialogs, the date picker, toasts, the reader, the second row's pills, panels) */
 if(!opt.seq&&only!=="late"&&only!=="fonts"&&window.__popHand){try{out.pops=await __popHand({});if(out.pops.errors&&out.pops.errors.length)errs.push(...out.pops.errors.map(x=>"pops: "+x))}catch(e){errs.push("pops: "+String(e&&e.stack||e))}}
 out.errors=errs;out.ok=!errs.length&&(out.changes.length>0||only==="pops"||only==="fonts")&&out.changes.every(c=>c.ok)&&(opt.seq||only==="late"||only==="fonts"||!window.__popHand||!!(out.pops&&out.pops.ok))&&!(only==="pops"&&!out.pops)
  &&(opt.seq||(only&&only!=="fonts")||!window.__fontHand||!!(out.fonts&&out.fonts.ok));if(only)out.only=only;return out};"""

_POPHAND_JS = r"""window.__popHand=async(opt)=>{opt=opt||{};const sleep=ms=>new Promise(r=>setTimeout(r,ms)),errs=[],out={items:[]},main=document.getElementById("main");
 const R=e=>{const r=e.getBoundingClientRect();return[r.left,r.top,r.width,r.height]};
 const rg=document.createRange(),lines=t=>{rg.selectNodeContents(t);return[...rg.getClientRects()].filter(r=>r.width>0).map(r=>[r.left,r.top,r.width,r.height])};
 const cls=e=>(e.tagName+"."+String(e.className&&e.className.baseVal!=null?e.className.baseVal:e.className||"").replace(/\boa-\S+/g,"").trim().replace(/\s+/g,".")).slice(0,40);
 const painted=e=>{if(/^(IMG|CANVAS|SVG|VIDEO|INPUT|SELECT|TEXTAREA|BUTTON)$/i.test(e.tagName)||e instanceof SVGElement)return true;const s=getComputedStyle(e);
  return s.backgroundImage!=="none"||!/rgba\(0, 0, 0, 0\)|transparent/.test(s.backgroundColor)||parseFloat(s.borderTopWidth)+parseFloat(s.borderBottomWidth)+parseFloat(s.borderLeftWidth)+parseFloat(s.borderRightWidth)>0||s.boxShadow!=="none"};
 /* the motion layer's own parts inside a panel are not the panel's content */
 const SKIP=".oa-sublens,.oa-pill,.oa-pillbox,#oa-subbar,.oa-ddglide,.oa-seglens,.oa-ghost,.oa-rims";
 const snap=root=>{const L=[];const walk=n=>{if(L.length>2500)return;if(n.nodeType===1){if(n!==root&&n.matches(SKIP))return;L.push(["e",n.tagName,R(n),cls(n),painted(n)]);for(const k of n.childNodes)walk(k)}
   else if(n.nodeType===3&&n.data.trim())L.push(["t","#t",lines(n),n.data.trim().slice(0,24)])};walk(root);return L};
 const ed=(a,b)=>({e:Math.max(Math.abs(a[0]-b[0]),Math.abs(a[1]-b[1]),Math.abs(a[0]+a[2]-b[0]-b[2]),Math.abs(a[1]+a[3]-b[1]-b[3])),s:Math.max(Math.abs(a[2]-b[2]),Math.abs(a[3]-b[3])),
   d:[+(b[0]-a[0]).toFixed(1),+(b[1]-a[1]).toFixed(1),+(b[2]-a[2]).toFixed(1),+(b[3]-a[3]).toFixed(1)]});
 const cmp=(A,B)=>{const r={edge:0,text:0,rewrap:0,mis:A.length!==B.length?"len "+A.length+"/"+B.length:null,worst:null,wd:null};const n=Math.min(A.length,B.length);
  for(let i=0;i<n;i++){const a=A[i],b=B[i];if(a[0]!==b[0]||a[1]!==b[1]){r.mis="at "+i+" "+a[1]+"/"+b[1];break}
   const pairs=a[0]==="e"?(a[4]||b[4]?[[a[2],b[2]]]:[]):a[2].length!==b[2].length?(r.rewrap++,[]):a[2].map((x,k)=>[x,b[2][k]]);
   for(const[x,y]of pairs){const d=ed(x,y),m=Math.max(d.e,d.s);if(a[0]==="t")r.text=Math.max(r.text,m);if(m>r.edge){r.edge=m;r.worst=a[0]==="e"?a[3]:"text '"+a[3]+"'";r.wd=d.d}}}
  r.edge=+r.edge.toFixed(2);r.text=+r.text.toFixed(2);return r};
 const inter=els=>{let l=-1e9,t=-1e9,rr=1e9,b=1e9;for(const e of els){if(!e)continue;const q=e.getBoundingClientRect();l=Math.max(l,q.left);t=Math.max(t,q.top);rr=Math.min(rr,q.right);b=Math.min(b,q.bottom)}return[l,t,Math.max(0,rr-l),Math.max(0,b-t)]};
 const shellBox=sh=>{const c=sh.children;if(c.length<9)return null;const tl=c[5].getBoundingClientRect(),br=c[8].getBoundingClientRect(),z=(sh._E||0)+(sh._R||2);if(tl.width<.01||!z)return null;
  const k=tl.width/z,l=tl.left+(sh._E||0)*k,t=tl.top+(sh._E||0)*k;return[l,t,br.left+(sh._R||2)*k-l,br.top+(sh._R||2)*k-t]};
 const shown=el=>{if(!el||!el.isConnected||el.classList.contains("oa-winhide"))return false;const r=el.getBoundingClientRect();if(r.width<1||r.height<1)return false;
  for(let x=el;x&&x.nodeType===1;x=x.parentElement){const s=getComputedStyle(x);if(+s.opacity<.5||s.visibility==="hidden"||s.display==="none")return false}return true};
 const prog=a=>{if(!a)return null;const p=a.effect.getComputedTiming().progress;return p==null?null:p};
 /* a closing ends unseen, or exactly on something still on screen (a menu squeezes back into its control) */
 const onSomething=b=>{const x=b[0]+b[2]/2,y=b[1]+b[3]/2;if(x<0||y<0||x>innerWidth||y>innerHeight)return null;for(const e of document.elementsFromPoint(x,y)){if(e.closest(".oa-ghost,.oa-rims,#oa-shapes,#oa-win,#oa-old,.oa-pill,.oa-pillbox,.oa-ddshape"))continue;
  const d=ed(b,R(e));if(Math.max(d.e,d.s)<=1)return cls(e)}return null};
 const busy=()=>!!document.querySelector(".oa-pwin,.oa-rims>div,.oa-pill,.oa-ddshape,#oa-win>div,#oa-shapes>div,#oa-old>div")||document.getAnimations().some(a=>a.playState==="running"&&a.effect&&a.effect.getTiming().iterations!==Infinity);
 const settle=async(ms)=>{await sleep(ms||60);for(let i=0;i<120&&(busy()||OA.loading());i++)await sleep(50);await sleep(120)};
 async function one(name,act,o){o=o||{};await settle(250);
  const G=new Map(),Rm=new Map(),P=new Map(),res={name,ghosts:0,rims:0,pills:0,frames:0,both:0,jumps:[],closes:[],done:[]};let go=true;
  const fin=(kind,e,box,s)=>{const el=e.el;if(shown(el)){const d=ed(box,R(el)),j={kind,piece:cls(el),edge:+Math.max(d.e,d.s).toFixed(2),wd:d.d,p:+(e.p||0).toFixed(3)};
     if(s){const c=cmp(s,snap(el));j.content=c.edge;j.text=c.text;j.rewrap=c.rewrap;j.mis=c.mis;j.cworst=c.worst;j.cwd=c.wd}res.jumps.push(j);res.done.push([el,snap(el)]);return}
   const op=e.op==null?1:e.op,on=op>.05?onSomething(box):null;res.closes.push({kind,piece:cls(el),w:+box[2].toFixed(1),h:+box[3].toFixed(1),op:+op.toFixed(3),into:on,trail:e.trail||null,ok:op<=.05||!!on||box[2]<.5||box[3]<.5})};
  const tick=()=>{if(!go)return;try{res.frames++;
    for(const host of document.querySelectorAll(".oa-pwin")){const W=host._oaW;if(!W||!W.el)continue;let e=G.get(host);if(!e){G.set(host,e={el:W.el});res.ghosts++}
     if(shown(W.el))res.both++;const p=prog(W.anims[0]);if(p!=null&&p>=.85){e.box=inter(W.wins);e.s=snap(W.copy);e.op=+getComputedStyle(W.copy).opacity;e.p=p}if(p!=null)e.trail=(e.trail||[]).slice(-3).concat([[+p.toFixed(3),...inter(W.wins).map(v=>+v.toFixed(1)),+getComputedStyle(W.copy).opacity]])}
    for(const sh of document.querySelectorAll(".oa-rims>div")){const b=sh._oaBody;if(!b)continue;let e=Rm.get(sh);if(!e||e.gen!==sh._gen){Rm.set(sh,e={el:b,gen:sh._gen});res.rims++}
     const p=prog(sh.children[5]&&sh.children[5].getAnimations()[0]);if(p!=null&&p>=.85){const bx=shellBox(sh);if(bx){e.box=bx;e.op=+getComputedStyle(sh).opacity;e.p=p}}}
    for(const A of document.querySelectorAll(".oa-pill")){const ow=A._oaOwner;if(!ow)continue;let e=P.get(A);if(!e){P.set(A,e={el:ow,node:A._oaCopy});res.pills++}
     const p=prog(A.getAnimations()[0]);if(p!=null&&p>=.85){e.box=inter([A,A._oaB]);e.s=e.node?snap(e.node):null;e.op=+getComputedStyle(A).opacity*(A._oaB?+getComputedStyle(A._oaB).opacity:1);e.p=p}}
    for(const[h,e]of[...G])if(!h.isConnected){G.delete(h);if(e.box)fin("window",e,e.box,e.s);else res.noLast=(res.noLast||0)+1}
    for(const[sh,e]of[...Rm])if(!sh.isConnected||sh._gen!==e.gen){Rm.delete(sh);if(e.box)fin("rim",e,e.box,null)}
    /* the second row's bar is a stand-in removed at its end: the row itself is what it must match */
    for(const[A,e]of[...P])if(!A.isConnected){P.delete(A);if(!e.box)continue;if(e.el.id==="oa-subbar"||!e.el.isConnected&&e.el.id==="oa-subbar"){const st=document.getElementById("subtabs");if(st)fin("pill",{el:st,p:e.p,op:e.op},e.box,null);continue}
     fin(e.node?"labels":"pill",e,e.box,e.s)}
   }catch(err){errs.push(name+": "+err.message);go=false;return}requestAnimationFrame(tick)};
  requestAnimationFrame(tick);try{await act()}catch(e){errs.push(name+" act: "+String(e&&e.message||e))}await settle(o.wait||120);go=false;
  /* nothing moves after: the same pieces 400 ms later */
  await sleep(400);res.drift=[];for(const[el,s]of res.done)if(el.isConnected&&shown(el)){const c=cmp(s,snap(el));if(c.edge>1||c.rewrap||c.mis)res.drift.push({piece:cls(el),edge:c.edge,mis:c.mis,worst:c.worst})}
  delete res.done;const jm=res.jumps.reduce((m,j)=>Math.max(m,j.edge,j.content||0),0);res.max=+jm.toFixed(2);
  res.badJumps=res.jumps.filter(j=>j.edge>1||(j.content||0)>1||j.rewrap||j.mis);res.badCloses=res.closes.filter(c=>!c.ok);
  res.ok=!res.badJumps.length&&!res.badCloses.length&&!res.drift.length&&!res.both&&(o.none||res.ghosts+res.rims+res.pills>0);
  res.jumps=res.jumps.sort((a,b)=>Math.max(b.edge,b.content||0)-Math.max(a.edge,a.content||0)).slice(0,6);res.closes=res.closes.slice(0,6);out.items.push(res);return res}
 const esc=()=>document.dispatchEvent(new KeyboardEvent("keydown",{key:"Escape",bubbles:true,cancelable:true}));
 const click=n=>{const g=OA.groupOf(n);const gb=document.querySelector(`#tabs button[data-g="${CSS.escape(g)}"]`);if(gb&&OA.groupOf(OA.tab())!==g)gb.click();
  const b=document.querySelector(`#subtabs button[data-t="${CSS.escape(n)}"]`);if(b)b.click();else if(OA.tab()!==n)OA.go(n)};
 const names=new Set(OA.views().map(v=>v.name));
 if(!OA.motion||OA.motion.mode()!=="full"){out.ok=true;out.skipped="motion off";return out}
 try{if(names.has("Overview")){click("Overview");await settle(300)}
  const bk=document.getElementById("book");
  if(bk){await one("menu open",()=>bk.dispatchEvent(new MouseEvent("mousedown",{bubbles:true,cancelable:true})));await one("menu close",esc)}
  let p=null;await one("dialog open",()=>{p=OA.confirm("Selftest hand-over?")});await one("dialog close",esc);if(p)await p;
  /* a dialog whose content grows while it opens: a line added 120 ms in */
  p=null;await one("dialog open, late line",async()=>{p=OA.confirm("Selftest late?");await sleep(120);const pp=document.querySelector(".oamodal .oampanel");
   if(pp){const x=document.createElement("p");x.textContent="Selftest late line in the dialog, added while it opens";pp.appendChild(x)}});await one("dialog close (late)",esc);if(p)await p;
  /* the date picker, from a field made for the test (removed after) */
  if(typeof dpOpen==="function"){const inp=document.createElement("input");inp.type="date";inp.className="oa-stdate";inp.style.cssText="position:fixed;left:320px;top:240px;width:180px;z-index:5";document.body.appendChild(inp);
   try{await one("date picker open",()=>dpOpen(inp));await one("date picker close",esc)}finally{inp.remove()}}
  await one("toast open and close",async()=>{OA.toast("Selftest hand-over toast");await sleep(300);for(let i=0;i<120&&document.querySelector("#oatoasts .oatoast.on");i++)await sleep(100)},{wait:600});
  /* the second row's bar and pills: group to group */
  const gs=[...document.querySelectorAll("#tabs button[data-g]")].map(b=>b.dataset.g);
  for(const g of["Story","Plan","Stats","Overview"].filter(x=>gs.includes(x))){const gb=document.querySelector(`#tabs button[data-g="${CSS.escape(g)}"]`);await one("second row: "+g,()=>gb.click(),{wait:300})}
  /* the reader: open from a chapter row, next chapter, close */
  if(names.has("Chapters")){click("Chapters");await settle(400);const row=main.querySelector("tr.clk");
   if(row){await one("reader open",()=>row.click(),{wait:400});
    if(typeof openChapter==="function"&&typeof rch!=="undefined"&&rch)await one("reader next chapter",()=>openChapter(rch+1),{wait:400,none:true});
    const rc=document.getElementById("rclose");if(rc)await one("reader close",()=>rc.click())}}
  if(names.has("Overview")){click("Overview");await settle(300)}}
 catch(e){errs.push(String(e&&e.stack||e))}
 out.errors=errs;out.bad=out.items.filter(x=>!x.ok).map(x=>x.name);out.max=out.items.reduce((m,x)=>Math.max(m,x.max||0),0);out.ok=!errs.length&&out.items.length>=8&&!out.bad.length;return out};"""
_HANDOVER_JS = _HANDOVER_JS + "\n" + _POPHAND_JS

_FONTHAND_JS = r"""window.__fontHand=async(opt)=>{opt=opt||{};const sleep=ms=>new Promise(r=>setTimeout(r,ms)),out={changes:0,frames:0,copyFrames:0,loadingFrames:0,faces:[],bad:[]};
 const P=["font-style","font-family","font-weight","font-synthesis","font-variation-settings","font-stretch"];
 const NAMES=new Set([...OA.views().map(v=>v.name),...OA.groups()]),LAY=".oa-pill,.oa-pillbox,.oa-pillc,#oa-win,#oa-shapes,#oa-old,#oa-flat,.oa-ddshape";
 const els=()=>{const L=[],add=(b,copy)=>{const t=b.textContent.trim();if(NAMES.has(t))L.push([b,t,copy])};
  const cb=document.getElementById("chromebar");if(cb)for(const b of cb.querySelectorAll("button"))add(b,!!b.closest(LAY)||!b.closest("#tabs,#subtabs"));
  for(const id of["oa-win","oa-shapes","oa-old","oa-flat"]){const e=document.getElementById(id);if(e)for(const b of e.querySelectorAll("button"))add(b,true)}return L};
 const sig=e=>{const s=getComputedStyle(e);return P.map(p=>s.getPropertyValue(p)).join(" | ")};
 const REF=new Map(),rest=()=>{for(const[b,t,c]of els())if(!c){if(!REF.has(t))REF.set(t,new Set());REF.get(t).add(sig(b))}};
 const busy=()=>!!document.querySelector("#oa-win>div,#oa-shapes>div,#oa-flat>div,#oa-old>div,.oa-pill,.oa-pillbox,#oa-subbar");
 const settle=async()=>{for(let i=0;i<100&&OA.loading();i++)await sleep(50);for(let i=0;i<80&&busy();i++)await sleep(50);await sleep(250)};
 const ff=e=>{try{for(const f of e.fontfaces||[])out.faces.push(f.family+" "+f.style+" "+f.weight+" "+f.status)}catch(_){}};
 document.fonts.addEventListener("loading",ff);out.fontsAtStart={status:document.fonts.status,faces:[...document.fonts].map(f=>f.family+" "+f.style+" "+f.status).slice(0,12)};
 const SEEN=new Map();let go=0,gen=0,cur=null;
 const tick=my=>{if(go!==my)return;out.frames++;if(document.fonts.status==="loading"){out.loadingFrames++;cur.loading++}let cp=0;
  for(const[b,t,c]of els()){if(c)cp++;const k=cur.name+"\u0001"+t+"\u0001"+(c?"copy":"real")+"\u0001"+sig(b),x=SEEN.get(k);if(x)x.n++;else SEEN.set(k,{n:1,first:cur.first})}
  if(cp)out.copyFrames++;requestAnimationFrame(()=>tick(my))};
 const clickG=g=>{const b=document.querySelector(`#tabs button[data-g="${CSS.escape(g)}"]`);if(b)b.click()};
 const clickL=n=>{const b=document.querySelector(`#subtabs button[data-t="${CSS.escape(n)}"]`);if(b)b.click()};
 const gs=OA.groups().filter(g=>g!=="Settings"),steps=[];for(const g of gs)steps.push(["g",g]);
 if(gs.includes("Publish")){for(const n of OA.leaves("Publish"))steps.push(["l",n,"Publish"]);for(const g of gs)if(g!=="Publish")steps.push(["g",g],["g","Publish"])}
 if(gs.includes("Story"))for(const n of OA.leaves("Story"))steps.push(["l",n,"Story"]);
 try{await settle();rest();
  for(const[k,x,g]of steps){if(k==="l"&&OA.groupOf(OA.tab())!==g){clickG(g);await settle()}
   if(k==="g"&&OA.groupOf(OA.tab())===x)continue;if(k==="l"&&OA.tab()===x)continue;
   cur={name:(k==="g"?"group ":"row ")+x,loading:0,first:!out.changes};const my=++gen;go=my;requestAnimationFrame(()=>tick(my));(k==="g"?clickG:clickL)(x);await settle();go=0;out.changes++;rest()}}
 catch(e){out.error=String(e&&e.stack||e)}
 finally{go=0;document.fonts.removeEventListener("loading",ff)}
 for(const[k,x]of SEEN){const[name,t,c,s]=k.split("\u0001"),ref=REF.get(t);const ital=!/^normal /.test(s);
  if(ital||(ref&&!ref.has(s)))out.bad.push({change:name,label:t,kind:c,font:s,frames:x.n,first:x.first,rest:ref?[...ref]:null})}
 for(const[t,ref]of REF)for(const s of ref)if(!/^normal /.test(s))out.bad.push({change:"at rest",label:t,kind:"real",font:s});
 out.badFrames=out.bad.reduce((n,x)=>n+(x.frames||0),0);out.bad.sort((a,b)=>(b.frames||0)-(a.frames||0));out.bad=out.bad.slice(0,12);out.faces=[...new Set(out.faces)].slice(0,12);
 out.ok=!out.error&&out.changes>=gs.length&&out.frames>0&&!out.bad.length&&!out.loadingFrames;return out};"""
_HANDOVER_JS = _HANDOVER_JS + "\n" + _FONTHAND_JS

_HANDOVER_ONLY_JS = r"""(async()=>{const sleep=ms=>new Promise(r=>setTimeout(r,ms));for(let i=0;i<150&&!(window.D&&D.entities);i++)await sleep(100);
 for(let i=0;i<100&&OA.loading();i++)await sleep(50);await sleep(800);
 try{const bk=document.getElementById("book"),want=(window.__selftest||{}).book;if(want&&bk.value!==want){bk.value=want;bk.dispatchEvent(new Event("change"));for(let i=0;i<100&&cur!==want;i++)await sleep(100);await sleep(500)}
  const r={book:cur};await pywebview.api.selftest_resize(1400,900);await sleep(900);r.w1400=await __handover({});
  await pywebview.api.selftest_resize(2560,1300);await sleep(1200);r.w2560=await __handover({});window.__result=r}
 catch(e){window.__result={ok:false,why:String(e&&e.stack||e)}}})();"""

OVERLAY_MAX = 60
BRIGHT_MAX = 1.0
BRIGHT_SPREAD = 2.0
_OVERLAY_JS = r"""window.__overlay=async(opt)=>{opt=opt||{};const sleep=ms=>new Promise(r=>setTimeout(r,ms)),raf=()=>new Promise(r=>requestAnimationFrame(r)),MO=OA.motion,errs=[],out={changes:[]},main=document.getElementById("main");
 const LIM=window.__overlayLim||{area:60,bright:1,spread:2};
 if(!MO||MO.mode()!=="full"){out.ok=true;out.skipped=MO?MO.mode():"no motion";return out}
 const busy=()=>!!document.querySelector("#oa-win>div,#oa-shapes>div,#oa-flat>div,#oa-old>div");
 const settle=async()=>{for(let i=0;i<100&&OA.loading();i++)await sleep(50);for(let i=0;i<80&&busy();i++)await sleep(50);await sleep(400)};
 const cls=e=>!e?"?":(e.tagName+"."+String(e.className&&e.className.baseVal!=null?e.className.baseVal:e.className||"").replace(/\boa-\S+/g,"").trim().replace(/\s+/g,".")).slice(0,40);
 const I=(a,b)=>{if(!a||!b)return null;const l=Math.max(a.l,b.l),t=Math.max(a.t,b.t),r=Math.min(a.r,b.r),bb=Math.min(a.b,b.b);return r>l&&bb>t?{l,t,r,b:bb}:null};
 const RB=e=>{const q=e.getBoundingClientRect();return{l:q.left,t:q.top,r:q.right,b:q.bottom}};
 const VR=()=>{const s=document.getElementById("scroller"),v=s?s.getBoundingClientRect():{left:0,top:0,right:innerWidth,bottom:innerHeight};return{l:Math.max(0,v.left),t:Math.max(0,v.top),r:Math.min(innerWidth,v.right),b:Math.min(innerHeight,v.bottom)}};
 const rg=document.createRange();
 const textRects=(root,V)=>{const L=[];const w=document.createTreeWalker(root,NodeFilter.SHOW_TEXT);let n;while((n=w.nextNode())&&L.length<600){if(!n.data.trim())continue;const pe=n.parentElement;if(!pe||pe.checkVisibility&&!pe.checkVisibility({opacityProperty:true,visibilityProperty:true}))continue;
   rg.selectNodeContents(n);for(const q of rg.getClientRects()){if(q.width<1||q.height<1)continue;const x=I({l:q.left,t:q.top,r:q.right,b:q.bottom},V);if(x){x.el=pe;x.txt=n.data.trim().slice(0,20);L.push(x)}}}return L};
 const chainOp=e=>{let o=1;for(let x=e;x&&x.nodeType===1&&x!==document.body;x=x.parentElement){o*=+getComputedStyle(x).opacity;if(o<.05)break}return o};
 /* a shell's drawn box: the fill cross of a solo shell, else all its slices */
 /* a shell's drawn box: the union of its slices (its outline; its shadow is drawn outside them) */
 const fill=sh=>{const k=[...sh.children];let l=1e9,t=1e9,rr=-1e9,b=-1e9;
  for(const e of k){if(!e||e.style.display==="none")continue;const q=e.getBoundingClientRect();if(!q.width||!q.height)continue;l=Math.min(l,q.left);t=Math.min(t,q.top);rr=Math.max(rr,q.right);b=Math.max(b,q.bottom)}return l<1e9?{l,t,r:rr,b}:null};
 const LAYERS="#oa-old,#oa-shapes,#oa-flat,#oa-under,#oa-win";
 const zOf=e=>{const z=getComputedStyle(e).zIndex;return z==="auto"?0:+z||0};
 /* is old window A painted over shell S? Different layers (all z -1, siblings in the body): the later one. The same
    layer: A's z against the fill's (1 for a solo shell), then the order in the page */
 const zS=S=>S.classList.contains("oa-lv")?(S.classList.contains("oa-lvlo")?0:1):zOf(S);
 const above=(A,S)=>{const la=A.closest(LAYERS),ls=S.parentNode;if(!la||!ls)return true;
  if(la!==ls)return!!(ls.compareDocumentPosition(la)&Node.DOCUMENT_POSITION_FOLLOWING);
  const za=zOf(A),zs=zS(S);if(za!==zs)return za>zs;return!!(S.compareDocumentPosition(A)&Node.DOCUMENT_POSITION_FOLLOWING)};
 const isOld=A=>!!A._oaOld||!!A.closest("#oa-old");
 /* one frame: old text over new panels and under new text */
 const frame=()=>{const V0=VR(),shells=[],covers=[],ntext=[];
  for(const sh of document.querySelectorAll("#oa-shapes>.oa-shell,#oa-flat>.oa-shell")){const r=fill(sh);if(r)shells.push({el:sh,r:I(r,V0)||r,grp:sh._grp,piece:sh._oaPiece||(sh._pend&&sh._pend[0]&&sh._pend[0].el)||null})}
  for(const A of document.querySelectorAll("#oa-win>.oa-win")){const B=A.firstElementChild;if(!B)continue;const V=I(I(RB(A),RB(B)),V0);if(!V)continue;const cp=A._oaCopy;
   const bg=cp?getComputedStyle(cp).backgroundColor:"",op=bg.match(/rgba?\(([^)]+)\)/),alpha=op?(op[1].split(",")[3]!=null?+op[1].split(",")[3]:1):0;
   if(cp&&alpha>.5&&!cp.classList.contains("oa-winbare"))covers.push(V);else{ntext.push(...textRects(A,V).map(q=>(q.win=(cp?cls(cp):"?")+(cp&&cp.classList.contains("oa-winbare")?"/bare":""),q.A=A,q)));
    /* the opaque boxes inside a copy (a card in a block) hide what lies under them, text included */
    if(!A._olCov){A._olCov=[];for(const e of A.querySelectorAll("*")){if(A._olCov.length>=80)break;if(e.classList.contains("oa-winbare"))continue;const m=getComputedStyle(e).backgroundColor.match(/rgba?\(([^)]+)\)/);if(!m)continue;const p=m[1].split(",");if((p[3]!=null?+p[3]:1)>.5)A._olCov.push(e)}}
    for(const e of A._olCov){const q=I(RB(e),V);if(q)covers.push(q)}}}
  /* a new text's canvas laid among the shapes (oa-back): hides the old windows under it */
  const backs=[...document.querySelectorAll("#oa-shapes>.oa-back")].map(A=>{const B=A.firstElementChild;return{el:A,r:B?I(I(RB(A),RB(B)),V0):null}}).filter(x=>x.r);
  let pts=0,own=0,worst=null,kinds={};
  for(const A of document.querySelectorAll(".oa-win")){if(!isOld(A))continue;const B=A.firstElementChild;if(!B)continue;let V=I(I(RB(A),RB(B)),V0);const lay=A.closest(LAYERS);if(V&&lay)V=I(V,RB(lay));if(!V)continue;
   if(chainOp(A)<.05)continue;const sh=shells.filter(s=>I(s.r,V)&&above(A,s.el)),nt=ntext.filter(q=>I(q,V));if(!sh.length&&!nt.length)continue;const tr=textRects(A,V);if(!tr.length)continue;const og=A._oaGrp;
   const bk=backs.filter(k=>!above(A,k.el)).map(k=>k.r).concat(shells.filter(s=>!above(A,s.el)).map(s=>s.r));
   for(const x of tr){for(let y=x.t+1.5;y<x.b;y+=3)for(let xx=x.l+1.5;xx<x.r;xx+=3){if(covers.some(c=>xx>=c.l&&xx<c.r&&y>=c.t&&y<c.b)||bk.some(c=>xx>=c.l&&xx<c.r&&y>=c.t&&y<c.b))continue;
     const ss=sh.filter(s=>xx>=s.r.l&&xx<s.r.r&&y>=s.r.t&&y<s.r.b),t=nt.find(q=>xx>=q.l&&xx<q.r&&y>=q.t&&y<q.b);if(!ss.length&&!t)continue;pts++;
     /* its own panel: the shape drawn on top at that point is of its own group (shapes overlap where they merge) */
     const top=ss.length?ss.reduce((p,q)=>{const zp=zS(p.el),zq=zS(q.el),lp=p.el.closest(LAYERS),lq=q.el.closest(LAYERS);
       const up=lp!==lq?!!(lp.compareDocumentPosition(lq)&Node.DOCUMENT_POSITION_FOLLOWING):zq!==zp?zq>zp:!!(p.el.compareDocumentPosition(q.el)&Node.DOCUMENT_POSITION_FOLLOWING);return up?q:p}):null,mine=og!=null&&top&&top.grp===og&&!t;if(mine)own++;
     const edge=t&&shells.some(s=>xx>=s.r.l-4&&xx<s.r.r+4&&y>=s.r.t-4&&y<s.r.b+4);
     const k=(A._oaKind||"old")+(t?" under new text"+(edge?" (panel edge)":""):mine?" in its own new panel":" over another new panel");kinds[k]=(kinds[k]||0)+9;
     if(!worst||worst._own&&!mine)worst={_own:!!mine,old:cls(x.el)+" '"+x.txt+"'",kind:A._oaKind||"?",over:t?"text "+cls(t.el)+" in "+t.win:"panel "+cls(ss[0].piece),at:[Math.round(xx),Math.round(y)],oldIn:(A.parentNode&&A.parentNode.id)+" z"+zOf(A)+" #"+[...A.parentNode.children].indexOf(A),ogrp:A._oaGrp,kids:[...A.parentNode.children].map(x=>(x._oaOld?"OLD:"+x._oaKind+":"+x._oaGrp:x._grp||x.className)+(x.style.zIndex?"@"+x.style.zIndex:"")),backs:backs.length,
      nwin:t&&t.A?(()=>{const o=t.A._oaOwner,sh=o&&o._oaShell;const B=t.A.firstElementChild,v=I(RB(t.A),RB(B)),ws=t.A._ws;return{win:v&&[v.l,v.t,v.r,v.b].map(Math.round),ws0:ws&&[ws[0].l,ws[0].T,ws[0].r,ws[0].B,ws[0].t].map(Math.round),wsN:ws&&[ws[ws.length-1].l,ws[ws.length-1].T,ws[ws.length-1].r,ws[ws.length-1].B].map(Math.round),nws:ws&&ws.length,
        tr:t.A.style.transform+" | "+getComputedStyle(t.A).transform+" | "+getComputedStyle(B).transform,ownerShell:sh?(sh.isConnected?(sh.parentNode.id+" "+sh.className+" "+JSON.stringify(fill(sh))):"gone"):"none",bare:[...(o?o.classList:[])].join(".")}})():null,
      under:shells.filter(s=>xx>=s.r.l-12&&xx<s.r.r+12&&y>=s.r.t-12&&y<s.r.b+12).map(s=>s.el.className+" "+s.grp+" #"+[...s.el.parentNode.children].indexOf(s.el)+" "+[s.r.l,s.r.t,s.r.r,s.r.b].map(Math.round))}}}}
  return{area:pts*9,own:own*9,worst,kinds}};
 const groupBtn=g=>document.querySelector(`#tabs button[data-g="${CSS.escape(g)}"]`);
 /* go to a view (a), then change to b: b is {g} (a first-row tab click) or {v} (a second-row click) */
 const goA=async a=>{if(OA.tab()!==a){const g=OA.groupOf(a),gb=groupBtn(g);if(gb&&OA.groupOf(OA.tab())!==g){gb.click();await settle()}if(OA.tab()!==a){const b=document.querySelector(`#subtabs button[data-t="${CSS.escape(a)}"]`);if(b)b.click();else OA.go(a);await settle()}}await sleep(250)};
 const goB=b=>{if(b.g){const gb=groupBtn(b.g);if(gb)gb.click()}else{const x=document.querySelector(`#subtabs button[data-t="${CSS.escape(b.v)}"]`);if(x)x.click();else OA.go(b.v)}};
 const viewAnims=()=>document.getAnimations().filter(x=>{const t=x.effect&&x.effect.target;return t&&t.closest&&t.closest("#oa-shapes,#oa-win,#oa-old,#oa-flat")&&(x.playState==="running"||x.pending)});
 /* the capture: the page in memory as a picture, decoded here; luminance per rect */
 const capture=async()=>{const r=await pywebview.api.selftest_capture(innerWidth,innerHeight,.5);if(!r||!r.ok)throw Error("capture: "+(r&&r.why));
  const bin=atob(r.data),u=new Uint8Array(bin.length);for(let i=0;i<bin.length;i++)u[i]=bin.charCodeAt(i);const bm=await createImageBitmap(new Blob([u],{type:"image/png"}));
  const cv=new OffscreenCanvas(bm.width,bm.height),g=cv.getContext("2d",{willReadFrequently:true});g.drawImage(bm,0,0);const k=bm.width/innerWidth,img=g.getImageData(0,0,bm.width,bm.height);bm.close&&bm.close();return{img,k,ms:r.ms}};
 const lum=(C,q)=>{const{img,k}=C,W=img.width,H=img.height,d=img.data,x0=Math.max(0,Math.round(q.l*k)),x1=Math.min(W,Math.round(q.r*k)),y0=Math.max(0,Math.round(q.t*k)),y1=Math.min(H,Math.round(q.b*k));let n=0,s=0,s2=0;
  const hs=new Float64Array(256),hn=new Uint32Array(256);
  for(let y=y0;y<y1;y++)for(let x=x0;x<x1;x++){const i=(y*W+x)*4,L=.2126*d[i]+.7152*d[i+1]+.0722*d[i+2];n++;s+=L;s2+=L*L;const b=Math.min(255,L|0);hn[b]++;hs[b]+=L}if(!n)return null;const m=s/n;
  /* the fill: the median luminance and the mean of the pixels within 12 of it (the panel's own colour, not its text) */
  let c=0,med=0;for(let b=0;b<256;b++){c+=hn[b];if(c*2>=n){med=b;break}}let fs=0,fn=0;for(let b=Math.max(0,med-12);b<=Math.min(255,med+12);b++){fs+=hs[b];fn+=hn[b]}
  let f=fn?fs/fn:m,own=0;if(q.skip&&q.skip.length){let ps=0,pn=0;const sk=q.skip.map(r=>({l:r.l*k,t:r.t*k,r:r.r*k,b:r.b*k}));
   for(let y=y0;y<y1;y++)for(let x=x0;x<x1;x++){const X=x+.5,Y=y+.5;if(sk.some(r=>X>=r.l&&X<r.r&&Y>=r.t&&Y<r.b))continue;const i=(y*W+x)*4;ps+=.2126*d[i]+.7152*d[i+1]+.0722*d[i+2];pn++}
   if(pn>=40){f=ps/pn;own=pn}}
  return{m,sd:Math.sqrt(Math.max(0,s2/n-m*m)),n,f,own}};
 const change=async(a,b,name)=>{const C={name,from:a};try{await goA(a);if(OA.tab()!==a){C.skipped="could not reach "+a;return C}
  /* run 1: overlay, every frame */
  let go=true,f0=null,last=performance.now();C.frames=0;C.maxArea=0;C.maxOwn=0;C.maxOther=0;C.msOver=0;C.framesOver=0;C.kinds={};const tick=()=>{if(!go)return;try{const now=performance.now(),dt=now-last;last=now;
    if(busy()){if(f0==null)f0=now;C.frames++;const F=frame();C.maxOwn=Math.max(C.maxOwn,F.own);C.maxArea=Math.max(C.maxArea,F.area);const oth=F.area-F.own;if(oth>C.maxOther||C.worst==null&&F.worst){if(oth>C.maxOther){C.maxOther=oth;C.worstAt=Math.round(now-f0)}C.worst=F.worst}for(const[k,v]of Object.entries(F.kinds))C.kinds[k]=Math.max(C.kinds[k]||0,v);
     if(oth>LIM.area){C.framesOver++;C.msOver+=dt;if(C.firstOver==null)C.firstOver=Math.round(now-f0);C.lastOver=Math.round(now-f0)}}}catch(e){errs.push(name+": "+e.message);go=false;return}requestAnimationFrame(tick)};
  requestAnimationFrame(tick);goB(b);await settle();go=false;C.to=OA.tab();C.msOver=Math.round(C.msOver);
  /* run 2: frozen one 240 Hz frame before its end (its last frame on the screen), captured; played to its end, captured at rest */
  if(!opt.noBright){await goA(a);const t0=performance.now();goB(b);let an=[];for(let i=0;i<240;i++){await raf();an=viewAnims();const ref=an.find(x=>x.currentTime!=null);if(ref&&ref.currentTime>=120)break;if(!an.length&&performance.now()-t0>2500)break}
   if(!an.length){C.bright={skipped:"no change ran"};await settle()}
   else{const all=document.getAnimations().filter(x=>(x.playState==="running"||x.pending)&&x.effect&&isFinite(x.effect.getTiming().duration));
    const ps=new Set();for(const sh of document.querySelectorAll("#oa-shapes>.oa-shell,#oa-flat>.oa-shell")){if(sh._oaPiece)ps.add(sh._oaPiece);for(const p of sh._pend||[])ps.add(p.el)}
    /* frozen FRZ ms before its end: every shape and window within a hair of its last place (a frame earlier, the last
       hundredths of a pixel of travel read as a brightness change on a small bright chip's text) */
    const FRZ=+(opt.frz||.5);
    for(const x of all){const t=x.effect.getTiming();try{x.pause();x.currentTime=Math.max(0,(+t.delay||0)+(+t.duration)-FRZ)}catch(e){}}
    await raf();await raf();let E=null,why=null;try{E=await capture()}catch(e){why=String(e.message||e)}
    const DG=(window.__selftest||{}).olDiag,dg=sel=>[...document.querySelectorAll(sel)].filter(e=>{const q=e.getBoundingClientRect();return q.bottom>780&&q.top<innerHeight}).slice(0,6).map(e=>{const q=e.getBoundingClientRect();return[e.textContent.replace(/\s+/g," ").trim().slice(0,70),Math.round(q.left),Math.round(q.top),Math.round(q.width),Math.round(q.height),e.closest("#oa-win,#oa-shapes,#oa-old,#main")?.id,getComputedStyle(e).color,getComputedStyle(e).font.slice(0,40),+getComputedStyle(e).opacity,q.top.toFixed(2)]});
    if(DG)C.diagEnd={win:dg("#oa-win "+DG),old:dg("#oa-shapes "+DG+",#oa-old "+DG),real:dg("#main "+DG)};
    const held=all.every(x=>x.playState==="paused");for(const x of all)try{x.play()}catch(e){}
    /* after the hand-over: no CSS transition may run on the new screen's boxes (a shadow, colour or opacity fading in
       once the shapes are gone reads as the panels' brightness changing after the animation) */
    const trs=new Map(),LOOKP=/^(box-shadow|opacity|background|background-color|color|filter|border|border-color|outline|outline-color)$/;
    {const t1=performance.now()+450;while(performance.now()<t1){for(const a of document.getAnimations()){if(!(typeof CSSTransition!=="undefined"&&a instanceof CSSTransition))continue;const tg=a.effect&&a.effect.target;
      if(!tg||!main.contains(tg)||!LOOKP.test(a.transitionProperty))continue;const k=cls(tg)+" "+a.transitionProperty;trs.set(k,(trs.get(k)||0)+1)}await raf()}}
    await settle();await sleep(300);let Rr=null;try{Rr=E?await capture():null}catch(e){why=String(e.message||e)}
    /* the panels: every new piece with a shell, and every painted box of the new screen inside the view (cards inside a
       block that came in through a window, the board's cards), at rest */
    for(const el of main.querySelectorAll(".card,.lcard,.kpi,.tcard,.hit,section,[class*='card'],.sheet,.oapl-c,[class*='oapl']")){if(ps.size>=80)break;const q=el.getBoundingClientRect();if(q.width<24||q.height<24||q.bottom<0||q.top>innerHeight)continue;
     const cs=getComputedStyle(el);if(cs.backgroundImage==="none"&&/rgba\(0, 0, 0, 0\)|transparent/.test(cs.backgroundColor))continue;ps.add(el)}
    if(DG)C.diagRest=dg("#main "+DG);
    const V=VR(),P=[];if(E&&Rr)for(const el of ps){if(!el.isConnected)continue;const q=I(RB(el),V);if(!q)continue;const rad=parseFloat(getComputedStyle(el).borderTopLeftRadius)||0,m=Math.max(6,rad*.7+2);
     const z={l:q.l+m,t:q.t+m,r:q.r-m,b:q.b-m};if(z.r-z.l<8||z.b-z.t<8)continue;
     /* the fill itself: the panel's own pixels outside its children's boxes (padding and gaps), widened by 2 px for
        anti-aliasing; with fewer than 40 such pixels, the median of all of them */
     z.skip=[...el.children].slice(0,60).map(c=>RB(c)).filter(c=>c.r>c.l&&c.b>c.t).map(c=>({l:c.l-2,t:c.t-2,r:c.r+2,b:c.b+2}));
     const e1=lum(E,z),r1=lum(Rr,z);if(!e1||!r1)continue;
     /* its rim and shadow: a band from 10 px outside its box to 3 px inside, all four sides (clipped to the view) */
     const B0=RB(el),rimOf=C=>{let s=0,n=0;for(const z of[{l:B0.l-10,r:B0.r+10,t:B0.t-10,b:B0.t+3},{l:B0.l-10,r:B0.r+10,t:B0.b-3,b:B0.b+10},{l:B0.l-10,r:B0.l+3,t:B0.t+3,b:B0.b-3},{l:B0.r-3,r:B0.r+10,t:B0.t+3,b:B0.b-3}]){const w=I(z,V);if(!w||w.r-w.l<2||w.b-w.t<2)continue;const u=lum(C,w);if(u){s+=u.m*u.n;n+=u.n}}return n?s/n:null};
     const re=rimOf(E),rr=rimOf(Rr),dr=re!=null&&rr!=null?+(rr-re).toFixed(2):0;
     P.push({el,piece:cls(el),dr,dm:+(r1.f-e1.f).toFixed(2),dmean:+(r1.m-e1.m).toFixed(2),dsd:+(r1.sd-e1.sd).toFixed(2),end:+e1.f.toFixed(1),rest:+r1.f.toFixed(1),op:+chainOp(el).toFixed(2)})}
    P.sort((x,y)=>Math.abs(y.dm)-Math.abs(x.dm));
    /* the worst panel's parts (what in it changed), for the report */
    if(P.length&&Math.abs(P[0].dm)>LIM.bright&&P[0].el)try{const pr=[];for(const d of P[0].el.querySelectorAll("*")){const q=I(RB(d),V);if(!q||q.r-q.l<4||q.b-q.t<4)continue;const e1=lum(E,q),r1=lum(Rr,q);if(!e1||!r1)continue;
      pr.push({el:cls(d),dm:+(r1.m-e1.m).toFixed(1),w:Math.round((q.r-q.l)*(q.b-q.t)),end:+e1.m.toFixed(0),rest:+r1.m.toFixed(0)})}pr.sort((x,y)=>Math.abs(y.dm)*y.w-Math.abs(x.dm)*x.w);P[0].parts=pr.slice(0,5);
      const q0=I(RB(P[0].el),V),bands=[];for(let y=q0.t;y<q0.b;y+=6){const z={l:q0.l,r:q0.r,t:y,b:Math.min(q0.b,y+6)},e1=lum(E,z),r1=lum(Rr,z);if(e1&&r1&&Math.abs(r1.m-e1.m)>2)bands.push([Math.round(y),+(r1.m-e1.m).toFixed(1)])}P[0].bands=bands.slice(0,30);if(DG){const rows=[];for(let y=q0.b-30;y<Math.min(innerHeight,q0.b+8);y+=2){const z={l:q0.l,r:q0.r,t:y,b:y+2},e1=lum(E,z),r1=lum(Rr,z);rows.push([y,e1&&+e1.m.toFixed(1),r1&&+r1.m.toFixed(1)])}P[0].rows=rows;
       const sc=document.getElementById("scroller");P[0].sc=sc&&[RB(sc).t,RB(sc).b,sc.clientHeight,sc.scrollTop];P[0].V=V}if(bands.length){const wb=bands.reduce((a,b)=>Math.abs(b[1])>Math.abs(a[1])?b:a);P[0].atRest=document.elementsFromPoint((q0.l+q0.r)/2,wb[0]+3).slice(0,6).map(e=>cls(e)+(getComputedStyle(e).position!=="static"?"@"+getComputedStyle(e).position:""))}P[0].rect=[q0.l,q0.t,q0.r,q0.b].map(Math.round)}catch(e){}
    for(const p of P)delete p.el;
    C.bright={held,why,trans:[...trs.keys()].slice(0,8),maxDr:Math.max(0,...P.map(p=>Math.abs(p.dr||0))),worstRim:P.slice().sort((x,y)=>Math.abs(y.dr||0)-Math.abs(x.dr||0)).slice(0,2).map(p=>({piece:p.piece,dr:p.dr})),panels:P.length,maxDm:P.length?Math.abs(P[0].dm):0,maxDsd:Math.max(0,...P.map(p=>Math.abs(p.dsd))),worst:P.slice(0,3),ms:E&&[E.ms,Rr&&Rr.ms]};
    C.bright.ok=!why&&held&&!trs.size&&C.bright.maxDm<=LIM.bright&&C.bright.maxDsd<=LIM.spread}}
  C.ok=C.maxOther<=LIM.area&&(!C.bright||C.bright.skipped!=null||C.bright.ok)}catch(e){errs.push(name+": "+String(e&&e.stack||e));C.ok=false}return C};
 const gs=[...document.querySelectorAll("#tabs button[data-g]")].map(b=>b.dataset.g).filter(g=>g!=="Settings"),first=g=>{try{return OA.leaves(g).filter(n=>n!=="Graph"&&!/^Selftest/.test(n))}catch(e){return[]}};
 const seq=[];if(opt.seq)seq.push(...opt.seq);else{
  /* first row, in tab order and back; Plan also from Today and Overview */
  for(let i=0;i+1<gs.length;i++){const a=first(gs[i])[0];if(a)seq.push([a,{g:gs[i+1]},gs[i]+" > "+gs[i+1]])}
  const last=first(gs[gs.length-1])[0];if(last&&gs[0])seq.push([last,{g:gs[0]},gs[gs.length-1]+" > "+gs[0]]);
  for(const g of["Today","Overview"])if(gs.includes(g)&&gs.includes("Plan")&&g!==gs[gs.indexOf("Plan")-1])seq.push([first(g)[0],{g:"Plan"},g+" > Plan"]);
  if(gs.includes("Plan")&&gs.includes("Overview"))seq.push([first("Plan")[0],{g:"Overview"},"Plan > Overview"]);
  /* second row: the first two views of every group, all of Plan's in order */
  if(!opt.firstOnly)for(const g of gs){const L=first(g);if(g==="Plan"){for(let i=0;i+1<L.length;i++)seq.push([L[i],{v:L[i+1]},L[i]+" > "+L[i+1]])}else if(L.length>1)seq.push([L[0],{v:L[1]},L[0]+" > "+L[1]])}}
 for(const[a,b,name]of seq){if(!a)continue;out.changes.push(await change(a,b,name||(a+" > "+(b.g||b.v))))}
 const cs=out.changes.filter(c=>!c.skipped);out.errors=errs;
 out.summary={changes:cs.length,maxArea:Math.max(0,...cs.map(c=>c.maxArea||0)),maxOwn:Math.max(0,...cs.map(c=>c.maxOwn||0)),maxOther:Math.max(0,...cs.map(c=>c.maxOther||0)),withOverlay:cs.filter(c=>(c.maxOther||0)>LIM.area).length,msOver:cs.reduce((t,c)=>t+(c.msOver||0),0),maxDm:Math.max(0,...cs.map(c=>c.bright&&c.bright.maxDm||0)),maxDsd:Math.max(0,...cs.map(c=>c.bright&&c.bright.maxDsd||0)),
  overlayBad:cs.filter(c=>(c.maxOther||0)>LIM.area).map(c=>c.name),brightBad:cs.filter(c=>c.bright&&c.bright.skipped==null&&!c.bright.ok).map(c=>c.name)};
 out.table=cs.map(c=>[c.name,c.maxOther,c.maxOwn,c.msOver,c.bright?(c.bright.skipped?"-":c.bright.maxDm+"/"+c.bright.maxDsd):"-",c.ok?"ok":"FAIL"]);
 out.ok=cs.length>=8&&!errs.length&&cs.every(c=>c.ok);return out};"""
_OVERLAY_ONLY_JS = r"""(async()=>{const sleep=ms=>new Promise(r=>setTimeout(r,ms));for(let i=0;i<150&&!(window.D&&D.entities);i++)await sleep(100);
 for(let i=0;i<100&&OA.loading();i++)await sleep(50);await sleep(800);
 try{const bk=document.getElementById("book"),want=(window.__selftest||{}).book;if(want&&bk.value!==want){bk.value=want;bk.dispatchEvent(new Event("change"));for(let i=0;i<100&&cur!==want;i++)await sleep(100);await sleep(500)}
  window.__overlayLim=(window.__selftest||{}).olim||null;const r={book:cur};window.__partial=r;const sq=(window.__selftest||{}).olSeq||null,fo=!!(window.__selftest||{}).olFirst;
  await pywebview.api.selftest_resize(1400,900);await sleep(900);r.w1400=await __overlay({seq:sq,firstOnly:fo});(r.steps=[]).push("w1400");
  if(!(window.__selftest||{}).olOne){await pywebview.api.selftest_resize(2560,1300);await sleep(1200);r.w2560=await __overlay({seq:sq,firstOnly:fo})}else r.w2560={ok:true,skipped:"one width"}
  window.__result=r}
 catch(e){window.__result={ok:false,why:String(e&&e.stack||e)}}})();"""

_HOLD_JS = r"""window.__hold=async()=>{const sleep=ms=>new Promise(r=>setTimeout(r,ms)),main=document.getElementById("main"),MO=OA.motion,errs=[],ho={cases:[]};
 const click=n=>{const g=OA.groupOf(n);const gb=document.querySelector(`#tabs button[data-g="${CSS.escape(g)}"]`);if(gb&&OA.groupOf(OA.tab())!==g)gb.click();
  const b=document.querySelector(`#subtabs button[data-t="${CSS.escape(n)}"]`);if(b)b.click();else if(OA.tab()!==n)OA.go(n)};
 const waitLoad=async()=>{for(let i=0;i<100&&OA.loading();i++)await sleep(50);await sleep(60)};
 if(!MO||MO.mode()!=="full"){ho.ok=true;ho.skipped=MO?MO.mode():"no motion";return ho}
 const mk=(name,ms,many)=>{if(OA.views().some(v=>v.name===name))return;OA.view({name,group:"Stats",order:90,load:()=>new Promise(r=>setTimeout(()=>r({ok:1}),window.__holdFast?0:ms)),
  render:()=>many?Array.from({length:20},(_,i)=>`<div class="card" style="display:inline-block;width:56px;height:28px;margin:3px;padding:4px">${i+1}</div>`).join("")
   :`<div class="card"><h3>${OA.esc(name)}</h3><p class="mute">Slow view probe</p></div><div class="card"><p>Second card</p></div>`})};
 const run=async(name,ms,many)=>{mk(name,ms,many);click("Overview");await waitLoad();await sleep(700);
  const r={name,ms,frames:0,sawLoading:false,held:0,loadShown:0,arrive:null,emptied:null,oldRunsAtEmpty:null,holdGone:null,shownAfter:0,chromeBefore:null,chromeAfter:null};
  const t0=performance.now();let go=true,prevCh=0;
  const tick=()=>{if(!go)return;try{const t=Math.round(performance.now()-t0),l=document.getElementById("oa-old"),n=l?l.children.length:0,ld=!!main.querySelector(".oa-loading"),hold=main.classList.contains("oa-hold"),ch=MO.running("chrome");r.frames++;
   if(ld){r.sawLoading=true;if(hold&&n)r.held++;if(!hold)r.loadShown++}
   else if(r.sawLoading){if(r.arrive==null){r.arrive=t;r.chromeBefore=prevCh;r.chromeAfter=ch}
    if(n&&r.emptied==null)r.shownAfter++;if(!n&&r.emptied==null){r.emptied=t;r.oldRunsAtEmpty=MO.running("view-old")}
    if(!hold&&r.holdGone==null)r.holdGone=t}
   prevCh=ch}catch(e){errs.push("hold probe: "+e.message);go=false;return}requestAnimationFrame(tick)};
  requestAnimationFrame(tick);click(name);await sleep(ms+1000);go=false;await waitLoad();return r};
 window.__holdFast=0;
 for(const[name,ms,many]of[["Selftest slow 900",900,0],["Selftest slow 1400",1400,0],["Selftest slow many",900,1],["Selftest slow title",150,0]]){
  try{ho.cases.push(await run(name,ms,many))}catch(e){errs.push("hold run: "+e.message)}}
 window.__holdFast=1;click("Overview");await waitLoad();await sleep(500);
 /* scale (review finding 5): a 2,000-row list is copied into its window and laid again as the old screen with only what
    is on screen (about 21,000 elements per 1,200 chapters were copied in full before) */
 {const sc={};ho.scale=sc;if(!OA.views().some(v=>v.name==="Selftest big"))OA.view({name:"Selftest big",group:"Stats",order:91,
   render:()=>`<div class="card"><h3>Selftest big</h3><table class="tbl"><tbody>${Array.from({length:2000},(_,i)=>`<tr><td>${i+1}</td><td><button class="pbtn" id="stb${i}" data-stp="${i}">Row ${i+1}</button></td></tr>`).join("")}</tbody></table></div>`});
  click("Selftest big");await sleep(120);const a=(MO.lastCost()||{}).nodes||{};sc.into={main:a.main,win:a["oa-win"],old:a["oa-old"]};
  /* review finding 8: mid-change the copies hold no id and nothing focusable, and a lookup in #main (30-planning.js
     refocus) finds and focuses the real control */
  {const L=[...document.querySelectorAll("#oa-win,#oa-old,#oa-shapes")];sc.copies=L.reduce((n,l)=>n+l.querySelectorAll("button").length,0);
   sc.copyIds=L.reduce((n,l)=>n+l.querySelectorAll("[id]").length,0);sc.copyInert=L.every(l=>l.inert);
   const b=document.getElementById("main").querySelector('[data-stp="3"]');if(b)b.focus();sc.focusReal=!!b&&document.activeElement===b;if(b)b.blur()}
  await sleep(700);
  click("Overview");await sleep(120);const b=(MO.lastCost()||{}).nodes||{};sc.back={main:b.main,win:b["oa-win"],old:b["oa-old"]};await waitLoad();await sleep(700)}
 const C=n=>ho.cases.find(c=>c.name===n)||{},a=C("Selftest slow 900"),b=C("Selftest slow 1400"),m=C("Selftest slow many"),t=C("Selftest slow title");
 ho.checks={
  held:a.sawLoading&&a.held>0&&a.arrive!=null&&a.shownAfter>0,
  notWipedMidMorph:a.emptied!=null&&a.oldRunsAtEmpty===0,
  expiredShowsLoading:b.sawLoading&&b.loadShown>0&&b.arrive!=null,
  oldNeverBack:b.arrive!=null&&b.shownAfter===0,
  blockEndsHold:m.arrive!=null&&m.holdGone!=null&&m.holdGone-m.arrive<=50,
  titleKeepsGliding:t.arrive!=null&&t.arrive<380&&t.chromeBefore>0&&t.chromeAfter>0,
  copiesCapped:ho.scale.into.main>6000&&ho.scale.into.win>0&&ho.scale.into.win<1500&&ho.scale.back.old>0&&ho.scale.back.old<1500,
  copiesInert:ho.scale.copies>0&&ho.scale.copyIds===0&&ho.scale.copyInert&&ho.scale.focusReal};
 ho.errors=errs;ho.ok=Object.values(ho.checks).every(Boolean)&&!errs.length;return ho};"""
_HOLD_ONLY_JS = r"""(async()=>{const sleep=ms=>new Promise(r=>setTimeout(r,ms));for(let i=0;i<150&&!(window.D&&D.entities);i++)await sleep(100);
 for(let i=0;i<100&&OA.loading();i++)await sleep(50);await sleep(800);
 try{const r={book:cur};r.hold=await __hold();window.__result=r}catch(e){window.__result={ok:false,why:String(e&&e.stack||e)}}})()"""

FIRST_VISIT_CEILING = {"firstMoved": 100, "maxAll": 30, "fps": 240}
_FIRST_VERDICT_JS = r"""window.__firstVerdict=(first,ceil)=>{const v={ceil,over:[],ceilOk:true,worst:null};
 for(const c of first||[]){const p=c.present||{},fm=p.firstMoved,mx=p.maxAll,nm=c.name;
  if(fm==null||mx==null){v.ceilOk=false;v.over.push(nm+": not measured ("+(p.why||"no swaps")+")");continue}
  if(!v.worst||fm>v.worst.firstMoved)v.worst={name:nm,firstMoved:fm,maxAll:mx,fps:p.fps};
  const hit=fm>ceil.firstMoved||mx>ceil.maxAll||(p.fps||0)<ceil.fps;if(hit)v.ceilOk=false;
  if(!c.ok||hit)v.over.push(nm+" "+fm+" / "+mx+" ms, "+p.fps+" fps"+(hit?" (OVER THE CEILING)":""))}
 v.warn=v.over.length?"first visit after start over the 50 / 12 ms gate (a warning; fails only over "+ceil.firstMoved+" / "+ceil.maxAll+" ms or under "+ceil.fps+" fps): "+v.over.join("; "):null;return v};
"""
_FRAMES_JS = r"""window.__frames=async(opt)=>{opt=opt||{};
 const sleep=ms=>new Promise(r=>setTimeout(r,ms)),raf=()=>new Promise(r=>requestAnimationFrame(r)),MO=OA.motion,out={changes:[]},errs=[];
 const go=n=>{const g=OA.groupOf(n);const gb=document.querySelector(`#tabs button[data-g="${CSS.escape(g)}"]`);if(gb&&OA.groupOf(OA.tab())!==g)gb.click();
  if(OA.tab()===n)return;const b=document.querySelector(`#subtabs button[data-t="${CSS.escape(n)}"]`);if(b)b.click();else OA.go(n)};
 const waitLoad=async()=>{for(let i=0;i<120&&OA.loading();i++)await sleep(50)};
 const views=OA.views().map(v=>v.name),pick=g=>{try{return OA.leaves(g).find(n=>views.includes(n)&&n!=="Graph"&&!/^Selftest/.test(n))}catch(e){return null}};
 const stats=pick("Stats")||"Overview",story=views.includes("Characters")?"Characters":pick("Story")||"Today";
 const COMP=new Set(["transform","translate","scale","rotate","opacity","offset","composite","easing","computedOffset"]);
 const q=(a,p)=>a.length?a[Math.min(a.length-1,Math.floor(a.length*p))]:0;
 const hasLoaf=(PerformanceObserver.supportedEntryTypes||[]).includes("long-animation-frame");
 async function change(name,from,to){go(from);await waitLoad();await sleep(700);const D=(MO.tokens().warp||440);
  const before=new Set(document.getAnimations()),dts=[],ren=[],loaf=[];let on=true,prev=0,t0=0;
  const ch=new MessageChannel();let pend=0;ch.port1.onmessage=()=>{if(pend){ren.push(performance.now()-pend);pend=0}};
  const po=hasLoaf?new PerformanceObserver(l=>{for(const e of l.getEntries())loaf.push({start:e.startTime,dur:+e.duration.toFixed(1),block:+(e.blockingDuration||0).toFixed(1),
   style:e.styleAndLayoutStart?+(e.startTime+e.duration-e.styleAndLayoutStart).toFixed(1):null,scripts:(e.scripts||[]).slice(0,3).map(s=>(s.sourceFunctionName||s.invoker||"?").slice(0,40)+" "+Math.round(s.duration))})}):null;
  if(po)try{po.observe({type:"long-animation-frame",buffered:false})}catch(e){}
  const tick=ts=>{if(!on)return;if(prev)dts.push([ts-prev,ts-t0]);prev=ts;pend=performance.now();ch.port2.postMessage(0);requestAnimationFrame(tick)};
  const api=window.pywebview&&pywebview.api,tr=opt.present!==false&&api&&api.selftest_trace?await api.selftest_trace(true,!!(window.__selftest||{}).detail).catch(e=>({ok:false,why:String(e)})):null;if(tr&&tr.ok)await sleep(120);
  await raf();t0=performance.now();performance.mark("oa-fr-click",{startTime:t0});if(!opt.noRaf)requestAnimationFrame(tick);go(to);await raf();
  /* eighteenth pass: the change's animations are listed 0.4 of the run after the click, not two frames after it.
     document.getAnimations() recalculates the style of every animated element, and run in the second frame it put the
     probe's own main-thread work (a forced style pass over ~200 animated elements, then a main frame and a commit) right
     between the first presented frame and the first moved one (detail trace: a 4 ms main frame at 62 ms, the first moved
     frame 14 ms after the first). The user's app never calls it. Every run of the change has started by then (one clock,
     one duration; a union's tiles take over at HAND = 90 ms on the union's start time) */
  await sleep(Math.round(D*.4));
  const an=document.getAnimations().filter(a=>!before.has(a)&&a.effect&&a.effect.getTiming().iterations!==Infinity&&!(a.transitionProperty&&/color|background|border|shadow|fill|stroke/.test(a.transitionProperty)));
  const lay=an.map(a=>{const t=a.effect.target;return t&&t.closest?t.closest("#oa-shapes,#oa-flat,#oa-under,#oa-win,#oa-old,.oa-rims,.titlerow,#subrow,#tabs,.tabs"):null});
  await waitLoad();await sleep(Math.round(D*.6)+250);on=false;if(po)po.disconnect();
  /* what the animations animate is read after the run, not while it starts (eleventh pass: reading the keyframes of
     229-268 animations two frames after the click put the self-test's own main-thread work inside the change; warm
     Today > Overview at 1,400 px missed 3 of 6 full runs before, 1 of 5 after (by 0.01 ms)) */
  const props={},odd=[],byLayer={};for(const[i,a]of an.entries()){let ks=[];try{ks=[...new Set(a.effect.getKeyframes().flatMap(k=>Object.keys(k)))].filter(k=>!COMP.has(k))}catch(e){}
   const t=a.effect.target,who=t?(t.id||(typeof t.className==="string"?t.className:"")||t.tagName).toString().slice(0,40):"?";
   const k=ks.length?ks.join("+"):"transform/opacity";props[k]=(props[k]||0)+1;{const L=lay[i],lk=L?(L.id?"#"+L.id:"."+String(L.className).split(" ")[0]):"other";byLayer[lk]=(byLayer[lk]||0)+1}if(ks.length&&odd.length<12)odd.push(who+": "+ks.join("+")+(a.transitionProperty?" (transition)":""))}
  const st0=Math.min(...an.map(a=>a.startTime).filter(x=>x!=null))-t0;
  const sw=tr&&tr.ok?await api.selftest_trace(false).catch(e=>({ok:false,why:String(e)})):tr;try{performance.clearMarks("oa-fr-click")}catch(e){}
  /* the change's frames: the first one (render + plan) apart, then every frame up to the end of the run */
  const fi=dts.findIndex(x=>x[1]>0),first=fi>=0?dts[fi][0]:0,anim=dts.filter((x,i)=>i>fi&&x[1]<=first+D+20).map(x=>+x[0].toFixed(2)),s=anim.slice().sort((a,b)=>a-b);
  const rs=ren.slice(fi+1,fi+1+anim.length).sort((a,b)=>a-b);
  const C={name,frames:s.length,firstMs:+first.toFixed(1),p50:+q(s,.5).toFixed(2),p95:+q(s,.95).toFixed(2),max:+(s[s.length-1]||0).toFixed(2),over12:s.filter(x=>x>12).length,over42:s.filter(x=>x>4.2).length,
   renderP50:+q(rs,.5).toFixed(2),renderP95:+q(rs,.95).toFixed(2),renderMax:+(rs[rs.length-1]||0).toFixed(2),anims:an.length,byLayer,props,notCompositor:odd,loaf:loaf.filter(e=>e.start>t0+first).slice(0,4)};
  /* presented frames (the frames the screen shows, from the GPU process's swaps): from the first one after the shapes'
     clock starts to the end of the run; the gap that ends with the first moved frame (render + first raster, like
     firstMs above) apart, reported as startGap */
  if(sw&&sw.ok&&isFinite(st0)){const s0=sw.swaps.filter(x=>x>=st0&&x<=st0+D),g=s0.slice(1).map((x,i)=>+(x-s0[i]).toFixed(2)),gs=g.slice(1).sort((a,b)=>a-b);
   const pre=sw.swaps.filter(x=>x<st0),sg=g.length?g[0]:null;
   C.present={frames:gs.length,fps:+(1000*s0.length/D).toFixed(0),p50:+q(gs,.5).toFixed(2),p95:+q(gs,.95).toFixed(2),max:+(gs[gs.length-1]||0).toFixed(2),over12:gs.filter(x=>x>12).length,
    startMs:+st0.toFixed(1),startGap:sg,sw0:sw.swaps.filter(x=>x>=-3&&x<=st0+40).map(x=>+x.toFixed(1)),clickGap:pre.length?+(s0[0]-pre[pre.length-1]).toFixed(2):null};if(sw.detail)C.detail=sw.detail;if(sw.dump)C.dump=sw.dump;try{C.cost=MO.lastCost&&MO.lastCost();const P=MO.lastPlan&&MO.lastPlan();if(P)C.plan={acts:P.acts,tiles:P.tiles,unions:P.unions,unionMiss:P.unionMiss,groups:P.groups,leaving:P.leaving,still:P.still,text:P.text,open:P.open,js:P.js}}catch(e){}
   /* 240 Hz on any screen: at least 240 presented frames a second while the shapes move, and no gap over 12 ms. (A p95
      of 4.2 ms would ask for 360 Hz on a 360 Hz screen: its gaps come in steps of 2.78 ms, so one missed refresh is 5.6) */
   /* the whole change from the click (fourth pass, 2026-12-19): the first moved frame (the swap after the one that shows
      the shapes at their start) on screen within 50 ms of the click, and no gap between presented frames over 12 ms
      from there to rest, the start stall included (before, the gate began after it and passed while the user felt it) */
   C.present.firstMoved=s0.length>1?s0[1]:null;C.present.maxAll=g.length?Math.max(...g):null;
   C.present.wholeOk=C.present.firstMoved!=null&&C.present.firstMoved<=50&&C.present.maxAll<=12;
   C.present.ok=gs.length>0&&C.present.fps>=240&&C.present.max<=12&&C.present.wholeOk;
   /* a change that misses keeps its gaps and swap times (ms from the click), so a miss can be told apart */
   if(!C.present.ok){C.present.gaps=g;C.present.swaps=s0.map(x=>+x.toFixed(1))}
   /* wall against CPU time of the frame-making threads in the first 120 ms (where a miss's time went) */
   C.present.cpu=sw.cpu}
  else C.present={ok:false,why:sw?sw.why||(isFinite(st0)?"no swaps":"no start time"):"not measured",names:sw&&sw.names};

  C.at=Date.now();C.bg=[...before].filter(a=>a.playState==="running").length;
  C.rafOk=C.frames>0&&C.p95<=17;C.ok=C.present.ok&&C.rafOk;out.changes.push(C);return C}
 /* idle: the same probe for 600 ms with nothing moving (what the window gives at rest) */
 {go("Today");await waitLoad();await sleep(600);const d=[];let p=0,on=true;const t=ts=>{if(!on)return;if(p)d.push(ts-p);p=ts;requestAnimationFrame(t)};requestAnimationFrame(t);await sleep(600);on=false;d.sort((a,b)=>a-b);
  out.idle={frames:d.length,p50:+q(d,.5).toFixed(2),p95:+q(d,.95).toFixed(2),max:+(d[d.length-1]||0).toFixed(2)}}
 /* ninth pass (2026-12-20): the sequence runs twice. The first pass (out.first: every screen's first visit at this
    width) is measured on its own; the gate's set (out.changes) is the second, warm pass. A first visit compiles GPU
    programs on a cold shader cache (first start ever: self-tests use a fresh profile) and, even with the cache warm,
    loads 6 of them from it on the first change of every app start (3 for the page's MSAA tiles, 3 for the title
    row's pill windows) and runs the change's script cold: 20-35 ms more. That part is not fixed (a full-opacity warm
    page under the page is never rastered: it is covered), so out.firstOk stays in the gate */
 try{const seq=opt.seq||[["Today","Overview"],["Overview",stats],[stats,story],[story,"Today"],["Overview","Today"]];
  if(opt.first!==false){for(const[a,b]of seq)if(a!==b){const c=await change(a+" > "+b,a,b);out.changes.pop();c.first=true;(out.first||(out.first=[])).push(c)}}
  /* eleventh pass: a warm change that misses only on presented frames (rAF fine) while the renderer's main thread lost
     >= 4 ms to not running in its first 120 ms (trace: wall minus thread CPU time of its tasks; 1-3 ms in passing
     changes) was slowed by load outside the app (other programs on the CPU), so it is measured once more. Both
     attempts are kept (attempts, out.retried, frames.warmRetried): a retry never passes silently */
  const wait=(x,th)=>{const r=((x.present||{}).cpu||{})[th];return r?+(r.wall-r.cpu).toFixed(1):null};
  const att=x=>({firstMoved:x.present.firstMoved,maxAll:x.present.maxAll,fps:x.present.fps,startMs:x.present.startMs,startGap:x.present.startGap,rendererWaitMs:wait(x,"CrRendererMain"),gpuWaitMs:wait(x,"CrGpuMain"),ok:x.ok});
  out.retried=[];
  for(const[a,b]of seq)if(a!==b){const nm=a+" > "+b,c=await change(nm,a,b),w=wait(c,"CrRendererMain");
   if(!c.ok&&c.rafOk&&opt.retry!==false&&w!=null&&w>=4){out.changes.pop();const r=await change(nm,a,b);r.retried=true;r.attempts=[att(c),att(r)];
    out.retried.push(nm+": "+r.attempts.map((x,i)=>"attempt "+(i+1)+" "+x.firstMoved+" / "+x.maxAll+" ms (renderer waited "+x.rendererWaitMs+" ms)"+(x.ok?" ok":" missed")).join(", "))}}}
 catch(e){errs.push(String(e&&e.stack||e))}
 const cs=out.changes,all=cs.flatMap(c=>[c]);out.summary={p50:Math.max(0,...cs.map(c=>c.p50)),p95:Math.max(0,...cs.map(c=>c.p95)),max:Math.max(0,...cs.map(c=>c.max)),
  renderP95:Math.max(0,...cs.map(c=>c.renderP95)),idleP95:out.idle?out.idle.p95:null,firstMax:Math.max(0,...cs.map(c=>c.firstMs)),present:{p50:Math.max(0,...cs.map(c=>c.present.p50||0)),p95:Math.max(0,...cs.map(c=>c.present.p95||0)),max:Math.max(0,...cs.map(c=>c.present.max||0)),
   minFps:Math.min(...cs.map(c=>c.present.fps||0)),startGapMax:Math.max(0,...cs.map(c=>c.present.startGap||0)),firstMovedMax:Math.max(0,...cs.map(c=>c.present.firstMoved||0)),maxAll:Math.max(0,...cs.map(c=>c.present.maxAll||0)),wholeOk:cs.every(c=>c.present.wholeOk),ok:cs.every(c=>c.present.ok)},rafOk:cs.every(c=>c.rafOk),notCompositor:[...new Set(all.flatMap(c=>c.notCompositor.map(x=>x.replace(/^[^:]*: /,""))))]};
 out.width=innerWidth;out.loafSupported=hasLoaf;out.errors=errs;out.warmOk=cs.length>=4&&cs.every(c=>c.ok)&&!errs.length;
 out.firstOk=!out.first||out.first.every(c=>c.ok);if(out.first)out.summary.first=out.first.map(c=>[c.name,c.present.firstMoved,c.present.maxAll,c.present.fps,!!c.ok]);
 /* thirteenth pass (measuring): per warm change [name, first moved, largest gap, fps, animations, start ms, motion script ms] */
 out.summary.warm=cs.map(c=>[c.name,c.present.firstMoved,c.present.maxAll,c.present.fps,c.anims,c.present.startMs,c.cost?+((c.cost.before||0)+(c.cost.after||0)).toFixed(1):null]);
 /* eleventh pass: the first visit is a warning under a regression ceiling (FIRST_VISIT_CEILING in app.py); the warm
    pass keeps the 50 / 12 gate */
 const fv=__firstVerdict(out.first,window.__firstCeil);out.firstCeilOk=fv.ceilOk;out.firstWarn=fv.warn;out.firstWorst=fv.worst;out.firstCeil=fv.ceil;
 out.ok=out.warmOk&&out.firstCeilOk;return out}
/* menus and dialogs (ninth pass, 2026-12-20): the book picker's menu and a dialog, each opened and closed, measured like
   a screen change: presented frames from the press (DevTools trace) at 240 a second or more, the first moved frame within
   50 ms of the press and no gap over 12 ms to rest; plus every animated property that is not transform or opacity */
window.__popFrames=async()=>{const sleep=ms=>new Promise(r=>setTimeout(r,ms)),raf=()=>new Promise(r=>requestAnimationFrame(r)),api=window.pywebview&&pywebview.api,out={items:[]},errs=[];
 const q=(a,p)=>a.length?a[Math.min(a.length-1,Math.floor(a.length*p))]:0,COMP=new Set(["transform","translate","scale","rotate","opacity","offset","composite","easing","computedOffset"]);
 const esc=()=>document.dispatchEvent(new KeyboardEvent("keydown",{key:"Escape",bubbles:true,cancelable:true}));
 async function one(name,act){await sleep(600);const before=new Set(document.getAnimations());
  const tr=api&&api.selftest_trace?await api.selftest_trace(true,!!(window.__selftest||{}).popDetail).catch(e=>({ok:false,why:String(e)})):null;if(tr&&tr.ok)await sleep(120);
  /* NOVELKIT_POP_DETAIL=1 (measuring only): every timer set or fired while the item runs, with where it was set */
  const PD=!!(window.__selftest||{}).popDetail,TM=[],st0_=window.setTimeout;let t0=0;
  if(PD)window.setTimeout=function(f,d,...x){const at=performance.now()-t0,w=(new Error().stack||"").split("\n").slice(2,4).map(l=>l.trim().slice(0,90)).join(" < "),e={set:+at.toFixed(1),d:+d||0,w};TM.push(e);
   return st0_.call(window,typeof f==="function"?function(){e.fired=+(performance.now()-t0).toFixed(1);return f.apply(this,arguments)}:f,d,...x)};
  await raf();t0=performance.now();performance.mark("oa-fr-click",{startTime:t0});act();await raf();await raf();
  /* window.__oaDiag (by hand): where each corner window, the copy and the panel are, a frame after the press */
  if(window.__oaDiag){const d=[];for(const sh of document.querySelectorAll(".oa-rims>div")){const W=sh._oaWinBox;if(!W)continue;const rr=e=>{const b=e.getBoundingClientRect();return[b.left,b.top,b.right,b.bottom].map(Math.round)};
    const k=W.copy.parentElement;d.push({el:sh._oaBody.className,body:rr(sh._oaBody),copy:rr(W.copy),wins:W.wins.map(rr),K:rr(k),kt:k.style.transform,wt:W.wins.map(w=>w.style.transform+"|"+getComputedStyle(w).transform),pos:getComputedStyle(W.copy).position,op:W.copy.offsetParent&&W.copy.offsetParent.className,anims:W.anims.map(a=>a.playState)})}(out.diag||(out.diag=[])).push({name,d})}
  const an=document.getAnimations().filter(a=>!before.has(a)&&a.effect&&a.effect.getTiming().iterations!==Infinity),D=Math.max(0,...an.map(a=>+a.effect.getTiming().duration||0));
  const props={};for(const a of an){let ks=[];try{ks=[...new Set(a.effect.getKeyframes().flatMap(k=>Object.keys(k)))].filter(k=>!COMP.has(k))}catch(e){}const k=ks.length?ks.join("+"):"transform/opacity";props[k]=(props[k]||0)+1}
  await sleep(D+250);if(PD)window.setTimeout=st0_;const sw=tr&&tr.ok?await api.selftest_trace(false).catch(e=>({ok:false,why:String(e)})):tr;try{performance.clearMarks("oa-fr-click")}catch(e){}
  const st0=Math.min(...an.map(a=>a.startTime).filter(x=>x!=null))-t0,C={name,anims:an.length,dur:D,props};
  if(sw&&sw.ok&&isFinite(st0)&&D>0){const s0=sw.swaps.filter(x=>x>=st0&&x<=st0+D),g=s0.slice(1).map((x,i)=>+(x-s0[i]).toFixed(2)),gs=g.slice(1).sort((a,b)=>a-b);
   C.present={frames:gs.length,fps:+(1000*s0.length/D).toFixed(0),p95:+q(gs,.95).toFixed(2),max:+(gs[gs.length-1]||0).toFixed(2),startMs:+st0.toFixed(1),startGap:g.length?g[0]:null,
    firstMoved:s0.length>1?s0[1]:null,maxAll:g.length?Math.max(...g):null};
   C.present.wholeOk=C.present.firstMoved!=null&&C.present.firstMoved<=50&&C.present.maxAll<=12;C.present.ok=gs.length>0&&C.present.fps>=240&&C.present.max<=12&&C.present.wholeOk;
   /* NOVELKIT_POP_DETAIL=1 (measuring only): the swaps and the detail trace of an item with a long frame */
   if(sw.detail&&C.present.maxAll>6){C.present.swaps=s0.map(x=>+x.toFixed(1));C.detail=sw.detail;C.timers=TM.filter(e=>e.fired!=null&&e.fired<D)}}
  else C.present={ok:false,why:sw?sw.why||(D>0?"no start time":"nothing animated"):"not measured"};
  C.ok=!!C.present.ok;out.items.push(C);return C}
 /* twice, like the screen changes: the first pass (first opening in this window: GPU programs) is out.first, the gate's
    set the second */
 try{const bk=document.getElementById("book");
  for(let k=0;k<2;k++){if(k===1){out.first=out.items;out.items=[]}
   if(bk){await one("menu open",()=>bk.dispatchEvent(new MouseEvent("mousedown",{bubbles:true,cancelable:true})));await one("menu close",esc)}
   let p=null;await one("dialog open",()=>{p=OA.confirm("Selftest frames?")});await one("dialog close",esc);if(p)await p;
   await one("toast open",()=>OA.toast("Selftest frames toast"));
   /* thirteenth pass: the toast closes by itself a few seconds later; that close (9 runs) fell inside the next pass's
      "menu close" (start -83 to -97 ms, 150-245 fps) once openings took 440 ms. Wait until it is gone */
   for(let i=0;i<100&&document.querySelector("#oatoasts .oatoast");i++)await sleep(100);await sleep(300)}}
 catch(e){errs.push(String(e&&e.stack||e))}
 const it=out.items;out.firstSummary=(out.first||[]).map(c=>[c.name,c.present.firstMoved,c.present.maxAll,c.present.fps,!!c.ok]);out.firstOk=(out.first||[]).every(c=>c.ok);out.summary=Object.fromEntries(it.map(c=>[c.name,c.present.ok!==undefined&&c.present.firstMoved!==undefined?[c.present.firstMoved,c.present.maxAll,c.present.fps]:c.present.why]));
 out.notCompositor=[...new Set(it.flatMap(c=>Object.keys(c.props).filter(k=>k!=="transform/opacity")))];out.errors=errs;out.ok=it.length>=4&&it.every(c=>c.ok)&&!errs.length;return out}"""
_FRAMES_JS = (_FIRST_VERDICT_JS + "window.__firstCeil=" + "{" + ",".join(f'"{k}":{v}' for k, v in FIRST_VISIT_CEILING.items())
              + "};\n" + _FRAMES_JS)

_FRAMES_ONLY_JS = r"""(async()=>{const sleep=ms=>new Promise(r=>setTimeout(r,ms));for(let i=0;i<150&&!(window.D&&D.entities);i++)await sleep(100);
 for(let i=0;i<100&&OA.loading();i++)await sleep(50);await sleep(800);
 try{const bk=document.getElementById("book"),want=(window.__selftest||{}).book;if(want&&bk.value!==want){bk.value=want;bk.dispatchEvent(new Event("change"));for(let i=0;i<100&&cur!==want;i++)await sleep(100);await sleep(500)}
  /* the app's own warm-up after start (preload: data, pages, GPU pipelines) is done first, as for a user a few seconds in */
  const pw=performance.now();for(let i=0;i<120&&!(OA.preload&&OA.preload().drawn);i++)await sleep(100);await sleep(300);
  const r={book:cur,variants:{},warmWaitMs:Math.round(performance.now()-pw),preload:OA.preload&&OA.preload()},vs=(window.__selftest||{}).variants||[""];
  /* NOVELKIT_WARM_PROBES (measuring only): JS expressions run at idle on Today, each under a detail trace, so the GPU
     programs each one makes the GPU process load are listed (r.probes) before the screen changes run */
  for(const p of(window.__selftest||{}).probes||[]){const tr=await pywebview.api.selftest_trace(true,true,1500).catch(e=>({ok:false}));await sleep(150);performance.mark("oa-fr-click",{startTime:performance.now()});
   let ret;try{ret=await(0,eval)(p)}catch(e){ret="error "+String(e)}await sleep(500);const sw=tr&&tr.ok?await pywebview.api.selftest_trace(false).catch(e=>({ok:false})):{};
   (r.probes||(r.probes=[])).push({p:p.slice(0,80),ret,fxc:sw.detail&&sw.detail.fxc,pipes:sw.detail&&sw.detail.pipes});try{performance.clearMarks("oa-fr-click")}catch(e){}await sleep(300)}
  for(const[w,h]of[[1400,900],[2560,1300]]){await pywebview.api.selftest_resize(w,h);await sleep(1000);
   for(const v of vs){window.__oaVariant=v||null;try{for(let k=0;k<((window.__selftest||{}).reps||1);k++){const x=await __frames({seq:(window.__selftest||{}).seq||undefined,noRaf:!!(window.__selftest||{}).noRaf});const key=w+(v?" "+v:"");(r.variants[key]||(r.variants[key]=[])).push(x.summary);if(!v)r["w"+w]=x;else r["w"+w+" "+v]=x}}finally{window.__oaVariant=null}}
   if(r["w"+w]){const P=await __popFrames();r["w"+w].pop=P;r["w"+w].ok=r["w"+w].ok&&P.ok}}
  window.__result=r}catch(e){window.__result={ok:false,why:String(e&&e.stack||e)}}})()"""

_PILEUP_ONLY_JS = r"""(async()=>{const sleep=ms=>new Promise(r=>setTimeout(r,ms));for(let i=0;i<150&&!(window.D&&D.entities);i++)await sleep(100);
 for(let i=0;i<100&&OA.loading();i++)await sleep(50);await sleep(800);
 try{const bk=document.getElementById("book"),want=(window.__selftest||{}).book;if(want&&bk.value!==want){bk.value=want;bk.dispatchEvent(new Event("change"));for(let i=0;i<100&&cur!==want;i++)await sleep(100);await sleep(500)}
  const r={book:cur,width:innerWidth,chapters:+document.getElementById("at").max};r.pileup=await __pileup({quick:(window.__selftest||{}).quick,only:(window.__selftest||{}).only});
  if((window.__selftest||{}).wide){await pywebview.api.selftest_resize(1393,860);await sleep(900);r.pileupWide=await __pileup({seed:11,refresh:false,only:(window.__selftest||{}).only});r.wideWidth=innerWidth}
  window.__result=r}catch(e){window.__result={ok:false,why:String(e&&e.stack||e)}}})()"""


def _selftest_books(tmp: Path) -> list[Path]:
    """Two copies of the demo book with their own titles, plus a book that can't load."""
    import re
    import shutil
    paths = []
    for slug, title in (("alpha", "Selftest Alpha"), ("beta", "Selftest Beta")):
        shutil.copytree(DEMO, tmp / slug, ignore=shutil.ignore_patterns(".cache", "briefs", "bible.html"))
        cfg = tmp / slug / "book.yaml"
        cfg.write_text(re.sub(r"(?m)^title:.*$", f'title: "{title}"', cfg.read_text(encoding="utf-8")), encoding="utf-8")
        paths.append(tmp / slug)
    (tmp / "broken").mkdir()
    (tmp / "broken" / "book.yaml").write_text("title: [unclosed\n", encoding="utf-8")
    return paths + [tmp / "broken"]


def _selftest_real_books(tmp: Path) -> list[Path]:
    """Copies of the real books (read only from books/, written to the temp folder), for real-size screens."""
    import shutil
    from .book import list_books as real_list  # the book module's own: the self-test patches this module's name
    out = []
    # measuring only (twelfth pass, scale): NOVELKIT_SELFTEST_BOOK names a book folder (gen_big_book.py output) that
    # the pileup / cohere / frames / hold modes copy and open first
    extra = os.environ.get("NOVELKIT_SELFTEST_BOOK")
    if extra and (Path(extra) / "book.yaml").is_file():
        dst = tmp / ("big-" + Path(extra).name)
        shutil.copytree(extra, dst, ignore=shutil.ignore_patterns(".cache", "briefs", "bible.html"))
        out.append(dst)
    for p in real_list():
        dst = tmp / ("real-" + p.name)
        if not dst.exists():
            shutil.copytree(p, dst, ignore=shutil.ignore_patterns(".cache", "briefs", "bible.html", "backups", "for-reader"))
        out.append(dst)
    return out


_ST_PREFIX = "novelkit-selftest-"


def _sweep_old_selftest_dirs(max_age_s: float = 86400.0) -> list[str]:
    """Delete self-test temp folders left by a run that was killed (exactly the prefix, only in the temp folder, only
    folders older than max_age_s, so a self-test running right now in another process is never touched)."""
    import shutil
    import tempfile
    gone = []
    root = Path(tempfile.gettempdir())
    try:
        entries = list(os.scandir(root))
    except OSError:
        return gone
    now = time.time()
    for e in entries:
        try:
            if not e.name.startswith(_ST_PREFIX) or not e.is_dir(follow_symlinks=False):
                continue
            if now - e.stat(follow_symlinks=False).st_mtime < max_age_s:
                continue
            shutil.rmtree(e.path, ignore_errors=True)
            if not os.path.exists(e.path):
                gone.append(e.name)
        except OSError:
            continue
    return gone


def _guard_tmp(tmp: Path) -> None:
    """Remove the self-test's temp folder on every exit the process still gets to run code on: the normal return (the
    finally in selftest), an exception, sys.exit from any thread (atexit), and Ctrl+C, Ctrl+Break or the console
    closing (a console control handler, which Windows calls on its own thread even while the window's message loop
    holds the main thread). A hard kill runs nothing: the next self-test deletes that folder once it is a day old."""
    import atexit
    import shutil

    def clean(*_a):
        shutil.rmtree(tmp, ignore_errors=True)
        return 0

    atexit.register(clean)
    if sys.platform == "win32":
        try:
            import ctypes
            HANDLER = ctypes.WINFUNCTYPE(ctypes.c_int, ctypes.c_uint)

            def on_ctrl(kind):
                clean()
                return 0  # let the default handler end the process

            _ST["ctrl_handler"] = HANDLER(on_ctrl)  # kept alive for the life of the process
            ctypes.WinDLL("kernel32").SetConsoleCtrlHandler(_ST["ctrl_handler"], True)
        except Exception:
            _log()


def selftest(mode: str = "", show: bool = False) -> int:
    """Open the real window, drive the page with JS, print a JSON report, close the window. Uses temp copies of the
    demo book (books/ is never touched) and a dry-run scraper (Chrome is never opened). mode "pileup": only the
    screen-change stress run (__pileup), on copies of the real books, at 1280 and 1393 px wide."""
    import shutil
    import tempfile
    from unittest import mock

    _ST["t_enter"] = time.time() * 1000  # the app's own preparation starts here (startup phases, see _selftest)
    if not show:
        _HIDDEN["on"] = True
        _hide_setup()
    _sweep_old_selftest_dirs()
    tmp = Path(tempfile.mkdtemp(prefix=_ST_PREFIX))
    _guard_tmp(tmp)
    # app data, history and backups go to the temp folder too: the user's settings and appdata/ are never touched
    old = feat_store.configure(appdata=tmp / "appdata", backups=tmp / "backups", books=tmp)
    try:
        if mode in ("pileup", "pileup-quick", "cohere", "frames", "hold", "handover", "window", "overlay", "perf"):
            books = _selftest_real_books(tmp)
            _ST.update(books=books, tmp=tmp, quick=mode == "pileup-quick", cohere=mode == "cohere", frames=mode == "frames", hold=mode == "hold", handover=mode == "handover",
                       wingate=mode == "window", overlay=mode == "overlay")
            first = next((b for b in books if b.name.startswith("big-")), None) or next((b for b in books if b.name == "real-first-book"), books[0])
            with mock.patch.object(sys.modules[__name__], "list_books", return_value=books):
                return _selftest_perf(first) if mode == "perf" else _selftest_pileup(first)
        books = _selftest_books(tmp)
        _ST.update(books=books, tmp=tmp)
        with mock.patch.object(sys.modules[__name__], "list_books", return_value=books):
            return _selftest_smoke() if mode == "smoke" else _selftest(books[0])
    finally:
        feat_store.configure(**old)
        shutil.rmtree(tmp, ignore_errors=True)


# Extra page modules for the self-test: a good one (a view with a loader, an Overview card, an entity card hook),
# one that fails to parse, one that throws, and a view whose render throws. All must be skipped or contained.
_SELFTEST_MODULES = [
    {"name": "96-selftest-bad-view.js", "src": 'OA.view({name:"Selftest broken view",group:"Stats",order:9,render(){throw Error("render boom")}});'},
    {"name": "97-selftest-view.js", "src": '(function(){OA.view({name:"Selftest view",group:"Stats",load:()=>OA.call("settings.get"),'
     'render:(n,d)=>`<div class="card">Selftest view, dry ${d.dry}, as of ${n}</div>`});'
     'OA.overviewCard({order:1,render:n=>`<div class="chead"><h3>Selftest card</h3></div><p class="mute">as of ${n}</p>`});'
     'OA.entityCard((e,n)=>`<span class="selftest-ec"></span>`)})();'},
    {"name": "98-selftest-syntax.js", "src": "(function(){ this is not javascript"},
    {"name": "99-selftest-throws.js", "src": '(function(){throw new Error("selftest boom")})();'},
]


_ST: dict = {}  # the self-test's book list (the same list list_books returns) and temp folder


class _SelftestApi(Api):
    """The app's Api plus a probe the self-test's full-screen check uses."""

    def __init__(self, **kw):
        super().__init__(**kw)
        self._probe: dict = {}

    def selftest_more_books(self) -> dict:
        """Add two books with no chapters to the self-test's list: an empty copy of the demo (cards, no chapters, no
        plan) and one made by the new-book wizard's own action. Returns their paths."""
        import re
        import shutil
        tmp, books = _ST["tmp"], _ST["books"]
        empty = tmp / "empty"
        if not empty.exists():
            shutil.copytree(DEMO, empty, ignore=shutil.ignore_patterns(".cache", "briefs", "bible.html"))
            for sub in ("chapters", "facts", "summaries", "reader", "metrics"):
                shutil.rmtree(empty / sub, ignore_errors=True)
                (empty / sub).mkdir()
            for f in ("outline/plan.yaml",):
                (empty / f).unlink(missing_ok=True)
            cfg = empty / "book.yaml"
            cfg.write_text(re.sub(r"(?m)^title:.*$", 'title: "Selftest Empty"', cfg.read_text(encoding="utf-8")), encoding="utf-8")
            books.append(empty)
        made = self.x("extras.new_book", {"slug": "wizard", "title": "Selftest Wizard", "genre": "Fantasy"})
        wiz = tmp / "wizard"
        if wiz.is_dir() and wiz not in books:
            books.append(wiz)
        return {"empty": str(empty), "wizard": str(wiz), "made": made}

    def selftest_real_books(self) -> dict:
        """Add copies of the real books to the self-test's list; returns their paths (the biggest one first)."""
        tmp, books = _ST["tmp"], _ST["books"]
        real = _selftest_real_books(tmp)
        for b in real:
            if b not in books:
                books.append(b)
        real.sort(key=lambda b: b.name != "real-first-book")
        return {"paths": [str(b) for b in real]}

    def selftest_resize(self, w: int, h: int) -> dict:
        """Resize the self-test window without activating it. pywebview's resize calls SetWindowPos with only
        SWP_SHOWWINDOW, which makes the hidden window the foreground window (it took the user's keyboard focus in
        frames, cohere and pileup runs, 2026-12-19); here NOMOVE | NOZORDER | NOACTIVATE | NOOWNERZORDER."""
        import ctypes
        win = _ST["window"]
        form = getattr(win, "native", None)
        h_wnd = _CHROME.get("hwnd") or (int(form.Handle.ToInt64()) if form is not None else 0)
        if not h_wnd:
            win.resize(int(w), int(h))
            return {"ok": True}
        scale = float(getattr(form, "_scale", 1) or 1)
        u = ctypes.WinDLL("user32")  # an own instance: argtypes set here never touch other callers
        u.SetWindowPos.argtypes = [ctypes.c_void_p, ctypes.c_void_p, ctypes.c_int, ctypes.c_int, ctypes.c_int, ctypes.c_int, ctypes.c_uint]
        u.SetWindowPos(h_wnd, None, 0, 0, int(w * scale), int(h * scale), 0x0002 | 0x0004 | 0x0010 | 0x0200)
        return {"ok": True}

    def selftest_trace(self, on: bool, detail: bool = False, upto: float = 260.0) -> dict:
        """Presented frames, for the frames gate (third pass, 2026-12-19). on: start a DevTools trace of the window
        (only the compositor's frame events and the page's marks). off: stop it and return the times the GPU process
        swapped a frame to the screen, in ms after the page's last `oa-fr-click` mark. The trace stays in memory and
        is dropped here; nothing is written. {"ok": False} where the DevTools protocol can't be reached."""
        import json
        st = self.__dict__.setdefault("_trace", {"chunks": [], "done": threading.Event(), "subs": False})
        try:
            from System import Func, Type
            form = _ST["window"].native

            def call(method: str, params: dict):
                box: dict = {}

                def run():
                    try:
                        core = form.browser.webview.CoreWebView2
                        if not st["subs"]:
                            st["subs"] = True
                            core.GetDevToolsProtocolEventReceiver("Tracing.dataCollected").DevToolsProtocolEventReceived += (
                                lambda s, a: st["chunks"].append(a.ParameterObjectAsJson))
                            core.GetDevToolsProtocolEventReceiver("Tracing.tracingComplete").DevToolsProtocolEventReceived += (
                                lambda s, a: st["done"].set())
                        box["t"] = core.CallDevToolsProtocolMethodAsync(method, json.dumps(params))
                    except Exception as exc:  # noqa: BLE001
                        box["e"] = repr(exc)
                form.Invoke(Func[Type](lambda: run()))
                if "e" in box:
                    raise RuntimeError(box["e"])
                box["t"].Wait(10000)
            if on:
                st["chunks"].clear()
                st["done"].clear()
                cats = (os.environ.get("NOVELKIT_TRACE_CATS") or "viz,gpu,toplevel,blink.user_timing").split(",")
                if detail:  # where the start stall goes (fourth pass): raster per layer, main-thread phases
                    cats += ["cc", "devtools.timeline", "blink", "disabled-by-default-devtools.timeline", "benchmark", "gpu.dawn", "skia", "skia.gpu", "gpu.angle", "shaders", "gpu.graphite", "disabled-by-default-skia.gpu", "disabled-by-default-gpu.dawn", "disabled-by-default-skia"]
                st["detail"] = bool(detail)
                call("Tracing.start", {"traceConfig": {"recordMode": "recordUntilFull", "includedCategories": cats},
                                       "transferMode": "ReportEvents"})
                return {"ok": True}
            call("Tracing.end", {})
            st["done"].wait(15)
            ev = [e for c in st["chunks"] for e in json.loads(c).get("value", [])]
            st["chunks"].clear()
        except Exception as exc:  # noqa: BLE001
            return {"ok": False, "why": f"{type(exc).__name__}: {exc}"}
        marks = [e["ts"] for e in ev if e.get("name") == "oa-fr-click"]
        if not marks:
            return {"ok": False, "why": "no click mark in the trace", "events": len(ev)}
        t0 = marks[-1]
        dump = os.environ.get("NOVELKIT_TRACE_DUMP")  # measuring only (nineteenth pass): the raw events of each change
        if dump:
            n = self.__dict__["_dumps"] = self.__dict__.get("_dumps", 0) + 1
            keep = [e for e in ev if e.get("ph") in ("M", "P") or -20000 <= e.get("ts", t0) - t0 <= upto * 1000]
            Path(dump, f"tr{n:03d}.json").write_text(json.dumps({"t0": t0, "ev": keep}), encoding="utf-8")
        swaps = sorted(round((e["ts"] - t0) / 1000, 2) for e in ev if e.get("name") == "Display::DrawAndSwap" and e.get("ph") == "X" and e["ts"] >= t0)
        if not swaps:
            import collections
            return {"ok": False, "why": "no swaps", "names": collections.Counter(e.get("name") for e in ev).most_common(12)}
        out = {"ok": True, "swaps": swaps, "cpu": _trace_cpu(ev, t0)}
        if dump:
            out["dump"] = self.__dict__["_dumps"]
        if st.get("detail"):
            out["detail"] = _trace_detail(ev, t0, upto)
        return out

    # ---- measuring only (perf mode, 2026-12-21): every bridge call's time and answer size, and DevTools metrics ----
    def _plog(self, name: str, fn, *a):
        log = _ST.get("perflog")
        if log is None:
            return fn(*a)
        import json
        t = time.perf_counter()
        r = fn(*a)
        ms = (time.perf_counter() - t) * 1000
        try:
            size = len(json.dumps(r, ensure_ascii=False, default=str).encode("utf-8"))
        except Exception:  # noqa: BLE001
            size = -1
        log.append((name, round(ms, 2), size, a))
        return r

    def load(self, path: str) -> dict:
        return self._plog("load", super().load, path)

    def library(self) -> dict:
        return self._plog("library", super().library)

    def books(self) -> dict:
        return self._plog("books", super().books)

    def research(self) -> dict:
        return self._plog("research", super().research)

    def chapter(self, path: str, n: int) -> dict:
        return self._plog("chapter", super().chapter, path, n)

    def x(self, name: str, args: dict | None = None) -> dict:
        return self._plog("x:" + str(name), super().x, name, args)

    def selftest_metrics(self) -> dict:
        """The page's DevTools Performance.getMetrics (main-thread task, script, layout and style time as thread CPU
        seconds, JS heap, DOM nodes, listeners), for the perf mode. {"ok": False} where DevTools can't be reached."""
        import json
        try:
            from System import Func, Type
            form = _ST["window"].native
            box: dict = {}

            def run():
                try:
                    core = form.browser.webview.CoreWebView2
                    if not self.__dict__.get("_perf_on"):
                        self.__dict__["_perf_on"] = True
                        core.CallDevToolsProtocolMethodAsync("Performance.enable", json.dumps({"timeDomain": "threadTicks"}))
                    box["t"] = core.CallDevToolsProtocolMethodAsync("Performance.getMetrics", "{}")
                except Exception as exc:  # noqa: BLE001
                    box["e"] = repr(exc)
            form.Invoke(Func[Type](lambda: run()))
            if "e" in box:
                return {"ok": False, "why": box["e"]}
            if not box["t"].Wait(10000):
                return {"ok": False, "why": "timed out"}
            return {"ok": True, "m": {x["name"]: x["value"] for x in json.loads(box["t"].Result).get("metrics", [])}}
        except Exception as exc:  # noqa: BLE001
            return {"ok": False, "why": f"{type(exc).__name__}: {exc}"}

    def selftest_capture(self, w: float, h: float, scale: float = 0.5) -> dict:
        """The self-test window's page as a PNG (base64), through DevTools' Page.captureScreenshot, for the `overlay`
        mode's brightness check (seventeenth pass). Only this hidden window's own page is captured (never the screen);
        the picture is returned to the page, decoded there into numbers and dropped; nothing is written."""
        import json
        try:
            from System import Func, Type
            form = _ST["window"].native
            box: dict = {}
            params = {"format": "png", "fromSurface": True, "captureBeyondViewport": False,
                      "clip": {"x": 0, "y": 0, "width": float(w), "height": float(h), "scale": float(scale)}}

            def run():
                try:
                    box["t"] = form.browser.webview.CoreWebView2.CallDevToolsProtocolMethodAsync("Page.captureScreenshot", json.dumps(params))
                except Exception as exc:  # noqa: BLE001
                    box["e"] = repr(exc)
            t0 = time.perf_counter()
            form.Invoke(Func[Type](lambda: run()))
            if "e" in box:
                return {"ok": False, "why": box["e"]}
            if not box["t"].Wait(10000):
                return {"ok": False, "why": "capture timed out"}
            data = json.loads(box["t"].Result).get("data")
            return {"ok": bool(data), "data": data, "ms": round((time.perf_counter() - t0) * 1000, 1)}
        except Exception as exc:  # noqa: BLE001
            return {"ok": False, "why": f"{type(exc).__name__}: {exc}"}

    def selftest_probe(self, on: bool) -> dict:
        """on: start sampling the window's DWM cloak state and client size every ~1 ms. off: stop and return the
        samples [t ms since the epoch, cloaked, width, height] plus the full-screen cloak/reveal log."""
        import ctypes
        winmm = ctypes.WinDLL("winmm")
        if on:
            stop, rows = threading.Event(), []

            def run():
                h = _CHROME["hwnd"]
                st = _STAGE.get("s")
                winmm.timeBeginPeriod(1)
                try:
                    # Paced by the clock, not by sleep(0.001): Windows 11 may ignore timeBeginPeriod (power throttling),
                    # and then every sleep lasts a 15.6 ms tick and the probe sees too few samples. sleep(0) still
                    # hands the GIL to the bridge thread between samples.
                    # Columns: t, cloaked (the app's logical cloak), client w, h, the stage shows the app's picture,
                    # a taskbar is above the window in full screen (every 4th sample; the walk up the z-order costs).
                    nxt = time.perf_counter()
                    k, tb = 0, 0
                    while not stop.is_set():
                        if k % 4 == 0:
                            tb = int(bool(_FS["on"]) and _taskbar_over(h))
                        k += 1
                        rows.append([time.time() * 1000, int(_is_cloaked(h)), *_client_size(h), int(bool(st and st.showing())), tb])
                        nxt += 0.001
                        while time.perf_counter() < nxt and not stop.is_set():
                            time.sleep(0)
                finally:
                    winmm.timeEndPeriod(1)
            t = threading.Thread(target=run, daemon=True)
            self._probe = {"stop": stop, "rows": rows, "thread": t}
            t.start()
            # the switch's events are told apart by seq, not by time: the page's clock (timeOrigin + now) and Python's
            # time.time() can be a few ms apart, which once dropped a switch's "cloak" event (a false `fullscreen` fail)
            return {"ok": True, "seq": _FS["seq"]}
        p, self._probe = self._probe, {}
        if p:
            p["stop"].set()
            p["thread"].join(2)
        st = _STAGE.get("s")
        h = _CHROME["hwnd"]
        return {"samples": p.get("rows", []), "log": list(_FS["log"]), "stage": st.report() if st else None,
                "hz": _refresh_hz(h) if h else 0}

    def selftest_minimize(self, step: str) -> dict:
        """The minimize round trip without the bridge's SC_MINIMIZE: SW_SHOWMINNOACTIVE / SW_SHOWNOACTIVATE, so the
        hidden window never activates. Returns the window's state after the step (styles: the minimize animation needs
        WS_CAPTION, also in full screen)."""
        u, h = _u32(), _CHROME["hwnd"]
        if not h:
            return {"ok": False}
        mid = None
        if step == "min-mid":  # minimize during a morph: the same path as SC_MINIMIZE (without activating anything)
            st = _STAGE.get("s")
            mid = {"activeBefore": bool(st and (st.run is not None or st.hand is not None)), "cancelled": _stage_cancel("minimize")}
            u.ShowWindow(h, 7)
            mid.update(activeAfter=bool(st and (st.run is not None or st.hand is not None or st.shown)), hidden=bool(_FS["hidden"]))
        elif step == "min":
            u.ShowWindow(h, 7)
        elif step == "restore":
            u.ShowWindow(h, 4)
        style = int(u.GetWindowLongPtrW(h, -16) or 0)
        return {"ok": True, "iconic": bool(u.IsIconic(h)), "caption": (style & 0x00C00000) == 0x00C00000,
                "thickframe": bool(style & 0x00040000), "fullscreen": bool(_FS["on"]), "client": list(_client_size(h)),
                "anim": winmotion.anim_settings(), "mid": mid, **_rects(h)}

    def selftest_fs_hold(self) -> dict:
        """Full screen only: try to move and size the window off its monitor rect (as a snap or another app would) and
        read back where it is, its styles and whether DWM draws its non-client parts (shadow, frame)."""
        import ctypes
        u, h = _u32(), _CHROME["hwnd"]
        if not (h and _FS["on"]):
            return {"ok": False, "why": "not full screen"}
        m = _monitor_rect(h)
        held0 = _FS.get("held", 0)
        u.SetWindowPos(h, None, m.left + 40, m.top + 40, m.right - m.left - 80, m.bottom - m.top - 80, 0x0004 | 0x0010)
        nc = ctypes.c_int(1)
        _dwm().DwmGetWindowAttribute(h, 1, ctypes.byref(nc), 4)  # DWMWA_NCRENDERING_ENABLED
        style = int(u.GetWindowLongPtrW(h, -16) or 0)
        r = _rects(h)
        return {"ok": True, "rect": r.get("rect"), "monitor": r.get("monitor"), "held": _FS.get("held", 0) - held0,
                "thickframe": bool(style & 0x00040000), "caption": (style & 0x00C00000) == 0x00C00000, "ncRendering": bool(nc.value)}

    def selftest_stage_anim(self, on: bool) -> dict:
        """Pretend Windows' client-area animations are off (on=False) for the next switches, or back to the system's."""
        if on:
            os.environ.pop("NOVELKIT_STAGE_ANIM", None)
        else:
            os.environ["NOVELKIT_STAGE_ANIM"] = "0"
        return {"ok": True, "anim": winmotion.anim_settings()}


# Four page fixes of 2026-12-21, tried in the setup check on the temp copies. Waits for states, never for a time.
_FIXES_JS = r"""window.__fixGate=async()=>{const sleep=ms=>new Promise(r=>setTimeout(r,ms)),o={ok:false},q=s=>document.querySelector(s);
 const until=async f=>{for(let i=0;i<200;i++){const v=await f();if(v)return v;await sleep(50)}return null};
 const open=async n=>{OA.invalidate(n);OA.go(n);await sleep(60);return until(()=>OA.tab()===n&&!OA.loading())};
 const step=async(k,f)=>{try{o[k]=await f()}catch(e){o[k]="threw: "+String(e&&e.message||e)}};
 const book=OA.cur(),btn=v=>q(`.oamodal [data-oaclose="${v}"]`);
 /* X1: Remove on a link removes it, and the page's link opener does not see the button */
 await step("linkRemove",async()=>{const r=await OA.call("pub.link_add",{book,url:"https://www.royalroad.com/fiction/12345/selftest"});if(!r||!r.ok)return"not added: "+JSON.stringify(r);
  await open("Links");const b=await until(()=>q('#main [data-pb-lrm][data-pb-lurl*="/12345"]'));if(!b)return"no Remove button";if(b.closest("[data-url]"))return"Remove also opens the link";
  b.click();const y=await until(()=>btn("yes"));if(!y)return"no question";y.click();
  return!!await until(async()=>!(await OA.call("pub.links",{book})).links.some(l=>l.url.includes("/12345")))||"still in the list"});
 /* X4: a saved idea note is still there after a redraw */
 await step("ideaNote",async()=>{const r=await OA.call("ideas.add",{text:"Selftest idea"});if(!r||!r.id)return"not added";const f=()=>q(`#main [data-il-notes="${r.id}"]`);
  try{await open("Ideas");const t=await until(f);if(!t)return"no notes field";t.value="kept note";t.dispatchEvent(new Event("input",{bubbles:true}));t.dispatchEvent(new Event("change",{bubbles:true}));
   if(!await until(async()=>(await OA.call("ideas.list")).cards.some(c=>c.id===r.id&&c.notes==="kept note")))return"not saved";
   await sleep(100);q('#main [data-il-sort]:not(.on)').click();const n=await until(()=>{const e=f();return e&&e!==t&&e});if(!n)return"not redrawn";
   return n.defaultValue==="kept note"||"the old note came back"}finally{await OA.call("ideas.remove",{id:r.id})}});
 /* X5: two edits in a row in a branch both count */
 await step("branchEdits",async()=>{const L=()=>OA.call("whatif.list",{path:book}),d=await L(),two=[1,2].map(i=>String(d.last_written+900+i));
  const r=await OA.call("whatif.save",{path:book,branch:{name:"Selftest branch",chapters:Object.fromEntries(two.map(c=>[c,{title:"Selftest"}]))}});if(!r||!r.branch)return"not made";const id=r.branch.id;
  try{await open("What-if");const s=await until(()=>q(`#main [data-wf-sel="${id}"]`));if(!s)return"branch not shown";s.click();
   const bs=await until(()=>{const x=two.map(c=>q(`#main [data-wf-drop="${c}"]`)),on=q(`#main [data-wf-sel="${id}"].on`);return on&&x.every(Boolean)&&x});if(!bs)return"no buttons";
   bs.forEach(b=>b.click());const ys=await until(()=>{const x=[...document.querySelectorAll('.oamodal [data-oaclose="yes"]')];return x.length===2&&x});if(!ys)return"no questions";ys.forEach(b=>b.click());const has=async()=>{const b=(await L()).branches.find(x=>x.id===id);return two.map(c=>c in b.chapters)};
   return!!await until(async()=>!(await has()).some(Boolean))||"one edit was undone: "+JSON.stringify(await has())}finally{await OA.call("whatif.delete",{path:book,id})}});
 /* X13: closing the window asks while a dialog holds typed text, and "Keep editing" keeps it */
 await step("closeAsks",async()=>{const m=OA.modal('<textarea id="oafixT"></textarea>',{title:"Selftest"}),t=q("#oafixT");
  try{t.value="typed";t.dispatchEvent(new Event("input",{bubbles:true}));window.__oaEditClose();const n=await until(()=>btn("no"));if(!n)return"closed without asking";n.click();
   if(!await until(()=>!btn("no")))return"the question stayed";return(t.isConnected&&t.value==="typed")||"the text is gone"}finally{t.value="";m.close(null)}});
 OA.go("Today");o.ok=["linkRemove","ideaNote","branchEdits","closeAsks"].every(k=>o[k]===true);return o}"""


# The setup check (`python novel.py app --check`, `--selftest smoke`): every registered view opens on a copy of the demo
# book with no JS error and something on the page. No timing or motion gates, so it means the same on any PC.
_SMOKE_JS = r"""(async()=>{const sleep=ms=>new Promise(r=>setTimeout(r,ms)),errs=[],out={};
 window.addEventListener("error",e=>errs.push(String(e.message)));
 window.addEventListener("unhandledrejection",e=>errs.push("unhandled promise: "+String(e.reason&&e.reason.message||e.reason)));
 try{for(let i=0;i<300&&!(typeof D!=="undefined"&&D&&D.entities&&window.OA&&OA.views);i++)await sleep(100);
  if(!(typeof D!=="undefined"&&D&&D.entities&&window.OA&&OA.views)){window.__result={ok:false,why:"the page did not load a book in 30 s",errors:errs};return}
  await sleep(600);const main=document.getElementById("main"),seen=[],failed=[],late=[];
  const click=n=>{const g=OA.groupOf(n);if(g==="Settings"){if(OA.tab()!==n)document.getElementById("oagear").click();return}
   const gb=document.querySelector(`#tabs button[data-g="${CSS.escape(g)}"]`);if(gb&&OA.groupOf(OA.tab())!==g)gb.click();
   const b=document.querySelector(`#subtabs button[data-t="${CSS.escape(n)}"]`);if(b)b.click();else if(OA.tab()!==n)OA.go(n)};
  const waitLoad=async()=>{for(let i=0;i<200&&OA.loading();i++)await sleep(50);await sleep(120)};
  out.landing=OA.tab();out.book=(D.book&&D.book.title)||D.title||null;out.chapters=(D.chapters||[]).length;out.entities=D.entities.length;
  for(const v of OA.views()){const e0=errs.length;click(v.name);await sleep(60);await waitLoad();if(OA.tab()!==v.name){OA.go(v.name);await sleep(60);await waitLoad()}
   /* a loaded PC can be between two pages at this moment: wait up to 5 s for text (a screen that stays empty still fails) */
   const w0=performance.now();for(let i=0;i<100&&!main.innerText.trim();i++)await sleep(50);const waited=Math.round(performance.now()-w0);if(waited>40)late.push([v.name,waited]);
   const r={name:v.name,opened:OA.tab()===v.name,chars:main.innerText.trim().length,errors:errs.slice(e0),viewError:!!main.querySelector(".oa-verr,.oaw-verr")};
   seen.push(v.name);if(!(r.opened&&r.chars>0&&!r.errors.length&&!r.viewError))failed.push(r)}
  out.fixes=await window.__fixGate();
  out.views=seen.length;out.failed=failed;out.late=late;out.moduleErrors=OA.errors().map(e=>e.module+": "+(e.error||e.message||""));out.errors=errs;
  out.ok=seen.length>0&&out.fixes.ok&&!failed.length&&!out.moduleErrors.length&&!errs.length;window.__result=out
 }catch(e){window.__result={ok:false,why:"the check script threw: "+String(e&&e.stack||e),errors:errs}}})()"""


WINDOW_WAIT = 120  # seconds a self-test gives the window to come up (pywebview's own calls give up after 20)


def _await_window(window, secs: float = WINDOW_WAIT) -> None:
    """Wait until the self-test's window is up. On a loaded PC that can take longer than the 20 s after which every
    pywebview call raises. Only patience: the startup gates measure the real times."""
    end = time.time() + secs
    for event in (window.events.shown, window.events.loaded):
        if not event.wait(max(0.1, end - time.time())):
            raise RuntimeError(f"the window did not open within {secs:g} s")


def _close_selftest(window, result) -> None:
    """Close the self-test's window. When it never came up, destroy() raises too and webview.start() would wait forever:
    then print the report and end the process with an error (2026-12-22: `frames` hung until its caller's time limit)."""
    import json
    try:
        window.destroy()
        return
    except Exception:
        _log()
    print(json.dumps(result if isinstance(result, dict) else {"ok": False, "why": "the window did not open"}, indent=1), flush=True)
    if _ST.get("tmp"):
        import shutil
        shutil.rmtree(_ST["tmp"], ignore_errors=True)
    os._exit(1)


def _selftest_smoke() -> int:
    """The setup check: the real window, out of sight, on copies of the demo book. Prints JSON; 0 when every view opened."""
    import json
    import webview
    window = _open_window("Keystone (setup check)", _SelftestApi(dry_scrape=True))
    _ST["window"] = window
    result: dict = {"ok": False, "why": "timed out"}

    def drive():
        nonlocal result
        t0 = time.time()
        try:
            time.sleep(1.0)
            _await_window(window)
            window.evaluate_js(_FIXES_JS + ";0")
            window.evaluate_js(_SMOKE_JS)
            t_end = time.time() + 240
            while time.time() < t_end:
                time.sleep(0.2)
                got = window.evaluate_js("window.__result||null")
                if got:
                    result = got
                    break
        except Exception as exc:  # report, never hang
            result = {"ok": False, "why": f"{type(exc).__name__}: {exc}"}
        finally:
            if isinstance(result, dict):
                result["seconds"] = round(time.time() - t0, 1)
            _close_selftest(window, result)

    webview.start(drive, **_app_identity(), **_profile_kw())
    print(json.dumps(result, indent=1))
    return 0 if isinstance(result, dict) and result.get("ok") is True else 1


def _selftest_pileup(book: Path) -> int:
    """Only the screen-change stress run, on real-size books. Prints JSON, closes the window. 0 when every run is ok."""
    import json
    import webview
    window = _open_window("Keystone (self-test, screen changes)", _SelftestApi(dry_scrape=True))
    _ST["window"] = window
    result: dict = {"ok": False, "why": "timed out"}

    def drive():
        nonlocal result
        fg, hid = _FgWatch(), None
        try:
            time.sleep(1.0)
            _await_window(window)
            hid = _hidden_check(window, {})
            window.evaluate_js("window.__selftest=" + json.dumps({"book": str(book), "wide": not _ST.get("quick"), "quick": bool(_ST.get("quick")), "only": os.environ.get("NOVELKIT_PILEUP_ONLY") or "", "hoOnly": os.environ.get("NOVELKIT_HANDOVER_ONLY") or "", "hoDiag": bool(os.environ.get("NOVELKIT_HANDOVER_DIAG")), "reps": int(os.environ.get("NOVELKIT_SURF_REPS") or 2)}))
            if _ST.get("frames"):
                variants = [v for v in (os.environ.get("NOVELKIT_FRAME_VARIANTS") or "").split(",")]
                window.evaluate_js("Object.assign(window.__selftest," + json.dumps({"variants": variants or [""], "reps": int(os.environ.get("NOVELKIT_FRAME_REPS") or 1), "detail": os.environ.get("NOVELKIT_FRAME_DETAIL") == "1", "noRaf": os.environ.get("NOVELKIT_FRAME_NORAF") == "1", "seq": json.loads(os.environ.get("NOVELKIT_FRAME_SEQ") or "null"),
                                                                       "probes": json.loads(Path(os.environ["NOVELKIT_WARM_PROBES"]).read_text(encoding="utf-8")) if os.environ.get("NOVELKIT_WARM_PROBES") else []}) + ")")
                window.evaluate_js(_FRAMES_JS)
                window.evaluate_js(_FRAMES_ONLY_JS)
            elif _ST.get("hold"):
                window.evaluate_js(_HOLD_JS)
                window.evaluate_js(_HOLD_ONLY_JS)
            elif _ST.get("handover"):
                window.evaluate_js(_HANDOVER_JS)
                window.evaluate_js(_HANDOVER_ONLY_JS)
            elif _ST.get("overlay"):
                window.evaluate_js("Object.assign(window.__selftest," + json.dumps({"olim": {"area": OVERLAY_MAX, "bright": BRIGHT_MAX, "spread": BRIGHT_SPREAD},
                                   "olSeq": json.loads(os.environ.get("NOVELKIT_OVERLAY_SEQ") or "null"), "olFirst": os.environ.get("NOVELKIT_OVERLAY_FIRST") == "1",
                                   "olOne": os.environ.get("NOVELKIT_OVERLAY_ONE") == "1", "olDiag": os.environ.get("NOVELKIT_OVERLAY_DIAG") or None}) + ")")
                window.evaluate_js(_OVERLAY_JS)
                window.evaluate_js(_OVERLAY_ONLY_JS)
            elif _ST.get("wingate"):
                window.evaluate_js(_WINDOW_JS)
                window.evaluate_js(_WINDOW_ONLY_JS)
            elif _ST.get("cohere"):
                window.evaluate_js(_COHERE_JS)
                window.evaluate_js(_COHERE_ONLY_JS)
            else:
                window.evaluate_js(_PILEUP_JS)
                window.evaluate_js(_PILEUP_ONLY_JS)
            # the budget: 300 s, 600 s for cohere (two widths plus 16 surface rounds took 341 s and more on a loaded
            # machine, 2026-12-20: the run timed out with no data). On a timeout the steps reached come back.
            t_end = time.time() + (600 if _ST.get("cohere") or _ST.get("overlay") else 480 if _ST.get("handover") else 900 if _ST.get("frames") and "," in (os.environ.get("NOVELKIT_FRAME_VARIANTS") or "") else 300)
            while time.time() < t_end:
                time.sleep(0.2)
                got = window.evaluate_js("window.__result||null")
                if got:
                    result = got
                    break
            else:
                part = window.evaluate_js("window.__partial?JSON.parse(JSON.stringify({steps:window.__partial.steps||[],keys:Object.keys(window.__partial)})):null")
                result = {"ok": False, "why": "timed out", "reached": part}
        except Exception as exc:
            result = {"ok": False, "why": f"{type(exc).__name__}: {exc}"}
        finally:
            if isinstance(result, dict):
                result["hidden"], result["foreground"] = hid or {"ok": False, "error": "not measured"}, fg.report()
            _close_selftest(window, result)

    webview.start(drive, **_app_identity(), **_profile_kw())
    print(json.dumps(result, indent=1))
    seen = isinstance(result, dict) and (result.get("hidden") or {}).get("ok") and (result.get("foreground") or {}).get("ok")
    if not isinstance(result, dict) or result.get("ok") is False:  # a timeout or a failed run: never exit 0
        return 1
    if _ST.get("wingate"):
        return 0 if (result.get("window") or {}).get("ok") and seen else 1
    if _ST.get("hold"):
        return 0 if isinstance(result, dict) and (result.get("hold") or {}).get("ok") and seen else 1
    if _ST.get("cohere") or _ST.get("frames") or _ST.get("handover") or _ST.get("overlay"):
        ok = isinstance(result, dict) and all((result.get(k) or {}).get("ok") for k in ("w1400", "w2560"))
        return 0 if ok and seen else 1
    ok = isinstance(result, dict) and (result.get("pileup") or {}).get("ok") and (result.get("pileupWide") or {}).get("ok")
    return 0 if ok and seen else 1


# Measuring only (`--selftest perf`, 2026-12-21 optimization pass): start-up, the page's own load (main script,
# each module), every screen's change (first visit after the preload and warm), the bridge calls behind them (time
# and answer size, logged in _SelftestApi), main-thread CPU while the app sits idle, memory after every screen, and
# the reader's scrolling and the chapter editor's typing. No gates: the numbers depend on the PC. Real-book copies
# (NOVELKIT_SELFTEST_BOOK adds a gen_big_book.py book and opens it first). Hidden like every self-test.
_PERF_JS = r"""(async()=>{const ST=window.setTimeout.bind(window),sleep=ms=>new Promise(r=>ST(r,ms)),api=pywebview.api,out={ok:false},P=window.__partial={steps:[]};
 const oR=window.requestAnimationFrame.bind(window),frame=()=>new Promise(r=>oR(t=>r(t)));
 const busy=()=>!!document.querySelector("#oa-win>div,#oa-shapes>div,#oa-flat>div,#oa-old>div,.oa-pill,.oa-pillbox,#oa-subbar");
 const met=async()=>{try{const r=await api.selftest_metrics();return r&&r.ok?r.m:null}catch(e){return null}};
 const K=["TaskDuration","ScriptDuration","LayoutDuration","RecalcStyleDuration","LayoutCount","RecalcStyleCount"];
 const delta=(a,b)=>{const o={};if(!a||!b)return null;for(const k of K)o[k.replace("Duration","Ms")]=+((b[k]-a[k])*(/Duration$/.test(k)?1000:1)).toFixed(1);return o};
 const mem=m=>m?{heapMB:+(m.JSHeapUsedSize/1048576).toFixed(1),heapTotalMB:+(m.JSHeapTotalSize/1048576).toFixed(1),nodes:m.Nodes,listeners:m.JSEventListeners,layoutObjects:m.LayoutObjects,documents:m.Documents}:null;
 const W={on:false,raf:0,to:0,iv:0};const oT=window.setTimeout,oI=window.setInterval,oRAF=window.requestAnimationFrame;
 window.requestAnimationFrame=function(f){if(W.on)W.raf++;return oRAF.call(window,f)};
 window.setTimeout=function(f,ms,...a){if(W.on)W.to++;return oT.call(window,f,ms,...a)};
 window.setInterval=function(f,ms,...a){if(W.on)W.iv++;return oI.call(window,f,ms,...a)};
 const settle=async(cap)=>{const t=performance.now();for(;performance.now()-t<(cap||6000);){if(!OA.loading()&&!busy()&&!OA.perf().busy)break;await sleep(40)}await sleep(300)};
 try{
  for(let i=0;i<300&&!("Today" in OA.perf().first);i++)await sleep(50);
  {let q=0;for(let i=0;i<200&&q<8;i++){await sleep(50);q=OA.perf().busy?0:q+1}}
  const p=OA.perf();out.startup={origin:p.origin,dom:p.dom,bridge:p.bridge,todayPaint:p.first.Today??null,idle:p.idle,book:cur,tab:OA.tab(),calls:p.calls.map(c=>c.name+":"+c.ms)};
  const nav=performance.getEntriesByType("navigation")[0]||{},T=typeof OA_T!=="undefined"?OA_T:null;
  out.load={responseEnd:Math.round(nav.responseEnd||0),domInteractive:Math.round(nav.domInteractive||0),dcl:Math.round(nav.domContentLoadedEventEnd||0),
   scriptStart:T?Math.round(T.s):null,mainScriptMs:T?+(T.mods-T.s).toFixed(1):null,modulesMs:T?+T.m.reduce((n,x)=>n+x[1],0).toFixed(1):null,
   firstRenderMs:T&&T.e?+(T.e-T.mods-T.m.reduce((n,x)=>n+x[1],0)).toFixed(1):null,modules:T?T.m.slice().sort((a,b)=>b[1]-a[1]):null,htmlChars:document.documentElement.outerHTML.length};
  P.steps.push("startup");
  const m0=await met();out.memStart=mem(m0);
  const tp=performance.now();for(let i=0;i<1500&&!OA.preload().ready;i++)await sleep(100);out.preload=Object.assign(OA.preload(),{waitedMs:Math.round(performance.now()-tp)});
  const m1=await met();out.preloadCpu=delta(m0,m1);P.steps.push("preload");
  /* idle: nothing touched for 5 s on a screen; the page's own rAF / timer calls and its main-thread CPU */
  const idle=async n=>{if(OA.tab()!==n){OA.go(n);await settle()}await sleep(1500);const a=await met(),an=document.getAnimations().filter(x=>x.playState==="running");
   W.raf=W.to=W.iv=0;W.on=true;await sleep(5000);W.on=false;const b=await met();
   return{screen:n,cpu:delta(a,b),raf:W.raf,timeouts:W.to,intervals:W.iv,runningAnimations:an.length,animNames:[...new Set(an.map(x=>x.animationName||(x.effect&&x.effect.target&&x.effect.target.className)||"?"))].slice(0,6).map(String)}};
  const names=new Set(OA.views().map(v=>v.name));
  out.idle=[];for(const n of["Today","Overview","Graph","Timeline","Chapters"])if(names.has(n))out.idle.push(await idle(n));P.steps.push("idle");
  /* every screen: OA.go(n) (one change), the main thread's block, the first frame with the content, the end of the motion */
  const visit=async n=>{await settle();await sleep(250);const a=await met(),c0=OA.perf().calls.length,t0=performance.now();let block=null,content=null,done=null;
   OA.go(n);const f1=await frame();block=+(f1-t0).toFixed(1);
   for(let i=0;i<600;i++){const t=await frame();const ok=OA.tab()===n&&!OA.loading()&&!main.querySelector(".oa-loading")&&main.textContent.trim().length>0;
    if(ok&&content==null)content=+(t-t0).toFixed(1);if(content!=null&&!busy()&&!OA.perf().busy){done=+(t-t0).toFixed(1);break}}
   if(content==null&&OA.tab()===n&&!OA.loading())content=+(performance.now()-t0).toFixed(1);
   const b=await met();return{screen:n,blockMs:block,contentMs:content,settleMs:done,cpu:delta(a,b),calls:OA.perf().calls.slice(c0).map(c=>c.name+":"+c.ms)}};
  const order=OA.views().map(v=>v.name).filter(n=>!/^Selftest/.test(n));
  if(OA.tab()!=="Today"){OA.go("Today");await settle()}
  out.first=[];for(const n of order){out.first.push(await visit(n));P.steps.push("first "+n)}
  out.memAfterFirst=mem(await met());
  out.warm=[];for(const n of order){out.warm.push(await visit(n));P.steps.push("warm "+n)}
  OA.go("Today");await settle();await sleep(1500);out.memAfterAll=mem(await met());
  try{if(window.gc)gc()}catch(e){}
  /* reader: open the first chapter row, scroll it 90 frames, open the next chapter, type 40 characters in its editor */
  if(names.has("Chapters")){OA.go("Chapters");await settle();const rows=[...main.querySelectorAll("tr.clk")];const row=rows[rows.length>1?rows.length-1:0];
   if(row){const t0=performance.now();row.click();for(let i=0;i<200&&!document.querySelector("#reader.on #rbody")?.textContent.trim();i++)await frame();
    const rd={openMs:+(performance.now()-t0).toFixed(1)};await sleep(900);const rb=document.getElementById("rbody");
    if(rb){rb.scrollTop=0;await frame();const a=await met(),ts=[];for(let i=0;i<90;i++){rb.scrollTop+=30;ts.push(await frame())}const b=await met();
     const gaps=ts.slice(1).map((t,i)=>t-ts[i]).sort((x,y)=>x-y);rd.scroll={frames:90,meanGap:+(gaps.reduce((n,x)=>n+x,0)/gaps.length).toFixed(2),p95Gap:+gaps[Math.floor(gaps.length*.95)].toFixed(2),maxGap:+gaps[gaps.length-1].toFixed(2),scrollHeight:rb.scrollHeight,cpu:delta(a,b)}}
    if(typeof openChapter==="function"&&typeof rch!=="undefined"&&rch){const t1=performance.now();const was=document.getElementById("rbody").textContent.length;openChapter(rch>1?rch-1:rch+1);
     for(let i=0;i<200;i++){await frame();const now=document.getElementById("rbody");if(now&&now.textContent.length&&now.textContent.length!==was)break}rd.nextMs=+(performance.now()-t1).toFixed(1);await sleep(600)}
    const eb=[...document.querySelectorAll("#reader button")].find(b=>/^\s*Edit\s*$/.test(b.textContent)||b.title==="Edit");
    if(eb){eb.click();let ta=null;for(let i=0;i<100&&!(ta=document.getElementById("oaedTa"));i++)await sleep(50);
     for(let i=0;i<60&&ta&&!ta.value;i++)await sleep(50);
     if(ta&&ta.value){const orig=ta.value;ta.focus();ta.setSelectionRange(orig.length,orig.length);await sleep(300);const a=await met(),ks=[];
      for(let i=0;i<40;i++){const t=performance.now();ta.setRangeText("a",ta.value.length,ta.value.length,"end");ta.dispatchEvent(new InputEvent("input",{bubbles:true,inputType:"insertText",data:"a"}));const s=performance.now()-t;await frame();ks.push([s,performance.now()-t])}
      const b=await met();const sy=ks.map(k=>k[0]).sort((x,y)=>x-y),tot=ks.map(k=>k[1]).sort((x,y)=>x-y);
      rd.typing={keys:40,chars:orig.length,syncMean:+(sy.reduce((n,x)=>n+x,0)/40).toFixed(2),syncMax:+sy[39].toFixed(2),toFrameP95:+tot[38].toFixed(2),toFrameMax:+tot[39].toFixed(2),cpu:delta(a,b)};
      ta.value=orig;ta.dispatchEvent(new InputEvent("input",{bubbles:true}));await sleep(300)}else rd.typing={skipped:"no editor text"}
     document.dispatchEvent(new KeyboardEvent("keydown",{key:"Escape",bubbles:true}));await sleep(500)}else rd.typing={skipped:"no Edit button"}
    out.reader=rd;const rc=document.getElementById("rclose");if(rc&&document.querySelector("#reader.on"))rc.click();await sleep(500)}}
  P.steps.push("reader");
  const sum=L=>{const xs=L.map(x=>x.contentMs).filter(x=>x!=null).sort((a,b)=>a-b);return xs.length?{n:xs.length,median:xs[xs.length>>1],p90:xs[Math.floor(xs.length*.9)],max:xs[xs.length-1],
   blockMedian:L.map(x=>x.blockMs).sort((a,b)=>a-b)[L.length>>1],blockMax:Math.max(...L.map(x=>x.blockMs)),taskMsTotal:+L.reduce((n,x)=>n+((x.cpu&&x.cpu.TaskMs)||0),0).toFixed(1)}:null};
  out.summary={first:sum(out.first),warm:sum(out.warm)};out.errors=OA.errors();out.ok=true}
 catch(e){out.why=String(e&&e.stack||e)}
 finally{window.requestAnimationFrame=oRAF;window.setTimeout=oT;window.setInterval=oI}
 window.__result=out})();"""


def _perf_calls(log: list) -> dict:
    """Bridge calls of the perf mode, per name: count, total / first / max ms, max and total answer bytes."""
    agg: dict = {}
    for name, ms, size, *_ in log:
        a = agg.setdefault(name, {"n": 0, "ms": 0.0, "first": ms, "max": 0.0, "maxKB": 0.0, "KB": 0.0})
        a["n"] += 1
        a["ms"] = round(a["ms"] + ms, 1)
        a["max"] = max(a["max"], ms)
        a["maxKB"] = max(a["maxKB"], round(size / 1024, 1))
        a["KB"] = round(a["KB"] + size / 1024, 1)
    top = dict(sorted(agg.items(), key=lambda kv: -kv[1]["ms"]))
    return {"calls": len(log), "ms": round(sum(x[1] for x in log), 1), "KB": round(sum(max(0, x[2]) for x in log) / 1024, 1), "by": top}


def _selftest_perf(book: Path) -> int:
    """The perf mode (see _PERF_JS). Prints JSON, closes the window; 0 when the run finished."""
    import json
    import webview
    _ST["perflog"] = []
    t_open = time.time() * 1000
    st_api = _SelftestApi(dry_scrape=True)
    window = _open_window("Keystone (self-test, perf)", st_api)
    _warm(st_api)  # as main() does, so the startup numbers are the real app's
    _ST["window"] = window
    result: dict = {"ok": False, "why": "timed out"}

    def drive():
        nonlocal result
        fg, hid = _FgWatch(), None
        try:
            time.sleep(1.0)
            _await_window(window)
            hid = _hidden_check(window, {})
            window.evaluate_js("window.__selftest=" + json.dumps({"book": str(book)}))
            window.evaluate_js(_PERF_JS)
            t_end = time.time() + 900
            while time.time() < t_end:
                time.sleep(0.3)
                got = window.evaluate_js("window.__result||null")
                if got:
                    result = got
                    break
            else:
                result = {"ok": False, "why": "timed out", "reached": window.evaluate_js("window.__partial?window.__partial.steps.slice(-5):null")}
        except Exception as exc:  # noqa: BLE001
            result = {"ok": False, "why": f"{type(exc).__name__}: {exc}"}
        finally:
            if isinstance(result, dict):
                su = result.get("startup")
                if isinstance(su, dict) and su.get("origin"):
                    try:
                        _startup_phases(su, t_open)
                    except Exception as exc:  # noqa: BLE001
                        su["phasesError"] = repr(exc)
                log = _ST.pop("perflog", None) or []
                result["python"] = _perf_calls(log)
                if os.environ.get("NOVELKIT_PERF_CALLS"):  # measuring only: every call with its arguments, for replaying
                    Path(os.environ["NOVELKIT_PERF_CALLS"]).write_text(json.dumps([[n, ms, sz, list(a)] for n, ms, sz, a in log], default=str), encoding="utf-8")
                result["pageBytes"] = len(render_page("x", None, app=True).encode("utf-8"))
                result["hidden"], result["foreground"] = hid or {"ok": False, "error": "not measured"}, fg.report()
            _close_selftest(window, result)

    webview.start(drive, **_app_identity(), **_profile_kw())
    print(json.dumps(result, indent=1))
    return 0 if isinstance(result, dict) and result.get("ok") else 1


# Startup, split into phases (self-test `startup` block). Only the app's own parts are gated, with limits taken from
# hidden runs on this machine under load (2026-12-19) plus modest headroom; the WebView2 boot between them is not the
# app's work and varied 2-12 s with machine load, so a total over 5 s that comes from it alone is a warning, not a fail.
#   prepMs     Python builds the page and creates the window object (render_page, create_window): the app's.
#   formMs     the WinForms form is created (.NET / pythonnet): not the app's.
#   webviewMs  WebView2 boots and starts the page (form -> the page's timeOrigin): not the app's.
#   domMs      the page parses and runs its scripts (timeOrigin -> DOMContentLoaded): the app's.
#   bridgeWaitMs  pywebview injects its bridge after that (DOMContentLoaded -> pywebviewready): not the app's.
#   dataPaintMs   bridge ready -> Today painted with its data (the Python loaders and the first render): the app's.
#   pageMs     domMs + dataPaintMs; openToTodayMs the whole wait (reported, warned over 5 s).
STARTUP_LIMITS = {"prepMs": 250, "pageMs": 1500}
STARTUP_TOTAL_WARN = 5000


def _startup_phases(su: dict, t_open: float) -> dict:
    """Fill the startup phases into the page's startup record (su holds origin, dom, bridge, todayPaint, idle)."""
    base = su["origin"] - t_open
    paint = su.get("todayPaint")
    su["openToTodayMs"] = round(base + paint) if paint is not None else None
    su["openToIdleMs"] = round(base + max(su.get("idle") or 0, paint or 0))
    created, form = _BOOT.get("created"), _BOOT.get("form")
    ph = {"prepMs": round(created - t_open) if created else None,
          "formMs": round(form - created) if form and created else None,
          "webviewMs": round(su["origin"] - form) if form else None,
          "domMs": su.get("dom"), "bridgeWaitMs": None, "dataPaintMs": None, "pageMs": None}
    if t_enter := _ST.get("t_enter"):
        ph["testSetupMs"] = round(t_open - t_enter)  # copying the demo books etc.: the self-test's own, reported only
    dom, bridge = su.get("dom"), su.get("bridge")
    if dom is not None and bridge is not None and paint is not None:
        ready = max(dom, bridge)
        ph["bridgeWaitMs"] = max(0, round(bridge - dom))
        ph["dataPaintMs"] = round(paint - ready)
        ph["pageMs"] = round(dom + paint - ready)
    su["phases"] = ph
    su["limits"] = dict(STARTUP_LIMITS)
    gated = {k: ph.get(k) is not None and ph[k] <= lim for k, lim in STARTUP_LIMITS.items()}
    su["gated"] = gated
    total = su["openToTodayMs"]
    su["warning"] = (f"open to Today {total} ms (over {STARTUP_TOTAL_WARN} ms) from the WebView2 boot "
                     f"({ph.get('formMs')} + {ph.get('webviewMs')} ms), not the app's parts"
                     if total is not None and total >= STARTUP_TOTAL_WARN and all(gated.values()) else None)
    su["ok"] = total is not None and all(gated.values())
    return su


def _selftest(book: Path) -> int:
    import json
    import webview

    # one saved version of a chapter, for the Settings page's history browser (diff, restore, undo)
    chap = sorted((book / "chapters").glob("*.md"))[0]
    original = chap.read_text(encoding="utf-8")
    seed = "Selftest old text.\n"
    feat_history.save(chap, seed, "selftest seed")
    _BOOT.clear()
    t_open = time.time() * 1000  # window open, for the startup numbers (the page's timeOrigin is epoch ms too)
    st_api = _SelftestApi(dry_scrape=True)
    window = _open_window("Keystone (self-test)", st_api, extra_modules=_SELFTEST_MODULES)
    _ST["window"] = window  # the frames block resizes it (selftest_resize)
    result: dict = {"ok": False, "why": "timed out"}

    def drive():
        nonlocal result
        fg, hid = _FgWatch(), None
        try:
            import time
            time.sleep(1.0)
            _await_window(window)
            window.evaluate_js("window.__selftest=" + json.dumps({"path": str(chap), "rel": f"chapters/{chap.name}", "popDetail": os.environ.get("NOVELKIT_POP_DETAIL") == "1",
                                                              "olim": {"area": OVERLAY_MAX, "bright": BRIGHT_MAX, "spread": BRIGHT_SPREAD}}))
            window.evaluate_js(_PILEUP_JS)
            window.evaluate_js(_COHERE_JS)
            window.evaluate_js(_HOLD_JS)
            window.evaluate_js(_FRAMES_JS)
            window.evaluate_js(_HANDOVER_JS)
            window.evaluate_js(_OVERLAY_JS)
            window.evaluate_js(_WINDOW_JS)
            window.evaluate_js(_SELFTEST_JS)
            # the startup numbers are taken by the page itself as it opens; the hidden proof runs after the suites
            for _ in range(7500):  # up to 25 minutes: the theme sweep visits every view three times, then the screen-change runs
                time.sleep(0.2)
                got = window.evaluate_js("window.__result||null")
                if got:
                    result = got
                    break
            else:
                result = {"ok": False, "why": "timed out", "reached": list((window.evaluate_js("window.__partial||{}") or {}).keys())}
            if isinstance(result, dict) and isinstance(result.get("gaps"), dict):
                g = result["gaps"]
                st_api.selftest_resize(760, 720)  # never pywebview's resize: it activates the window
                time.sleep(0.8)
                window.evaluate_js('OA.go("Characters")')
                time.sleep(0.4)
                narrow = window.evaluate_js('__gaps("narrow 760px")') or []
                cn = window.evaluate_js('__centres("narrow 760px")') or []
                if isinstance(result.get("nav"), dict):
                    result["nav"]["centres"] = (result["nav"].get("centres") or []) + cn
                    result["nav"]["centresNarrowOk"] = bool(cn) and all(c.get("ok") for c in cn)
                    result["nav"]["ok"] = bool(result["nav"].get("ok")) and result["nav"]["centresNarrowOk"]
                window.evaluate_js('OA.go("Overview")')
                g["list"] += narrow
                g["narrowMeasured"] = len(narrow)
                g["min"] = min((x["gap"] for x in g["list"]), default=None)
                g["ok"] = bool(g.get("ok")) and bool(narrow) and all(x["gap"] >= 6 for x in narrow)
        except Exception as exc:  # report, never hang
            result = {"ok": False, "why": f"{type(exc).__name__}: {exc}"}
        finally:
            if isinstance(result, dict):
                try:
                    result["hidden"] = _hidden_check(window, {})
                except Exception as exc:
                    result["hidden"] = {"ok": False, "why": f"{type(exc).__name__}: {exc}"}
                result["foreground"] = fg.report()
                try:
                    result["nc_top_ok"] = _nc_top_ok()  # client area starts at the window top (no caption)
                except Exception as exc:
                    result["nc_top_ok"] = f"{type(exc).__name__}: {exc}"
            _close_selftest(window, result)

    webview.start(drive, **_app_identity(), **_profile_kw())
    if isinstance(result, dict):
        now = chap.read_text(encoding="utf-8")
        result["restoreOnDisk"] = {"restored": now == seed, "wasChanged": original != seed}
        result["restoreOnDisk"]["ok"] = result["restoreOnDisk"]["restored"]
        su = result.get("startup")
        if isinstance(su, dict) and su.get("origin"):
            _startup_phases(su, t_open)
    print(json.dumps(result, indent=1))
    chrome_real = os.environ.get("NOVELKIT_NATIVE_FRAME") == "1" or (
        result.get("chrome", {}).get("state", {}).get("chrome") is True and result.get("nc_top_ok") is True)
    return 0 if (chrome_real and result.get("errors") == [] and result.get("reader", {}).get("open")
                 and result.get("reader", {}).get("closeHit") and result.get("reader", {}).get("closeHitScrolled")
                 and result.get("readerLayout", {}).get("ok") and result.get("dropdown", {}).get("ok")
                     and result.get("scrollbar", {}).get("ok") and result.get("scrollUnderBar", {}).get("ok") and result.get("library", {}).get("ok")
                     and result.get("research", {}).get("ok") and result.get("chrome", {}).get("ok")
                     and result.get("theme", {}).get("ok") and result.get("glass", {}).get("ok") and result.get("charts", {}).get("ok")
                     and result.get("fullscreen", {}).get("ok")
                     and result.get("graphFull", {}).get("ok") and result.get("plan", {}).get("ok")
                     and result.get("nav", {}).get("ok") and result.get("views", {}).get("ok") and result.get("core", {}).get("ok")
                     and result.get("readerHooks", {}).get("ok") and result.get("settings", {}).get("ok")
                     and result.get("restoreOnDisk", {}).get("ok") and result.get("gaps", {}).get("ok")
                     and result.get("sections", {}).get("ok") and result.get("explore", {}).get("ok")
                     and result.get("startup", {}).get("ok") and result.get("characterSheet", {}).get("ok") and result.get("characterCard", {}).get("ok")
                     and result.get("unsavedEdits", {}).get("ok") and result.get("keyboard", {}).get("ok") and result.get("themeSweep", {}).get("ok")
                     and result.get("dropdownCentre", {}).get("ok") and result.get("emptyBooks", {}).get("ok")
                     and result.get("motion", {}).get("ok") and result.get("pileup", {}).get("ok")
                     and result.get("emboss", {}).get("ok") and result.get("icons", {}).get("ok") and result.get("focusRing", {}).get("ok")
                     and result.get("corners", {}).get("ok") and result.get("hold", {}).get("ok")
                     and result.get("cohere", {}).get("ok") and result.get("frames", {}).get("ok")
                     and result.get("handover", {}).get("ok") and result.get("overlay", {}).get("ok")
                     and result.get("hidden", {}).get("ok") and result.get("foreground", {}).get("ok")
                     and result.get("landing") == "Today") else 1


def _warm(api: Api) -> threading.Thread:
    """Start the background warm-up that runs while WebView2 boots (one to several seconds): the feature modules, the
    default book's story bible, then every novel's stats for All novels. It fills the same memo, under the same per-book
    locks, as the page's own calls, so a call that arrives meanwhile waits for this work instead of doing it twice, and
    an edit made later still rebuilds (the memo checks every file). Errors only go to app.log."""
    def run():
        try:
            features.load_all()
            cur = default_book(find_books())
            if cur:
                api._built(cur, "bible")
            for p in library_books():
                api._built(p, "stats")
            from .features import workflow
            workflow.find_cli()  # the desktop-app folder search (1-2 s cold) Today asks for; never runs claude
        except Exception:
            _log()
    t = threading.Thread(target=run, name="overarch-warm", daemon=True)
    t.start()
    return t


def main(argv: list[str] | None = None) -> int:
    """Open the window. Falls back to a static bible.html in the default browser if pywebview is missing."""
    try:
        import webview
    except ImportError:
        books = find_books()
        if not books:
            print("pywebview is not installed (pip install pywebview).", file=sys.stderr)
            return 1
        page = build_view(Book(default_book(books)))
        import webbrowser
        webbrowser.open((Path(default_book(books)) / "bible.html").as_uri())
        print(f"pywebview missing; opened {page} in the default browser instead (no picker or refresh).")
        return 0
    if argv and "--selftest" in argv:
        code = selftest("smoke" if "smoke" in argv else "pileup-quick" if "quick" in argv else "pileup" if "pileup" in argv else "cohere" if "cohere" in argv else "frames" if "frames" in argv else "hold" if "hold" in argv else "handover" if "handover" in argv else "window" if "window" in argv else "overlay" if "overlay" in argv else "perf" if "perf" in argv else "",
                        show="--show" in argv)
        # The exit code is the result's, and nothing after this may change it: a run that timed out exited 0 and a run
        # that passed exited 1 (2026-12-20), so the process ends here, after its temp folders are gone (selftest's
        # finally), without the interpreter's teardown of pythonnet and WebView2.
        code = 0 if code == 0 else 1
        print(f"selftest exit code {code}", file=sys.stderr)
        sys.stdout.flush()
        sys.stderr.flush()
        os._exit(code)
    if BETA:
        feat_beta.hold(ROOT)
    else:
        feat_history.backup_async()  # daily zip of books/ (at most once a day; daemon thread)
    api = Api(dry_scrape=bool(BETA))
    _open_window("Keystone beta" if BETA else "Keystone", api, min_size=(800, 500))
    _warm(api)  # imports the features (dispatch waits for it) and builds the first screen's data while WebView2 boots
    webview.start(**_app_identity(), **_profile_kw())
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:] or None))  # python -m tools.novelkit.app --selftest pileup [quick]
