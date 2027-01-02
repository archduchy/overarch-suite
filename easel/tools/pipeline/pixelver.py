#!/usr/bin/env python3
"""pixelver.py - earlier versions of the hub app (pixelhub.py and its launcher), kept so a bad change can be undone.

    python pixelver.py <project-root> list                      every saved version, newest first
    python pixelver.py <project-root> save ["label"] [--good]   save the app's code as it is now
    python pixelver.py <project-root> restore [id]              put a saved version back (default: the newest one
                                                                that opened fine and differs from the code now)
    python pixelver.py <project-root> good <id>                 mark a version as one that opened fine
    python pixelver.py <project-root> diff <id>                 what changed from a version to the code now
    python pixelver.py <project-root> backup [--list]           zip the project's own work now (or list the zips)
    python pixelver.py <project-root> beta ["note"] [--from DIR --take FILE ...]   make the beta build: the app's code
                                                                copied to <root>/beta/, then FILEs from DIR on top
    python pixelver.py <project-root> beta --remove | --promote  delete the beta, or make its code the app's code

A version is a copy of the app's code files in <root>/.pixelhub/versions/<YYYYMMDD-HHMMSS>-<hash8>/ with a meta.json
(id, time, date, hash, label, good, runnable, files). The hub saves one by itself at every start whose code is new, and
marks it good once its page has drawn; the launcher starts the newest good one when the current code fails to start.
restore() first saves the code it is about to replace, so going back can itself be undone. Only the app's code is
kept: never drawings, exports or prompts. Standard library only, and no import of the hub, so it works when the hub
does not.

The rest works as in Overarch (features/history.py and features/beta.py).
- diff(): "Show changes", a unified diff from a version to the code now (at most 5000 lines).
- backup(): the project's own work (drawings, prompts, scripts; never renders) zipped into <root>/backups/auto/, once a
  day at the app's start (project-YYYY-MM-DD.zip) and on "Back up now" (project-YYYY-MM-DD-HHMMSS.zip). Every zip of the
  last 14 days that have one stays, plus the 5 newest made by hand; zips it did not make are never deleted, and nothing
  is deleted when a new zip is under half the size of the largest earlier one.
- the beta build: a copy of the app's code in <root>/beta/ with beta-build.json (built, note). It runs on the real
  project but saves no versions and makes no backups; a lock file (beta.lock) keeps it to one window. Settings opens
  it; "beta --promote" saves a version and makes its code the app's code (Overarch does this step by hand).
"""
import difflib
import hashlib
import json
import os
import re
import shutil
import sys
import threading
import time
import zipfile
from pathlib import Path

VDIR = (".pixelhub", "versions")
DEFAULT = ("tools/pipeline/pixelhub.py", "tools/pipeline/pixelver.py",
           "tools/pipeline/pixelmore.py", "tools/pipeline/pixelreview.py", "tools/pipeline/pixelextra.py", "tools/pipeline/pixeldraw.py",
           *(f"tools/pipeline/easeldraw/{n}" for n in ("__init__.py", "doc.py", "store.py", "exports.py", "routes.py", 
               "page/model.js", "page/strokes.js", "page/select.js", "page/render.js", "page/input.js", "page/panels.js", "page/frames.js", "page/keep.js", "page/main.js", "page/list.js", 
               "page/draw.css", "page/panels.css", "page/list.css")),
           *(f"tools/pipeline/easelwin/{n}.py" for n in ("__init__", "window", "kept", "oldchoices", "suitewin", "suiteparts", "shellwin", "winmotion", "morphtest")))
KEEP = 30                                            # the newest this many versions stay
WINDOW = "tools/pipeline/easelwin/shellwin.py"       # the window's file; a version without it can't open
TOO_OLD = "Made before 1.3.0. It can't open any more: its window needs a part of Microsoft Edge, which Easel no longer uses."
ID_RE = re.compile(r"\d{8}-\d{6}-[0-9a-f]{8}")
ROOT_MARK = "PIXELHUB_ROOT"                          # a launcher with this can run from a version folder (fallback)


def LOG(text):
    """Where faults are written down; pixelhub puts its own log (.pixelhub/app.log) here."""
    print(text, file=sys.stderr, flush=True)


def _drop(d):
    """Delete a folder of a version; what can't be deleted now is tried again at a later save."""
    try:
        shutil.rmtree(d)
    except FileNotFoundError:
        pass
    except OSError as e:
        LOG(f"{d} could not be deleted: {e!r}")


def vdir(root):
    return Path(root).joinpath(*VDIR)


def versions(root, damaged=None):
    """Every readable version, newest first. The ids of the others go into the list `damaged`."""
    out = []
    d = vdir(root)
    if d.is_dir():
        for m in d.glob("*/meta.json"):
            try:
                info = json.loads(m.read_text(encoding="utf-8"))
                if not (isinstance(info, dict) and info.get("id") == m.parent.name and ID_RE.fullmatch(info["id"])):
                    raise ValueError("not this version's")
            except FileNotFoundError:
                continue
            except (OSError, ValueError) as e:
                LOG(f"the saved version {m.parent.name} can't be read: {e!r}")
                if damaged is not None:
                    damaged.append(m.parent.name)
                continue
            out.append(info)
    out.sort(key=lambda v: (v.get("time", 0), v["id"]), reverse=True)
    return out


def startable(v):
    """Can this version still open? The ones before 1.3.0 can't: they stay in the list, are never started, put back or deleted."""
    return WINDOW in (v.get("files") or [])


_ASKS = re.compile(r"(?m)^[ \t]*from \.(\w*) import \(?([\w ,]+)")


def lacks(root, v):
    """The window files that this version's own window files ask for and that were not saved with it, though the app has them.
    Such a version can't be put back: its files would run beside a file of the version there now."""
    at, held, out = Path(WINDOW).parent, set(v.get("files") or []), set()
    for n in held:
        p = vdir(root) / v["id"] / n
        if Path(n).parent == at and n.endswith(".py") and p.is_file():
            for mod, names in _ASKS.findall(p.read_text(encoding="utf-8", errors="replace")):
                out |= {(at / f"{x.split()[0]}.py").as_posix() for x in ([mod] if mod else names.split(",")) if x.strip()}
    return sorted(n for n in out - held if n in DEFAULT or (Path(root) / n).is_file())


def app_files(root, extra=()):
    """The app's code, project-relative: the hub scripts, every launcher (*.pyw) in the root, the extras the launcher
    names, and whatever any saved version held (so a file stays tracked once it was, whoever saves next)."""
    root = Path(root)
    names = set(DEFAULT) | {str(e).replace("\\", "/") for e in extra} | {p.name for p in root.glob("*.pyw")}
    for v in versions(root):
        names |= set(v.get("files") or [])
    return sorted(n for n in names if (root / n).is_file() and not Path(n).is_absolute() and ".." not in Path(n).parts)


def code_hash(root, files):
    h = hashlib.sha1()
    for n in sorted(files):
        p = Path(root) / n
        if p.is_file():
            h.update(n.encode("utf-8") + b"\0" + p.read_bytes() + b"\0")
    return h.hexdigest()


def _write_meta(root, info):
    p = vdir(root) / info["id"] / "meta.json"
    tmp = p.with_suffix(".tmp")
    tmp.write_text(json.dumps(info, indent=1), encoding="utf-8")
    os.replace(tmp, p)


def save(root, files=None, label="", good=None, spare=None):
    """Save the app's code as it is now. Code that is already saved is not copied again: its label and good mark are
    updated instead. Returns the version's meta."""
    root = Path(root)
    files = app_files(root) if files is None else sorted(files)
    hsh = code_hash(root, files)
    for v in versions(root):
        if v.get("hash") == hsh:
            changed = False
            if label and label != v.get("label"):
                v["label"], changed = label, True
            if good is not None and bool(good) != bool(v.get("good")):
                v["good"], changed = bool(good), True
            if changed:
                _write_meta(root, v)
            return v
    now = time.time()
    vid = time.strftime("%Y%m%d-%H%M%S", time.localtime(now)) + "-" + hsh[:8]
    final = vdir(root) / vid
    dest = final.with_name(f".{vid}.{os.getpid()}.tmp")      # copied aside, then renamed: a save cut off leaves no half version
    for n in files:
        (dest / n).parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(root / n, dest / n)
    runnable = any(n.endswith(".pyw") and ROOT_MARK in (root / n).read_text(encoding="utf-8", errors="replace")
                   for n in files)
    info = {"id": vid, "time": now, "date": time.strftime("%Y-%m-%d %H:%M", time.localtime(now)), "hash": hsh,
            "label": label, "good": bool(good), "runnable": runnable, "files": files}
    dest.mkdir(parents=True, exist_ok=True)
    (dest / "meta.json").write_text(json.dumps(info, indent=1), encoding="utf-8")
    os.replace(dest, final)
    prune(root, spare=spare)
    return info


def mark_good(root, vid, good=True):
    for v in versions(root):
        if v["id"] == vid:
            if bool(v.get("good")) != bool(good):
                v["good"] = bool(good)
                _write_meta(root, v)
            return v
    return None


def current(root, files=None):
    """The id of the saved version that equals the code now, or None."""
    hsh = code_hash(root, app_files(root) if files is None else files)
    for v in versions(root):
        if v.get("hash") == hsh:
            return v["id"]
    return None


def _put(todo):
    """Copy every (from, to) or none: all are copied beside their places first, then swapped in; when one cannot be, the
    ones already swapped go back. Raises what went wrong."""
    kept, new = [], []
    try:
        for s, d in todo:
            d.parent.mkdir(parents=True, exist_ok=True)
            tmp = d.with_name(d.name + ".restore-tmp")
            new.append(tmp)
            shutil.copy2(s, tmp)
        for (_, d), tmp in zip(todo, new):
            old = d.read_bytes() if d.is_file() else None
            os.replace(tmp, d)
            kept.append((d, old))
    except BaseException:
        for d, old in reversed(kept):
            if old is None:
                d.unlink()
            else:
                d.write_bytes(old)
        raise
    finally:
        for tmp in new:
            if tmp.exists():
                tmp.unlink()


def restore(root, vid=None, extra=()):
    """Put a saved version's files back over the app's code. The code being replaced is saved first.
    Returns {"restored": meta, "replaced": meta of what was there}. Raises ValueError, before anything is changed, for an
    unknown id, for a version from before 1.3.0 (startable) and for one saved without a part of its window (lacks)."""
    root = Path(root).resolve()
    vs = versions(root)
    now = app_files(root, extra)
    if vid is None:
        hsh = code_hash(root, now)
        pick = next((v for v in vs if v.get("good") and startable(v) and v.get("hash") != hsh and not lacks(root, v)), None)
        if pick is None:
            raise ValueError("no earlier version that opened fine")
    else:
        if not isinstance(vid, str) or not ID_RE.fullmatch(vid):
            raise ValueError("not a version id")
        pick = next((v for v in vs if v["id"] == vid), None)
        if pick is None:
            raise ValueError("unknown version")
        if not startable(pick):
            raise ValueError(TOO_OLD)
        missing = lacks(root, pick)
        if missing:
            raise ValueError(f"This version was saved without {', '.join(Path(n).name for n in missing)}, which its window needs, "
                             "so it can't be put back. Nothing was changed.")
    before = save(root, now, spare=pick["id"])       # what is there now, kept so this can be undone
    src = vdir(root) / pick["id"]
    todo = []
    for n in pick.get("files") or []:
        s, d = (src / n).resolve(), (root / n).resolve()
        if not s.is_file() or src.resolve() not in s.parents or root not in d.parents:
            raise ValueError(f"version {pick['id']} is damaged: {n}")
        todo.append((s, d))
    _put(todo)
    return {"restored": pick, "replaced": before}


def prune(root, keep=KEEP, spare=None):
    """Drop all but the newest `keep` versions; never the newest one that opened fine (the launcher falls back to it)
    nor `spare` (the one being put back). Versions from before 1.3.0 are neither counted nor dropped."""
    vs = [v for v in versions(root) if startable(v)]
    good = next((v["id"] for v in vs if v.get("good") and v.get("runnable")), None)
    for v in vs[keep:]:
        if v["id"] not in (good, spare):
            _drop(vdir(root) / v["id"])
    for d in vdir(root).iterdir() if vdir(root).is_dir() else ():      # a save that was cut off
        try:
            if (re.fullmatch(r"\.\d{8}-\d{6}-[0-9a-f]{8}\.\d+\.tmp", d.name) and d.is_dir()
                    and time.time() - d.stat().st_mtime > 3600):
                _drop(d)
        except FileNotFoundError:
            pass


def listing(root, extra=()):
    """What the hub's Versions view shows: newest first, with the one in use marked and,
    in "old", why one can't be put back."""
    cur = current(root, app_files(root, extra))
    return [{"id": v["id"], "date": v.get("date", ""), "label": v.get("label", ""), "good": bool(v.get("good")),
             "current": v["id"] == cur, "files": len(v.get("files") or []),
             **({} if startable(v) else {"old": TOO_OLD})} for v in versions(root)]


# ---------------------------------------------------------------- Show changes (Overarch's history.diff)
DIFF_CAP = 5000


def _lines(p):
    try:
        return Path(p).read_text(encoding="utf-8", errors="replace").splitlines()
    except FileNotFoundError:
        return []


def _safe(n):
    return isinstance(n, str) and n and not Path(n).is_absolute() and ".." not in Path(n).parts


def diff(root, vid, extra=()):
    """From a saved version to the code as it is now: {"lines", "cut", "added", "removed"} (unified diff, 3 lines of
    context, at most DIFF_CAP lines). Raises ValueError for an unknown id."""
    root = Path(root).resolve()
    if not isinstance(vid, str) or not ID_RE.fullmatch(vid):
        raise ValueError("not a version id")
    pick = next((v for v in versions(root) if v["id"] == vid), None)
    if pick is None:
        raise ValueError("unknown version")
    src = vdir(root) / vid
    names = sorted({n for n in (pick.get("files") or []) if _safe(n)} | set(app_files(root, extra)))
    lines = []
    for n in names:
        a, b = _lines(src / n), _lines(root / n)
        if a != b:
            lines += difflib.unified_diff(a, b, f"version {vid}/{n}", f"now/{n}", n=3, lineterm="")
    added = sum(1 for x in lines if x.startswith("+") and not x.startswith("+++"))
    removed = sum(1 for x in lines if x.startswith("-") and not x.startswith("---"))
    return {"lines": lines[:DIFF_CAP], "cut": len(lines) > DIFF_CAP, "added": added, "removed": removed}


# ---------------------------------------------------------------- backups (Overarch's history.backup)
BACKUP_DIR = ("backups", "auto")
BACKUP_ITEMS = ("source", "prompts", "tools", "*.md", "*.pyw")   # the project's own work; renders can be made again
BACKUP_TEXT = {}                                     # {folder: endings}: of these folders only files with these endings
KEEP_BACKUPS = 14                                    # every zip of the newest this many days that have one
KEEP_MANUAL = 5                                      # plus this many of the newest made with Back up now
SHRINK = 0.5                                         # a new zip under half the largest earlier one: delete nothing
SKIP_DIRS = {"__pycache__", ".pixelhub", "backups", "beta", ".git", "node_modules", ".webview"}
STORED = {".png", ".webp", ".jpg", ".jpeg", ".gif", ".zip", ".mp4", ".webm", ".ico"}   # compressed already
_ZIP = re.compile(r"project-(\d{4}-\d{2}-\d{2})(-\d{6})?\.zip")
_BACKING = threading.Lock()


def bdir(root):
    return Path(root).joinpath(*BACKUP_DIR)


def _tree(d):
    """The files under d, without SKIP_DIRS and Python environments (a folder with a pyvenv.cfg: installed packages,
    made again with pip)."""
    for at, dirs, files in os.walk(d):
        dirs[:] = sorted(x for x in dirs if x not in SKIP_DIRS and not os.path.isfile(os.path.join(at, x, "pyvenv.cfg")))
        for f in sorted(files):
            yield Path(at) / f


def _left_out(rel, text):
    """Is this file (its path from the project) left out of the backup? text: see BACKUP_TEXT."""
    return any(rel.startswith(d.strip("/") + "/") and not rel.lower().endswith(tuple(ends)) for d, ends in text.items())


def _backup_files(root, items, text):
    seen = set()
    for it in items:
        for p in sorted(root.glob(it)):
            for q in ([p] if p.is_file() else _tree(p) if p.is_dir() else []):
                rel = q.relative_to(root).as_posix()
                if q not in seen and not _left_out(rel, text):
                    seen.add(q)
                    yield q, rel


def _kept_size(z, text):
    """The size of an earlier backup without what today's backup leaves out on purpose, so the two can be compared."""
    try:
        with zipfile.ZipFile(z) as f:
            return sum(i.compress_size for i in f.infolist() if not _left_out(i.filename, text))
    except (OSError, zipfile.BadZipFile) as e:
        LOG(f"the backup {z.name} could not be looked into: {e!r}")
        return z.stat().st_size


def backups(root):
    """Overarch's backup.list: every zip in the folder, newest first."""
    d, out = bdir(root), []
    if d.is_dir():
        for z in d.glob("*.zip"):
            try:
                st = z.stat()
            except FileNotFoundError:
                continue
            m = _ZIP.fullmatch(z.name)
            out.append({"name": z.name, "path": str(z), "size": st.st_size, "mtime": st.st_mtime,
                        "at": time.strftime("%Y-%m-%d %H:%M", time.localtime(st.st_mtime)),
                        "kind": ("manual" if m.group(2) else "daily") if m else "other"})
    out.sort(key=lambda b: b["mtime"], reverse=True)
    for b in out:
        del b["mtime"]
    return {"backups": out, "folder": str(d), "keep": KEEP_BACKUPS, "keep_manual": KEEP_MANUAL}


def _prune_backups(d, made, text):
    own = [(z, _ZIP.fullmatch(z.name)) for z in d.glob("*.zip")]
    own = [(z, m.group(1), bool(m.group(2))) for z, m in own if m]
    size = _kept_size(made, text)
    big = max((_kept_size(z, text) for z, _, _ in own if z != made), default=0)
    if big and size < SHRINK * big:
        return [], (f"This backup ({size // 1024} KB) is much smaller than an earlier one ({big // 1024} KB), so no old "
                    "backup was removed. Check that the project still holds everything.")
    days = sorted({day for _, day, _ in own}, reverse=True)[:KEEP_BACKUPS]
    manual = sorted((z for z, _, m in own if m), key=lambda z: z.name, reverse=True)[:KEEP_MANUAL]
    removed, left = [], []
    for z, day, _ in own:
        if day not in days and z not in manual and z != made:
            try:
                z.unlink()
                removed.append(z.name)
            except OSError as e:
                LOG(f"the old backup {z.name} could not be removed: {e!r}")
                left.append(z.name)
    return removed, f"Old backups that could not be removed: {', '.join(left)}." if left else ""


def backup(root, items=BACKUP_ITEMS, force=False, text=None):
    """Overarch's backup.now (force) and its daily backup: zip the project's own work. Returns {"made", "files",
    "skipped", "skipped_count", "removed", "note"} or {"made": None, "why"}."""
    root = Path(root).resolve()
    text = BACKUP_TEXT if text is None else text
    with _BACKING:
        d, day = bdir(root), time.strftime("%Y-%m-%d")
        name = f"project-{day}-{time.strftime('%H%M%S')}.zip" if force else f"project-{day}.zip"
        if (d / name).is_file():
            return {"made": None, "why": "already backed up today"}
        files = list(_backup_files(root, items, text))
        if not files:
            return {"made": None, "why": "nothing to back up"}
        d.mkdir(parents=True, exist_ok=True)
        for old in d.glob(".project-*.zip.tmp"):     # left by an app that was ended while it zipped
            try:
                if time.time() - old.stat().st_mtime > 3600:
                    old.unlink()
            except FileNotFoundError:
                pass
            except OSError as e:
                LOG(f"{old} could not be removed: {e!r}")
        tmp, skipped = d / f".{name}.tmp", []
        try:
            with zipfile.ZipFile(tmp, "w") as z:
                for p, rel in files:
                    stored = p.suffix.lower() in STORED
                    try:
                        z.write(p, rel, compress_type=zipfile.ZIP_STORED if stored else zipfile.ZIP_DEFLATED,
                                compresslevel=None if stored else 6)
                    except OSError as e:
                        LOG(f"not in the backup: {rel}: {e!r}")
                        skipped.append(rel)
            os.replace(tmp, d / name)
        finally:
            if tmp.exists():
                tmp.unlink()
        removed, note = _prune_backups(d, d / name, text)
        if skipped:
            note = (note + " " if note else "") + f"{len(skipped)} file{'' if len(skipped) == 1 else 's'} could not be read and were left out."
        return {"made": str(d / name), "files": len(files) - len(skipped), "skipped": skipped[:20],
                "skipped_count": len(skipped), "removed": removed, "note": note}


def backup_async(root, items=BACKUP_ITEMS, log=LOG, tell=lambda title, text: None):
    """The daily backup on a thread of its own, so the window never waits for it. tell: what the person has to know."""
    def run():
        try:
            r = backup(root, items)
            if r.get("made"):
                log(f"backed up {r['files']} files to {r['made']}" + (f" ({r['note']})" if r.get("note") else ""))
                if r.get("note"):
                    tell("Today's backup", r["note"])
        except Exception as e:
            log(f"backup failed: {e!r}")
            tell("Today's backup failed", "Details are in .pixelhub/app.log.")
    t = threading.Thread(target=run, name="backup", daemon=True)
    t.start()
    return t


# ---------------------------------------------------------------- the beta build (Overarch's features/beta.py)
BETA_DIR = "beta"
BETA_MARK = "beta-build.json"
BETA_LOCK = "beta.lock"
_HELD = []                                           # the open lock file of a running beta (kept for the process)


def build(folder):
    """The beta's marker ({"built", "note", ...}) when this folder is a beta build, else None. ValueError: it is damaged."""
    try:
        info = json.loads((Path(folder) / BETA_MARK).read_text(encoding="utf-8"))
    except FileNotFoundError:
        return None
    except ValueError as e:
        raise ValueError(f"{Path(folder) / BETA_MARK} is damaged: {e}") from None
    if not isinstance(info, dict) or not info:
        raise ValueError(f"{Path(folder) / BETA_MARK} is damaged: not a beta's marker")
    return info


def beta_dir(root):
    return Path(root) / BETA_DIR


def running(folder):
    """True while a beta runs from this folder (it holds the lock)."""
    p = Path(folder) / BETA_LOCK
    if not p.is_file():
        return False
    import msvcrt
    with open(p, "r+b") as f:
        try:
            msvcrt.locking(f.fileno(), msvcrt.LK_NBLCK, 1)
        except PermissionError:
            return True
        f.seek(0)
        msvcrt.locking(f.fileno(), msvcrt.LK_UNLCK, 1)
        return False


def hold(folder):
    """Called by the beta at start: lock beta.lock while it runs. False when another beta window has it. Any other error goes
    up: a beta that can't tell whether it is the only one doesn't start."""
    import msvcrt
    p = Path(folder) / BETA_LOCK
    if not p.is_file():
        p.write_bytes(b"\0")
    f = open(p, "r+b")
    try:
        msvcrt.locking(f.fileno(), msvcrt.LK_NBLCK, 1)
    except PermissionError:
        f.close()
        return False
    except BaseException:
        f.close()
        raise
    _HELD.append(f)
    return True


def beta_info(root, here=None):
    """Overarch's beta.info. here: the running app's own beta marker (None in the main app)."""
    if here:
        return {"here": True, "available": False, "built": here.get("built", ""), "note": here.get("note", "")}
    b = build(beta_dir(root))
    if not b:
        return {"here": False, "available": False}
    return {"here": False, "available": True, "built": b.get("built", ""), "note": b.get("note", ""),
            "running": running(beta_dir(root))}


def make_beta(root, note="", src=None, take=(), extra=()):
    """Overarch's tools/make_beta.py: the app's code copied fresh into <root>/beta/, then each `take` file (project-
    relative) from the folder `src` on top: the change being tried. Returns the marker."""
    root = Path(root).resolve()
    if build(root):
        raise ValueError("this folder is a beta build: make the beta from the main app's folder")
    base = beta_dir(root)
    if base.exists() and not build(base):
        raise ValueError(f"{base} exists but is not a beta build: move it away first")
    if running(base):
        raise ValueError("the beta is open: close it first")
    take = [str(t).replace("\\", "/") for t in take]
    if any(not _safe(t) for t in take):
        raise ValueError("--take wants project-relative paths")
    if take and not src:
        raise ValueError("--take needs --from")
    for t in take:
        if not (Path(src) / t).is_file():
            raise ValueError(f"not found: {Path(src) / t}")
    if base.exists():
        shutil.rmtree(base)
    files = app_files(root, extra)
    for n in files:
        (base / n).parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(root / n, base / n)
    for t in take:
        (base / t).parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(Path(src) / t, base / t)
    info = {"built": time.strftime("%Y-%m-%d %H:%M"), "note": note, "files": sorted(set(files) | set(take)),
            "taken": take}
    (base / BETA_MARK).write_text(json.dumps(info, indent=1), encoding="utf-8")
    return info


def remove_beta(root):
    base = beta_dir(Path(root).resolve())
    if not base.exists():
        return False
    if not build(base):
        raise ValueError(f"{base} is not a beta build: left alone")
    if running(base):
        raise ValueError("the beta is open: close it first")
    shutil.rmtree(base)
    return True


def promote_beta(root, extra=()):
    """Make the beta's code the app's code: the code now is saved as a version first (so this can be undone with
    restore), then the beta's files are copied over it and the beta is removed. Returns that version's meta."""
    root = Path(root).resolve()
    base = beta_dir(root)
    info = build(base)
    if not info:
        raise ValueError("there is no beta build")
    if running(base):
        raise ValueError("the beta is open: close it first")
    names = [n for n in info.get("files") or [] if _safe(n) and (base / n).is_file()]
    if not names:
        raise ValueError("the beta holds no code")
    before = save(root, app_files(root, extra), label="before the beta of " + info.get("built", ""))
    _put([(base / n, root / n) for n in names])
    shutil.rmtree(base)
    return before


def main(argv=None):
    a = list(sys.argv[1:] if argv is None else argv)
    if len(a) < 2 or a[1] not in ("list", "save", "restore", "good", "diff", "backup", "beta"):
        print(__doc__)
        return 2
    root, cmd, rest = Path(a[0]).resolve(), a[1], a[2:]
    if cmd == "list":
        rows = listing(root)
        for v in rows:
            print(f"{v['id']}  {v['date']}  {'good' if v['good'] else '    '}  {'IN USE' if v['current'] else '      '}  "
                  f"{v['label'] or 'saved automatically'}{'  (before 1.3.0: can not be put back)' if v.get('old') else ''}")
        if not rows:
            print("No version saved yet.")
        return 0
    if cmd == "save":
        good = True if "--good" in rest else None
        label = " ".join(r for r in rest if r != "--good")
        v = save(root, label=label, good=good)
        print(f"saved {v['id']}  ({len(v['files'])} files)  {v['label']}")
        return 0
    if cmd == "diff":
        try:
            r = diff(root, rest[0] if rest else "")
        except ValueError as e:
            print(f"no diff: {e}")
            return 1
        print("\n".join(r["lines"]) or "No differences: this version matches the code as it is now.")
        print(f"\n{r['added']} lines added and {r['removed']} removed since this version{' (long diff cut)' if r['cut'] else ''}.")
        return 0
    if cmd == "backup":
        if "--list" in rest:
            b = backups(root)
            for z in b["backups"]:
                print(f"{z['at']}  {z['size'] // 1024:>8} KB  {z['kind']:<6}  {z['name']}")
            print(f"{len(b['backups'])} in {b['folder']}")
            return 0
        r = backup(root, force=True)
        print(f"backed up {r['files']} files to {r['made']}" + (f"\n{r['note']}" if r.get("note") else "")
              if r.get("made") else f"nothing backed up: {r.get('why')}")
        return 0
    if cmd == "beta":
        try:
            if "--remove" in rest:
                print("beta removed" if remove_beta(root) else "there is no beta build")
                return 0
            if "--promote" in rest:
                v = promote_beta(root)
                print(f"the beta's code is now the app's code; the code it replaced is kept as {v['id']}")
                return 0
            src, take, note, i = None, [], [], 0
            while i < len(rest):
                if rest[i] == "--from" and i + 1 < len(rest):
                    src, i = rest[i + 1], i + 2
                elif rest[i] == "--take":
                    i += 1
                    while i < len(rest) and not rest[i].startswith("--"):
                        take.append(rest[i])
                        i += 1
                else:
                    note.append(rest[i])
                    i += 1
            info = make_beta(root, " ".join(note), src, take)
        except ValueError as e:
            print(f"not done: {e}")
            return 1
        print(f"beta built {info['built']}: {len(info['files'])} files in {beta_dir(root)}"
              + (f" ({len(info['taken'])} taken from {src})" if info["taken"] else ""))
        return 0
    if cmd == "good":
        v = mark_good(root, rest[0]) if rest else None
        print(f"marked good: {v['id']}" if v else "unknown version")
        return 0 if v else 1
    try:
        r = restore(root, rest[0] if rest else None)
    except ValueError as e:
        print(f"not restored: {e}")
        return 1
    print(f"restored {r['restored']['id']} ({r['restored']['date']}); what was there is kept as {r['replaced']['id']}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
