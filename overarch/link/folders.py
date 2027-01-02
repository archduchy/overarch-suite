'Which files the tools may touch.'
from __future__ import annotations

import contextvars
import json
import os
import re
import shutil
import stat
import struct
import threading
import time
from pathlib import Path
from urllib.parse import unquote

from .safe import Refused, line, log

LONGEST = 1000
KEPT_CAP = 2_000_000_000
DEVICE = re.compile(r"(?:con|prn|aux|nul|conin\$|conout\$|(?:com|lpt)[0-9\u00b9\u00b2\u00b3])[ ]*(?:\..*)?", re.I)
CLOSED_DIRS = frozenset(".git .ssh .aws .azure .gnupg .kube .docker .claude".split())
CLOSED_FILES = re.compile(r"\.env(?:\..*)?|.*\.env|.*\.(?:key|pem|pfx|p12|ppk|kdbx|jks|keystore)|\.?credentials.*|id_(?:rsa|dsa|ecdsa|ed25519).*|"
                          r"[._]netrc|\.npmrc|\.pypirc|\.git-credentials|\.mcp\.json|\.claude\.json|mcp-token|client_secret.*", re.I | re.S)
OWN = ("data", "link", "hub", "kit", "shell", "tests", "icon", "logo", "release", "backups", "apps.json", "version.json", "overarch.pyw")  # Overarch's own parts: no tool writes there
SETUP = "Setup files"  # beside Overarch's folder: the lists that the installer and Overarch's look for newer versions go by


class NotHere(Refused):
    """A path that may not be used. Its text names paths, which hide() would take for keys, so it only looks for real ones."""


class Call:
    """What one call wrote."""

    def __init__(self):
        self.given: dict[str, tuple] = {}  # path: (what was there before, where the old one is kept)
        self.new_only = False              # a tool that only reads may make a new file, never replace one
        self.no_study = False              # a tool that hands files on gets none that is only for study (study.py)
        self.libraries = None              # the reference lists study.py found for this call

    def files(self) -> list[dict]:
        out = []
        for p, (before, kept) in self.given.items():
            now = _stamp(p)
            if now and now != before:
                out.append({**about_file(p), **({"kept": kept} if kept else {})})
        return out


_call: contextvars.ContextVar = contextvars.ContextVar("call", default=None)


class _Now:
    root = Path(__file__).resolve().parent.parent
    start: Path | None = None    # the folder this program was started in, or --project
    roots: tuple = ()            # what Claude names as the session's folders (MCP roots)
    why = ""          # why there is no project folder
    guarded: tuple | None = None
    lock = threading.Lock()


def _real(p) -> str:
    s = os.path.realpath(p)
    return s[4:] if re.match(r"\\\\\?\\[A-Za-z]:", s) else s


def _norm(p) -> str:
    return os.path.normcase(str(p))


def _under(p: str, top: str) -> bool:
    """p is top or lies below it. Both real already."""
    p, top = _norm(p), _norm(top).rstrip("\\/")
    return p.rstrip("\\/") == top or p.startswith(top + os.sep)


def _guarded() -> tuple[list[str], list[str]]:
    """(folders nothing below may be used, folders that are only too wide themselves)."""
    if _Now.guarded is not None:
        return _Now.guarded
    home = os.path.expanduser("~")
    names = [os.environ.get(k) for k in ("APPDATA", "LOCALAPPDATA", "SystemRoot", "ProgramFiles", "ProgramFiles(x86)", "ProgramW6432", "ProgramData")]
    return [_real(x) for x in (os.path.join(home, ".claude"), os.path.join(home, "AppData"), *names) if x], [_real(home)]


def _too_wide(p) -> str:
    """Why this folder can't be one of the chosen ones, or ""."""
    if not isinstance(p, str) or not re.match(r"[A-Za-z]:[\\/]", p):
        return "it has to be a whole path on this PC, such as D:/my game"
    r = _real(p)
    if not re.match(r"[A-Za-z]:\\", r):
        return "it lies on another PC"
    if not os.path.isdir(r):
        return "there is no such folder"
    if os.path.dirname(r) == r:
        return "it is a whole drive"
    inside, wide = _guarded()
    for g in inside:
        if _under(r, g):
            return f"{g} belongs to Windows, the programs or Claude"
    for g in inside + wide:
        if _under(g, r):
            return "it is too wide (the home folder, or a folder above it or above Windows' own)"
    parts = [x.lower() for x in r.split(os.sep)]
    for i, x in enumerate(parts):
        if x in CLOSED_DIRS and not (x == ".claude" and parts[i + 1:i + 2] == ["worktrees"] and len(parts) > i + 2):
            return f"“{x}” may hold keys or settings"
    return ""


def begin(root: Path, project=None, strict=False, guarded=None) -> None:
    """Once per process. project: the folder the session works in. strict: say no at once when it can't be used."""
    _Now.root, _Now.guarded, _Now.start, _Now.roots, _Now.why = Path(_real(root)), guarded, None, (), ""
    if project is None:
        return
    p = os.path.abspath(_plain(project) if strict else project)
    if why := _too_wide(p):
        _Now.why = f"{p} can't be the project folder: {why}."
        if strict:
            raise NotHere(_Now.why)
        return
    _Now.start = Path(_real(p))


def roots(every: list) -> None:
    """The session's folders as Claude gives them (file:// addresses). The same refusals as for every other folder."""
    good = []
    for u in every[:20]:
        if isinstance(u, str) and u.lower().startswith("file:///"):
            p = unquote(u[8:])
            if not _too_wide(p):
                good.append(Path(_real(p)))
    _Now.roots = tuple(good)


def given() -> list[str]:
    """The session's folders as roots() takes them, for a job that goes on alone."""
    return [r.as_uri() for r in _Now.roots]


def project() -> Path | None:
    """The folder the session works in: paths without a drive begin here."""
    return _Now.roots[0] if _Now.roots else _Now.start


def store() -> Path:
    return _Now.root / "data" / "link"


def out() -> Path:
    return store() / "out"


def _chosen() -> tuple[list[Path], list[str]]:
    'Details left out.'
    f = store() / "folders.json"
    try:
        raw = f.read_bytes()
    except FileNotFoundError:
        return [], []
    except OSError as e:
        return [], [f"{f} can't be read ({e.strerror})."]
    try:
        every = json.loads(raw.decode("utf-8-sig"))["folders"]
        if not isinstance(every, list):
            raise TypeError
    except (ValueError, KeyError, TypeError, RecursionError):
        return [], [f"{f} is damaged. It has to look like {{\"folders\": [\"D:/my game\"]}}."]
    good, bad = [], []
    for x in every[:100]:
        why = _too_wide(x)
        (bad.append(f"{f}: {line(x, 200)} is not used, {why}.") if why else good.append(Path(_real(x))))
    return good, bad


def allowed() -> list[Path]:
    every = [*_Now.roots, *([_Now.start] if _Now.start else [])] + _chosen()[0] + [Path(_real(out()))]
    return list(dict.fromkeys(every))


def wrong() -> list[str]:
    'Details left out.'
    return _chosen()[1]


def no_project() -> str:
    """Why there is no project folder, or ""."""
    return "" if project() else _Now.why


def _where() -> str:
    where = "; ".join(p.as_posix() for p in allowed())
    more = f" ({_Now.why.rstrip('.')})" if _Now.why and not project() else ""
    return (f"Allowed are: {where}{more}. Only the owner adds a folder, in {(store() / 'folders.json').as_posix()}: "
            "{\"folders\": [\"D:/...\"]}. On the command line, --project names the folder you work in.")


def _plain(p) -> str:
    """The text of a path, before anything on the disk is asked."""
    if isinstance(p, os.PathLike):
        p = os.fspath(p)
    if not isinstance(p, str) or not p.strip():
        raise NotHere("The path is empty.")
    if len(p) > LONGEST or re.search(r"[\x00-\x1f\x7f\ud800-\udfff]", p):
        raise NotHere(f"“{line(p, 80)}” is no usable path: too long, or with a character in it that can't be used.")
    if m := re.match(r"/([A-Za-z])(?:/|$)", p):
        p = f"{m[1].upper()}:/{p[3:]}"
    shown = line(p, 200)
    if re.match(r"[\\/]", p):
        raise NotHere(f"“{shown}” begins with a slash: a path on another PC, a device, or one without its drive. Write D:/folder/file, or a path inside your project folder.")
    drive, rest = os.path.splitdrive(p)
    if drive and rest[:1] not in ("\\", "/"):
        raise NotHere(f"“{shown}” needs a slash after the drive: {drive}/...")
    if ":" in rest or re.search(r'[<>"|?*]', rest):
        raise NotHere(f"“{shown}” has a character in it that no file name can have (: < > \" | ? *).")
    for x in re.split(r"[\\/]", rest):
        if x in ("", ".", ".."):
            continue
        if x[-1] in ". ":
            raise NotHere(f"“{shown}”: Windows drops the dot or space at the end of “{x}”. Leave it out.")
        if DEVICE.fullmatch(x):
            raise NotHere(f"“{shown}”: “{x}” is a device in Windows, not a file. Take another name.")
    return p


def _closed(real: str, top: str) -> str:
    """The part of a path below its allowed folder that is never opened, or ""."""
    parts = [x for x in re.split(r"[\\/]", real[len(top.rstrip("\\/")):]) if x]
    for i, x in enumerate(parts):
        if x.lower() in CLOSED_DIRS or CLOSED_FILES.fullmatch(x):
            return x
    return ""


def _find(p, writes: bool) -> str:
    """The real path, or a refusal."""
    plain = _plain(p)
    shown = line(plain, 300)
    base = project() or out()
    real = _real(os.path.join(base, plain))
    tops = [str(t) for t in allowed() if _under(real, str(t))]
    if not tops:
        led = "" if _norm(os.path.normpath(os.path.join(base, plain))) == _norm(real) else f" (it leads to {real})"
        raise NotHere(f"“{shown}”{led} is outside the folders I may use. {_where()}")
    if x := _closed(real, max(tops, key=len)) or (_closed(plain, "") if not os.path.isabs(plain) else ""):
        raise NotHere(f"“{shown}”: “{x}” is a name for keys, sign-ins or settings, so it is never {'written' if writes else 'read'} here.")
    if writes and re.search(r"[\\/]project-shelf[\\/]commands\.json$", real, re.I):
        raise NotHere(f"“{shown}” names the commands table_whatif may run, so no tool writes it. It is written by hand.")
    if writes and _under(real, _real(_Now.root.parent / SETUP)):
        raise NotHere(f"“{shown}” is in the folder where the installer keeps its lists, so no tool writes there. Results go to {out().as_posix()} or your project folder.")
    o = _real(out())
    if _under(real, str(_Now.root)) and not _under(real, o):
        first = real[len(str(_Now.root)):].strip("\\/").split(os.sep)[0].lower()
        if first in OWN if writes else first == "data":
            raise NotHere(f"“{shown}” is one of Overarch's own parts, which no tool {'changes' if writes else 'reads'}. Results go to {out().as_posix()} or your project folder.")
    return real


def _ending(real: str, endings, shown) -> None:
    if endings and not real.lower().endswith(tuple(endings)):
        raise NotHere(f"“{line(shown, 200)}” has to end in {' or '.join(endings)}.")


def read_path(p, endings=None) -> Path:
    """An existing file that may be read."""
    real = _find(p, False)
    _ending(real, endings, p)
    try:
        st = os.stat(real)
    except (OSError, ValueError):
        raise NotHere(f"There is no file “{line(p, 300)}”. Looked at {Path(real).as_posix()}.") from None
    if not stat.S_ISREG(st.st_mode):
        raise NotHere(f"“{line(p, 300)}” is a folder. Name a file in it.")
    _study(real)
    return Path(real)


def read_folder(p) -> Path:
    """An existing folder. Files found in it go through read_path once more: one of them may be a link."""
    real = _find(p, False)
    if not os.path.isdir(real):
        raise NotHere(f"There is no folder “{line(p, 300)}”. Looked at {Path(real).as_posix()}.")
    _study(real, True)
    return Path(real)


def free_name(p) -> Path:
    p = Path(p)
    m = re.fullmatch(r"(.*)-([0-9]{1,4})", p.stem)
    stem, n = (m[1], int(m[2]) + 1) if m else (p.stem, 2)
    while os.path.lexists(q := p.with_name(f"{stem}-{n}{p.suffix}")):
        n += 1
    return q


def _stamp(p) -> tuple | None:
    try:
        st = os.stat(p)
        return st.st_mtime_ns, st.st_size, st.st_ino
    except OSError:
        return None


def _keep(real: str) -> str:
    """A copy of the file that is about to be written over."""
    folder = store() / "kept"
    p = Path(real)
    to = folder / f"{p.stem[:80]}~{time.strftime('%Y%m%d-%H%M%S')}-{os.urandom(2).hex()}{p.suffix[:20]}"
    try:
        folder.mkdir(parents=True, exist_ok=True)
        shutil.copy2(real, to)
        os.utime(to)  # its age here counts from today
        every = sorted(((e.stat().st_mtime, e.stat().st_size, e.path) for e in os.scandir(folder) if e.is_file(follow_symlinks=False)), reverse=True)
    except OSError as e:
        raise NotHere(f"The old {p.name} could not be kept ({e.strerror or type(e).__name__}), so it was not written over.") from None
    total = 0
    for _, size, path in every:
        total += size
        if total > KEPT_CAP and path != str(to):
            try:
                os.remove(path)
            except OSError as e:
                log(f"an old kept copy was not removed: {e}")
    return to.as_posix()


def no_study() -> None:
    """From here on this call gets no reference that is only for study."""
    if call := _call.get():
        call.no_study = True


def _study(real: str, whole=False) -> None:
    if (call := _call.get()) is not None and call.no_study:
        from . import study
        (study.refuse_folder if whole else study.refuse)(real)


def new_only() -> None:
    """From here on this call may not replace a file."""
    if call := _call.get():
        call.new_only = True


def write_path(p=None, overwrite=False, name="result.txt", endings=None, dry=False) -> Path:
    """Where a tool may write one file; its folder is made. Without p: a new file in data/link/out/. A file that is there is
    refused, or with overwrite copied to data/link/kept/ first. dry: only look, make and keep nothing."""
    if p is None:
        n = Path(name)
        p = f"{out().as_posix()}/{time.strftime('%Y-%m-%d')}/{n.stem}-{os.urandom(3).hex()}{n.suffix}"
    real, kept = _find(p, True), ""
    _ending(real, endings, p)
    if len(real) > 255:
        raise NotHere(f"“{line(p, 120)}” is {len(real)} characters long, too long for Windows. Take a shorter name.")
    if os.path.isdir(real):
        raise NotHere(f"“{line(p, 300)}” is a folder. Name the file as well.")
    if os.path.lexists(real):
        fixed = (call := _call.get()) is not None and call.new_only
        if fixed or not overwrite:
            raise NotHere(f"{Path(real).as_posix()} is there already, so nothing was written. Free is: {free_name(real).as_posix()}. "
                          + ("This tool only reads, so it never replaces a file." if fixed else "Or give overwrite: true; the old one is kept then."))
        if not dry:
            kept = _keep(real)
    if not dry:
        try:
            os.makedirs(os.path.dirname(real), exist_ok=True)
        except OSError as e:
            raise NotHere(f"The folder for “{line(p, 200)}” could not be made ({e.strerror or type(e).__name__}).") from None
        if call := _call.get():
            before = call.given.get(real, (_stamp(real), ""))
            call.given[real] = (before[0], before[1] or kept)
    return Path(real)


def take_back(paths) -> list[str]:
    """Undoes what this call wrote there: a new file goes, one that was written over comes back from data/link/kept/. Gives the
    files for which that did not work."""
    call, left = _call.get(), []
    done = {os.path.normcase(k): (k, *v) for k, v in call.given.items()} if call else {}
    for p in paths:
        real, before, kept = done.get(os.path.normcase(str(p)), ("", None, ""))
        try:
            if not real or before and not kept:
                left += [Path(p).as_posix()] if os.path.lexists(p) else []
            elif kept:
                part = f"{real}.{os.urandom(3).hex()}.part"
                shutil.copy2(kept, part)
                os.replace(part, real)
            elif os.path.lexists(real):
                os.remove(real)
        except OSError as e:
            log(f"{Path(p).name} could not be taken back: {e.strerror or type(e).__name__}")
            left.append(Path(p).as_posix())
    return left


def write_folder(p=None, name="results", dry=False) -> Path:
    """A folder for many files; it is made. Each file in it still goes through write_path."""
    if p is None:
        p = f"{out().as_posix()}/{time.strftime('%Y-%m-%d')}/{name}-{os.urandom(3).hex()}"
    real = _find(p, True)
    if os.path.lexists(real) and not os.path.isdir(real):
        raise NotHere(f"“{line(p, 300)}” is a file. Name a folder.")
    if not dry:
        try:
            os.makedirs(real, exist_ok=True)
        except OSError as e:
            raise NotHere(f"The folder “{line(p, 200)}” could not be made ({e.strerror or type(e).__name__}).") from None
    return Path(real)


def write(p, data, overwrite=False, name="result.txt", endings=None) -> dict:
    """Writes text or bytes in one go: the whole file or nothing. Gives about_file()."""
    to = write_path(p, overwrite, name, endings)
    raw = data.encode("utf-8") if isinstance(data, str) else data
    part = to.with_name(f"{to.name[:200]}.{os.urandom(3).hex()}.part")
    try:
        with open(part, "xb") as f:
            f.write(raw)
        for left in range(20, -1, -1):
            try:
                (os.replace if overwrite else os.rename)(part, to)  # rename says no when somebody was faster
                break
            except PermissionError:  # Windows refuses it while another program has the file open
                if not left:
                    raise
                time.sleep(0.05)
    except OSError as e:
        try:
            os.remove(part)
        except OSError:
            pass
        raise NotHere(f"{to.as_posix()} could not be written ({e.strerror or type(e).__name__}).") from None
    return about_file(to)


def pixels(p) -> tuple[int, int] | None:
    """Width and height of a PNG, JPEG, GIF, WebP or BMP, from its first bytes."""
    try:
        with open(p, "rb") as f:
            h = f.read(32)
            if h[:8] == b"\x89PNG\r\n\x1a\n":
                return struct.unpack(">II", h[16:24])
            if h[:6] in (b"GIF87a", b"GIF89a"):
                return struct.unpack("<HH", h[6:10])
            if h[:2] == b"BM":
                w, t = struct.unpack("<ii", h[18:26])
                return w, abs(t)
            if h[:4] == b"RIFF" and h[8:12] == b"WEBP":
                if h[12:16] == b"VP8X":
                    return 1 + int.from_bytes(h[24:27], "little"), 1 + int.from_bytes(h[27:30], "little")
                if h[12:16] == b"VP8L":
                    b = int.from_bytes(h[21:25], "little")
                    return 1 + (b & 0x3FFF), 1 + (b >> 14 & 0x3FFF)
                w, t = struct.unpack("<HH", h[26:30])
                return w & 0x3FFF, t & 0x3FFF
            if h[:2] == b"\xff\xd8":
                f.seek(2)
                for _ in range(500):
                    m = f.read(4)
                    if len(m) < 4 or m[0] != 0xFF:
                        return None
                    if 0xC0 <= m[1] <= 0xCF and m[1] not in (0xC4, 0xC8, 0xCC):
                        t, w = struct.unpack(">xHH", f.read(5))
                        return w, t
                    f.seek(int.from_bytes(m[2:4], "big") - 2, 1)
    except (OSError, struct.error):
        pass
    return None


def about_file(p) -> dict:
    """{"path", "bytes"[, "width", "height"]}, read back from the disk."""
    d = {"path": Path(p).as_posix(), "bytes": os.path.getsize(p)}
    if size := pixels(p):
        d["width"], d["height"] = size
    return d


def may_show(p) -> bool:
    """A picture a tool gave back may go out only if it could be read here too, or lies in Overarch's own results."""
    try:
        read_path(str(p))
        return True
    except Refused:
        return _under(_real(p), _real(_Now.root / "data" / "taste"))


class listen:
    """with folders.listen() as call: ...; call.files() is what was written."""

    def __enter__(self) -> Call:
        self.c = Call()
        self.t = _call.set(self.c)
        return self.c

    def __exit__(self, *a) -> None:
        _call.reset(self.t)
