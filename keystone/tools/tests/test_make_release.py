"""The list of files in a shared copy (tools/make_release.py): nothing that the app loads may be missing. Makes no package;
the copy goes to a temp folder. Run: python -m unittest discover -s tools/tests -p test_make_release.py"""
from __future__ import annotations

import json
import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

import _log_guard  # noqa: F401  (app.log of the tests goes to a temp file)

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "tools"))
try:
    import make_release  # noqa: E402
except ModuleNotFoundError:          # the public copy of the code comes without the release script
    raise unittest.SkipTest("tools/make_release.py is not in this copy") from None

# Runs inside the copy: loads every module, the page and the word list, and notes each file it took from the real app folder.
TRY = r"""
import importlib, json, os, pkgutil, sys
real, seen = os.path.normcase(sys.argv[1]) + os.sep, []
def hook(event, args):
    if event == "open" and isinstance(args[0], str) and os.path.normcase(os.path.abspath(args[0])).startswith(real):
        seen.append(args[0])
sys.addaudithook(hook)
sys.path.insert(0, os.path.join(os.getcwd(), "tools"))
import novelkit, novelkit.features as features
names = ["novelkit." + m.name for m in pkgutil.iter_modules(novelkit.__path__)]
names += ["novelkit.features." + m.name for m in pkgutil.iter_modules(features.__path__)]
for n in names:
    importlib.import_module(n)
from pathlib import Path
from novelkit import app, spelling
words = spelling.Spelling(Path(spelling.__file__).with_name("words"))
print(json.dumps({"modules": len(names), "from": spelling.__file__, "icon": app.ICON.is_file(), "demo": app.DEMO.is_dir(),
                  "right": words.right("receive"), "wrong": words.right("recieve"), "outside": seen}))
"""


class ReleaseListTests(unittest.TestCase):
    def test_every_file_of_the_app_is_listed(self):
        have = {p.relative_to(ROOT).as_posix() for p in (ROOT / "tools" / "novelkit").rglob("*")
                if p.is_file() and not any(x == "__pycache__" or x.startswith(".") for x in p.relative_to(ROOT).parts)}
        self.assertGreater(len(have), 100)
        self.assertEqual(sorted(have - make_release.listed()), [], "the app has files that a shared copy would lack")

    def test_lock_files_are_never_listed(self):
        lock = make_release.ROOT / "tools" / "tests" / "fixtures" / "demo" / "canon" / "zz-test.lock"
        lock.write_text("")
        try:
            self.assertEqual([r for r in make_release.listed() if r.endswith(".lock")], [])
        finally:
            lock.unlink()

    def test_the_copy_works_by_itself(self):
        with tempfile.TemporaryDirectory(prefix="keystone-list-") as d:
            make_release.stage(Path(d))
            r = subprocess.run([sys.executable, "-B", "-c", TRY, str(ROOT)], cwd=d, capture_output=True, text=True, encoding="utf-8",
                               env={**os.environ, "NOVELKIT_LOG": str(Path(d) / "app.log"), "PYTHONPATH": ""})
            self.assertEqual(r.returncode, 0, r.stderr[-2000:])
            got = json.loads(r.stdout.strip().splitlines()[-1])
            self.assertTrue(Path(got["from"]).resolve().is_relative_to(Path(d).resolve()), got["from"])
            self.assertGreater(got["modules"], 40)
            self.assertEqual((got["icon"], got["demo"], got["right"], got["wrong"]), (True, True, True, False))
            self.assertEqual(got["outside"], [], "the copy read files of the real app folder")


if __name__ == "__main__":
    unittest.main()
