"""Reads the texts out of a game's files as a program of its own, with a time and a memory limit: a place can have any size, and
nothing can stop a search inside the link's own program. One JSON request on stdin, one JSON answer on stdout. Standard library only."""
import json
import os
import sys
from pathlib import Path

sys.path.append(os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))))
from link.desk import textread as tr  # noqa: E402
from link.safe import Refused  # noqa: E402


def main() -> None:
    a = json.loads(sys.stdin.buffer.read().decode("utf-8"))
    found, problems = tr.Found(), []
    for p in map(Path, a["files"]):
        try:
            tr.read(p, found, a["everything"], a["scripts"], tuple(a["screen"]))
        except Refused as e:
            problems.append(f"{p.name}: {e}" if len(a["files"]) > 1 else str(e))
    said = {"rows": found.rows, "left": found.left, "notes": found.notes, "sources": sorted(found.sources), "problems": problems}
    sys.stdout.buffer.write(json.dumps(said, ensure_ascii=True).encode("ascii"))


if __name__ == "__main__":
    main()
