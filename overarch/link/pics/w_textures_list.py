'Details left out.'
from __future__ import annotations

import csv
import hashlib
import io
import os
import re
import stat
import sys
from collections import namedtuple

STILL = (".png", ".jpg", ".jpeg", ".webp", ".gif", ".bmp", ".tga", ".tif", ".tiff")
INDEX_CAP, MOST_ROWS, MOST_FILES, DEEPEST = 60_000_000, 300_000, 40_000, 8
LINKS = (0xA000000C, 0xA0000003)   # Windows' symbolic links and junctions
GRIDS = {"4": "2x2", "16": "4x4", "64": "8x8"}
# what a column may be called; the first header that fits counts
COLUMNS = {"file": r"file\w*|path|picture|image", "id": r"(?:asset|texture|image)?_?id", "value": r"texture\w*", "name": r"name|title", "category": r"category|folder|group|kind",
           "frames": r"frames?|frame_?count", "grid": r"(?:flipbook_?)?layout|grid", "mode": r"(?:flipbook_?)?mode", "fps": r"(?:flipbook_?)?(?:fps|framerate)", "ground": r"background",
           "use": r"use|notes?|about|description", "author": r"author|maker|creator|credit", "licence": r"licen[cs]e", "source": r"source\w*|url|link"}
Row = namedtuple("Row", "list n file key id name category frames grid mode fps ground use author licence source")
Row.__doc__ = "One texture. file: its full path, or \"\" when no picture lies here. key: a checksum for this state of the picture."
_WILD = re.compile(r"[\x00-\x1f\x7f-\x9f\u200b-\u200f\u2028-\u202e\u2066-\u2069\ud800-\udfff]")


class Gone(Exception):
    """One plain sentence about a whole list."""


def clean(s, most=120) -> str:
    s = " ".join(_WILD.sub(" ", str(s or "")).split())
    return s if len(s) <= most else s[:most - 1] + "…"


def is_link(st) -> bool:
    return stat.S_ISLNK(st.st_mode) or getattr(st, "st_reparse_tag", 0) in LINKS


def walk(root: str, closed: dict, endings, most_files=MOST_FILES, deepest=DEEPEST, skip=(), late=lambda: False, shut=None):
    """(path below root, its stat) of every real file with such an ending. Links and folders for keys and settings are passed
    by. shut: a list that gets what can't be opened."""
    dirs, files, seen = {x.lower() for x in closed["dirs"]} | set(skip), re.compile(closed["files"], re.I | re.S), 0
    todo = [("", 0)]
    while todo:
        rel, deep = todo.pop()
        try:
            with os.scandir(os.path.join(root, rel)) as it:
                every = sorted(it, key=lambda e: e.name.lower())
        except OSError as e:
            print(f"{rel or root} can't be opened: {e.strerror or type(e).__name__}", file=sys.stderr)
            if shut is not None:
                shut.append(os.path.join(root, rel).replace("\\", "/").rstrip("/"))
            continue
        below = []
        for e in every:
            if late():
                return
            low = e.name.lower()
            try:
                st = e.stat(follow_symlinks=False)
            except OSError:
                continue
            if is_link(st) or low in dirs or files.fullmatch(low):
                continue
            here = f"{rel}/{e.name}" if rel else e.name
            if stat.S_ISDIR(st.st_mode):
                if deep < deepest:
                    below.append((here, deep + 1))
            elif stat.S_ISREG(st.st_mode) and low.endswith(endings):
                seen += 1
                if seen > most_files:
                    return
                yield here, st
        todo += reversed(below)


def _records(text: str):
    """The csv's rows; None for one that can't be read. Line by line, so one lost quotation mark can't swallow the rest."""
    lines, i = text.split("\n"), 0
    while i < len(lines):
        s, used = lines[i], 1
        if s.count('"') % 2:     # a text with a line break in it goes on below, but not for long
            for k in range(1, 8):
                more = "\n".join(lines[i:i + k + 1])
                if i + k < len(lines) and more.count('"') % 2 == 0:
                    s, used = more, k + 1
                    break
            else:
                yield None
                i += 1
                continue
        i += used
        if not s.strip():
            continue
        try:
            got = list(csv.reader(io.StringIO(s, newline=""), strict=True))
            yield got[0] if len(got) == 1 else None
        except csv.Error:
            yield None


def _words(name: str) -> str:
    """A file's name as words: without its ending, its id and its layout."""
    s = re.sub(r"\.\w{2,4}$", "", name).replace("_", " ")
    s = re.sub(r"(?i)(?:\bid-?)?\d{8,}|\b(?:grid)?[248]x[248]\b|\b\d+f\b", " ", s)
    return " ".join(re.sub(r"[-.]+", " ", s).split()) or name


def _grid(said: str, frames: str) -> str:
    m = re.search(r"([248])x([248])(?!\d)", said or "", re.I)
    if m and m[1] == m[2]:
        return f"{m[1]}x{m[1]}"
    return "" if re.fullmatch(r"\s*none\s*", said or "", re.I) else GRIDS.get(frames, "")


def load(spec: dict, closed: dict) -> tuple[list, list[str]]:
    """(its rows, what is wrong with it)"""
    root, title, notes = spec["folder"], spec["name"], []
    shut: list[str] = []
    have = {rel.lower(): (rel, st) for rel, st in walk(root, closed, STILL, shut=shut)}
    if shut:
        notes.append(f"{title}: {len(shut)} folder{'s' * (len(shut) != 1)} can't be opened, so pictures may be missing: {', '.join(clean(x, 200) for x in shut[:3])}.")
    if len(have) >= MOST_FILES:
        notes.append(f"{title}: only its first {MOST_FILES:,} pictures count.")

    def key(rel, st, grid):
        return hashlib.sha1(f"{rel.lower()}|{st.st_size}|{st.st_mtime_ns}|{grid}".encode("utf-8", "replace")).hexdigest()[:24]
    index = next((rel for rel, _ in walk(root, closed, ("index.csv",), deepest=0) if rel.lower() == "index.csv"), "")
    if not index:
        rows = []
        for rel, st in have.values():
            name = rel.rsplit("/", 1)[-1]
            m, grid = re.search(r"(?<!\d)\d{8,20}(?!\d)", name), _grid(name, "")
            rows.append(Row(title, len(rows), os.path.join(root, rel), key(rel, st, grid), m[0] if m else "", clean(_words(name)), clean(rel.rsplit("/", 2)[-2] if "/" in rel else "", 60),
                            "", grid, *[""] * 7))
        if not rows:
            raise Gone(f"{title}: there is neither an index.csv nor a picture in its folder.")
        return rows, notes
    p = os.path.join(root, index)
    if os.path.getsize(p) > INDEX_CAP:
        raise Gone(f"{title}: its index.csv has over {INDEX_CAP // 1_000_000} MB, too much to read here.")
    with open(p, "rb") as f:
        text = f.read(INDEX_CAP + 1).decode("utf-8-sig", "replace").replace("\x00", "").replace("\r\n", "\n").replace("\r", "\n")
    every = _records(text)
    head = next(every, None) or []
    at, taken = {}, set()
    for what, like in COLUMNS.items():
        for i, h in enumerate(head):
            if i not in taken and re.fullmatch(like, h.strip().lower().replace(" ", "_").replace("-", "_")):
                at[what] = i
                taken.add(i)
                break
    if not {"file", "id", "value"} & set(at):
        raise Gone(f"{title}: its index.csv has no column for the picture's file or its id, so it can't be used. A first line such as file,id,name,category,license is needed.")
    rows, bad, lost = [], 0, 0
    for r in every:
        if r is None or len(r) != len(head):
            bad += 1
            continue
        if len(rows) >= MOST_ROWS:
            notes.append(f"{title}: only its first {MOST_ROWS:,} rows count.")
            break

        def get(what, most=120):
            return clean(r[at[what]], most) if what in at else ""
        file = r[at["file"]].strip().replace("\\", "/")[:500] if "file" in at else ""
        picture = file.lower().endswith(STILL)
        found = have.get(os.path.normpath(file).replace("\\", "/").lower()) if picture else None
        lost += picture and not found
        m = re.search(r"(?<!\d)\d{5,20}(?!\d)", get("id") or get("value"))
        grid = _grid(get("grid"), get("frames"))
        rows.append(Row(title, len(rows), os.path.join(root, found[0]) if found else "", key(*found, grid) if found else "", m[0] if m else "",
                        get("name") or clean(_words(file.rsplit("/", 1)[-1])), get("category", 60), get("frames", 6), grid, get("mode", 20), get("fps", 6), get("ground", 60).lower(),
                        get("use", 200), get("author"), get("licence", 60), get("source", 200)))
    if bad:
        notes.append(f"{title}: {bad:,} damaged row{'s' * (bad != 1)} of its index.csv left out.")
    if lost:
        notes.append(f"{title}: {lost:,} picture{'s' * (lost != 1)} named in its index.csv {'are' if lost != 1 else 'is'} not in the folder (or only as a link).")
    if not rows:
        raise Gone(f"{title}: its index.csv has no readable row.")
    return rows, notes


# ---- finding words -------------------------------------------------------------------------------------------------------
def forms(w: str) -> set[str]:
    """A word with its singular and plural."""
    out = {w}
    if w.endswith("ves"):
        out |= {w[:-3] + "f", w[:-3] + "fe", w[:-1]}
    elif w.endswith("ies"):
        out.add(w[:-3] + "y")
    elif re.search(r"(?:s|x|z|ch|sh)es$", w):
        out |= {w[:-2], w[:-1]}
    elif w.endswith("s") and not w.endswith("ss"):
        out.add(w[:-1])
    elif w.endswith("f"):
        out |= {w[:-1] + "ves", w + "s"}
    elif w.endswith("y"):
        out |= {w[:-1] + "ies", w + "s"}
    else:
        out |= {w + "s", w + "es"}
    return {x for x in out if len(x) > 1}


def finder(words: str, makers: bool):
    """fn(row) -> (how many of the words fit, how well). Names count most, then category, then what it is for."""
    ways = []
    for w in dict.fromkeys(re.findall(r"[^\W_]+", words.lower())[:12]):
        if re.fullmatch(r"\d{5,20}", w):
            ways.append((w, None, None, False))
            continue
        every = "|".join(sorted(map(re.escape, forms(w)), key=len, reverse=True))
        ways.append((w, re.compile(rf"(?<![^\W\d_])(?:{every})(?![^\W\d_])"), re.compile(rf"(?<![^\W\d_])(?:{every})") if len(w) > 2 else None, len(w) > 3))

    def fit(r):
        n = s = 0
        name = re.sub(r"(?<=[a-z])(?=[A-Z])", " ", r.name).lower()
        rest = f"{r.category} {r.use}".lower()
        who = r.author.lower() if makers else ""
        for w, whole, start, inside in ways:
            if whole is None:
                v = 9 if r.id == w else 0
            else:
                v = (6 if whole.search(name) else 4 if whole.search(rest) else 3 if start and start.search(name) or who and whole.search(who)
                     else 1 if inside and w in name else 0)
            n, s = n + (v > 0), s + v
        return n, s
    fit.words = len(ways)
    return fit
