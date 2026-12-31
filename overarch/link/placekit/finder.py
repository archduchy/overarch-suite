"""Looks for a pattern in the kept texts of scripts. As a program of its own (marquee_copies starts it) it reads one JSON request
on stdin and gives one JSON answer; a pattern that never ends is ended with it. Standard library only."""
import json
import re
import sqlite3
import sys
import zlib

SHOWN, CAP = 20, 4_000_000   # lines shown of one script; bytes of one text


def found_in(raw: bytes, find) -> tuple:
    """(how many lines fit, the first of them as (number, text))"""
    n, hits = 0, []
    for i, s in enumerate(raw.decode("utf-8", "replace").replace("\r\n", "\n").split("\n"), 1):
        if find.search(s):
            n += 1
            if len(hits) < SHOWN:
                hits.append((i, s[:400]))
    return n, hits


def main() -> None:
    ask = json.loads(sys.stdin.buffer.read())

    find = re.compile(ask["find"], 0 if ask["case"] else re.I)
    c = sqlite3.connect(ask["db"], timeout=10)
    out = {}
    for sha in ask["shas"]:
        row = c.execute("select z from texts where sha = ?", (sha,)).fetchone()
        if row is None:
            raise SystemExit("The text of a script is missing from the copies, so this can't be answered.")
        if (got := found_in(zlib.decompressobj().decompress(row[0], CAP), find))[0]:
            out[sha] = got
    sys.stdout.write(json.dumps(out))


if __name__ == "__main__":
    main()
