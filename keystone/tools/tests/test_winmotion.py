"""The pure parts of the window-motion stage (tools/novelkit/winmotion.py): the curve
and duration shared with the page, the morph path, the cross-over, READY and the end, and the second-click race."""
import re
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parent))
import _log_guard  # noqa: E402,F401  (this run's app.log is a temp file)
from tools.novelkit import winmotion as wm  # noqa: E402

PAGE = Path(wm.__file__).resolve().parent / "page"


class Tokens(unittest.TestCase):
    def test_curve_and_duration_come_from_the_page(self):
        js = (PAGE / "95-motion.js").read_text(encoding="utf-8")
        css = (PAGE / "95-motion.css").read_text(encoding="utf-8")
        ease = re.search(r'const\s+EASE\s*=\s*"cubic-bezier\(([^)]*)\)"', js).group(1)
        self.assertEqual(wm.motion_tokens()["ease"], [float(x) for x in ease.split(",")])
        warp = re.search(r"--oa-t-warp\s*:\s*(\d+)ms", css).group(1)
        self.assertEqual(wm.DUR_MS, float(warp))

    def test_missing_page_falls_back(self):
        with mock.patch.object(wm, "_problems", []) as told, mock.patch.object(wm.sys, "stderr", None):
            t = wm.motion_tokens(Path("Z:/nowhere"))
        self.assertIn("FileNotFoundError", told[0])
        self.assertEqual(t, {"ease": [0.35, 0.0, 0.15, 1.0], "ms": 440.0})


class Curve(unittest.TestCase):
    def test_ends_and_monotonic(self):
        f = wm.bezier(.35, 0, .15, 1)
        self.assertEqual(f(0), 0.0)
        self.assertEqual(f(1), 1.0)
        prev = 0.0
        for i in range(1, 200):
            v = f(i / 200)
            self.assertGreaterEqual(v, prev - 1e-9)
            prev = v

    def test_linear_and_known_point(self):
        lin = wm.bezier(0, 0, 1, 1)
        for x in (0.1, 0.37, 0.8):
            self.assertAlmostEqual(lin(x), x, places=5)
        # the page's note: EASE at half the time is .81 (95-motion.js, LEAVEJ)
        self.assertAlmostEqual(wm.EASE(0.5), 0.81, delta=0.02)

    def test_lerp_rect_ends_exactly(self):
        r0, r1 = (100, 100, 1500, 1000), (0, 0, 2560, 1440)
        self.assertEqual(wm.lerp_rect(r0, r1, 0), r0)
        self.assertEqual(wm.lerp_rect(r0, r1, 1), r1)
        self.assertEqual(wm.lerp_rect(r0, r1, 1.3), r1)
        mid = wm.lerp_rect(r0, r1, 0.5)
        self.assertEqual(mid, (50, 50, 2030, 1220))


class Plan(unittest.TestCase):
    D = 440.0

    def test_not_ready_never_done(self):
        for t in (0, 200, 440, 2000):
            p = wm.frame_plan(t, self.D, None, False)
            self.assertFalse(p["done"])
            self.assertEqual(p["a"], 0.0)

    def test_cross_over_in_last_40_percent(self):
        p = wm.frame_plan(0.5 * self.D, self.D, 100, True)
        self.assertEqual(p["a"], 0.0)
        p = wm.frame_plan(0.8 * self.D, self.D, 100, True)
        self.assertAlmostEqual(p["a"], 0.5, places=3)
        p = wm.frame_plan(self.D, self.D, 100, True)
        self.assertEqual(p["a"], 1.0)
        self.assertTrue(p["done"])
        self.assertEqual(p["e"], 1.0)

    def test_late_page_still_crosses_over_and_holds_the_shape(self):
        p = wm.frame_plan(self.D, self.D, 500, True)  # ready after the clock: shape at the end, cross-over starts
        self.assertEqual(p["e"], 1.0)
        self.assertEqual(p["a"], 0.0)
        self.assertFalse(p["done"])
        end = 500 + wm.CROSS_MIN * self.D
        self.assertTrue(wm.frame_plan(end, self.D, 500, True)["done"])

    def test_without_new_picture_hand_over_at_the_end(self):
        self.assertFalse(wm.frame_plan(400, self.D, 100, False)["done"])
        p = wm.frame_plan(self.D, self.D, 100, False)
        self.assertTrue(p["done"])
        self.assertEqual(p["a"], 0.0)

    def test_animations_off_is_one_frame(self):
        self.assertEqual(wm.frame_plan(0, self.D, None, False, anim=False), {"e": 0.0, "a": 0.0, "done": False})
        self.assertEqual(wm.frame_plan(30, self.D, 20, True, anim=False), {"e": 1.0, "a": 1.0, "done": True})


class RunState(unittest.TestCase):
    def test_ready_waits_two_compositions(self):
        r = wm.Run(1, (0, 0, 100, 100), now=0.0)
        r.moved((0, 0, 200, 200), 0.0)
        r.ready(0.05)
        self.assertFalse(r.wants_picture())
        r.ready_flushes = wm.READY_FLUSHES
        self.assertTrue(r.wants_picture())
        r.ready_at = 60.0
        self.assertFalse(r.wants_picture())

    def test_path_follows_the_curve_and_ends_on_target(self):
        r0, r1 = (100, 100, 1500, 1000), (0, 0, 2560, 1440)
        r = wm.Run(1, r0, now=0.0)
        r.moved(r1, 0.0)
        r.ready(0.0)
        r.ready_at, r.have_new = 50.0, True
        for k in range(0, 45):
            t = k * 0.01
            st = r.step(t)
            want = wm.lerp_rect(r0, r1, wm.EASE(min(1, t * 1000 / wm.DUR_MS)))
            self.assertEqual(st["rect"], want)
        st = r.step(wm.DUR_MS / 1000)
        self.assertEqual(st["rect"], r1)
        self.assertTrue(st["done"])

    def test_second_click_mid_morph_restarts_from_where_it_is(self):
        r = wm.Run(1, (100, 100, 1500, 1000), now=0.0)
        r.moved((0, 0, 2560, 1440), 0.0)
        r.ready(0.0)
        r.ready_at, r.have_new = 40.0, True
        mid = r.step(0.2)["rect"]
        r.retarget(2, mid, 0.2)
        self.assertEqual((r.seq, r.r0, r.cur, r.r1, r.t0), (2, mid, mid, None, None))
        self.assertFalse(r.have_new)
        self.assertIsNone(r.ready_seen)
        # held where it is until the window has moved again; nothing jumps
        self.assertEqual(r.step(0.25)["rect"], mid)
        r.moved((100, 100, 1500, 1000), 0.25)
        first = r.step(0.25)["rect"]
        self.assertEqual(first, mid)
        self.assertFalse(r.step(0.25 + wm.DUR_MS / 1000)["done"])  # not before the new layout is ready

    def test_never_moved_is_late(self):
        r = wm.Run(1, (0, 0, 10, 10), now=0.0)
        self.assertFalse(r.step(0.1)["late"])
        self.assertTrue(r.step((wm.DUR_MS + wm.LATE_LIMIT_MS + 10) / 1000)["late"])

    def test_never_ready_is_late(self):
        r = wm.Run(1, (0, 0, 10, 10), now=0.0)
        r.moved((0, 0, 20, 20), 0.0)
        self.assertFalse(r.step(1.0)["late"])
        self.assertTrue(r.step((wm.DUR_MS + wm.LATE_LIMIT_MS + 10) / 1000)["late"])


class Helpers(unittest.TestCase):
    def test_thumbnail_properties_are_packed(self):
        import ctypes
        self.assertEqual(ctypes.sizeof(wm._api().TNP), 45)  # DWM_THUMBNAIL_PROPERTIES, pack 1 in dwmapi.h

    def test_union_rect(self):
        self.assertEqual(wm.union_rect(None, (1, 2, 3, 4)), (1, 2, 3, 4))
        self.assertEqual(wm.union_rect((0, 10, 50, 60), (20, 0, 80, 40)), (0, 0, 80, 60))

    def test_mixed_dpi_takes_the_cloak(self):
        self.assertEqual(wm.dpi_path(96, [96, 96]), "stage")
        self.assertEqual(wm.dpi_path(96, []), "stage")
        self.assertTrue(wm.dpi_path(96, [96, 144]).startswith("cloak: mixed dpi"))
        self.assertIn("120", wm.dpi_path(144, [120]))


class StageMachine(unittest.TestCase):
    """The stage's state machine without a window: every Win32 call goes to a mock, _call runs inline (as the stage
    thread would, between compositions)."""

    def setUp(self):
        self.mock = mock
        self.saved = getattr(wm._api, "ns", None)
        api = mock.MagicMock()
        api.u.SendMessageW.side_effect = lambda h, m, w, l: 1 if m == 0x84 else 4
        api.u.GetWindowLongPtrW.return_value = 0
        api.u.SetWindowRgn.return_value = 1
        api.u.GetSystemMetrics.side_effect = lambda i: {76: 0, 77: 0, 78: 1920, 79: 1080}.get(i, 0)
        wm._api.ns = api
        self.addCleanup(self._restore)
        st = wm.Stage.__new__(wm.Stage)
        st.hidden, st.taskbar_over = True, (lambda: False)
        st.ends, st.reveals = [], []
        st.on_end = lambda seq: st.ends.append(seq)
        st.reveal = lambda seq, why: st.reveals.append((seq, why))
        import collections
        import threading
        st.lock, st._cl, st.cover, st.calls = threading.RLock(), threading.Lock(), None, collections.deque()
        st.run = st.hand = st.handed_at = None
        st.app, st.tid, st.ok, st.error = 1, 1, True, ""
        st.said, st.told = [], set()
        st.tell = st.said.append
        st.S, st.P_old, st.P_new, st.T_old, st.T_new = 10, 11, 12, "t_old", "t_new"
        st.pics = {11: [0, None], 12: [0, None]}
        st.shown, st.vs, st.log, st.cur = True, (0, 0, 1920, 1080), collections.deque(maxlen=48), None
        st.hand_flushes, st.check_pixels, st._keep = 0, False, []
        st._call = lambda fn, timeout=0.25: fn()
        st._wake = lambda: None
        self.st = st

    def _restore(self):
        if self.saved is None:
            del wm._api.ns
        else:
            wm._api.ns = self.saved

    def _running(self, seq=1, t_begin=None):
        import time
        st = self.st
        st.cur = {"seq": seq, "seqs": [seq], "ev": [], "frames": [], "r0": [0, 0, 800, 600]}
        st.run = wm.Run(seq, (0, 0, 800, 600), now=time.perf_counter() if t_begin is None else t_begin)
        return st.run

    def test_hand_timeout_reveals_before_the_stage_goes(self):
        import time
        st = self.st
        st.cur = {"seq": 3, "seqs": [3], "ev": [], "frames": []}
        st.hand = (3, time.perf_counter() - (wm.HAND_LIMIT_MS + 50) / 1000)
        st._frame()
        self.assertEqual(st.reveals, [(3, "hand-timeout")])
        self.assertIsNone(st.hand)
        self.assertFalse(st.shown)
        self.assertEqual(st.log[-1]["end"], "hand-timeout")
        self.assertEqual(st.said, [f"window animation: hand-over: the window was not shown within {wm.HAND_LIMIT_MS} ms"])

    def test_a_failure_is_in_the_apps_log_once(self):
        st = self.st
        for _ in range(3):
            st._failed("frame", OSError(5, "no"))
        self.assertEqual(st.said, ["window animation: frame: OSError 5"])
        st._failed("frame", ValueError("x"))
        self.assertEqual(len(st.said), 2)

    def test_a_log_that_fails_does_not_end_the_switch(self):
        def tell(text):
            raise OSError(28, "full")
        self.st.tell = tell
        with mock.patch.object(wm, "_problems", []) as told, mock.patch.object(wm.sys, "stderr", None):
            self.st._failed("frame", ValueError("x"))
            self.assertEqual(told, ["the app's log can't be written: OSError 28"])

    def test_page_files_without_the_curve_are_told(self):
        with tempfile.TemporaryDirectory() as d, mock.patch.object(wm, "_problems", []) as told, mock.patch.object(wm.sys, "stderr", None):
            for n in ("95-motion.js", "95-motion.css"):
                (Path(d) / n).write_text("", encoding="utf-8")
            self.assertEqual(wm.motion_tokens(Path(d))["ms"], 440.0)
            self.st._pass_on()
            self.assertEqual(len(told), 1)
        self.assertIn("the curve", self.st.said[0])

    def test_stuck_before_the_move_ends_in_a_hand_over(self):
        import time
        self._running(4, t_begin=time.perf_counter() - (wm.DUR_MS + wm.LATE_LIMIT_MS + 50) / 1000)
        self.st._frame()
        self.assertEqual(self.st.ends, [4])  # the window reveals on it; the hand-over timeout is the next net
        self.assertIsNotNone(self.st.hand)

    def test_moved_between_step_and_draw_is_no_error(self):
        """Phase 'morph' without the run's clock (moved() landing mid-frame)."""
        r = self._running(5)
        r.phase = "morph"  # t0 still None, as if moved() had set the phase only
        self.st._frame()
        self.assertEqual(self.st.error, "")
        self.assertEqual(len(self.st.cur["frames"]), 1)

    def test_second_click_in_the_last_hand_over_frames_keeps_the_stage(self):
        """A click while the stage waits its last compositions after the uncloak: re-aimed, never freed under it."""
        import time
        st = self.st
        st.cur = {"seq": 6, "seqs": [6], "ev": [], "frames": [], "handRect": [0, 0, 1920, 1080], "handWith": "new"}
        st.hand, st.handed_at, st.hand_flushes = (6, time.perf_counter()), time.perf_counter(), wm.HAND_FLUSHES
        with self.mock.patch.object(wm, "anim_settings", return_value={"clientArea": True, "minimize": True}):
            self.assertTrue(st.begin(1, 7, "fs-out"))
        self.assertIsNone(st.hand)
        self.assertEqual(st.run.seq, 7)
        self.assertEqual(st.run.r0, (0, 0, 1920, 1080))
        st._frame()  # the next composition carries on with the run: the stage is still up
        self.assertTrue(st.shown)
        self.assertNotIn("end", st.cur)
        self.assertEqual(st.cur["seqs"], [6, 7])

    def test_click_mid_morph_retargets_from_where_it_is(self):
        import time
        r = self._running(8)
        r.moved((0, 0, 1920, 1080), time.perf_counter() - 0.2)
        self.st._frame()
        cur = r.cur
        with self.mock.patch.object(wm, "anim_settings", return_value={"clientArea": True, "minimize": True}):
            self.assertTrue(self.st.begin(1, 9, "fs-out"))
        self.assertIs(self.st.run, r)
        self.assertEqual((r.seq, r.r0, r.phase), (9, cur, "hold"))

    def test_cover_holds_old_and_new_rect(self):
        import time
        r = self._running(10)
        self.st._set_cover((0, 0, 800, 600))
        r.moved((0, 0, 1920, 1080), time.perf_counter())
        self.st._frame()
        self.assertEqual(self.st.cover, (0, 0, 1920, 1080))
        self.assertEqual(self.st.cur["input"]["hit"], 1)
        self.assertTrue(self.st.cur["input"]["eats"])

    def test_cancel_ends_any_state(self):
        self._running(11)
        self.assertTrue(self.st.cancel("minimize"))
        self.assertIsNone(self.st.run)
        self.assertFalse(self.st.shown)
        self.assertEqual(self.st.log[-1]["end"], "minimize")
        self.assertFalse(self.st.cancel("minimize"))  # nothing left to end

    def test_given_up_call_never_runs_late(self):
        import threading
        st = self.st
        del st._call  # the real _call, with a stage thread that never drains in time
        ran = []
        with self.assertRaises(TimeoutError):
            st._call(lambda: ran.append(1), 0.01)
        st._drain()
        self.assertEqual(ran, [])
        self.assertIsInstance(st._cl, type(threading.Lock()))

    def test_a_picture_given_up_is_freed_once_and_never_put_up_late(self):
        """The helper thread gives up after half a second; the stage thread may come to the picture later (or never)."""
        r = self._running(12)
        r.moved((0, 0, 1920, 1080), 0.0)
        pic = self.mock.MagicMock(w=1920, h=1080)
        pic.stats.return_value = {"blank": False}
        self.st.P_new = 77
        slot = self.st.pics[77] = [1, None]
        late = []

        def no_time(fn, _secs):
            late.append(fn)
            raise TimeoutError("stage thread")
        with self.mock.patch.object(wm, "snapshot", return_value=(pic, 1.0)), self.mock.patch.object(self.st, "_call", no_time):
            self.st._snap_new(r)
        self.assertFalse(r.snapped[0])
        self.assertIn("stage thread", r.snapped[1]["error"])
        late[0]()
        self.assertIsNone(slot[1])  # the picture in the window is freed only after the last frame of a morph (freed early it is a black frame)
        pic.free.assert_called_once()


class WinFrame(unittest.TestCase):
    """Once the stage has the page's matching frame, win_frame says so and the page stops asking."""

    def _call(self, stage_takes):
        import tempfile
        from unittest import mock
        from tools.novelkit import app
        st = mock.MagicMock()
        st.ready.return_value = stage_takes
        reveal = mock.MagicMock(return_value=True)
        with tempfile.TemporaryDirectory() as d:
            win = app.keywin.Window(lambda: "", data=Path(d), app_id="Test.Frame", log=print, hidden=True)
            fs, api = win.full, app.Api(dry_scrape=True)
            win.hwnd, fs.seq, fs.hidden, fs.moved, fs.on, fs.stage, api._win = 1, 7, True, 7, True, st, win

            def size(_h, rc):
                rc._obj.right, rc._obj.bottom = 800, 600
            with mock.patch.object(app.suitewin, "_u", mock.MagicMock(GetClientRect=size)), mock.patch.object(win, "fs_reveal", reveal):
                return api.win_frame(800, 600, True), reveal

    def test_staged_stops_the_polling(self):
        out, reveal = self._call(True)
        self.assertTrue(out["staged"])
        reveal.assert_not_called()

    def test_without_the_stage_the_frame_reveals(self):
        out, reveal = self._call(False)
        self.assertFalse(out["staged"])
        reveal.assert_called_once_with(7, "frame")


if __name__ == "__main__":
    unittest.main()
