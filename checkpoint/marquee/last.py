"""Which place he opened last from here, per game: data/last.json. A file of its own, never among his entries.
A file that is there but can't be read just now is not empty: nothing is saved over it, and it is tried again at the next save."""
from __future__ import annotations

import json
import os
import threading
import time
from pathlib import Path

from .mine import _put
from .registry import ID


class Last:
    def __init__(self, data: Path, log=lambda t: None):
        self.path, self.log, self.lock = Path(data) / "last.json", log, threading.Lock()
        self.games: dict[str, dict] = {}
        self.unread = not self._open()

    def _open(self) -> bool:
        try:
            for left in range(20, -1, -1):
                try:
                    text = self.path.read_text(encoding="utf-8")
                    break
                except FileNotFoundError:
                    return True
                except UnicodeError:
                    raise
                except OSError:
                    if not left:
                        raise
                    time.sleep(0.05)
            for gid, x in json.loads(text)["games"].items():
                if ID.fullmatch(gid) and type(x) is dict and type(x.get("place")) is int and type(x.get("at")) in (int, float):
                    self.games.setdefault(gid, {"place": x["place"], "at": x["at"]})  # what was opened meanwhile is newer
            return True
        except OSError as e:
            self.log(f"last.json can't be read just now, the start places are offered: {e!r}")
            return False
        except (ValueError, KeyError, TypeError, AttributeError) as e:
            try:
                os.replace(self.path, self.path.with_name("last.json.damaged"))  # kept, and the next save starts a new one
            except OSError as x:
                self.log(f"last.json is damaged and can't be set aside: {x!r}")
                return False
            self.log(f"last.json was damaged and is kept as last.json.damaged: {e!r}")
            return True

    def of(self, gid: str) -> int:
        with self.lock:
            return self.games.get(gid, {}).get("place", 0)

    def when(self, gid: str) -> float:
        """The moment he last opened one of its places from here, 0 when he never did."""
        with self.lock:
            return self.games.get(gid, {}).get("at", 0)

    def _save(self) -> None:
        if self.unread:
            self.unread = not self._open()
            if self.unread:
                return
        try:
            _put(self.path, json.dumps({"games": self.games}, indent=1))
        except OSError as e:
            self.log(f"last.json was not saved: {e!r}")

    def opened(self, gid: str, place: int) -> None:
        with self.lock:
            self.games[gid] = {"place": place, "at": time.time()}
            self._save()

    def tidy(self, places: dict[str, set]) -> None:
        """Forgets places that are no longer listed. `places`: every game's place ids, from a list without a mistake."""
        with self.lock:
            gone = [i for i, x in self.games.items() if x["place"] not in places.get(i, ())]
            for i in gone:
                del self.games[i]
            if gone:
                self._save()
