"""Everything drawing ever writes: the gate, saving, safety copies, unsaved work, the trash and what was sent to Review.

No other file of easeldraw may write, move, make or delete anything on the disk (tests/draw/test_protect.py reads the
sources for it). Every path goes through Store.gate(). Then the folder is held open while it is written to, and Windows
is asked where that open folder really is: so a folder swapped for a link after the check is noticed, and can't be
swapped any more while it is held.
"""
import contextlib
import ctypes
import dataclasses
import functools
import hashlib
import json
import math
import msvcrt
import os
import re
import shutil
import threading
import time
import uuid
import zlib
from ctypes import wintypes
from datetime import datetime
from pathlib import Path

import numpy as np

from . import doc
from .doc import DRAWING_ID, Refused

CLOSED = ("output", "source", "layers", "prompts", "tools", "parts", "reference", "backups", "logo", "docs", ".pixelhub")
CHOSEN_ENDINGS = (".easel", ".png", ".gif", ".webp", ".json")
RESERVED = re.compile(r"(con|prn|aux|nul|clock\$|conin\$|conout\$|(com|lpt)[0-9\u00b9\u00b2\u00b3])(\..*)?", re.I)
COPY_EVERY, COPIES, COPY_DAYS = 600, 10, 14
RUNS = 5                                            # versions from before Claude's tools changed a drawing, kept whatever else is thrown away
BEFORE_TOOL = "-before.easel"                       # how the name of such a copy ends
STANDS = 50                                         # files whose last answer of stand() is remembered
TRASH_DAYS = 14
SEND_MAX = 16 << 20
MARKER = "made-by.json"
TRIES = 20                                          # of 50 ms: another program may be reading the old file
LEFT = 86400                                        # seconds after which what a program that was cut off left behind is cleared away
TEMPORARY, ROUND = re.compile(r"\.[0-9a-f]{32}\.tmp"), re.compile(r"g\d{1,9}")

_k = ctypes.WinDLL("kernel32", use_last_error=True)
_k.CreateFileW.restype = wintypes.HANDLE
_k.CreateFileW.argtypes = [wintypes.LPCWSTR, wintypes.DWORD, wintypes.DWORD, wintypes.LPVOID, wintypes.DWORD, wintypes.DWORD, wintypes.HANDLE]
_k.GetFinalPathNameByHandleW.argtypes = [wintypes.HANDLE, wintypes.LPWSTR, wintypes.DWORD, wintypes.DWORD]
_k.CloseHandle.argtypes = [wintypes.HANDLE]
_upper = ctypes.WinDLL("ntdll").RtlUpcaseUnicodeChar
_upper.restype, _upper.argtypes = ctypes.c_ushort, [ctypes.c_ushort]


# ---------------------------------------------------------------- where a path really leads
def _real(handle):
    """The true path of an open file or folder: no links, no short names, the spelling on the disk."""
    buf = ctypes.create_unicode_buffer(32768)
    if not _k.GetFinalPathNameByHandleW(handle, buf, len(buf), 0):
        raise ctypes.WinError(ctypes.get_last_error())
    s = buf.value
    return Path("\\\\" + s[8:] if s.startswith("\\\\?\\UNC\\") else s[4:] if s.startswith("\\\\?\\") else s)


def _hold(folder):
    """Open a folder so that nobody can rename, delete or swap it until _k.CloseHandle."""
    h = _k.CreateFileW(str(folder), 1, 3, None, 3, 0x02000000, None)      # list; share read and write, not delete; existing; a folder
    if h is None or h == wintypes.HANDLE(-1).value:
        raise ctypes.WinError(ctypes.get_last_error())
    return h


@functools.lru_cache(maxsize=None)
def _letter(c):
    """The same for two letters that Windows takes for one in the name of a file; what it keeps apart, such as s and \u017f, stays apart."""
    up = chr(_upper(ord(c))) if ord(c) < 1 << 16 else c
    return up.lower() if up.isascii() else up


def _key(p):
    return tuple("".join(map(_letter, x)) for x in Path(p).parts)


def _is_link(p):
    """A symbolic link or a junction (a file kept in the cloud is neither)."""
    try:
        st = os.lstat(p)
    except (FileNotFoundError, NotADirectoryError):
        return False
    return getattr(st, "st_reparse_tag", 0) in (0xA000000C, 0xA0000003)


def _look(folder):
    """What is in a folder, read at once: an open listing would keep the folder from being moved."""
    with os.scandir(folder) as it:
        return list(it)


def _link_inside(folder):
    """The first link anywhere below folder, or None."""
    for e in _look(folder):
        if _is_link(e.path):
            return e.path
        if e.is_dir(follow_symlinks=False):
            hit = _link_inside(e.path)
            if hit:
                return hit
    return None


def _name_ok(n):
    return not (n in ("", ".", "..") or n[-1] in ". " or re.search(r'[<>:"/\\|?*\x00-\x1f]', n) or RESERVED.fullmatch(n.rstrip(". ")))


def clean_name(s):
    'Details left out.'
    s = s.strip() if isinstance(s, str) else ""
    if re.search(r'[/\\:]', s) or set(s) <= {".", " "}:
        raise Refused("name", "A name needs letters or digits, and no / \\ or : in it.", name=s[:80])
    s = re.sub(r"[^\w .()+&'-]+", "-", s)
    s = re.sub(r" +", " ", s)[:60].strip(" .")
    if not re.search(r"\w", s):
        raise Refused("name", "A name needs at least one letter or digit.", name=s)
    if not _name_ok(s):
        raise Refused("name", f"Windows keeps the name \u201c{s}\u201d for itself. Please take another one.", name=s)
    return s


def _why(e):
    if getattr(e, "winerror", 0) in (39, 112) or e.errno == 28:
        return "the disk is full"
    if isinstance(e, PermissionError) or getattr(e, "winerror", 0) == 19:
        return "the folder is write-protected, or another program has the file open"
    if isinstance(e, FileNotFoundError):
        return "the folder is not there any more"
    return e.strerror or str(e)


def _head(data):
    """The drawing in these bytes without its pictures."""
    return doc.check(doc._open(data)[1], doc.MAX_TILES)


def _by_tool(d):
    """True when the last one who saved this was one of Claude's tools: they note the time of their save in the drawing."""
    note = d.extra.get("claude")
    return isinstance(note, dict) and bool(d.saved_at) and note.get("at") == d.saved_at


def _note(d):
    """What the tools noted, {"at", "did"} as short plain text, or None when it has another shape."""
    note = d.extra.get("claude")
    if not isinstance(note, dict) or not all(isinstance(note.get(k), str) for k in ("at", "did")) or not 0 < len(note["at"]) <= 40:
        return None
    return {k: "".join(c if c.isprintable() else " " for c in note[k][:80]) for k in ("at", "did")}


def _sound(u):
    """True when a kept state has all it must have. "page" is missing in what was kept before 1.6.0."""
    return isinstance(u, dict) and type(u.get("gen")) is int and isinstance(u.get("document"), dict) and isinstance(u.get("name"), str) \
        and type(u.get("saved")) is bool and type(u.get("keptAt")) in (int, float) \
        and all(k in u and (u[k] is None or isinstance(u[k], t)) for k, t in (("target", str), ("stamp", dict)))


def _again(what, *args):
    """A move, or a look, that another program may be in the way of for a moment."""
    for i in range(TRIES):
        try:
            return what(*args)
        except PermissionError:
            if i == TRIES - 1:
                raise
            time.sleep(0.05)


def _peaks(data):
    """The highest colour number in each tile of these bytes."""
    return np.frombuffer(data, "<u2").reshape(-1, doc.TILE * doc.TILE).max(axis=1)


def _used(d):
    """The tile numbers that a checked drawing uses, sorted."""
    cels = [c.ravel() for row in d.cels.values() for c in row.values()]
    used = np.unique(np.concatenate(cels)) if cels else np.zeros(0, np.int64)
    return used[used > 0].astype(np.int64)


def stamp_of(data, st):
    return {"size": len(data), "mtime": st.st_mtime_ns, "sha256": hashlib.sha256(data).hexdigest()}


class Store:
    """All writing for one Easel folder. root: Easel's own folder (or a made-up one in the tests)."""

    def __init__(self, root, clock=time.time):
        h = _hold(root)
        try:
            self.root = _real(h)
        finally:
            _k.CloseHandle(h)
        self.clock = clock
        self.drawings = self.root / "drawings"
        self.own = self.root / ".pixelhub" / "draw"
        self._chosen, self._picked = set(), set()
        self._thread, self._deep = threading.RLock(), 0
        self._swept = False
        self._peeks = {}
        self._stands = {}                           # {(path, date, size): the answer of stand()}
        self._peaks = {}                            # {tile file of the unsaved work: its highest colour number}

    # ------------------------------------------------------------ the gate
    def gate(self, path, drawing=None):
        'The one place that says where drawing may write.'
        folder, rest = self._split(path)
        h = _hold(folder)
        try:
            return self._judge(_real(h), rest, drawing)
        finally:
            _k.CloseHandle(h)

    def asked(self, path, reading=False):
        """The true path of a file the page names, or Refused("protected"): in drawings/, or chosen in this run. What Easel keeps for
        itself in .pixelhub/draw/ is never named by a page. reading=True allows output/ too. What lies elsewhere is refused by its name alone: the disk is not looked at, so the answer
        doesn't tell what is there, and no other computer is asked."""
        p = self.root / path                        # an absolute path stays as it is
        k, r = _key(p), _key(self.root)
        if k[:len(r)] != r and k not in self._chosen and k not in self._picked:
            raise Refused("protected", f"{p.name} lies outside of Easel's folder and was not chosen since Easel started. Please choose the place again, "
                                       "or save into drawings/.", path=str(p))
        try:
            q = self.gate(p)
            if _key(q)[:len(self.own.parts)] == _key(self.own):
                raise Refused("protected", f"{p.name} belongs to what Easel keeps for itself. Nothing was changed.", path=str(p))
            return q
        except Refused:
            if not reading:
                raise
            q = self._in_rounds(p)
            if q is None:
                raise Refused("protected", f"{p.name} is neither a drawing nor in output/, and it was not chosen since Easel started.", path=str(p)) from None
            return q

    def _in_rounds(self, path):
        """The true path of something in output/, or None when it is not really there."""
        p, rest = self._true(path)
        self._names_ok(p, rest)
        r = _key(self.root / "output")
        return p if _key(p)[:len(r)] == r else None

    def choose(self, path):
        'Details left out.'
        p, rest = self._true(path)
        self._names_ok(p, rest)
        k, r = _key(p), _key(self.root)
        if k[:len(r)] == r and (len(k) == len(r) or k[len(r)] in CLOSED):
            raise Refused("protected", f"Easel never writes into {self._short(p)}. Please choose another folder.", path=str(p))
        if p.suffix.lower() not in CHOSEN_ENDINGS or p.is_dir():
            raise Refused("protected", f"Easel can't save a file called \u201c{p.name}\u201d.", path=str(p))
        self._chosen.add(k)
        self._picked.add(_key(self.root / path))
        return p

    def _true(self, path):
        """(the true path, the names below the deepest folder that exists)."""
        folder, rest = self._split(path)
        h = _hold(folder)
        try:
            return _real(h).joinpath(*rest), rest
        finally:
            _k.CloseHandle(h)

    def _split(self, path):
        """(the deepest folder that exists, the names below it). `..` is refused, not worked out."""
        p = Path(path)
        if not p.is_absolute():
            p = self.root / p
        if ".." in p.parts:
            raise Refused("protected", "A path with .. in it is refused.", path=str(path))
        rest = []
        rest.insert(0, p.name)
        p = p.parent
        while not p.is_dir():
            if p == p.parent or os.path.lexists(p):
                raise Refused("protected", f"{p} is not a folder.", path=str(path))
            rest.insert(0, p.name)
            p = p.parent
        return p, rest

    def _names_ok(self, p, rest):
        for n in rest:
            if not _name_ok(n):
                raise Refused("protected", f"Windows can't have a file or folder called \u201c{n}\u201d.", path=str(p))
        if _is_link(p):
            raise Refused("protected", f"{self._short(p)} is a link to another place.", path=str(p))

    def inside(self, path):
        """True for a path in drawings/: there Easel may write beside a drawing without being asked to."""
        return _key(path)[:len(self.drawings.parts)] == _key(self.drawings)

    def same(self, a, b):
        """True when Windows takes both paths for one file."""
        return _key(a) == _key(b)

    def _short(self, p):
        return Path(p).relative_to(self.root).as_posix() if _key(p)[:len(self.root.parts)] == _key(self.root) else str(p)

    def _judge(self, real_folder, rest, drawing):
        p = real_folder.joinpath(*rest)
        self._names_ok(p, rest)
        k, r = _key(p), _key(self.root)
        if k in self._chosen:
            return p
        below = k[len(r):] if k[:len(r)] == r else ()
        if below[:1] == ("drawings",) and len(below) > 1 or below[:2] == (".pixelhub", "draw") and len(below) > 2:
            return p
        if below[:1] == ("output",) and len(below) > 1 and drawing is not None:
            return self._in_output(p, below[1], drawing)
        raise Refused("protected", f"Easel never writes to {self._short(p)} while drawing. Nothing was changed.", path=str(p))

    def _in_output(self, p, name, drawing):
        folder = self.root / "output" / name

        def no(why):
            return Refused("protected", f"output/{name} {why}. Nothing was changed.", path=str(p))
        if not name.startswith("draw-") or not DRAWING_ID.fullmatch(drawing):
            raise no("was not made by this drawing")
        if _is_link(folder):
            raise no("is a link to another place")
        if not os.path.lexists(folder):
            return p
        if self.sent().get(name) != drawing:
            raise no("is not in the list of folders this drawing made")
        try:
            mark = json.loads((folder / MARKER).read_text(encoding="utf-8"))
        except (OSError, ValueError) as e:
            raise no(f"has no {MARKER} that can be read") from e
        if not isinstance(mark, dict) or mark.get("drawing") != drawing:
            raise no("belongs to another drawing")
        if _link_inside(folder):
            raise no("holds a link to another place")
        return p

    @contextlib.contextmanager
    def _inside(self, path, drawing=None):
        """Hold the folder of path (made when it is missing) and give the true path. The only way to a place to write."""
        self.gate(path, drawing)
        folder, rest = self._split(path)
        h = _hold(folder)
        try:
            p = self._judge(_real(h), rest, drawing)
            at = _real(h)
            for n in rest[:-1]:                     # each new folder is made while the one above is held
                at = at / n
                with contextlib.suppress(FileExistsError):      # another program made it meanwhile; where it leads is looked at below
                    os.mkdir(at)
                h2 = _hold(at)
                _k.CloseHandle(h)
                h = h2
                if _key(_real(h)) != _key(at):
                    raise Refused("protected", f"{self._short(at)} became a link to another place. Nothing was changed.", path=str(at))
            yield p
        finally:
            _k.CloseHandle(h)

    # ------------------------------------------------------------ writing
    @contextlib.contextmanager
    def lock(self):
        """One writer at a time, over all threads and programs (Claude's tools run in a program of their own)."""
        with self._thread:
            self._deep += 1
            try:
                if self._deep > 1:
                    yield
                    return
                with self._inside(self.own / "lock") as p, open(p, "a+b") as f:
                    for i in range(200):
                        f.seek(0)
                        try:
                            msvcrt.locking(f.fileno(), msvcrt.LK_NBLCK, 1)
                            break
                        except OSError as e:
                            if i == 199:
                                raise Refused("busy", "Another save is still running. Please try again in a moment.") from e
                            time.sleep(0.05)
                    try:
                        yield
                    finally:
                        f.seek(0)
                        msvcrt.locking(f.fileno(), msvcrt.LK_UNLCK, 1)
            finally:
                self._deep -= 1

    def write(self, path, data, *, drawing=None, before=None):
        """Put data at path through a temporary file beside it: written, forced to the disk, read back, swapped in.
        before(true path): called right before the swap. If anything fails, what was there stays and the temporary file goes."""
        target = Path(path)
        try:
            with self._inside(path, drawing) as target:
                tmp = target.with_name(f".{uuid.uuid4().hex}.tmp")
                try:
                    with open(tmp, "xb") as f:
                        if _key(_real(msvcrt.get_osfhandle(f.fileno()))) != _key(tmp):
                            raise Refused("protected", f"{self._short(target.parent)} became a link to another place.", path=str(target))
                        f.write(data)
                        f.flush()
                        os.fsync(f.fileno())
                    if tmp.read_bytes() != data:
                        raise OSError(5, "what was written could not be read back the same")
                    if before:
                        before(target)
                    _again(os.replace, tmp, target)
                finally:
                    tmp.unlink(missing_ok=True)
                return target
        except OSError as e:
            raise Refused("disk", f"Not saved in {target.parent}: {_why(e)}. What was there before is untouched.", path=str(target), why=_why(e)) from e

    def _write_json(self, path, v):
        return self.write(path, json.dumps(v, separators=(",", ":")).encode("ascii"))

    def _read_json(self, path, empty):
        """A file of our own, or empty when it isn't there. One that can't be read is an error, never an empty one."""
        try:
            return json.loads(_again(Path(path).read_bytes))
        except FileNotFoundError:
            return empty
        except (OSError, ValueError) as e:
            raise Refused("own-file", f"{self._short(path)} can't be read, so nothing was changed.", path=str(path)) from e

    def _own_json(self, path):
        """A file of our own that protects nothing when it is damaged: then it is None, as when it isn't there."""
        try:
            return self._read_json(path, None)
        except Refused as e:
            if isinstance(e.__cause__, ValueError):
                return None
            raise                                   # the disk didn't answer: unknown is not the same as nothing

    def _move(self, a, b):
        """Move a file or folder; both ends go through the gate, and nothing is ever moved onto something."""
        with self._inside(a) as a, self._inside(b) as b:
            if os.path.lexists(b) and _key(a) != _key(b):
                raise Refused("exists", f"{self._short(b)} is there already.", path=str(b))
            _again(os.rename, a, b)
            return b

    @contextlib.contextmanager
    def temp_dir(self):
        """An empty folder in .pixelhub/draw/tmp/ for an export; it is gone afterwards. exports.py lets Easel's save_* write there."""
        with self._inside(self.own / "tmp" / uuid.uuid4().hex / "x") as x:
            p = x.parent
        try:
            yield p
        finally:
            self._remove(p)

    def _remove(self, p):
        """Delete for good: only temporary files and what is too old in .pixelhub/draw/."""
        p = self.gate(p)
        if _key(p)[:len(self.own.parts)] != _key(self.own) and not (TEMPORARY.fullmatch(p.name) and self.inside(p)):
            raise Refused("protected", "Only Easel's own temporary files are ever deleted.", path=str(p))
        if p.is_dir():
            _again(shutil.rmtree, p)
        else:
            p.unlink(missing_ok=True)

    def _sweep(self):
        """Once in a run: clear away what a program that was cut off left behind more than a day ago, in drawings/ and .pixelhub/draw/.
        Only temporary files, and unsaved work of which nothing but empty rounds was ever there. What is in use, or can't be looked at, stays
        for the next run: nobody has to wait for this."""
        if self._swept:
            return
        self._swept = True

        def files(d):
            """None when it can't be looked at: unknown is not the same as empty."""
            try:
                return [] if _is_link(d) else _look(d)
            except OSError:
                return None

        def below(*folders):
            return [Path(e.path) for d in folders for e in files(d) or () if e.is_dir(follow_symlinks=False) and not _is_link(e.path)]

        def empty(d, rounds=True):
            have = files(d)
            return have is not None and not any(e.name == "state.json" or e.name.endswith(".bin") for e in have) \
                and (not rounds or all(empty(e.path, False) for e in have if e.is_dir(follow_symlinks=False)))
        rounds = {d: below(d) for d in below(self.own / "unsaved") if DRAWING_ID.fullmatch(d.name)}
        gone = [d for d in rounds if empty(d)]
        gone += [p for p in below(self.own / "tmp") if DRAWING_ID.fullmatch(p.name)]
        for d in [self.own, self.drawings, *below(self.drawings, self.own / "copies", self.own / "trash"), *rounds, *sum(rounds.values(), [])]:
            gone += [Path(e.path) for e in files(d) or () if TEMPORARY.fullmatch(e.name) and e.is_file(follow_symlinks=False)]
        for p in gone:
            with contextlib.suppress(OSError):
                if time.time() - os.lstat(p).st_mtime > LEFT:
                    self._remove(p)

    def place(self, source, path, *, replace=False):
        'Details left out.'
        def still_free(p):
            if not replace and p.exists():
                raise Refused("exists", f"{p.name} is there already.", path=str(p))
        with self.lock():
            return self.write(path, Path(source).read_bytes(), before=still_free)

    # ------------------------------------------------------------ drawings
    def path_for(self, name):
        n = clean_name(name)
        return self.drawings / n / f"{n}.easel"

    def free_name(self, base="Drawing", first=1):
        """ "Drawing 4": the first number that is free. With first=0 the name alone is tried before "name 2"."""
        base = clean_name(base)
        for k in range(first, 100_000):
            n = f"{base[:54]} {k}" if k > 1 or first else base
            if not (first == 0 and k == 1) and not os.path.lexists(self.drawings / n):
                return n
        raise Refused("name", "There are too many drawings with this name.", name=base)

    def free_like(self, name):
        """A free name for something that is called `name`: that one, "name 2" ..., or "Drawing 4" when Easel can't give such a name."""
        try:
            return self.free_name(name, 0)
        except Refused:
            return self.free_name()

    def _now(self):
        return datetime.fromtimestamp(self.clock()).astimezone()

    def save(self, d, path, *, expect=None, replace=False):
        """Save a Drawing. expect: the stamp of the file as it was opened or last saved. Returns {"path", "stamp", "savedAt"}.

        Refused: "exists" (a file is there that this drawing doesn't know), "changed" (it was changed from outside); both pass
        with replace=True. Then "protected", "disk", "busy" and everything doc.to_bytes refuses."""
        with self.lock():
            new = dataclasses.replace(d, saved_at=self._now().isoformat(timespec="seconds"))
            data = doc.to_bytes(new)

            def before(p):
                try:
                    old = p.read_bytes()
                except FileNotFoundError:
                    return
                foreign = expect is None or hashlib.sha256(old).hexdigest() != expect.get("sha256")
                if foreign and not replace:
                    raise Refused("changed", f"{p.name} was changed outside of this window.", path=str(p)) if expect is not None \
                        else Refused("exists", f"{p.name} is there already.", path=str(p))
                try:
                    head = _head(old)
                    was, tools = head.id, _by_tool(head)
                except Refused:
                    was, tools = d.id, False        # a file that is no drawing is kept all the same
                try:
                    self._keep_copy(was, old, p, always=foreign or was != d.id or d.read_version < doc.VERSION, before_tool=_by_tool(new) and not tools)
                except Refused as e:
                    raise Refused("disk", f"Not saved in {p.parent}: the safety copy of the old file could not be kept: {e.more.get('why') or e.message}. "
                                          "What was there before is untouched.", path=str(p)) from e
            p = self.write(path, data, before=before)
            d.saved_at = new.saved_at
            return {"path": str(p), "stamp": stamp_of(data, p.stat()), "savedAt": d.saved_at}

    def open(self, path):
        """A .easel file for the editor: {"drawing", "path": where Save goes or None, "stamp", "copy": why it is a copy or ""}.

        It opens as a copy, with an id of its own and no place to save to, when parts of it are damaged or when it lies where
        drawing may not write. Opening gives no right to write there. The file itself is never touched."""
        data = doc.read_file(path)
        d = doc.from_bytes(data)
        why = ""
        if d.damaged:
            why = f"{len(d.damaged)} pictures in this file are damaged and partly empty. This is a copy; the file stays as it is."
        else:
            try:
                p = self.gate(path)
            except Refused:
                why = "The file lies where Easel does not write by itself. This is a copy."
        if why:
            d.id = doc.new_id()
            return {"drawing": d, "path": None, "stamp": None, "copy": why}
        return {"drawing": d, "path": str(p), "stamp": stamp_of(data, p.stat()), "copy": ""}

    def stand(self, path):
        """How a drawing's file is now: {"stamp", "savedAt", "claude": {"at", "did"} if a tool noted that}. Only reads. The path comes
        from the page. A file that is as it was the last time costs one look at its date."""
        p = self.asked(path)
        st = _again(p.stat)
        k = (str(p), st.st_mtime_ns, st.st_size)
        out = self._stands.get(k)
        if out is None:
            data = _again(doc.read_file, p)
            d = _head(data)
            note = _note(d)
            if len(self._stands) >= STANDS:
                self._stands = {}
            out = self._stands[k] = {"stamp": stamp_of(data, st), "savedAt": d.saved_at, **({"claude": note} if note else {})}
        return out

    def _files(self):
        out = []
        for e in _look(self.drawings) if self.drawings.is_dir() else ():
            if _is_link(e.path):
                continue
            if e.is_dir():
                out += [Path(f.path) for f in _look(e.path) if f.name.lower().endswith(".easel") and f.is_file() and not _is_link(f.path)]
            elif e.name.lower().endswith(".easel"):
                out.append(Path(e.path))
        return out

    def list(self):
        """The cards, newest first: {path, name, id, w, h, frames, layers, savedAt, copiedFrom, mtime, unsaved} or {path, name, mtime, broken}."""
        waiting = {u["id"]: u["target"] and _key(u["target"]) for u in self.unsaved()}
        out, now = [], {}
        for p in self._files():
            try:
                st = p.stat()
            except FileNotFoundError:
                continue                            # renamed or deleted since the folder was listed
            k = (str(p), st.st_mtime_ns, st.st_size)
            if k not in self._peeks:
                try:
                    now[k] = {x: v for x, v in _again(doc.peek, p).items() if x != "preview"}
                except Refused as e:
                    now[k] = {"broken": e.message}
                except FileNotFoundError:
                    continue
                except OSError as e:                # only this card says so, and the next list looks again
                    out.append({"path": str(p), "name": p.stem, "mtime": st.st_mtime, "broken": f"It can't be read: {_why(e)}.", "unsaved": False})
                    continue
            else:
                now[k] = self._peeks[k]
            out.append({"path": str(p), "name": p.stem, "mtime": st.st_mtime, **now[k], "unsaved": waiting.get(now[k].get("id"), ()) in (None, _key(p))})
        self._peeks = now
        return sorted(out, key=lambda x: -x["mtime"])

    def _whole(self, p):
        """True when the drawing has its folder for itself, so the folder goes with it."""
        return p.parent.parent == self.drawings and p.parent.name == p.stem and sum(f.suffix.lower() == ".easel" for f in p.parent.iterdir()) == 1

    def _drawing_file(self, path):
        p = self.asked(path)
        if not self.inside(p) or p.suffix.lower() != ".easel" or not p.is_file():
            raise Refused("missing", f"There is no drawing {Path(path).name} in drawings/.", path=str(path))
        return p

    def rename(self, path, name):
        """Give a drawing another name, its folder too. Returns the new path."""
        n = clean_name(name)
        with self.lock():
            p = self._drawing_file(path)
            if n == p.stem:
                return str(p)
            if self._whole(p):
                folder = self._move(p.parent, self.drawings / n)
                try:
                    q = self._move(folder / p.name, folder / f"{n}.easel")
                except (Refused, OSError):
                    self._move(folder, p.parent)
                    raise
            else:
                q = self._move(p, p.with_name(f"{n}.easel"))
            for u in self._states():
                if u["target"] and _key(u["target"]) == _key(p):
                    self._write_json(self._unsaved_dir(u["id"]) / "state.json", {**{k: v for k, v in u.items() if k not in ("id", "broken")}, "name": n, "target": str(q)})
            return str(q)

    def duplicate(self, path):
        """A second drawing with an id of its own, "<name> copy". Returns {"path", "stamp", "savedAt"}."""
        d = doc.read(self._drawing_file(path))
        d.id = doc.new_id()
        return self.save(d, self.path_for(self.free_name(f"{Path(path).stem[:50]} copy", 0)))

    def delete(self, path):
        """Move a drawing, its folder and its unsaved work to the trash. Returns the trash entry's name; output/ stays as it is.
        Unsaved work that belongs to another file with the same id (one was copied in Windows) stays where it is."""
        with self.lock():
            p = self._drawing_file(path)
            try:
                did = doc.peek(p)["id"]
            except Refused:
                did = None                          # a broken file can be thrown away too
            what = p.parent if self._whole(p) else p
            at = self._trash_entry({"kind": "drawing", "name": p.stem, "was": str(what), "id": did})
            self._move(what, at / what.name)
            u = next((u for u in self._states() if u["id"] == did), None)
            if u and (u["target"] is None or _key(u["target"]) == _key(p)):
                self._move(self._unsaved_dir(did), at / "unsaved")
            return at.name

    def _trash_entry(self, info):
        at = self.own / "trash" / f"{self._now():%Y%m%d-%H%M%S}-{uuid.uuid4().hex[:6]}"
        self._write_json(at / "info.json", {**info, "at": self.clock()})
        return at

    def trash(self):
        """What is in the trash, newest first: {"entry", "kind", "name", "was", "id", "at"}. kind "broken": its info.json can't be read, so
        Easel can't put it back; its files are all there."""
        d = self.own / "trash"
        out = []
        for p in d.iterdir() if d.is_dir() else ():
            try:
                x = self._read_json(p / "info.json", None)
                if x is None:
                    continue                        # not a thing that was thrown away
                if not isinstance(x, dict) or x.get("kind") not in ("drawing", "unsaved") or not isinstance(x.get("name"), str) or type(x.get("at")) not in (int, float) \
                        or x["kind"] == "drawing" and not isinstance(x.get("was"), str):
                    raise Refused("own-file", "info.json has the wrong form.")
            except Refused:
                x = {"kind": "broken", "name": next((Path(e.name).stem for e in _look(p) if e.name not in ("info.json", "unsaved")), "Unsaved work"),
                     "was": None, "id": None, "at": (p / "info.json").stat().st_mtime}
            out.append({**x, "entry": p.name})
        return sorted(out, key=lambda x: -x["at"])

    def restore(self, entry):
        """Bring a deleted drawing or let-go unsaved work back. A name that is taken by now gets a number. Returns the path.
        When the drawing has newer unsaved work by now, the older work that was deleted with it stays in the trash, as an entry of its own."""
        with self.lock():
            info = next((x for x in self.trash() if x["entry"] == entry), None)
            if info is None:
                raise Refused("missing", "This is not in the Bin any more.", entry=str(entry)[:80])
            at = self.own / "trash" / info["entry"]
            if info["kind"] == "broken":
                raise Refused("own-file", f"Easel can't read what this was. Its files are all in {self._short(at)}.", entry=info["entry"])
            work, back = at / "unsaved", None
            there = self._unsaved_dir(info["id"]) if work.is_dir() else None
            taken = work.is_dir() and (self._damaged(there) or self._read_state(there).get("saved") is False)
            if info["kind"] == "drawing" and (os.path.lexists(at / Path(info["was"]).name) or not work.is_dir()):
                was = Path(info["was"])
                if (at / was.name).is_dir():
                    n, old = self.free_like(was.name), was / f"{was.name}.easel"
                    folder = self._move(at / was.name, self.drawings / n)
                    back = str(self._move(folder / old.name, folder / f"{n}.easel"))
                else:
                    n, old = self.free_like(was.stem), was
                    back = str(self._move(at / was.name, self.drawings / n / f"{n}.easel"))
                u = self._read_state(work)
                if u and u["target"] and _key(u["target"]) == _key(old):
                    self._write_json(work / "state.json", {**u, "name": n, "target": back})
                if taken:
                    self._write_json(at / "info.json", {"kind": "unsaved", "name": info["name"], "was": back, "id": info["id"], "at": self.clock()})
                    return back
            elif taken:
                raise Refused("exists", "This drawing has newer unsaved work by now. Save that first, then put this back.", entry=info["entry"])
            if work.is_dir():
                if there.exists():
                    self._remove(there)             # a state that is in its file, or rounds without a state: a window that still sends into one begins anew
                to = self._move(work, there)
                back = back or str(to)
            self._remove(at)
            return back

    # ------------------------------------------------------------ safety copies
    def _copy_dir(self, did):
        self._id(did)
        return self.own / "copies" / did

    @staticmethod
    def _id(did):
        if not isinstance(did, str) or not DRAWING_ID.fullmatch(did):
            raise Refused("missing", "There is no such drawing.", id=str(did)[:80])

    def copies(self, did, path=None):
        """Earlier versions, newest first: {"name", "at", "bytes"}. path: only those of this file, without the ones of another drawing that
        has the same id because one was copied in Windows. A version that no drawing of today claims is anyone's."""
        have = self._copies(did)
        if path is None or not have:
            return have
        came, mine = self._came_from(did), _key(path)
        others = {_key(p) for p in self._files()} - {mine}
        return [c for c in have if not isinstance(p := came.get(c["name"]), str) or _key(p) not in others]

    def _came_from(self, did):
        """{name of a version: path of the file it was}."""
        v = self._own_json(self._copy_dir(did) / "from.json")
        return v if isinstance(v, dict) else {}

    def _copies(self, did):
        d = self._copy_dir(did)
        out = []
        for e in _look(d) if d.is_dir() else ():
            m = re.fullmatch(r"(\d{8}-\d{6})-(\d+)(-before)?\.easel", e.name)
            if m:
                out.append({"name": e.name, "at": int(m[2]) / 1000, "bytes": e.stat().st_size})
        return sorted(out, key=lambda x: -x["at"])

    def _keep_copy(self, did, data, path, always=False, before_tool=False):
        """Keep data, which was in the file at path. before_tool: one of Claude's tools is about to replace a version that was not a tool's.
        That one is always kept. Versions dated in the future (the clock was ahead once) count for nothing and stay until that day."""
        now, have = self.clock(), self.copies(did, path)
        if any(0 <= now - c["at"] < COPY_EVERY for c in have) and not (always or before_tool):
            return
        every = {c["name"]: c["at"] for c in self._copies(did)}
        ms = int(now * 1000)
        while ms / 1000 in every.values():
            ms += 1
        name = f"{self._now():%Y%m%d-%H%M%S}-{ms}{BEFORE_TOOL if before_tool else '.easel'}"
        self._write_json(self._copy_dir(did) / "from.json", {**{n: p for n, p in self._came_from(did).items() if n in every}, name: str(path)})
        self.write(self._copy_dir(did) / name, data)
        have = [c for c in self.copies(did, path) if c["at"] <= max(now, ms / 1000)]
        keep, days = {c["name"] for c in have[:COPIES]}, set()
        keep |= {c["name"] for c in [c for c in have if c["name"].endswith(BEFORE_TOOL)][:RUNS]}
        for c in have:
            day = datetime.fromtimestamp(c["at"]).date()
            if day not in days and (self._now().date() - day).days < COPY_DAYS:
                days.add(day)
                keep.add(c["name"])
        for c in have:
            if c["name"] not in keep:
                self._remove(self._copy_dir(did) / c["name"])

    def open_copy(self, did, name):
        """An earlier version as a new drawing (an id of its own, no place to save to yet)."""
        if not any(c["name"] == name for c in self.copies(did)):
            raise Refused("missing", "This earlier version is not there any more.", name=str(name)[:80])
        d = doc.read(self._copy_dir(did) / name)
        d.id = doc.new_id()
        return d

    # ------------------------------------------------------------ unsaved work
    # unsaved/<id>/g<round>/<first tile number>-<checksum>.bin   tiles, only ever added
    # unsaved/<id>/g<round>/page-<key>                           empty: the window that began this round
    # unsaved/<id>/state.json                                    the document, swapped in whole, always last
    #
    # page: the random key of one opened editor. Two windows, also of two programs, may have the same drawing open. What one of them has
    # kept and not saved is never replaced, saved or cleared away by the other one: that is Refused("other"). Only a window that opened this
    # very state goes on from it; it says so with `after`, the keptAt of what it opened. Python code without a page asks about what is there.
    def _unsaved_dir(self, did):
        self._id(did)
        return self.own / "unsaved" / did

    def _read_state(self, folder):
        """The state in this folder of unsaved work; {} when there is none, or none that can be read: then there is nothing to protect."""
        u = self._own_json(folder / "state.json")
        return u if _sound(u) else {}

    def _damaged(self, folder):
        """True when a state is there that can't be read. It is never replaced: begin_unsaved() puts it into the trash."""
        return (folder / "state.json").is_file() and not self._read_state(folder)

    def _states(self):
        d = self.own / "unsaved"
        out = []
        for p in d.iterdir() if d.is_dir() else ():
            if DRAWING_ID.fullmatch(p.name) and (p / "state.json").is_file():
                try:
                    u = self._read_json(p / "state.json", {})
                    if not _sound(u):
                        raise Refused("own-file", f"{self._short(p / 'state.json')} is damaged, so nothing was changed.")
                    out.append({**u, "id": p.name, "broken": ""})
                except Refused as e:                # the others must still be offered; this one is listed with its reason
                    out.append({"id": p.name, "broken": e.message, "name": "", "target": None, "saved": False, "keptAt": (p / "state.json").stat().st_mtime})
        return out

    def _others(self, did, page, after=None):
        """Refused("other") when what is kept of this drawing is unsaved work of another window. Returns what is kept."""
        kept = self._read_state(self._unsaved_dir(did))
        if kept and not kept["saved"] and kept.get("page") != page and kept["keptAt"] != after:
            raise Refused("other", "This drawing has unsaved work of another window.", target=kept["target"])
        return kept

    def begin_unsaved(self, did, page=None, after=None):
        """Begin a new round of sending (see INTERFACE.md) and give its number: higher than any before, and nobody else gets it."""
        if page is not None:
            self._id(page)
        with self.lock():
            self._sweep()
            kept = self._others(did, page, after)
            d = self._unsaved_dir(did)
            g = 1 + max([kept.get("gen", 0), *(int(e.name[1:]) for e in (_look(d) if d.is_dir() else ()) if ROUND.fullmatch(e.name))])
            if self._damaged(d):
                self._let_go(did, "Unsaved work", None)
            with self._inside(d / f"g{g}" / "x"):
                pass                                # its folder is made by this
            if page is not None:
                self.write(d / f"g{g}" / f"page-{page}", b"")
            return g

    def _begun(self, did, gen, page):
        """Refused when round gen is not there, or when another window began it."""
        d = self._unsaved_dir(did) / f"g{gen}"
        if not d.is_dir() or page is not None and not (d / f"page-{page}").is_file():
            raise Refused("send", "What was sent before is not there any more. The unsaved work has to be sent again from the start.")

    def _tile_files(self, did, gen):
        d = self._unsaved_dir(did) / f"g{int(gen)}"
        out = []
        for e in _look(d) if d.is_dir() else ():
            m = re.fullmatch(r"(\d{8})-([0-9a-f]{8})\.bin", e.name)
            if m:
                out.append((int(m[1]), m[2], Path(e.path)))
        return sorted(out)

    def put_tiles(self, did, gen, first, data, page=None):
        """Add tiles: number first, first + 1, ... in round gen. They must follow on the ones before. Sending the same again is fine,
        also late: it removes nothing. Tiles that the kept state uses are never replaced."""
        gen, first = int(gen), int(first)
        if not data or len(data) % doc.TILE_BYTES or len(data) > SEND_MAX or not 0 < first < 10**8 or not 0 < gen < 10**9:
            raise Refused("send", "The unsaved work came in the wrong form.")
        with self.lock():
            self._begun(did, gen, page)
            have = [x for x in self._tile_files(did, gen) if x[0] < first]
            end = have[-1][0] + have[-1][2].stat().st_size // doc.TILE_BYTES if have else 1
            if end != first:
                raise Refused("send", "A part of the unsaved work is missing. It has to be sent again from the start.", next=end)
            p = self._unsaved_dir(did) / f"g{gen}" / f"{first:08d}-{zlib.crc32(data):08x}.bin"
            there = [old for n, _, old in self._tile_files(did, gen) if n >= first]
            again = any(old.name == p.name and old.stat().st_size == len(data) for old in there)
            if there and not again and (kept := self._read_state(self._unsaved_dir(did))).get("gen") == gen:
                used = _used(doc.check(kept["document"], 10**8))
                if len(used) and used[-1] >= first:
                    raise Refused("send", "This part came too late. The unsaved work has to be sent again from the start.")
            p = self.write(p, data)
            self._peaks[str(p)] = _peaks(data)
            for old in () if again else there:
                self._remove(old)                   # a part whose answer never came, sent again with other content
            return {"next": first + len(data) // doc.TILE_BYTES}

    def _load(self, did, gen):
        """(tiles, numbers of the lost ones) of a round."""
        parts, lost, at = [], [], 1
        for first, crc, p in self._tile_files(did, gen):
            raw = p.read_bytes()
            n = -(-len(raw) // doc.TILE_BYTES)
            if first != at:
                raise Refused("damaged", "A part of the unsaved work is missing on the disk.")
            if f"{zlib.crc32(raw):08x}" != crc:
                lost += range(at, at + n)
                raw = bytes(n * doc.TILE_BYTES)
            parts.append(raw)
            at += n
        return np.frombuffer(b"".join(parts), "<u2").reshape(-1, doc.TILE, doc.TILE), lost

    def put_state(self, did, gen, document, *, name, target=None, stamp=None, saved=False, page=None, after=None):
        """The newest whole state. document: as in the file, its cels naming tiles of round gen. target, stamp: where Save goes and
        the file it knows there (None: never saved yet). saved=True: it is the same as the file, nothing is waiting. A name that
        Easel would not give is taken when the file it belongs to has it: \u2665.easel was named in Windows."""
        gen = int(gen)
        with self.lock():
            kept = self._others(did, page, after)
            if self._damaged(self._unsaved_dir(did)):
                raise Refused("send", "What was kept before can't be read any more. The unsaved work has to be sent again from the start.")
            if kept.get("page") != page and kept.get("saved") and kept["target"] and not target:
                raise Refused("other", "Another window has saved this drawing.", target=kept["target"])      # two files would have one id
            if kept.get("gen", 0) > gen:
                raise Refused("send", "This came too late: newer unsaved work is kept already.")
            self._begun(did, gen, page)
            files = self._tile_files(did, gen)
            count = files[-1][0] - 1 + files[-1][2].stat().st_size // doc.TILE_BYTES if files else 0
            d = doc.check(document, count)
            if d.id != did:
                raise Refused("send", "The unsaved work belongs to another drawing.")
            used = _used(d)
            if len(used) > doc.MAX_TILES:
                raise Refused("tiles", "This drawing needs more than 256 MB of pictures.", tiles=len(used))
            for first, _, p in files:
                if str(p) not in self._peaks:
                    self._peaks[str(p)] = _peaks(p.read_bytes())
                peaks = self._peaks[str(p)]
                mine = used[(used >= first) & (used < first + len(peaks))] - first
                if len(mine) and peaks[mine].max() >= len(d.colours):
                    raise Refused("send", "A pixel of the unsaved work has a colour that is not in the table.")
            try:
                name = clean_name(name)
            except Refused:
                if not target:
                    raise
                name = Path(target).stem
            new = {"gen": gen, "document": document, "name": name, "target": str(target) if target else None, "stamp": stamp, "saved": bool(saved), **({"page": page} if page else {})}
            if {**new, "keptAt": kept.get("keptAt")} == kept:
                return {"keptAt": kept["keptAt"]}   # nothing is new: who opened this state can still go on from it
            at = self.clock()
            if 0 <= kept.get("keptAt", 0) - at < 1:
                at = math.nextafter(kept["keptAt"], math.inf)       # no two states of a drawing have the same: `after` names one
            self._write_json(self._unsaved_dir(did) / "state.json", {**new, "keptAt": at})
            for p in self._unsaved_dir(did).iterdir():
                if ROUND.fullmatch(p.name) and int(p.name[1:]) < gen:
                    self._remove(p)                 # the new round is whole now
                    self._peaks = {k: v for k, v in self._peaks.items() if not k.startswith(str(p) + os.sep)}
            return {"keptAt": at}

    def unsaved(self):
        """What is waiting, newest first: {"id", "name", "target", "keptAt", "neverSaved", "broken": why it can't be
        opened, or ""}. For the crash question."""
        return sorted(({"id": u["id"], "name": u["name"], "target": u["target"], "keptAt": u["keptAt"], "neverSaved": u["target"] is None, "broken": u["broken"]}
                       for u in self._states() if not u["saved"]), key=lambda u: -u["keptAt"])

    def kept(self, did):
        'Whose state is kept of this drawing:'
        u = self._read_state(self._unsaved_dir(did))
        if u:
            return {"page": u.get("page"), "keptAt": u["keptAt"], "saved": u["saved"]}
        binned = [x["asked"] for x in self.trash() if x.get("id") == did and type(x.get("asked")) in (int, float)]
        return {"binned": binned} if binned else {}

    def _state(self, did, broken=False, page=None, after=None):
        """What is kept of this drawing. page: it has to be of this window, or the very state that this window opened (after)."""
        u = next((u for u in self._states() if u["id"] == did), None)
        if u is None:
            raise Refused("missing", "There is no unsaved work of this drawing.", id=str(did)[:80])
        if u["broken"] and not broken:
            raise Refused("own-file", u["broken"], id=did)
        if page is not None and not u["broken"] and u.get("page") != page and u["keptAt"] != after:
            self._others(did, page)
            raise Refused("missing", "What this window has kept is not there any more.", id=did)
        return u

    def open_unsaved(self, did, page=None):
        """The unsaved state as {"drawing", "path", "stamp", "name", "after", "by"}: for "Open It Again". after: see begin_unsaved(). by: the
        page that kept it."""
        u = self._state(did, page=page)
        tiles, lost = self._load(did, u["gen"])
        # Tiles that were sent but taken back since are left out: they may have colours that are gone, and don't count for the limits.
        kept = doc.check(u["document"], len(tiles))
        used = _used(kept)
        number = np.zeros(len(tiles) + 1, np.int64)
        number[used] = np.arange(1, len(used) + 1)
        cels = {la: {f: number[c].tolist() for f, c in row.items()} for la, row in kept.cels.items()}
        d = doc.unpack({**u["document"], "cels": cels}, tiles[used - 1], [int(number[n]) for n in lost if number[n]])
        return {"drawing": d, "path": u["target"], "stamp": u["stamp"], "name": u["name"], "after": u["keptAt"], "by": u.get("page")}

    def save_unsaved(self, did, to=None, replace=False, page=None):
        """Save the kept state to its file (or to `to`), without the page. This is also how a normal save works. It deletes nothing
        when it fails. Returns what save() returns. Damaged on the disk: refused, unless `to` names a file for what is left.
        Both paths come from the page. A file outside that was chosen in an earlier run is "protected"; `to` in drawings/ works."""
        with self.lock():
            u = self._state(did, page=page)
            o = self.open_unsaved(did)
            if o["drawing"].damaged and to is None:
                raise Refused("damaged", "A part of this unsaved work is damaged on the disk. Save it under another name to keep the rest.",
                              damaged=o["drawing"].damaged)
            path = self.asked(to or u["target"] or self.path_for(self.free_like(u["name"])))
            known = u["stamp"] if to is None or u["target"] and _key(path) == _key(u["target"]) else None
            r = self.save(o["drawing"], path, expect=known, replace=replace)
            self._write_json(self._unsaved_dir(did) / "state.json", {**{k: v for k, v in u.items() if k not in ("id", "broken")}, "name": Path(r["path"]).stem, "target": r["path"],
                                                                     "stamp": r["stamp"], "saved": True})
            return r

    def finish_unsaved(self, did, page=None, after=None):
        """The editor left a drawing that is saved: its kept state goes. Refused while something in it is not saved."""
        with self.lock():
            if not self._state(did, page=page, after=after)["saved"]:
                raise Refused("unsaved", "This drawing has unsaved changes.", id=did)
            self._remove(self._unsaved_dir(did))

    def forget_unsaved(self, did, page=None, after=None, asked=False):
        '"Don\'t Save":'
        with self.lock():
            u = self._state(did, broken=True, page=page, after=after)
            return self._let_go(did, u["name"], u["target"], **({"asked": u["keptAt"]} if asked else {}))

    def _let_go(self, did, name, was, **more):
        at = self._trash_entry({"kind": "unsaved", "name": name, "was": was, "id": did, **more})
        self._move(self._unsaved_dir(did), at / "unsaved")
        for x in self.trash():
            if x["kind"] == "unsaved" and self.clock() - x["at"] > TRASH_DAYS * 86400:
                self._remove(self.own / "trash" / x["entry"])
        return at.name

    # ------------------------------------------------------------ Send to Review
    def sent(self):
        """{folder name in output/: drawing id}: the folders drawing made itself."""
        v = self._read_json(self.own / "sent.json", {})
        if not isinstance(v, dict):
            raise Refused("own-file", ".pixelhub/draw/sent.json can't be read, so nothing was changed.")
        return v

    def sent_folder(self, did, name):
        """The folder in output/ for this drawing: the one it has, else a free one, "draw-<name>"."""
        self._id(did)
        have = self.sent()
        mine = [n for n, i in have.items() if i == did and (self.root / "output" / n).is_dir()]
        if mine:
            return mine[-1]
        base = "draw-" + re.sub(r"[^\w.-]+", "-", clean_name(name)).strip("-.").casefold()
        for k in range(1, 100_000):
            n = base if k == 1 else f"{base}-{k}"
            if not os.path.lexists(self.root / "output" / n):
                return n
        raise Refused("name", "There are too many drawings with this name in output/.", name=name)

    def send(self, did, name, folder, about=None):
        """Make the files in folder (out of temp_dir(), checked already) the current round in output/draw-<name>/.

        The round before moves to the next free prevN/, as the builds do. about: more fields for made-by.json. If a move or made-by.json
        fails, all moves are taken back. Returns {"folder": name in output/, "before": "prev3" or None}."""
        with self.lock():
            n = self.sent_folder(did, name)
            out = self.root / "output" / n
            folder = self.gate(folder)
            if _key(folder)[:len(self.own.parts)] != _key(self.own):
                raise Refused("protected", "Only a finished export can be sent.", path=str(folder))
            self.gate(out / MARKER, did)
            mark = json.dumps({**(about or {}), "app": "easel-draw", "drawing": did}, indent=1).encode("ascii")
            if any(e.name == MARKER or e.is_dir() and e.name.lower().startswith("prev") for e in _look(folder)):
                raise Refused("send", "An export can't hold files with these names.")
            if not out.exists():
                self._write_json(self.own / "sent.json", {**self.sent(), n: did})
                self.write(folder / MARKER, mark)
                with self._inside(folder) as a, self._inside(out, did) as b:
                    _again(os.rename, a, b)
                return {"folder": n, "before": None}
            k = 1
            while os.path.lexists(out / f"prev{k}"):
                k += 1
            old = [e.name for e in _look(out) if e.name != MARKER and not (e.is_dir() and e.name.lower().startswith("prev"))]
            done = []
            with self._inside(out / MARKER, did) as m:
                out = m.parent
                try:
                    os.mkdir(out / f"prev{k}")
                    for a, b in [(out / x, out / f"prev{k}" / x) for x in old] + [(Path(e.path), out / e.name) for e in _look(folder)]:
                        _again(os.rename, a, b)
                        done.append((a, b))
                    self.write(out / MARKER, mark, drawing=did)
                except (OSError, Refused) as e:
                    for a, b in reversed(done):
                        _again(os.rename, b, a)
                    os.rmdir(out / f"prev{k}")
                    why = (e.more.get("why") or e.message.rstrip(".")) if isinstance(e, Refused) else _why(e)
                    raise Refused("disk", f"Not sent: {why}. The round before is still the current one.", path=str(out)) from e
            return {"folder": n, "before": f"prev{k}"}
