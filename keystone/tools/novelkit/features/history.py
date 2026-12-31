"""Version history for files the app writes, and the daily zip backup of books/.

Versions live in `appdata/history/<slug>/<path inside the book>/`: one `<id>.v` file per version (the bytes as they
were before a write) and an `index.json` with {path, versions: [{id, at, reason, size}]}. Files outside a book use
the slug `_project`. `restore()` writes through `store.safe_write`, so the state it replaces becomes a version too
(a restore can itself be undone).

`backup()` zips books/, appdata/ and ideas/ (without .cache folders, temp and lock files, appdata/snapshots and anything secret)
into `backups/auto/books-<date>.zip`, at most once a day unless forced, keeps the last 14 days plus the newest manual ones
(see the backup section) and copies it to the second drive if one is set (safety.py). The app runs it on a background
thread at start (`backup_async`), never in self-tests.
"""
from __future__ import annotations

import difflib
import hashlib
import itertools
import json
import os
import re
import threading
import time
import zipfile
from pathlib import Path

from . import store

KEEP_VERSIONS = 100
KEEP_BACKUPS = 14
_VID = re.compile(r"^\d{8}-\d{6}-\d{3}-\d{3}$")
_SEQ = itertools.count()
_BACKUP_LOCK = threading.Lock()


def _hroot() -> Path:
    return store.PATHS["appdata"] / "history"


def _where(p: Path) -> tuple[str, str]:
    """(slug, path inside the book) for a file; files outside any book go under _project."""
    for d in p.parents:
        if (d / "book.yaml").is_file():
            return d.name, p.relative_to(d).as_posix()
    try:
        return "_project", p.relative_to(store.ROOT).as_posix()
    except ValueError:
        return "_other", f"{hashlib.sha1(str(p.parent).encode()).hexdigest()[:10]}/{p.name}"


def _dir(p: Path) -> Path:
    slug, rel = _where(p)
    d = (_hroot() / slug).joinpath(*rel.split("/"))
    return store.check(d)


def _rebuilt(d: Path) -> dict:
    """An index made from the `.v` files in `d` (used when index.json is damaged or locked: the versions themselves are kept)."""
    vs = []
    for f in sorted(d.glob("*.v")):
        vid = f.stem
        if not _VID.match(vid):
            continue
        try:
            at = time.strftime("%Y-%m-%d %H:%M:%S", time.strptime(vid[:15], "%Y%m%d-%H%M%S"))
            size = f.stat().st_size
        except (ValueError, OSError) as exc:
            store._note(f"version file {f} left out of the list: {exc}")
            continue
        vs.append({"id": vid, "at": at, "reason": "(index rebuilt)", "size": size})
    return {"versions": vs, "rebuilt": True}


def _index(d: Path) -> dict:
    f = d / "index.json"
    try:
        idx = store._parse(f, dict)
        if not isinstance(idx.get("versions", []), list):
            raise ValueError("versions should be a list")
        return idx
    except FileNotFoundError:
        return {"versions": []}
    except ValueError as exc:  # damaged: keep a copy, rebuild from the version files (never read as "no versions")
        store._keep_damaged(f, exc, dict)
        return _rebuilt(d)
    except OSError as exc:  # locked: the version files themselves say what there is
        store._note(f"{f} could not be read, so the list comes from the version files: {exc}")
        return _rebuilt(d)


def save(path, data=None, reason: str = "") -> str | None:
    """Keep `data` (bytes or text; default: the file's current bytes) as a version of `path`. Returns the id."""
    p = store.check(path)
    if data is None:
        if not p.is_file():
            return None
        data = p.read_bytes()
    if isinstance(data, str):
        data = data.encode("utf-8")
    d = _dir(p)
    d.mkdir(parents=True, exist_ok=True)
    t = time.time()
    vid = time.strftime("%Y%m%d-%H%M%S", time.localtime(t)) + f"-{int(t * 1000) % 1000:03d}-{next(_SEQ) % 1000:03d}"
    (d / f"{vid}.v").write_bytes(data)

    def add(idx):
        idx = idx if isinstance(idx, dict) else {"versions": []}
        if not isinstance(idx.get("versions", []), list):
            idx = _rebuilt(d)
        idx["path"] = str(p)
        vs = [v for v in idx.get("versions", []) if isinstance(v, dict) and v.get("id") != vid]  # a rebuilt index has it
        idx.pop("rebuilt", None)
        vs.append({"id": vid, "at": time.strftime("%Y-%m-%d %H:%M:%S", time.localtime(t)), "reason": str(reason)[:200],
                   "size": len(data)})
        for old in vs[:-KEEP_VERSIONS]:
            try:
                (d / f"{old['id']}.v").unlink()
            except FileNotFoundError:
                pass
            except OSError as exc:
                store._note(f"old version {old['id']} could not be removed: {exc}")
        idx["versions"] = vs[-KEEP_VERSIONS:]
        return idx
    store.update(d / "index.json", add, {"versions": []}, repair=lambda: _rebuilt(d))
    return vid


def versions(path) -> list[dict]:
    """Versions of `path`, newest first."""
    p = store.check(path)
    return list(reversed(_index(_dir(p)).get("versions", [])))


def _vfile(p: Path, vid: str) -> Path:
    if not _VID.match(str(vid)):
        raise ValueError("bad version id")
    f = _dir(p) / f"{vid}.v"
    if not f.is_file():
        raise FileNotFoundError("no such version")
    return f


def read_bytes(path, vid: str) -> bytes:
    """Version `vid` exactly as it was saved."""
    return _vfile(store.check(path), vid).read_bytes()


def read(path, vid: str) -> str:
    """Version `vid` as text, for showing (bytes that are not UTF-8 show as replacement characters)."""
    return read_bytes(path, vid).decode("utf-8", errors="replace")


def _text(p: Path) -> str:
    try:
        return p.read_bytes().decode("utf-8", errors="replace")
    except FileNotFoundError:
        return ""


def diff(path, vid: str, against: str | None = None, context: int = 3) -> dict:
    """Unified diff from version `vid` to the file as it is now (or to version `against`)."""
    p = store.check(path)
    a = read(p, vid)
    b = read(p, against) if against else _text(p)
    lines = list(difflib.unified_diff(a.splitlines(), b.splitlines(), f"version {vid}",
                                      f"version {against}" if against else "now", lineterm="", n=context))
    return {"lines": lines[:5000], "cut": len(lines) > 5000,
            "added": sum(1 for x in lines if x.startswith("+") and not x.startswith("+++")),
            "removed": sum(1 for x in lines if x.startswith("-") and not x.startswith("---"))}


def when(vid: str) -> str:
    """The time in a version or job id as people read it: "20261222-173122-045-001" -> "2026-12-22 5:31 PM"."""
    m = re.match(r"(\d{4})(\d\d)(\d\d)-([01]\d|2[0-3])([0-5]\d)", str(vid))
    if not m:
        return str(vid)
    y, mo, d, h, mi = m.groups()
    return f"{y}-{mo}-{d} {int(h) % 12 or 12}:{mi} {'AM' if int(h) < 12 else 'PM'}"


def restore(path, vid: str) -> dict:
    """Put version `vid` back. The text it replaces is saved as a version first, so this can be undone."""
    p = store.check(path)
    data = read_bytes(p, vid)  # bytes, so a file that is not UTF-8 comes back exactly as it was
    out = store.safe_write(p, data, None, reason=f"before restoring the version of {when(vid)}")
    out["restored"] = vid
    return out


def files(slug: str | None = None) -> list[dict]:
    """Every file that has versions: [{slug, rel, path, versions, last}], newest change first."""
    root = _hroot()
    out = []
    if not root.is_dir():
        return out
    for idx_file in root.rglob("index.json"):
        rel_dir = idx_file.parent.relative_to(root).parts
        if not rel_dir or (slug and rel_dir[0] != slug):
            continue
        idx = _index(idx_file.parent)
        vs = idx.get("versions", [])
        if not vs or not idx.get("path"):
            continue
        out.append({"slug": rel_dir[0], "rel": "/".join(rel_dir[1:]), "path": idx["path"], "versions": len(vs),
                    "last": vs[-1]["at"]})
    out.sort(key=lambda x: x["last"], reverse=True)
    return out


# ---- daily backup of books/, appdata/ and ideas/ ---------------------------------------------------------------------------------------
# App-made names only: books-<date>.zip (the daily one) and books-<date>-<HHMMSS>.zip (Back up now). Any other zip in
# the folder is never deleted. Pruning keeps every backup from the last KEEP_BACKUPS days that have one (counted per
# day, so a day of many manual backups counts once and a month away from the app ages nothing out), plus the
# KEEP_MANUAL newest manual ones. Nothing is pruned after a backup much smaller than the one before (an emptied or
# half-synced books/ must not push the good ones out).
_APP_ZIP = re.compile(r"^books-(\d{4}-\d{2}-\d{2})(?:-(\d{6}))?\.zip$")
KEEP_MANUAL = 5
SHRINK = 0.5


def _app_zips(d: Path) -> list[tuple[Path, str, bool]]:
    """(path, date, manual) for the zips this app made."""
    out = []
    for z in d.glob("books-*.zip"):
        m = _APP_ZIP.match(z.name)
        if m:
            out.append((z, m.group(1), bool(m.group(2))))
    return out


def list_backups() -> list[dict]:
    d = store.PATHS["backups"]
    if not d.is_dir():
        return []
    out = []
    for z in d.glob("*.zip"):
        try:
            st = z.stat()
        except OSError as exc:
            if not isinstance(exc, FileNotFoundError):
                store._note(f"list_backups, {z.name}: {exc}")
            continue
        m = _APP_ZIP.match(z.name)
        out.append({"name": z.name, "path": str(z), "size": st.st_size, "mtime": st.st_mtime,
                    "at": time.strftime("%Y-%m-%d %H:%M", time.localtime(st.st_mtime)),
                    "kind": ("manual" if m.group(2) else "daily") if m else "other"})
    out.sort(key=lambda x: x["mtime"], reverse=True)
    for x in out:
        x.pop("mtime")
    return out


_SECRET = re.compile(r"(?i)secret|token|passw|credential|cookie|api[_-]?key|^\.env|\.(pem|key|pfx)$")


def ideas_dir() -> Path:
    """The project's ideas/ folder: beside appdata/ (so tests and self-tests use their own)."""
    return store.PATHS["appdata"].parent / "ideas"


def is_temp(name: str) -> bool:
    return name.endswith((".tmp", ".lock")) or name.startswith("~$")   # .lock: store.update's, never data


def walk(folder: Path):
    """(file, path inside `folder` with "/") for every file, without .cache folders and temp files."""
    for d, dirs, fs in os.walk(folder):
        dirs[:] = sorted(x for x in dirs if x != ".cache")
        for f in sorted(fs):
            if not is_temp(f):
                fp = Path(d) / f
                yield fp, fp.relative_to(folder).as_posix()


def _backup_files():
    """(file, name in the zip, name for messages) for everything a backup holds."""
    keep_out = store.PATHS["backups"].resolve()
    for root, top in ((store.PATHS["books"], "books"), (store.PATHS["appdata"], "appdata"), (ideas_dir(), "ideas")):
        if not root.is_dir():
            continue
        for fp, rel in walk(root):
            if keep_out in fp.resolve().parents:
                continue
            if top == "appdata":
                parts = rel.split("/")
                # job snapshots are backups themselves; history mirrors story file names, so "secret" is fine there
                if parts[0] == "snapshots" or (parts[0] != "history" and any(_SECRET.search(x) for x in parts)):
                    continue
            yield fp, f"{top}/{rel}", rel if top == "books" else f"{top}/{rel}"


def _novel_bytes(z: Path) -> int:
    """The packed size of the novels in a backup (the shrink guard must not be fooled by app data). A zip that can't
    be opened counts whole."""
    try:
        with zipfile.ZipFile(z) as zf:
            return sum(i.compress_size for i in zf.infolist() if i.filename.startswith("books/"))
    except (OSError, zipfile.BadZipFile):
        return z.stat().st_size


def _prune(dst: Path, made: Path) -> tuple[list[str], str | None]:
    zips = _app_zips(dst)
    try:
        size = _novel_bytes(made)
        prev = [_novel_bytes(z) for z, _, _ in zips if z != made]
    except OSError:
        return [], "could not read the backup sizes, so no old backup was removed"
    if prev and size < SHRINK * max(prev):
        return [], (f"The novels in this backup ({size // 1024} KB) are much smaller than in an earlier one ({max(prev) // 1024} KB), "
                    "so no old backup was removed. Check that books/ still holds everything.")
    days = sorted({date for _, date, _ in zips}, reverse=True)[:KEEP_BACKUPS]
    manual = sorted((z for z, _, man in zips if man), key=lambda z: z.name, reverse=True)[:KEEP_MANUAL]
    removed = []
    for z, date, _ in zips:
        if z == made or date in days or z in manual:
            continue
        try:
            z.unlink()
            removed.append(z.name)
        except OSError as exc:
            store._note(f"old backup {z.name} could not be removed: {exc}")
    return sorted(removed), None


def backup(force: bool = False) -> dict:
    """Zip books/, appdata/ and ideas/ into backups/auto/ and copy it to the second drive if one is set. Without `force` (the daily run), does nothing if today's daily backup exists;
    `force` (Back up now) always makes a new manual one. Returns {made, files, skipped, removed, note, copy}."""
    out = _backup(force)
    if out.get("made"):
        from . import safety
        out["copy"] = safety.copy_out(out["made"])  # never raises; None when no second drive is set
    return out


def _backup(force: bool) -> dict:
    with _BACKUP_LOCK:
        src, dst = store.PATHS["books"], store.PATHS["backups"]
        if not src.is_dir():
            return {"made": None, "why": "no books folder"}
        today = time.strftime("%Y-%m-%d")
        dst.mkdir(parents=True, exist_ok=True)
        if not force and (dst / f"books-{today}.zip").exists():
            return {"made": None, "why": "already backed up today"}
        name = f"books-{today}-{time.strftime('%H%M%S')}.zip" if force else f"books-{today}.zip"
        while (dst / name).exists():  # two manual backups in the same second: wait for the next one
            time.sleep(1.05)
            name = f"books-{today}-{time.strftime('%H%M%S')}.zip"
        out = dst / name
        tmp = dst / f".{name}.tmp"
        n, skipped = 0, []
        try:
            with zipfile.ZipFile(tmp, "w", zipfile.ZIP_DEFLATED, compresslevel=6, strict_timestamps=False) as z:
                for fp, arc, shown in _backup_files():
                    try:
                        z.write(fp, arc)
                        n += 1
                    except OSError as exc:  # locked or removed mid-walk: keep the rest, but say so
                        skipped.append({"file": shown, "error": str(exc)[:120]})
            os.replace(tmp, out)
        finally:
            if tmp.exists():
                tmp.unlink()
        removed, note = _prune(dst, out)
        if skipped:
            note = ((note + " ") if note else "") + (f"{len(skipped)} file{'s' if len(skipped) > 1 else ''} could not be "
                                                     f"read and {'are' if len(skipped) > 1 else 'is'} not in this backup.")
        return {"made": str(out), "files": n, "skipped": skipped[:50], "skipped_count": len(skipped),
                "removed": removed, "note": note}


# ---- a snapshot of one book before a Claude job that may edit files -----------------------------------------------------
# appdata/snapshots/<id>.zip holds every file of the book (not .cache or app/media) plus manifest.json {rel: [size, sha1]}.
# changes() compares the book with it; restore_file() puts one file back through safe_write (so the job's version is
# kept in history too) or, for a file the job added, saves it as a version and removes it.
KEEP_SNAPSHOTS = 30
_SNAP_ID = re.compile(r"^[0-9]{8}-[0-9]{6}-[0-9]{3}-[a-z]+$")


def _snap_dir() -> Path:
    return store.PATHS["appdata"] / "snapshots"


def _snap_files(folder: Path):
    for d, dirs, fs in os.walk(folder):
        rel_d = Path(d).relative_to(folder).as_posix()
        dirs[:] = sorted(x for x in dirs if x != ".cache" and not (rel_d == "app" and x == "media"))
        for f in sorted(fs):
            if f.endswith(".lock"):
                continue
            fp = Path(d) / f
            yield fp, fp.relative_to(folder).as_posix()


def _digest(fp: Path) -> list:
    data = fp.read_bytes()
    return [len(data), hashlib.sha1(data).hexdigest()]


def snapshot(folder, sid: str) -> dict:
    """Zip `folder` (a book) as snapshot `sid`. Raises OSError/ValueError when that fails: the caller must not go on."""
    folder = store.check(folder)
    if not _SNAP_ID.match(str(sid)):
        raise ValueError("bad snapshot id")
    if not folder.is_dir():
        raise FileNotFoundError(f"no such book folder: {folder}")
    d = store.check(_snap_dir())
    d.mkdir(parents=True, exist_ok=True)
    out, tmp = d / f"{sid}.zip", d / f".{sid}.zip.tmp"
    manifest = {}
    try:
        with zipfile.ZipFile(tmp, "w", zipfile.ZIP_DEFLATED, compresslevel=6, strict_timestamps=False) as z:
            for fp, rel in _snap_files(folder):
                data = fp.read_bytes()  # an unreadable file fails the snapshot: better no job than a partial backup
                z.writestr("files/" + rel, data)
                manifest[rel] = [len(data), hashlib.sha1(data).hexdigest()]
            z.writestr("manifest.json", json.dumps({"folder": str(folder), "files": manifest}))
        os.replace(tmp, out)
    finally:
        if tmp.exists():
            tmp.unlink()
    snaps = sorted(d.glob("*.zip"), key=lambda f: f.name, reverse=True)
    for old in snaps[KEEP_SNAPSHOTS:]:
        try:
            old.unlink()
        except FileNotFoundError:
            pass
        except OSError as exc:
            store._note(f"old snapshot {old.name} could not be removed: {exc}")
    return {"id": sid, "zip": str(out), "files": len(manifest)}


def _snap(sid: str):
    if not _SNAP_ID.match(str(sid)):
        raise ValueError("bad snapshot id")
    z = _snap_dir() / f"{sid}.zip"
    if not z.is_file():
        raise FileNotFoundError("that backup is gone (only the newest 30 are kept)")
    zf = zipfile.ZipFile(z)
    return zf, json.loads(zf.read("manifest.json"))


def changes(sid: str) -> dict:
    """Files of the book that differ from snapshot `sid`: [{rel, change: changed|added|removed}]."""
    zf, man = _snap(sid)
    zf.close()
    folder = store.check(man["folder"])
    before, out, seen = man["files"], [], set()
    for fp, rel in _snap_files(folder):
        seen.add(rel)
        if rel not in before:
            out.append({"rel": rel, "change": "added"})
            continue
        try:
            st = fp.stat()
            if st.st_size != before[rel][0] or _digest(fp)[1] != before[rel][1]:
                out.append({"rel": rel, "change": "changed"})
        except OSError:
            out.append({"rel": rel, "change": "changed"})
    out += [{"rel": r, "change": "removed"} for r in sorted(set(before) - seen)]
    out.sort(key=lambda x: x["rel"])
    return {"folder": str(folder), "files": out}


def restore_file(sid: str, rel: str) -> dict:
    """Put one file back as it was in snapshot `sid`. Undoable: the replaced (or added) file is kept as a version."""
    zf, man = _snap(sid)
    try:
        folder = store.check(man["folder"])
        rel = str(rel).replace("\\", "/")
        if rel.startswith("/") or ".." in rel.split("/") or ":" in rel:
            raise ValueError("bad file name")
        target = store.check(folder / rel)
        if folder not in target.parents:
            raise ValueError("bad file name")
        if rel in man["files"]:
            data = zf.read("files/" + rel)
            target.parent.mkdir(parents=True, exist_ok=True)
            r = store.safe_write(target, data, None, reason=f"restored from the backup taken before the job of {when(sid)}")
            return {"ok": True, "rel": rel, "restored": True, "version": r.get("version")}
        if target.is_file():  # the job added it: keep it as a version, then remove it
            vid = save(target, None, f"removed: added by the job of {when(sid)}")
            target.unlink()
            return {"ok": True, "rel": rel, "removed": True, "version": vid}
        return {"ok": True, "rel": rel, "unchanged": True}
    finally:
        zf.close()


def backup_async() -> threading.Thread:
    """Run the daily backup on a daemon thread (app start). Errors go to app.log."""
    def run():
        try:
            r = backup()
            c = r.get("copy")
            if c and not c.get("ok"):
                from . import _log
                _log(f"daily backup: {c.get('message')}")
            if r.get("note"):
                from . import _log
                _log(f"daily backup: {r['note']} {r.get('skipped') or ''}")
        except Exception:
            from . import _log
            _log()
    t = threading.Thread(target=run, name="daily-backup", daemon=True)
    t.start()
    return t
