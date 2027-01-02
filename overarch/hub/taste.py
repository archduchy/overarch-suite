'The Taste view:'
from __future__ import annotations

import math
import traceback
from pathlib import Path

from link.safe import Refused
from link.tastekit.store import BOARD, ITEM, KINDS, MOST_WORDS, VERDICTS, Store

SHOWN = 300  # boards in the list
_id = lambda v: type(v) is str and BOARD.fullmatch(v) is not None
_item = lambda v: type(v) is str and ITEM.fullmatch(v) is not None
_words = lambda v: type(v) is str and len(v) <= MOST_WORDS
_part = lambda v: type(v) in (int, float) and math.isfinite(v) and 0 <= v <= 1
_line = lambda v: type(v) is int and 0 < v < 10 ** 9
WORDS = {  # what the page may say, and the form of everything that comes with it
    "state": {}, "boards": {}, "board": {"id": _id},
    "judge": {"id": _id, "item": _item, "verdict": lambda v: type(v) is str and v in ("", *VERDICTS)},
    "say": {"id": _id, "item": lambda v: v == "" or _item(v), "words": _words},
    "mark": {"id": _id, "item": _item, "x": _part, "y": _part, "w": _part, "h": _part, "words": _words},
    "remove": {"id": _id, "n": _line}, "undo": {"id": _id, "n": _line}, "done": {"id": _id},
}
READS = ("state", "boards", "board")


def url(board: str, file: str) -> str:
    return f"media://taste/{board}/{file}" if file else ""


class Taste:
    def __init__(self, root: Path, log=print):
        self.root, self.log, self.store = Path(root), log, Store(root)
        self._open = (-1, 0)  # the store's state, and how many boards waited then

    def allowed(self, args) -> bool:
        if len(args) != 2 or type(args[0]) is not str or type(args[1]) is not dict:
            return False
        form = WORDS.get(args[0])
        return form is not None and form.keys() == args[1].keys() and all(ok(args[1][k]) for k, ok in form.items())

    @staticmethod
    def changes(args) -> bool:
        """These run one after another, as he clicked. Odd arguments: the call itself refuses them."""
        return bool(args) and args[0] in WORDS and args[0] not in READS

    def do(self, word: str, a: dict) -> dict:
        try:
            return {"ok": True, **getattr(self, "_" + word)(**a)}
        except Refused as e:
            return {"ok": False, "text": str(e)}
        except OSError as e:
            self.log(traceback.format_exc())
            return {"ok": False, "text": e.strerror or type(e).__name__}

    # ---- reading ---------------------------------------------------------------------------------------------------------
    def _state(self) -> dict:
        """Asked every few seconds: one small file, and the boards only after a change."""
        rev = self.store.rev()
        if rev != self._open[0]:
            self._open = (rev, sum(not b["done"] for b in self.store.boards()))
        return {"rev": rev, "open": self._open[1]}

    def _boards(self) -> dict:
        rev = self.store.rev()
        return {"rev": rev, "boards": [self._short(b) for b in self.store.boards() if b["kind"] in KINDS][:SHOWN]}

    def _board(self, id) -> dict:
        return {"rev": self.store.rev(), "board": self._full(self._asked(id))}

    def _asked(self, id) -> dict:
        """A board the page shows. Earlier verdicts from another app have no pictures: only a search finds them."""
        b = self.store.board(id)
        if b["kind"] not in KINDS:
            raise Refused("That board only holds earlier verdicts.")
        return b

    @staticmethod
    def _short(b: dict) -> dict:
        said = [n["words"] for n in b["notes"]] + [n["words"] for i in b["items"] for n in i["notes"] + i["marks"] if n["words"]]
        return {**{k: b[k] for k in ("id", "kind", "project", "title", "question", "made", "changed", "judged", "done")}, "count": len(b["items"]),
                "votes": {v: sum(i["verdict"] == v for i in b["items"]) for v in VERDICTS},
                "pictures": [{"small": url(b["id"], i["small"] or ("" if i["film"] or b["kind"] == "sounds" else i["file"])), "verdict": i["verdict"]} for i in b["items"][:4]],
                "said": said[0][:200] if said else "", "find": " ".join([*(i["label"] for i in b["items"]), *said])[:4000]}

    @staticmethod
    def _full(b: dict) -> dict:
        items = [{**{k: i[k] for k in ("id", "label", "about", "film", "sound", "width", "height", "ms", "verdict", "notes", "marks")}, "url": url(b["id"], i["file"]), "small": url(b["id"], i["small"])}
                 for i in b["items"]]
        return {**{k: b[k] for k in ("id", "kind", "project", "title", "question", "made", "judged", "done", "last", "notes")}, "items": items}

    # ---- what he clicks --------------------------------------------------------------------------------------------------
    def _judge(self, id, item, verdict) -> dict:
        """The verdict he wants there to be, "" for none. Asking for the one that is there changes nothing."""
        b = self._asked(id)
        now = next((i["verdict"] for i in b["items"] if i["id"] == item), None)
        if now is None:
            raise Refused(f"Board {id} has no picture {item}.")
        if now == verdict:
            return self._now(b)
        if verdict:
            return self._now(self.store.add_verdict(id, item, verdict))
        every = [e["n"] for e in b["events"] if e["item"] == item and e["verdict"] in VERDICTS]
        return self._now(self.store.add_verdict(id, item, "removed", of=every))

    def _say(self, id, item, words) -> dict:
        return self._now(self.store.add_verdict(id, item, "note", words))

    def _mark(self, id, item, x, y, w, h, words) -> dict:
        return self._now(self.store.add_verdict(id, item, "note", marks=[{"x": x, "y": y, "w": w, "h": h, "words": words}]))

    def _remove(self, id, n) -> dict:
        e = next((e for e in self._asked(id)["events"] if e["n"] == n), None)
        return self._now(self.store.add_verdict(id, e["item"] if e else "", "removed", of=[n]))

    def _undo(self, id, n) -> dict:
        return self._now(self.store.undo(id, last=n))

    def _done(self, id) -> dict:
        b = self._asked(id)
        return self._now(b if b["done"] else self.store.add_verdict(id, "", "done"))

    def _now(self, b: dict) -> dict:
        return {"rev": self.store.rev(), "board": self._full(b)}
