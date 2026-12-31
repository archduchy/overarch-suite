"""The whole unit suite, one process per test file, a few at a time, at low priority so other work keeps running.
    python tools/tests/run_all.py [--jobs 4] [pattern ...]     e.g.  run_all.py test_feat_core test_motion
Same tests as `python -m unittest discover -s tools/tests`, about four times faster. Exit code 1 when a file fails."""
from __future__ import annotations

import re
import subprocess
import sys
import time
import unittest
from concurrent.futures import ThreadPoolExecutor, as_completed
from pathlib import Path

HERE = Path(__file__).resolve().parent
ALONE = ("test_app_perf", "test_feat_canon")      # they measure time, so they run by themselves at the end
# the slowest files, cut into this many processes; every part works out the same cut, so together they run every test once
# (not test_feat_safety: its tests look for temp folders left behind, so two parts would see each other's)
PARTS = {"test_feat_bookops": 4, "test_feat_publishing": 2}


def tests_of(name: str, part: int = 0, parts: int = 1) -> tuple[unittest.TestSuite, int]:
    """One part of a file's tests and the number of all its tests. A class with a setUpClass of its own stays whole."""
    def flat(s):
        for x in s:
            yield from flat(x) if isinstance(x, unittest.TestSuite) else (x,)
    every = list(flat(unittest.TestLoader().discover(str(HERE), name + ".py")))
    units: dict = {}
    for i, x in enumerate(every):
        own = "setUpClass" in {k for c in type(x).__mro__ if c is not unittest.TestCase and c is not object for k in vars(c)}
        units.setdefault(type(x) if own else i, []).append(x)
    mine = [x for i, u in enumerate(units.values()) if i % parts == part for x in u]
    return unittest.TestSuite(mine), len(every)


def run(name: str, part: int = 0, parts: int = 1) -> tuple[str, int, int, float, str]:
    t = time.time()
    flags = getattr(subprocess, "BELOW_NORMAL_PRIORITY_CLASS", 0)
    cmd = ([str(HERE / "run_all.py"), "--part", name, str(part), str(parts)] if parts > 1 else
           ["-m", "unittest", "discover", "-s", str(HERE), "-p", name + ".py"])
    p = subprocess.run([sys.executable, *cmd],
                       cwd=HERE.parent.parent, capture_output=True, text=True, encoding="utf-8", errors="replace",
                       creationflags=flags)
    m = re.search(r"Ran (\d+) test", p.stderr)
    if parts > 1:
        name = f"{name} {part + 1}/{parts}"
    return name, p.returncode, int(m.group(1)) if m else 0, time.time() - t, p.stderr


def show(r):
    """One line per file as it ends, so a slow or stuck file is visible while the rest runs."""
    print(f"  {'ok    ' if r[1] == 0 and r[2] else 'FAILED'} {r[0]:<26} {r[2]:>4} tests {r[3]:>5.0f} s", flush=True)
    return r


def main(argv: list[str]) -> int:
    for out in (sys.stdout, sys.stderr):      # a failed test may print characters the console has no sign for
        out.reconfigure(errors="backslashreplace")
    if argv[:1] == ["--part"]:      # a child process: one part of one file
        suite, _ = tests_of(argv[1], int(argv[2]), int(argv[3]))
        return 0 if unittest.TextTestRunner().run(suite).wasSuccessful() else 1
    jobs, pats = 4, []
    it = iter(argv)
    for a in it:
        if a == "--jobs":
            jobs = max(1, int(next(it)))
        else:
            pats.append(a.removesuffix(".py"))
    files = sorted(HERE.glob("test_*.py"), key=lambda p: -p.stat().st_size)
    names = [p.stem for p in files if not pats or any(x in p.stem for x in pats)]
    if not names:
        print("no test file matches", " ".join(pats))
        return 1
    start, total, bad = time.time(), 0, []
    together, alone = [n for n in names if n not in ALONE], [n for n in names if n in ALONE]
    with ThreadPoolExecutor(jobs) as ex:
        results = [show(f.result()) for f in as_completed(
            [ex.submit(run, n, k, PARTS.get(n, 1)) for n in sorted(together, key=lambda n: n not in PARTS)
             for k in range(PARTS.get(n, 1))])]
    results += [show(run(n)) for n in alone]
    for name, code, n, secs, err in results:
        total += n
        if code or not n:
            bad.append(name)
            print(f"FAILED {name} ({n} tests, {secs:.0f} s)\n{err[-6000:]}")
    slow = ", ".join(f"{r[0]} {r[3]:.0f}s" for r in sorted(results, key=lambda r: -r[3])[:3])
    print(f"{total} tests in {len(names)} files, {time.time() - start:.0f} s; slowest: {slow}")
    print("FAILED: " + ", ".join(bad) if bad else "OK")
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
