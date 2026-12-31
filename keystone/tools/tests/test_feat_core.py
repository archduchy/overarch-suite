"""W0 groundwork: features registry and dispatch, store (atomic, stale refusal, containment), history (versions, diff,
undoable restore, daily backup), settings, the Api bridge, the page module loader and the static page."""
from __future__ import annotations

import contextlib
import io
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import threading
import time
import unittest
import zipfile
from pathlib import Path
from unittest import mock

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent))
sys.path.insert(0, str(HERE))
import _log_guard  # noqa: E402,F401  (this run's app.log is a temp file)

from novelkit import app, features, fsig, viewer  # noqa: E402
from novelkit.book import Book  # noqa: E402
from novelkit.features import beta, history, settings, store  # noqa: E402

NODE = shutil.which("node")


class TempStores(unittest.TestCase):
    """Each test gets its own appdata, backups and books folders, and a temp copy of the demo book."""

    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp(prefix="feat-core-"))
        self.books = self.tmp / "books"
        self.books.mkdir()
        shutil.copytree(app.DEMO, self.books / "demo-copy", ignore=shutil.ignore_patterns(".cache", "briefs", "bible.html"))
        self.book = self.books / "demo-copy"
        self.old = store.configure(appdata=self.tmp / "appdata", backups=self.tmp / "backups", books=self.books)
        self.patch = mock.patch.object(app, "list_books", return_value=[self.book])
        self.patch.start()
        self.api = app.Api(dry_scrape=True)

    def tearDown(self):
        self.patch.stop()
        store.configure(**self.old)
        shutil.rmtree(self.tmp, ignore_errors=True)


class RegistryTests(TempStores):
    def test_unknown_action_bad_args_and_exceptions_become_errors(self):
        self.assertIn("unknown action", self.api.x("no.such", {})["error"])
        self.assertIn("bad arguments", self.api.x("history.versions", {"nope": 1})["error"])
        self.assertIn("args must be an object", self.api.x("settings.get", [1, 2])["error"])

        @features.action("test.boom")
        def boom(ctx):
            raise RuntimeError("kaboom")

        @features.action("test.echo")
        def echo(ctx, value=None):
            return {"value": value, "dry": ctx.dry, "root": str(ctx.root)}
        try:
            with mock.patch.object(app, "_log"):
                self.assertEqual(self.api.x("test.boom")["error"], "Kaboom.")
            out = self.api.x("test.echo", {"value": [1, "a"]})
            self.assertEqual(out["value"], [1, "a"])
            self.assertTrue(out["dry"])
            self.assertEqual(Path(out["root"]), app.ROOT)
            self.assertIsNone(self.api.x("test.echo", None)["value"])
        finally:
            features.ACTIONS.pop("test.boom", None)
            features.ACTIONS.pop("test.echo", None)

    def test_messages_are_plain_sentences_without_the_error_type(self):  # click-through item 3
        um = features.user_message
        self.assertEqual(um(ValueError("not a picture")), "Not a picture.")
        self.assertEqual(um(ValueError("ValueError: nested prefix")), "Nested prefix.")
        self.assertEqual(um(PermissionError(13, "Access is denied", "C:/x")), "Access is denied: C:/x.")
        self.assertIn("unexpected error", um(ZeroDivisionError("division by zero")))
        self.assertNotIn("ZeroDivisionError", um(ZeroDivisionError("division by zero")))

        @features.action("test.badpic")
        def badpic(ctx):
            raise ValueError("That file is not a picture")
        try:
            with mock.patch.object(app, "_log"):
                self.assertEqual(self.api.x("test.badpic")["error"], "That file is not a picture.")
        finally:
            features.ACTIONS.pop("test.badpic", None)
        import re as _re
        here = Path(features.__file__).parent
        for f in [*here.glob("*.py"), here.parent / "app.py", here.parent / "viewer.py"]:
            for i, line in enumerate(f.read_text(encoding="utf-8").splitlines(), 1):
                if _re.search(r'__name__\}: \{exc\}', line) and "IMPORT_ERRORS" not in line and "selftest" not in f.name \
                        and '"why"' not in line and "nc_top_ok" not in line:
                    self.fail(f"{f.name}:{i} shows the error type to the user")

    def test_view_hooks_never_bind_straight_to_an_element_that_may_be_missing(self):  # click-through item 1
        import re as _re
        page = Path(features.__file__).parent.parent / "page"
        for f in sorted(page.glob("*.js")):
            if f.name.startswith("55-"):
                continue
            for i, line in enumerate(f.read_text(encoding="utf-8").splitlines(), 1):
                m = _re.search(r'\broot\.querySelector\(("[^"]*"|`[^`]*`)\)\.(on[a-z]+=|addEventListener\()', line)
                self.assertIsNone(m, f"{f.name}:{i} binds to {m and m.group(1)} without OA.q (throws on an empty book)")

    def test_scraped_numbers_are_numbers_or_none(self):  # unescaped scraped numbers
        from novelkit.features import market
        from novelkit import ownstats
        self.assertEqual([market._webnum(v) for v in (3, 2.5, "1,234", "<b>9</b>", None, True, float("nan"))],
                         [3, 2.5, 1234, None, None, None, None])
        self.assertIsNone(ownstats._num("views", ["<img>"]))
        self.assertEqual(ownstats._num("rating", "4.5"), 4.5)
        js = (Path(features.__file__).parent.parent / "page" / "70-market.js").read_text(encoding="utf-8")
        import re as _re
        self.assertEqual(_re.findall(r'\$\{[a-z]{1,2}\.(?:chapters|rating|rank|rows|books|total|views|followers[a-z_]*|on_boards|best_rank|readings|season|rpb|heat|score|sample|age_days)(?:\?\?"-")?\}', js), [])
        self.assertEqual(_re.findall(r'"\+[a-z]{1,2}\.(?:chapters|rating)\+"', js), [])

    def test_ctx_book_validates_and_returns_the_memoised_objects(self):
        ctx = features.Ctx(self.api)
        b = ctx.book(str(self.book))
        self.assertIs(b, ctx.book(str(self.book)))  # memoised while nothing changes
        self.assertIs(ctx.story(str(self.book)), self.api._entry(str(self.book))["story"])
        self.assertIsInstance(ctx.issues(str(self.book)), list)
        with self.assertRaises(Exception):
            ctx.book(str(HERE))

    def test_a_module_that_fails_to_import_is_reported_not_fatal(self):
        pkg = Path(features.__file__).parent
        bad = pkg / "zz_selftest_broken.py"
        bad.write_text("raise ImportError('broken on purpose')\n", encoding="utf-8")
        try:
            with mock.patch.object(features, "_LOADED", False), mock.patch.object(features, "IMPORT_ERRORS", []):
                errs = features.load_all()
                self.assertTrue(any(e["module"] == "zz_selftest_broken" for e in errs))
                self.assertIn("settings.get", features.ACTIONS)
                out = features.dispatch(self.api, "settings.errors", {})
                self.assertTrue(any("broken on purpose" in e["error"] for e in out["errors"]))
        finally:
            bad.unlink()
            sys.modules.pop("novelkit.features.zz_selftest_broken", None)

    def test_the_market_lab_loads_while_another_action_loads_typing(self):
        """The first to need `typing` may be the PDF library, in one thread, while another makes the lab's dataclasses."""
        code = """
import importlib.machinery, sys, threading, time
from pathlib import Path
root = Path(sys.argv[1])
sys.path[:0] = [str(root / "tools"), str(root / "research" / "lab")]
from novelkit import features
class Slow:
    def find_spec(self, name, path=None, target=None):
        if name == "typing":
            spec = importlib.machinery.PathFinder.find_spec(name, path)
            real = spec.loader.exec_module
            spec.loader.exec_module = lambda mod: (time.sleep(1), real(mod))
            return spec
sys.meta_path.insert(0, Slow())
features.load_all()
t = threading.Thread(target=__import__, args=("typing",))
t.start()
while "typing" not in sys.modules:
    time.sleep(0.01)
from labkit.gaps import find_gaps
t.join()
print("loaded")
"""
        r = subprocess.run([sys.executable, "-c", code, str(app.ROOT)], capture_output=True, text=True, timeout=60)
        self.assertEqual((r.stdout.strip(), r.stderr), ("loaded", ""))

    def test_tree_sig_ignores_the_app_folder(self):
        before = app._tree_sig(self.book)
        store.write(store.book_file(Book(self.book), "notes"), {"notes": [1]})
        self.assertEqual(app._tree_sig(self.book), before)
        (self.book / "chapters" / "0001.md").write_text("changed", encoding="utf-8")
        self.assertNotEqual(app._tree_sig(self.book), before)


class StoreTests(TempStores):
    def test_a_file_that_cannot_be_read_is_logged(self):
        p = store.global_file("watchlist")
        store.write(p, {"a": 1})
        with mock.patch.object(store, "_parse", side_effect=OSError(5, "device error")), mock.patch.object(store, "_note") as note:
            self.assertEqual(store.read(p, {}), {})
        self.assertIn("could not be read", note.call_args[0][0])

    def test_a_note_that_fails_is_not_swallowed(self):
        with mock.patch("novelkit.features._log", side_effect=RuntimeError("log")), self.assertRaises(RuntimeError):
            store._note("x")

    def test_a_log_that_cannot_be_written_goes_to_stderr(self):
        err = io.StringIO()
        with mock.patch.object(app, "LOG", self.tmp / "no" / "such" / "folder" / "app.log"), contextlib.redirect_stderr(err):
            app._log("the reason")
        self.assertIn("the reason", err.getvalue())

    def test_paths_and_containment(self):
        p = store.book_file(Book(self.book), "notes")
        self.assertEqual(p, (self.book / "app" / "notes.json").resolve())
        self.assertEqual(store.global_file("settings.json"), (self.tmp / "appdata" / "settings.json").resolve())
        for bad in ("../x", "a/b", "", ".hidden", "a..b"):
            with self.assertRaises(ValueError):
                store.global_file(bad)
        with self.assertRaises(store.OutsideProject):
            store.check(Path(tempfile.gettempdir()) / "elsewhere-feat-core.json")
        with self.assertRaises(store.OutsideProject):
            store.write(self.tmp.parent / "escape.json", {})

    def test_read_write_atomic_and_bad_json(self):
        p = store.global_file("watchlist")
        self.assertEqual(store.read(p, {"d": 1}), {"d": 1})
        store.write(p, {"a": ["é", 1]})
        self.assertEqual(store.read(p), {"a": ["é", 1]})
        p.write_text("{not json", encoding="utf-8")
        self.assertEqual(store.read(p, []), [])
        self.assertEqual([f.name for f in p.parent.iterdir() if f.name.endswith(".tmp")], [])

    def test_write_bytes_is_atomic_contained_and_bytes_only(self):
        p = self.book / "app" / "media" / "pic.png"
        self.assertEqual(store.write_bytes(p, b"\x89PNG one"), p.resolve())
        store.write_bytes(p, bytearray(b"two"))
        self.assertEqual(p.read_bytes(), b"two")
        self.assertEqual([f.name for f in p.parent.iterdir() if f.name.endswith(".tmp")], [])
        with self.assertRaises(TypeError):
            store.write_bytes(p, "text is not bytes")
        with self.assertRaises(store.OutsideProject):
            store.write_bytes(Path(tempfile.gettempdir()) / "elsewhere-feat-core.bin", b"x")

    def test_concurrent_updates_lose_nothing(self):
        p = store.global_file("counter")

        def bump():
            for _ in range(25):
                store.update(p, lambda c: (c or 0) + 1, 0)
        ts = [threading.Thread(target=bump) for _ in range(4)]
        for t in ts:
            t.start()
        for t in ts:
            t.join()
        self.assertEqual(store.read(p), 100)

    def test_safe_write_refuses_stale_and_keeps_history(self):
        f = self.book / "chapters" / "0001.md"
        old = f.read_text(encoding="utf-8")
        st = store.stamp(f)
        out = store.safe_write(f, "new text\n", st)
        self.assertTrue(out["ok"])
        self.assertEqual(f.read_text(encoding="utf-8"), "new text\n")
        self.assertEqual(history.read(f, out["version"]), old)
        with self.assertRaises(store.Stale):  # the old stamp is stale now
            store.safe_write(f, "other\n", st)
        self.assertEqual(f.read_text(encoding="utf-8"), "new text\n")
        self.assertEqual(store.safe_write(f, "new text\n", out["stamp"]).get("unchanged"), True)
        new = self.book / "chapters" / "0099.md"
        with self.assertRaises(store.Stale):
            store.safe_write(f, "x", "")  # "" = must not exist yet
        self.assertIsNone(store.safe_write(new, "fresh", "")["version"])
        self.assertEqual(new.read_text(encoding="utf-8"), "fresh")
        with self.assertRaises(store.OutsideProject):
            store.safe_write(self.tmp.parent / "outside.md", "x")


# a second program: adds entries to one list through store.update, the way the app and a session's link do
_OTHER = """
import os, sys, time
from pathlib import Path
sys.path.insert(0, sys.argv[1])
from novelkit.features import store
mode, path, who, go = sys.argv[2], Path(sys.argv[3]), sys.argv[4], Path(sys.argv[5])
store.allow_root(path.parent.parent)

def add(cur):
    if mode == "die":
        os._exit(3)                      # ends while it holds the lock
    if mode == "hold":
        go.write_text("held")
        time.sleep(30)
    time.sleep(0.002)                    # between the read and the write: where the other program's entry got lost
    return {"items": cur.get("items", []) + [who]}

if mode == "add":
    (go.parent / ("ready-" + who)).write_text("")
    while not go.exists():
        time.sleep(0.002)
    for i in range(int(sys.argv[6])):
        store.update(path, lambda cur, i=i: time.sleep(0.002) or {"items": cur.get("items", []) + [who + str(i)]}, {})
else:
    store.update(path, add, {})
"""


@unittest.skipUnless(os.name == "nt", "the lock between programs is Windows'")
class LockBetweenProgramsTests(TempStores):
    def setUp(self):
        super().setUp()
        self.file = store.book_file(self.book, "findings")
        store._NO_WAIT.clear()

    def other(self, mode, who="x", go=None, *more):
        go = go or self.tmp / "go"
        p = subprocess.Popen([sys.executable, "-B", "-c", _OTHER, str(HERE.parent), mode, str(self.file), who, str(go), *more],
                             stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
        self.addCleanup(lambda: (p.poll() is None and p.kill(), p.communicate()))
        return p

    def until(self, what, seconds=20.0):
        end = time.time() + seconds
        while not what():
            self.assertLess(time.time(), end, "the other program did not get there")
            time.sleep(0.005)

    def add(self, word):
        return store.update(self.file, lambda cur: {"items": cur.get("items", []) + [word]}, {})

    def test_two_programs_adding_at_once_lose_nothing(self):
        go, n = self.tmp / "go", 150
        kids = [self.other("add", who, go, str(n)) for who in ("a", "b")]
        self.until(lambda: all((self.tmp / f"ready-{w}").exists() for w in "ab"))
        go.write_text("")
        for p in kids:
            _, err = p.communicate(timeout=90)
            self.assertEqual(p.returncode, 0, err)
        got = store.read(self.file, {})["items"]
        self.assertEqual(sorted(got), sorted(w + str(i) for w in "ab" for i in range(n)))

    def test_a_program_that_crashes_leaves_no_stuck_lock(self):
        self.add("one")
        self.assertEqual(self.other("die").wait(30), 3)
        t = time.monotonic()
        self.assertEqual(self.add("two")["items"], ["one", "two"])
        self.assertLess(time.monotonic() - t, 1.0)

    def test_a_lock_that_is_never_given_back_delays_once_and_loses_no_save(self):
        held = self.tmp / "held"
        self.other("hold", go=held)
        self.until(held.exists)
        notes = []
        with mock.patch.object(store, "LOCK_WAIT", 0.5), mock.patch.object(store, "_note", notes.append):
            t = time.monotonic()
            self.add("one")
            first = time.monotonic() - t
            threads = [threading.Thread(target=self.add, args=(f"t{i}",)) for i in range(8)]
            t = time.monotonic()
            for th in threads:
                th.start()
            for th in threads:
                th.join(20)
            rest = time.monotonic() - t
        self.assertGreaterEqual(first, 0.5)
        self.assertLess(rest, 2.0, "threads waited for the lock again, one behind the other")
        self.assertEqual(len(store.read(self.file, {})["items"]), 9)
        self.assertEqual(len(notes), 9)
        self.assertIn("saved without it", notes[0])

    def test_lock_files_stay_out_of_backups_watchers_and_copies(self):
        self.add("one")
        lock = self.file.with_suffix(".lock")
        self.assertTrue(lock.is_file())
        sigs = lambda: (app._tree_sig(self.book), fsig.tree(self.book))
        with_lock = sigs()
        lock.unlink()
        without = sigs()
        self.assertEqual(with_lock[0], without[0])
        self.assertEqual(with_lock[1], without[1])
        self.add("two")
        (self.book / "canon" / "x.lock").write_text("")
        store.update(store.global_file("settings"), lambda c: c, {})
        with zipfile.ZipFile(history.backup(force=True)["made"]) as z:
            self.assertIn("books/demo-copy/app/findings.json", z.namelist())
            self.assertEqual([n for n in z.namelist() if n.endswith(".lock")], [])
        self.assertEqual([r for _, r in history.walk(self.book) if r.endswith(".lock")], [])
        self.assertEqual([r for _, r in history._snap_files(self.book) if r.endswith(".lock")], [])
        dst = self.tmp / "beta" / "books"
        beta.mirror(self.books, dst, self.tmp / "beta")
        self.assertTrue((dst / "demo-copy" / "app" / "findings.json").is_file())
        self.assertEqual(list(dst.rglob("*.lock")), [])


class ReadDuringSaveTests(TempStores):
    """Windows refuses a read in the moment a save replaces the file; that must never look like an empty file."""

    def test_a_refused_read_is_tried_again(self):
        p = store.global_file("busy")
        store.write(p, {"a": 1})
        real, left = store._parse, [3]

        def busy(*args):
            if left[0]:
                left[0] -= 1
                raise PermissionError(13, "Permission denied")
            return real(*args)
        with mock.patch.object(store, "_parse", busy):
            self.assertEqual(store.read(p, {}), {"a": 1})

    def test_a_file_that_stays_locked(self):
        p = store.global_file("locked")
        store.write(p, {"a": 1})
        with mock.patch.object(store, "_parse", side_effect=PermissionError(13, "Permission denied")), \
                mock.patch.object(store.time, "sleep"):
            self.assertEqual(store.read(p, {}), {})
            with self.assertRaises(PermissionError):
                store.read(p, {}, strict=True)


class PlainErrorTests(TempStores):
    def test_p6_book_errors_show_their_own_message(self):
        (self.book / "chapters" / "0002.md").write_bytes(b"---\ntitle: T\n---\nCaf\xe9.\n")
        r = self.api.x("reading.open", {"book": str(self.book), "n": 2})
        self.assertIn("0002.md", r["error"])
        self.assertIn("UTF-8", r["error"])
        self.assertNotIn("unexpected", r["error"])

    def test_note_about_files_that_were_hard_to_read(self):
        self.assertIsNone(features.bad_note({}))
        self.assertIn("Chapter 2 is not saved", features.bad_note({2: features.NOT_UTF8}))
        self.assertIn("Chapters 2, 3 are left out", features.bad_note({3: features.NOT_OPENED, 2: features.NOT_OPENED}))
        self.assertIn("8 and 2 more are", features.bad_note({i: features.NOT_UTF8 for i in range(1, 11)}))


class DamagedStoreTests(TempStores):
    """A damaged JSON store is never read as empty and then saved over."""

    def test_update_refuses_and_keeps_a_copy(self):
        p = store.book_file(Book(self.book), "notes")
        p.parent.mkdir(parents=True, exist_ok=True)
        bad = '{"notes": [{"id": "a", "text": "precious"'
        p.write_text(bad, encoding="utf-8")
        self.assertEqual(store.read(p, {}), {})  # shows as empty ...
        with self.assertRaises(store.Damaged) as cm:  # ... but is never saved over
            store.update(p, lambda d: {"notes": [{"id": "new"}]}, {})
        self.assertEqual(p.read_text(encoding="utf-8"), bad)
        kept = list(p.parent.glob("notes.json.corrupt-*"))
        self.assertEqual(len(kept), 1)
        self.assertEqual(kept[0].read_text(encoding="utf-8"), bad)
        msg = str(cm.exception)
        self.assertIn(kept[0].name, msg)
        self.assertIn("backups", msg.lower())
        store.read(p, {})  # the same damage is not copied again
        self.assertEqual(len(list(p.parent.glob("notes.json.corrupt-*"))), 1)
        with self.assertRaises(store.Damaged):
            store.read(p, {}, strict=True)
        self.assertEqual([d["path"] for d in store.damaged()], [str(p)])
        p.write_text('{"notes": []}', encoding="utf-8")  # fixed by hand: the warning goes away, saves work again
        self.assertEqual(store.damaged(), [])
        store.update(p, lambda d: {"notes": [{"id": "new"}]}, {})

    def test_valid_json_of_the_wrong_kind_counts_as_damaged(self):
        p = store.book_file(Book(self.book), "notes")
        p.parent.mkdir(parents=True, exist_ok=True)
        for bad in ("[]", "null", '"x"', "42", "true"):
            with self.subTest(bad=bad):
                p.write_text(bad, encoding="utf-8")
                self.assertEqual(store.read(p, {}), {})
                with self.assertRaises(store.Damaged):
                    store.update(p, lambda d: {"notes": []}, {})
                self.assertEqual(p.read_text(encoding="utf-8"), bad)
                self.assertEqual([d["path"] for d in store.damaged()], [str(p)])
        p.write_text("{}", encoding="utf-8")
        self.assertEqual(store.damaged(), [])

    def test_a_wrong_kind_of_history_index_is_rebuilt_not_lost(self):
        f = Path(self.book) / "style.md"
        f.write_text("one", encoding="utf-8")
        for bad in ("[]", "null", "42", '{"versions": 5}'):
            with self.subTest(bad=bad):
                first = history.save(f, "kept " + bad)
                idx = history._dir(store.check(f)) / "index.json"
                idx.write_text(bad, encoding="utf-8")
                self.assertIn(first, [v["id"] for v in history.versions(f)])
                second = history.save(f, "newer " + bad)
                ids = [v["id"] for v in history.versions(f)]
                self.assertIn(first, ids)
                self.assertIn(second, ids)

    def test_backup_copes_with_a_file_dated_before_1980(self):
        f = Path(self.book) / "old.txt"
        f.write_text("old", encoding="utf-8")
        os.utime(f, (86400, 86400))
        self.assertTrue(history.backup(force=True)["made"])

    def test_actions_report_the_damage_and_the_rest_keeps_working(self):
        p = store.book_file(Book(self.book), "notes")
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_text("{oops", encoding="utf-8")
        s = store.global_file("settings")
        s.parent.mkdir(parents=True, exist_ok=True)
        s.write_text("[1,", encoding="utf-8")
        r = self.api.x("reading.note_add", {"book": str(self.book), "n": 1, "start": 0, "end": 4, "text": "x"})
        self.assertIn("damaged", r["error"])
        self.assertIn("corrupt-", r["error"])
        self.assertEqual(p.read_text(encoding="utf-8"), "{oops")
        g = self.api.x("settings.get")  # other things still work, with defaults, and carry the notice
        self.assertNotIn("error", g)
        self.assertEqual({os.path.basename(d["path"]) for d in g["_damaged"]}, {"notes.json", "settings.json"})
        self.assertTrue(all("corrupt-" in d["message"] for d in g["_damaged"]))
        self.assertIn("error", self.api.x("settings.set", {"values": {"theme": "light"}}))
        self.assertEqual(s.read_text(encoding="utf-8"), "[1,")
        self.assertIn("error", self.api.x("reading.notes_export", {"book": str(self.book)}))
        self.assertFalse((self.book / "app" / "notes-open.md").exists())
        self.assertNotIn("error", self.api.x("reading.open", {"book": str(self.book), "n": 1}))

    def test_damaged_history_index_is_rebuilt_from_the_versions(self):
        f = self.book / "canon" / "x.md"
        f.parent.mkdir(exist_ok=True)
        f.write_bytes(b"one\n")
        store.safe_write(f, "two\n", store.stamp(f))
        idx = history._dir(f.resolve()) / "index.json"
        idx.write_text("{broken", encoding="utf-8")
        self.assertEqual(len(history.versions(f)), 1)  # not "no versions"
        store.safe_write(f, "three\n", store.stamp(f))  # saving still works and keeps both versions
        vs = history.versions(f)
        self.assertEqual([history.read(f, v["id"]) for v in vs], ["two\n", "one\n"])
        self.assertTrue(list(idx.parent.glob("index.json.corrupt-*")))

    def test_page_shows_the_damage_notice(self):
        src = (HERE.parent / "novelkit" / "page" / "00-core.js").read_text(encoding="utf-8")
        self.assertIn("r._damaged", src)
        self.assertIn("damagedNotice", src)


class HistoryTests(TempStores):
    def test_restore_and_undo_put_back_bytes_that_are_not_utf8(self):
        f = self.book / "canon" / "latin1.md"
        f.parent.mkdir(exist_ok=True)
        raw = "caf\xe9 na\xefve\n".encode("cp1252")
        f.write_bytes(raw)
        out = store.safe_write(f, "new\n", store.stamp(f))
        history.restore(f, out["version"])
        self.assertEqual(f.read_bytes(), raw)
        self.assertEqual(history.read_bytes(f, out["version"]), raw)

    def test_versions_diff_and_undoable_restore(self):
        f = self.book / "canon" / "x.md"
        f.parent.mkdir(exist_ok=True)
        f.write_text("one\ntwo\n", encoding="utf-8")
        store.safe_write(f, "one\nthree\n", store.stamp(f))
        vs = history.versions(f)
        self.assertEqual(len(vs), 1)
        d = history.diff(f, vs[0]["id"])
        self.assertEqual((d["added"], d["removed"]), (1, 1))
        self.assertIn("+three", d["lines"])
        out = history.restore(f, vs[0]["id"])
        self.assertEqual(f.read_text(encoding="utf-8"), "one\ntwo\n")
        vs2 = history.versions(f)
        self.assertEqual(len(vs2), 2)
        self.assertEqual(history.read(f, out["version"]), "one\nthree\n")  # the restore can be undone
        files = history.files()
        self.assertEqual([(x["slug"], x["rel"]) for x in files], [("demo-copy", "canon/x.md")])
        self.assertEqual(history.files("other-book"), [])
        with self.assertRaises(ValueError):
            history.read(f, "../../etc")
        with self.assertRaises(FileNotFoundError):
            history.read(f, "20000101-000000-000-000")

    def test_old_versions_are_pruned(self):
        f = self.book / "notes.md"
        with mock.patch.object(history, "KEEP_VERSIONS", 3):
            for i in range(6):
                history.save(f, f"v{i}", "t")
            vs = history.versions(f)
        self.assertEqual([history.read(f, v["id"]) for v in vs], ["v5", "v4", "v3"])
        self.assertEqual(len(list(history._dir(f.resolve()).glob("*.v"))), 3)

    def test_daily_backup_once_a_day_skips_cache_and_keeps_14(self):
        (self.book / ".cache").mkdir(exist_ok=True)
        (self.book / ".cache" / "big.bin").write_bytes(b"x" * 10)
        r1 = history.backup()
        self.assertTrue(r1["made"])
        names = zipfile.ZipFile(r1["made"]).namelist()
        self.assertIn("books/demo-copy/book.yaml", names)
        self.assertFalse(any(".cache" in n for n in names))
        self.assertIsNone(history.backup()["made"])  # same day
        r2 = history.backup(force=True)
        self.assertNotEqual(r2["made"], r1["made"])
        self.assertRegex(Path(r2["made"]).name, r"^books-\d{4}-\d\d-\d\d-\d{6}\.zip$")  # manual
        t = history.backup_async()
        t.join(10)
        self.assertFalse(t.is_alive())

    def test_backup_pruning_per_day_app_names_only_and_never_after_a_shrink(self):
        d = store.PATHS["backups"]
        d.mkdir(parents=True, exist_ok=True)
        big = b"PK" + b"x" * 200_000

        def fake(name, days_ago):
            z = d / name
            z.write_bytes(big)
            os.utime(z, (time.time() - 86400 * days_ago,) * 2)
            return z
        for i in range(20):  # 20 old daily backups, 2020-01-01 .. 2020-01-20
            fake(f"books-2020-01-{i + 1:02d}.zip", 60 - i)
        for i in range(12):  # many manual ones on one old day: count as one day
            fake(f"books-2019-06-01-1200{i:02d}.zip", 400)
        mine = fake("books-before-my-move.zip", 900)       # not an app name: never deleted
        other = fake("project-books-2019-01-01.zip", 900)
        # an emptied books/ makes a tiny zip: nothing may be pruned after it
        shutil.rmtree(self.book)
        r = history.backup(force=True)
        self.assertEqual(r["removed"], [])
        self.assertIn("much smaller", r["note"])
        self.assertEqual(len(list(d.glob("books-2020-01-*.zip"))), 20)
        Path(r["made"]).unlink()
        # a normal-size backup: keep the 14 newest days, plus the 5 newest manual ones
        shutil.copytree(app.DEMO, self.book, ignore=shutil.ignore_patterns(".cache", "briefs", "bible.html"))
        (self.book / "pad.bin").write_bytes(os.urandom(300_000))
        r = history.backup()
        self.assertIsNone(r["note"])
        left = {z.name for z in d.glob("*.zip")}
        days = sorted({n[6:16] for n in left if history._APP_ZIP.match(n) and not n.startswith("books-2019-06-01-")})
        self.assertEqual(len(days), 14)  # today and the 13 newest old days
        self.assertNotIn("books-2020-01-07.zip", left)
        self.assertIn("books-2020-01-08.zip", left)
        self.assertIn(Path(r["made"]).name, left)
        self.assertEqual(len([n for n in left if n.startswith("books-2019-06-01-")]), 5)
        self.assertIn(mine.name, left)
        self.assertIn(other.name, left)
        kinds = {b["name"]: b["kind"] for b in history.list_backups()}
        self.assertEqual(kinds[mine.name], "other")
        self.assertEqual(kinds["books-2019-06-01-120011.zip"], "manual")

    def test_backup_reports_files_it_could_not_read(self):
        real = zipfile.ZipFile.write

        def flaky(z, fp, *a, **k):
            if str(fp).endswith("book.yaml"):
                raise PermissionError("locked")
            return real(z, fp, *a, **k)
        with mock.patch.object(zipfile.ZipFile, "write", flaky):
            r = history.backup(force=True)
        self.assertEqual(r["skipped_count"], 1)
        self.assertEqual(r["skipped"][0]["file"], "demo-copy/book.yaml")
        self.assertIn("could not be read", r["note"])

    def test_backup_is_not_run_by_api_or_selftest_paths(self):
        with mock.patch.object(history, "backup") as b:
            app.Api(dry_scrape=True)
            self.assertFalse(b.called)
        src = Path(app.__file__).read_text(encoding="utf-8")
        sel = src[src.index("def selftest("):src.index("def main(")]
        self.assertNotRegex(sel, r"backup\(|backup_async|backup\.now")


class SettingsTests(TempStores):
    def test_defaults_set_validation_and_unknown_keys(self):
        g = self.api.x("settings.get")
        self.assertEqual(g["settings"]["theme"], "dark")
        self.assertEqual([b["slug"] for b in g["books"]][:1], ["demo-copy"])
        r = self.api.x("settings.set", {"values": {"theme": "light", "daily_goal": 1500,
                                                   "reminder": {"on": True, "time": "07:30", "days": [0, 2]}}})
        self.assertEqual(r["settings"]["theme"], "light")
        self.assertEqual(r["settings"]["reminder"], {"on": True, "time": "07:30", "text": "Time to write", "days": [0, 2]})
        for bad in ({"theme": "pink"}, {"text_size": 200}, {"daily_goal": -1}, {"reminder": {"time": "25:00"}},
                    {"default_book": "../x"}, {"Bad Key": 1}, {"reminder": {"days": [9]}}):
            self.assertIn("error", self.api.x("settings.set", {"values": bad}), bad)
        self.assertEqual(settings.load()["theme"], "light")  # a refused change saves nothing
        self.assertTrue(self.api.x("settings.set", {"values": {"focus_minutes": 25}})["ok"])
        self.assertEqual(settings.load()["focus_minutes"], 25)

    def test_a_stored_value_that_is_not_used_is_logged(self):
        store.write(store.global_file("settings"), {"text_size": 900, "theme": "light"})
        said = []
        with mock.patch.object(settings, "_log", said.append):
            s = settings.load()
            settings.load()
        self.assertEqual((s["text_size"], s["theme"]), (100, "light"))
        self.assertEqual(len(said), 1, said)
        self.assertIn("text_size", said[0])

    def test_theme_env_wins_then_settings_then_dark(self):
        with mock.patch.dict(os.environ, {"OVERARCH_THEME": ""}):
            self.assertTrue(app._is_dark())
            settings.set_(features.Ctx(self.api), {"theme": "light"})
            self.assertFalse(app._is_dark())
            with mock.patch.dict(os.environ, {"OVERARCH_THEME": "dark"}):
                self.assertTrue(app._is_dark())
        with mock.patch.dict(os.environ, {"OVERARCH_THEME": "light"}):
            settings.set_(features.Ctx(self.api), {"theme": "dark"})
            self.assertFalse(app._is_dark())

    def test_default_book_setting_wins(self):
        other = self.books / "other"
        shutil.copytree(self.book, other)
        with mock.patch.object(app, "list_books", return_value=[self.book, other]):
            books = app.find_books()
            self.assertEqual(Path(app.default_book(books)).name, "demo-copy")
            settings.set_(features.Ctx(self.api), {"default_book": "other"})
            self.assertEqual(Path(app.default_book(books)).name, "other")

    def test_history_actions_through_the_bridge(self):
        f = self.book / "chapters" / "0002.md"
        old = f.read_text(encoding="utf-8")
        store.safe_write(f, "edited\n", store.stamp(f))
        files = self.api.x("history.files")["files"]
        self.assertEqual(len(files), 1)
        vid = self.api.x("history.versions", {"path": files[0]["path"]})["versions"][0]["id"]
        self.assertEqual(self.api.x("history.read", {"path": str(f), "id": vid})["text"], old)
        self.assertGreater(self.api.x("history.diff", {"path": str(f), "id": vid})["removed"], 0)
        self.assertTrue(self.api.x("history.restore", {"path": str(f), "id": vid})["ok"])
        self.assertEqual(f.read_text(encoding="utf-8"), old)
        self.assertIn("error", self.api.x("history.versions", {"path": str(Path(tempfile.gettempdir()) / "x.md")}))
        b = self.api.x("backup.now")
        self.assertTrue(b["made"])
        self.assertEqual(len(self.api.x("backup.list")["backups"]), 1)


class PageModuleTests(unittest.TestCase):
    def test_modules_are_inlined_sorted_only_in_the_app_page(self):
        mods, css = viewer.page_modules()
        names = [m["name"] for m in mods]
        self.assertEqual(names, sorted(names))
        self.assertIn("00-core.js", names)
        self.assertIn("90-settings.js", names)
        page = viewer.render_page("T", None, app=True, extra_modules=[{"name": "zz.js", "src": "var a='</script>__DATA__';"}])
        self.assertIn('<style id="oa-mods">', page)
        self.assertIn("zz.js", page)
        self.assertNotIn("</script>__DATA__", page)  # "<" escaped, placeholders never substituted inside modules
        self.assertIn("__DATA__", page)
        static = viewer.render_page("T", viewer.bible_data(Book(app.DEMO)))
        self.assertNotIn("oa-mods", static)
        self.assertIn("const OA_MODS=[]", static)
        self.assertNotIn("window.OA=", static)

    def test_static_page_keeps_its_flat_tabs_and_no_app_code(self):
        page = viewer.render_page("T", viewer.bible_data(Book(app.DEMO)))
        self.assertIn('const tabs=["Overview","Graph","Characters","Places & things","Threads","Secrets","Timeline","Chapters","Problems"]', page)
        self.assertIn("const APP=false;", page)
        self.assertIn("const OA_MODS=[]", page)
        self.assertNotIn('id="oa-mods"', page)
        for f in viewer.PAGE_DIR.glob("*.js"):  # no feature module is embedded, not even part of one
            first = next((ln for ln in f.read_text(encoding="utf-8").splitlines() if len(ln.strip()) > 30), "")
            self.assertNotIn(first.strip(), page, f.name)

    @unittest.skipUnless(NODE, "node not installed")
    def test_static_page_runs_and_renders_without_the_app(self):
        # run the static page's script in node against a stub DOM: it must render the book from the embedded data,
        # never touch pywebview (desktop-only) and never set up OA
        page = viewer.render_page("T", viewer.bible_data(Book(app.DEMO)))
        js = re.search(r"<script>(.*)</script>", page, re.S).group(1)
        harness = r"""
const CALLS=[],HTML=[];
function stub(path){const f=function(){};return new Proxy(f,{
 get(t,k){if(k===Symbol.toPrimitive)return()=>"";if(k===Symbol.iterator)return function*(){};if(k==="length")return 0;
  if(k==="value"||k==="textContent")return t[k]??"";if(k===Symbol.match||k===Symbol.replace||k===Symbol.split||k===Symbol.search)return undefined;
  if(k==="then")return undefined;if(k==="classList")return{add(){},remove(){},toggle(){return false},contains(){return false}};
  if(k==="style")return new Proxy({},{get:(o,p)=>p==="setProperty"||p==="removeProperty"?()=>{}:(o[p]??""),set:(o,p,v)=>{o[p]=v;return true}});
  if(k in t&&k!=="prototype")return t[k];return stub(path+"."+String(k))},
 set(t,k,v){if(k==="innerHTML")HTML.push(String(v));t[k]=v;return true},
 apply(){return stub(path+"()")},construct(){return stub("new "+path)}})}
globalThis.document=stub("document");globalThis.window=globalThis;globalThis.addEventListener=()=>{};
globalThis.requestAnimationFrame=()=>0;globalThis.cancelAnimationFrame=()=>{};globalThis.innerWidth=1280;globalThis.innerHeight=860;globalThis.devicePixelRatio=1;
globalThis.matchMedia=()=>({matches:false,addEventListener(){}});globalThis.getComputedStyle=()=>stub("cs");
globalThis.MutationObserver=class{observe(){}};globalThis.ResizeObserver=class{observe(){}};globalThis.localStorage={getItem:()=>null,setItem(){}};
globalThis.CSS={escape:s=>s,supports:()=>false};globalThis.navigator={userAgent:"node"};
Object.defineProperty(globalThis,"pywebview",{get(){CALLS.push("pywebview");return stub("pywebview")}});
"""
        tail = ";\nconsole.log(JSON.stringify({calls:CALLS,oa:typeof globalThis.OA,big:Math.max(0,...HTML.map(h=>h.length)),lin:HTML.some(h=>h.includes('Lin Feng'))}))"
        tmp = Path(tempfile.mkdtemp())
        try:
            (tmp / "s.js").write_text(harness + js + tail, encoding="utf-8")
            res = subprocess.run([NODE, str(tmp / "s.js")], capture_output=True, text=True, timeout=30)
        finally:
            shutil.rmtree(tmp, ignore_errors=True)
        self.assertEqual(res.returncode, 0, res.stderr[-2000:])
        out = json.loads(res.stdout.strip().splitlines()[-1])
        self.assertEqual(out["calls"], [])
        self.assertEqual(out["oa"], "undefined")
        self.assertGreater(out["big"], 2000)
        self.assertTrue(out["lin"])

    def test_module_css_never_sets_standard_scrollbar_props(self):
        _, css = viewer.page_modules()
        self.assertNotRegex(re.sub(r"/\*.*?\*/", "", css, flags=re.S), r"scrollbar-(width|color)")
        for f in viewer.PAGE_DIR.glob("*.js"):
            self.assertNotRegex(f.read_text(encoding="utf-8"), r"scrollbar(Width|Color)\s*=|scrollbar-(width|color)")

    def test_module_css_uses_variables_not_hard_coded_colours(self):
        for f in viewer.PAGE_DIR.glob("[09]0-*.css"):
            body = re.sub(r"/\*.*?\*/", "", f.read_text(encoding="utf-8"), flags=re.S)
            found = [c for c in re.findall(r"#[0-9a-fA-F]{3,8}\b", body) if c.lower() not in ("#fff", "#000")]
            self.assertEqual(found, [], f.name)

    @unittest.skipUnless(NODE, "node not installed")
    def test_every_module_and_the_app_page_parse(self):
        tmp = Path(tempfile.mkdtemp())
        try:
            for f in sorted(viewer.PAGE_DIR.glob("*.js")):
                res = subprocess.run([NODE, "--check", str(f)], capture_output=True, text=True)
                self.assertEqual(res.returncode, 0, f"{f.name}: {res.stderr}")
            js = re.search(r"<script>(.*)</script>", viewer.render_page("T", None, app=True), re.S).group(1)
            (tmp / "p.js").write_text(js, encoding="utf-8")
            res = subprocess.run([NODE, "--check", str(tmp / "p.js")], capture_output=True, text=True)
            self.assertEqual(res.returncode, 0, res.stderr)
        finally:
            shutil.rmtree(tmp, ignore_errors=True)

    @unittest.skipUnless(NODE, "node not installed")
    def test_loader_skips_a_broken_module_and_runs_the_rest(self):
        # the page's own loader, run in node with the module list: a syntax error and a throw are recorded and skipped
        page = viewer.render_page("T", None, app=True, extra_modules=[
            {"name": "50-bad.js", "src": "(function(){ nope nope"},
            {"name": "60-throw.js", "src": "throw new Error('boom')"},
            {"name": "70-good.js", "src": "globalThis.GOOD=1"}])
        js = re.search(r"<script>(.*)</script>", page, re.S).group(1)
        mods = re.search(r"const OA_MODS=(\[.*?\]),OA_ERR=\[\];", js, re.S).group(1)
        loader = re.search(r"(function oaRun\(\)\{.*?\n)", js, re.S).group(1)
        # only the three test modules run: the real feature modules need the page (DOM, OA core) that node lacks
        mine = ["50-bad.js", "60-throw.js", "70-good.js"]
        prog = (f"const ALL={mods},OA_MODS=ALL.filter(m=>{json.dumps(mine)}.includes(m.name)),OA_ERR=[],OA_T={{m:[]}};let OA_CUR='';\n"
                f"{loader}oaRun();console.log(JSON.stringify({{err:OA_ERR.map(e=>e.module),good:globalThis.GOOD||0,"
                f"ran:OA_MODS.map(m=>m.name),real:ALL.some(m=>m.name==='00-core.js')}}))")
        tmp = Path(tempfile.mkdtemp())
        try:
            (tmp / "l.js").write_text(prog, encoding="utf-8")
            res = subprocess.run([NODE, str(tmp / "l.js")], capture_output=True, text=True)
            out = json.loads(res.stdout.strip().splitlines()[-1])
        finally:
            shutil.rmtree(tmp, ignore_errors=True)
        # the page lists the real modules and the extra ones; the loader records and skips only the broken two
        self.assertEqual(out, {"err": ["50-bad.js", "60-throw.js"], "good": 1, "ran": mine, "real": True})

    @unittest.skipUnless(NODE, "node not installed")
    def test_preloaded_view_shows_at_once_and_is_checked_quietly(self):
        src = (viewer.PAGE_DIR / "00-core.js").read_text(encoding="utf-8")
        part = src[src.index("let WARM=0;"):src.index("function invalidate(")]
        prog = """let now=0,tab="Today",cur="b1",draws=0,calls=0,answer={a:1},timers=[];const at={value:4},LS={};
const performance={now:()=>now},document={activeElement:null},main={contains:()=>false},esc=x=>x,V=new Map(),report=()=>{};
const setTimeout=(f,ms)=>timers.push([f,ms]),later=()=>{},render=()=>{draws++;if(tab==="X")last=renderView(v,+at.value);visit(tab==="X"?v:{name:tab})};let last="";
""" + part + """
const v={name:"X",global:false,load:async()=>{calls++;return JSON.parse(JSON.stringify(answer))},render:(n,d)=>"page "+d.a};
(async()=>{const o={};
 await startLoad(v,lkey(v),"pre");o.hidden=draws;                       // nothing on screen changes while preloading
 tab="X";now=1000;render();o.first=last;o.fresh=timers.length;           // first visit: the real page at once, still fresh
 tab="Today";render();now=9000;tab="X";render();o.old=last;o.check=timers.length;
 const d0=draws;await timers.pop()[0]();o.same=draws-d0;                // checked again, nothing new: no second drawing
 tab="Today";render();at.value=2;tab="X";render();answer={a:2};const d1=draws;await timers.pop()[0]();o.changed=draws-d1;o.now=last;
 tab="Today";render();now=99000;tab="X";render();const c0=calls;tab="Today";await timers.pop()[0]();o.left=calls-c0;
 console.log(JSON.stringify(o))})()"""
        tmp = Path(tempfile.mkdtemp())
        try:
            (tmp / "p.js").write_text(prog, encoding="utf-8")
            res = subprocess.run([NODE, str(tmp / "p.js")], capture_output=True, text=True)
            self.assertEqual(res.returncode, 0, res.stderr)
            out = json.loads(res.stdout.strip().splitlines()[-1])
        finally:
            shutil.rmtree(tmp, ignore_errors=True)
        self.assertEqual(out, {"hidden": 0, "first": "page 1", "fresh": 0, "old": "page 1", "check": 1, "same": 0,
                               "changed": 1, "now": "page 2", "left": 0})

    @unittest.skipUnless(NODE, "node not installed")
    def test_a_quiet_check_never_undoes_a_save(self):
        """A save writes into the object the open screen holds. A quiet check that came back in between must not leave
        the page drawing from another one (seen as: "Schedule saved", but the old values stay)."""
        src = (viewer.PAGE_DIR / "00-core.js").read_text(encoding="utf-8")
        part = src[src.index("let WARM=0;"):src.index("function invalidate(")]
        prog = """let now=0,tab="X",cur="b1",answer={a:1},timers=[],last="",held=null,open_=null;const at={value:4},LS={};
const performance={now:()=>now},field={matches:()=>true},document={activeElement:null},main={contains:x=>x===field},esc=x=>x,V=new Map(),report=()=>{};
const setTimeout=(f,ms)=>timers.push([f,ms]),later=()=>{},render=()=>{if(tab==="X"){last=renderView(v,+at.value);held=dataFor(v);visit(v)}else visit({name:tab})};
""" + part + """
let gate=null;const v={name:"X",global:false,load:async()=>{const r=JSON.parse(JSON.stringify(answer));if(gate)await gate;return r},render:(n,d)=>"page "+d.a};
const save=x=>{Object.assign(held,{a:x});render()},back=()=>{tab="Today";render();now+=9000;tab="X";render()};
(async()=>{const o={};await startLoad(v,lkey(v));
 back();document.activeElement=field;answer={a:2};await timers.pop()[0]();o.typing=last;    // a field is in use: nothing moves
 save(3);o.saved=last;answer={a:3};o.again=timers.length;                                      // the save shows, and is checked again
 document.activeElement=null;await timers.pop()[0]();o.after=last;
 back();let go;gate=new Promise(r=>go=r);const late=timers.pop()[0]();const p=startLoadDone(late);save(4);go();await p;o.late=last;render();o.kept=last;
 console.log(JSON.stringify(o))})();
function startLoadDone(x){return new Promise(r=>setImmediate(async()=>{await x;r()}))}"""
        with tempfile.TemporaryDirectory() as tmp:
            p = Path(tmp) / "p.js"
            p.write_text(prog, encoding="utf-8")
            res = subprocess.run([NODE, str(p)], capture_output=True, text=True)
        self.assertEqual(res.returncode, 0, res.stderr)
        self.assertEqual(json.loads(res.stdout.strip().splitlines()[-1]),
                         {"typing": "page 1", "saved": "page 3", "again": 1, "after": "page 3", "late": "page 4", "kept": "page 4"})


if __name__ == "__main__":
    unittest.main()
