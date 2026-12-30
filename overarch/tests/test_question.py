"""The first-start question: once, whatever happens. The logic of hub/linking.py with the real storage of
Overarch's window and a made-up Claude. The page's side is in window_link.py."""
import json
import os
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

sys.path.insert(0, os.environ.get("OVERARCH_CODE") or str(Path(__file__).resolve().parent.parent))
from hub import linking  # noqa: E402
from hub.window import Hub  # noqa: E402


class FakeClaude:
    here, linked, works, note, bang, dies = True, False, True, "", False, False
    env: dict = {}  # an unknown home: no app of Claude is looked at

    def state(self):
        return {"claude": self.here, "linked": self.linked, "note": self.note}

    def start(self, data, stay):
        """The helper program, over at once."""
        r = {"tested": self.works, **self.link()}
        (data / "link").mkdir(exist_ok=True)
        said = {"pid": 7, "step": "waiting"} if self.dies else {"pid": 7, "step": "done", "result": r}
        (data / "link" / "restart.json").write_text(json.dumps(said))
        return mock.Mock(pid=7, returncode=1, poll=lambda: 1)

    def link(self):
        if self.bang:
            raise RuntimeError("the program ended here")
        self.linked = self.linked or self.works
        return {"ok": self.works, **self.state(), "text": "x"}

    def unlink(self):
        self.linked = False
        return {"ok": True, **self.state(), "text": "x"}


class Store:
    """Only what Linking uses of the window: the folder and the real reading and writing."""
    _read, _write = Hub._read, Hub._write

    def __init__(self, data):
        self.data, self.lines = data, []

    def log(self, text):
        self.lines.append(text)


class Question(unittest.TestCase):
    def setUp(self):
        t = tempfile.TemporaryDirectory()
        self.addCleanup(t.cleanup)
        self.data, self.c = Path(t.name), FakeClaude()
        self.file = self.data / linking.FILE

    def start(self):
        """A new start of Overarch on the same data folder."""
        return linking.Linking(Store(self.data), lambda: self.c)

    def click(self, l, word="link"):
        self.assertEqual(l.do(word), {"busy": True})
        h = l.do("how")
        self.assertEqual((h["step"], l.do("how")), ("done", {}))
        return h["result"]

    def never_again(self):
        for _ in range(2):
            self.assertFalse(self.start().do("ask")["ask"])

    def test_first_start_asks_and_a_crash_does_not_bring_it_back(self):
        self.assertTrue(self.start().do("ask")["ask"])
        self.assertTrue(json.loads(self.file.read_text())["shown"])   # noted before the page has anything to show
        self.never_again()                                            # nothing was answered: closed, Escape, a crash

    def test_after_yes_and_unlink(self):
        l = self.start()
        l.do("ask")
        self.click(l)
        self.never_again()
        self.assertEqual(self.start().do("state")["note"], "")
        l.do("unlink")
        self.never_again()
        s = self.start().do("state")
        self.assertEqual((s["linked"], s["note"]), (False, ""))

    def test_after_a_failed_setup(self):
        self.c.works = False
        l = self.start()
        l.do("ask")
        self.click(l)
        self.never_again()
        self.assertEqual(self.start().do("state")["note"], linking.FAILED)
        self.c.works = True
        self.click(self.start())
        self.assertTrue(self.start().do("state")["linked"])

    def test_a_setup_that_ends_in_the_middle(self):
        self.c.bang = True
        l = self.start()
        l.do("ask")
        with self.assertRaises(RuntimeError):
            l.do("link")
        self.never_again()

    def test_the_helper_ends_in_the_middle(self):
        l = self.start()
        l.do("ask")
        self.c.dies = True
        r = self.click(l)
        self.assertEqual((r["ok"], r["text"]), (False, linking.ENDED))
        self.assertIn("helper ended", "".join(l.hub.lines))
        self.never_again()

    def test_without_a_restart(self):
        l = self.start()
        self.assertTrue(self.click(l, "stay")["ok"])
        self.assertTrue(self.start().do("state")["linked"])

    def test_the_box_says_what_is_there_now(self):
        l = self.start()
        l.do("ask")
        self.click(l)
        self.c.linked = False                                          # taken out by hand in Claude's settings
        self.assertEqual(self.start().do("state")["note"], linking.GONE)
        self.c.linked = True
        self.assertEqual(self.start().do("state")["linked"], True)

    def test_no_claude_at_the_first_start(self):
        self.c.here, self.c.note = False, "none"
        s = self.start().do("ask")
        self.assertEqual((s["ask"], s["claude"]), (True, False))
        self.c.here, self.c.note = True, ""                            # Claude is installed later
        self.never_again()

    def test_linked_already(self):
        self.c.linked = True
        self.assertFalse(self.start().do("ask")["ask"])
        self.c.linked = False
        self.never_again()

    def test_a_damaged_file(self):
        for word in ("state", "link", "unlink"):
            self.file.write_text("{dam")
            self.click(self.start()) if word == "link" else self.start().do(word)
            self.never_again()
            self.assertTrue(json.loads(self.file.read_text())["shown"])

    def test_a_file_that_cannot_be_read_now(self):
        self.file.mkdir()
        with mock.patch("hub.window.time.sleep"):
            self.never_again()
            self.start().do("state")
            hub = Store(self.data)
            linking.Linking(hub, lambda: self.c).do("state")
        self.assertTrue(self.file.is_dir())
        self.assertIn("Error", "".join(hub.lines))

    def test_no_note_no_question(self):
        with mock.patch.object(Store, "_write", lambda *a: None):
            self.assertFalse(self.start().do("ask")["ask"])

    def test_a_hidden_hub_has_no_claude(self):
        self.assertIsNone(linking.Linking(Store(self.data)).do("ask"))


if __name__ == "__main__":
    unittest.main()
