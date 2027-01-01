"""Reads what the notes in the game folders say. Reading only: files are opened with 'rb', nothing is ever written there,
and no folder is walked (only the names directly inside a game's folder are looked at).

Notes are free text by many hands, so every fact keeps the file, line and date it came from, and what can't be read is
said to be unreadable. Nothing in a note is ever carried out."""
from __future__ import annotations

import datetime as dt
import json
import os
import re
import time
from pathlib import Path

VERSION = 7                 # raise when the reading itself changes: old cached readings are then dropped
CAP = 2_000_000             # bytes read of one notes file
HEAD = 2_000
ITEMS, LONG = 10, 700       # items per list, characters per item
OLD_DAYS = 10
NOTE = re.compile(r"(CLAUDE|HANDOFF[^/\\]*|PAUSED)\.md", re.I)
DATE = re.compile(r"\b(20\d\d)-(\d\d)-(\d\d)\b")
HEADING = re.compile(r"(#{1,6})\s+(.*)")
BULLET = re.compile(r"(\s*)(?:[-*+]|\d{1,3}[.)])\s+(.*)")
NEXT_HEAD = re.compile(r"(exact )?next( steps?)?\b", re.I)
OPEN_HEAD = re.compile(r"(open problems|known open items|open questions|open points|not ported yet|not verified)\b", re.I)
STANDS_HEAD = re.compile(r"current (direction|milestone)\b", re.I)
INLINE_NEXT = re.compile(r"(?<![\w`])\**Next(?: \([^)]{0,40}\))?\**:\**\s")
MARK = re.compile(r"(?:\*\*|^#+ )[^*\n]{0,24}?\b(PAUSED|DROPPED|RETIRED|CANCELLED|ARCHIVED)\b")
RESUMED = re.compile(r"\b(over|ended|lifted|resumed|no longer|not paused|unpaused)\b", re.I)  # a PAUSED.md whose first line says that it has ended
PUBLISHED = re.compile(r"\*\*(?:Published 20\d\d-\d\d-\d\d by the (?:owner|user)|LIVE\b[^*\n]{0,60}? since 20\d\d-\d\d-\d\d[^*\n]{0,20}\(published by the (?:owner|user)\b)")
UNPUBLISHED = re.compile(r"\b(never published|not (?:saved or |yet )?published|nothing [^.\n]{0,40}\bis published)\b", re.I)


ENDING = re.compile(r"\s*[;,](?:\s*(?:and|or))?$")  # the end of a piece in a "a; b; and c" list


class Busy(OSError):
    """The file is being written right now."""


def clean(s: str) -> str:
    """Markdown marks taken off; the words stay as they are."""
    s = re.sub(r"!?\[([^\]]*)\]\([^)\s]*\)", r"\1", s)
    parts = s.split("`")
    for i in range(0, len(parts), 2):  # not inside `code`
        parts[i] = re.sub(r"(?<!\w)\*(?=\S)|(?<=\S)\*(?!\w)", "", re.sub(r"\*\*|__", "", parts[i]))
    return re.sub(r"\s+", " ", "".join(parts)).strip()


def clip(s: str, n=LONG) -> str:
    return s if len(s) <= n else s[:n].rsplit(" ", 1)[0].rstrip(" ,;:.") + " …"


def tidy(raw: str) -> str:
    """A list item that can stand alone: no "Next:" before it, no ";" after it, a capital first (not for code or a file name)."""
    s = ENDING.sub("", re.sub(r"^next:\s+(?=\S)", "", clean(raw), flags=re.I))
    if not raw.lstrip("* ").startswith("`") and re.match(r"[a-z]+(?:[,:/][^\s.]*|(?=\s|$))(?=\s|$)", s):
        s = s[0].upper() + s[1:]
    return clip(s)


def dates(s: str, today: dt.date) -> list[str]:
    out = []
    for m in DATE.finditer(s):
        try:
            d = dt.date(*map(int, m.groups()))
        except ValueError:
            continue
        if d <= today + dt.timedelta(days=1):
            out.append(d.isoformat())
    return out


class Note:
    """One notes file as text."""

    def __init__(self, rel: str, raw: bytes, mtime: float, whole: bool, today: dt.date):
        self.rel, self.whole = rel, whole
        self.lines = raw.decode("utf-8-sig", errors="replace").replace("\r\n", "\n").split("\n")
        self.plain = [re.sub(r"^(\s*>)+ ?", "", ln) for ln in self.lines]
        self.date, self.stated = self._date(mtime, today)
        self.today = today
        self._flat = None

    def _date(self, mtime: float, today: dt.date):
        top = self.plain[:14]
        for ln in top:
            if re.search(r"last updated", ln, re.I):
                d = dates(ln.split("pdated", 1)[1][:60], today)
                if d:
                    return d[0], True
        for ln in top:
            if ln.startswith("#"):
                d = dates(ln, today)
                if d:
                    return max(d), True
        d = [x for ln in top for x in dates(ln, today)]
        if d:
            return max(d), True
        return dt.date.fromtimestamp(mtime).isoformat(), False

    def date_at(self, line: int) -> str:
        """The date of the part a line is in: the date it opens with, else that of the nearest top heading above it that
        has one, else the file's."""
        m = re.match(r"\W*(20\d\d-\d\d-\d\d)\b", self.plain[line - 1])
        if m and dates(m[1], self.today):
            return m[1]
        for i in range(min(line, len(self.plain)) - 1, -1, -1):
            if self.plain[i].startswith("# "):
                d = dates(self.plain[i], self.today)
                if d:
                    return max(d)
        return self.date

    def find(self, quote: str, last=False):
        """(line, column) where the quote starts, spaces and line breaks not counting, or None."""
        if self._flat is None:
            parts, at, starts = [], 0, []
            for ln in self.plain:
                starts.append(at)
                t = re.sub(r"\s+", " ", ln).strip()
                parts.append(t)
                at += len(t) + (1 if t else 0)
            self._flat = " ".join(p for p in parts if p), starts, parts
        flat, starts, parts = self._flat
        q = re.sub(r"\s+", " ", quote).strip()
        at = flat.rfind(q) if last else flat.find(q)
        if at < 0:
            return None
        import bisect
        i = bisect.bisect_right(starts, at) - 1
        while not parts[i]:
            i -= 1
        return i + 1, at - starts[i]

    def headings(self):
        fenced = False
        for i, ln in enumerate(self.plain):
            if ln.lstrip().startswith("```"):
                fenced = not fenced
            m = None if fenced else HEADING.match(ln)
            if m:
                yield i, len(m[1]), clean(m[2])

    def section(self, want):
        """(line of the heading, body as (line, text) pairs) of the first heading that starts like `want`."""
        heads = list(self.headings())
        for n, (i, level, title) in enumerate(heads):
            if want.match(title) if hasattr(want, "match") else title.lower().startswith(want.lower()):
                end = next((j for j, lv, _ in heads[n + 1:] if lv <= level), len(self.plain))
                return i + 1, [(k + 1, self.plain[k]) for k in range(i + 1, end)]
        return None

    def block(self, line: int, col: int, whole=False):
        """The list item or paragraph that starts at a line and column, as (line, text) pairs."""
        first = re.sub(r"\s+", " ", self.plain[line - 1]).strip()[col:]
        out = [(line, first)]
        own = len(self.plain[line - 1]) - len(self.plain[line - 1].lstrip())
        for k in range(line, len(self.plain)):
            ln = self.plain[k]
            b = BULLET.match(ln)
            if not ln.strip() or HEADING.match(ln) or (b and not (whole and len(b[1]) > own)):
                break
            out.append((k + 1, ln))
        return out


def items(body) -> list[dict]:
    """List items and paragraphs of a section, each with its line."""
    out, fenced, gap = [], False, True
    for no, ln in body:
        s = ln.strip()
        if s.startswith("```"):
            fenced = not fenced
            continue
        if fenced or s.startswith("|") or re.fullmatch(r"[-*_ ]{3,}", s or "x"):
            continue
        if not s:
            gap = True
            continue
        b, h = BULLET.match(ln), HEADING.match(s)
        if h:
            out.append({"line": no, "text": clean(h[2]), "deep": 0, "head": True})
            gap = True
        elif b:
            out.append({"line": no, "text": b[2], "deep": 1 if len(b[1]) > 1 else 0})
            gap = False
        elif gap or not out:
            out.append({"line": no, "text": s, "deep": 0})
            gap = False
        else:
            out[-1]["text"] += " " + s
    intro = ""
    for i, after in zip(out, out[1:] + [None]):
        raw = i["text"]
        i["text"] = tidy(raw)
        if after and i["text"].endswith(":"):
            i["head"] = True  # "Still open, per the design page:" only introduces what follows
        part = i["text"] != clip(clean(raw))  # a piece of a longer sentence: on its own it needs the words before it
        if intro and part and not i.get("head"):
            i["card"] = f"{intro} {clip(ENDING.sub('', clean(raw)))}"
        intro = i["text"] if i["text"].endswith(":") else ""
    return [i for i in out if re.search(r"\w", i["text"]) and not re.match(r"(If|Read) HANDOFF|Full text\b.{0,110}$", i["text"])
            and not re.fullmatch(r"(none|nothing)( open)?\.?", i["text"], re.I)]


TELL = lambda text: None  # the app's log; Control sets it
TOLD: set[str] = set()


def trouble(text: str) -> None:
    """Writes each different fault once, not at every look."""
    if text not in TOLD:
        TOLD.add(text)
        TELL(text)


def files_of(sig: str) -> dict[str, tuple]:
    """file -> (size, time), from what a reading was made of: its files come first there, each as [name, size, time]."""
    return {f[0]: (f[1], f[2]) for f in json.loads(sig) if type(f) is list and len(f) == 3 and type(f[1]) is int}


class Reader:
    """Readings of all games, kept until a file they came from changes."""

    def __init__(self, cache: Path | None = None, today=None):
        self.cache, self.today = cache, today or dt.date.today
        self.kept: dict[str, dict] = {}       # game id -> {sig, reading}
        self.sizes: dict[str, tuple] = {}     # file -> last (size, mtime) that was read whole
        self.suspect: dict[str, tuple] = {}
        self.before: dict[str, tuple] = {}    # game id -> (its notes files with size and time, when they were read) as Checkpoint last knew them
        if cache:
            try:
                d = json.loads(cache.read_text(encoding="utf-8"))
                if type(d.get("games")) is dict:
                    good = {k: v for k, v in d["games"].items() if type(v) is dict and type(v.get("reading")) is dict}
                    self.before = {k: (files_of(v["sig"]), v["reading"].get("read", 0)) for k, v in good.items() if type(v.get("sig")) is str}
                    if d.get("version") == VERSION:
                        self.kept = good
            except FileNotFoundError:
                pass
            except (OSError, ValueError, AttributeError) as e:
                trouble(f"{cache.name} was not read, so every note is read anew: {e!r}")

    def save(self) -> None:
        if not self.cache:
            return
        try:
            s = json.dumps({"version": VERSION, "games": self.kept})
            if len(s) < 4_000_000:
                tmp = self.cache.with_suffix(".tmp")
                tmp.write_text(s, encoding="utf-8")
                os.replace(tmp, self.cache)
        except OSError as e:
            trouble(f"{self.cache.name} was not saved: {e!r}")

    # ---- files -------------------------------------------------------------------------------------------------------
    def listing(self, root: Path, game: dict) -> tuple[list[dict], list[str]]:
        """The notes files of a game (name, size, time) and which of its folders are missing."""
        found, missing = {}, []
        for f in game["folders"]:
            try:
                with os.scandir(root / f) as it:
                    for e in it:
                        if NOTE.fullmatch(e.name) and e.is_file(follow_symlinks=False):
                            s = e.stat()
                            found[f"{f}/{e.name}"] = {"rel": f"{f}/{e.name}", "size": s.st_size, "mtime": s.st_mtime_ns}
            except OSError:
                missing.append(f)
        if game["files"] is not None:
            keep = {f"{game['folders'][0]}/{f}".lower() for f in game["files"]}
            found = {k: v for k, v in found.items() if k.lower() in keep}
        for rel in self.named(game):
            if rel not in found and not any(k.lower() == rel.lower() for k in found):
                try:
                    s = os.stat(root / rel)
                    found[rel] = {"rel": rel, "size": s.st_size, "mtime": s.st_mtime_ns}
                except FileNotFoundError:
                    pass
                except OSError as e:
                    trouble(f"{rel} can't be looked at: {type(e).__name__}")
        return sorted(found.values(), key=lambda f: f["rel"].lower()), missing

    def changed(self, gid: str) -> tuple[list[str], float]:
        """The notes that are new or different since Checkpoint was last open, newest first, and when it had read them then."""
        was, at = self.before.get(gid, (None, 0))
        now = self.kept.get(gid)
        if was is None or not now:
            return [], 0
        files = [(mtime, rel) for rel, (size, mtime) in files_of(now["sig"]).items() if was.get(rel) != (size, mtime)]
        return [rel for _, rel in sorted(files, reverse=True)], at

    @staticmethod
    def path_of(game: dict, file: str) -> str:
        """A file named in games.json, as a path below the root."""
        first = game["folders"][0]
        return f"{first.rsplit('/', 1)[0]}/{file[3:]}" if file.startswith("../") and "/" in first else f"{first}/{file}"

    def named(self, game: dict) -> list[str]:
        files = [p["file"] for k in ("next", "problems", "stands") for p in game[k] or []]
        if game["status"]:
            files.append(game["status"]["file"])
        return list(dict.fromkeys(self.path_of(game, f) for f in files))

    def open_note(self, root: Path, f: dict, whole: bool) -> Note:
        path, sig = root / f["rel"], (f["size"], f["mtime"])
        if whole:
            last = self.sizes.get(f["rel"])
            if last and last != sig and f["size"] < last[0] * 0.4 and self.suspect.get(f["rel"]) != sig:
                self.suspect[f["rel"]] = sig  # suddenly much shorter: most likely half-written; believed on the next look
                raise Busy(f["rel"])
        for wait in (0.15, 0.4, 0):
            a = os.stat(path)
            with open(path, "rb") as fh:
                raw = fh.read(CAP if whole else HEAD)
            b = os.stat(path)
            if (a.st_size, a.st_mtime_ns) == (b.st_size, b.st_mtime_ns) and (len(raw) == min(b.st_size, CAP if whole else HEAD)):
                if whole:
                    self.sizes[f["rel"]] = sig
                    self.suspect.pop(f["rel"], None)
                return Note(f["rel"], raw, b.st_mtime, whole, self.today())
            time.sleep(wait)
        raise Busy(f["rel"])

    # ---- one game ----------------------------------------------------------------------------------------------------
    def game(self, root: Path, game: dict, shared: bool) -> dict:
        """What the notes say about one game. `shared`: another game uses the same notes."""
        files, missing = self.listing(root, game)
        sig = json.dumps([[f["rel"], f["size"], f["mtime"]] for f in files] + [missing, game, shared, self.today().isoformat()],
                         sort_keys=True)
        old = self.kept.get(game["id"])
        if old and old.get("sig") == sig:
            return old["reading"]
        try:
            reading = self.read(root, game, files, missing, shared)
        except Busy as e:
            if old:
                return {**old["reading"], "held": str(e).split("/")[-1]}
            reading = self.blank(files, missing, f"{str(e).split('/')[-1]} is being written right now. It is read again in a moment.")
            return reading
        except OSError as e:
            if old:
                return {**old["reading"], "held": "a notes file"}
            return self.blank(files, missing, f"The notes can't be read: {type(e).__name__}.")
        self.kept[game["id"]] = {"sig": sig, "reading": reading}
        return reading

    @staticmethod
    def blank(files, missing, why) -> dict:
        none = {"items": [], "why": why}
        return {"status": {"is": "", "why": why}, "updated": None, "next": none, "problems": none, "stands": none,
                "files": [{"rel": f["rel"], "size": f["size"], "date": "", "stated": False} for f in files], "missing": missing,
                "ids": [], "read": time.time()}

    def read(self, root, game, files, missing, shared) -> dict:
        if not files:
            return self.blank(files, missing, "The game's folder isn't there." if missing else "The folder has no CLAUDE.md or HANDOFF.md.")
        full = {self.path_of(game, n).lower() for n in ("CLAUDE.md", "HANDOFF.md")} | {r.lower() for r in self.named(game)}
        notes = {}
        for f in files:
            notes[f["rel"].lower()] = self.open_note(root, f, f["rel"].lower() in full)
        main = [n for n in (notes.get(self.path_of(game, x).lower()) for x in ("CLAUDE.md", "HANDOFF.md")) if n]
        own = [n for n in notes.values() if not (shared and n.rel.lower().rsplit("/", 1)[0] != game["folders"][0].lower())]
        stated = [n for n in own if n.stated] or own
        newest = max(stated, key=lambda n: n.date)
        updated = {"date": newest.date, "file": newest.rel, "stated": newest.stated}
        out = {"status": self.status(game, notes, main, updated, shared), "updated": updated, "missing": missing, "read": time.time(),
               "files": [{"rel": f["rel"], "size": f["size"], "date": notes[f["rel"].lower()].date,
                          "stated": notes[f["rel"].lower()].stated} for f in files]}
        for key in ("next", "problems", "stands"):
            out[key] = self.part(key, game, notes, main, updated)
        seen = "\n".join("\n".join(n.lines) for n in notes.values() if n.whole)
        out["ids"] = [p["id"] for p in game["places"] if str(p["id"]) in seen]
        return out

    def status(self, game, notes, main, updated, shared) -> dict:
        def said(what, n: Note, line, quote="") -> dict:
            text = clean(re.sub(r"^\s*(?:[-*#]+|\d+\.)\s+", "", n.plain[line - 1]))
            q = clean(quote)
            if len(text) > 240 and q and q in text:
                at = max(0, text.index(q) - 60)
                text = ("… " if at else "") + clip(text[at:], 240)
            d = {"is": what, "file": n.rel, "line": line, "date": n.date_at(line), "quote": clip(text, 240)}
            inline = dates(quote, self.today())
            if inline:
                d["date"] = max(inline)
            if what in ("paused", "retired") and updated["stated"] and updated["date"] > d["date"]:
                d["doubt"] = "The notes were updated after this was written, so check it."
            return d
        if not shared:
            n = notes.get(self.path_of(game, "PAUSED.md").lower())
            first = n and next((i for i, ln in enumerate(n.plain) if ln.strip()), None)
            if first is not None and not RESUMED.search(n.plain[first]):
                return said("paused", n, first + 1, n.plain[first])
            for n in main:
                if n.rel.lower().endswith("handoff.md") and main[0] is not n and n.date < main[0].date:
                    continue
                for i, ln in enumerate(n.plain[:12]):
                    m = MARK.search(ln)
                    if m:
                        return said("paused" if m[1] == "PAUSED" else "retired", n, i + 1, ln[m.start():m.end() + 40])
        st = game["status"]
        src = st and notes.get(self.path_of(game, st["file"]).lower())
        at = src and src.find(st["quote"])
        if at and st["is"] != "in progress":
            return said(st["is"], src, at[0], st["quote"])
        if not shared and (not st or st["is"] == "in progress"):
            for n in main:
                for i, ln in enumerate(n.plain):
                    m = PUBLISHED.search(ln)
                    if m:
                        return said("live", n, i + 1, m[0])
        if at:
            return said("in progress", src, at[0], st["quote"])
        if not shared and (not st or st["is"] == "in progress"):
            for n in main:
                for i, ln in enumerate(n.plain):
                    m = UNPUBLISHED.search(ln)
                    if m:
                        return said("in progress", n, i + 1, m[0])
        if st:
            return {"is": "", "why": f"It was “{st['is']}”, but {st['file'].split('/')[-1]} no longer has the line that said so."}
        return {"is": "", "why": "The notes don't say whether it is live, in progress or paused."}

    def part(self, key, game, notes, main, updated) -> dict:
        def made(n: Note, line: int, body, title="") -> dict | None:
            got = items(body)
            if not any(not i.get("head") for i in got):
                return None
            d = {"items": got[:ITEMS], "more": max(0, len(got) - ITEMS), "file": n.rel, "line": line, "date": n.date_at(line), "title": title}
            if updated["stated"] and (dt.date.fromisoformat(updated["date"]) - dt.date.fromisoformat(d["date"])).days > OLD_DAYS:
                d["old"] = True
            return d
        points = game[key]
        if points is not None:
            for p in points:
                n = notes.get(self.path_of(game, p["file"]).lower())
                if not n:
                    continue
                if "section" in p:
                    s = n.section(p["section"])
                    got = s and made(n, s[0], s[1], p["section"])
                else:
                    at = n.find(p["starts"], p["last"])
                    body = at and n.block(*at, p["whole"])
                    if body and p["sentence"]:
                        body = [(body[0][0], re.split(r"(?<=[a-z)])\.\s", " ".join(t.strip() for _, t in body))[0])]
                    got = body and made(n, at[0], body)
                if got:
                    return got
        else:
            want = {"next": NEXT_HEAD, "problems": OPEN_HEAD, "stands": STANDS_HEAD}[key]
            order = main if key == "stands" else main[::-1]
            for n in order:
                s = n.section(want)
                got = s and made(n, s[0], s[1])
                if got:
                    return got
                if key == "next":
                    for head in (STANDS_HEAD, re.compile(r"open work\b", re.I)):
                        for no, ln in (n.section(head) or (0, []))[1]:
                            m = INLINE_NEXT.search(ln)
                            if m:
                                flat = re.sub(r"\s+", " ", ln).strip()
                                col = INLINE_NEXT.search(flat)
                                got = made(n, no, n.block(no, col.start() if col else 0))
                                if got:
                                    return got
        why = {"next": "The notes don't name a next step.", "problems": "No list of open problems in the notes.",
               "stands": "The notes don't say where it stands."}[key]
        return {"items": [], "why": why}


def shared_ids(games: list[dict]) -> set[str]:
    """Games whose main folder is also another game's main folder."""
    first = [g["folders"][0].lower() for g in games]
    return {g["id"] for g in games if first.count(g["folders"][0].lower()) > 1}


def roblox_game(folder: str) -> bool:
    """Does a folder look like a Roblox game? A Rojo project or a place file directly inside it, or notes that open by
    naming Roblox together with Studio or a place id. Every other kind of project has none of these."""
    with os.scandir(folder) as it:
        names = {e.name.lower() for e in it if e.is_file()}
    if any(n.endswith((".project.json", ".rbxl", ".rbxlx")) for n in names):
        return True
    for n in ("claude.md", "handoff.md", "readme.md"):
        if n in names:
            with open(os.path.join(folder, n), "rb") as f:
                t = f.read(4000).decode("utf-8-sig", errors="replace")
            if re.search(r"\broblox\b", t, re.I) and re.search(r"\bStudio\b|\bplace ?ids?\b|\b\d{14,16}\b", t, re.I):
                return True
    return False


def unsorted(root: Path, games: list[dict], ignored: dict) -> list[dict]:
    """Roblox games that games.json knows nothing about: straight under the root, or beside a game that sits one level
    down. Only Roblox games are named."""
    known = {k.replace("\\", "/").lower() for k in ignored} | {f.lower() for g in games for f in g["folders"]}
    parents = {f.split("/")[0] for g in games for f in g["folders"] if "/" in f}
    out = []

    def look(base: str):
        with os.scandir(root / base if base else root) as it:
            for e in it:
                rel = f"{base}/{e.name}" if base else e.name
                if e.name.startswith((".", "$")) or rel.lower() in known or rel in parents:
                    continue
                try:
                    if e.is_dir(follow_symlinks=False) and roblox_game(e.path):
                        out.append({"folder": rel, "at": e.stat().st_mtime})
                except OSError as e:  # the other folders are still looked at
                    trouble(f"{rel} can't be read, so it is not offered as a new game: {type(e).__name__}")
    for p in ("", *sorted(parents)):
        try:
            look(p)
        except OSError as e:  # the other places are still searched
            trouble(f"{root / p} can't be searched for new games: {e!r}")
    return sorted(out, key=lambda f: -f["at"])


def page_of(root: Path, rel: str, line: int = 0) -> dict:
    """A part of one notes file for reading in the window: from the start, or around a line that lies further in."""
    with open(root / rel, "rb") as f:
        raw = f.read(4_000_000)
    lines = raw.decode("utf-8-sig", errors="replace").replace("\r\n", "\n").split("\n")
    start = 0 if line < 2500 else line - 200
    out, size = [], 0
    for ln in lines[start:start + 3000]:
        ln = clip(ln, 6000)
        size += len(ln)
        if size > 400_000:
            break
        out.append(ln)
    return {"ok": True, "lines": out, "from": start + 1, "total": len(lines), "cut": len(raw) == 4_000_000}
