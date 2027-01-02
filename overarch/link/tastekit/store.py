'The taste store:'
from __future__ import annotations

import json
import msvcrt
import os
import re
import secrets
import shutil
import threading
import time
import unicodedata
from contextlib import contextmanager
from pathlib import Path

from ..safe import CONTROL, Refused, log

BOARD = re.compile(r"t[0-9]{6}-[a-z0-9]{6}")
ITEM = re.compile(r"[1-9][0-9]{0,3}")
FILE = re.compile(r"[1-9][0-9]{0,3}(?:\.small)?\.(?:png|jpg|gif|webp|mp4|webm|wav|mp3|ogg)")
VERDICTS = ("yes", "no", "maybe")
WORDS = {"project": 60, "title": 100, "question": 400, "session": 80, "label": 80, "about": 400, "source": 400, "facts": 200}
KINDS = ("pictures", "sounds")  # what a board he judges can hold; one kind each. "import" holds earlier verdicts only
MOST_ITEMS, MOST_WORDS, MOST_MARKS = 24, 2000, 20
PICTURE_CAP, SOUND_CAP, FILM_CAP, BOARD_CAP, STORE_CAP = 40_000_000, 40_000_000, 80_000_000, 300_000_000, 6_000_000_000
LINES_CAP = 4_000_000       # one board's verdicts.jsonl
SPARE = 1_000_000_000       # this much of the disk stays free
OLD = 60 * 86_400_000       # a done board nobody touched for so long is archived
LOCK_WAIT = 10.0
_here = threading.Lock()


def folder() -> Path:
    """The one place that says where the store is."""
    return Path(__file__).resolve().parent.parent.parent / "data" / "taste"


class Damaged(ValueError):
    pass


def tidy(s, most: int) -> str:
    """Text as it is kept: no control characters, no spaces around it, not longer than most."""
    s = CONTROL.sub(" ", str(s if s is not None else "")).replace("\r\n", "\n").replace("\r", "\n").strip()
    return s[:most]


def whole(s) -> str:
    'Details left out.'
    s = tidy(s, 10 ** 9)
    if len(s) > MOST_WORDS:
        raise Refused(f"That is {len(s)} characters, and at most {MOST_WORDS} can be kept at once. Nothing was saved.")
    return s


def words_of(s) -> list[str]:
    """The words of a text for searching: small letters, no accents."""
    s = "".join(c for c in unicodedata.normalize("NFKD", str(s).casefold()) if not unicodedata.combining(c))
    return re.findall(r"\w+", s)


def _patient(fn, *a):
    """Windows says no while somebody else has the file open for a moment (a reader, the virus scanner)."""
    for left in range(40, -1, -1):
        try:
            return fn(*a)
        except PermissionError:
            if not left:
                raise
            time.sleep(0.025)


def _int(v, low=0, high=10 ** 15) -> int:
    if type(v) is not int or not low <= v <= high:
        raise Damaged("a number")
    return v


def mark(m) -> dict:
    """One marked spot: x, y, w, h as parts of the picture (0 to 1), and words."""
    if not isinstance(m, dict) or set(m) - {"x", "y", "w", "h", "words"}:
        raise Refused("A mark is x, y, w, h and words.")
    v = [m.get(k) for k in "xywh"]
    if not all(type(n) in (int, float) and 0 <= n <= 1 for n in v):  # NaN is not
        raise Refused("A mark's x, y, w and h have to be from 0 to 1.")
    x, y, w, h = v
    return {"x": round(x, 4), "y": round(y, 4), "w": round(min(w, 1 - x), 4), "h": round(min(h, 1 - y), 4),
            "words": tidy(m.get("words", ""), MOST_WORDS)}


def _item(d, kind) -> dict:
    if not isinstance(d, dict) or not ITEM.fullmatch(str(d.get("id"))):
        raise Damaged("an item")
    out = {"id": str(d["id"]), **{k: tidy(d.get(k), WORDS[k]) for k in ("label", "about", "source", "facts")}}
    for k in ("file", "small"):
        f = d.get(k) or ""
        if f and not (isinstance(f, str) and FILE.fullmatch(f)):
            raise Damaged("a file name")
        out[k] = f
    if kind in KINDS and not out["file"]:
        raise Damaged("an item without its file")
    for k in ("width", "height", "bytes", "ms"):
        out[k] = _int(d.get(k, 0))
    out["sha256"] = d["sha256"] if re.fullmatch(r"[0-9a-f]{64}", str(d.get("sha256"))) else ""
    out["film"], out["sound"] = d.get("film") is True, d.get("sound") is True
    out["look"] = d["look"] if isinstance(d.get("look"), dict) else {}
    e = d.get("earlier")
    if isinstance(e, dict):  # a verdict from before this store, read out of another app
        out["earlier"] = {"verdict": e.get("verdict") if e.get("verdict") in VERDICTS else "", "words": tidy(e.get("words"), MOST_WORDS),
                          "when": tidy(e.get("when"), 40), "from": tidy(e.get("from"), 40), "key": tidy(e.get("key"), 300)}
    return out


def _shape(d, id: str) -> dict:
    """What board.json may hold, whoever wrote it. Damaged: it can't be used."""
    if not isinstance(d, dict) or d.get("id") != id or not isinstance(d.get("items"), list):
        raise Damaged("board.json")
    kind = d.get("kind") if d.get("kind") in ("import", *KINDS) else "pictures"
    items = [_item(x, kind) for x in d["items"][:2000]]
    if not items or len({i["id"] for i in items}) != len(items):
        raise Damaged("the items")
    return {"v": 1, "id": id, "kind": kind, **{k: tidy(d.get(k), WORDS[k]) for k in ("project", "title", "question", "session")},
            "made": _int(d.get("made")), "archived": d.get("archived") is True, "items": items}


def _event(d) -> dict:
    """One line of verdicts.jsonl."""
    if not isinstance(d, dict) or d.get("by") != "owner":
        raise Damaged("a line")
    v = d.get("verdict")
    if v not in (*VERDICTS, "note", "done", "undo", "removed"):
        raise Damaged("a verdict")
    item = d.get("item", "")
    if item != "" and not (isinstance(item, str) and ITEM.fullmatch(item)):
        raise Damaged("an item")
    try:
        marks = [mark(m) for m in d.get("marks") or []][:MOST_MARKS]
    except (Refused, TypeError):
        raise Damaged("a mark") from None
    of = d.get("of") or []
    if not isinstance(of, list) or any(type(n) is not int for n in of):
        raise Damaged("of")
    return {"t": _int(d.get("t")), "n": _int(d.get("n"), 1), "item": item, "verdict": v, "words": tidy(d.get("words"), MOST_WORDS),
            "marks": marks, "of": of, "via": tidy(d.get("via"), 20)}


def live(events: list[dict]) -> list[dict]:
    """The lines that still count: a later line can take one back, and that can be taken back too."""
    dead, out = set(), []
    for e in reversed(events):
        if e["n"] in dead:
            continue
        if e["verdict"] in ("undo", "removed"):
            dead.update(n for n in e["of"] if n < e["n"])
        out.append(e)
    return out[::-1]


class Store:
    def __init__(self, root: Path | None = None):
        self.root = Path(root) if root is not None else folder()

    # ---- files -------------------------------------------------------------------------------------------------------
    @contextmanager
    def locked(self):
        """One writer at a time, over all programs. Never taken twice by the same call."""
        end = time.monotonic() + LOCK_WAIT
        if not _here.acquire(timeout=LOCK_WAIT):
            raise Refused("The taste store is busy. Try again in a moment.")
        try:
            self.root.mkdir(parents=True, exist_ok=True)
            with open(self.root / ".lock", "a+b") as f:
                while True:
                    try:
                        f.seek(0)
                        msvcrt.locking(f.fileno(), msvcrt.LK_NBLCK, 1)
                        break
                    except OSError:
                        if time.monotonic() > end:
                            raise Refused("The taste store is busy. Try again in a moment.") from None
                        time.sleep(0.02)
                try:
                    yield
                finally:
                    f.seek(0)
                    msvcrt.locking(f.fileno(), msvcrt.LK_UNLCK, 1)
        finally:
            _here.release()

    def _dir(self, id) -> Path:
        if not isinstance(id, str) or not BOARD.fullmatch(id):
            raise Refused("That is no board's id. taste_boards lists them.")
        p = self.root / id
        if not p.is_dir() or os.path.normcase(os.path.realpath(p)) != os.path.normcase(os.path.join(os.path.realpath(self.root), id)):
            raise Refused(f"There is no board {id}.")
        return p

    @staticmethod
    def _put(p: Path, d) -> None:
        """The whole file or the old one, never half of it."""
        tmp = p.with_name(f".{p.name}.{secrets.token_hex(3)}.part")
        try:
            with open(tmp, "xb") as f:
                f.write(json.dumps(d, ensure_ascii=False, separators=(",", ":")).encode("utf-8", "replace"))
                f.flush()
                os.fsync(f.fileno())
            _patient(os.replace, tmp, p)
        finally:
            if tmp.exists():
                tmp.unlink()

    def _save(self, d: dict) -> None:
        for name in ("board.bak.json", "board.json"):
            self._put(self.root / d["id"] / name, d)

    def _read(self, id: str, name="board.json") -> dict:
        p = self.root / id / name
        try:
            return _shape(json.loads(_patient(p.read_bytes).decode("utf-8-sig")), id)
        except (FileNotFoundError, ValueError, RecursionError) as e:
            raise Damaged(f"{p.name}: {type(e).__name__}") from None

    def _load(self, id: str, held=False) -> dict:
        """board.json, or its copy when it is damaged. Only inside the lock the damaged file is set aside and the copy takes its place."""
        self._dir(id)
        try:
            return self._read(id)
        except Damaged:
            pass
        p = self.root / id / "board.json"
        try:
            d = self._read(id, "board.bak.json")
        except Damaged:
            raise Refused(f"Board {id} is damaged and can't be read. Its pictures and verdicts are still in its folder.") from None
        if not held:
            return d
        if p.exists():
            _patient(os.replace, p, self._aside(id, "board", ".json"))
        self._put(p, d)
        return d

    def _aside(self, id: str, what: str, end: str) -> Path:
        return self.root / id / f"{what}.damaged-{time.strftime('%Y%m%d-%H%M%S')}-{secrets.token_hex(2)}{end}"

    def _lines(self, id: str, held=False) -> tuple[list[dict], list[bytes], int]:
        """(the good lines, the same as bytes, how many are damaged). Without the lock, a last line that has no end yet is one
        that is being written just now."""
        try:
            rows = _patient((self.root / id / "verdicts.jsonl").read_bytes).split(b"\n")
        except FileNotFoundError:
            return [], [], 0
        good, raw, bad, seen = [], [], 0, 0
        for i, r in enumerate(rows):
            if not r.strip():
                continue
            try:
                e = _event(json.loads(r.decode("utf-8")))
                if e["n"] <= seen:
                    raise Damaged("the order")
                seen = e["n"]
                good.append(e)
                raw.append(r)
            except (ValueError, RecursionError):
                bad += held or i < len(rows) - 1
        return good, raw, bad

    def _events(self, id: str) -> tuple[list[dict], int]:
        good, _, bad = self._lines(id)
        return good, bad

    # ---- the clock -----------------------------------------------------------------------------------------------------
    def rev(self) -> int:
        """The time of the newest change in milliseconds; 0 for an empty store. Cheap: one small file."""
        try:
            return _int(json.loads(_patient((self.root / "clock.json").read_bytes))["t"])
        except FileNotFoundError:
            return 0
        except (ValueError, KeyError, TypeError, OSError):
            newest = 0
            for id in self._ids():
                try:
                    newest = max(newest, self._load(id)["made"], *(e["t"] for e in self._events(id)[0]))
                except (Refused, OSError):
                    pass
            return newest

    def _tick(self) -> int:
        return max(int(time.time() * 1000), self.rev() + 1)

    # ---- reading ---------------------------------------------------------------------------------------------------------
    def _ids(self) -> list[str]:
        try:
            return sorted((e.name for e in os.scandir(self.root) if BOARD.fullmatch(e.name) and e.is_dir(follow_symlinks=False)), reverse=True)
        except FileNotFoundError:
            return []

    def board(self, id: str, held=False) -> dict:
        """A board with everything he said: per item `verdict` ("" when not judged), `at`, `notes`, `marks`; for the whole board
        `notes`, `judged`, `done`, `changed`, `last` (the line Undo would take back, 0 for none) and `events`."""
        d = self._load(id, held)
        events, bad = self._events(id)
        now = live(events)
        by = {i["id"]: i for i in d["items"]}
        for i in d["items"]:
            i.update(verdict="", at=0, n=0, notes=[], marks=[])
        d.update(notes=[], closed=0, events=events, damaged=bad, changed=max([d["made"], *(e["t"] for e in events)]))
        for e in now:
            to = by.get(e["item"]) if e["item"] else d
            if to is None:
                continue
            if e["verdict"] in VERDICTS and to is not d:
                to["verdict"], to["at"], to["n"] = e["verdict"], e["t"], e["n"]
            if e["verdict"] == "done":
                d["closed"] = e["n"]
            if e["words"]:
                to["notes"].append({"n": e["n"], "t": e["t"], "words": e["words"]})
            if to is not d:
                to["marks"] += [{**m, "n": e["n"], "t": e["t"]} for m in e["marks"]]
        d["last"] = max([e["n"] for e in now if e["verdict"] != "undo"], default=0)
        d["judged"] = sum(bool(i["verdict"]) for i in d["items"])
        d["done"] = d["kind"] == "import" or bool(d["closed"]) or d["judged"] == len(d["items"])
        return d

    def boards(self, project="", archived=False) -> list[dict]:
        """Newest first. A board that can't be read is left out here; problems() names it."""
        out = []
        for id in self._ids():
            try:
                b = self.board(id)
            except (Refused, OSError):
                continue
            if (archived or not b["archived"]) and (not project or b["project"].casefold() == project.strip().casefold()):
                out.append(b)
        return sorted(out, key=lambda b: b["made"], reverse=True)

    def problems(self) -> list[str]:
        out = []
        for id in self._ids():
            try:
                if n := self.board(id)["damaged"]:
                    out.append(f"{id}: {n} damaged line{'s' if n > 1 else ''} in verdicts.jsonl, left out")
                self._read(id)
            except Damaged:
                out.append(f"{id}: board.json is damaged, its copy is used")
            except (Refused, OSError) as e:
                out.append(str(e))
        return out

    def picture(self, id: str, small=False) -> Path:
        """The judged picture itself, by "board/item". small: a picture of at most 420 px, also of a film; a picture that has none is
        given as it is, a film or a sound that has none is refused."""
        board, _, item = str(id).partition("/")
        d = self._load(board) if ITEM.fullmatch(item) else {"items": [], "kind": ""}
        for i in d["items"]:
            if i["id"] == item and small and not i["small"] and (i["film"] or d["kind"] == "sounds"):
                raise Refused(f"“{tidy(id, 40)}” has no small picture.")
            if i["id"] == item and (name := small and i["small"] or i["file"]):
                p = self._dir(board) / name
                if p.is_file() and not p.is_symlink():
                    return p
        raise Refused(f"There is no picture “{tidy(id, 40)}”.")

    def add_verdict(self, board: str, item: str, verdict: str, words="", marks=(), via="pc", of=()) -> dict:
        """Adds one line and gives the board as it is now. verdict: yes, no, maybe, note (words or marks alone), done (the whole
        board, item ""), removed (takes the lines `of` back). item "" is the whole board."""
        if verdict not in (*VERDICTS, "note", "done", "removed"):
            raise Refused("A verdict is yes, no, maybe or note.")
        words, marks = whole(words), [{**mark(m), "words": whole(m.get("words"))} for m in marks]
        if len(marks) > MOST_MARKS:
            raise Refused(f"At most {MOST_MARKS} marks at once.")
        if verdict == "note" and not words and not marks:
            raise Refused("There is nothing to keep.")
        if item == "" and (verdict in VERDICTS or marks):
            raise Refused("Choose a picture first.")
        self._dir(board)
        with self.locked():
            b = self._load(board, True)
            if b["kind"] not in KINDS:
                raise Refused("That board only holds earlier verdicts.")
            if marks and b["kind"] == "sounds":
                raise Refused("A sound has no spots to mark. Write it as a sentence.")
            if item != "" and item not in {i["id"] for i in b["items"]}:
                raise Refused(f"Board {board} has no picture {tidy(item, 10)}.")
            events, _ = self._events(board)
            of = sorted(set(of) & {e["n"] for e in live(events)}) if verdict == "removed" else []
            if verdict == "removed" and not of:
                raise Refused("That is gone already.")
            self._add(board, events, {"item": item, "verdict": verdict, "words": words, "marks": marks, "of": of, "via": tidy(via, 20)})
        return self.board(board)

    def undo(self, board: str, via="pc", last=None) -> dict:
        """Takes the newest thing back that still counts. last: the line the page showed as the newest (board()["last"]); when
        something newer was said meanwhile, on the phone or on the PC, nothing is taken back."""
        self._dir(board)
        with self.locked():
            self._load(board, True)
            events, _ = self._events(board)
            newest = next((e for e in reversed(live(events)) if e["verdict"] != "undo"), None)
            if not newest:
                raise Refused("There is nothing to undo.")
            if last is not None and newest["n"] != last:
                raise Refused("This board changed meanwhile, so nothing was taken back. Look again, then undo.")
            self._add(board, events, {"item": newest["item"], "verdict": "undo", "words": "", "marks": [], "of": [newest["n"]], "via": tidy(via, 20)})
        return self.board(board)

    def _add(self, board: str, events: list[dict], e: dict) -> None:
        """Inside the lock. A file with damaged lines is set aside first and its good lines go on."""
        p = self.root / board / "verdicts.jsonl"
        now = max(self._tick(), events[-1]["t"] + 1 if events else 0)
        row = {"t": now, "n": events[-1]["n"] + 1 if events else 1, "board": board, **e, "by": "owner"}
        if not e["of"]:
            del row["of"]
        add = json.dumps(row, ensure_ascii=False, separators=(",", ":")).encode("utf-8", "replace") + b"\n"
        try:
            size = p.stat().st_size
        except FileNotFoundError:
            size = 0
        if size + len(add) > LINES_CAP:
            raise Refused("This board is full of notes. Put up a new one.")
        _, good, bad = self._lines(board, True)
        if bad:
            self._aside(board, "verdicts", ".jsonl").write_bytes(_patient(p.read_bytes))
            tmp = p.with_name(f".verdicts.{secrets.token_hex(3)}.part")
            tmp.write_bytes(b"".join(r + b"\n" for r in good))
            _patient(os.replace, tmp, p)
        with _patient(open, p, "ab") as f:
            f.write((b"" if self._ends(p) else b"\n") + add)
            f.flush()
            os.fsync(f.fileno())
        try:
            self._put(self.root / "clock.json", {"t": now})  # after the line, so nobody sees the change and misses the line
        except OSError as e:  # what he said is kept, so the call has not failed; another page hears of it with the next change
            log(f"clock.json of the taste store could not be written ({type(e).__name__}).")

    @staticmethod
    def _ends(p: Path) -> bool:
        with open(p, "rb") as f:
            if not f.seek(0, os.SEEK_END):
                return True
            f.seek(-1, os.SEEK_END)
            return f.read(1) == b"\n"

    # ---- new boards: from a session ------------------------------------------------------------------------------------
    def new_folder(self) -> Path:
        """An empty folder to copy pictures into; create() makes a board of it. What a crash left behind goes after a day."""
        self.root.mkdir(parents=True, exist_ok=True)
        for e in os.scandir(self.root):
            if e.name.startswith(".new-") and e.is_dir(follow_symlinks=False) and time.time() - e.stat().st_mtime > 86_400:
                shutil.rmtree(e.path, ignore_errors=True)
        p = self.root / f".new-{secrets.token_hex(6)}"
        p.mkdir()
        return p

    def room(self, more: int) -> None:
        self.root.mkdir(parents=True, exist_ok=True)
        used = 0
        for id in self._ids():
            try:
                used += sum(i["bytes"] for i in self._read(id)["items"])
            except (Damaged, OSError):
                pass
        if used + more > STORE_CAP:
            raise Refused(f"The taste store holds {used / 1e9:.1f} GB, which is its limit. The owner has to make room in {self.root.as_posix()}.")
        if shutil.disk_usage(self.root).free - more < SPARE:
            raise Refused("The disk is almost full, so no pictures were copied.")

    def create(self, staged: Path | None, items: list[dict], kind="pictures", replaces="", **about) -> dict:
        """staged: the folder from new_folder() with the items' files in it. replaces: an open board this one takes the place of."""
        if not staged:
            staged = self.new_folder()
        with self.locked():
            old = self._load(replaces, True) if replaces else None
            if old and ((now := self.board(replaces, True))["judged"] or now["done"]):
                raise Refused(f"{replaces} can't be replaced: the owner has judged it meanwhile. Read the answer with taste_answers first.")
            now = self._tick()
            while (self.root / (id := f"t{time.strftime('%y%m%d', time.localtime(now / 1000))}-{secrets.token_hex(3)}")).exists():
                pass
            d = _shape({"id": id, "kind": kind, "made": now, "archived": kind == "import", "items": items, **about}, id)
            for name in ("board.bak.json", "board.json"):
                self._put(staged / name, d)
            _patient(os.rename, staged, self.root / id)
            if old:
                self._save({**old, "archived": True})
            self._put(self.root / "clock.json", {"t": now})
        return self.board(id)

    def archive_old(self) -> int:
        """Done boards that were not touched for 60 days leave the page. They stay on the disk and in the search."""
        n, now = 0, time.time() * 1000
        for b in self.boards():
            if b["done"] and now - b["changed"] > OLD:
                with self.locked():
                    self._save({**self._load(b["id"], True), "archived": True})
                n += 1
        return n

    # ---- looking things up -----------------------------------------------------------------------------------------------
    def judged(self, project="") -> list[tuple[dict, dict, dict]]:
        """(board, item, {verdict, words, when, from}) for everything he said something about, newest first."""
        out = []
        for b in self.boards(project, archived=True):
            for i in b["items"]:
                e = i.get("earlier")
                if e:
                    out.append((b, i, {"verdict": e["verdict"], "words": [e["words"]] if e["words"] else [], "at": 0, "when": e["when"], "from": e["from"]}))
                    continue
                said = [n["words"] for n in i["notes"]] + [m["words"] for m in i["marks"] if m["words"]]
                if i["verdict"] or said or i["marks"]:
                    at = max([i["at"], *(n["t"] for n in i["notes"] + i["marks"])])
                    out.append((b, i, {"verdict": i["verdict"], "words": said, "at": at, "when": "", "from": ""}))
        return sorted(out, key=lambda x: x[2]["at"] or x[0]["made"], reverse=True)

    def search(self, query: str, project="", verdict="") -> list[tuple[float, dict, dict, dict]]:
        """Best first. A word also finds longer and shorter forms of itself (glow, glows, glowing)."""
        want = list(dict.fromkeys(words_of(query)))
        out = []

        def hit(w, have):
            return max((1.0 if h == w else 0.7 if min(len(h), len(w)) >= 3 and (h.startswith(w) or w.startswith(h)) else 0 for h in have), default=0)
        for b, i, s in self.judged(project):
            if verdict and s["verdict"] != verdict:
                continue
            parts = [(3, " ".join(s["words"])), (2, i["label"]), (2, b["title"]), (1, i["about"]), (1, i["facts"]), (1, b["question"]), (1, b["project"]),
                     (1, " ".join(n["words"] for n in b["notes"]))]
            parts = [(k, words_of(t)) for k, t in parts]
            each = [max(k * hit(w, have) for k, have in parts) for w in want]
            if any(each):
                out.append((sum(each) + 4 * sum(x > 0 for x in each) / len(want), b, i, s))
        return sorted(out, key=lambda x: -x[0])

    def similar(self, look: dict, sha256="", project="", floor=0.55, judged=None) -> list[tuple[float, str, dict, dict, dict]]:
        """(likeness 0 to 1, "same file" | "almost the same" | "close" | "some likeness", board, item, what he said), best first."""
        out = []
        for b, i, s in self.judged(project) if judged is None else judged:
            same = bool(sha256) and i["sha256"] == sha256
            v, sure = (1.0, "same file") if same else likeness(look, i["look"])
            if v >= floor:
                out.append((v, sure, b, i, s))
        return sorted(out, key=lambda x: (-x[0], -x[2]["made"]))


def likeness(a: dict, b: dict) -> tuple[float, str]:
    """Two fingerprints from look.py: the edges they share, the colours in the same places, and the proportions."""
    try:
        ea, eb = int(a["edges"], 16), int(b["edges"], 16)
        either = bin(ea | eb).count("1")
        shape = bin(ea & eb).count("1") / either if either else 1.0
        if len(a["colours"]) != len(b["colours"]) or not a["colours"]:
            return 0.0, ""
        colour = max(0.0, 1 - sum(abs(x - y) for x, y in zip(a["colours"], b["colours"])) / len(a["colours"]) / 80)
        ratio = min(a["ratio"], b["ratio"]) / max(a["ratio"], b["ratio"])
    except (KeyError, TypeError, ValueError, ZeroDivisionError):
        return 0.0, ""
    if either < 12:  # hardly any edges in both: only the colours say something
        shape = min(shape, colour) * 0.8
    v = (0.6 * shape + 0.4 * colour) * (1 if ratio > 0.8 else 0.85 if ratio > 0.6 else 0.6)
    return round(v, 3), "almost the same" if v >= 0.85 and shape >= 0.8 else "close" if v >= 0.7 else "some likeness"


# ---- the same without an object, for the store of this Overarch ----------------------------------------------------------
def boards(project="", archived=False) -> list[dict]:
    return Store().boards(project, archived)


def board(id: str) -> dict:
    return Store().board(id)


def picture(id: str, small=False) -> Path:
    return Store().picture(id, small)


def add_verdict(board: str, item: str, verdict: str, words="", marks=(), via="pc", of=()) -> dict:
    return Store().add_verdict(board, item, verdict, words, marks, via, of)


def undo(board: str, via="pc", last=None) -> dict:
    return Store().undo(board, via, last)
