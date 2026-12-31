"""Backups and safety: restore test, restoring a novel from a backup, named checkpoints, a copy of the backups on a
second drive, and rescue copies of unsaved editor text.

Actions: safety.overview, safety.test, safety.novels, safety.compare, safety.diff, safety.copy_open, safety.put_back,
safety.checkpoint_save, safety.checkpoint_rename, safety.checkpoint_delete, safety.pick_folder, safety.copy_set,
safety.rescue_put, safety.rescue_drop, safety.rescue_list, safety.rescue_get, safety.move_make, safety.pick_file,
safety.move_check, safety.move_apply, safety.move_recover (the last five: moving to a new PC).

A backup zip and a checkpoint zip hold the same layout (`books/<slug>/...`), so one piece of code compares, copies and
puts back both. Every zip is checked before anything is unpacked: no absolute paths, drive letters, "..", device names,
and a cap on the unpacked size.
"""
from __future__ import annotations

import difflib
import hashlib
import json
import os
import re
import shutil
import stat
import struct
import tempfile
import threading
import time
import unicodedata
import uuid
import zipfile
import zlib
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import yaml

from . import _log, action, editing, history, rm_tree, store
from .. import filedialog
from ..book import FRONTMATTER, Book, parse_yaml
from ..model import Story

MAX_UNPACK = 3 * 1024 ** 3     # bytes a zip may unpack to
MAX_ENTRIES = 300_000
LIST_CAP = 300                 # files listed in a comparison
KEEP_COPY_CHECKPOINTS = 10     # newest checkpoints per novel that go to the second drive
TEXT_EXT = {".md", ".yaml", ".yml", ".json", ".txt", ".html", ".csv"}
_CP_ID = re.compile(r"^\d{8}-\d{6}-\d{3}$")
_DEVICE = re.compile(r"^(con|prn|aux|nul|com\d|lpt\d)(\..*)?$", re.I)


_UNREADABLE = (zipfile.BadZipFile, zlib.error, OSError, EOFError, RuntimeError, NotImplementedError, struct.error)


class BadBackup(ValueError):
    """A zip that cannot be used: damaged, or not safe to unpack."""


# ---- small helpers -----------------------------------------------------------------------------------------------
def _books() -> Path:
    return Path(store.PATHS["books"])


def _state_file() -> Path:
    return store.global_file("safety")


def _state() -> dict:
    d = store.read(_state_file(), {})
    return d if isinstance(d, dict) else {}


def _remember(key: str, value) -> None:
    def upd(cur):
        cur = cur if isinstance(cur, dict) else {}
        cur[key] = value
        return cur
    store.update(_state_file(), upd, {}, repair=dict)


def _now() -> str:
    return time.strftime("%Y-%m-%d %H:%M")


def _slug(v) -> str:
    s = str(v)
    if not s or s.startswith((".", "_")) or any(c in s for c in '/\\:*?"<>|') or s.rstrip(" .") != s:
        raise ValueError("That is not a novel folder name.")
    return s


def _open_zip(path: Path) -> zipfile.ZipFile:
    """The zip, with every entry checked. Raises BadBackup (nothing is unpacked before this passes)."""
    try:
        zf = zipfile.ZipFile(path)
    except (zipfile.BadZipFile, OSError, ValueError, NotImplementedError, struct.error) as exc:
        why = str(exc) if isinstance(exc, OSError) else "it is damaged, or it is not a zip file"
        raise BadBackup(f"The file {path.name} can't be used: {why}.") from None
    try:
        infos = zf.infolist()
        if len(infos) > MAX_ENTRIES or sum(i.file_size for i in infos) > MAX_UNPACK:
            raise BadBackup(f"{path.name} is too big to unpack safely.")
        for i in infos:
            name = i.orig_filename.replace("\\", "/")
            parts = name.rstrip("/").split("/")
            if name.startswith("/") or ":" in name or "\0" in name or any(
                    not p.rstrip(" .") or _DEVICE.match(p.rstrip(" .")) for p in parts):
                raise BadBackup(f"{path.name} holds a file path that is not safe ({name[:80]}), so it was not used.")
    except BadBackup:
        zf.close()
        raise
    return zf


def _entry(zf: zipfile.ZipFile, info) -> bytes:
    try:
        return zf.read(info)
    except _UNREADABLE as exc:
        raise BadBackup(f"The backup is damaged: {info.filename} can't be read ({exc}).") from None


def _skip_rel(rel: str) -> bool:
    parts = rel.split("/")
    return ".cache" in parts or history.is_temp(parts[-1])


def _members(zf: zipfile.ZipFile, slug: str) -> dict:
    """{path inside the novel: ZipInfo} for one novel in a zip."""
    head = f"books/{slug}/"
    out = {}
    for i in zf.infolist():
        name = i.filename.replace("\\", "/")
        if name.startswith(head) and not name.endswith("/") and not _skip_rel(name[len(head):]):
            out[name[len(head):]] = i
    return out


def _disk(folder: Path) -> dict:
    """{path inside the novel: file} as it is now."""
    if not folder.is_dir():
        return {}
    return {rel: fp for fp, rel in history.walk(folder) if not _skip_rel(rel)}


def _counts(rels) -> dict:
    rels = list(rels)
    n = lambda rx: sum(1 for r in rels if re.match(rx, r, re.I))  # noqa: E731
    return {"chapters": n(r"chapters/\d+\.md$"), "facts": n(r"facts/\d+\.ya?ml$"), "cards": n(r"canon/[^/]+/[^/]+\.md$"),
            "files": len(rels)}


def _source(kind: str, id: str, slug: str = "") -> tuple[Path, str]:
    """(zip file, its date) of a backup (by zip name) or a checkpoint (by novel and id)."""
    id = str(id)
    if kind == "backup":
        if Path(id).name != id or not id.lower().endswith(".zip"):
            raise ValueError("That is not a backup file.")
        p = store.PATHS["backups"] / id
        if not p.is_file():
            raise ValueError("That backup is gone.")
        m = re.search(r"\d{4}-\d{2}-\d{2}", id)
        return p, m.group() if m else time.strftime("%Y-%m-%d", time.localtime(p.stat().st_mtime))
    if kind == "checkpoint":
        if not _CP_ID.match(id):
            raise ValueError("That is not a checkpoint.")
        p = _cp_dir(slug) / f"{id}.zip"
        if not p.is_file():
            raise ValueError("That checkpoint is gone.")
        return p, f"{id[:4]}-{id[4:6]}-{id[6:8]}"
    raise ValueError("Unknown kind of backup.")


# ---- F17: test a backup ------------------------------------------------------------------------------------------
def _load_novel(folder: Path) -> dict:
    row = {"slug": folder.name, "title": folder.name, "loads": False, "chapters": 0, "facts": 0, "cards": 0,
           "problems": []}
    try:
        b = Book(folder)
        row["title"] = b.title
        Story(b)
        for n in b.chapter_numbers():
            b.chapter_body(n)
        row.update(chapters=len(b.chapter_numbers()), facts=len(b.facts()), cards=len(b.entities()), loads=True)
        row["problems"] = [f"{w}: {m}" for w, m, _ in b.load_errors][:5]
    except Exception as exc:  # any failure means this novel does not load from this backup
        row["problems"] = [str(exc)[:200] or type(exc).__name__]
    return row


def test_backup(name: str) -> dict:
    """Unpack a backup into a temp folder, load every novel, parse the app data files. The folder is always removed."""
    out = {"zip": str(name), "at": _now(), "ok": False, "novels": [], "appdata": {"files": 0, "bad": []}, "error": ""}
    tmp = None
    try:
        p, _ = _source("backup", name)
        with _open_zip(p) as zf:
            tmp = Path(tempfile.mkdtemp(prefix="oa-restore-test-"))
            for i in zf.infolist():
                if i.filename.endswith("/"):
                    continue
                target = (tmp / i.filename.replace("\\", "/")).resolve()
                if tmp.resolve() not in target.parents:
                    raise BadBackup("The backup holds a file path that is not safe.")
                target.parent.mkdir(parents=True, exist_ok=True)
                target.write_bytes(_entry(zf, i))
        books = tmp / "books"
        if books.is_dir():
            out["novels"] = [_load_novel(d) for d in sorted(books.iterdir())
                             if d.is_dir() and not d.name.startswith((".", "_"))]
        data = tmp / "appdata"
        if data.is_dir():
            for f in sorted(data.rglob("*.json")):
                out["appdata"]["files"] += 1
                try:
                    json.loads(f.read_text(encoding="utf-8-sig"))
                except (ValueError, OSError):
                    out["appdata"]["bad"].append(f.relative_to(data).as_posix())
        bad = out["appdata"]["bad"]
        out["appdata"] = {"files": out["appdata"]["files"], "bad": bad[:20], "bad_count": len(bad)}
        out["ok"] = bool(out["novels"]) and all(n["loads"] for n in out["novels"]) and not bad
        if not out["novels"]:
            out["error"] = "This backup holds no novels."
    except (ValueError, OSError) as exc:
        out["error"] = str(exc)
    finally:
        if tmp is not None:
            rm_tree(tmp)
    return out


@action("safety.test")
def test_action(ctx, name: str = "") -> dict:
    if not name:
        zips = [b for b in history.list_backups() if b["kind"] != "other"]
        if not zips:
            raise ValueError("There is no backup to test yet. Press Back up now first.")
        name = zips[0]["name"]
    r = test_backup(name)
    _remember("test", r)
    return {"test": r}


# ---- S2 / S3: compare, copy, put back ----------------------------------------------------------------------------
@action("safety.novels")
def novels(ctx, kind: str, id: str, slug: str = "") -> dict:
    """The novels held by a backup."""
    p, _ = _source(kind, id, slug)
    with _open_zip(p) as zf:
        slugs = sorted({x[1] for x in (i.filename.replace("\\", "/").split("/") for i in zf.infolist())
                        if len(x) == 3 and x[0] == "books" and x[2] == "book.yaml" and not x[1].startswith((".", "_"))})
        out = []
        for s in slugs:
            title = s
            try:
                meta = parse_yaml(_entry(zf, _members(zf, s)["book.yaml"]).decode("utf-8-sig"), "book.yaml")
                title = str(meta.get("title") or s)
            except Exception as exc:
                _log(f"novels, title of {s}: {exc}")
            out.append({"slug": s, "title": title})
    return {"novels": out}


def _differs(zf, info, fp: Path) -> bool:
    try:
        if fp.stat().st_size != info.file_size:
            return True
        return zlib.crc32(fp.read_bytes()) != info.CRC
    except OSError:
        return True


def _is_record(rel: str) -> bool:
    """The app's own records of a novel (publishing marks, bookmarks, scene bank, word log ...)."""
    return rel.split("/")[0].lower() == "app"


def _compare(zf, slug: str) -> dict:
    mem = _members(zf, slug)
    if "book.yaml" not in mem:
        raise ValueError("That backup does not hold this novel.")
    now = _disk(_books() / slug)
    changed = sorted(r for r, i in mem.items() if r in now and _differs(zf, i, now[r]))
    only_backup = sorted(r for r in mem if r not in now)
    only_now = sorted(r for r in now if r not in mem)
    return {"mem": mem, "changed": changed, "only_backup": only_backup, "only_now": only_now,
            "then": _counts(mem), "now": _counts(now)}


@action("safety.compare")
def compare(ctx, kind: str, id: str, slug: str) -> dict:
    slug = _slug(slug)
    p, date = _source(kind, id, slug)
    with _open_zip(p) as zf:
        c = _compare(zf, slug)
    rows = [{"rel": r, "what": what, "text": Path(r).suffix.lower() in TEXT_EXT}
            for what in ("changed", "only_backup", "only_now") for r in c[what]]
    return {"slug": slug, "date": date, "then": c["then"], "now": c["now"], "exists": (_books() / slug).is_dir(),
            "count": {k: len(c[k]) for k in ("changed", "only_backup", "only_now")},
            "records": {k: sum(1 for r in c[k] if _is_record(r)) for k in ("changed", "only_backup")},
            "files": rows[:LIST_CAP], "total": len(rows), "cap": LIST_CAP}


@action("safety.diff")
def diff(ctx, kind: str, id: str, slug: str, rel: str) -> dict:
    """Lines from the backup to the file as it is now."""
    slug = _slug(slug)
    p, _ = _source(kind, id, slug)
    with _open_zip(p) as zf:
        mem = _members(zf, slug)
        if rel not in mem:
            raise ValueError("That file is not in the backup.")
        old = _entry(zf, mem[rel])
    fp = _disk(_books() / slug).get(rel)
    new = fp.read_bytes() if fp else b""
    if Path(rel).suffix.lower() not in TEXT_EXT or b"\0" in old or b"\0" in new:
        return {"lines": [], "binary": True}
    return _diff_lines(old.decode("utf-8-sig", "replace"), new.decode("utf-8-sig", "replace"), "in the backup", "now")


def _diff_lines(a: str, b: str, an: str, bn: str) -> dict:
    lines = list(difflib.unified_diff(a.splitlines(), b.splitlines(), an, bn, lineterm="", n=3))
    return {"lines": lines[:5000], "cut": len(lines) > 5000,
            "added": sum(1 for x in lines[2:] if x.startswith("+")),
            "removed": sum(1 for x in lines[2:] if x.startswith("-"))}


def _copy_title(data: bytes, date: str) -> bytes:
    """book.yaml with the title marked as a copy; unchanged if it can't be read."""
    try:
        text = data.decode("utf-8")
        meta = parse_yaml(text.lstrip("\ufeff"), "book.yaml") or {}
        title = f"{meta.get('title') or 'Untitled'} (copy from {date})"
    except Exception as exc:
        _log(f"_copy_title: {exc}")
        return data
    line = "title: " + yaml.safe_dump(title, allow_unicode=True, default_style='"', width=10 ** 9).strip()
    new, n = re.subn(r"(?m)^(\ufeff?)title[ \t]*:[^\r\n]*(?:\r?\n[ \t]+[^\r\n]*)*", lambda m: m.group(1) + line,
                     text, count=1)
    if not n:
        bom = "\ufeff" if text.startswith("\ufeff") else ""
        new = bom + line + "\n" + text[len(bom):]
    return new.encode("utf-8")


@action("safety.copy_open")
def copy_open(ctx, kind: str, id: str, slug: str) -> dict:
    """Unpack the novel into a new folder books/<slug>-from-<date>. Never touches an existing folder."""
    slug = _slug(slug)
    p, date = _source(kind, id, slug)
    books = _books()
    books.mkdir(parents=True, exist_ok=True)
    tmp = books / f".copy-{uuid.uuid4().hex[:8]}"  # list_books skips names starting with "."
    try:
        with _open_zip(p) as zf:
            mem = _members(zf, slug)
            if "book.yaml" not in mem:
                raise ValueError("That backup does not hold this novel.")
            tmp.mkdir()
            for d in ("chapters", "facts", "canon", "outline", "summaries"):
                (tmp / d).mkdir()
            for rel, info in mem.items():
                target = (tmp / rel).resolve()
                if tmp.resolve() not in target.parents:
                    raise BadBackup("The backup holds a file path that is not safe.")
                target.parent.mkdir(parents=True, exist_ok=True)
                data = _entry(zf, info)
                target.write_bytes(_copy_title(data, date) if rel == "book.yaml" else data)
        name, i = f"{slug}-from-{date}", 1
        while True:
            dest = books / (name if i == 1 else f"{name}-{i}")
            if not dest.exists():
                os.rename(tmp, dest)
                break
            i += 1
    finally:
        if tmp.exists():
            rm_tree(tmp)
    store.allow_root(dest)
    return {"ok": True, "slug": dest.name, "path": str(dest), "files": len(mem)}


def _editor_unsaved() -> bool:
    d = editing._DIRTY
    return bool(d.get("on")) and str(d.get("what", "")).startswith(("chapter ", "card "))


@action("safety.put_back")
def put_back(ctx, kind: str, id: str, slug: str, records: bool = False) -> dict:
    """Write back the files that differ. A checkpoint is saved first; files that exist only now are left alone.
    While the novel's folder exists, the app's own records stay as they are unless `records` is set: an older set of
    publishing marks would offer chapters again that are already on the site."""
    slug = _slug(slug)
    if _editor_unsaved():
        raise ValueError("The editor has unsaved text. Save it or discard it first, then put the novel back.")
    p, date = _source(kind, id, slug)
    folder = _books() / slug
    with _open_zip(p) as zf:
        c = _compare(zf, slug)
        todo = c["changed"] + c["only_backup"]
        kept = [r for r in todo if _is_record(r)] if folder.is_dir() and not records else []
        todo = [r for r in todo if r not in set(kept)]
        # everything is read before anything is written, so a damaged backup changes nothing
        data = {r: _entry(zf, c["mem"][r]) for r in todo}
    if not todo:
        return {"ok": True, "done": [], "undo": [], "not_done": [], "checkpoint": None, "records_kept": len(kept)}
    mark = None
    if folder.is_dir():
        try:
            mark = save_checkpoint(folder, f"Before restoring {date}", damaged_ok=True)["name"]
        except Exception as exc:
            _log()
            raise ValueError(f"Nothing was put back: the checkpoint that goes first could not be saved ({exc}).") from None
    store.allow_root(folder)
    stamps = {r: (store.stamp(folder / r) if r in c["changed"] else "") for r in todo}
    done, undo, whole = [], [], not folder.is_dir()
    for k, rel in enumerate(todo):
        try:
            target = store.check(folder / rel)
            if folder.resolve() not in target.parents:
                raise ValueError("bad file name")
            r = store.safe_write(target, data[rel], stamps[rel], reason=f"put back from {p.name}")
            if not r.get("unchanged"):  # for the undo strip; a file that was not there before is taken away again
                undo.append({"file": rel, "version": r["version"], "stamp": r["stamp"], "created": stamps[rel] == ""})
        except Exception as exc:
            _log()
            return {"ok": False, "done": done, "not_done": todo[k:], "checkpoint": mark, "records_kept": len(kept),
                    "failed": f"{rel} could not be written: {exc}"}
        done.append(rel)
    # a novel that was gone altogether is not taken away again by one click
    return {"ok": True, "done": done, "undo": [] if whole else undo, "path": str(folder), "not_done": [],
            "checkpoint": mark, "records_kept": len(kept)}


# ---- S3: named checkpoints ---------------------------------------------------------------------------------------
def _cp_root() -> Path:
    return store.PATHS["backups"] / "checkpoints"


def _cp_dir(slug: str) -> Path:
    return _cp_root() / _slug(slug)


def _own_book(path: Path, damaged_ok: bool = False) -> Path:
    path = Path(path).resolve()
    if path.parent != _books().resolve() or not (damaged_ok or (path / "book.yaml").is_file()):
        raise ValueError("Checkpoints are for your own novels, not the sample one.")
    return path


def _cp_name(name) -> str:
    name = " ".join(str(name).split())[:80]
    if not name:
        raise ValueError("Give the checkpoint a name.")
    return name


def save_checkpoint(folder: Path, name: str, damaged_ok: bool = False) -> dict:
    """Zip the whole novel. Any file that can't be read fails it: a checkpoint is complete or not made.
    `damaged_ok` (before a restore only) also takes a novel folder that lost its book.yaml."""
    folder = _own_book(folder, damaged_ok)
    name = _cp_name(name)
    d = store.check(_cp_dir(folder.name))
    d.mkdir(parents=True, exist_ok=True)
    while True:
        t = time.time()
        cid = time.strftime("%Y%m%d-%H%M%S", time.localtime(t)) + f"-{int(t * 1000) % 1000:03d}"
        if not (d / f"{cid}.zip").exists():
            break
        time.sleep(0.002)
    out, tmp = d / f"{cid}.zip", d / f".{cid}.zip.tmp"
    files = []
    try:
        with zipfile.ZipFile(tmp, "w", zipfile.ZIP_DEFLATED, compresslevel=6, strict_timestamps=False) as z:
            for fp, rel in history.walk(folder):
                if not _skip_rel(rel):
                    z.write(fp, f"books/{folder.name}/{rel}")
                    files.append(rel)
        os.replace(tmp, out)
    finally:
        if tmp.exists():
            tmp.unlink()
    meta = {"name": name, "at": _now(), "slug": folder.name, "counts": _counts(files), "files": files}
    try:
        store.write(d / f"{cid}.json", meta)
    except OSError:
        out.unlink()
        raise
    return {"id": cid, "name": name, "at": meta["at"]}


def checkpoints(slug: str) -> list[dict]:
    """Newest first."""
    d = _cp_dir(slug)
    out = []
    if not d.is_dir():
        return out
    for z in sorted(d.glob("*.zip"), reverse=True):
        if not _CP_ID.match(z.stem):
            continue
        meta = store.read(d / f"{z.stem}.json", {})
        meta = meta if isinstance(meta, dict) else {}
        i = z.stem
        out.append({"id": i, "name": str(meta.get("name") or "Checkpoint"),
                    "at": str(meta.get("at") or f"{i[:4]}-{i[4:6]}-{i[6:8]} {i[9:11]}:{i[11:13]}"),
                    "size": z.stat().st_size, "counts": meta.get("counts") or {}})
    return out


@action("safety.checkpoint_save")
def checkpoint_save(ctx, book: str, name: str) -> dict:
    return {"ok": True, **save_checkpoint(ctx.book(book).path, name)}


@action("safety.checkpoint_rename")
def checkpoint_rename(ctx, slug: str, id: str, name: str) -> dict:
    p, _ = _source("checkpoint", id, slug)
    name = _cp_name(name)

    def upd(cur):
        cur = cur if isinstance(cur, dict) else {}
        cur["name"] = name
        return cur
    store.update(p.with_suffix(".json"), upd, {}, repair=dict)
    return {"ok": True, "name": name}


@action("safety.checkpoint_delete")
def checkpoint_delete(ctx, slug: str, id: str) -> dict:
    p, _ = _source("checkpoint", id, slug)
    store.check(p).unlink()
    p.with_suffix(".json").unlink(missing_ok=True)
    return {"ok": True}


# ---- F16: a second drive -----------------------------------------------------------------------------------------
def clean_folder(v) -> str:
    """The second-drive folder as stored ("" = off). Refused inside books/, appdata/ or the backup folder. It does not
    have to exist right now (the drive may be unplugged)."""
    v = str(v or "").strip().strip('"')
    if not v:
        return ""
    if len(v) > 500 or "\0" in v or not Path(v).is_absolute():
        raise ValueError("Give the full folder path, for example E:\\Keystone backups.")
    p = Path(v).resolve()
    for key, label in (("books", "the books folder"), ("appdata", "the app data folder"), ("backups", "the backup folder")):
        r = Path(store.PATHS[key]).resolve()
        if p == r or r in p.parents:
            raise ValueError(f"That is inside {label}. Pick a folder somewhere else, best on another drive.")
    return str(p)


def _copy_one(src: Path, dst: Path) -> None:
    tmp = dst.with_name(f".{dst.name}.tmp")
    try:
        shutil.copyfile(src, tmp)
        os.replace(tmp, dst)
    finally:
        if tmp.exists():
            tmp.unlink()


def copy_out(made) -> dict | None:
    """Copy a fresh backup (and the newest checkpoints) to the second drive. None when it is off. Never raises: the
    normal backup is already done."""
    try:
        from . import settings
        folder = str(settings.load().get("backup_copy") or "")
        if not folder:
            return None
        res = {"at": _now(), "ok": False, "folder": folder, "message": ""}
        try:
            d = Path(clean_folder(folder))
            made = Path(made)
            if not d.is_dir():
                res["message"] = f"The folder {folder} is not there. Is the drive plugged in? The backup on this PC is fine."
            else:
                _copy_one(made, d / made.name)
                extra = 0
                if _cp_root().is_dir():
                    for sd in sorted(x for x in _cp_root().iterdir() if x.is_dir()):
                        zips = sorted((z for z in sd.glob("*.zip") if _CP_ID.match(z.stem)), reverse=True)
                        for z in zips[:KEEP_COPY_CHECKPOINTS]:
                            to = d / "checkpoints" / sd.name
                            to.mkdir(parents=True, exist_ok=True)
                            for f in (z, z.with_suffix(".json")):
                                # names change on rename, so the small name file is always copied again
                                if f.is_file() and (f.suffix == ".json" or not (to / f.name).is_file()
                                                    or (to / f.name).stat().st_size != f.stat().st_size):
                                    _copy_one(f, to / f.name)
                                    extra += f.suffix == ".zip"
                for old in d.glob(".books-*.zip.tmp"):
                    old.unlink(missing_ok=True)
                history._prune(d, d / made.name)  # only files named like the app's own backups
                res.update(ok=True, message=f"Copied {made.name}" + (f" and {extra} checkpoint{'s' if extra != 1 else ''}."
                                                                    if extra else "."))
        except (OSError, ValueError) as exc:
            res["message"] = f"The copy to {folder} did not work: {exc}. The backup on this PC is fine."
        _remember("copy", res)
        return res
    except Exception:
        _log()
        return {"ok": False, "message": "The copy to the second drive did not work. The backup on this PC is fine."}


@action("safety.copy_set")
def copy_set(ctx, folder: str) -> dict:
    folder = clean_folder(folder)
    if folder and not Path(folder).is_dir():
        raise ValueError("That folder is not there. Make it first, or plug in the drive.")

    def upd(cur):
        cur = cur if isinstance(cur, dict) else {}
        cur["backup_copy"] = folder
        return cur
    store.update(store.global_file("settings"), upd, {})
    return {"ok": True, "folder": folder}


@action("safety.pick_folder")
def pick_folder(ctx, start: str = "") -> dict:
    """The system folder dialog (never in tests). {folder} is empty when cancelled."""
    if ctx.dry:
        return {"error": "The folder dialog is off in self-tests. Type the folder path instead."}
    win = getattr(ctx.api, "_win", None)
    if not (win and win.hwnd):
        return {"error": "No window to attach the dialog to. Type the folder path instead."}
    return {"folder": filedialog.pick(win.hwnd, start)}


@action("safety.overview")
def overview(ctx) -> dict:
    from . import settings
    from ..app import _label
    books = _books()
    mine = sorted(p for p in books.iterdir() if (p / "book.yaml").is_file() and not p.name.startswith((".", "_"))) \
        if books.is_dir() else []
    st = _state()
    return {"backups": history.list_backups(), "folder": str(store.PATHS["backups"]), "keep": history.KEEP_BACKUPS,
            "keep_manual": history.KEEP_MANUAL, "test": st.get("test"),
            "novels": [{"slug": p.name, "label": _label(p), "path": str(p)} for p in mine],
            "checkpoints": {p.name: checkpoints(p.name) for p in mine},
            "copy": {"folder": settings.load().get("backup_copy") or "", "last": st.get("copy")}}


# ---- S4: unsaved text survives a crash ---------------------------------------------------------------------------
def _rescue_file() -> Path:
    return store.global_file("rescue")


def _entries() -> dict:
    d = store.read(_rescue_file(), {})
    e = d.get("entries") if isinstance(d, dict) else None
    return e if isinstance(e, dict) else {}


def _key(book: str, kind: str, ref) -> str:
    if kind not in ("chapter", "card"):
        raise ValueError("unsaved text is for a chapter or a card")
    return f"{os.path.normcase(str(book))}|{kind}|{ref}"


def _sha(text: str) -> str:
    return hashlib.sha1(editing._lf(text).encode("utf-8")).hexdigest()


def _on_disk(ctx, book: str, kind: str, ref) -> tuple[str | None, str]:
    """(text the editor would show now, its stamp); (None, "") when the novel or file is gone or unreadable."""
    try:
        if kind == "chapter":
            p = editing._chapter_path(ctx.book(book), int(ref))
            _, _, body = editing._split_chapter(p.read_bytes(), p.name)
        else:
            p = editing._card_path(ctx, book, ref)
            _, body = editing._decode(p.read_bytes(), p.name)
        return editing._lf(body), store.stamp(p)
    except FileNotFoundError:
        return None, ""
    except Exception as exc:
        _log(f"_on_disk: {exc}")
        return None, ""


def _forget(key: str) -> None:
    if key not in _entries():
        return

    def upd(cur):
        cur = cur if isinstance(cur, dict) else {}
        if isinstance(cur.get("entries"), dict):
            cur["entries"].pop(key, None)
        return cur
    store.update(_rescue_file(), upd, {})


@action("safety.rescue_put")
def rescue_put(ctx, book: str, kind: str, ref, text: str, base: str) -> dict:
    """Keep unsaved editor text. `base` is the text the editor started from. Text equal to the file clears the copy."""
    key = _key(book, kind, ref)
    text = editing._text_arg(text, "text")
    base = editing._text_arg(base, "base")
    ctx.book(book)
    disk, _ = _on_disk(ctx, book, kind, ref)
    if disk is not None and editing._lf(text) == disk:
        _forget(key)
        return {"ok": True, "kept": False}
    entry = {"book": str(book), "kind": kind, "ref": ref, "text": text, "base": _sha(base),
             "at": time.strftime("%Y-%m-%d %H:%M:%S")}

    def upd(cur):
        cur = cur if isinstance(cur, dict) else {}
        e = cur.get("entries")
        e = e if isinstance(e, dict) else {}
        e[key] = entry
        cur["entries"] = e
        return cur
    store.update(_rescue_file(), upd, {})
    return {"ok": True, "kept": True}


@action("safety.rescue_drop")
def rescue_drop(ctx, book: str, kind: str, ref) -> dict:
    _forget(_key(book, kind, ref))
    return {"ok": True}


@action("safety.rescue_list")
def rescue_list(ctx) -> dict:
    out = []
    for key, e in list(_entries().items()):
        if not isinstance(e, dict) or not isinstance(e.get("text"), str):
            continue
        disk, _ = _on_disk(ctx, e.get("book"), e.get("kind"), e.get("ref"))
        if disk is not None and editing._lf(e["text"]) == disk:
            _forget(key)
            continue
        out.append({"book": e.get("book"), "kind": e.get("kind"), "ref": e.get("ref"), "at": e.get("at", ""),
                    "novel": Path(str(e.get("book"))).name, "gone": disk is None,
                    "changed": disk is not None and _sha(disk) != e.get("base")})
    out.sort(key=lambda x: x["at"], reverse=True)
    return {"entries": out}


@action("safety.rescue_get")
def rescue_get(ctx, book: str, kind: str, ref) -> dict:
    e = _entries().get(_key(book, kind, ref))
    if not isinstance(e, dict):
        raise ValueError("That unsaved text is gone.")
    disk, stamp = _on_disk(ctx, book, kind, ref)
    text = editing._lf(str(e.get("text", "")))
    return {"text": text, "at": e.get("at", ""), "disk": disk, "stamp": stamp,
            "changed": disk is not None and _sha(disk) != e.get("base"),
            "diff": _diff_lines(disk or "", text, "the file now", "your unsaved text")}


# ---- S5: move to a new PC ----------------------------------------------------------------------------------------
# A moving file is a full backup (novels, lists, ideas, version history) plus overarch-move.json. Bringing one in treats
# it as untrusted: every name is checked before anything is unpacked, only known kinds of data files are used (the rest is
# named and left out), it is read and loaded in a temp folder, and nothing is written before the confirm click. Then a full
# backup goes first, and every write is noted on disk before it happens (_Journal), so an import that fails, or an app that
# is closed half way, is put back exactly.
MOVE_FILE = "overarch-move.json"
MOVE_FORMAT = 1
MOVE_EXT = {".md", ".txt", ".yaml", ".yml", ".json", ".jsonl", ".csv", ".tsv", ".png", ".jpg", ".jpeg", ".webp", ".gif",
            ".pdf", ".epub", ".docx"}
MOVE_LISTS = {"watchlist": "Watchlist", "contests": "Contests", "ideas": "Idea notes", "authornotes": "Author's notes"}
# settings that may come along. Not: the path of the Claude program, the second drive, Windows notices, and any key this
# list does not know (it could start something). The reminder keeps this PC's on/off.
MOVE_SETTINGS = ("theme", "text_size", "contrast", "reduce_motion", "tabs", "shortcuts", "reader", "daily_goal",
                 "author_name", "reminder", "default_book")
MOVE_MAX_FILE = 200 * 1024 ** 2
MOVE_RATIO = 100               # a zip that unpacks to more than this many times its size (above 50 MB) is refused
_AGENT = {"claude.md", "claude.local.md", "agents.md", "gemini.md"}
_SHORT = re.compile(r"^[^.]{1,8}~\d+[^.]*(\.[^.]{0,3})?$")   # Windows' short names (DEMON-~1) can mean another folder
_DEVICE2 = re.compile(r"^(con|prn|aux|nul|conin\$|conout\$|(com|lpt)[0-9\u00b9\u00b2\u00b3])$", re.I)
_MOVE = threading.Lock()


def _fold(name: str) -> str:
    """How Windows compares names: without case (and with accents in one form)."""
    return unicodedata.normalize("NFC", name).casefold()


def _move_names(zf: zipfile.ZipFile, size: int) -> dict:
    """{name: ZipInfo} of the files in a moving file. Raises BadBackup for anything a file made here never holds."""
    out, dirs, seen = {}, {}, set()

    def bad(name, why):
        raise BadBackup(f"This file was not used: {why} ({name[:80]}).")
    for i in zf.infolist():
        name = i.orig_filename
        mode, folder = i.external_attr >> 16, name.endswith("/")
        parts = name.rstrip("/").split("/")
        if "\\" in name or any(ord(c) < 32 or c in '<>:"|?*' for c in name) or len(name) > 400:
            bad(name, "it holds a file name Windows can't use")
        for p in parts:
            if not p or p != p.rstrip(" .") or _DEVICE2.match(p.split(".")[0].rstrip(" ")):
                bad(name, "it holds a file path that is not safe")
        if stat.S_IFMT(mode) not in (0, stat.S_IFREG, stat.S_IFDIR) or i.external_attr & 0x400:
            bad(name, "it holds a link instead of a file")
        if i.flag_bits & 0x1:
            bad(name, "it is locked with a password")
        if i.compress_type not in (zipfile.ZIP_STORED, zipfile.ZIP_DEFLATED):
            bad(name, "it is packed in a way the app does not use")
        if i.file_size > MOVE_MAX_FILE:
            bad(name, "it holds a file that is too big")
        if name != MOVE_FILE and (parts[0] not in ("books", "appdata", "ideas") or (len(parts) == 1 and not folder)):
            bad(name, "it holds files outside the novels, lists and ideas")
        for k in range(1, len(parts) + (1 if folder else 0)):   # one spelling per folder, or two would merge into one
            d = "/".join(parts[:k])
            if dirs.setdefault(_fold(d), d) != d:
                bad(name, "it holds the same folder in two spellings")
        if folder:
            continue
        if _fold(name) in seen:
            bad(name, "it holds the same file twice")
        seen.add(_fold(name))
        out[name] = i
    for name in out:
        if _fold(name) in dirs:
            bad(name, "a name in it is both a file and a folder")
    total = sum(i.file_size for i in out.values())
    if total > 50 * 1024 ** 2 and total > MOVE_RATIO * size:
        raise BadBackup("This file was not used: it unpacks to far more than its size, as a harmful zip does.")
    return out


def _move_left(parts: list[str]) -> str:
    """Why a file does not come along ("" = it does). `parts` = its path inside the novel, list folder or ideas."""
    if any(p.startswith(".") for p in parts):
        return "Hidden files and folders"
    if any(_SHORT.match(p) for p in parts):
        return "Names Windows can mistake for another file"
    if parts[-1].lower() in _AGENT:
        return "Instruction files for Claude and other AI tools"
    if Path(parts[-1]).suffix.lower() not in MOVE_EXT:
        return "Programs, web pages and other kinds of files a novel does not need"
    return ""


def _move_sort(names: dict) -> dict:
    """What each entry is: {novels: {slug: {rel: name}}, lists: {id: name}, settings: name, ideas: {rel: name},
    history: {slug: {rel: {file: name}}}, left: {why: [names]}}."""
    out = {"novels": {}, "lists": {}, "settings": None, "ideas": {}, "history": {}, "left": {}}
    leave = lambda name, why: out["left"].setdefault(why, []).append(name)  # noqa: E731
    for name in sorted(names):
        parts = name.split("/")
        top, rest = parts[0], parts[1:]
        if name == MOVE_FILE:
            continue
        if top == "books":
            if len(rest) < 2 or rest[0].startswith((".", "_")):
                leave(name, "Files beside the novels")
            elif why := _move_left(rest):
                leave(name, why)
            else:
                out["novels"].setdefault(rest[0], {})["/".join(rest[1:])] = name
        elif top == "ideas":
            why = _move_left(rest) if rest else "Files beside the novels"
            if why:
                leave(name, why)
            else:
                out["ideas"]["/".join(rest)] = name
        elif rest[:1] == ["history"]:
            f = rest[-1]
            if len(rest) < 4 or rest[1].startswith((".", "_")) or not (f == "index.json" or (
                    f.endswith(".v") and history._VID.match(f[:-2]))) or _move_left(rest[1:-1]):
                leave(name, "Old versions of files that do not belong to a novel")
            else:
                out["history"].setdefault(rest[1], {}).setdefault("/".join(rest[2:-1]), {})[f] = name
        elif rest == ["settings.json"]:
            out["settings"] = name
        elif len(rest) == 1 and rest[0].endswith(".json") and rest[0][:-5] in MOVE_LISTS:
            out["lists"][rest[0][:-5]] = name
        else:
            leave(name, "Things that belong to the other PC: Claude job records, test results, unsaved text")
    for slug in [s for s, m in out["novels"].items() if "book.yaml" not in m]:
        for name in out["novels"].pop(slug).values():
            leave(name, "Folders without a book.yaml")
    for slug in [s for s in out["history"] if s not in out["novels"]]:
        for name in (n for fs in out["history"].pop(slug).values() for n in fs.values()):
            leave(name, "Old versions of files that do not belong to a novel")
    return out


def _yaml_swells(text: str) -> bool:
    """A few lines of YAML can name each other so that reading them fills the memory. Counts without expanding."""
    if not (re.search(r"(?:^|[\s\[,{])&\S", text) and re.search(r"(?:^|[\s\[,{])\*\S", text)):
        return False
    size, busy = {}, set()

    def count(node) -> int:
        if id(node) in size:
            return size[id(node)]
        if id(node) in busy:
            raise ValueError("a loop")
        busy.add(id(node))
        n = 1
        if isinstance(node, yaml.SequenceNode):
            n += sum(count(x) for x in node.value)
        elif isinstance(node, yaml.MappingNode):
            n += sum(count(k) + count(v) for k, v in node.value)
        busy.discard(id(node))
        size[id(node)] = n
        return n
    try:
        node = yaml.compose(text, Loader=yaml.SafeLoader)
        return node is not None and count(node) > 500_000
    except yaml.YAMLError:
        return False       # the novel's own loader names the mistake
    except (ValueError, RecursionError):
        return True


def _move_problems(folder: Path, rels) -> list[str]:
    """Why a novel from the file can't be brought in: JSON that does not parse, YAML that swells, or it does not load."""
    out = []
    for rel in rels:
        ext = Path(rel).suffix.lower()
        if ext not in (".json", ".yaml", ".yml", ".md"):
            continue
        text = (folder / rel).read_bytes().decode("utf-8-sig", "replace")
        if ext == ".json":
            try:
                json.loads(text)
            except (ValueError, RecursionError):
                out.append(f"{rel} is damaged (not valid JSON)")
            continue
        m = FRONTMATTER.match(text) if ext == ".md" else None
        if (ext != ".md" or m) and _yaml_swells(m.group(1) if m else text):
            out.append(f"{rel} is not safe to read")
    if out:
        return out[:5]
    row = _load_novel(folder)
    return [] if row["loads"] else [f"It does not load: {row['problems'][0]}"]


def _move_settings(data) -> tuple[dict, str, list[str]]:
    """(settings that may come along, why none may, names left out), checked exactly as settings.set checks them."""
    from . import reading, settings
    if not isinstance(data, dict):
        return {}, "The settings in the file are damaged.", []
    left = sorted(str(k)[:60] for k in data if k not in MOVE_SETTINGS)
    out = {}
    try:
        for k in MOVE_SETTINGS:
            if k not in data:
                continue
            v = data[k]
            if k == "reader" and not isinstance(v, dict):
                raise ValueError("the reader settings are damaged")
            if k == "reminder" and isinstance(v, dict):
                v = {**v, "on": settings.load()["reminder"]["on"]}
            out[k] = settings._clean(k, reading._clean_prefs(v) if k == "reader" else v)
    except (ValueError, TypeError) as exc:
        return {}, f"The settings in the file can't be used: {exc}.", left
    return out, "", left


def _by_fold(folder: Path) -> dict:
    return {_fold(rel): (rel, fp) for rel, fp in _disk(folder).items()}


def _move_diff(here: dict, src: Path, rels) -> dict:
    """{changed, added, only: [paths]}; `here` = _by_fold(the folder on this PC). Paths are spelled as they are here."""
    changed, added, both = [], [], set()
    for rel in rels:
        mine = here.get(_fold(rel))
        if mine is None:
            added.append((rel, rel))
            continue
        both.add(_fold(rel))
        a, b = src / rel, mine[1]
        if a.stat().st_size != b.stat().st_size or a.read_bytes() != b.read_bytes():
            changed.append((rel, mine[0]))
    only = [r for k, (r, _) in here.items() if k not in both and not _move_left(["x", *r.split("/")])]
    return {"changed": changed, "added": added, "only": only}


class _Writer:
    """Writes many small new files a few at a time: a virus scanner looks at each one as it closes, so one by one a long
    novel takes a minute. An error comes out of put() or the end of the with block."""

    def __enter__(self):
        self.pool, self.todo, self.size, self.dirs = ThreadPoolExecutor(8), [], 0, set()
        return self

    def put(self, target: Path, data: bytes) -> None:
        if target.parent not in self.dirs:
            target.parent.mkdir(parents=True, exist_ok=True)
            self.dirs.add(target.parent)
        self.todo.append((target, data))
        self.size += len(data)
        if self.size > 32 * 1024 ** 2 or len(self.todo) >= 500:
            self.flush()

    def flush(self) -> None:
        todo, self.todo, self.size = self.todo, [], 0
        list(self.pool.map(lambda x: x[0].write_bytes(x[1]), todo))

    def __exit__(self, kind, *a):
        try:
            if kind is None:
                self.flush()
        finally:
            self.pool.shutdown()


class _Moving:
    """A moving file, checked and unpacked into a temp folder (removed on exit), compared with this PC."""

    def __init__(self, path):
        text = str(path or "").strip().strip('"')
        p = Path(text)
        if not text or "\0" in text or not p.is_absolute() or p.suffix.lower() != ".zip":
            raise ValueError("Give the full path of the moving file, for example E:\\keystone-move-2026-12-22.zip.")
        if not p.is_file():
            raise ValueError("That file is not there.")
        self.path, self.tmp = p, None

    def __enter__(self):
        self.tmp = Path(tempfile.mkdtemp(prefix="oa-move-")).resolve()
        try:
            self._read()
            self._compare()
        except BaseException:
            self.__exit__()
            raise
        return self

    def __exit__(self, *a):
        rm_tree(self.tmp)

    def _read(self):
        size = self.path.stat().st_size
        with _open_zip(self.path) as zf:
            names = _move_names(zf, size)
            if MOVE_FILE not in names or names[MOVE_FILE].file_size > 1024 ** 2:
                raise BadBackup("This is not a moving file. Make one on the old PC with Make a moving file. To use a "
                                "normal backup, put it in the backup folder and press Restore beside it.")
            try:
                self.info = json.loads(_entry(zf, names[MOVE_FILE]).decode("utf-8"))
            except (ValueError, RecursionError):
                self.info = None
            if not isinstance(self.info, dict) or self.info.get("format") != MOVE_FORMAT:
                raise BadBackup("This moving file was made by another version of the app. Update the app on both PCs, "
                                "then make it again.")
            if sum(i.file_size for i in names.values()) + 100 * 1024 ** 2 > shutil.disk_usage(self.tmp).free:
                raise BadBackup("There is not enough free space on this PC to unpack this file.")
            self.what = _move_sort(names)
            left = {n for ns in self.what["left"].values() for n in ns}
            with _Writer() as w:
                for name, i in names.items():      # every file is read once, also the ones that are left out
                    target = None
                    if name not in left:           # _move_names checked the name; this is the second lock on the door
                        target = Path(os.path.abspath(self.tmp.joinpath(*name.split("/"))))
                        if self.tmp not in target.parents:
                            raise BadBackup("This file holds a file path that is not safe.")
                    self._pour(zf, i, target, w)
        h = hashlib.sha256()
        with open(self.path, "rb") as f:
            while chunk := f.read(1 << 20):
                h.update(chunk)
        self.hash = h

    @staticmethod
    def _pour(zf, info, target, w):
        try:
            if info.file_size <= 1 << 20 and target:
                with zf.open(info) as src:
                    data = src.read(info.file_size + 1)
                    if len(data) != info.file_size or src.read(1):
                        raise zipfile.BadZipFile("its size is not what it says")
                w.put(target, data)
                return
            if target:
                target.parent.mkdir(parents=True, exist_ok=True)
            with zf.open(info) as src, open(target or os.devnull, "wb") as out:
                n = 0
                while chunk := src.read(1 << 20):
                    n += len(chunk)
                    if n > info.file_size:
                        raise zipfile.BadZipFile("it is bigger than it says")
                    out.write(chunk)
                if n != info.file_size:
                    raise zipfile.BadZipFile("it ends too early")
        except _UNREADABLE as exc:
            raise BadBackup(f"The moving file is damaged: {info.filename} can't be read ({exc}).") from None

    def json(self, name):
        try:
            return json.loads((self.tmp / name).read_bytes().decode("utf-8-sig"))
        except (ValueError, RecursionError):
            return None

    def _compare(self):
        books, seen = _books(), []
        mine = {_fold(d.name): d for d in books.iterdir() if d.is_dir()} if books.is_dir() else {}
        self.novels, self.lists, self.diffs = [], [], {}

        def status(d, here):
            return "new" if not here else "different" if d["changed"] or d["added"] else "same"

        def note(key, d, here):   # what the user was shown; a change on this PC since then asks for a new check
            for part in ("changed", "added", "only"):
                seen.append([key, part, [[x, store._sig(here[_fold(x[1] if isinstance(x, tuple) else x)][1])]
                                         if part != "added" else [x, ""] for x in d[part]]])
        for slug, rels in sorted(self.what["novels"].items()):
            src, there = self.tmp / "books" / slug, mine.get(_fold(slug))
            here = _by_fold(there) if there else {}
            d = self.diffs[slug] = _move_diff(here, src, rels)
            title = slug
            problems = _move_problems(src, rels)
            if not problems:
                title = Book(src).title
            st = status(d, there)
            note(slug, d, here)
            self.novels.append({
                "slug": slug, "title": title, "here": there.name if there else "", "status": st, "problems": problems,
                "counts": _counts(rels), "counts_here": _counts(here) if there else None,
                "versions": sum(1 for fs in self.what["history"].get(slug, {}).values() for f in fs if f.endswith(".v")),
                "changed": len(d["changed"]), "added": len(d["added"]), "only": len(d["only"]),
                "choice": "skip" if problems else {"new": "add", "same": "mine", "different": "mine"}[st]})
        if self.what["ideas"]:
            here = _by_fold(history.ideas_dir())
            d = self.diffs["ideas/"] = _move_diff(here, self.tmp / "ideas", self.what["ideas"])
            note("ideas/", d, here)
            self._list("ideas/", "Idea files", status(d, here), text=f"{len(d['changed'])} changed, {len(d['added'])} only "
                       f"in the file, {len(d['only'])} only here")
        for id, name in sorted(self.what["lists"].items()):
            data, p = self.json(name), store.global_file(id)
            now = store.read(p, None)
            seen.append([id, store._sig(p)])
            n = lambda v: len(v["items"]) if isinstance(v, dict) and isinstance(v.get("items"), (list, dict)) else None  # noqa: E731
            text = f"{n(data)} in the file, {n(now) or 0} here" if n(data) is not None else ""
            self._list(id, MOVE_LISTS[id], "new" if not p.is_file() else "same" if data == now else "different", text=text,
                       problem="" if isinstance(data, dict) else "This list is damaged in the file.")
        self.settings = {}
        if self.what["settings"]:
            from . import settings
            self.settings, problem, left = _move_settings(self.json(self.what["settings"]))
            slug = self.settings.get("default_book")
            if slug and _fold(slug) not in {_fold(s) for s in self.what["novels"]} | set(mine):
                self.settings.pop("default_book")
            now = settings.load()
            seen.append(["settings", store._sig(store.global_file("settings"))])
            diff = [k for k, v in self.settings.items() if v != now.get(k)]
            self._list("settings", "Settings", "different" if diff else "same", problem=problem, text=", ".join(
                k.replace("_", " ") for k in diff))
            if left:
                self.what["left"]["Settings of the other PC: " + ", ".join(left[:12])] = []
        self.hash.update(json.dumps(seen, sort_keys=True, default=str).encode("utf-8"))
        self.key = self.hash.hexdigest()

    def _list(self, id, label, st, text="", problem=""):
        self.lists.append({"id": id, "label": label, "status": st, "text": text, "problem": problem,
                           "choice": "take" if st == "new" and not problem else "keep"})

    def date(self) -> str:
        m = re.match(r"\d{4}-\d{2}-\d{2}", str(self.info.get("made") or ""))
        return m.group() if m else time.strftime("%Y-%m-%d")


@action("safety.move_check")
def move_check(ctx, path: str) -> dict:
    """Read a moving file and compare it with this PC. Writes nothing (a temp folder is made and removed)."""
    with _Moving(path) as mv:
        return {"key": mv.key, "file": str(mv.path), "name": mv.path.name, "made": str(mv.info.get("made") or "")[:16],
                "size": mv.path.stat().st_size, "novels": mv.novels, "lists": mv.lists,
                "left": [{"why": why, "count": len(ns), "files": ns[:5]} for why, ns in sorted(mv.what["left"].items())]}


# ---- taking an import back ---------------------------------------------------------------------------------------
def _journal_dir() -> Path:
    return store.check(store.PATHS["backups"] / ".move-undo")   # the backups never hold their own folder


BEGUN = b'{"begun": 1}\n'      # the first line, so a list that lost everything can be told from one that was only begun


class _Journal:
    """How to take an import back, on disk: before each write a line in list.jsonl (and a copy of the old file). Done =
    it is called list.done. A list that is still there at the next start belongs to an app that was closed half way. Old
    files with a damaged list or none are never deleted."""

    def __init__(self):
        self.dir = _journal_dir()
        if self.dir.exists():
            _hold(self.dir)()      # raises when another window is using it
            if (self.dir / "list.jsonl").exists():
                raise ValueError("An earlier import still has to be taken back. Start the app again first.")
            if _lost(self.dir):
                if not set_aside(self.dir):
                    raise ValueError("The old files of an earlier import are still in use by another program. Close it, then "
                                     f"try again. They are in this folder: {self.dir}")
            else:
                shutil.rmtree(self.dir)
        self.dir.mkdir(parents=True)
        self.seen: set[str] = set()
        self.n = 0
        self.f = open(self.dir / "list.jsonl", "a", encoding="utf-8")
        self.busy = _hold(self.dir)
        self._lines([json.loads(BEGUN)])

    def _lines(self, rows: list[dict]) -> None:
        self.f.write("".join(json.dumps(r) + "\n" for r in rows))
        self.f.flush()
        os.fsync(self.f.fileno())

    def keep(self, *paths) -> None:
        """These files are about to be written, made or removed."""
        rows = []
        for p in map(store.check, paths):
            key = os.path.normcase(str(p))
            if key in self.seen:
                continue
            self.seen.add(key)
            top = None
            for d in p.parents:
                if d.exists():
                    break
                top = d
            if top is not None:
                self._folder(top, rows)
            elif p.is_file():
                st = p.stat()
                self.n += 1
                with open(self.dir / f"{self.n}.old", "wb") as f:
                    f.write(p.read_bytes())
                    f.flush()
                    os.fsync(f.fileno())
                rows.append({"path": str(p), "copy": f"{self.n}.old", "ns": [st.st_atime_ns, st.st_mtime_ns]})
            else:
                rows.append({"path": str(p), "copy": None})
        self._lines(rows)

    def _folder(self, d: Path, rows: list[dict]) -> None:
        key = os.path.normcase(str(d)) + os.sep
        if key not in self.seen:
            self.seen.add(key)
            rows.append({"dir": str(d)})

    def made(self, folder: Path) -> None:
        """This folder is about to be made (it is not there now)."""
        rows = []
        self._folder(store.check(folder), rows)
        self._lines(rows)

    def keep_versions(self, *paths) -> None:
        """store.safe_write adds a version for each of these files: note its version list, and the oldest version when the
        list is full (it drops out)."""
        todo, rows = [], []
        for p in paths:
            d = history._dir(store.check(p))
            todo.append(d / "index.json")
            if d.is_dir():
                vs = sorted(d.glob("*.v"))
                todo += vs[:max(0, len(vs) - history.KEEP_VERSIONS + 1)]
                rows.append({"versions": str(d), "names": [v.name for v in vs]})
        self.keep(*todo)
        self._lines(rows)

    def done(self) -> None:
        self.f.close()
        store._replace(self.dir / "list.jsonl", self.dir / "list.done")
        self.busy()
        _drop(self.dir)

    def back(self) -> tuple[list[str], str]:
        self.f.close()
        self.busy()
        return _take_back()


def _hold(d: Path):
    """Mark the journal as in use, so a second window of the app leaves it alone. -> a function that lets go."""
    f = open(d / "busy", "w")
    try:
        import msvcrt
        msvcrt.locking(f.fileno(), msvcrt.LK_NBLCK, 1)
    except ImportError:
        pass
    except OSError:
        f.close()
        raise ValueError("Another window of the app is bringing in a file right now.") from None
    return f.close


def set_aside(d: Path) -> Path | None:
    """Rename a folder of kept old files to `<name>-damaged-<time>`: nothing in it is touched or deleted any more.
    None = another program has a file in it open, so it stays where it is."""
    name, i = f"{d.name}-damaged-{time.strftime('%Y%m%d-%H%M%S')}", 1
    to = d.with_name(name)
    while to.exists():
        i += 1
        to = d.with_name(f"{name}-{i}")
    try:
        store._replace(d, to)
    except OSError as exc:
        _log(f"{d} could not be set aside: {exc}")
        return None
    return to


def _lost(d: Path) -> bool:
    """Old files are in there, and nothing says any more where they belong."""
    return (d / "list.damaged").exists() or not (d / "list.jsonl").exists() and not (d / "list.done").exists() and any(d.glob("*.old"))


def _drop(d: Path) -> None:
    """Delete a finished journal, its list.done last: old files without any list count as lost."""
    for p in d.glob("*.old"):
        try:
            p.unlink()
        except OSError as exc:
            _log(f"{p} could not be deleted: {exc}")
            return
    rm_tree(d)


def _row_ok(r) -> bool:
    if not isinstance(r, dict):
        return False
    if "versions" in r:
        return isinstance(r["versions"], str) and isinstance(r.get("names"), list)
    return ("begun" in r or isinstance(r.get("dir"), str)
            or isinstance(r.get("path"), str) and "copy" in r and (r["copy"] is None or isinstance(r["copy"], str)
                                                                   and isinstance(r.get("ns"), list) and len(r["ns"]) == 2))


def _read_journal(d: Path) -> tuple[list[dict], str]:
    """(the rows of the list, what is damaged in it or "")."""
    raw = (d / "list.jsonl").read_bytes()
    rows, bad, lines = [], "", raw.split(b"\n")
    for i, line in enumerate(lines, 1):
        if not line.strip():
            continue
        try:
            r = json.loads(line.decode("ascii"))           # the app writes nothing but ASCII
            if not _row_ok(r):
                raise ValueError("not a line the app writes")
        except ValueError as exc:
            if i < len(lines) or not line.startswith(b"{") or b"\0" in line:
                bad = f"line {i} is damaged: {exc}"
            continue                                       # else a crash cut off the last line: its write never happened
        if r.get("copy") and not (d / r["copy"]).is_file():
            bad = f"line {i}: the old file {r['copy']} is gone"
            continue
        rows.append(r)
    if not rows and any(d.glob("*.old")):
        bad = bad or "it is empty"
    return [r for r in rows if "begun" not in r], bad


def _take_back() -> tuple[list[str], str]:
    """Put everything back as the journal says, last write first. -> (files that could not be put back; those stay in the
    journal, and the next start tries again; what to tell when the list is damaged, or ""). The old files of a damaged list
    are never deleted: their folder is set aside whole, and stays the journal until that works."""
    d = _journal_dir()
    listing, mark = d / "list.jsonl", d / "list.damaged"
    rows = []
    if _lost(d) and not mark.exists():
        _log(f"{listing} is gone")
        store._atomic(mark, b"")
    if listing.exists():
        try:
            rows, bad = _read_journal(d)
        except OSError:
            _log()
            return ["the list of the import"], ""
        if bad:
            _log(f"{listing}: {bad}")
            if not mark.exists():
                store._atomic(mark, listing.read_bytes())
    stuck, names = [], []
    for r in reversed(rows):
        p = Path(r.get("dir") or r.get("versions") or r.get("path"))
        try:
            p = store.check(p)
            if "dir" in r:
                for i in range(5):
                    shutil.rmtree(p, ignore_errors=True)
                    if not p.exists():
                        break
                    time.sleep(0.1 * (i + 1))
                if p.exists():
                    raise PermissionError(f"{p.name} is in use")
            elif "versions" in r:
                for v in p.glob("*.v"):
                    if v.name not in r["names"]:
                        v.unlink()
            elif r["copy"] is None:
                p.unlink(missing_ok=True)
            else:
                old = (d / r["copy"]).read_bytes()
                if not p.is_file() or p.read_bytes() != old:
                    with store._lock(p):
                        store._atomic(p, old)
                os.utime(p, ns=tuple(r["ns"]))
        except Exception:
            _log()
            stuck.append(r)
            names.append(p.name)
    if stuck:
        store._atomic(listing, "".join(json.dumps(r) + "\n" for r in reversed(stuck)).encode("utf-8"))
        return names, ""
    if not mark.exists():
        store._replace(listing, d / "list.done")
        _drop(d)
        return [], ""
    store._atomic(listing, BEGUN)                          # what is put back is not put back a second time
    aside = set_aside(d)
    said = ("A part of the import's list is damaged, so some files may still be the ones from the moving file. Nothing was "
            f"deleted. The old files are in this folder: {aside or d}. If a novel or a list looks wrong, restore it from the "
            "backup made just before (Settings, Backups).")
    return [], said if aside else (f"{said} Another program has a file in that folder open. Close it and start the app again; "
                                   "until then no moving file can be brought in.")


def _recover() -> dict | None:
    """Take back an import that was cut off (the app was closed or crashed). None = there was none."""
    d = _journal_dir()
    if not (d / "list.jsonl").is_file() and not _lost(d):
        return None
    try:
        _hold(d)()
    except ValueError:
        return None
    names, damaged = _take_back()
    return {"ok": not names and not damaged, "message": "The app closed while it was bringing in a moving file. " + (
        f"Some files could not be put back yet: {', '.join(names[:5])}. Close other programs that use them and start the "
        "app again." if names else damaged or "Everything was put back as it was before.")}


@action("safety.move_recover")
def move_recover(ctx) -> dict:
    if not _MOVE.acquire(blocking=False):
        return {}
    try:
        return _recover() or {}
    finally:
        _MOVE.release()


# ---- bringing it in ----------------------------------------------------------------------------------------------
def _quiet_now() -> None:
    from . import workflow
    if _editor_unsaved():
        raise ValueError("The editor has unsaved text. Save it or discard it first.")
    if workflow.RUNNER.running():
        raise ValueError("A Claude job is running. Wait until it is done, or stop it first.")


def _move_write(j: _Journal, src: Path, dest: Path, d: dict, why: str) -> int:
    """Take the file's side for a folder that exists here. Files only here are left alone."""
    todo = [(a, store.check(dest / b)) for a, b in d["changed"] + d["added"]]
    stamps = {p: store.stamp(p) for _, p in todo}
    j.keep(*(p for _, p in todo))
    j.keep_versions(*(p for _, p in todo if stamps[p]))
    for rel, p in todo:
        if dest.resolve() not in p.parents:
            raise ValueError("bad file name")
        store.safe_write(p, (src / rel).read_bytes(), stamps[p], reason=why)
    return len(todo)


def _move_new(j: _Journal, src: Path, rels, slug: str, copy_from: str = "") -> Path:
    """The novel as a new folder; `copy_from` (a date) makes it a marked copy. It appears whole or not at all."""
    books = _books()
    stage = books / f".copy-{uuid.uuid4().hex[:8]}"   # list_books skips names starting with "."
    j.made(stage)
    stage.mkdir(parents=True)
    for d in ("chapters", "facts", "canon", "outline", "summaries"):
        (stage / d).mkdir()
    with _Writer() as w:
        for rel in rels:
            data = (src / rel).read_bytes()
            w.put(stage / rel, _copy_title(data, copy_from) if copy_from and rel == "book.yaml" else data)
    name = f"{slug}-from-{copy_from}" if copy_from else slug
    dest, i = books / name, 1
    while dest.exists():
        i += 1
        dest = books / f"{name}-{i}"
    j.made(dest)
    store._replace(stage, dest)
    store.allow_root(dest)
    return dest


def _move_versions(j: _Journal, mv: _Moving, slug: str, dest: Path) -> int:
    """Add the file's old versions to the ones here. Versions here are never dropped to make room; the list's paths are
    written new, because the other PC's folders are not this PC's."""
    todo, total = [], 0
    for rel, fs in mv.what["history"].get(slug, {}).items():
        d = store.check((history._hroot() / dest.name).joinpath(*rel.split("/")))
        mine = [v for v in history._index(d).get("versions", []) if isinstance(v, dict) and v.get("id")]
        have = {v["id"] for v in mine}
        said = mv.json(fs["index.json"]) if "index.json" in fs else None
        said = said.get("versions") if isinstance(said, dict) else None
        said = {str(v.get("id")): v for v in said if isinstance(v, dict)} if isinstance(said, list) else {}
        new = sorted(f[:-2] for f in fs if f.endswith(".v") and f[:-2] not in have)
        new = new[len(new) - max(0, min(len(new), history.KEEP_VERSIONS - len(mine))):]
        rows = []
        for vid in new:
            v, at = said.get(vid, {}), f"{vid[:4]}-{vid[4:6]}-{vid[6:8]} {vid[9:11]}:{vid[11:13]}:{vid[13:15]}"
            rows.append({"id": vid, "at": at, "reason": str(v.get("reason") or "from the other PC")[:200],
                         "size": (mv.tmp / fs[vid + ".v"]).stat().st_size})
        if rows:
            todo.append((d, rel, rows, sorted(mine + rows, key=lambda v: str(v["id"])), fs))
            total += len(rows)
    j.keep(*(p for d, _, rows, _, _ in todo for p in [d / "index.json", *(d / f"{v['id']}.v" for v in rows)]))
    with _Writer() as w:
        for d, _, rows, _, fs in todo:
            for v in rows:
                w.put(d / f"{v['id']}.v", (mv.tmp / fs[v["id"] + ".v"]).read_bytes())
    for d, rel, _, merged, _ in todo:
        store.write(d / "index.json", {"path": str(dest.joinpath(*rel.split("/"))), "versions": merged})
    return total


def _move_choices(mv: _Moving, choices) -> tuple[dict, dict]:
    """The user's choice per novel and per list, checked; one that is missing keeps what is here."""
    if not isinstance(choices, dict) or not all(isinstance(choices.get(k, {}), dict) for k in ("novels", "lists")):
        raise ValueError("The choices are missing.")
    novels, lists = {}, {}
    rows = {x["slug"]: x for x in mv.novels}
    for slug, c in choices.get("novels", {}).items():
        x = rows.get(slug)
        ok = () if x is None else ("skip",) if x["problems"] else {
            "new": ("add", "skip"), "same": ("mine",), "different": ("mine", "theirs", "copy")}[x["status"]]
        if c not in ok:
            raise ValueError(f"That choice does not fit {slug}.")
        if c not in ("mine", "skip"):
            novels[slug] = c
    rows = {x["id"]: x for x in mv.lists}
    for id, c in choices.get("lists", {}).items():
        x = rows.get(id)
        if x is None or c not in ("keep", "take") or (c == "take" and x["problem"]):
            raise ValueError(f"That choice does not fit {id}.")
        if c == "take" and x["status"] != "same":
            lists[id] = c
    return novels, lists


@action("safety.move_apply")
def move_apply(ctx, path: str, key: str, choices: dict) -> dict:
    """Bring in what was chosen after move_check. `key` is the check's: refused when the file or this PC's side changed
    since. choices = {novels: {slug: add|skip|mine|theirs|copy}, lists: {id: keep|take}}."""
    if not _MOVE.acquire(blocking=False):
        raise ValueError("A moving file is being brought in already.")
    try:
        _quiet_now()
        cut = _recover()
        if cut and not cut["ok"]:
            raise ValueError(cut["message"])
        with _Moving(path) as mv:
            if mv.key != str(key):
                raise ValueError("The file or something on this PC changed since the check. Check the file again.")
            novels, lists = _move_choices(mv, choices)
            if not novels and not lists:
                return {"ok": True, "novels": [], "lists": [], "files": 0, "versions": 0, "backup": None}
            _books().mkdir(parents=True, exist_ok=True)
            try:
                b = history.backup(force=True)
            except Exception as exc:
                _log()
                raise ValueError(f"Nothing was brought in: the backup that goes first did not work ({exc}).") from None
            if not b.get("made") or b.get("skipped_count"):
                raise ValueError("Nothing was brought in: the backup that goes first could not read every file. Close other "
                                 "programs that use your novels, then try again.")
            _quiet_now()
            return {**_move_all(ctx, mv, novels, lists), "backup": Path(b["made"]).name}
    finally:
        _MOVE.release()


def _move_all(ctx, mv: _Moving, novels: dict, lists: dict) -> dict:
    from . import settings
    j = _Journal()
    try:
        done, files, versions = [], 0, 0
        why = f"brought in from {mv.path.name}"
        rows = {x["slug"]: x for x in mv.novels}
        for slug, c in novels.items():
            src, rels = mv.tmp / "books" / slug, mv.what["novels"][slug]
            if c == "theirs":
                dest = _books() / rows[slug]["here"]
                files += _move_write(j, src, dest, mv.diffs[slug], why)
            else:
                dest = _move_new(j, src, rels, _slug(slug), mv.date() if c == "copy" else "")
                files += len(rels)
            versions += _move_versions(j, mv, slug, dest)
            row = _load_novel(dest)
            if not row["loads"]:
                raise ValueError(f"{slug} does not load after the change ({row['problems'][0]})")
            done.append({"slug": dest.name, "title": row["title"], "path": str(dest), "how": c})
        for id in lists:
            if id == "ideas/":
                store.allow_root(history.ideas_dir())
                files += _move_write(j, mv.tmp / "ideas", history.ideas_dir(), mv.diffs[id], why)
                continue
            p = store.global_file(id)
            j.keep(p)
            if p.is_file():
                j.keep_versions(p)
            if id == "settings":
                values = dict(mv.settings)
                if values.get("default_book") and not (_books() / values["default_book"] / "book.yaml").is_file():
                    values.pop("default_book")
                history.save(p, None, why)
                settings.set_(ctx, values)
            else:
                text = json.dumps(mv.json(mv.what["lists"][id]), ensure_ascii=False, indent=1)
                store.safe_write(p, text, None, reason=why)
            files += 1
        j.done()
    except BaseException as exc:
        _log()
        names, damaged = j.back()
        raise ValueError(f"Nothing was brought in: {exc}. " + (
            f"These files could not be put back yet: {', '.join(names[:5])}. Close other programs that use them and start the "
            "app again. The backup made just before holds everything." if names else
            damaged or "Everything is as it was before.")) from None
    return {"ok": True, "novels": done, "lists": list(lists), "files": files, "versions": versions}


# ---- making it ---------------------------------------------------------------------------------------------------
@action("safety.move_make")
def move_make(ctx, folder: str) -> dict:
    """Zip the full backup's files and a small description into `folder`. An earlier file is never overwritten."""
    d = clean_folder(folder)
    if not d:
        raise ValueError("Choose a folder for the moving file first.")
    d = Path(d)
    if not d.is_dir():
        raise ValueError("That folder is not there. Make it first, or plug in the drive.")
    _quiet_now()
    if not _MOVE.acquire(blocking=False):
        raise ValueError("A moving file is being made or brought in already.")
    stem = f"keystone-move-{time.strftime('%Y-%m-%d')}"
    out, i = d / f"{stem}.zip", 1
    while out.exists():
        i += 1
        out = d / f"{stem}-{i}.zip"
    tmp = d / f".{out.name}.tmp"
    skipped, n, slugs = [], 0, set()
    try:
        with zipfile.ZipFile(tmp, "w", zipfile.ZIP_DEFLATED, compresslevel=6, strict_timestamps=False) as z:
            for fp, arc, shown in history._backup_files():
                try:
                    z.write(fp, arc)
                except OSError as exc:
                    skipped.append({"file": shown, "error": str(exc)[:120]})
                    continue
                n += 1
                parts = arc.split("/")
                if len(parts) == 3 and parts[0] == "books" and parts[2] == "book.yaml" and not parts[1].startswith((".", "_")):
                    slugs.add(parts[1])
            z.writestr(MOVE_FILE, json.dumps({"format": MOVE_FORMAT, "app": "Keystone", "made": _now(), "files": n,
                                              "novels": sorted(slugs)}))
        with zipfile.ZipFile(tmp) as z:   # read it back: the old PC may be wiped after this
            if z.testzip() is not None or len(z.infolist()) != n + 1:
                raise ValueError("The moving file could not be read back, so it was removed. Try another folder or drive.")
        store._replace(tmp, out)
    finally:
        _MOVE.release()
        tmp.unlink(missing_ok=True)
    return {"ok": not skipped, "path": str(out), "name": out.name, "size": out.stat().st_size, "files": n,
            "novels": len(slugs), "skipped": skipped[:20], "skipped_count": len(skipped), "unsaved": len(_entries())}


@action("safety.pick_file")
def pick_file(ctx, start: str = "") -> dict:
    """The system dialog for one zip (never in tests). {file} is empty when cancelled."""
    if ctx.dry:
        return {"error": "The file dialog is off in self-tests. Type the file's path instead."}
    win = getattr(ctx.api, "_win", None)
    if not (win and win.hwnd):
        return {"error": "No window to attach the dialog to. Type the file's path instead."}
    return {"file": filedialog.pick(win.hwnd, str(Path(start).parent) if start else "", kind="Moving file", spec="*.zip")}
