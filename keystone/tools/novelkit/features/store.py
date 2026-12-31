"""Small JSON stores and safe file writes for the app's features.

- `book_file(book, name)` -> `<book>/app/<name>.json` (a book's own app data; the story loader ignores app/).
- `global_file(name)`     -> `appdata/<name>.json` (settings, watchlist, ...).
- `read(path, default)` / `write(path, data)`: JSON, atomic replace, one lock per file.
- `update(path, fn)`: read-modify-write. It also holds `<name>.lock` beside the file, so two programs (the app and a
  session's link) can't drop each other's entries. `*.lock` files are left out of backups, watchers and copies.
- `safe_write(path, text, expect_mtime)`: for canon and prose files. Refuses (raises `Stale`) when the file changed since
  the caller read it, saves the old version into history, then replaces the file atomically.
- `stamp(path)`: the change stamp to pass back as `expect_mtime` ("" for a missing file). It is a string, because a
  nanosecond mtime does not survive a trip through JavaScript numbers.

Every path is resolved and must stay inside the project folder (or a book folder the app has validated).
"""
from __future__ import annotations

import contextlib
import json
import os
import re
import threading
import time
import uuid
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]
PATHS = {"appdata": ROOT / "appdata", "backups": ROOT / "backups" / "auto", "books": ROOT / "books"}
_ROOTS: list[Path] = [ROOT]
_LOCKS: dict[str, threading.Lock] = {}
_GUARD = threading.Lock()
LOCK_WAIT = 3.0                      # seconds update() waits for another program to finish its save
_NO_WAIT: set[str] = set()           # lock files whose last wait ran out: try once, don't make every save wait again
_NAME = re.compile(r"^[A-Za-z0-9][A-Za-z0-9_.-]{0,80}$")


class Stale(Exception):
    """The file changed on disk since it was read: nothing was written."""


class OutsideProject(ValueError):
    """A path outside the project folder (and outside every validated book)."""


class Damaged(ValueError):
    """A JSON store exists but cannot be read. A copy was kept and nothing was written."""

    def __init__(self, message: str, path=None, kept=None):
        super().__init__(message)
        self.path, self.kept = path, kept


_DAMAGED: dict[str, dict] = {}   # normcase(path) -> {path, kept, at, message, sig}


def configure(appdata=None, backups=None, books=None) -> dict:
    """Point the stores at other folders (tests and the self-test). Returns the previous settings."""
    old = dict(PATHS)
    for k, v in (("appdata", appdata), ("backups", backups), ("books", books)):
        if v is not None:
            PATHS[k] = Path(v).resolve()
            allow_root(PATHS[k])
    return old


def allow_root(path) -> None:
    """Allow writes under `path` too (a book folder the app validated, or a test's temp folder)."""
    p = Path(path).resolve()
    with _GUARD:
        if p not in _ROOTS:
            _ROOTS.append(p)


def check(path) -> Path:
    """The resolved path, if it is inside the project folder or an allowed root; else OutsideProject."""
    raw = Path(path)
    # resolve the folder, not the file: on Windows resolving a file that another thread is replacing at that moment can
    # come back in another form and fail the containment test for no reason
    p = raw.resolve() if raw.name in ("", ".", "..") else raw.parent.resolve() / raw.name
    for r in list(_ROOTS):
        if p == r or r in p.parents:
            return p
    raise OutsideProject(f"outside the project folder: {path}")


def _lock(p: Path) -> threading.Lock:
    key = os.path.normcase(str(p))
    with _GUARD:
        return _LOCKS.setdefault(key, threading.Lock())


def _name(name: str) -> str:
    name = str(name)
    if name.endswith(".json"):
        name = name[:-5]
    if not _NAME.match(name) or ".." in name:
        raise ValueError(f"bad store name: {name!r}")
    return name


def book_file(book, name: str) -> Path:
    """`<book folder>/app/<name>.json`. `book` is a Book or a book folder path."""
    base = Path(getattr(book, "path", book)).resolve()
    return check(base / "app" / f"{_name(name)}.json")


def global_file(name: str) -> Path:
    return check(PATHS["appdata"] / f"{_name(name)}.json")


def _sig(p: Path) -> str:
    try:
        st = p.stat()
        return f"{st.st_mtime_ns}:{st.st_size}"
    except OSError:
        return ""


def _rel(p: Path) -> str:
    try:
        return p.relative_to(ROOT).as_posix()
    except ValueError:
        return str(p)


def damage_message(p: Path, kept: Path | None) -> str:
    """Plain words for the user: which file, where the copy is, how to get a good version back."""
    p = Path(p)
    where = f"A copy of it is kept as {_rel(kept)}. " if kept else ""
    in_book = PATHS["books"] in p.parents
    back = (f"To get a good version back, open the newest zip in {_rel(PATHS['backups'])} (Settings, Backups), copy "
            f"{p.name} from it into {_rel(p.parent)}, then press Refresh. You can also fix the file by hand or delete it "
            "to start that list empty." if in_book else
            "To get a good version back, fix the file by hand, or delete it to start that list empty, then press Refresh.")
    return (f"{_rel(p)} is damaged and could not be read, so the app shows it as empty and will not save over it. "
            f"{where}{back}")


def _keep_damaged(p: Path, exc=None, want=None) -> Path | None:
    """Keep one `.corrupt-<time>` copy of a damaged store (one per state of the file) and remember it for the page."""
    key = os.path.normcase(str(p))
    sig = _sig(p)
    with _GUARD:
        old = _DAMAGED.get(key)
        if old and old.get("sig") == sig:
            return Path(old["kept"]) if old.get("kept") else None
    kept = p.with_name(f"{p.name}.corrupt-{time.strftime('%Y%m%d-%H%M%S')}")
    try:
        i = 1
        while kept.exists():
            kept = p.with_name(f"{p.name}.corrupt-{time.strftime('%Y%m%d-%H%M%S')}-{i}")
            i += 1
        kept.write_bytes(p.read_bytes())
    except OSError as err:
        _note(f"no copy of the damaged {p.name} could be kept: {err}")
        kept = None
    with _GUARD:
        _DAMAGED[key] = {"path": str(p), "kept": str(kept) if kept else None, "at": time.strftime("%Y-%m-%d %H:%M:%S"),
                         "message": damage_message(p, kept), "sig": sig, "want": want, "error": str(exc or "")[:200]}
    _note(f"damaged store: {p} ({exc}); copy kept as {kept}")
    return kept


def damaged() -> list[dict]:
    """Stores that were found damaged and still are (a file fixed, restored or deleted drops out)."""
    with _GUARD:
        items = list(_DAMAGED.items())
    out = []
    for key, d in items:
        p = Path(d["path"])
        still = False
        if p.is_file():
            if _sig(p) == d["sig"]:
                still = True
            else:
                try:
                    _parse(p, d.get("want"))
                except (OSError, ValueError):
                    still = True
        if still:
            out.append({k: d[k] for k in ("path", "kept", "at", "message")})
        else:
            with _GUARD:
                _DAMAGED.pop(key, None)
    return out


def _want(default):
    """The type a store must hold: that of its default ({} or []), or None when the caller takes anything."""
    return type(default) if isinstance(default, (dict, list)) else None


def _parse(p: Path, want=None):
    """The JSON in `p`. Raises FileNotFoundError, ValueError (damaged, or valid JSON of the wrong kind) or OSError."""
    with open(p, encoding="utf-8") as f:
        data = json.load(f)
    if want is not None and not isinstance(data, want):
        raise ValueError(f"it should hold {'a list' if want is list else 'an object'}, not {type(data).__name__}")
    return data


def read(path, default=None, strict: bool = False):
    """The JSON in `path`, or `default` when the file is missing. A damaged file also gives `default`, but a
    `.corrupt-<time>` copy is kept and the damage is listed by `damaged()` (the page shows it), and `update()` refuses
    to save over it. `strict` raises Damaged instead (for a reader whose result gets written somewhere)."""
    p = check(path)
    for i in range(12):  # Windows refuses a read in the moment a save replaces the file: that is not an empty file
        try:
            return _parse(p, _want(default))
        except FileNotFoundError:
            return default
        except ValueError as exc:
            kept = _keep_damaged(p, exc, _want(default))
            if strict:
                raise Damaged(damage_message(p, kept), p, kept) from None
            return default
        except PermissionError as exc:
            if i == 11:
                if strict:
                    raise
                _note(f"{p} could not be read, so it shows as empty: {exc}")
                return default
            time.sleep(min(0.005 * 2 ** i, 0.1))
        except OSError as exc:
            if strict:
                raise
            _note(f"{p} could not be read, so it shows as empty: {exc}")
            return default
    return default


def _replace(tmp: Path, p: Path) -> None:
    for i in range(8):  # Windows: a reader (antivirus, sync client) may hold the file for a moment
        try:
            os.replace(tmp, p)
            return
        except PermissionError:
            if i == 7:
                raise
            time.sleep(0.05 * (i + 1))


def _keep_created(old: Path, new: Path) -> None:
    """Give `new` the creation time of `old`, which it is about to replace: the Chapters view shows when a chapter was
    written, and saving an edit must not move that date. Windows only. A date that can't be set is logged."""
    if os.name != "nt":
        return
    try:
        made = os.stat(old).st_ctime_ns
    except FileNotFoundError:  # a new file
        return
    try:
        import ctypes
        from ctypes import wintypes as W
        k = ctypes.WinDLL("kernel32", use_last_error=True)
        k.CreateFileW.restype = W.HANDLE
        k.CreateFileW.argtypes = [W.LPCWSTR, W.DWORD, W.DWORD, ctypes.c_void_p, W.DWORD, W.DWORD, W.HANDLE]
        k.SetFileTime.argtypes = [W.HANDLE, ctypes.POINTER(W.FILETIME), ctypes.c_void_p, ctypes.c_void_p]
        k.CloseHandle.argtypes = [W.HANDLE]
        h = k.CreateFileW(str(new), 0x100, 7, None, 3, 0, None)  # FILE_WRITE_ATTRIBUTES, OPEN_EXISTING
        if h in (None, W.HANDLE(-1).value):
            raise ctypes.WinError(ctypes.get_last_error())
        try:
            t = made // 100 + 116444736000000000  # 1970 -> 1601, in 100 ns steps
            if not k.SetFileTime(h, ctypes.byref(W.FILETIME(t & 0xFFFFFFFF, t >> 32)), None, None):
                raise ctypes.WinError(ctypes.get_last_error())
        finally:
            k.CloseHandle(h)
    except Exception as exc:
        _note(f"the date of {old} could not be kept: {exc}")


def _atomic(p: Path, data: bytes) -> None:
    p.parent.mkdir(parents=True, exist_ok=True)
    tmp = p.with_name(f".{p.name}.{uuid.uuid4().hex[:8]}.tmp")
    try:
        with open(tmp, "wb") as f:
            f.write(data)
            f.flush()
            os.fsync(f.fileno())
        _keep_created(p, tmp)
        _replace(tmp, p)
    finally:
        try:
            tmp.unlink()
        except FileNotFoundError:
            pass
        except OSError as exc:
            _note(f"{tmp} could not be removed: {exc}")


def write(path, data) -> Path:
    """Write `data` as JSON (atomic replace, one writer per file at a time)."""
    p = check(path)
    blob = json.dumps(data, ensure_ascii=False, indent=1, default=str).encode("utf-8")
    with _lock(p):
        _atomic(p, blob)
    return p


def write_bytes(path, data: bytes) -> Path:
    """Write raw bytes (pictures, exports) atomically, one writer per file at a time. The path must stay inside the
    project. Not for canon or prose: those go through safe_write so the old version lands in history."""
    if not isinstance(data, (bytes, bytearray, memoryview)):
        raise TypeError("write_bytes needs bytes")
    p = check(path)
    with _lock(p):
        _atomic(p, bytes(data))
    return p


def _load_locked(p: Path, default, repair=None):
    """Read JSON for a read-modify-write. A missing file gives `default`. Bad JSON is never read as empty: a copy is
    kept and Damaged is raised (or, with `repair`, the copy is kept and `repair()` gives the value to start from). A file
    that is briefly locked (Windows: a virus scanner or the indexer right after a replace) is retried."""
    for i in range(8):
        try:
            return _parse(p, _want(default))
        except FileNotFoundError:
            return default
        except ValueError as exc:
            kept = _keep_damaged(p, exc, _want(default))
            if repair is not None:
                return repair()
            raise Damaged(damage_message(p, kept), p, kept) from None
        except PermissionError:
            if i == 7:
                raise
            time.sleep(0.05 * (i + 1))
    return default


def _note(message: str) -> None:
    from . import _log
    _log(message)


def _hold(lock: Path, wait: float):
    """Open `lock` and wait up to `wait` seconds for its first byte; returns what lets it go. Raises OSError.
    LockFileEx, not msvcrt.locking: Windows queues the waiter and hands it the lock the moment it is given back. A
    waiter that only looks now and then can miss every gap of a program that saves again and again."""
    import ctypes
    from ctypes import wintypes as W

    class Overlapped(ctypes.Structure):
        _fields_ = [("Internal", ctypes.c_void_p), ("InternalHigh", ctypes.c_void_p), ("Offset", W.DWORD),
                    ("OffsetHigh", W.DWORD), ("hEvent", W.HANDLE)]

    k = ctypes.WinDLL("kernel32", use_last_error=True)
    at = ctypes.POINTER(Overlapped)
    for name, res, args in (
            ("CreateFileW", W.HANDLE, [W.LPCWSTR, W.DWORD, W.DWORD, ctypes.c_void_p, W.DWORD, W.DWORD, W.HANDLE]),
            ("CreateEventW", W.HANDLE, [ctypes.c_void_p, W.BOOL, W.BOOL, W.LPCWSTR]),
            ("LockFileEx", W.BOOL, [W.HANDLE, W.DWORD, W.DWORD, W.DWORD, W.DWORD, at]),
            ("UnlockFileEx", W.BOOL, [W.HANDLE, W.DWORD, W.DWORD, W.DWORD, at]),
            ("WaitForSingleObject", W.DWORD, [W.HANDLE, W.DWORD]),
            ("CancelIoEx", W.BOOL, [W.HANDLE, at]),
            ("GetOverlappedResult", W.BOOL, [W.HANDLE, at, ctypes.POINTER(W.DWORD), W.BOOL]),
            ("CloseHandle", W.BOOL, [W.HANDLE])):
        fn = getattr(k, name)
        fn.restype, fn.argtypes = res, args
    # read and write, shared with others, made if it is not there, opened for waiting with a time limit
    h = k.CreateFileW(str(lock), 0xC0000000, 3, None, 4, 0x40000000, None)
    if h in (None, W.HANDLE(-1).value):
        raise ctypes.WinError(ctypes.get_last_error())
    ov, event = Overlapped(), k.CreateEventW(None, True, False, None)
    ov.hEvent = event
    try:
        if not k.LockFileEx(h, 2, 0, 1, 0, ctypes.byref(ov)):                 # 2: for this program alone
            error = ctypes.get_last_error()
            if error != 997:                                                   # 997: queued
                raise ctypes.WinError(error)
            if k.WaitForSingleObject(event, int(wait * 1000)) != 0:
                k.CancelIoEx(h, ctypes.byref(ov))
            # also after a cancel: the lock may have been handed over just then, and ov must be done before it goes
            if not k.GetOverlappedResult(h, ctypes.byref(ov), ctypes.byref(W.DWORD()), True):
                raise TimeoutError(f"another program held it for {wait:g} s")
    except BaseException:
        k.CloseHandle(h)
        raise
    finally:
        k.CloseHandle(event)

    def release() -> None:
        k.UnlockFileEx(h, 0, 1, 0, ctypes.byref(Overlapped()))
        k.CloseHandle(h)

    return release


@contextlib.contextmanager
def _across(p: Path):
    """One read-modify-write at a time across programs: Windows locks a byte of `<name>.lock` beside the file, and
    frees it when the program that holds it ends or crashes, so no lock can stay stuck (the empty file stays; it means
    nothing). If the lock can't be had, the save goes on without it and the log says so: it is never refused for this.
    Call it inside `_lock(p)`, so the threads of one program never wait for each other here."""
    if os.name != "nt":
        yield
        return
    lock, release = p.with_suffix(".lock"), None
    key = os.path.normcase(str(lock))
    try:
        lock.parent.mkdir(parents=True, exist_ok=True)
        release = _hold(lock, 0 if key in _NO_WAIT else LOCK_WAIT)
        _NO_WAIT.discard(key)
    except OSError as exc:
        if isinstance(exc, TimeoutError):
            _NO_WAIT.add(key)
        _note(f"no lock on {lock} ({exc}); saved without it")
    try:
        yield
    finally:
        if release is not None:
            release()


def update(path, fn, default=None, repair=None):
    """Read-modify-write under the file's lock (in this program and across programs): `fn(current) -> new`. Returns the new value. Raises Damaged (and
    writes nothing) when the file holds bad JSON, unless `repair()` can rebuild the value (history indexes)."""
    p = check(path)
    with _lock(p), _across(p):
        cur = _load_locked(p, default, repair)
        new = fn(cur)
        _atomic(p, json.dumps(new, ensure_ascii=False, indent=1, default=str).encode("utf-8"))
    return new


def stamp(path) -> str:
    """Change stamp of a file: "<mtime_ns>:<size>", or "" when it does not exist."""
    p = check(path)
    try:
        st = p.stat()
    except FileNotFoundError:
        return ""
    return f"{st.st_mtime_ns}:{st.st_size}"


def _fresh(p: Path, expect) -> bool:
    if expect is None:
        return True
    if isinstance(expect, str):
        return stamp(p) == expect
    try:  # seconds (float), as os.stat().st_mtime gives
        return abs(p.stat().st_mtime - float(expect)) < 1e-3
    except FileNotFoundError:
        return False


def safe_write(path, text, expect_mtime=None, reason: str = "edit") -> dict:
    """Replace a canon or prose file with `text` (str, written as UTF-8, or bytes written as they are). `expect_mtime` is the `stamp()` taken when the text was read
    ("" = the file must not exist yet; None = no check). Raises Stale if the file changed since then. The old
    version goes into history first. Returns {"ok", "stamp", "version"} (version None for a new file)."""
    from . import history
    p = check(path)
    if p.is_dir():
        raise IsADirectoryError(str(path))
    with _lock(p):
        if not _fresh(p, expect_mtime):
            raise Stale(f"{p.name} changed on disk since it was opened; reload it before saving")
        vid = None
        data = bytes(text) if isinstance(text, (bytes, bytearray, memoryview)) else str(text).encode("utf-8")
        if p.is_file():
            old = p.read_bytes()
            if old == data:
                return {"ok": True, "stamp": stamp(p), "version": None, "unchanged": True}
            vid = history.save(p, old, reason)
        _atomic(p, data)
        return {"ok": True, "stamp": stamp(p), "version": vid}
