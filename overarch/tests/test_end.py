"""How the link ends and stops: the setup's mark (data/link.stop), and a call that Claude takes back."""
import json
import os
import queue
import signal
import subprocess
import sys
import threading
import time
import unittest
from types import SimpleNamespace
from unittest import mock

from bench import LINK, World, put

sys.path.insert(0, str(LINK.parent))
from link import safe  # noqa: E402


class StopMark(unittest.TestCase):
    def setUp(self):
        self.w = World()
        self.addCleanup(self.w.clean)
        self.w.app("easel")
        self.mark = self.w.over / "data" / "link.stop"

    def test_it_ends_when_the_setup_asks(self):
        c = self.w.client()
        self.addCleanup(c.p.kill)
        c.hello()
        time.sleep(1.5)
        self.assertIsNone(c.p.poll())
        put(self.mark, "x")
        self.assertEqual(c.p.wait(6), 0)
        time.sleep(0.2)
        self.assertIn("being updated or removed", b"".join(c.err).decode())

    def test_a_new_one_does_not_stay_on(self):
        put(self.mark, "x")
        c = self.w.client()
        self.addCleanup(c.p.kill)
        self.assertEqual(c.p.wait(15), 0)

    def test_a_mark_left_behind_is_ignored(self):
        put(self.mark, "x")
        old = time.time() - 601
        os.utime(self.mark, (old, old))
        c = self.w.client()
        self.addCleanup(c.p.kill)
        c.hello()
        time.sleep(2.5)
        self.assertEqual(c.ask("ping")["result"], {})
        self.assertEqual(c.end(), 0)


class Helper(unittest.TestCase):
    def run_(self, code):
        with mock.patch.object(safe, "log") as log:
            out = safe.run([sys.executable, "-c", code], LINK, 30)
        return out, [c[0][0] for c in log.call_args_list]

    def test_a_helper_that_never_stops_talking_is_ended(self):
        t0 = time.monotonic()
        with mock.patch.object(safe, "OUT_CAP", 1_000_000), self.assertRaisesRegex(safe.Refused, "too large"):
            self.run_("import sys\nwhile True: sys.stdout.write('x' * 65536)")
        self.assertLess(time.monotonic() - t0, 20)

    def test_a_long_talk_both_ways(self):
        """Input, answer and errors larger than a pipe holds, at the same time."""
        with mock.patch.object(safe, "log") as log:
            out = safe.run([sys.executable, "-c", "import sys; sys.stderr.write('e' * 3_000_000); d = sys.stdin.read(); sys.stdout.write(d)"], LINK, 60, feed="ü" * 1_000_000)
        self.assertEqual(out, "ü" * 1_000_000)
        self.assertEqual(len(log.call_args[0][0]), 2000)

    def test_what_a_helper_says_beside_its_answer_is_in_the_log(self):
        self.assertEqual(self.run_("import sys; print('yes', end=''); print('a.ttf is damaged', file=sys.stderr)"), ("yes", ["a.ttf is damaged"]))
        self.assertEqual(self.run_("print('yes', end='')"), ("yes", []))

    def test_a_guard_that_did_not_hold_says_so(self):
        j = safe.Job(SimpleNamespace(_handle=0))
        self.addCleanup(j.close)
        self.assertTrue(j.loose)
        p = subprocess.Popen([sys.executable, "-c", "input()"], stdin=subprocess.PIPE, creationflags=safe.NO_CONSOLE)
        j = safe.Job(p)
        self.assertEqual(j.loose, "")
        j.close()
        self.assertNotEqual(p.wait(10), None)
        p.stdin.close()


class Cancel(unittest.TestCase):
    def test_a_call_taken_back_gets_no_answer(self):
        w = World()
        self.addCleanup(w.clean)
        d = w.app("slow", mode={"delay": 12, "life": 20})
        c = w.client()
        self.addCleanup(c.p.kill)

        def end_the_app():
            for pid in (d / "pids.txt").read_text().split() if (d / "pids.txt").exists() else []:
                try:
                    os.kill(int(pid), signal.SIGTERM)  # started by this test
                except OSError:
                    pass
        self.addCleanup(end_the_app)
        c.hello()

        def send(i, method, **params):
            c.raw(json.dumps({"jsonrpc": "2.0", **({"id": i} if i else {}), "method": method, "params": params}).encode())
        send("one", "tools/call", name="open_app", arguments={"app": "slow", "even_over_studio": True})  # a real Studio may be open on this PC
        for _ in range(100):
            if (d / "pids.txt").exists():
                break
            time.sleep(0.1)
        self.assertTrue((d / "pids.txt").exists(), "the app was not started")
        send("one", "tools/call", name="apps", arguments={})
        self.assertEqual(c.next()["error"]["code"], -32600)  # it is running: its id is taken
        send(None, "notifications/cancelled", requestId="another")
        send(None, "notifications/cancelled", requestId=["one"])
        time.sleep(1)
        send("one", "tools/call", name="apps", arguments={})
        self.assertEqual(c.next()["error"]["code"], -32600)  # neither of those stopped it
        send(None, "notifications/cancelled", requestId="one", reason="changed my mind")
        time.sleep(1.5)
        send("two", "ping")
        self.assertEqual(c.next()["id"], "two")  # nothing came for "one"
        send("one", "tools/call", name="apps", arguments={})
        self.assertIn("slow: Slow", c.next()["result"]["content"][0]["text"])  # its id is free, long before the app is up
        with self.assertRaises(queue.Empty):
            c.next(1)
        self.assertEqual(c.end(), 0)

    def test_a_helper_ends_with_its_call(self):
        w = World()
        self.addCleanup(w.clean)
        beat = w.root / "beat.txt"
        code = "import sys, time\nwhile True:\n    open(sys.argv[1], 'a').write('.')\n    time.sleep(0.05)"
        flag = threading.Event()
        stopped = []

        def stop():  # only once the helper really runs
            end = time.monotonic() + 30
            while not (beat.exists() and beat.stat().st_size) and time.monotonic() < end:
                time.sleep(0.05)
            stopped.append(time.monotonic())
            flag.set()
        threading.Thread(target=stop, daemon=True).start()
        with self.assertRaises(safe.Refused):
            safe.run([sys.executable, "-c", code, str(beat)], w.root, 60, cancel=flag)
        self.assertLess(time.monotonic() - stopped[0], 5)
        n = beat.stat().st_size
        self.assertGreater(n, 0)
        time.sleep(0.5)
        self.assertEqual(beat.stat().st_size, n)


if __name__ == "__main__":
    unittest.main()
