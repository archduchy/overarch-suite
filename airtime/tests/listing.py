"""Path, size and time of every file in the real content project that this app could touch, to compare before and after.
Run: python -B tests/listing.py <file>          writes the list, or compares when the file already exists"""
import sys
from pathlib import Path

REAL = Path(r"D:\claude\content")


def now():
    out = {}
    for top in ("analytics", "saves/other", "exports", "renders/_thumbs", "tools/dashboard", "tools/posting", "tools/trends", "tools/analytics"):  # not all of tools: 100,000 files
        for p in (REAL / top).rglob("*"):
            if p.is_file():
                s = p.stat()
                out[p.relative_to(REAL).as_posix()] = f"{s.st_size}|{s.st_mtime_ns}"
    return out


f, n = Path(sys.argv[1]), now()
if not f.exists():
    f.write_text("\n".join(f"{k}|{v}" for k, v in sorted(n.items())), encoding="utf-8")
    print(len(n), "files listed")
else:
    old = dict(x.split("|", 1) for x in f.read_text(encoding="utf-8").splitlines())
    print(len(n), "files, new:", sorted(set(n) - set(old)), "gone:", sorted(set(old) - set(n)), "changed:", sorted(k for k in n if k in old and n[k] != old[k]))
