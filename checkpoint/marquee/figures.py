"""Player numbers the Roblox toolkit has stored on this PC (its analytics database), read-only and never fetched anew."""
from __future__ import annotations

import sqlite3
from pathlib import Path

NAMES = {"playing": "Players online when stored", "visits_total": "Visits in total", "favorites_total": "Favorites",
         "up_votes": "Likes", "down_votes": "Dislikes"}


def read(path: Path | None) -> dict:
    """{universe id: {universe, date, rows: [(label, number)]}}, the newest day of each; {} when there is none.
    Never by the toolkit's own name for a game: a name can be anybody's, the universe id can't."""
    if not path or not path.is_file():
        return {}
    out = {}
    db = sqlite3.connect(path.resolve().as_uri() + "?mode=ro", uri=True, timeout=2)
    try:
        games = db.execute("select game, universe_id from games").fetchall()
        for game, universe in games:
            rows = db.execute("select date, metric, value from daily where game=? and dim='' and "
                              "date=(select max(date) from daily where game=?)", (game, game)).fetchall()
            got = {m: v for _, m, v in rows if m in NAMES and isinstance(v, (int, float))}
            if got:
                out[str(universe)] = {"universe": str(universe), "date": str(rows[0][0])[:10],
                                      "rows": [[NAMES[m], int(got[m])] for m in NAMES if m in got]}
    finally:
        db.close()
    return out
