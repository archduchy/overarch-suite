"""The reference library: pictures and clips to look at, with what they are, whose they are and whether they may be used (N4).

project-shelf/references.jsonl holds one line per reference, project-shelf/references/ the copies. A file can also stay where it
lies. A reference is only for study unless its source and licence are known and somebody says it may be used; a tool can make one
"only for study", but never the other way round."""
from __future__ import annotations

import json
import os
import re
import secrets
import shutil
import tempfile
from pathlib import Path

from .. import folders, shelf as sh, study, taste
from ..safe import Refused, choice, flag, line, many, number, obj, path, run, text, when
from ..shelfkit import forms, store as st
from ..tastekit import store as kit
from ..tool import Tool

PICTURES, CLIPS = (".png", ".jpg", ".jpeg", ".webp", ".gif"), (".mp4", ".webm", ".mov", ".mkv", ".avi")
FACTS = {"about": 600, "source": 300, "licence": 200, "author": 200, "link": 500}
MOST_FILES, FRAMES, PAGE, TILES = 2000, 5, 20, 24
CLIP_SECONDS = 1800


def every(s: st.Shelf) -> list[dict]:
    """[{"id", "name", "kind", "file", "where", ...}] with later facts put in, oldest first. Taken-out ones are left out."""
    out: dict = {}
    for d in study.rows(s.own(study.LIST)):
        if d.get("do") == "put" and isinstance(d.get("file"), str) and isinstance(d.get("name"), str):
            out[d["id"]] = {"study_only": True, "tags": [], "looks": [], **d}
        elif d["id"] in out:
            out[d["id"]].update({k: v for k, v in d.items() if k not in ("do", "at", "id")})
    return [r for r in out.values() if not r.get("gone")]


def place(s: st.Shelf, r: dict) -> tuple[Path | None, str]:
    try:
        p = s.own(r["file"]) if r.get("where") == "library" else Path(folders._find(r["file"], False))
    except Refused as e:
        return None, line(e, 160)
    return (p, "") if p.is_file() else (None, "its file is gone")


# ---- what a file looks like --------------------------------------------------------------------------------------------------------------
def _clip(p: Path, stage: Path, n: int, cancel) -> tuple[dict, list[Path]]:
    probe, make = shutil.which("ffprobe"), shutil.which("ffmpeg")
    if not probe or not make:
        raise Refused("ffmpeg is needed for clips and was not found on this PC")
    local = ["-protocol_whitelist", "file"]
    try:
        d = json.loads(run([probe, "-v", "error", *local, "-select_streams", "v:0", "-show_entries", "stream=width,height:format=duration", "-of", "json", str(p)], p.parent, 30, cancel=cancel))
        facts = {"width": int(d["streams"][0]["width"]), "height": int(d["streams"][0]["height"]), "seconds": round(float(d["format"].get("duration", 0)), 2)}
    except (KeyError, IndexError, ValueError, TypeError):
        raise Refused("there is no picture in this clip") from None
    if facts["seconds"] > CLIP_SECONDS:
        raise Refused(f"it is {facts['seconds'] / 60:.0f} minutes long, {CLIP_SECONDS // 60} is the most")
    stills = []
    for k in range(FRAMES):
        to = stage / f"{n}-{k}.png"
        run([make, "-v", "error", "-nostdin", "-ss", f"{facts['seconds'] * (k + 0.5) / FRAMES:.3f}", *local, "-i", str(p), "-frames:v", "1", "-vf", "scale='min(640,iw)':-2", "-y", str(to)], p.parent, 60, cancel=cancel)
        if to.is_file():
            stills.append(to)
    if not stills:
        raise Refused("no frame of this clip could be read")
    return facts, stills


def looks(jobs: list[tuple[Path, list | None]], cancel) -> list[dict]:
    """[{"width", "height", "looks", ...} or {"error"}] for (a file, its frames as pictures when they are there already)."""
    stage, out, todo = Path(tempfile.mkdtemp(prefix="ovdesk-")), [], []
    try:
        for n, (p, frames) in enumerate(jobs):
            facts = {}
            try:
                if frames is None and p.suffix.lower() in CLIPS:
                    facts, frames = _clip(p, stage, n, cancel)
            except Refused as e:
                out.append({"error": line(e, 200)})
                continue
            out.append(facts)
            todo += [(n, {"path": str(f), "small": ""}) for f in (frames or [p])]
        for i in range(0, len(todo), 60):
            part = todo[i:i + 60]
            for (n, _), got in zip(part, taste._look([j for _, j in part], stage, cancel)):
                if "error" in got:
                    out[n].setdefault("error", got["error"])
                    continue
                out[n].setdefault("looks", []).append(got["look"])
                out[n].setdefault("width", got["width"])
                out[n].setdefault("height", got["height"])
                if got["frames"] > 1:
                    out[n]["frames"] = got["frames"]
        for o in out:
            if o.get("looks"):
                o.pop("error", None)
    finally:
        shutil.rmtree(stage, ignore_errors=True)
    return out


# ---- the toolkit's boards ------------------------------------------------------------------------------------------------------------------
def _board(p: Path) -> list[dict] | None:
    """What a reference board of the toolkit says about its pictures and clips; None when the folder is none."""
    def load(f):
        try:
            if f.stat().st_size > st.LIST_CAP:
                raise Refused(f"{f.as_posix()} is larger than {st.LIST_CAP // 1_000_000} MB.")
            return json.loads(f.read_bytes().decode("utf-8-sig"))
        except (OSError, ValueError, RecursionError) as e:
            raise Refused(f"{f.as_posix()} can't be read ({type(e).__name__}).") from None

    def s(v):
        return line(v, 500) if isinstance(v, (str, int, float)) else ""

    def inside(name) -> Path | None:
        """What the board names, only when it lies in the board's own folder. Another PC's folder is not even asked for."""
        try:
            name = folders._plain(str(name).replace("\\", "/"))
        except folders.NotHere:
            return None
        if os.path.splitdrive(name)[0]:
            return None
        real = folders._real(p / name)
        return Path(real) if folders._under(real, folders._real(p)) and not folders._closed(real, folders._real(p)) else None

    def row(file, d, name, tags, kind="picture", frames=None):
        real = inside(file)
        if real is None:
            return None
        return {"path": real, "name": s(name) or real.stem, "source": s(d.get("source")) or s(d.get("host")) or s(d.get("game")), "author": s(d.get("author")) or s(d.get("uploader")), "licence": s(d.get("license")) or "unknown",
                "link": s(d.get("page")) or s(d.get("url")), "tags": [s(t) for t in tags if s(t)], "kind": kind, "frames": frames, "study_only": True}
    if (p / "refs.json").is_file():
        d = load(p / "refs.json")
        return [x for r in d.get("pictures", []) if isinstance(r, dict) and r.get("file") and (x := row(r["file"], r, r.get("title"), [p.name, r.get("view", "")]))]
    if (p / "ref.json").is_file():
        d = load(p / "ref.json")
        src, files = d.get("source") if isinstance(d.get("source"), dict) else {}, d.get("files") if isinstance(d.get("files"), dict) else {}
        if not files.get("sheet"):
            return []
        at = inside(files.get("frames", "frames"))
        still = [f for f in sorted(at.glob("*.jpg")) if folders._under(folders._real(f), str(at))] if at else []
        still = [still[int(len(still) * (k + 0.5) / FRAMES)] for k in range(FRAMES)] if len(still) >= FRAMES else still or None
        x = row(files["sheet"], {**src, "source": src.get("host") or src.get("origin") or src.get("given")}, src.get("title") or d.get("name"), [d.get("group", ""), *(d.get("tags") or [])], "clip", still)
        return [x] if x else []
    if (p / "index.json").is_file():
        d = load(p / "index.json")
        if isinstance(d, list):
            return [x for r in d if isinstance(r, dict) and r.get("file") and (x := row(r["file"], {**r, "source": r.get("game")}, r.get("title"), [p.name, r.get("game", ""), r.get("direction", ""), *(r.get("tags") or [])]))]
    return None


def _in_folder(top: Path, deep: bool) -> tuple[list[dict], bool]:
    got, board = [], False
    for at, dirs, names in os.walk(top):
        dirs[:] = sorted(d for d in dirs if d.lower() not in folders.CLOSED_DIRS and d != "node_modules"
                         and folders._norm(folders._real(os.path.join(at, d))) == folders._norm(os.path.join(folders._real(at), d)))   # no folder that leads elsewhere
        rows = _board(Path(at))
        if rows is not None:
            board = True
            got += rows
            dirs[:] = [d for d in dirs if (Path(at) / d / "index.json").is_file() or (Path(at) / d / "refs.json").is_file()]
        else:
            got += [{"path": Path(at) / n} for n in sorted(names) if n.lower().endswith(PICTURES + CLIPS)]
        if not deep and not board:
            break
        if len(got) > MOST_FILES:
            raise Refused(f"{top.as_posix()} holds more than {MOST_FILES} pictures and clips. Name a folder further in.")
    return got, board


# ---- putting in -------------------------------------------------------------------------------------------------------------------------------
def _tags(*of) -> list[str]:
    return list(dict.fromkeys(line(t, 40).casefold() for x in of for t in x if line(t, 40)))[:st.MOST_TAGS]


def ref_put(app, a, cancel):
    if ("items" in a) == ("folder" in a):
        raise Refused("Give either `items` or `folder`.")
    s, common, board = st.which(a.get("project")), {k: a[k] for k in FACTS if k in a}, False
    if "folder" in a:
        raw, board = _in_folder(folders.read_folder(a["folder"]), a.get("deep", False))
        if not raw:
            raise Refused(f"{a['folder']} holds no picture or clip ({', '.join(PICTURES + CLIPS)}).")
    else:
        raw = [{**i, "path": Path(i["path"])} for i in a["items"]]
    leave, have = a.get("leave", board), every(s)
    known, todo, problems, twice = {r["sha256"]: r for r in have}, [], [], []
    for i in raw:
        name = line(i.get("name") or i["path"].stem.replace("_", " ").replace("-", " "), 120)
        try:
            p = folders.read_path(str(i["path"]), PICTURES + CLIPS)
            row = {"name": name, "kind": i.get("kind") or ("clip" if p.suffix.lower() in CLIPS else "picture"), **{k: line(i.get(k) or common.get(k) or "", most) for k, most in FACTS.items()}}
            row = {k: v for k, v in row.items() if v}
            row["tags"] = _tags(i.get("tags", []), a.get("tags", []))
            row["study_only"] = i.get("study_only", a.get("study_only", True))
            if not row["study_only"]:
                lack = [w for w, k in (("source", "source"), ("licence", "licence")) if not forms.known(row.get(k))]
                if lack:
                    raise Refused(f"it can only be marked as usable with a known {' and '.join(lack)}; keep it as study_only")
                if re.search(r"all rights reserved|reference only|study only|no licen[cs]e|personal use|copyright(?!.*(?:cc|free))", row["licence"], re.I):
                    raise Refused(f"its licence “{line(row['licence'], 60)}” doesn't allow using it; keep it as study_only")
                if x := study.only(p):
                    raise Refused(f"it is already known as only for study ({x['id'] or x['why']}); only the owner can lift that")
            sha, size = st.checksum(p, st.READ_CAP if leave else st.COPY_CAP)
        except Refused as e:
            problems.append(f"{name}: {line(e, 300)}")
            continue
        if sha in known or any(sha == t[1]["sha256"] for t in todo):
            twice.append(name)
            continue
        todo.append((p, {**row, "sha256": sha, "bytes": size}, i.get("frames")))
    seen = looks([(p, f) for p, _, f in todo], cancel)
    ready = []
    for (p, row, _), got in zip(todo, seen):
        if "error" in got:
            problems.append(f"{row['name']}: {got['error']}")
            continue
        ready.append((p, {**row, **got}))
    lack = sum(not forms.known(r.get("licence")) for _, r in ready)
    head = f"{len(ready)} of {len(raw)}" + (f"; {len(twice)} are in the library already" if twice else "") + (f"; {lack} with an unknown licence" if lack else "")
    if a.get("dry_run"):
        return {"text": f"Nothing was written. It would take in {head}." + "".join(f"\n- {r['name']}: {_facts(r)}" for _, r in ready[:20]), "data": {"would": len(ready), "twice": twice[:200]}, "problems": problems}
    done = []
    with s.locked():
        now = {r["sha256"] for r in every(s)}
        held = sum(r["bytes"] for r in every(s) if r.get("where") == "library")
        for p, row in ready:
            if row["sha256"] in now:
                twice.append(row["name"])
                continue
            id = "ref-" + secrets.token_hex(3)
            if leave:
                file, where = p.as_posix(), "there"
            else:
                if held + row["bytes"] > st.COPIES_CAP:
                    problems.append(f"{row['name']}: the library's copies would be larger than {st.COPIES_CAP // 10 ** 9} GB together; use leave: true")
                    continue
                part, sha, _ = s.bring(p)
                file, where = f"{study.HOME}/{st.slug(row['name'])}-{id}{p.suffix.lower()}", "library"
                if sha != row["sha256"]:
                    part.unlink(missing_ok=True)
                    problems.append(f"{row['name']}: it was changed while it was read; try again")
                    continue
                to = s.own(file)
                to.parent.mkdir(parents=True, exist_ok=True)
                if s.top is not None:
                    folders.write_path(str(to))   # so the answer lists it
                os.rename(part, to)
                held += row["bytes"]
            s.add(study.LIST, {"do": "put", "at": st.now(), "id": id, "file": file, "where": where, **row})
            done.append({"id": id, "name": row["name"], "file": file, "study_only": row["study_only"]})
    tail = " They stay where they lie." if leave else ""
    return {"text": f"Taken in: {len(done)} of {len(raw)}" + (f"; {len(twice)} were in the library already" if twice else "") + (f"; {lack} with an unknown licence" if lack else "") + f".{tail} Only for study: {sum(d['study_only'] for d in done)}."
            + (f"\nNote: {s.note}" if s.note else ""), "data": {"references": done, "twice": twice[:200]}, "problems": problems}


def _put_now(app, a, r) -> str:
    if a.get("dry_run"):
        return ""
    s = st.which(a.get("project"))
    have, new = every(s), {x["id"] for x in r["data"]["references"]}
    rows = [f"- {x['id']} {line(x['name'], 80)}: {_facts(x)}" for x in have if x["id"] in new]
    return "\n".join([f"{len(have)} references in the library, {len(rows)} of them from this call.", *rows[:20], *([f"and {len(rows) - 20} more"] if len(rows) > 20 else [])])


def _set_now(app, a, r) -> str:
    have = every(st.which(a.get("project")))
    x = next((x for x in have if x["id"] == a["id"]), None)
    return (f"{x['id']} {line(x['name'], 80)}: {_facts(x)}" if x else f"{a['id']} is not in the library") + f". {len(have)} references in all."


# ---- finding -----------------------------------------------------------------------------------------------------------------------------------
def _facts(r: dict) -> str:
    out = ["ONLY FOR STUDY" if r["study_only"] else "may be used", f"licence {r['licence']}" if forms.known(r.get("licence")) else "licence unknown", f"source {r['source']}" if r.get("source") else "source unknown"]
    out += [f"by {r['author']}"] if r.get("author") else []
    out += [r["about"]] if r.get("about") else []
    out += [f"tags {', '.join(r['tags'])}"] if r.get("tags") else []
    out += [f"{r['seconds']:g} s"] if r.get("seconds") else []
    return " · ".join(line(x, 300) for x in out)


def _score(r: dict, words: list[str]) -> float:
    """How well the words fit: each one has to be in it somewhere; the name and the tags count more."""
    n = 0.0
    for w in words:
        best = max(((4 if re.search(rf"\b{re.escape(w)}\b", f) else 2 if re.search(rf"\b{re.escape(w)}", f) else 1) * k for f, k in
                    ((r["name"].casefold(), 3), (" ".join(r["tags"]), 3), (str(r.get("about", "")).casefold(), 2), (f"{r.get('author', '')} {r.get('source', '')}".casefold(), 1)) if w in f), default=0)
        if not best:
            return 0.0
        n += best
    return n


def ref_find(app, a, cancel):
    s = st.which(a.get("project"))
    got = [(r, 0.0, "") for r in every(s)]
    whole = len(got)
    if not whole:
        return {"text": f"The reference library of {s.name} is empty. ref_put takes in pictures, clips or a whole folder." + (f"\nNote: {s.note}" if s.note else ""), "data": {"all": 0}}
    if "id" in a:
        got = [g for g in got if g[0]["id"] == a["id"]]
        if not got:
            raise Refused(f"There is no reference {line(a['id'], 40)}.")
    if k := a.get("kind"):
        got = [g for g in got if g[0]["kind"] == k]
    if "usable" in a:
        got = [g for g in got if g[0]["study_only"] != a["usable"]]
    if ws := a.get("words", "").casefold().split():
        got = sorted(((r, _score(r, ws), "") for r, _, _ in got), key=lambda g: -g[1])
        got = [g for g in got if g[1]]
    if "like" in a:
        own = next((r for r in every(s) if r["id"] == a["like"]), None)
        mine = own["looks"] if own else None
        if mine is None:
            one = looks([(folders.read_path(a["like"], PICTURES + CLIPS), None)], cancel)[0]
            if "error" in one:
                raise Refused(f"{a['like']}: {one['error']}.")
            mine = one["looks"]
        scored = [(r, *max((kit.likeness(x, y) for x in mine for y in r["looks"]), default=(0.0, ""))) for r, _, _ in got if not own or r["id"] != own["id"]]
        got = sorted((g for g in scored if g[1] >= 0.45), key=lambda g: -g[1])
    elif not ws:
        got = got[::-1]
    most, page = TILES if a.get("sheet") else PAGE, a.get("page", 1)
    first = (page - 1) * most
    part = got[first:first + most]
    rows, tiles, problems = [], [], []
    for n, (r, v, said) in enumerate(part, first + 1):
        p, why = place(s, r)
        rows.append(f"{n}. {r['id']} {line(r['name'], 80)}" + (f" [{said}, {v:.0%}]" if said else "") + f": {_facts(r)}" + (f"\n   {p.as_posix() if p else why}" if a.get("detail") or "id" in a or why else ""))
        if why:
            problems.append(f"{r['id']} {line(r['name'], 60)}: {why}")
        tiles.append({"path": str(p) if p else "", "why": why or ("a clip" if p.suffix.lower() in CLIPS else ""), "number": n, "name": line(r["name"], 60), "below": line(r.get("about") or ", ".join(r["tags"]) or r.get("source", ""), 80),
                      "licence": ("only for study" if r["study_only"] else f"licence {r['licence']}") + (f", {said}" if said else ""), "open": r["study_only"]})
    out = {"data": {"all": len(got), "references": [{k: v for k, v in {**r, "likeness": x or None, "path": t["path"]}.items() if k not in ("looks", "do")} for (r, x, said), t in zip(part, tiles)]}, "problems": problems}
    head = f"{len(got)} of {whole} references of {s.name}" + (f", {first + 1} to {first + len(part)}" if len(got) > most and part else "") + "."
    if a.get("sheet") and part:
        r = sh._child(app, "sheet", {"tiles": tiles, "title": f"References of {s.name}", "sub": f"{first + 1} to {first + len(part)} of {len(got)}", "to": a.get("to")}, cancel, 90, sh.pics._one_file(a, "references"))
        out["images"] = r["shown"]
        head += f" The sheet: {r['shown'][0]}"
    return {**out, "text": "\n".join([head, *rows, *([f"Page {page + 1} has more."] if len(got) > first + most else []), *([f"Note: {s.note}"] if s.note else [])])}


# ---- changing -----------------------------------------------------------------------------------------------------------------------------------
def ref_set(app, a, cancel):
    s = st.which(a.get("project"))
    if a.get("study_only") is False:
        raise Refused("No tool lifts “only for study”. Ask the owner; if they allow it, they change study_only in the last line of this reference in "
                      f"{(s.root / study.LIST).as_posix()} themselves.")
    new = {k: line(a[k], most) for k, most in FACTS.items() if k in a} | {k: line(a[k], 120) for k in ("name",) if k in a} | ({"tags": _tags(a["tags"])} if "tags" in a else {}) | ({"study_only": True} if a.get("study_only") else {})
    if a.get("take_out"):
        new["gone"] = True
    if not new:
        raise Refused("Say what to change.")
    with s.locked():
        r = next((r for r in every(s) if r["id"] == a["id"]), None)
        if r is None:
            raise Refused(f"There is no reference {line(a['id'], 40)}.")
        s.add(study.LIST, {"do": "set", "at": st.now(), "id": a["id"], **new})
    if a.get("take_out"):
        return {"text": f"{r['name']} is out of the library. Its file stays at {r['file']}, and it stays known as {'only for study' if r['study_only'] else 'usable'}.", "data": {"id": a["id"]}}
    return {"text": f"Changed {', '.join(new)} of {a['id']}. The earlier line stays in the file.", "data": {"id": a["id"], **new}}


PROJECT = text("whose library: a folder I may use, a name, or overarch:<name> for one that all projects share (without: the project you work in)", 1000)
ABOUT, SOURCE, LICENCE, AUTHOR, LINK = text("what it shows and why it is good", 600), text("where it is from", 300), text("its licence; unknown is an answer", 200), text("whose it is", 200), text("its page", 500)
TAGS, STUDY = many("words to find it by", text("a word", 40), 20), flag("false: it may be used, with a known source and a licence that allows it (default true: only to look at)")
TOOLS = [
    Tool("ref_put", "Takes reference pictures and clips into the project's library, with what they show, source and licence. Also a whole folder, or a reference board (a folder with refs.json, ref.json or index.json) with the sources it wrote down. What is only for study is never given to an app.",
         obj(items=many("single files", obj(("path",), path=path("a picture or clip"), name=text("a name", 120), about=ABOUT, source=SOURCE, licence=LICENCE, author=AUTHOR, link=LINK, tags=TAGS, study_only=STUDY)),
             folder=path("or: every picture and clip in this folder"), deep=flag("true: also in the folders in it"), about=ABOUT, source=SOURCE, licence=LICENCE, author=AUTHOR, link=LINK, tags=TAGS, study_only=STUDY,
             leave=flag("true: don't copy, only remember where it lies (a reference board: always so when left out)"), project=PROJECT, dry_run=flag("true: only say what would be taken in")), ref_put, changes=True, long=1800, now=_put_now),
    Tool("ref_find", "Finds references by words, by likeness to a picture or clip, or both; as a list or as one numbered contact sheet.",
         obj(words=text("all of these words", 200), like=path("a picture, a clip or the id of a reference: the ones that look like it"), kind=choice("only these", "picture", "clip"), usable=flag("true: only what may be used; false: only what is for study"),
             id=text("one reference with everything about it", 40), sheet=flag("true: a picture of them"), to=path("where the sheet goes, a new .png"), project=PROJECT, page=number("which page", 1, 10_000), detail=flag("true: with paths")), ref_find, long=600),
    Tool("ref_set", "Changes what is written about a reference, marks it as only for study, or takes it out of the library.",
         obj(("id",), id=text("its id", 40), name=text("a name", 120), about=ABOUT, source=SOURCE, licence=LICENCE, author=AUTHOR, link=LINK, tags=TAGS, study_only=flag("true: only for study. False is the owner's to say"),
             take_out=flag("true: out of the library; the file stays"), project=PROJECT), ref_set, changes=True, now=_set_now),
]
