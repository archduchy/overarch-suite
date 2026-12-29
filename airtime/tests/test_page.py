'The Drafts screen itself:'
import json
import re
import subprocess
import sys
import threading
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path[:0] = [str(HERE.parent), str(HERE)]
sys.dont_write_bytecode = True
import sandbox  # noqa: E402
from app.window import Shell, build_page  # noqa: E402
from test_core import DRAFT, Decisions  # noqa: E402

A, B, C = "2026-10-29_brand1_v04_first-video", "2026-10-29_brand1_v05_second-video", "2026-10-29_brand1_v06_third-video"
LOGS = ("posts.csv", "posts-replaced.csv", "approvals.jsonl", "music-approvals.jsonl", "posting/ledger.jsonl")
# what a person does: open Drafts, read a question, say yes or no
STEPS = """
const none = document.createElement('div'), Q = () => $('ask') || none, open = () => !!$('ask'), name = () => [...Q().querySelectorAll('dd')][1].textContent, all = () => $('approveall');
const shut = () => until(() => !open(), 'the question closes');
const yes = async () => { await until(() => open() && $('askyes') && !$('askyes').disabled, 'Approve can be pressed'); press($('askyes')); };
const no = async () => { await until(open, 'a question'); press(Q().querySelectorAll('button').find((b) => b.textContent === 'Cancel')); await shut(); };
const act = (d) => press(document.querySelector('[data-act="' + d + '"]')), toasts = () => (document.querySelector('.toasts') || none).textContent, asked = [];
await until(() => S.d, 'the data'); go('drafts');
"""


class Drafts(Decisions):
    def setUp(self):
        super().setUp()
        self.addCleanup(self.back)
        for n in LOGS:  # three posted videos as they were before: finished, checked, not decided, not posted
            p = self.root / "analytics" / n
            p.write_text("".join(x + "\n" for x in p.read_text(encoding="utf-8").splitlines() if not any(i in x for i in (A, B, C))), encoding="utf-8")
        self.b.load()
        for i in (A, B, C):
            v = self.b.video(i)
            self.assertEqual((v["status"], "approve" in v["may"]), ("ready", True), v["blockers"])
        self.start, self.calls, self.before, self.after = len(self.lines()), [], lambda name, args: None, lambda name, answer: answer

    def page(self, steps):
        """Runs the steps on the page. Every message goes through the window's own list of allowed ones."""
        shell = Shell.__new__(Shell)
        info = {"name": "Test", "version": "0", "host": "x.localhost", "test": True, "view": {"brand": "all", "platform": "all", "range": "all"}}
        script = self.root / "page-test.js"
        script.write_text("\n;\n".join(re.findall(r"<script>(.*?)</script>", build_page("dark", info), re.S)), encoding="utf-8")
        answers = {"app_load": self.b.load, "decide_ask": self.b.prepare, "decide_do": self.b.commit, "decide_cancel": self.b.cancel, "app_thumbs": lambda: {"ok": True, "thumbs": {}},
                   "app_view": lambda *a: {"ok": True}, "app_unsaved": lambda on: {"ok": True}, "close_seen": lambda: {"ok": True}, "win_close": lambda: {"ok": True}, "win_state": lambda: {"max": False, "fullscreen": False, "hidden": False}, "win_frame": lambda *a: {"ok": True}}
        p = subprocess.Popen(["node", str(HERE / "page.js"), str(script)], stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, encoding="utf-8", creationflags=0x08000000)
        late = threading.Timer(150, p.kill)
        late.start()
        try:
            def tell(x):
                try:
                    p.stdin.write(json.dumps(x) + "\n")
                    p.stdin.flush()
                except OSError:  # the steps are done and the page is gone; its last lines are still to be read
                    pass
            tell({"steps": STEPS + steps, "info": info})
            said = []
            for line in p.stdout:
                try:
                    m = json.loads(line)
                except ValueError:
                    said.append(line)
                    continue
                if "result" in m:
                    return m["result"]
                if "failed" in m:
                    self.fail(m["failed"])
                if "name" in m:
                    name, args = m["name"], m["args"]
                    self.assertTrue(shell.allowed(name, args), (name, args))
                    self.calls.append((name, *args))
                    self.before(name, args)
                    tell({"id": m["id"], "answer": self.after(name, answers[name](*args))})
                else:
                    said.append(str(m))
            self.fail("the page ended without an answer: " + "".join(said)[-1500:])
        finally:
            late.cancel()
            p.kill()
            p.wait()
            try:
                p.stdin.close()
            except OSError:
                pass
            p.stdout.close()

    def saved(self):
        return [(x["video_id"], x["decision"], x["artifact_stamp"]) for x in map(json.loads, self.lines()[self.start:])]

    def stamp(self, vid):
        return self.b.video(vid)["export_stamp"]

    def order(self):
        return [v["id"] for v in self.b.data["videos"] if v["status"] in ("ready", "rereview")]

    def test_1_approve_all_asks_about_each_one(self):
        todo, stamps = self.order(), {i: self.stamp(i) for i in self.order()}
        self.assertEqual(set(todo), {A, B, C, DRAFT})
        seen = self.page("""
            const label = all().textContent; press(all());
            for (let i = 0; i < 4; i++) { await until(() => open() && !asked.some((x) => x[0] === name()), 'the next question');
              asked.push([name(), Q().querySelector('.t').textContent, S.pick, Q().querySelector('p.count').textContent, Q().querySelector('h3').textContent, $('askyes').disabled, document.activeElement.textContent, [...Q().querySelectorAll('dd')][2].textContent]); await yes(); }
            await until(() => /All 4 approved/.test(toasts()), 'the end'); return { label, asked, button: !!all(), run: dr.run };""")
        self.assertEqual((seen["label"], seen["button"], seen["run"]), ("Approve all 4", False, None))
        self.assertEqual([x[0] for x in seen["asked"]], todo)
        for i, (vid, title, picked, line, head, locked, focus, version) in enumerate(seen["asked"]):
            self.assertEqual((title, picked, head, locked, focus, version), (self.b.video(vid)["title"], vid, "Approve this video?", True, "Cancel", "Without music"))
            self.assertTrue(line.startswith(f"Video {i + 1} of 4."), line)
        self.assertEqual(self.saved(), [(i, "approve", stamps[i]) for i in todo])
        each = [c[0] for c in self.calls if c[0] in ("decide_ask", "decide_do", "app_load")]
        self.assertEqual(each[1:], ["decide_ask", "decide_do", "app_load"] * 4, "one question, one answer, read again, then the next")

    def test_2_a_cancel_in_the_middle_stops_the_rest(self):
        todo = self.order()
        said = self.page("press(all()); await yes(); await until(() => open() && /Video 2/.test(Q().textContent), 'the second'); await no(); await wait(1500); return [toasts(), open(), dr.run, all().textContent];")
        self.assertIn("You cancelled. 1 of 4 approved, the rest was not touched.", said[0])
        self.assertEqual(said[1:], [False, None, "Approve all 3"])
        self.assertEqual([x[0] for x in self.saved()], todo[:1])
        self.assertEqual([c[1] for c in self.calls if c[0] == "decide_ask"], todo[:2])
        self.assertIsNone(self.b.ticket)

    def test_3_another_version_in_the_middle_is_not_approved(self):
        changed = self.order()[1]
        keep, qa = self.root / "exports" / (changed + ".mp4"), self.root / "saves" / "other" / changed / "qa.json"
        self.addCleanup(lambda: sandbox.stand_in(sandbox.REAL / "exports" / keep.name, keep))

        def swap(name, args):  # the second video changes while the first is being saved
            if name == "decide_do":
                change()
                self.before = lambda *a: None
        # its checks ran again: it could still be approved, but it isn't what he saw when he started. Then: another file
        for left, change in ((4, lambda: qa.write_text(json.dumps({**json.loads(qa.read_text(encoding="utf-8")), "note": "x"}), encoding="utf-8")), (3, lambda: keep.write_bytes(b"new"))):
            with self.subTest(left=left):
                self.start, self.calls, self.before = len(self.lines()), [], swap
                first = self.order()[0]
                said = self.page("press(all()); await yes(); await until(() => /approved, the rest/.test(toasts()), 'it stops'); return [toasts(), open()];")
                self.assertIn(f"has changed since you started. 1 of {left} approved", said[0])
                self.assertFalse(said[1])
                self.assertEqual([x[0] for x in self.saved()], [first])
                self.assertEqual([c[1] for c in self.calls if c[0] == "decide_ask"], [first])
                self.b.load()
                if left == 4:
                    self.assertIn("approve", self.b.video(changed)["may"])
                    changed = self.order()[1]
                    keep = self.root / "exports" / (changed + ".mp4")

    def test_4_another_version_while_the_question_is_open(self):
        todo = self.order()
        keep = self.root / "exports" / (todo[1] + ".mp4")
        self.addCleanup(lambda: sandbox.stand_in(sandbox.REAL / "exports" / keep.name, keep))
        asked = []

        def swap(name, args):  # after he has read the second question, right as he says yes
            asked.append(name)
            if name == "decide_do" and asked.count(name) == 2:
                keep.write_bytes(b"new")
        self.before = swap
        said = self.page("press(all()); await yes(); await until(() => open() && /Video 2/.test(Q().textContent), 'the second'); await yes(); await until(() => /approved, the rest/.test(toasts()), 'it stops'); await wait(300); return [toasts(), open()];")
        self.assertIn("Not saved", said[0])
        self.assertIn("1 of 4 approved, the rest was not touched", said[0])
        self.assertEqual([x[0] for x in self.saved()], todo[:1])

    def test_4b_what_is_said_when_the_saving_went_wrong(self):
        sure = "it isn\u2019t certain that your approval was saved"
        for saved, says in (("yes", "your approval was saved, but not everything went well"), ("half", sure), (None, sure)):
            with self.subTest(saved=saved):
                self.after = lambda name, a, s=saved: a if name != "decide_do" else {"ok": False, "why": "A made-up fault.", "saved": s} if s else None
                self.b.load()
                n = len(self.order())
                said = self.page("press(all()); await yes(); await until(() => /before it/.test(toasts()), 'it stops'); return toasts();")
                self.assertIn(says, said)
                self.assertIn(f"0 of {n} approved before it, and the ones after it were not touched", said)
                self.assertNotIn("the rest was not touched", said)

    def test_4c_formulas_are_not_run_by_a_spreadsheet(self):
        r = self.page("return ['=1', '+1', '@a', '-1+cmd|x', '-a', '-12', '-1,234.5', '-5%', '-', 'a-1'].map(csvCell);")
        self.assertEqual(r, ["'=1", "'+1", "'@a", "'-1+cmd|x", "'-a", "-12", '"-1,234.5"', "-5%", "'-", "a-1"])

    def test_4d_a_reading_with_nothing_new_leaves_the_page(self):
        r = self.page("await until(() => S.noThumbs, 'the covers'); await wait(50); const was = S.d, node = $('view').children[0]; await load(); return [S.d === was, $('view').children[0] === node];")
        self.assertEqual(r, [True, True])

    def test_4e_a_brand_chosen_elsewhere_does_not_hide_the_video(self):
        r = self.page("go('today'); const v = dr.list.find((x) => x.brand === 'brand1'); S.brand = 'brand2'; toDraft(v.id); return [S.pick === v.id, S.brand];")
        self.assertEqual(r, [True, "all"])

    def test_4f_close_is_the_same_answer_as_cancel(self):
        shut = "Q().querySelectorAll('.chead button').find((b) => b.textContent === 'Close')"
        r = self.page(f"""
            press(all()); await until(open, 'a question'); const x = {shut}, back = Q().querySelectorAll('button').find((b) => b.textContent === 'Cancel');
            const first = [document.activeElement.textContent, x.onclick === back.onclick, x.disabled, back.disabled, $('askyes').disabled];
            await until(() => !$('askyes').disabled, 'Approve can be pressed'); press($('askyes')); const saving = [x.disabled, back.disabled]; press(x); const held = open();
            await until(() => open() && /Video 2/.test(Q().textContent), 'the second'); const focus = document.activeElement.textContent; press({shut}); await shut();
            await until(() => /You cancelled/.test(toasts()), 'the end'); await wait(1500); return {{ first, saving, held, focus, open: open(), run: dr.run, said: toasts() }};""".replace("await shut();", "await until(() => !open(), 'the question closes');"))
        self.assertEqual(r["first"], ["Cancel", True, False, False, True])
        self.assertEqual((r["saving"], r["held"]), ([True, True], True), "nothing closes it while the answer is being saved")
        self.assertEqual((r["focus"], r["open"], r["run"]), ("Cancel", False, None))
        self.assertIn("You cancelled. 1 of 4 approved, the rest was not touched.", r["said"])
        self.assertEqual((len(self.saved()), self.b.ticket), (1, None))
        self.assertEqual([c[0] for c in self.calls if c[0] in ("decide_do", "decide_cancel")], ["decide_do", "decide_cancel"])

    def test_4g_dates_are_written_as_the_kit_writes_them(self):
        r = self.page("const t = new Date(2026, 10, 21, 17, 31); return [shortDay(t), dayName(t), dayName(t, true), when(t), spanText(t, addDays(t, 6)), shortDay(null)];")
        self.assertEqual(r, ["2026-11-21", "2026-11-21", "Saturday, 2026-11-21", "2026-11-21 5:31 PM", "2026-11-21 to 2026-11-27", "?"])

    def test_4h_the_window_hears_about_an_unsaved_note(self):
        """Python hears when there is one and when there is none any more, once each; closing asks one question."""
        r = self.page("""
            const type = (s) => { const n = document.querySelector('.decide textarea'); n.value = s; n.fire('input'); }, ask = () => document.querySelectorAll('.dialog').filter((d) => /Your note is not saved yet/.test(d.textContent) && !d.closest('.leaving'));
            const answer = (s) => press(ask()[0].querySelectorAll('button').find((b) => b.textContent === s)), out = [];
            type('a'); type('ab'); type('  '); type('abc'); out.push(closeAsk(), closeAsk()); await wait(50); out.push(ask().length); answer('Keep editing'); await until(() => !ask().length, 'it goes'); out.push(Object.values(S.notes));
            act('changes'); await yes(); await until(() => /Changes asked/.test(toasts()), 'saved'); await until(() => !reading, 'read again'); out.push(Object.values(S.notes));
            out.push(closeAsk()); await wait(50); out.push(ask().length); type('d'); out.push(closeAsk()); await wait(50); answer('Close without saving'); await wait(50); out.push(closeAsk()); type('de'); out.push(closeAsk()); await wait(50); out.push(ask().length); return out;""")
        self.assertEqual(r, ["asked", "asked", 1, ["abc"], [], "free", 0, "asked", "free", "asked", 1])
        self.assertEqual([c for c in self.calls if c[0] in ("app_unsaved", "win_close")],
                         [("app_unsaved", True), ("app_unsaved", False), ("app_unsaved", True), ("app_unsaved", False),
                          ("app_unsaved", True), ("app_unsaved", False), ("win_close",), ("app_unsaved", True)])

    def test_5_the_stop_button_and_leaving_the_screen(self):
        for how in ("press(all())", "go('today')"):
            with self.subTest(how=how):
                self.start, self.calls = len(self.lines()), []
                n = len([i for i in self.order()])
                said = self.page("press(all()); await yes(); await until(() => !open() && dr.run && reading, 'between two questions'); " + how + "; await until(() => /approved, the rest/.test(toasts()), 'it stops'); return [toasts(), open()];")
                self.assertIn(f"You stopped it. 1 of {n} approved", said[0])
                self.assertEqual((said[1], len(self.saved()), len([c for c in self.calls if c[0] == "decide_ask"])), (False, 1, 1))

    def test_6_next_one_after_an_approval_only(self):
        todo = self.order()
        r = self.page("""
            const out = [], pick = (i) => { S.pick = i; draw(); };
            pick(%s); act('approve'); await yes(); await until(() => /Approved/.test(toasts()), 'saved'); await until(() => !reading, 'read again'); out.push(S.pick);
            act('approve'); await no(); out.push(S.pick);
            S.notes[S.pick] = 'why'; draw(); act('changes'); await yes(); await until(() => /Changes asked/.test(toasts()), 'saved'); await until(() => !reading, 'read again'); out.push(S.pick);
            const open3 = dr.list.filter(canOk).map((v) => v.id); pick(open3[open3.length - 1]); act('approve'); await yes(); await until(() => S.done[open3[open3.length - 1]] && !reading, 'saved'); out.push(S.pick, open3);
            return out;""" % json.dumps(todo[0]))
        self.assertEqual(r[:3], [todo[1]] * 3)
        self.assertEqual(r[4], todo[2:])
        self.assertEqual(r[3], todo[2], "past the end it starts again at the top")
        self.assertEqual([x[:2] for x in self.saved()], [(todo[0], "approve"), (todo[1], "changes"), (todo[3], "approve")])

    def test_7_keys(self):
        r = self.page("""
            const ids = dr.list.map((v) => v.id), out = { ids, went: [] }, at = () => out.went.push(ids.indexOf(S.pick)); document.body.focus(); at();
            key('k'); at(); key('j'); at(); key('ArrowDown'); at(); key('ArrowUp'); at(); key('K'); at();
            for (let i = 0; i < ids.length + 3; i++) key('j'); at();
            $('q').focus(); key('k'); at(); document.body.focus();
            S.pick = ids[1]; draw(); document.querySelector('.queue .row.on').focus(); key('j'); at(); out.focus = document.activeElement === document.querySelector('.queue .row.on');
            document.body.focus(); const v = document.querySelector('.drafts video'); out.space = [v.paused, key(' ').defaultPrevented, v.paused];
            out.button = key(' ', document.querySelector('.queue .row.on')).defaultPrevented;
            S.pick = ids.find((i) => canOk(video(i))); draw(); const was = S.pick; act('approve'); await until(open, 'a question'); key('j'); out.behind = S.pick === was; await no();
            go('today'); key('j'); out.away = S.pick === was; return out;""")
        n = len(r["ids"])
        self.assertEqual(r["went"], [0, 0, 1, 2, 1, 0, n - 1, n - 1, 2])
        self.assertEqual((r["focus"], r["space"], r["button"], r["behind"], r["away"]), (True, [True, True, False], False, True, True))
        self.assertEqual(self.saved(), [])

    def test_8_a_search_narrows_approve_all(self):
        r = self.page("S.q = 'brand1'; draw(); const l = [all().textContent, all().parentNode.parentNode.querySelector('.note').textContent]; S.q = 'first-video'; draw(); return [...l, !!all()];")
        self.assertEqual(r, ["Approve all 3", "Asks about each video on its own. 1 more waits but is not shown here.", False])

    def test_9_a_ticket_is_for_one_video(self):
        """The Bridge itself: asking about B ends A's question, and A's answer never saves B."""
        a = self.q(vid=A)
        b = self.q(vid=B)
        r = self.b.commit(a["token"])
        self.assertEqual((r["ok"], r["saved"], self.saved()), (False, "no", []))
        self.assertFalse(self.b.commit(b["token"])["ok"], "a wrong answer uses the question up")
        self.assertEqual(self.saved(), [])
        mark = self.b.video(B)["mark"]
        self.assertTrue(self.ask(A, "approve")["ok"], self.log[-1:])
        self.b.load()
        self.assertEqual(self.b.video(B)["mark"], mark, "deciding about one video doesn't change another")
        self.assertTrue(self.b.prepare(B, "approve", "", self.b.video(A)["mark"]).get("old"))
        self.assertEqual(self.saved(), [(A, "approve", self.stamp(A))])


if __name__ == "__main__":
    unittest.main(verbosity=1, defaultTest="Drafts")
