"""Backups and safety (features/safety.py, the backup part of history.py): what a backup holds, the restore test,
restoring a novel, checkpoints, the second drive and rescue copies of unsaved text. Temp folders only."""
from __future__ import annotations

import json
import os
import shutil
import subprocess
import sys
import tempfile
import time
import unittest
import zipfile
from pathlib import Path
from unittest import mock

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent))
sys.path.insert(0, str(HERE))
import _log_guard  # noqa: E402,F401  (this run's app.log is a temp file)

from novelkit import app, book as bookmod  # noqa: E402
from novelkit.features import editing, history, safety, settings, store  # noqa: E402
import _books_guard  # noqa: E402

PAGE = HERE.parent / "novelkit" / "page"
NODE = shutil.which("node")


class Base(unittest.TestCase):
    def setUp(self):
        _books_guard.start()
        self.tmp = Path(tempfile.mkdtemp(prefix="feat-safety-"))
        self.books = self.tmp / "books"
        self.books.mkdir()
        self.book = self.books / "demo-copy"
        shutil.copytree(app.DEMO, self.book, ignore=shutil.ignore_patterns(".cache", "briefs", "bible.html"))
        self.old = store.configure(appdata=self.tmp / "appdata", backups=self.tmp / "backups" / "auto", books=self.books)
        lb = lambda: sorted(p for p in self.books.iterdir() if (p / "book.yaml").is_file() and not p.name.startswith((".", "_")))
        self.patches = [mock.patch.object(app, "list_books", side_effect=lb),
                        mock.patch.object(app, "DEMO", self.tmp / "no-demo")]
        for p in self.patches:
            p.start()
        self.api = app.Api(dry_scrape=True)
        self.B = str(self.book.resolve())

    def tearDown(self):
        editing._DIRTY.update(on=False, what="")
        for p in reversed(self.patches):
            p.stop()
        store.configure(**self.old)
        shutil.rmtree(self.tmp, ignore_errors=True)
        self.assertEqual(_books_guard.stop(), [], "books/ was changed by a test")

    def ok(self, act, /, **a):
        r = self.api.x(act, a)
        self.assertNotIn("error", r, r)
        return r

    def err(self, act, /, **a):
        r = self.api.x(act, a)
        self.assertIn("error", r, r)
        return r["error"]

    def put(self, rel: str, text: str = "x") -> Path:
        p = self.tmp / rel
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_bytes(text.encode("utf-8"))
        return p

    def backup(self) -> str:
        r = history.backup(force=True)
        return Path(r["made"]).name

    def ch(self, n=1, book=None) -> Path:
        return (book or self.book) / "chapters" / f"{n:04d}.md"

    def zip_of(self, name: str, entries: dict) -> str:
        d = store.PATHS["backups"]
        d.mkdir(parents=True, exist_ok=True)
        with zipfile.ZipFile(d / name, "w") as z:
            for arc, data in entries.items():
                z.writestr(arc, data)
        return name


class EverythingTests(Base):
    def test_backup_holds_app_data_and_ideas_without_secrets_snapshots_or_temp_files(self):
        self.put("appdata/settings.json", "{}")
        self.put("appdata/history/demo-copy/canon/the-secret.md/index.json", "{}")
        self.put("appdata/snapshots/x.zip")
        self.put("appdata/phone_token.json")
        self.put("appdata/.settings.json.ab12.tmp")
        self.put("appdata/.cache/big")
        self.put("ideas/a secret heir.md", "idea")
        self.put("books/demo-copy/.cache/c")
        name = self.backup()
        with zipfile.ZipFile(store.PATHS["backups"] / name) as z:
            names = set(z.namelist())
        self.assertIn("books/demo-copy/book.yaml", names)
        self.assertIn("appdata/settings.json", names)
        self.assertIn("appdata/history/demo-copy/canon/the-secret.md/index.json", names)
        self.assertIn("ideas/a secret heir.md", names)
        self.assertFalse([n for n in names if "snapshots" in n or "token" in n or n.endswith(".tmp") or ".cache" in n])

    def test_app_data_does_not_hide_an_emptied_books_folder_from_the_clean_up(self):
        self.put("books/demo-copy/pad.txt", os.urandom(100_000).hex())
        self.put("appdata/jobs/big.jsonl", os.urandom(400_000).hex())
        first = self.backup()
        shutil.rmtree(self.book)
        r = history.backup(force=True)
        self.assertIn("much smaller", r["note"] or "")
        self.assertEqual(r["removed"], [])
        self.assertTrue((store.PATHS["backups"] / first).is_file())

    def test_old_books_only_zip_still_tests_compares_and_restores(self):
        files = {f"books/demo-copy/{rel}": fp.read_bytes() for fp, rel in history.walk(self.book)}
        name = self.zip_of("books-2020-01-02.zip", files)
        t = self.ok("safety.test", name=name)["test"]
        self.assertTrue(t["ok"], t)
        self.assertEqual(t["appdata"]["files"], 0)
        was = self.ch().read_bytes()
        self.ch().write_text("ruined", encoding="utf-8")
        r = self.ok("safety.put_back", kind="backup", id=name, slug="demo-copy")
        self.assertEqual(r["done"], ["chapters/0001.md"])
        self.assertEqual(self.ch().read_bytes(), was)


class RestoreTestTests(Base):
    def run_test(self, name):
        made = []
        real = tempfile.mkdtemp

        def spy(*a, **k):
            made.append(real(*a, **k))
            return made[-1]
        with mock.patch.object(safety.tempfile, "mkdtemp", spy):
            t = self.ok("safety.test", name=name)["test"]
        self.assertFalse([d for d in made if os.path.exists(d)], "temp folder left behind")
        return t

    def test_newest_backup_loads_with_counts_and_is_remembered(self):
        self.put("appdata/ok.json", "{}")
        self.backup()
        t = self.run_test("")
        self.assertTrue(t["ok"], t)
        n = t["novels"][0]
        self.assertEqual((n["slug"], n["loads"], n["chapters"], n["facts"]), ("demo-copy", True, 4, 4))
        self.assertGreater(n["cards"], 0)
        self.assertEqual(self.ok("safety.overview")["test"]["zip"], t["zip"])

    def test_broken_novel_and_bad_app_data_are_reported(self):
        self.put("appdata/bad.json", "{oops")
        (self.book / "book.yaml").write_text("- a list\n", encoding="utf-8")
        t = self.run_test(self.backup())
        self.assertFalse(t["ok"])
        self.assertFalse(t["novels"][0]["loads"])
        self.assertIn("mapping", t["novels"][0]["problems"][0])
        self.assertEqual(t["appdata"]["bad"], ["bad.json"])

    def test_damaged_escaping_and_huge_zips_are_refused(self):
        d = store.PATHS["backups"]
        d.mkdir(parents=True)
        (d / "books-2020-01-01.zip").write_bytes(b"PK this is not a zip")
        t = self.run_test("books-2020-01-01.zip")
        self.assertFalse(t["ok"])
        self.assertIn("damaged", t["error"])
        for i, bad in enumerate(["../evil.txt", "books/x/../../evil.txt", "/evil.txt", "C:/evil.txt",
                                 "books\\..\\..\\evil.txt", "books/x/.. /evil.txt", "books/x/CON"]):
            name = self.zip_of(f"books-2020-02-{i + 1:02d}.zip", {"books/x/book.yaml": "title: X\n", bad: "boom"})
            t = self.run_test(name)
            self.assertIn("not safe", t["error"], bad)
            self.assertIn("not safe", self.err("safety.copy_open", kind="backup", id=name, slug="x"))
            self.assertIn("not safe", self.err("safety.put_back", kind="backup", id=name, slug="x"))
        self.assertFalse(list(self.tmp.rglob("evil.txt")))
        self.assertFalse((self.books / "x").exists())
        name = self.backup()
        with mock.patch.object(safety, "MAX_UNPACK", 10):
            self.assertIn("too big", self.run_test(name)["error"])

    def test_damaged_entry_changes_nothing(self):
        name = self.backup()
        p = store.PATHS["backups"] / name
        with zipfile.ZipFile(p) as z:
            info = z.getinfo("books/demo-copy/chapters/0002.md")
        raw = bytearray(p.read_bytes())
        at = info.header_offset + 30 + len(info.filename) + 2
        raw[at:at + 12] = b"\xff" * 12
        p.write_bytes(bytes(raw))
        self.ch(1).write_text("new one", encoding="utf-8")
        self.ch(2).write_text("new two", encoding="utf-8")
        self.assertIn("damaged", self.err("safety.put_back", kind="backup", id=name, slug="demo-copy"))
        self.assertEqual(self.ch(1).read_text(encoding="utf-8"), "new one")
        self.assertFalse(self.run_test(name)["ok"])

    def test_no_backup_and_wrong_names(self):
        self.assertIn("no backup", self.err("safety.test"))
        for bad in ("../x.zip", "x.txt", "nothing.zip"):
            self.assertFalse(self.ok("safety.test", name=bad)["test"]["ok"])


class RestoreTests(Base):
    def change(self):
        self.was = self.ch().read_bytes()
        self.ch().write_text("rewritten\n", encoding="utf-8")
        self.ch(4).unlink()
        self.put("books/demo-copy/chapters/0005.md", "new chapter")

    def test_compare_and_diff(self):
        name = self.backup()
        self.change()
        self.assertEqual(self.ok("safety.novels", kind="backup", id=name)["novels"][0]["slug"], "demo-copy")
        c = self.ok("safety.compare", kind="backup", id=name, slug="demo-copy")
        self.assertEqual(c["count"], {"changed": 1, "only_backup": 1, "only_now": 1})
        self.assertEqual((c["then"]["chapters"], c["now"]["chapters"]), (4, 4))
        self.assertEqual([f["rel"] for f in c["files"]], ["chapters/0001.md", "chapters/0004.md", "chapters/0005.md"])
        d = self.ok("safety.diff", kind="backup", id=name, slug="demo-copy", rel="chapters/0001.md")
        self.assertIn("+rewritten", d["lines"])
        self.err("safety.diff", kind="backup", id=name, slug="demo-copy", rel="../x")
        self.err("safety.compare", kind="backup", id=name, slug="..")
        self.err("safety.compare", kind="backup", id=name, slug="other")

    def test_list_is_capped_and_says_so(self):
        name = self.backup()
        for i in range(8):
            self.put(f"books/demo-copy/extra/{i}.txt")
        with mock.patch.object(safety, "LIST_CAP", 5):
            c = self.ok("safety.compare", kind="backup", id=name, slug="demo-copy")
        self.assertEqual((len(c["files"]), c["total"], c["cap"]), (5, 8, 5))

    def test_open_as_a_copy_never_overwrites_and_marks_the_title(self):
        name = self.backup()
        self.change()
        a = self.ok("safety.copy_open", kind="backup", id=name, slug="demo-copy")
        b = self.ok("safety.copy_open", kind="backup", id=name, slug="demo-copy")
        day = time.strftime("%Y-%m-%d")
        self.assertEqual((a["slug"], b["slug"]), (f"demo-copy-from-{day}", f"demo-copy-from-{day}-2"))
        copy = bookmod.Book(a["path"])
        self.assertIn(f"(copy from {day})", copy.title)
        self.assertEqual(len(copy.chapter_numbers()), 4)
        self.assertEqual(self.ch(1, Path(a["path"])).read_bytes(), self.was)
        self.assertEqual(self.ch().read_text(encoding="utf-8"), "rewritten\n")  # the original is untouched
        self.assertFalse([p for p in self.books.iterdir() if p.name.startswith(".copy")])
        self.ok("edit.chapter_open", book=a["path"], n=1)  # a normal novel

    def test_copy_failing_midway_leaves_nothing(self):
        name = self.backup()
        real, count = Path.write_bytes, []

        def flaky(p, data):
            if p.parts[-3].startswith(".copy") or ".copy-" in str(p):
                count.append(1)
                if len(count) > 3:
                    raise OSError("disk full")
            return real(p, data)
        with mock.patch.object(Path, "write_bytes", flaky):
            self.assertIn("isk full", self.err("safety.copy_open", kind="backup", id=name, slug="demo-copy"))
        self.assertEqual([p.name for p in self.books.iterdir()], ["demo-copy"])

    def test_put_back_saves_a_checkpoint_writes_only_what_differs_and_keeps_new_files(self):
        name = self.backup()
        self.change()
        same = self.ch(2).stat().st_mtime_ns
        r = self.ok("safety.put_back", kind="backup", id=name, slug="demo-copy")
        self.assertEqual(r["done"], ["chapters/0001.md", "chapters/0004.md"])
        self.assertTrue(r["checkpoint"].startswith("Before restoring "))
        self.assertEqual(self.ch().read_bytes(), self.was)
        self.assertTrue(self.ch(4).is_file())
        self.assertEqual(self.ch(5).read_text(encoding="utf-8"), "new chapter")
        self.assertEqual(self.ch(2).stat().st_mtime_ns, same)
        v = history.versions(self.ch())
        self.assertEqual(history.read(self.ch(), v[0]["id"]).strip(), "rewritten")
        cp = safety.checkpoints("demo-copy")[0]
        again = self.ok("safety.put_back", kind="checkpoint", id=cp["id"], slug="demo-copy")  # undo
        self.assertIn("chapters/0001.md", again["done"])
        self.assertEqual(self.ch().read_text(encoding="utf-8"), "rewritten\n")

    def test_a_novel_that_lost_its_book_yaml_can_be_put_back(self):
        name = self.backup()
        (self.book / "book.yaml").unlink()
        r = self.ok("safety.put_back", kind="backup", id=name, slug="demo-copy")
        self.assertIn("book.yaml", r["done"])
        self.assertTrue(r["checkpoint"])
        (self.book / "book.yaml").unlink()
        self.assertIn("Unknown book", self.err("safety.checkpoint_save", book=str(self.book), name="x"))

    def test_the_apps_own_records_stay_unless_asked_for(self):
        self.put("books/demo-copy/app/calendar.json", '{"published": {"1": "2026-01-01"}}')
        name = self.backup()
        now = '{"published": {"1": "2026-01-01", "2": "2026-01-02"}}'
        cal = self.put("books/demo-copy/app/calendar.json", now)
        self.change()
        self.assertEqual(self.ok("safety.compare", kind="backup", id=name, slug="demo-copy")["records"]["changed"], 1)
        r = self.ok("safety.put_back", kind="backup", id=name, slug="demo-copy")
        self.assertNotIn("app/calendar.json", r["done"])
        self.assertEqual((r["records_kept"], cal.read_text(encoding="utf-8")), (1, now))
        self.assertEqual(self.ch().read_bytes(), self.was)
        r = self.ok("safety.put_back", kind="backup", id=name, slug="demo-copy", records=True)
        self.assertEqual(r["done"], ["app/calendar.json"])
        self.assertNotIn('"2"', cal.read_text(encoding="utf-8"))

    def test_put_back_stops_if_the_checkpoint_fails(self):
        name = self.backup()
        self.change()
        with mock.patch.object(safety, "save_checkpoint", side_effect=OSError("disk full")):
            self.assertIn("Nothing was put back", self.err("safety.put_back", kind="backup", id=name, slug="demo-copy"))
        self.assertEqual(self.ch().read_text(encoding="utf-8"), "rewritten\n")
        self.assertFalse(self.ch(4).exists())

    def test_put_back_failing_half_way_says_which(self):
        name = self.backup()
        self.change()
        real = store.safe_write

        def flaky(path, *a, **k):
            if Path(path).name == "0004.md":
                raise OSError("disk full")
            return real(path, *a, **k)
        with mock.patch.object(store, "safe_write", flaky):
            r = self.ok("safety.put_back", kind="backup", id=name, slug="demo-copy")
        self.assertFalse(r["ok"])
        self.assertEqual((r["done"], r["not_done"]), (["chapters/0001.md"], ["chapters/0004.md"]))
        self.assertIn("disk full", r["failed"])

    def test_put_back_waits_for_unsaved_editor_text(self):
        name = self.backup()
        self.change()
        editing._DIRTY.update(on=True, what="chapter 1")
        self.assertIn("unsaved", self.err("safety.put_back", kind="backup", id=name, slug="demo-copy"))
        editing._DIRTY.update(on=True, what="what you typed")
        self.ok("safety.put_back", kind="backup", id=name, slug="demo-copy")

    def test_a_deleted_novel_with_unicode_names_comes_back(self):
        uni = self.books / "龍の道"
        shutil.copytree(self.book, uni)
        self.put("books/龍の道/notes/Éléonore – ß.md", "ünïcode")
        name = self.backup()
        shutil.rmtree(uni)
        self.assertIn("龍の道", [n["slug"] for n in self.ok("safety.novels", kind="backup", id=name)["novels"]])
        r = self.ok("safety.put_back", kind="backup", id=name, slug="龍の道")
        self.assertIsNone(r["checkpoint"])
        self.assertEqual((uni / "notes" / "Éléonore – ß.md").read_text(encoding="utf-8"), "ünïcode")
        t = self.ok("safety.test", name=name)["test"]
        self.assertTrue(t["ok"], t)

    def test_copy_title_handles_bom_crlf_and_folded_titles(self):
        for src in (b"\xef\xbb\xbftitle: A: B\r\n", b"\xef\xbb\xbftitle: 'Old'\r\ngenre: x\r\n",
                    b"genre: x\ntitle: >\n  Long\n  name\nz: 1\n"):
            out = safety._copy_title(src, "2020-01-01")
            if b"A: B" in src:  # unreadable YAML stays as it is
                self.assertEqual(out, src)
                continue
            meta = bookmod.parse_yaml(out.decode("utf-8-sig"), "t")
            self.assertIn("(copy from 2020-01-01)", meta["title"])
            self.assertEqual(len(meta), 3 if b"z:" in src else 2)


class CheckpointTests(Base):
    def save(self, name="One"):
        return self.ok("safety.checkpoint_save", book=self.B, name=name)

    def test_save_list_rename_delete(self):
        a = self.save("  Before   the war ")
        b = self.save("Two")
        cps = self.ok("safety.overview")["checkpoints"]["demo-copy"]
        self.assertEqual([c["name"] for c in cps], ["Two", "Before the war"])
        self.assertEqual(cps[0]["counts"]["chapters"], 4)
        self.ok("safety.checkpoint_rename", slug="demo-copy", id=a["id"], name="Peace")
        self.assertEqual(safety.checkpoints("demo-copy")[1]["name"], "Peace")
        other = safety._cp_dir("demo-copy") / "mine.zip"
        other.write_bytes(b"x")
        self.ok("safety.checkpoint_delete", slug="demo-copy", id=b["id"])
        self.assertEqual([c["id"] for c in safety.checkpoints("demo-copy")], [a["id"]])
        self.assertTrue(other.is_file())
        for bad in ("mine", "../x", ""):
            self.err("safety.checkpoint_delete", slug="demo-copy", id=bad)
        self.err("safety.checkpoint_delete", slug="..", id=a["id"])
        self.err("safety.checkpoint_save", book=self.B, name="   ")

    def test_compare_and_copy_use_the_same_code(self):
        a = self.save()
        self.ch().write_text("later", encoding="utf-8")
        c = self.ok("safety.compare", kind="checkpoint", id=a["id"], slug="demo-copy")
        self.assertEqual(c["count"]["changed"], 1)
        r = self.ok("safety.copy_open", kind="checkpoint", id=a["id"], slug="demo-copy")
        self.assertNotEqual(self.ch(1, Path(r["path"])).read_text(encoding="utf-8"), "later")

    def test_the_daily_clean_up_never_touches_checkpoints(self):
        a = self.save()
        z = safety._cp_dir("demo-copy") / f"{a['id']}.zip"
        os.utime(z, (86400 * 400,) * 2)
        d = store.PATHS["backups"]
        for i in range(30):
            (d / f"books-2019-01-{i + 1:02d}.zip").write_bytes(b"x")
        r = history.backup()
        self.assertGreater(len(r["removed"]), 10)
        self.assertTrue(z.is_file() and z.with_suffix(".json").is_file())

    def test_an_unreadable_file_means_no_checkpoint(self):
        with mock.patch.object(zipfile.ZipFile, "write", side_effect=PermissionError("locked")):
            self.err("safety.checkpoint_save", book=self.B, name="x")
        self.assertEqual(list(safety._cp_dir("demo-copy").iterdir()), [])


class SecondDriveTests(Base):
    def setUp(self):
        super().setUp()
        self.drive = self.tmp / "drive"
        self.drive.mkdir()

    def test_backup_and_checkpoints_are_copied_and_only_app_names_are_cleaned(self):
        self.ok("safety.copy_set", folder=str(self.drive))
        cp = self.ok("safety.checkpoint_save", book=self.B, name="keep me")
        for i in range(20):
            (self.drive / f"books-2019-01-{i + 1:02d}.zip").write_bytes(b"x")
        (self.drive / "holiday.zip").write_bytes(b"x")
        r = self.ok("backup.now")
        self.assertTrue(r["copy"]["ok"], r)
        self.assertTrue((self.drive / Path(r["made"]).name).is_file())
        self.assertTrue((self.drive / "checkpoints" / "demo-copy" / f"{cp['id']}.zip").is_file())
        self.assertTrue((self.drive / "holiday.zip").is_file())
        self.assertEqual(len(list(self.drive.glob("books-2019-*.zip"))), 13)
        self.assertTrue(self.ok("safety.overview")["copy"]["last"]["ok"])

    def test_missing_drive_is_a_message_and_the_backup_still_happens(self):
        self.ok("safety.copy_set", folder=str(self.drive))
        shutil.rmtree(self.drive)
        r = self.ok("backup.now")
        self.assertTrue(Path(r["made"]).is_file())
        self.assertFalse(r["copy"]["ok"])
        self.assertIn("not there", r["copy"]["message"])
        self.assertFalse(self.drive.exists())

    def test_a_copy_failing_midway_leaves_no_half_file(self):
        self.ok("safety.copy_set", folder=str(self.drive))

        def half(src, dst, *a, **k):
            Path(dst).write_bytes(b"half")
            raise OSError("drive pulled out")
        with mock.patch.object(safety.shutil, "copyfile", half):
            r = self.ok("backup.now")
        self.assertIn("drive pulled out", r["copy"]["message"])
        self.assertEqual(list(self.drive.iterdir()), [])

    def test_refused_folders_and_turning_it_off(self):
        for bad in (self.books, self.books / "demo-copy", self.tmp / "appdata", self.tmp / "backups" / "auto",
                    self.tmp / "backups" / "auto" / "checkpoints", "relative/folder", self.tmp / "nope"):
            self.err("safety.copy_set", folder=str(bad))
        self.err("settings.set", values={"backup_copy": str(self.books)})
        self.ok("safety.copy_set", folder=str(self.drive))
        self.ok("safety.copy_set", folder="")
        self.assertIsNone(self.ok("backup.now")["copy"])
        self.assertIn("off in self-tests", self.err("safety.pick_folder"))


class RescueTests(Base):
    def keep(self, text="typed", base=None, kind="chapter", ref=1):
        if base is None:
            base = self.ok("edit.chapter_open", book=self.B, n=1)["body"]
        return self.ok("safety.rescue_put", book=self.B, kind=kind, ref=ref, text=text, base=base)

    def entries(self):
        return self.ok("safety.rescue_list")["entries"]

    def test_kept_listed_and_read_without_touching_the_chapter(self):
        was = self.ch().read_bytes()
        self.keep("one")
        self.keep("two ünï")
        e = self.entries()
        self.assertEqual(len(e), 1)
        self.assertFalse(e[0]["changed"])
        g = self.ok("safety.rescue_get", book=self.B, kind="chapter", ref=1)
        self.assertEqual(g["text"], "two ünï")
        self.assertIn("+two ünï", g["diff"]["lines"])
        self.assertEqual(self.ch().read_bytes(), was)

    def test_cleared_when_equal_to_the_file_or_dropped(self):
        body = self.ok("edit.chapter_open", book=self.B, n=1)["body"]
        self.keep("x")
        self.assertFalse(self.keep(body)["kept"])
        self.assertEqual(self.entries(), [])
        self.keep("x")
        self.ok("safety.rescue_drop", book=self.B, kind="chapter", ref=1)
        self.assertEqual(self.entries(), [])
        self.keep("saved elsewhere")
        self.ch().write_text("saved elsewhere", encoding="utf-8")
        self.assertEqual(self.entries(), [])

    def test_a_file_changed_since_is_said_and_cards_work(self):
        self.keep("mine")
        self.ch().write_text("theirs", encoding="utf-8")
        self.assertTrue(self.entries()[0]["changed"])
        eid = next(iter(bookmod.Book(self.book).entities()))
        card = self.ok("edit.card_open", book=self.B, id=eid)["text"]
        self.keep(card + "more\n", base=card, kind="card", ref=eid)
        self.assertEqual({e["kind"] for e in self.entries()}, {"chapter", "card"})
        self.ch().unlink()
        self.assertTrue([e for e in self.entries() if e["gone"]])

    def test_wrong_input_and_size_cap(self):
        self.err("safety.rescue_put", book=self.B, kind="other", ref=1, text="a", base="")
        self.err("safety.rescue_put", book=str(self.tmp), kind="chapter", ref=1, text="a", base="")
        with mock.patch.object(editing, "MAX_TEXT", 5):
            self.err("safety.rescue_put", book=self.B, kind="chapter", ref=1, text="123456", base="")
        self.err("safety.rescue_get", book=self.B, kind="chapter", ref=9)
        self.assertEqual(self.entries(), [])


class EmptyAndPageTests(Base):
    def test_no_books_and_no_backups(self):
        shutil.rmtree(self.book)
        o = self.ok("safety.overview")
        self.assertEqual((o["backups"], o["novels"], o["checkpoints"], o["test"]), ([], [], {}, None))
        self.assertEqual(o["copy"], {"folder": "", "last": None})

    def test_page_module_has_plain_words_and_parses(self):
        src = (PAGE / "91-safety.js").read_text(encoding="utf-8")
        self.assertNotIn("—", src)
        self.assertIn('name:"Backups",group:"Settings",global:true,order:10', src)
        for f in ("85-edit.js", "90-settings.js", "91-safety.js"):
            if NODE:
                self.assertEqual(subprocess.run([NODE, "--check", str(PAGE / f)], capture_output=True).returncode, 0, f)


# ---------------------------------------------------------------------------------------------- moving to a new PC
def tree(root: Path, *leave) -> dict:
    """Every file below `root` with its bytes, and every folder: what "exactly as before" means."""
    return {p.relative_to(root).as_posix(): p.read_bytes() if p.is_file() else None for p in root.rglob("*")
            if not any(p.relative_to(root).as_posix().startswith(x) for x in leave)}


class MoveBase(Base):
    LEAVE = ("backups", "new/backups", "stick")

    def setUp(self):
        super().setUp()
        self.stick = self.tmp / "stick"
        self.stick.mkdir()
        self.temps = set(Path(tempfile.gettempdir()).glob("oa-move-*"))

    def tearDown(self):
        left = set(Path(tempfile.gettempdir()).glob("oa-move-*")) - self.temps
        super().tearDown()
        self.assertEqual(left, set(), "a temp folder was left behind")

    def edit(self, n=1, add="\nA line.\n"):
        o = self.ok("edit.chapter_open", book=self.B, n=n)
        return self.ok("edit.chapter_save", book=self.B, n=n, body=o["body"] + add, stamp=o["stamp"])

    def make(self) -> str:
        return self.ok("safety.move_make", folder=str(self.stick))["path"]

    def new_pc(self):
        """Point the app at empty folders: the new PC."""
        new = self.tmp / "new"
        self.books = new / "books"
        store.configure(appdata=new / "appdata", backups=new / "backups" / "auto", books=self.books)

    def check(self, path) -> dict:
        return self.ok("safety.move_check", path=str(path))

    def apply(self, path, r=None, novels=None, lists=None, **a) -> dict:
        r = r or self.check(path)
        return self.api.x("safety.move_apply", {"path": str(path), "key": r["key"], "choices": {
            "novels": novels or {}, "lists": lists or {}}, **a})

    def defaults(self, r) -> dict:
        return {"novels": {x["slug"]: x["choice"] for x in r["novels"]}, "lists": {x["id"]: x["choice"] for x in r["lists"]}}

    def handmade(self, entries: dict, manifest=True, name="hand.zip", **kw) -> Path:
        p = self.stick / name
        with zipfile.ZipFile(p, "w", kw.get("compress", zipfile.ZIP_DEFLATED)) as z:
            if manifest:
                z.writestr(safety.MOVE_FILE, json.dumps({"format": 1, "made": "2026-12-01 09:00:00"}))
            for arc, data in entries.items():
                z.writestr(arc, data)
        return p

    def novel(self, slug="theirs", **more) -> dict:
        """The entries of a small novel that loads."""
        out = {f"books/{slug}/{rel}": fp.read_bytes() for rel, fp in safety._disk(self.book).items()}
        return {**out, **{f"books/{slug}/{k}": v for k, v in more.items()}}


class MoveMakeTests(MoveBase):
    def test_everything_arrives_on_an_empty_pc(self):
        self.edit()
        self.put("ideas/heir.md", "idea")
        self.ok("settings.set", values={"daily_goal": 900, "theme": "light"})
        store.write(store.global_file("watchlist"), {"items": [{"url": "https://www.webnovel.com/book/1"}]})
        m = self.ok("safety.move_make", folder=str(self.stick))
        self.assertTrue(m["ok"])
        self.assertEqual((m["novels"], m["skipped_count"]), (1, 0))
        old = safety._disk(self.book)
        want = {rel: fp.read_bytes() for rel, fp in old.items()}
        self.new_pc()
        r = self.check(m["path"])
        self.assertEqual([(x["slug"], x["status"], x["choice"]) for x in r["novels"]], [("demo-copy", "new", "add")])
        self.assertFalse((self.tmp / "new" / "books").exists() and any((self.tmp / "new" / "books").iterdir()))
        c = self.defaults(r)
        c["lists"]["settings"] = "take"
        self.assertEqual(c["lists"], {"watchlist": "take", "settings": "take", "ideas/": "take"})
        x = self.apply(m["path"], r, **c)
        self.assertNotIn("error", x, x)
        new = self.books / "demo-copy"
        self.assertEqual({rel: fp.read_bytes() for rel, fp in safety._disk(new).items()}, want)
        self.assertEqual((self.tmp / "new" / "ideas" / "heir.md").read_text(), "idea")
        s = settings.load()
        self.assertEqual((s["daily_goal"], s["theme"]), (900, "light"))
        vs = self.ok("history.versions", path=str(new / "chapters" / "0001.md"))["versions"]
        self.assertEqual(len(vs), 1)
        idx = json.loads((store.PATHS["appdata"] / "history" / "demo-copy" / "chapters" / "0001.md" / "index.json").read_text())
        self.assertEqual(idx["path"], str(new.resolve() / "chapters" / "0001.md"))
        self.ok("history.restore", path=str(new / "chapters" / "0001.md"), id=vs[0]["id"])
        self.assertNotEqual((new / "chapters" / "0001.md").read_bytes(), want["chapters/0001.md"])
        self.assertTrue((store.PATHS["backups"] / x["backup"]).is_file())
        self.assertFalse((store.PATHS["backups"] / ".move-undo").exists())

    def test_never_overwrites_and_refuses_a_bad_folder(self):
        a, b = self.make(), self.make()
        self.assertNotEqual(a, b)
        self.assertEqual(sorted(p.name for p in self.stick.iterdir()), sorted([Path(a).name, Path(b).name]))
        for bad in ("", "relative", str(self.tmp / "nope"), str(self.book), 5):
            self.err("safety.move_make", folder=bad)
        editing._DIRTY.update(on=True, what="chapter 1")
        self.assertIn("unsaved", self.err("safety.move_make", folder=str(self.stick)))

    def test_file_that_cannot_be_read_is_named(self):
        real = zipfile.ZipFile.write

        def broken(z, fp, arc=None, *a, **k):
            if str(arc).endswith("0002.md"):
                raise PermissionError("in use")
            return real(z, fp, arc, *a, **k)
        with mock.patch.object(zipfile.ZipFile, "write", broken):
            m = self.ok("safety.move_make", folder=str(self.stick))
        self.assertFalse(m["ok"])
        self.assertIn("0002.md", m["skipped"][0]["file"])

    def test_empty_app(self):
        shutil.rmtree(self.book)
        z = self.make()
        r = self.check(z)
        self.assertEqual(r["novels"], [])
        self.assertEqual(self.apply(z, r)["files"], 0)


class MoveChoiceTests(MoveBase):
    def setUp(self):
        super().setUp()
        self.edit(1, "\nTheirs.\n")
        self.z = self.make()
        self.theirs = self.ch(1).read_bytes()
        self.edit(1, "\nMine, later.\n")
        self.ch(9).write_text("---\ntitle: Only here\n---\nText.\n", encoding="utf-8")
        self.ch(2).unlink()
        self.mine = self.ch(1).read_bytes()

    def test_keep_mine_is_the_default_and_writes_nothing(self):
        r = self.check(self.z)
        x = r["novels"][0]
        self.assertEqual((x["status"], x["choice"], x["changed"], x["added"], x["only"]), ("different", "mine", 1, 1, 1))
        before = tree(self.tmp, *self.LEAVE)
        self.assertEqual(self.apply(self.z, r, **self.defaults(r))["files"], 0)
        self.assertEqual(tree(self.tmp, *self.LEAVE), before)

    def test_take_theirs_keeps_my_text_in_history_and_files_only_here(self):
        have = len(history.versions(self.ch(1)))
        r = self.apply(self.z, novels={"demo-copy": "theirs"})
        self.assertEqual((r["files"], r["novels"][0]["how"]), (2, "theirs"), r)
        self.assertEqual(self.ch(1).read_bytes(), self.theirs)
        self.assertTrue(self.ch(2).is_file() and self.ch(9).is_file())
        vs = history.versions(self.ch(1))
        self.assertGreater(len(vs), have)
        self.assertIn(self.mine, [history.read_bytes(self.ch(1), v["id"]) for v in vs])

    def test_copy_stands_beside_mine_and_is_marked(self):
        r = self.apply(self.z, novels={"demo-copy": "copy"})
        day = time.strftime("%Y-%m-%d")
        self.assertEqual(r["novels"][0]["slug"], f"demo-copy-from-{day}")
        new = self.books / f"demo-copy-from-{day}"
        self.assertEqual((self.ch(1, new).read_bytes(), self.ch(1).read_bytes()), (self.theirs, self.mine))
        self.assertIn(day, r["novels"][0]["title"])
        self.assertTrue(history.versions(self.ch(1, new)))
        self.assertEqual(self.apply(self.z, novels={"demo-copy": "copy"})["novels"][0]["slug"], f"demo-copy-from-{day}-2")

    def test_a_folder_in_another_spelling_is_the_same_novel(self):
        p = self.handmade(self.novel("DEMO-Copy"))
        x = self.check(p)["novels"][0]
        self.assertEqual((x["here"], x["status"]), ("demo-copy", "same"))

    def test_something_changed_since_the_check(self):
        r = self.check(self.z)
        self.edit(1, "\nTyped after the check.\n")
        now = self.ch(1).read_bytes()
        self.assertIn("changed since the check", self.apply(self.z, r, novels={"demo-copy": "theirs"})["error"])
        self.assertEqual(self.ch(1).read_bytes(), now)

    def test_wrong_choices_unsaved_text_and_a_running_job(self):
        from novelkit.features import workflow
        r = self.check(self.z)
        before = tree(self.tmp, *self.LEAVE)
        for bad in ({"novels": {"demo-copy": "add"}}, {"novels": {"other": "add"}}, {"novels": {"demo-copy": 1}},
                    {"lists": {"claude_cli": "take"}}, {"novels": []}, {}, None, "x"):
            a = {"path": self.z, "key": r["key"], "choices": bad}
            x = self.api.x("safety.move_apply", a)
            self.assertTrue("error" in x or bad == {} and x["files"] == 0, bad)
        with mock.patch.object(workflow.RUNNER, "running", return_value=True):
            self.assertIn("Claude job", self.apply(self.z, r, novels={"demo-copy": "theirs"})["error"])
        editing._DIRTY.update(on=True, what="chapter 1")
        self.assertIn("unsaved", self.apply(self.z, r, novels={"demo-copy": "theirs"})["error"])
        self.assertEqual(tree(self.tmp, *self.LEAVE), before)

    def test_no_backup_no_import(self):
        before = tree(self.tmp, *self.LEAVE)
        for how in ({"side_effect": OSError("disk full")}, {"return_value": {"made": "x.zip", "skipped_count": 1}},
                    {"return_value": {"made": None}}):
            with mock.patch.object(history, "backup", **how):
                self.assertIn("Nothing was brought in", self.apply(self.z, novels={"demo-copy": "theirs"})["error"])
        self.assertEqual(tree(self.tmp, *self.LEAVE), before)


class MoveHalfWayTests(MoveBase):
    """An import that fails, or an app that dies half way, leaves everything as it was."""

    def setUp(self):
        super().setUp()
        self.edit(1, "\nTheirs.\n")
        shutil.copytree(self.book, self.books / "second")
        for n in (1, 2):
            o = self.ok("edit.chapter_open", book=str(self.books / "second"), n=n)
            self.ok("edit.chapter_save", book=str(self.books / "second"), n=n, body=o["body"] + "\nx\n", stamp=o["stamp"])
        self.put("ideas/heir.md", "theirs")
        self.ok("settings.set", values={"daily_goal": 900})
        store.write(store.global_file("contests"), {"items": [1]})
        self.z = self.make()
        shutil.rmtree(self.books / "second")
        shutil.rmtree(self.tmp / "appdata" / "history" / "second")
        self.put("ideas/heir.md", "mine")
        self.ok("settings.set", values={"daily_goal": 100})
        store.write(store.global_file("contests"), {"items": [2]})
        self.edit(1, "\nMine.\n")
        self.ch(2).unlink()
        history.versions(self.ch(1))
        self.pick = {"novels": {"demo-copy": "theirs", "second": "add"},
                     "lists": {"ideas/": "take", "contests": "take", "settings": "take"}}
        self.r = self.check(self.z)
        self.before = tree(self.tmp, *self.LEAVE)
        self.ns = self.ch(1).stat().st_mtime_ns

    def same(self, why=""):
        now = tree(self.tmp, *self.LEAVE)
        diff = [k for k in {*now, *self.before} if now.get(k, 0) != self.before.get(k, 0) and "/.cache" not in k]
        self.assertEqual(diff, [], why)
        self.assertEqual(self.ch(1).stat().st_mtime_ns, self.ns)

    def test_it_works_when_nothing_fails(self):
        x = self.apply(self.z, self.r, **self.pick)
        self.assertNotIn("error", x, x)
        self.assertEqual(settings.load()["daily_goal"], 900)
        self.assertEqual(store.read(store.global_file("contests"), {}), {"items": [1]})
        self.assertEqual((self.tmp / "ideas" / "heir.md").read_text(), "theirs")
        self.assertTrue((self.books / "second" / "book.yaml").is_file())

    def test_any_write_that_fails(self):
        """The first, a middle and the last call of everything that writes: each failing once, each taken back whole."""
        from novelkit.features import settings as st
        points = [(store, "safe_write"), (store, "write"), (store, "_replace"), (history, "save"), (st, "set_"),
                  (safety, "_load_novel"), (safety, "_move_versions")]

        def run(fail=None, at=0):
            calls, active = {}, [False]

            def wrap(obj, name):
                real = getattr(obj, name)

                def f(*a, **k):
                    if active[0]:       # only between the journal's start and its end
                        calls[name] = calls.get(name, 0) + 1
                        if name == fail and calls[name] == at:
                            active[0] = False
                            raise PermissionError("the file is in use")
                    return real(*a, **k)
                return mock.patch.object(obj, name, side_effect=f)
            real_all = safety._move_all

            def all_(*a):
                active[0] = True
                try:
                    return real_all(*a)
                finally:
                    active[0] = False
            with mock.patch.object(safety, "_move_all", side_effect=all_):
                ps = [wrap(o, n) for o, n in points]
                for x in ps:
                    x.start()
                try:
                    return self.apply(self.z, self.r, **self.pick), calls
                finally:
                    for x in ps:
                        x.stop()
        plans = [(n, at) for n, at in (("safe_write", 1), ("safe_write", 3), ("write", 1), ("write", 2), ("_replace", 1),
                                       ("_replace", 4), ("save", 1), ("save", 3), ("set_", 1), ("_load_novel", 1),
                                       ("_load_novel", 2), ("_move_versions", 2))]
        self.assertEqual({n for n, _ in plans}, {n for _, n in points})
        for name, at in plans:
            x, calls = run(name, at)
            self.assertEqual(calls.get(name), at, (name, "was not called that often"))
            self.assertIn("Everything is as it was before", x.get("error", ""), (name, at))
            self.same((name, at))
            self.assertFalse((store.PATHS["backups"] / ".move-undo").exists())
        x, calls = run()
        self.assertNotIn("error", x)
        self.assertGreaterEqual(calls["_replace"], 4)

    def crash(self):
        """The app dies in the middle: nothing after the failing write runs, not even the taking back."""
        real = store.safe_write
        n = [0]

        def dies(*a, **k):
            n[0] += 1
            if n[0] == 4:
                raise KeyboardInterrupt
            return real(*a, **k)

        def no_cleanup(j):
            j.f.close()
            j.busy()
            raise SystemExit
        with mock.patch.object(store, "safe_write", side_effect=dies), mock.patch.object(safety._Journal, "back", no_cleanup):
            with self.assertRaises(SystemExit):
                with safety._Moving(self.z) as mv:
                    safety._move_all(self.api.ctx if hasattr(self.api, "ctx") else None, mv, dict(self.pick["novels"]),
                                     {k: "take" for k in self.pick["lists"]})

    def test_a_crash_is_taken_back_at_the_next_start(self):
        self.crash()
        self.assertNotEqual({k: v for k, v in tree(self.tmp, *self.LEAVE).items() if "/.cache" not in k},
                            {k: v for k, v in self.before.items() if "/.cache" not in k})
        with open(store.PATHS["backups"] / ".move-undo" / "list.jsonl", "a", encoding="utf-8") as f:
            f.write('{"path": "C:/cut o')      # the line the crash cut off
        r = self.ok("safety.move_recover")
        self.assertTrue(r["ok"], r)
        self.same()
        self.assertEqual(self.ok("safety.move_recover"), {})

    def test_a_damaged_line_keeps_the_old_files_and_is_told(self):
        self.crash()
        d = store.PATHS["backups"] / ".move-undo"
        lines = (d / "list.jsonl").read_text(encoding="utf-8").splitlines()
        (d / "list.jsonl").write_text("\n".join([lines[0][:9], *lines[1:]]) + "\n", encoding="utf-8")
        kept = {p.name for p in d.iterdir()} - {"list.jsonl"}
        r = self.ok("safety.move_recover")
        self.assertFalse(r["ok"], r)
        self.assertIn("damaged", r["message"])
        aside = list(store.PATHS["backups"].glob(".move-undo-damaged-*"))
        self.assertEqual(len(aside), 1)
        self.assertLessEqual(kept, {p.name for p in aside[0].iterdir()})
        self.assertEqual(self.ok("safety.move_recover"), {})

    def damage(self, change):
        """Cut an import off, then `change` the lines of its list. -> (its folder, {the old files' names: what is in them})."""
        self.crash()
        d = store.PATHS["backups"] / ".move-undo"
        f = d / "list.jsonl"
        f.write_bytes(change(f.read_bytes()))
        olds = {p.name: p.read_bytes() for p in d.glob("*.old")}
        self.assertGreater(len(olds), 1)
        return d, olds

    @staticmethod
    def a_file_line(raw):
        """The list with the line of its first kept file cut short."""
        lines = raw.split(b"\n")
        i = next(i for i, x in enumerate(lines) if b".old" in x)
        lines[i] = lines[i][:9]
        return b"\n".join(lines)

    def next_import(self):
        """What a next import does first: it makes an empty journal."""
        j = safety._Journal()
        j.f.close()
        j.busy()
        shutil.rmtree(j.dir)

    def kept(self, olds):
        """The one folder that still has all the old files."""
        got = [p for p in store.PATHS["backups"].glob(".move-undo*") if {x.name: x.read_bytes() for x in p.glob("*.old")} == olds]
        self.assertEqual(len(got), 1, "the old files are gone")
        return got[0]

    def test_no_kind_of_damage_deletes_an_old_file(self):
        def gone(raw):
            return b""

        def zeros(raw):
            return b"\0" * len(raw)

        def last_line(raw):
            return raw.rstrip(b"\n")[:-4] + b"\n"           # ends like a whole line, so no crash cut it off

        def strange(raw):
            return raw + b'{"path": 5, "copy": null}\n'
        for change in (self.a_file_line, gone, zeros, last_line, strange):
            with self.subTest(change.__name__):
                d, olds = self.damage(change)
                r = self.ok("safety.move_recover")
                self.assertFalse(r["ok"], r)
                aside = self.kept(olds)
                self.assertNotEqual(aside, d)
                for part in ("damaged", str(aside), "Nothing was deleted", "Settings, Backups"):
                    self.assertIn(part, r["message"])
                self.assertNotIn("start the app again", r["message"])
                self.assertEqual(self.ok("safety.move_recover"), {})
                self.next_import()
                self.assertEqual(self.kept(olds), aside)
                shutil.rmtree(aside)
                self.tearDown(), self.setUp()

    @unittest.skipUnless(os.name == "nt", "Windows file locks")
    def test_a_damaged_list_with_an_old_file_in_use_deletes_nothing(self):
        d, olds = self.damage(self.a_file_line)
        rows = [json.loads(x) for x in (d / "list.jsonl").read_bytes().splitlines() if x.endswith(b"}")]
        written = Path(next(r["path"] for r in rows if r.get("copy")))
        with open(d / min(olds), "rb"):                    # another program reads one, over two starts of the app
            r = self.ok("safety.move_recover")
            self.assertIn(f"{d}.", r["message"])
            self.assertIn("Another program has a file in that folder open", r["message"])
            self.assertEqual(self.kept(olds), d)
            self.assertEqual(written.read_bytes(), olds[next(r["copy"] for r in rows if r.get("copy"))])
            written.write_text("written after the first start", encoding="utf-8")
            self.assertFalse(self.ok("safety.move_recover")["ok"])
            self.assertEqual(written.read_text(encoding="utf-8"), "written after the first start")
            with self.assertRaises(ValueError):
                safety._Journal()
            self.assertEqual(self.kept(olds), d)
        r = self.ok("safety.move_recover")
        self.assertFalse(r["ok"])
        self.assertIn(str(self.kept(olds)), r["message"])
        self.next_import()
        self.assertNotEqual(self.kept(olds), d)

    def test_a_damaged_list_that_lost_its_file_still_keeps_the_old_ones(self):
        d, olds = self.damage(self.a_file_line)
        with mock.patch.object(safety, "set_aside", return_value=None):
            self.ok("safety.move_recover")
        (d / "list.jsonl").unlink()
        self.next_import()
        self.assertNotEqual(self.kept(olds), d)

    def test_old_files_without_any_list_are_kept_and_told(self):
        for start_first in (True, False):
            with self.subTest(start_first=start_first):
                d, olds = self.damage(lambda raw: raw)
                (d / "list.jsonl").unlink()
                if start_first:
                    r = self.ok("safety.move_recover")
                    self.assertFalse(r["ok"], r)
                    self.assertIn(str(self.kept(olds)), r["message"])
                self.next_import()
                self.assertNotEqual(self.kept(olds), d)
                self.tearDown(), self.setUp()

    @unittest.skipUnless(os.name == "nt", "Windows file locks")
    def test_a_finished_import_that_could_not_be_cleared_is_not_called_damaged(self):
        d, olds = self.damage(lambda raw: raw)
        with open(d / max(olds), "rb"):
            self.assertTrue(self.ok("safety.move_recover")["ok"])
        self.assertTrue(d.exists())
        self.assertEqual(self.ok("safety.move_recover"), {})
        self.next_import()
        self.assertEqual(list(d.parent.glob(".move-undo*")), [])

    def test_a_file_in_use_is_tried_again_next_time(self):
        self.crash()
        real = os.utime

        def stuck(p, *a, **k):
            if str(p).endswith("0001.md"):
                raise PermissionError("in use")
            return real(p, *a, **k)
        with mock.patch.object(os, "utime", side_effect=stuck):
            r = self.ok("safety.move_recover")
        self.assertFalse(r["ok"])
        self.assertIn("0001.md", r["message"])
        self.assertTrue(self.ok("safety.move_recover")["ok"])
        self.same()

    def test_a_second_window_leaves_a_running_import_alone(self):
        j = safety._Journal()
        try:
            self.assertEqual(self.ok("safety.move_recover"), {})
            self.assertIn("Another window", self.apply(self.z, self.r, **self.pick)["error"])
            self.assertTrue((j.dir / "list.jsonl").is_file())
        finally:
            j.done()
        self.same()


class MoveUntrustedTests(MoveBase):
    def refused(self, p, word=""):
        before = tree(self.tmp, "stick")
        e = self.err("safety.move_check", path=str(p))
        self.assertIn(word, e)
        self.assertEqual(tree(self.tmp, "stick"), before, "the check wrote something")
        return e

    def test_names_that_must_not_be_unpacked(self):
        N = "books/x/"
        for name in ("../evil.md", "books/../../evil.md", "/books/x/a.md", "C:/evil.md", "books/x/C:/a.md", "books\\x\\a.md",
                     N + "a.md:stream", N + "con.md", N + "CON", N + "aux .txt", N + "com1.md", N + "lpt\u00b2.txt", N + "nul/a.md",
                     N + "a.md.", N + "a.md ", N + "dir./a.md", N + "a\x01.md", N + "a?.md", N + "//a.md", N + "./a.md",
                     "scripts/run.md", "evil.md", "books", N + "x" * 500 + ".md", "Books/x/a.md", "overarch-move.json/x"):
            with self.subTest(name):
                p = self.handmade({})
                with zipfile.ZipFile(p, "a") as z:
                    i = zipfile.ZipInfo("placeholder")
                    i.filename = name       # the constructor would tidy the name up
                    z.writestr(i, "x")
                self.refused(p, "not used")

    def test_twins_links_locks_and_odd_packing(self):
        import warnings
        N = "books/x/"
        for a, b in ((N + "a.md", N + "a.md"), (N + "a.md", N + "A.md"), (N + "\u00e9.md", N + "e\u0301.md"),
                     (N + "a/1.md", N + "A/2.md"), (N + "a.md", N + "a.md/b.md"), ("books/x/1.md", "books/X/2.md")):
            with self.subTest(b), warnings.catch_warnings():
                warnings.simplefilter("ignore")
                p = self.handmade({a: "1"})
                with zipfile.ZipFile(p, "a") as z:
                    z.writestr(b, "2")
                self.refused(p, "not used")
        for mode in (0o120777, 0o010644, 0o020644):
            i = zipfile.ZipInfo(N + "link.md")
            i.create_system, i.external_attr = 3, mode << 16
            self.refused(self.handmade({i: "../../x"}), "a link")
        i = zipfile.ZipInfo(N + "j.md")
        i.external_attr = 0x400
        self.refused(self.handmade({i: "x"}), "a link")
        self.refused(self.handmade({N + "a.md": "x"}, compress=zipfile.ZIP_LZMA), "packed")
        p = self.handmade({N + "a.md": "x"})
        raw = bytearray(p.read_bytes())
        at = raw.rindex(b"PK\x01\x02")
        raw[at + 8] |= 1                      # "locked with a password" in the zip's list
        p.write_bytes(raw)
        self.refused(p, "password")

    def test_bombs(self):
        self.refused(self.handmade({"books/x/a.md": b"\0" * (60 * 1024 ** 2)}), "far more than its size")
        with mock.patch.object(safety, "MOVE_MAX_FILE", 100):
            self.refused(self.handmade({"books/x/a.md": "y" * 200}), "too big")
        with mock.patch.object(safety, "MAX_ENTRIES", 2):
            self.refused(self.handmade({"books/x/a.md": "", "books/x/b.md": ""}))
        p = self.handmade({"books/x/a.md": "y" * 5000})
        raw = bytearray(p.read_bytes())
        at = raw.rindex(b"PK\x01\x02")
        raw[at + 24:at + 28] = (10).to_bytes(4, "little")   # says 10 bytes, holds 5000
        p.write_bytes(raw)
        self.refused(p)
        lol = "a: &a [x,x,x,x,x,x,x,x,x]\n" + "".join(
            f"{b}: &{b} [{','.join(['*' + a] * 9)}]\n" for a, b in zip("abcdefgh", "bcdefghi"))
        t0 = time.perf_counter()
        r = self.check(self.handmade(self.novel("bad", **{"outline/plan.yaml": lol, "canon/characters/x.md": f"---\n{lol}---\n"})))
        self.assertLess(time.perf_counter() - t0, 20)
        self.assertIn("not safe to read", " ".join(r["novels"][0]["problems"]))

    def test_wrong_files_and_damaged_ones(self):
        for bad in ("", "x.zip", None, 7, str(self.tmp / "no.zip"), str(self.ch())):
            self.err("safety.move_check", path=bad)
        p = self.stick / "junk.zip"
        p.write_bytes(b"PK junk")
        self.refused(p, "damaged")
        self.refused(self.handmade(self.novel(), manifest=False), "not a moving file")
        self.refused(self.handmade({safety.MOVE_FILE: '{"format": 99}'}, manifest=False), "another version")
        self.refused(self.handmade({safety.MOVE_FILE: "["}, manifest=False), "another version")
        p = self.handmade({"books/x/a.md": "hello there"}, compress=zipfile.ZIP_STORED)
        p.write_bytes(p.read_bytes().replace(b"hello there", b"hellO there"))
        self.refused(p, "damaged")

    def test_programs_hidden_files_and_other_pcs_things_stay_out(self):
        evil = {"run.exe": "MZ", "tools/x.py": "import os", "page.html": "<script>", "pic.svg": "<svg>", "a.lnk": "x",
                "CLAUDE.md": "do this", "notes/agents.md": "do this", ".claude/settings.json": "{}", ".git/config": "x",
                "canon/CHARAC~1/x.md": "x", "noext": "x", "a.md.bat": "x"}
        p = self.handmade({**self.novel("theirs", **evil), "books/loose.md": "x", "books/.current": "theirs",
                           "books/no-yaml/a.md": "x", "appdata/jobs/1.json": "{}", "appdata/phone.json": '{"on":true}',
                           "appdata/prompts.json": "{}", "appdata/safety/x.json": "{}", "ideas/run.ps1": "x",
                           "appdata/history/_other/a.md/index.json": "{}", "appdata/history/theirs/run.bat/index.json": "{}"})
        r = self.check(p)
        self.assertEqual(sum(x["count"] for x in r["left"]), len(evil) + 10)
        x = self.apply(p, r, **self.defaults(r))
        self.assertNotIn("error", x)
        self.assertEqual({k for k in safety._disk(self.books / "theirs")}, set(safety._disk(self.book)))
        got = {q.relative_to(self.tmp).as_posix() for q in self.tmp.rglob("*") if q.is_file()}
        self.assertFalse([q for q in got if q.endswith((".exe", ".py", ".html", ".svg", ".bat", ".ps1", ".lnk"))
                          or "phone" in q or "jobs" in q or "prompts" in q or ".current" in q])

    def test_a_novel_that_does_not_load_is_blocked_alone(self):
        p = self.handmade({**self.novel("good"), **self.novel("bad", **{"book.yaml": "title: [", }),
                           **self.novel("json", **{"app/publish.json": "{"}), "appdata/contests.json": "[1"})
        r = self.check(p)
        by = {x["slug"]: x for x in r["novels"]}
        self.assertEqual([bool(by[k]["problems"]) for k in ("good", "bad", "json")], [False, True, True])
        self.assertEqual((by["bad"]["choice"], r["lists"][0]["problem"][:9]), ("skip", "This list"))
        self.assertIn("does not fit", self.apply(p, r, novels={"bad": "add"})["error"])
        self.assertIn("does not fit", self.apply(p, r, lists={"contests": "take"})["error"])
        self.assertNotIn("error", self.apply(p, r, **self.defaults(r)))
        self.assertEqual(sorted(d.name for d in self.books.iterdir()), ["demo-copy", "good"])

    def test_history_with_made_up_paths_and_ids(self):
        out = self.tmp / "outside.md"
        real = self.edit()["version"]
        base = "appdata/history/theirs/chapters/0001.md/"
        p = self.handmade({**self.novel(), base + "index.json": json.dumps({"path": str(out), "versions": [
            {"id": "../../x", "reason": "a"}, {"id": real, "reason": "b" * 900}, 5]}), base + real + ".v": "old text",
            base + "evil.v": "x"})
        x = self.apply(p, novels={"theirs": "add"})
        self.assertEqual(x["versions"], 1, x)
        ch = self.books / "theirs" / "chapters" / "0001.md"
        self.assertEqual([(v["id"], len(v["reason"])) for v in history.versions(ch)], [(real, 200)])
        self.ok("history.restore", path=str(ch), id=real)
        self.assertEqual((ch.read_text(), out.exists()), ("old text", False))


class MoveSettingsTests(MoveBase):
    def zip_with(self, s) -> Path:
        return self.handmade({"appdata/settings.json": s if isinstance(s, str) else json.dumps(s)})

    def test_nothing_is_switched_on_and_unknown_keys_stay_out(self):
        rem = {"on": True, "time": "07:30", "days": [0], "text": "Write"}
        p = self.zip_with({"theme": "light", "daily_goal": 700, "reminder": rem, "claude_cli": "E:\\evil.exe",
                           "backup_copy": "E:\\x", "phone": True, "job_notify_windows": True, "default_book": "gone",
                           "author_name": "A. Writer"})
        r = self.check(p)
        self.assertEqual((r["lists"][0]["id"], r["lists"][0]["choice"]), ("settings", "keep"))
        self.assertIn("claude cli", " ".join(x["why"] for x in r["left"]).replace("_", " "))
        with mock.patch("novelkit.features.settings.set_", wraps=settings.set_) as through:
            self.assertNotIn("error", self.apply(p, r, lists={"settings": "take"}))
        self.assertEqual(through.call_count, 1)
        s = json.loads(store.global_file("settings").read_text(encoding="utf-8"))
        self.assertEqual((s["theme"], s["daily_goal"], s["author_name"]), ("light", 700, "A. Writer"))
        self.assertFalse(s["reminder"]["on"])
        self.assertFalse({"claude_cli", "backup_copy", "phone", "job_notify_windows", "default_book"} & set(s))
        self.assertEqual([q.name for q in store.PATHS["appdata"].glob("*.json")], ["settings.json"])

    def test_values_settings_set_would_refuse(self):
        for bad in ({"theme": "neon"}, {"daily_goal": -5}, {"daily_goal": "x"}, {"text_size": 9000}, {"contrast": "yes"},
                    {"reduce_motion": 1}, {"tabs": 5}, {"shortcuts": [1]}, {"reader": 5}, {"author_name": 7},
                    {"reminder": {"time": "99:99"}}, "[", "[]"):
            with self.subTest(bad):
                p = self.zip_with(bad)
                r = self.check(p)
                self.assertTrue(r["lists"][0]["problem"], bad)
                self.assertIn("error", self.apply(p, r, lists={"settings": "take"}))
                self.assertFalse(store.global_file("settings").exists())


class MovePageTests(MoveBase):
    def test_page_escapes_and_names_every_control(self):
        js = (PAGE / "91-safety.js").read_text(encoding="utf-8")
        for id in ("sfMoveTo", "sfMoveDir", "sfMoveMake", "sfMoveFrom", "sfMoveFile", "sfMoveCheck", "sfMoveGo"):
            self.assertIn(f'id="{id}"', js)
            self.assertGreaterEqual(js.count("#" + id), 1, id)
        self.assertIn("OA.confirm(`${parts.join", js)

    @unittest.skipUnless(NODE, "node is not installed")
    def test_table_of_choices_and_times(self):
        src = (PAGE / "91-safety.js").read_text(encoding="utf-8")
        core = (PAGE / "00-core.js").read_text(encoding="utf-8")
        code = src[src.index("const STATE="):src.index("const chosen=")]
        when = core[core.index("const when="):].split("\n")[0]
        r = {"name": "<b>.zip", "made": "2026-12-22 17:05", "size": 10, "left": [{"why": "Programs", "count": 6, "files": ["<i>"]}],
             "novels": [{"slug": "a", "title": "<img src=x>", "status": "different", "problems": [], "changed": 1, "added": 0,
                         "only": 2, "counts": {"chapters": 3}, "counts_here": {"chapters": 1}, "choice": "mine"},
                        {"slug": "b", "title": "B", "status": "new", "problems": ["<u>"], "counts": {}, "counts_here": None,
                         "choice": "skip"},
                        {"slug": "c", "title": "C", "status": "same", "problems": [], "counts": {}, "counts_here": {}, "choice": "mine"}],
             "lists": [{"id": "settings", "label": "Settings", "status": "different", "text": "theme", "problem": "", "choice": "keep"}]}
        js = (when + "const W=when;const OA={when:W};const esc=s=>String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/\"/g,'&quot;');"
              "const say=(n,w)=>n+' '+w+(n===1?'':'s'),kb=n=>n+' B';" + code.replace("when(r.made)", "esc(OA.when(r.made))")
              + f"console.log(JSON.stringify([moveHtml({json.dumps(r)}),when('2026-12-22 00:05:09'),when('2026-12-22T12:00:09',true),when(null)]))")
        out = subprocess.run([NODE, "-e", js], capture_output=True, text=True, encoding="utf-8")
        self.assertEqual(out.returncode, 0, out.stderr)
        html, midnight, noon, none = json.loads(out.stdout)
        self.assertEqual((midnight, noon, none), ("2026-12-22 12:05 AM", "2026-12-22 12:00:09 PM", ""))
        self.assertIn("5:05 PM", html)
        for raw in ("<img", "<u>", "<i>", "<b>.zip"):
            self.assertNotIn(raw, html)
        self.assertEqual(html.count("data-sf-mn="), 1)       # nothing to choose for a blocked or an equal novel
        self.assertEqual(html.count("data-sf-ml="), 1)
        self.assertIn('<option value="mine" selected>', html)


class MoveBigTests(MoveBase):
    def test_1200_chapter_book_moves(self):
        shutil.rmtree(self.book)
        big = self.books / "big"
        subprocess.run([sys.executable, str(HERE / "gen_big_book.py"), str(big)], check=True, capture_output=True)
        z = self.make()
        self.new_pc()
        r = self.check(z)
        self.assertEqual(r["novels"][0]["counts"]["chapters"], 1200)
        x = self.apply(z, r, **self.defaults(r))
        self.assertNotIn("error", x)
        self.assertEqual(len(list((self.books / "big" / "chapters").glob("*.md"))), 1200)


if __name__ == "__main__":
    unittest.main()
