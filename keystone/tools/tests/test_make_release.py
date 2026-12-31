"""The list of files in a shared copy (tools/make_release.py): nothing that the app loads may be missing. Makes no package;
the copy goes to a temp folder. Run: python -m unittest discover -s tools/tests -p test_make_release.py"""
from __future__ import annotations

import contextlib
import io
import json
import os
import pathlib
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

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

    def test_a_book_that_cannot_be_read_stops_the_release(self):
        with tempfile.TemporaryDirectory(prefix="keystone-terms-") as d:
            cards = Path(d) / "books" / "made-up-book" / "canon" / "characters"
            cards.mkdir(parents=True)
            (Path(d) / "books" / "made-up-book" / "book.yaml").write_text("title: Made Up Title\n", encoding="utf-8")
            (cards / "one-person.md").write_text("name: One Person\n", encoding="utf-8")
            with mock.patch.object(make_release, "ROOT", Path(d)):
                self.assertIn("Made Up Title", make_release.private_terms())
                for name in ("book.yaml", "one-person.md"):
                    real = Path.read_text

                    def locked(p, *a, **k):
                        if p.name == name:
                            raise PermissionError(13, "locked")
                        return real(p, *a, **k)
                    with mock.patch.object(Path, "read_text", locked), self.assertRaises(PermissionError):
                        make_release.private_terms()

    def book(self, d, cards):
        """A made-up book in `d`; `cards`: {file name: text}. -> its characters folder."""
        root = Path(d) / "books" / "made-up-book"
        (root / "canon" / "characters").mkdir(parents=True)
        (root / "book.yaml").write_text("title: Made Up Title\n", encoding="utf-8")
        for name, text in cards.items():
            (root / "canon" / "characters" / name).write_text(text, encoding="utf-8")
        return root / "canon" / "characters"

    def found(self, d, text, allow=(), rel="tools/some.py"):
        """What the scan says about a staged file with `text`."""
        with tempfile.TemporaryDirectory(prefix="keystone-scan-") as s:
            f = Path(s) / rel
            f.parent.mkdir(parents=True)
            f.write_bytes(text if isinstance(text, bytes) else text.encode("utf-8"))
            with mock.patch.object(make_release, "ROOT", Path(d)), contextlib.redirect_stderr(io.StringIO()) as err:
                hits = make_release.scan(Path(s), *([allow] if allow else []))
            return "\n".join(hits), err.getvalue()

    CARDS = {"quill.md": "---\nid: quill\nname: Quill\naliases: [the tin man, Zed]\n---\nText.\n",
             "ann-oak.md": "---\nid: ann-oak\nname: \"Ann Oak\"\n---\n"}

    def test_a_folder_of_characters_that_cannot_be_read_stops_the_release(self):
        with tempfile.TemporaryDirectory(prefix="keystone-terms-") as d:
            self.book(d, self.CARDS)
            for name in ("characters", "made-up-book", "books"):
                real = os.scandir

                def locked(p="."):
                    if Path(p).name == name:
                        raise PermissionError(13, "locked")
                    return real(p)
                with self.subTest(name), mock.patch.object(make_release, "ROOT", Path(d)), mock.patch("os.scandir", locked), \
                        mock.patch.object(pathlib._NormalAccessor, "scandir", staticmethod(locked)), self.assertRaises(PermissionError):
                    make_release.private_terms()

    def test_a_card_whose_names_cannot_be_read_stops_the_release(self):
        for text in ("---\nname: Quill\naliases: [Zed\n---\n", "---\nname: Quill\naliases: [Zed]\n", "name: Quill\naliases: [Zed]\n"):
            with self.subTest(text), tempfile.TemporaryDirectory(prefix="keystone-terms-") as d:
                self.book(d, {"quill.md": text})
                with mock.patch.object(make_release, "ROOT", Path(d)), \
                        self.assertRaises(make_release.BookError):
                    make_release.private_terms()

    def test_short_and_single_names_and_aliases_stop_the_release_until_allowed(self):
        with tempfile.TemporaryDirectory(prefix="keystone-terms-") as d:
            self.book(d, self.CARDS)
            for text, name in (("# like Quill does", "quill"), ("ZED = 1", "zed"), ("x_zed_y", "zed"), ("the tin\nman", "the tin man")):
                with self.subTest(text):
                    hits, _ = self.found(d, text)
                    self.assertIn(f'--allow "{name}"', hits)
                    self.assertIn("tools/some.py:1", hits)
                    hits, said = self.found(d, text, allow=[name.upper()])
                    self.assertEqual(hits, "")
                    self.assertIn(f"allowed by hand: [{name}], 1 times", said)
            self.assertEqual(self.found(d, "quilled, zedoary, tin man")[0], "")
            self.assertIn("quill.py (its name)", self.found(d, "", rel="tools/quill.py")[0])
            self.assertIn('--allow "zed"', self.found(d, "the tin man Zed", allow=["the tin man"])[0])

    def test_a_full_name_or_title_cannot_be_allowed(self):
        with tempfile.TemporaryDirectory(prefix="keystone-terms-") as d:
            self.book(d, self.CARDS)
            for text in ("Ann Oak", "ann_oak", "ann-oak-2", "Ann\nOak", "Made up title", "made-up-book"):
                with self.subTest(text):
                    self.assertIn("tools/some.py:1: [", self.found(d, text, allow=[text])[0])
            demo = "tools/tests/fixtures/demo/a.md"
            self.assertIn('--allow "ann oak"', self.found(d, "Ann Oak", rel=demo)[0])
            self.assertEqual(self.found(d, "Ann Oak", rel=demo, allow=["ann oak"])[0], "")

    def test_a_file_that_cannot_be_searched_is_named(self):
        with tempfile.TemporaryDirectory(prefix="keystone-terms-") as d:
            self.book(d, self.CARDS)
            self.assertIn("not saved as UTF-8", self.found(d, b"\xff\xfeQ\0")[0])
            self.assertIn("not searched", self.found(d, "Quill", rel="tools/notes.rtf")[0])
            self.assertIn("a@b.org", self.found(d, "x@example.com a@b.org")[0])

    def test_the_real_copy_of_the_code_passes_without_books(self):
        with tempfile.TemporaryDirectory(prefix="keystone-list-") as d, tempfile.TemporaryDirectory() as none:
            make_release.stage(Path(d))
            with mock.patch.object(make_release, "ROOT", Path(none)):
                self.assertEqual(make_release.scan(Path(d)), [])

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
