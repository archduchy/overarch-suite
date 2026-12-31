"""Paths, file loading and caching for one book folder."""
from __future__ import annotations

import json
import os
import re
import tempfile
from pathlib import Path

import yaml

try:
    from yaml import CSafeLoader as _Loader
except ImportError:  # pragma: no cover - pure-Python fallback
    from yaml import SafeLoader as _Loader

ROOT = Path(__file__).resolve().parents[2]
BOOKS_DIR = ROOT / "books"

# canon/<folder> -> entity type
ENTITY_DIRS = {
    "characters": "character",
    "places": "place",
    "factions": "faction",
    "items": "item",
    "systems": "system",
    "concepts": "concept",
}
TYPE_DIRS = {v: k for k, v in ENTITY_DIRS.items()}

DEFAULT_CONFIG = {
    "title": "Untitled",
    "genre": "",
    "pov": "third person limited",
    "tense": "past",
    "words_per_chapter": 3000,
    "recent_full_chapters": 2,     # previous chapters included word for word in a brief
    "summary_window": 10,          # newest chapter summaries always shown, even if a rollup covers them
    "max_chapter_summaries": 60,   # cap when rollups are missing
    "history_in_brief": 6,         # recent state changes per cast member
    "facts_in_brief": 20,          # durable facts per cast member (newest first)
    "card_chars_in_brief": 2500,   # cap on a card's prose in a brief
    "stale_thread_after": 60,      # chapters without a touch before a thread counts as stale
    "stale_character_after": 150,  # chapters off-page before a `major` character is flagged
    "due_soon_window": 10,         # threads whose payoff window ends within this many chapters
    "chunk_rollup_size": 25,       # chapters per chunk rollup inside a long or unplanned arc
    "lint_ignore": [],             # issue codes or keys (code:ch:ref) to silence
    # craft settings (style layer, chapter contract, audit, reader metrics)
    "exemplar_chars_in_brief": 12000,  # cap on style/exemplars/*.md text in a brief
    "hook_types": ["reveal", "decision", "threat", "question", "cliffhanger", "withheld", "victory-cost", "quiet"],
    "payoff_types": ["breakthrough", "reversal", "reveal", "victory", "reward", "bond", "comic", "setup", "none"],
    "max_chapters_without_payoff": 3,  # planned chapters in a row with payoff_type none/setup before lint warns
    # story settings (suspense, earned losses, big turns, the cold reader)
    "bonds_before_loss": 3,        # chapters with a shared moment before a planned loss or a major death is earned
    "turn_rejected_ideas": 5,      # obvious ideas to write down and throw out before a planned `turn`
    "turn_planted_details": 2,     # earlier details (chapter + exact quote) a `turn` must rest on
    "reader_catch_up_chapters": 6, # most chapters of prose the cold reader gets at once
    "length_tolerance": 0.2,       # audit flags chapters outside words_per_chapter ± this share
    "audit_compare_chapters": 10,  # earlier chapters the audit checks for repeated phrases and openings
    "retention_flag_margin": 0.05, # metrics marks chapters losing this much more than the median drop
}
NO_PAYOFF = {"none", "setup"}

FRONTMATTER = re.compile(r"\A---[ \t]*\r?\n(.*?)\r?\n---[ \t]*(?:\r?\n|\Z)", re.S)
NUM_FILE = re.compile(r"^(\d+)\.(md|yaml|yml)$", re.I)
WORD = re.compile(r"[\w'’-]+")


class BookError(Exception):
    """A problem the user has to fix in their files."""


def _plain(value):
    """Round-trip through JSON so fresh and cached data look identical (dates become strings)."""
    return json.loads(json.dumps(value, default=str))


def parse_yaml(text: str, where: str):
    try:
        return _plain(yaml.load(text, Loader=_Loader))
    except yaml.YAMLError as exc:
        raise BookError(f"{where}: YAML error: {exc}") from None
    except (ValueError, TypeError) as exc:  # e.g. the date 2026-02-30, or a date used as a key
        raise BookError(f"{where}: unreadable value: {exc}") from None


def split_frontmatter(text: str, where: str):
    m = FRONTMATTER.match(text)
    if not m:
        return {}, text
    meta = parse_yaml(m.group(1), where) or {}
    if not isinstance(meta, dict):
        raise BookError(f"{where}: frontmatter must be a mapping")
    return meta, text[m.end():]


def count_words(text: str) -> int:
    return len(WORD.findall(text))


def read_text(path: Path) -> str:
    try:
        return path.read_text(encoding="utf-8-sig")
    except UnicodeDecodeError:
        raise BookError(f"{path.name}: not saved as UTF-8 text; re-save it as UTF-8") from None


def as_list(value):
    if value is None:
        return []
    if isinstance(value, list):
        return value
    return [value]


def _log(message: str) -> None:
    from .features import _log as log   # imported here: features needs this module first
    log(message)


class _FileCache:
    """Parsed-file cache keyed by mtime and size, so 1000+ fact files load fast.
    The json file is read on first use, so a Book made only for its title never parses it."""

    VERSION = 2

    def __init__(self, path: Path, root: Path):
        self.path = path
        self.root = root
        self.dirty = False
        self._data: dict | None = None
        self._stats: dict[str, tuple[str, os.stat_result]] = {}  # str(path) -> (cache key, stat) from prime()

    @property
    def data(self) -> dict:
        if self._data is None:
            data = {}
            try:
                raw = json.loads(self.path.read_text(encoding="utf-8"))
                if raw.get("version") == self.VERSION:
                    data = raw.get("files", {})
            except FileNotFoundError:
                pass
            except (OSError, ValueError, AttributeError) as exc:   # every file is read again instead
                _log(f"{self.path}: {exc}")
            self._data = data if isinstance(data, dict) else {}
        return self._data

    @data.setter
    def data(self, value: dict):
        self._data = value

    def prime(self, folder: Path):
        """Stat every entry of `folder` in one directory scan (a per-file stat costs ~0.1 ms on Windows)."""
        try:
            prefix = folder.relative_to(self.root).as_posix()
        except ValueError:
            return
        prefix = "" if prefix == "." else prefix + "/"
        try:
            with os.scandir(folder) as it:
                for e in it:
                    try:
                        self._stats[e.path] = (prefix + e.name, e.stat())
                    except FileNotFoundError:
                        pass
        except FileNotFoundError:
            pass
        except OSError as exc:   # `get` asks for each file itself
            _log(f"{folder}: {exc}")

    def stat(self, path: Path) -> os.stat_result:
        hit = self._stats.get(str(path))
        return hit[1] if hit else path.stat()

    def get(self, path: Path, loader):
        hit = self._stats.get(str(path))
        if hit:
            key, st = hit
        else:
            st, key = path.stat(), path.relative_to(self.root).as_posix()
        sig = [st.st_mtime_ns, st.st_size]
        hit = self.data.get(key)
        if hit and hit[0] == sig:
            return hit[1]
        value = loader(path)
        self.data[key] = [sig, value]
        self.dirty = True
        return value

    def save(self):
        if not self.dirty:
            return
        tmp = None
        try:
            self.path.parent.mkdir(parents=True, exist_ok=True)
            fd, tmp = tempfile.mkstemp(prefix="files.", suffix=".tmp", dir=self.path.parent)
            with os.fdopen(fd, "w", encoding="utf-8") as f:
                f.write(json.dumps({"version": self.VERSION, "files": self.data}))
            os.replace(tmp, self.path)
            tmp = None
        except OSError as exc:   # without it, the next start reads every file again
            _log(f"{self.path} was not saved: {exc}")
        finally:
            if tmp:
                try:
                    os.remove(tmp)
                except OSError as exc:
                    _log(f"{tmp}: {exc}")
        self.dirty = False


class Book:
    def __init__(self, path):
        self.path = Path(path).resolve()
        cfg = self.path / "book.yaml"
        if not cfg.is_file():
            raise BookError(f"{self.path} has no book.yaml")
        raw = parse_yaml(read_text(cfg), "book.yaml") or {}
        if not isinstance(raw, dict):
            raise BookError("book.yaml must be a mapping")
        # a setting left blank means its default
        self.config = {**DEFAULT_CONFIG, **{k: v for k, v in raw.items() if v is not None or k not in DEFAULT_CONFIG}}
        self.cache = _FileCache(self.path / ".cache" / "files.json", self.path)
        self.load_errors: list[tuple[str, str, int | None]] = []  # (file, message, chapter or None)
        self._check_config()
        self.failed_facts: set[int] = set()  # chapters whose fact file exists but could not be read
        self._chapter_files = None
        self._facts = None
        self._entities = None
        self._outline = None
        self._plan = None

    def _check_config(self):
        """A number setting the code can't read as a number (`stale_thread_after: abc`) falls back to its default
        and is reported, instead of crashing every command. Readable values are kept exactly as written."""
        for k, default in DEFAULT_CONFIG.items():
            v = self.config.get(k)
            if v is default:
                continue
            if isinstance(default, (int, float)) and not isinstance(default, bool):
                try:
                    (float if isinstance(default, float) else int)(v)
                    ok = not isinstance(v, (list, dict))
                except (TypeError, ValueError, OverflowError):
                    ok = False
            elif k == "lint_ignore":  # iterated as is (as_list is used for the other list settings)
                ok = v is None or isinstance(v, (list, str, dict))
            else:
                ok = True
            if not ok:
                self.config[k] = default
                self._err("book.yaml", f"`{k}` must be a number, got {v!r}; using {default!r}"
                          if not isinstance(default, list) else f"`{k}` must be a list, got {v!r}; using {default!r}")

    def _err(self, where: str, msg: str, ch: int | None = None):
        if msg.startswith(where):
            msg = msg[len(where):].lstrip(": ")
        entry = (where, msg, ch)
        if entry not in self.load_errors:
            self.load_errors.append(entry)

    def canon_gaps(self, before: int) -> list[str]:
        """Problems that make the replayed canon before chapter `before` incomplete or wrong."""
        facts = self.facts()
        self.outline()
        self.plan()
        self.entities()
        lines = [f"{w}: {m}" for w, m, ch in self.load_errors if ch is None or ch < before]
        missing = [n for n in self.chapter_numbers() if n < before and n not in facts and n not in self.failed_facts]
        if missing:
            shown = ", ".join(map(str, missing[:15])) + (" …" if len(missing) > 15 else "")
            lines.append(f"chapters written but not ingested (their events are NOT in this canon): {shown}")
        return lines

    # ---- paths -------------------------------------------------------------
    @property
    def slug(self) -> str:
        return self.path.name

    @property
    def title(self) -> str:
        return str(self.config.get("title") or self.slug)

    chapters_dir = property(lambda self: self.path / "chapters")
    facts_dir = property(lambda self: self.path / "facts")
    canon_dir = property(lambda self: self.path / "canon")
    outline_dir = property(lambda self: self.path / "outline")
    summaries_dir = property(lambda self: self.path / "summaries")
    briefs_dir = property(lambda self: self.path / "briefs")

    def chapter_path(self, n: int) -> Path:
        return self.chapter_files().get(n) or self.chapters_dir / f"{n:04d}.md"

    def facts_path(self, n: int) -> Path:
        return self.facts_dir / f"{n:04d}.yaml"

    def rel(self, path: Path) -> str:
        try:
            return path.relative_to(self.path).as_posix()
        except ValueError:
            return str(path)

    # ---- numbered files ----------------------------------------------------
    def _numbered(self, folder: Path, exts: set[str]) -> dict[int, Path]:
        found: dict[int, Path] = {}
        if not folder.is_dir():
            return found
        self.cache.prime(folder)
        for p in sorted(folder.iterdir()):
            m = NUM_FILE.match(p.name)
            if not m or m.group(2).lower() not in exts:
                continue
            n = int(m.group(1))
            if n in found:
                self._err(self.rel(p), f"duplicate chapter number {n} (also {found[n].name})", n)
                continue
            found[n] = p
        return dict(sorted(found.items()))

    def chapter_files(self) -> dict[int, Path]:
        if self._chapter_files is None:
            self._chapter_files = self._numbered(self.chapters_dir, {"md"})
        return self._chapter_files

    def chapter_numbers(self) -> list[int]:
        return list(self.chapter_files())

    def _load_chapter_info(self, p: Path):
        meta, body = split_frontmatter(read_text(p), self.rel(p))
        return {"meta": meta, "words": count_words(body)}

    def chapter_info(self, n: int):
        p = self.chapter_files().get(n)
        if p is None:
            return None
        try:
            return self.cache.get(p, self._load_chapter_info)
        except BookError as exc:
            self._err(self.rel(p), str(exc), n)
            return {"meta": {}, "words": 0}

    def chapter_body(self, n: int) -> str:
        p = self.chapter_files().get(n)
        if p is None:
            return ""
        text = read_text(p)
        try:
            _, body = split_frontmatter(text, self.rel(p))
        except BookError:
            body = text
        return body.strip()

    # ---- facts -------------------------------------------------------------
    def facts(self) -> dict[int, dict]:
        if self._facts is None:
            out: dict[int, dict] = {}
            for n, p in self._numbered(self.facts_dir, {"yaml", "yml"}).items():
                try:
                    data = self.cache.get(p, lambda q: parse_yaml(read_text(q), self.rel(q)))
                except BookError as exc:
                    self._err(self.rel(p), str(exc), n)
                    self.failed_facts.add(n)
                    continue
                if data is None:
                    data = {}
                if not isinstance(data, dict):
                    self._err(self.rel(p), "fact file must be a mapping", n)
                    self.failed_facts.add(n)
                    continue
                out[n] = data
            self._facts = out
        return self._facts

    # ---- canon cards -------------------------------------------------------
    def _load_card(self, p: Path):
        meta, body = split_frontmatter(read_text(p), self.rel(p))
        return {"meta": meta, "body": body.strip()}

    def entities(self) -> dict[str, dict]:
        if self._entities is None:
            out: dict[str, dict] = {}
            for folder, etype in ENTITY_DIRS.items():
                d = self.canon_dir / folder
                if not d.is_dir():
                    continue
                self.cache.prime(d)
                for p in sorted(d.glob("*.md")):
                    try:
                        card = self.cache.get(p, self._load_card)
                    except BookError as exc:
                        self._err(self.rel(p), str(exc))
                        continue
                    meta = card["meta"]
                    eid = str(meta.get("id") or p.stem)
                    if eid in out:
                        self._err(self.rel(p), f"id '{eid}' already used by {out[eid]['path']}")
                        continue
                    initial = meta.get("initial") or {}
                    if not isinstance(initial, dict):
                        self._err(self.rel(p), "`initial` must be a mapping")
                        initial = {}
                    engine = meta.get("engine") or {}
                    if not isinstance(engine, dict):
                        self._err(self.rel(p), "`engine` must be a mapping (want, fear, wound, false_belief, line)")
                        engine = {}
                    out[eid] = {
                        "id": eid,
                        "name": str(meta.get("name") or eid),
                        "type": str(meta.get("type") or etype),
                        "aliases": [str(a) for a in as_list(meta.get("aliases")) if a],
                        "tags": [str(t) for t in as_list(meta.get("tags")) if t],
                        "initial": initial,
                        "engine": {str(k): v for k, v in engine.items() if v not in (None, "")},
                        "body": card["body"],
                        "path": self.rel(p),
                    }
            self._entities = out
        return self._entities

    # ---- outline -----------------------------------------------------------
    def outline(self) -> dict:
        if self._outline is None:
            p = self.outline_dir / "arcs.yaml"
            raw = {}
            if p.is_file():
                try:
                    raw = parse_yaml(read_text(p), "outline/arcs.yaml") or {}
                except BookError as exc:
                    self._err("outline/arcs.yaml", str(exc))
            if not isinstance(raw, dict):
                self._err("outline/arcs.yaml", "must be a mapping with `volumes` and `arcs`")
                raw = {}
            arcs = []
            for a in as_list(raw.get("arcs")):
                rng = a.get("chapters") if isinstance(a, dict) else None
                if not (isinstance(a, dict) and a.get("id") and isinstance(rng, list) and len(rng) == 2
                        and all(isinstance(x, int) for x in rng)):
                    self._err("outline/arcs.yaml", f"arc needs `id` and `chapters: [start, end]`: {a!r}")
                    continue
                arcs.append({**a, "id": str(a["id"]), "chapters": [int(rng[0]), int(rng[1])]})
            arcs.sort(key=lambda a: a["chapters"][0])
            vols = []
            for v in as_list(raw.get("volumes")):
                if not (isinstance(v, dict) and v.get("n") is not None):
                    self._err("outline/arcs.yaml", f"volume needs `n`: {v!r}")
                    continue
                v = dict(v)
                rng = v.get("chapters")
                if not (isinstance(rng, list) and len(rng) == 2):
                    mine = [a["chapters"] for a in arcs if str(a.get("volume")) == str(v["n"])]
                    v["chapters"] = [min(r[0] for r in mine), max(r[1] for r in mine)] if mine else None
                vols.append(v)
            self._outline = {"volumes": vols, "arcs": arcs}
        return self._outline

    def arc_for(self, n: int):
        for a in self.outline()["arcs"]:
            if a["chapters"][0] <= n <= a["chapters"][1]:
                return a
        return None

    def volume_for(self, n: int):
        for v in self.outline()["volumes"]:
            if v.get("chapters") and v["chapters"][0] <= n <= v["chapters"][1]:
                return v
        return None

    def plan(self) -> dict[int, dict]:
        if self._plan is None:
            p = self.outline_dir / "plan.yaml"
            out: dict[int, dict] = {}
            if p.is_file():
                try:
                    raw = parse_yaml(read_text(p), "outline/plan.yaml") or {}
                except BookError as exc:
                    self._err("outline/plan.yaml", str(exc))
                    raw = {}
                if isinstance(raw, dict):
                    for k, v in raw.items():
                        try:
                            out[int(k)] = v if isinstance(v, dict) else {"notes": v}
                        except (TypeError, ValueError):
                            self._err("outline/plan.yaml", f"key {k!r} is not a chapter number")
                else:
                    self._err("outline/plan.yaml", "must map chapter numbers to plans")
            self._plan = out
        return self._plan

    # ---- summaries ---------------------------------------------------------
    def summary_path(self, kind: str, key) -> Path:
        folder = {"arc": "arcs", "volume": "volumes", "chunk": "chunks"}[kind]
        return self.summaries_dir / folder / f"{key}.md"

    def chunks(self) -> list[tuple[int, int]]:
        """Chunk rollups that exist: summaries/chunks/<start>-<end>.md, sorted."""
        out = []
        d = self.summaries_dir / "chunks"
        if d.is_dir():
            for p in d.glob("*.md"):
                m = re.fullmatch(r"(\d+)-(\d+)", p.stem)
                if m and self.summary("chunk", p.stem):
                    out.append((int(m.group(1)), int(m.group(2))))
                elif not m:
                    self._err(self.rel(p), "chunk rollup names must be <start>-<end>.md, e.g. 0001-0025.md")
        return sorted(out)

    def summary(self, kind: str, key) -> str | None:
        p = self.summary_path(kind, key)
        if not p.is_file():
            return None
        try:
            _, body = split_frontmatter(read_text(p), self.rel(p))
        except BookError as exc:
            self._err(self.rel(p), str(exc))
            body = read_text(p)
        return body.strip() or None

    def save(self):
        self.cache.save()


# ---- choosing a book --------------------------------------------------------
def list_books() -> list[Path]:
    if not BOOKS_DIR.is_dir():
        return []
    return sorted(p for p in BOOKS_DIR.iterdir()
                  if (p / "book.yaml").is_file() and not p.name.startswith((".", "_")))


def resolve_book(name: str | None = None) -> Book:
    name = name or os.environ.get("NOVEL_BOOK")
    current = BOOKS_DIR / ".current"
    if not name and current.is_file():
        name = current.read_text(encoding="utf-8").strip() or None
    if name:
        p = Path(name)
        if not (p / "book.yaml").is_file():
            p = BOOKS_DIR / name
        return Book(p)
    books = list_books()
    if len(books) == 1:
        return Book(books[0])
    if not books:
        raise BookError("No book yet. Create one: python novel.py new-book <slug> --title \"...\"")
    raise BookError("Several books: pass --book <slug> or run `python novel.py use <slug>`. Books: "
                    + ", ".join(b.name for b in books))
