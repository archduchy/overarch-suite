"""Which files the tools may touch: path tricks, links, names for keys, an old file kept, and what is said when it is no."""
import json
import os
import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent))
sys.dont_write_bytecode = True
from link import folders  # noqa: E402
from link.safe import Refused  # noqa: E402

PNG = b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR" + (7).to_bytes(4, "big") + (5).to_bytes(4, "big") + b"\x08\x06\x00\x00\x00"


def junction(link: Path, to: Path) -> None:
    subprocess.run(["cmd", "/c", "mklink", "/J", str(link), str(to)], check=True, capture_output=True)


class Folders(unittest.TestCase):
    def setUp(self):
        self.t = Path(os.path.realpath(tempfile.mkdtemp(prefix="ovbase-")))
        self.root, self.game, self.other = self.t / "overarch", self.t / "my gäme", self.t / "other"
        for d in (self.root, self.game / "art", self.other):
            d.mkdir(parents=True)
        (self.game / "a.txt").write_text("old", "utf-8")
        (self.other / "secret.txt").write_text("s", "utf-8")
        folders.begin(self.root, str(self.game), guarded=([], []))

    def tearDown(self):
        shutil.rmtree(self.t, ignore_errors=True)

    def no(self, p, *words, write=True):
        for f in ((folders.read_path, folders.write_path) if write else (folders.read_path,)):
            with self.assertRaises(Refused, msg=f"{f.__name__} {p!r}") as e:
                f(p)
            for w in words:
                self.assertIn(w, str(e.exception))

    def test_good(self):
        self.assertEqual(folders.read_path("a.txt"), self.game / "a.txt")
        self.assertEqual(folders.read_path(str(self.game / "A.TXT")).read_text(), "old")
        self.assertEqual(folders.write_path("art/new/ü → x.png"), self.game / "art/new/ü → x.png")
        d = self.game.as_posix()
        self.assertEqual(folders.read_path(f"/{d[0].lower()}{d[2:]}/a.txt"), self.game / "a.txt")  # as Git Bash writes it

    def test_tricks(self):
        for p in ("../other/secret.txt", "art/../../other/secret.txt", str(self.other / "secret.txt")):
            self.no(p, "outside the folders", self.game.as_posix(), "folders.json", "Only the owner")
        for p in ("", " ", "a.txt:x", "a.txt::$DATA", "\\\\server\\share\\a.txt", "//server/share/a.txt", "\\\\?\\" + str(self.game / "a.txt"),
                  "\\\\.\\C:", "\\a.txt", "C:a.txt", "a.txt.", "a.txt ", "art./x.txt", "NUL", "con.txt", "art/COM1", "aux.png", "a\0.txt", "a\n.txt",
                  "a*.txt", "x" * 5000, 5):
            self.no(p)

    def test_links(self):
        junction(self.game / "way", self.other)
        self.no("way/secret.txt", "outside the folders", "it leads to")
        self.no("way/new.txt", "outside the folders")

    def test_a_link_to_a_file(self):
        """Without the right to make a real one, Windows' answer where it leads is made up for this one file."""
        link, real = str(self.game / "l.txt"), os.path.realpath
        try:
            os.symlink(self.other / "secret.txt", link)
            print("\nNOTE  a link to a file: checked with a real one", file=sys.stderr)
        except OSError as e:
            if e.winerror != 1314:
                raise
            Path(link).write_text("x", "utf-8")
            print("\nNOTE  a link to a file: checked with a made-up one, this account may not make links", file=sys.stderr)
            p = mock.patch.object(os.path, "realpath", lambda p, **k: str(self.other / "secret.txt") if os.path.normcase(str(p)) == os.path.normcase(link) else real(p, **k))
            p.start()
            self.addCleanup(p.stop)
        self.no("l.txt", "outside the folders", "it leads to")

    def test_an_old_copy_that_cannot_be_removed_is_said(self):
        folders.write_path("a.txt", True)
        with mock.patch.object(folders, "KEPT_CAP", 0), mock.patch.object(folders.os, "remove", side_effect=PermissionError("in use")), \
                mock.patch.object(folders, "log") as log:
            folders.write_path("a.txt", True)
        self.assertIn("in use", log.call_args[0][0])

    def test_closed_names(self):
        for p in (".env", ".env.local", "x.key", "X.PEM", ".credentials.json", ".git/config", "art/.GIT/x", ".ssh/id_rsa", ".claude/settings.json"):
            self.no(p, "never")

    def test_own_parts(self):
        folders.begin(self.root, str(self.root), guarded=([], []))
        for p in ("data/link/folders.json", "data/x.txt"):
            self.no(p, "own parts")
        for p in ("link/tools.py", "hub/x.py", "apps.json", "shell/x.js", "icon/x.ico", "logo/x.svg", "backups/x/y.py", "release/x.py"):
            with self.assertRaises(Refused):
                folders.write_path(p)
        self.assertTrue(str(folders.write_path("data/link/out/x.txt")).endswith("x.txt"))

    def test_the_installers_lists(self):
        """Beside Overarch's own folder lies what the installer and the update notice go by. A session may work in the folder above both."""
        lists = self.t / "Setup files"
        lists.mkdir()
        (lists / "installed.json").write_text("{}", "utf-8")
        junction(self.game / "way", lists)
        for work in (self.t, lists, self.game):
            folders.begin(self.root, str(work), guarded=([], []))
            for p in ("Setup files/installed.json", "setup FILES/accepted.json", "Setup files/new/x.txt", "other/../Setup files/x.png", "way/x.txt"):
                p = str(self.game / p if p.startswith("way") else self.t / p)
                for write in (lambda: folders.write_path(p, True), lambda: folders.write_path(p, dry=True), lambda: folders.write(p, "x", True), lambda: folders.write_folder(p)):
                    with self.subTest(work=work.name, p=p), self.assertRaises(Refused) as e:
                        write()
                    self.assertIn("outside the folders" if work == self.game else "the installer keeps", str(e.exception))
        self.assertEqual([(f.name, f.read_text("utf-8")) for f in lists.iterdir()], [("installed.json", "{}")])
        folders.begin(self.root, str(self.t), guarded=([], []))
        self.assertEqual(folders.read_path("Setup files/installed.json"), lists / "installed.json")  # reading it is fine
        for p in ("Setup files 2/x.txt", "other/Setup files/x.txt"):
            self.assertEqual(folders.write_path(p), self.t / p)

    def test_owner_list(self):
        f = self.root / "data/link/folders.json"
        f.parent.mkdir(parents=True)
        f.write_text(json.dumps({"folders": [str(self.other), "D:/", str(self.t / "gone")]}), "utf-8-sig")
        self.assertEqual(folders.read_path(str(self.other / "secret.txt")).read_text(), "s")
        self.assertEqual(len(folders.wrong()), 2)
        f.write_text("{nonsense", "utf-8")
        self.no(str(self.other / "secret.txt"), "outside")
        self.assertIn("damaged", folders.wrong()[0])

    def test_too_wide(self):
        home = os.path.expanduser("~")
        for p in ("C:\\", home, os.path.dirname(home), os.path.join(home, ".claude"), os.environ["APPDATA"], os.environ["SystemRoot"],
                  os.path.join(os.environ["SystemRoot"], "System32"), os.environ["ProgramFiles"]):
            folders.begin(self.root, p)
            self.assertIsNone(folders.project(), p)
            self.assertIn("can't be the project folder", folders.no_project())
            with self.assertRaises(Refused):
                folders.begin(self.root, p, strict=True)
        folders.begin(self.root, home)
        folders.roots([Path(home).as_uri(), Path("C:\\").as_uri(), "http://x/y", "file://server/share", None, 7])
        self.assertIsNone(folders.project())
        folders.begin(self.root, home, guarded=([], [os.path.realpath(home)]))
        folders.roots([self.game.as_uri(), self.other.as_uri()])
        self.assertEqual(folders.project(), self.game)
        self.assertEqual(folders.no_project(), "")
        self.assertEqual(folders.read_path("a.txt"), self.game / "a.txt")
        self.assertEqual(folders.read_path(str(self.other / "secret.txt")).read_text(), "s")
        folders.roots([])
        self.no("a.txt", write=False)
        self.assertIn("out", folders.write_path("a.txt").parts)  # no project: beside the other results

    def test_overwrite(self):
        with self.assertRaises(Refused) as e:
            folders.write_path("a.txt")
        self.assertIn("a-2.txt", str(e.exception))
        self.assertEqual((self.game / "a.txt").read_text(), "old")
        with folders.listen() as call:
            r = folders.write("a.txt", b"new", overwrite=True)
        self.assertEqual((self.game / "a.txt").read_bytes(), b"new")
        d, = call.files()
        self.assertEqual((d["path"], Path(d["kept"]).read_text()), (r["path"], "old"))
        self.assertIn("/data/link/kept/", d["kept"])
        self.assertEqual([p.name for p in self.game.iterdir() if ".part" in p.name], [])

    def test_answer(self):
        r = folders.write("p.png", PNG)
        self.assertEqual((r["bytes"], r["width"], r["height"]), (len(PNG), 7, 5))
        self.assertTrue(os.path.isabs(r["path"]))
        r = folders.write(None, "x → ü", name="list.txt")
        self.assertIn("/data/link/out/", r["path"].replace("\\", "/"))
        self.assertEqual(Path(r["path"]).read_text("utf-8"), "x → ü")

    def test_dry(self):
        folders.write_path("deep/down/x.txt", dry=True)
        self.assertFalse((self.game / "deep").exists())
        with self.assertRaises(Refused):
            folders.read_path("a.txt", endings=(".png",))


if __name__ == "__main__":
    unittest.main()
