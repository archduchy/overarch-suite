"""Market-research lab: turns the collected web-novel market data into decisions for a writer.

    python -I lab.py title "<title>" [--blurb file] [--tags "a,b"] [--llm]
    python -I lab.py comps "<premise or tags>"
    python -I lab.py gaps
    python -I lab.py benchmark --book <slug>
    python -I lab.py brief [-o file]

Read-only on every data folder. See README.md.
"""
import argparse
import os
import sys
from datetime import date
from pathlib import Path

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))  # -I removes the script folder from sys.path

from labkit import commands as cmds  # noqa: E402
from labkit import loader  # noqa: E402


def main(argv=None) -> int:
    for s in (sys.stdout, sys.stderr):
        try:
            s.reconfigure(encoding="utf-8", errors="replace")
        except (AttributeError, ValueError):
            pass
    ap = argparse.ArgumentParser(prog="lab.py", description="Decisions from the web-novel market data.")
    ap.add_argument("--root", help="project root (default: this lab's repo)")
    ap.add_argument("--snapshot", help="pin a snapshot date (default: newest)")
    ap.add_argument("--type", default="novel", choices=["novel", "fanfic", "all"], help="book type (default novel)")
    sub = ap.add_subparsers(dest="cmd", required=True)

    p = sub.add_parser("title", help="score a title (and blurb) against the winning patterns")
    p.add_argument("title")
    p.add_argument("--blurb", help="file holding the blurb")
    p.add_argument("--tags", help="comma-separated tags, used for the 'resembles' list")
    p.add_argument("--llm", action="store_true", help="also print a ready-to-paste prompt for Claude")

    p = sub.add_parser("comps", help="most similar ranked books")
    p.add_argument("query")
    p.add_argument("--tags")
    p.add_argument("-n", type=int, default=10)

    p = sub.add_parser("gaps", help="under-served niches")
    p.add_argument("-n", type=int, default=15)
    p.add_argument("--min-books", type=int, default=3)
    p.add_argument("--kind", choices=["all", "tag", "pair", "genre"], default="all")

    p = sub.add_parser("benchmark", help="your book vs ranked books of the same age")
    p.add_argument("--book", required=True, help="book slug under books/")
    p.add_argument("--books-dir", help="folder holding the book folders (default: <root>/books)")
    p.add_argument("--day", type=int, help="compare at this many days since launch (default: today)")
    p.add_argument("--launch", help="launch date YYYY-MM-DD if the metrics file has no dates")
    p.add_argument("--views", type=float)
    p.add_argument("--chapters", type=float)
    p.add_argument("--collections", type=float)
    p.add_argument("--rating", type=float)

    p = sub.add_parser("brief", help="one-page 'what to write next'")
    p.add_argument("-o", "--out", help="also write the brief to this file (default folder: out/)")

    a = ap.parse_args(argv)
    root = Path(a.root) if a.root else loader.repo_root()
    market = loader.load_market(root, a.snapshot)
    if not market.books:
        print("No market data found. Warnings:\n  " + "\n  ".join(market.warnings), file=sys.stderr)
        return 2
    t = a.type
    tags = [x.strip() for x in a.tags.split(",")] if getattr(a, "tags", None) else None
    if a.cmd == "title":
        blurb = ""
        if a.blurb:
            try:
                blurb = Path(a.blurb).read_text(encoding="utf-8-sig")
            except OSError as e:
                print(f"cannot read blurb file: {e}", file=sys.stderr)
                return 2
        txt = cmds.cmd_title(market, a.title, blurb, tags, t, a.llm)
    elif a.cmd == "comps":
        txt = cmds.cmd_comps(market, a.query, tags, t, a.n)
    elif a.cmd == "gaps":
        txt = cmds.cmd_gaps(market, t, a.n, a.min_books, a.kind)
    elif a.cmd == "benchmark":
        launch = loader.parse_date(a.launch) if a.launch else None
        txt = cmds.cmd_benchmark(market, Path(a.books_dir) if a.books_dir else root / "books", a.book, t, a.day, date.today(), launch,
                                 {"views": a.views, "chapters": a.chapters, "collections": a.collections,
                                  "rating": a.rating})
    else:
        txt = cmds.cmd_brief(market, root, t)
        if a.out:
            out = Path(a.out)
            out.parent.mkdir(parents=True, exist_ok=True)
            out.write_text(txt, encoding="utf-8")
    print(txt)
    return 0


if __name__ == "__main__":
    sys.exit(main())
