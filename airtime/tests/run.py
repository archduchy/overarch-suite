"""All tests without a window, in parts side by side. Run: python -B tests/run.py"""
import re
import subprocess
import sys
import time
import unittest
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
sys.dont_write_bytecode = True
sys.stdout.reconfigure(errors="replace")  # a failure must be readable whatever signs it holds
import test_core  # noqa: E402
import test_page  # noqa: E402


def halves(name, file="core", home=test_core, n=2):
    """The tests of one class in two or more parts, read from the class itself so that a new test is never left out."""
    names = [f"{name}.{t}" for t in unittest.defaultTestLoader.getTestCaseNames(getattr(home, name))]
    return [[file, *names[i::n]] for i in range(n)]


# the longest first, so that none is left running alone at the end
PARTS = [*halves("Drafts", "page", test_page, 3), *halves("Second"), *halves("Truth"), ["core", "Deciding"], ["core", "Dragging"], ["more"], ["core", "Saving"], ["core", "Reading.test_missing_sources"],
         ["core", "Reading.test_damaged_sources"],
         ["core", "Ahead", "Late", "Lock", "Window", "ZLast", "Reading.test_all_there_and_nothing_written", "Reading.test_no_project_at_all"]]
AT_ONCE = 6  # every part starts helper programs of its own


def one(p):
    t0 = time.time()
    r = subprocess.run([sys.executable, "-B", str(HERE / f"test_{p[0]}.py"), *p[1:]], stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
                       text=True, encoding="utf-8", errors="replace", creationflags=0x08000000)
    return r, time.time() - t0


t, bad = time.time(), 0
with ThreadPoolExecutor(AT_ONCE) as pool:
    for p, (r, took) in zip(PARTS, pool.map(one, PARTS)):
        ran = re.search(r"Ran (\d+) test", r.stdout)
        ok = r.returncode == 0 and ran and int(ran[1]) > 0
        bad += not ok
        print(("ok    " if ok else "FAIL  ") + f"{took:4.0f} s  {ran[1] if ran else 0:>2} tests  " + " ".join(p))
        print("".join(x + "\n" for x in re.findall(r"left behind, a file in it is still held: .*", r.stdout)), end="")
        if not ok:
            print(r.stdout[-3000:])
print(f"{time.time() - t:.0f} s, " + (f"{bad} parts failed" if bad else "all ok"))
sys.exit(bool(bad))
