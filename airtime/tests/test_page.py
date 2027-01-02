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
from app.suiteparts import Parts  # noqa: E402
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


SAID = "const said = []; { const toast = Suite.toast; Suite.toast = (t, o) => { said.push(t); return toast(t, o); }; }"  # every message from here on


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
        self.fails = lambda name, args: False  # True: Python answers this message with a failure
        self.start, self.calls, self.before, self.after = len(self.lines()), [], lambda name, args: None, lambda name, answer: answer

    def page(self, steps, notes=None, left=None):
        """Runs the steps on the page. Every message goes through the window's own list of allowed ones."""
        data = Path(sandbox.tempfile.mkdtemp(prefix="airtime-w-"))
        self.addCleanup(sandbox.shutil.rmtree, data, True)
        shell = Shell(data, hidden=True, content=self.root)
        shell.bridge, parts = self.b, Parts(shell, None, "")
        info = {"name": "Test", "version": "0", "host": "x.localhost", "test": True, "view": {"brand": "all", "platform": "all", "range": "all"}, "left": left or shell.left(), "notes": notes or {}}
        script = self.root / "page-test.js"
        script.write_text("\n;\n".join(re.findall(r"<script>(.*?)</script>", build_page("dark", info), re.S)), encoding="utf-8")
        answers = {"app_load": self.b.load, "decide_ask": self.b.prepare, "decide_do": self.b.commit, "decide_cancel": self.b.cancel, "app_thumbs": lambda: {"ok": True, "thumbs": {}},
                   "app_view": lambda *a: {"ok": True}, "app_unsaved": lambda on: {"ok": True}, "app_note": lambda *a: {"ok": True}, "show_file": lambda v: {"ok": True}, "close_seen": lambda: {"ok": True}, "win_close": lambda: {"ok": True}, "win_state": lambda: {"max": False, "fullscreen": False, "hidden": False}, "win_frame": lambda *a: {"ok": True},
                   "win_keep": parts.win_keep, "win_parts": parts.win_parts, "win_dragout": lambda ids: {"ok": True} if parts._files(ids) else {"ok": False, "why": "gone"}, "drag_why": lambda v: {"why": shell.no_drag.pop(v, "")}}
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
                    self.assertTrue((parts if name in parts.names else shell).allowed(name, args), (name, args))
                    self.calls.append((name, *args))
                    self.before(name, args)
                    tell({"id": m["id"], "answer": {"ok": False} if self.fails(name, args) else self.after(name, answers[name](*args))})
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

    def test_4q_a_redraw_keeps_the_player_and_the_note(self):
        """Something new was read while a video plays: the screen is drawn again, the video and the note stay the same ones."""
        r = self.page("""
            await until(() => S.noThumbs, 'the covers'); const film = document.querySelector('.player video'), note = document.querySelector('.decide textarea'), card = $('view').children[1];
            film.play(); note.value = 'too fast'; note.fire('input'); note.focus(); S.d.videos[0].title += ' x'; await load();
            const now = document.querySelector('.player video'), n2 = document.querySelector('.decide textarea'), out = [$('view').children[1] !== card, now === film, film.paused, n2 === note, n2.value, document.activeElement === note];
            const go2 = document.querySelector('.pbar button'); press(go2); out.push(film.paused, go2.getAttribute('aria-label') !== null);
            press(document.querySelector('.coverbtn')); out.push(document.querySelector('.coverbtn').textContent, document.querySelector('.player').querySelectorAll('img').length);
            draw(); out.push(document.querySelector('.coverbtn').textContent); press(document.querySelector('.coverbtn')); out.push(document.querySelector('.coverbtn').textContent, document.querySelector('.player').querySelectorAll('img').length);
            film.play(); video(S.pick).export_stamp += '1'; draw(); out.push(document.querySelector('.player video') === film, film.paused);
            document.querySelector('.player video').play(); const f3 = document.querySelector('.player video'); go('today'); await wait(700); out.push(f3.paused); return out;""")
        self.assertEqual(r, [True, True, False, True, "too fast", True, True, True, "Show the video", 1, "Show the video", "Show the cover", 0, False, True, True])

    def test_4p_a_redraw_with_empty_places_and_a_film_that_went(self):
        """A screen's list may hold nothing in places (as today's does), and the film that plays may have lost its file meanwhile."""
        r = self.page("""
            await until(() => S.noThumbs, 'the covers'); const t = TABS.find((x) => x[0] === 'drafts'), real = t[2]; t[2] = () => [null, ...real(), undefined, false, 'words']; draw(); draw(); t[2] = real;
            const out = [!!document.querySelector('.card.fail'), !!document.querySelector('.player video')]; video(S.pick).file = null; draw(); out.push(!!document.querySelector('.player video'), !!document.querySelector('.pbar')); return out;""")
        self.assertEqual(r, [False, True, False, False])

    def test_4r_a_note_kept_in_place_is_emptied_once_it_is_saved(self):
        r = self.page("""
            const n = document.querySelector('.decide textarea'), id = S.pick; n.value = 'too fast'; n.fire('input'); await until(() => !writing, 'written');
            act('changes'); await yes(); await until(() => !open() && !reading && !writing && S.done[id], 'saved and read again'); S.pick = id; draw(); await wait(50);
            return [S.pick === id, document.querySelector('.decide textarea').value, video(id).decision.decision];""")
        self.assertEqual(r, [True, "", "changes"])

    def test_4s_a_cover_made_again_is_read_again(self):
        asked = self.covers(lambda n: {"ok": True, "thumbs": {A: "QQ==" if not n else "Qg=="}})
        r = self.page("""
            await until(() => S.thumbs['""" + A + """'], 'the covers'); await load(); await wait(50); const was = S.thumbs['""" + A + """'];
            video('""" + A + """').cover -= 5; S.coverOf['""" + A + """'] -= 5; await load(); await until(() => S.thumbs['""" + A + """'] !== was, 'the new cover'); await load(); await wait(50); return [was, S.thumbs['""" + A + """']];""")
        self.assertEqual((r, len(asked)), (["QQ==", "Qg=="], 2))

    def test_4t_one_picture_is_as_long_as_the_file_says(self):
        r = self.page("""
            const f = document.querySelector('.player video'), out = [f.dataset.rate]; f.duration = 10; f.currentTime = 1;
            for (const rate of ['60', '25', '30']) { f.dataset.rate = rate; f.currentTime = 1; watchKey(f, { key: '.' }); out.push(Math.round(f.currentTime * rate * 10) / 10); } return out;""")
        self.assertEqual(r, ["30", 61.5, 26.5, 31.5])

    def test_4k_a_note_that_could_not_be_written(self):
        """notes.json is held: said once, and again only after a write that worked. Taking a note out has its own words."""
        held = [True]
        self.fails = lambda name, args: name == "app_note" and held[0]

        def before(name, args):
            if name == "show_file":  # the page's sign that the file is free, or held again
                held[0] = not held[0]
        self.before = before
        r = self.page("""
            const type = async (s) => { const n = document.querySelector('.decide textarea'); n.value = s; n.fire('input'); await until(() => !writing, 'written'); }, out = [], turn = () => call('show_file', S.pick);
            """ + SAID + """
            for (const t of ['a', 'ab', 'abc', 'abcd', 'abcde']) await type(t);
            out.push(said.splice(0));
            await turn(); await type('free'); out.push(said.splice(0)); await turn();
            await type('held'); out.push(said.splice(0));
            await type(''); out.push(said.splice(0)); await type('x'); await type(''); out.push(said.splice(0));
            return out;""")
        keep = "Your note could not be kept for the next start. Save it before you close."
        out = "The saved note could not be taken out of the list of unsaved notes; it may be offered again at the next start."
        self.assertEqual(r, [[keep], [], [keep], [out], []])
        self.assertEqual(len([c for c in self.calls if c[0] == "app_note"]), 10)

    def test_4l_a_saved_decision_whose_note_stays_behind(self):
        self.fails = lambda name, args: name == "app_note" and args[1] == ""
        r = self.page("""
            """ + SAID + """
            const n = document.querySelector('.decide textarea'); n.value = 'too fast'; n.fire('input'); await until(() => !writing, 'written');
            act('changes'); await yes(); await until(() => said.length > 1 && !reading && !writing, 'saved and read again'); return said.filter((s) => /note/i.test(s));""")
        self.assertEqual(r, ["The saved note could not be taken out of the list of unsaved notes; it may be offered again at the next start."])

    def test_4m_choices_that_could_not_be_kept(self):
        self.fails = lambda name, args: name == "app_view"
        r = self.page("""
            """ + SAID + """
            S.brand = 'brand1'; draw(); await wait(750); draw(); await wait(750); S.brand = 'brand2'; draw(); await wait(750); return said;""")
        self.assertEqual(r, ["These choices could not be kept for the next start."] * 2)

    def covers(self, answer):
        """What app_thumbs answers: answer(how many times it was asked before)."""
        n = []
        self.after = lambda name, a: a if name != "app_thumbs" else (n.append(1), answer(len(n) - 1))[1]
        return n

    def test_4n_covers_that_could_not_be_read_are_asked_for_again(self):
        """At every reading, also when nothing else is new. Said once."""
        for again in ("load();", "key('F5');"):
            with self.subTest(again=again):
                asked = self.covers(lambda n: {"ok": False} if n < 3 else {"ok": True, "thumbs": {A: "QQ=="}})
                r = self.page(SAID + f"""
                    const was = S.d, pics = () => $('view').querySelectorAll('img.pic').length, out = [];
                    if (toasts()) said.push(toasts()); await until(() => said.length, 'the first failure');
                    for (let i = 0; i < 2; i++) {{ {again} await until(() => reading, 'it reads'); await until(() => !reading, 'read'); await wait(750); }}
                    out.push(pics()); {again} await until(() => pics(), 'the cover is there'); return [said.length, said[0], ...out, S.d === was];""")
                self.assertEqual((r, len(asked)), ([1, "The covers could not be read.", 0, True], 4))

    def test_4o_one_missing_cover_is_asked_for_again(self):
        """By F5 and when the data has changed, not at every reading. An answer with nothing new leaves the page as it is."""
        asked = self.covers(lambda n: {"ok": True, "thumbs": {A: "QQ=="}})
        r = self.page("""
            await until(() => S.noThumbs && $('view').querySelector('img.pic'), 'the covers'); const node = $('view').children[0], out = [];
            const done = async () => { await until(() => reading, 'it reads'); await until(() => !reading, 'read'); await wait(300); };
            load(); await done(); await call('show_file', S.pick); key('F5'); await done(); await call('show_file', S.pick); out.push($('view').children[0] === node);
            press($('refresh')); await done(); await call('show_file', S.pick); S.d.videos[0].title += ' x'; load(); await done(); await call('show_file', S.pick); return out;""")
        self.assertEqual(r, [True])
        self.assertEqual([c[0] for c in self.calls if c[0] in ("app_thumbs", "show_file")],
                         ["app_thumbs", "show_file"] * 4)
        self.assertEqual(len(asked), 4)

    def test_4p_a_video_that_does_not_play(self):
        """Resting on its cover says so once per file; a press on Play answers every time."""
        self.covers(lambda n: {"ok": True, "thumbs": {A: "QQ==", B: "QQ=="}})
        r = self.page("""
            Element.prototype.play = function () { return Promise.reject(Object.assign(new Error('no'), { name: 'NotSupportedError' })); };
            Suite.still = () => false;
            """ + SAID + """
            await until(() => $('view').querySelectorAll('img.pic').length > 1, 'the covers');
            const ids = [...new Set($('view').querySelectorAll('img.pic').map((n) => n.dataset.vid))], out = [ids.length];
            const rest = async (id) => { $('view').querySelector(`img.pic[data-vid="${id}"]`).fire('mouseover'); await until(() => pre.box, 'the preview'); await wait(20); document.body.fire('mouseover'); };
            for (let i = 0; i < 3; i++) await rest(ids[0]);
            out.push(said.splice(0).length); await rest(ids[1]); await rest(ids[1]); out.push(said.splice(0).length);
            const button = document.querySelector('.player').parentNode.querySelector('button[aria-label=Play]');
            for (let i = 0; i < 3; i++) { press(button); await wait(20); } out.push(said.length, said[0]); return out;""")
        self.assertEqual(r, [2, 1, 1, 3, "This video could not be played."])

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
            out.push(closeAsk()); await wait(50); out.push(ask().length); type('d'); out.push(closeAsk()); await wait(50); answer('Close without saving'); await wait(50); out.push(closeAsk()); type('de'); out.push(closeAsk()); await wait(50); out.push(ask().length, S.pick); return out;""")
        self.assertEqual(r, ["asked", "asked", 1, ["abc"], [], "free", 0, "asked", {"drop": [r[-1]]}, "asked", 1, r[-1]])
        notes = [c for c in self.calls if c[0] == "app_note"]  # Python keeps what it says by then; saved: it is out again
        self.assertEqual([c[2] for c in notes if c[2] in ("abc", "", "d", "de")], ["abc", "", "d", "de"])
        self.assertEqual(notes[-1], ("app_note", r[-1], "de"))
        self.assertEqual([c for c in self.calls if c[0] in ("app_unsaved", "win_close")],
                         [("app_unsaved", True), ("app_unsaved", False), ("app_unsaved", True), ("app_unsaved", False),
                          ("app_unsaved", True), ("app_unsaved", False), ("win_close",), ("app_unsaved", True)])

    def test_4j_a_note_from_last_time(self):
        """Offered on every screen, asked about only once it is touched, and gone only when he says so."""
        gone = "2026-01-01_brand1_v01_long-gone"
        r = self.page("""
            const bar = () => ($('kept').hidden ? '' : $('kept').textContent), out = {}, panelOf = () => $('keptnotes') || none, b = (t, i = 0) => panelOf().querySelectorAll('button').filter((x) => x.textContent === t)[i];
            out.bar = bar(); go('today'); out.today = bar(); out.free = closeAsk(); out.told = unsaved();
            press($('kept').querySelector('button')); await until(() => $('keptnotes'), 'the list'); out.list = panelOf().querySelectorAll('.cap').map((n) => [n.textContent, n.querySelectorAll('button').map((x) => x.textContent)]);
            let took = ''; document.execCommand = () => { took = document.activeElement.value; return true; }; press(b('Copy')); out.took = took;
            press(b('Throw it away', 1)); out.after = [bar(), Object.keys(S.notes), panelOf().querySelectorAll('.cap').length];
            press(b('Go on with it')); await until(() => !$('keptnotes'), 'it closes'); out.on = [S.tab, S.pick, document.querySelector('.decide textarea').value || document.querySelector('.decide textarea').textContent, document.activeElement.tagName, bar()];
            out.asks = closeAsk(); return out;""", {A: "too fast", gone: "old words"})
        self.assertRegex(r["bar"], r"^2 of your notes were never saved\. Show them$")
        self.assertEqual((r["today"], r["free"], r["told"]), (r["bar"], "free", False), "they stay in the file, so closing has nothing to ask")
        self.assertEqual([x[1] for x in r["list"]], [["Go on with it", "Copy", "Throw it away"], ["Copy", "Throw it away"]])
        self.assertIn("too fast", r["list"][0][0])
        self.assertIn("Nothing can be decided", r["list"][1][0])
        self.assertEqual(r["took"], "too fast")
        self.assertRegex(r["after"][0], r"^Your note about .+ was never saved\. Show it$")
        self.assertEqual(r["after"][1:], [[A], 1])
        self.assertEqual(r["on"], ["drafts", A, "too fast", "TEXTAREA", ""])
        self.assertEqual(r["asks"], "asked", "now it is a note like any other")
        self.assertEqual([c for c in self.calls if c[0] in ("app_note", "app_unsaved")], [("app_note", gone, ""), ("app_unsaved", True)])
        self.assertEqual(self.page("return [$('kept').hidden, closeAsk()]"), [True, "free"], "nothing kept: no line")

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

    def test_7b_watching_keys(self):
        r = self.page("""
            const el = () => document.querySelector('.drafts video'), out = {}, set = (o) => Object.assign(el(), { duration: 10, currentTime: 4, playbackRate: 1, paused: false, muted: true }, o), k = (x, more, at = document.body) => key(x, at, more).defaultPrevented;
            document.body.focus(); const t = (x, from, more) => { set({ currentTime: from }); k(x, more); return Math.round(el().currentTime * 1000) / 1000; };
            out.move = [t('ArrowRight', 4), t('ArrowLeft', 4), t('ArrowLeft', 2), t('ArrowRight', 8), t('0', 7)];
            out.step = [t('.', 4), el().paused, t(',', 4), t(',', 0), t('.', 10), t(',', 10)];
            set(); k('.'); k('.'); k(','); out.back = Math.floor(el().currentTime * 30);
            set(); out.speed = []; for (const [x, n] of [['>', 1], ['>', 9], ['<', 1], ['<', 20]]) { for (let i = 0; i < n; i++) k(x, { shiftKey: true }); out.speed.push(el().playbackRate); }
            const rate = document.querySelector('.pbar .rate'); el().onratechange(); out.label = [rate.textContent, rate.hidden]; el().playbackRate = 1; el().onratechange(); out.label.push(rate.hidden);
            set(); out.mute = [k('m'), el().muted, k('m'), el().muted];
            out.not = [t('ArrowRight', 4, { repeat: true }), t('ArrowRight', 4, { ctrlKey: true }), t('ArrowRight', 4, { shiftKey: true }), t('ArrowRight', 4, { altKey: true })];
            const n = document.querySelector('.decide textarea'); n.focus(); set(); out.typing = ['ArrowRight', 'm', '0', '.', ','].map((x) => k(x, {}, n)).concat(el().currentTime, el().muted); document.body.focus();
            const slider = document.querySelector('.pbar input'); if (slider) { slider.type = 'range'; slider.focus(); set(); out.slider = [k('m', {}, slider), el().muted]; document.body.focus(); }
            set(); const was = S.pick; S.pick = dr.list.find((v) => canOk(v)).id; draw(); set(); act('approve'); await until(open, 'a question'); k('ArrowRight'); k('0'); out.behind = el().currentTime; await no();
            el().duration = NaN; el().currentTime = 0; out.unready = [k('ArrowRight'), el().currentTime];
            const first = dr.list[0].id; sheet(first); await until(() => $('sheet'), 'the sheet'); const v2 = () => $('sheet').querySelector('video'); Object.assign(v2(), { duration: 10, currentTime: 4, muted: true, playbackRate: 1 });
            key('0', $('sheet')); key('m', $('sheet')); key('>', $('sheet'), { shiftKey: true }); out.sheet = [v2().currentTime, v2().muted, v2().playbackRate]; const id = $('sheet').dataset.id; key('ArrowRight', $('sheet')); out.next = $('sheet').dataset.id !== id; return out;""")
        self.assertEqual(r["move"], [9, 0, 0, 10, 0])
        self.assertEqual(r["step"], [4.05, True, 3.983, 0, 9.983, 9.95])
        self.assertEqual(r["back"], 121)
        self.assertEqual((r["speed"], r["label"]), ([1.25, 2, 1.75, 0.25], ["0.25\u00d7", False, True]))
        self.assertEqual(r["mute"], [True, False, True, True])
        self.assertEqual(r["not"], [4, 4, 4, 4])
        self.assertEqual(r["typing"], [False] * 5 + [4, True])
        self.assertEqual(r["slider"], [True, False])
        self.assertEqual((r["behind"], r["unready"], r["sheet"], r["next"]), (4, [True, 0], [0, False, 1.25], True))
        self.assertEqual(self.saved(), [])

    def test_7c_calendar_keys_and_the_month(self):
        r = self.page("""
            go('calendar'); document.body.focus(); const out = {}, h1 = () => document.querySelector('.titlerow .count').textContent, n = (s) => document.querySelectorAll(s).length, mode = () => cal.mode, iso = () => [cal.at.getFullYear(), cal.at.getMonth() + 1, cal.at.getDate()].join('-');
            for (const v of S.d.videos.slice(0, 7)) S.d.schedule.push({ video_id: v.id, brand: v.brand, platform: 'tiktok', at: new Date(2026, 9, 29, 12).toISOString(), state: 'posted' });
            cal.at = new Date(2026, 9, 29); draw(); key('m'); out.month = [mode(), h1(), n('.mday'), n('.mday.off'), n('.mhead'), n('.day')];
            const box = document.querySelectorAll('.mday')[31]; out.box = [box.getAttribute('aria-label'), box.querySelectorAll('.mev').length, (box.querySelector('small') || none).textContent]; out.want = entries().filter((e) => sameDay(e.at, cal.at)).length; out.all = entries().filter((e) => e.at.getMonth() === 9 && e.at.getFullYear() === 2026).length;
            key('ArrowLeft'); out.sept = iso(); cal.at = new Date(2026, 0, 31); draw(); key('ArrowRight'); out.feb = [iso(), h1()]; key('ArrowLeft'); key('ArrowLeft'); out.year = iso();
            out.labels = document.querySelectorAll('.titlerow .iconbtn').map((b) => b.getAttribute('aria-label')).slice(-2);
            key('t'); out.today = [iso() === [new Date().getFullYear(), new Date().getMonth() + 1, new Date().getDate()].join('-'), n('.mday.today'), mode()];
            cal.at = new Date(2026, 9, 29); draw(); press(document.querySelectorAll('.mday')[31].querySelector('.mev')); out.click = [mode(), iso(), !!$('sheet')];
            key('w'); out.week = [mode(), n('.day')]; key('ArrowRight'); out.on = iso(); key('d'); key('ArrowLeft'); out.day = [mode(), iso()];
            const still = (f) => { const was = mode() + iso(); f(); return was === mode() + iso(); }; $('q').focus(); out.typing = still(() => { key('m'); key('t'); key('ArrowLeft'); });
            document.body.focus(); out.ctrl = still(() => { key('t', null, { ctrlKey: true }); key('w', null, { repeat: true }); key('m', null, { altKey: true }); }); keysShow(); out.open = still(() => { key('m'); key('w'); }); out.keys = $('keys').textContent; return out;""")
        self.assertEqual(r["month"][0], "month")
        self.assertTrue(r["month"][1].startswith(f"October 2026 · {r['all']} video"), r["month"])
        self.assertEqual(r["month"][2:], [35, 4, 7, 0])
        self.assertGreaterEqual(r["want"], 7)
        self.assertEqual(r["box"][1:], [4, f"{r['want'] - 4} more"])
        self.assertIn("29", r["box"][0])
        self.assertEqual((r["sept"], r["feb"][0], r["year"]), ("2026-9-29", "2026-2-28", "2025-12-28"))
        self.assertEqual(r["labels"], ["Previous month", "Next month"])
        self.assertEqual(r["today"], [True, 1, "month"])
        self.assertEqual(r["click"], ["day", "2026-10-29", False])
        self.assertEqual((r["week"], r["on"], r["day"]), (["week", 7], "2026-11-5", ["day", "2026-11-4"]))
        self.assertEqual((r["typing"], r["ctrl"], r["open"]), (True, True, True))
        for x in ("Month, week or day", "One picture back or on", "Slower or faster", "Right-click"):
            self.assertIn(x, r["keys"])

    def test_7d_copy_and_right_click(self):
        r = self.page("""
            let took = null; document.execCommand = () => { took = document.activeElement.value; return true; };
            const out = {}, v = S.d.videos.find((x) => x.captions && x.captions.tiktok && x.captions.tiktok.caption && x.captions.youtube && x.captions.instagram && x.file), bare = S.d.videos.find((x) => x !== v), menu = () => document.querySelectorAll('.menu').find((m) => !m.classList.contains('leaving'));
            sheet(v.id); await until(() => $('sheet'), 'the sheet'); out.copied = $('sheet').querySelectorAll('.caphd button').map((b) => { took = null; press(b); return [b.getAttribute('aria-label'), took]; });
            out.want = [v.captions.tiktok.caption, v.captions.youtube.title, v.captions.youtube.description, v.captions.instagram.caption]; out.said = toasts(); sheetClose(); await until(() => !$('sheet'), 'it closes');
            out.places = {}; for (const [t] of TABS) { go(t); out.places[t] = document.querySelectorAll('#view [data-vid]').length; }
            go('drafts'); const row = () => document.querySelector('.queue .row'), rc = (n, more) => n.fire('contextmenu', { button: 2, clientX: 40, clientY: 50, ...more }).defaultPrevented, items = () => menu().querySelectorAll('.item').map((n) => [n.textContent, n.getAttribute('aria-disabled')]);
            const id = row().dataset.vid, x = video(id); x.captions = v.captions; x.file = x.file || 'a.mp4'; out.menu = [rc(row()), items(), menu().getAttribute('aria-label') === x.title];
            took = null; press(menu().querySelectorAll('.item')[2]); await wait(400); out.caption = took; rc(row()); press(menu().querySelectorAll('.item')[1]); await wait(400); rc(row()); press(menu().querySelectorAll('.item')[0]); await until(() => $('sheet'), 'it opens'); out.opened = $('sheet').dataset.id === id; sheetClose(); await until(() => !$('sheet'), 'it closes');
            x.captions = null; x.file = null; rc(row(), { button: 0 }); out.bare = items().map((i) => i[1]); key('Escape', menu()); await until(() => !menu(), 'Esc closes it');
            out.elsewhere = [rc(document.querySelector('.titlerow')), !!menu()]; S.pick = dr.list.find((y) => canOk(y)).id; draw(); act('approve'); await until(open, 'a question'); out.behind = [rc(row()), !!menu()]; await no(); return out;""")
        self.assertEqual([x[1] for x in r["copied"]], r["want"])
        self.assertEqual([x[0] for x in r["copied"]], ["Copy the TikTok caption", "Copy the YouTube title", "Copy the YouTube description", "Copy the Instagram caption"])
        self.assertIn("Copied", r["said"])
        self.assertEqual(r["menu"], [True, [["Open", None], ["Show the file", None], ["Copy the TikTok caption", None]], True])
        self.assertEqual((r["caption"], r["opened"], r["bare"]), (r["want"][0], True, [None, "true", "true"]))
        self.assertEqual((r["elsewhere"], r["behind"]), ([False, False], [False, False]))
        self.assertEqual([c[0] for c in self.calls if c[0] in ("show_file", "open_post", "decide_do")], ["show_file"])
        for t in ("today", "calendar", "drafts", "results", "system"):
            self.assertGreater(r["places"][t], 0, r["places"])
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

    def test_back_to_where_he_was(self):
        """Alt Left and the mouse's side button: one place back each, as it was, and never out of a field, a dialog or Settings."""
        got = self.page("""
            const out = [], say = () => out.push([S.tab, cal.mode, S.brand, S.q, $('scroller').scrollTop, document.querySelector('#view h1').textContent]);
            const back = (n) => key('ArrowLeft', n || body, { altKey: true }), body = document.body, side = (n = body) => n.fire('mouseup', { button: 3 });
            await until(() => $('q') && document.querySelector('.drafts'), 'Drafts'); const first = S.pick;
            go('calendar'); calMode('month'); S.brand = 'brand1'; draw(); $('q').value = 'o'; $('q').fire('input'); $('scroller').scrollTop = 120;
            press(document.querySelector('.mday .dh')); await wait(50); say(); const day = String(cal.at);
            $('scroller').scrollTop = 40; toDraft('2026-10-31_brand2_v05_fourth-video'); await wait(50); say();
            const stopped = side().defaultPrevented; await wait(50); say(); const again = String(cal.at) === day;
            $('q').focus(); back($('q')); await wait(20); say(); $('q').blur();
            back(); await wait(50); say();
            sheet('2026-10-31_brand2_v05_fourth-video'); await wait(20); const up = !!$('sheet'); back($('sheet')); await wait(400); const down = !$('sheet'); say();
            sheet('2026-10-31_brand2_v05_fourth-video'); await wait(20); side($('sheet')); await wait(400); const down2 = !$('sheet'); say();
            back(); await wait(50); say(); back(); await wait(50); say(); for (let i = 0; i < 3; i++) back(); await wait(50); say();
            return { out, up, down, down2, stopped, again, pick: S.pick === first, left: trail.length };""")
        month, day, there, start = ["calendar", "month", "brand1", "o", 120, "Calendar"], ["calendar", "day", "brand1", "o", 40, "Calendar"], ["drafts", "day", "all", "", 0, "Drafts"], ["drafts", "week", "all", "", 0, "Drafts"]
        self.assertEqual(got["out"], [day[:4] + [120, "Calendar"], there, day, day, month, month, month, start, ["today", "week", "all", "", 0, "Today"], ["today", "week", "all", "", 0, "Today"]])
        self.assertEqual([got[k] for k in ("up", "down", "down2", "stopped", "again", "left")], [True] * 5 + [0])

    def test_opens_on_the_kept_screen(self):
        got = self.page("""go('results'); await wait(400); return { h: before, tab: S.tab };""".replace("before", "document.querySelector('#view h1').textContent"), left={"screen": "calendar", "calendar": "month"})
        self.assertEqual(got["tab"], "results")
        kept = [c[1:] for c in self.calls if c[0] == "win_keep"]
        self.assertIn(("screen", "results"), kept)
        script = (self.root / "page-test.js").read_text(encoding="utf-8")
        self.assertIn('"left": {"screen": "calendar", "calendar": "month"}', script)

    def test_dragging_a_video_out(self):
        """The page only names the video; the reason comes from Python. A drag is no click on the picture."""
        got = self.page("""
            toDraft('%s'); await wait(50); const h1 = document.querySelector('.dragout'), pic = document.querySelector('.drafts video'), out = [];
            out.push([h1.draggable, pic.draggable, h1.getAttribute('aria-disabled'), h1.getAttribute('title')]);
            const e = pic.fire('dragstart'); pic.fire('click'); out.push([e.defaultPrevented, pic.paused]);
            await until(() => /changed since you approved/.test(toasts()), 'the reason');
            pic.fire('pointerdown'); pic.fire('click'); out.push([pic.paused]);
            press(h1); out.push([/Only a video you approved can be dragged out/.test(toasts())]);
            press(document.querySelector('[data-act="approve"]')); await yes(); await until(() => (video('%s').decision || {}).artifact_stamp === video('%s').export_stamp, 'approved');
            toDraft('%s'); draw(); await wait(50); const b = document.querySelector('.dragout'); out.push([b.getAttribute('aria-disabled'), /A copy goes there/.test(b.getAttribute('title'))]);
            const n = toasts().length; b.fire('dragstart'); await wait(1500); out.push([!/no longer|stays here|dragged out\\./.test(toasts().slice(n))]);
            return out;""" % ((DRAFT,) * 4))
        self.assertEqual(got[0][:3], [True, True, "true"])
        self.assertIn("Only a video you approved", got[0][3])
        self.assertEqual(got[1:], [[True, True], [False], [True], [None, True], [True]])
        self.assertEqual([c for c in self.calls if c[0] == "win_dragout"], [("win_dragout", [DRAFT])] * 2)
        self.assertEqual([c for c in self.calls if c[0] == "drag_why"], [("drag_why", DRAFT)])

    def test_plain_words(self):
        """What the content project writes for programmers is said in words, and its own text stays in the tooltip."""
        r = self.page(r"""
            const out = {}; out.names = ['dimensions_fps_duration', 'close_look', 'constructor', 'new_check'].map(checkName);
            out.stops = ['QA word_check: missing', 'QA close_look: fail', 'QA motion: a new video must pass it, not unverified', 'no export yet (exports/x.mp4)', 'no readable qa.json: run the qa stage', "QA ran on 'a.mp4', not exports/x.mp4: run the qa stage on the real export",
              'export changed after QA: re-run the qa stage', 'close look signed after QA: re-run the qa stage', 'episode.json changed after QA (package, hook or tags): re-run the qa stage', 'something else'].map(plainStop);
            const twice = stops(['QA word_check: missing', 'QA word_check: missing', 'kept as it is']); out.twice = twice.children.map((n) => [n.textContent, n.getAttribute('title')]);
            out.heads = [plainHead('Public reads: stale'), plainHead('The Public reads: x'), sourceName('Followers')];
            out.notes = ["Resume it on Schedule when you're ready", 'The new one comes to Review by itself.', 'Use the With music card.'].map((n) => [elsewhere(n), systemNote(n)]);
            const v = dr.list[0]; v.blockers = ['QA word_check: missing']; v.may = []; v.checks = [{ id: 'word_check', status: 'missing', evidence: '' }]; S.pick = v.id; draw();
            const li = document.querySelector('.drafts .notice li'); out.shown = [li.textContent, li.getAttribute('title')]; return out;""")
        self.assertEqual(r["names"], ["Picture size and length", "Close-ups", "Constructor", "New check"])
        self.assertEqual(r["stops"], ["Spoken words: not done yet", "Close-ups: not right", "Smooth movement: still open", "There is no finished video file yet.", "The checks have not run yet.", "The checks ran on another file, so they have to run again.",
                                      "The video was made again after its checks, so they have to run again.", "The close-ups were looked at after the checks, so the checks have to run again.", "Its title, hook or tags changed after the checks, so they have to run again.", "something else"])
        self.assertEqual(r["twice"], [["Spoken words: not done yet", "QA word_check: missing\nQA word_check: missing"], ["kept as it is", None]])
        self.assertEqual(r["heads"], ["Public pages: stale", "The Public reads: x", "Followers"])
        self.assertEqual([x[0] for x in r["notes"]], [True, False, True])
        self.assertEqual(r["notes"][0][1], "Note from the content system: Resume it on Schedule when you're ready. This is done in the content dashboard, not in Test.")
        self.assertEqual(r["notes"][1][1], "Note from the content system: The new one comes to Review by itself.")
        self.assertIn("Spoken words: not done yet", r["shown"][0])
        self.assertEqual(r["shown"][1], "QA word_check: missing")

    def test_drafts_in_a_narrow_window(self):
        r = self.page("""
            const out = {}; out.wide = [!!document.querySelector('.queue'), !!document.querySelector('.dline')]; window.innerWidth = 900; draw();
            const line = () => document.querySelector('.dline'), ids = dr.list.map((v) => v.id), by = (t) => line().querySelectorAll('button').find((b) => b.getAttribute('aria-label') === t), menu = () => document.querySelectorAll('.menu').find((m) => !m.classList.contains('leaving'));
            S.pick = ids[0]; draw(); out.slim = [!!document.querySelector('.queue'), !!line()]; out.says = line().querySelector('.dpick').textContent; out.ends = [by('The video before').disabled, by('The video after').disabled];
            press(by('The video after')); out.next = S.pick === ids[1]; key('k'); out.back = S.pick === ids[0];
            press(line().querySelector('.dpick')); out.list = menu().querySelectorAll('.item').map((n) => n.textContent); out.titles = dr.list.map((v) => v.title); out.groups = menu().querySelectorAll('.head').length;
            press(menu().querySelectorAll('.item')[2]); out.third = S.pick === ids[2]; await until(() => !menu(), 'the list closes'); out.all = !!line().querySelector('#approveall');
            S.pick = ids[ids.length - 1]; draw(); out.last = [by('The video before').disabled, by('The video after').disabled];
            S.pick = ids.find((i) => canOk(video(i))); draw(); press(all()); await until(open, 'a question'); out.during = [by('The video before').disabled, by('The video after').disabled, line().querySelector('.dpick').disabled]; await no(); return out;""")
        self.assertEqual((r["wide"], r["slim"]), ([True, False], [False, True]))
        self.assertIn(f"1 of {len(r['titles'])}", r["says"])
        self.assertEqual((r["ends"], r["last"]), ([True, False], [False, True]))
        self.assertEqual((r["next"], r["back"], r["third"], r["all"]), (True, True, True, True))
        self.assertEqual(r["list"], r["titles"])
        self.assertGreaterEqual(r["groups"], 1)
        self.assertEqual(r["during"], [True] * 3, "nobody steps away while Approve all asks")
        self.assertEqual(self.saved(), [])

    def test_the_decision_comes_first(self):
        r = self.page("""
            const out = {}, col = () => document.querySelector('.drafts .look').children[1], v = dr.list.find(canOk); S.pick = v.id; draw(); await wait(50);
            out.first = col().children.map((n) => n.className || n.tagName.toLowerCase()); out.facts = col().querySelector('dl.facts').textContent; const fold = col().querySelectorAll('details').find((d) => /More about the file/.test(d.textContent)); out.fold = [!!fold, fold.textContent.includes(v.id)];
            out.how = /To change one, write it in the note and press Ask for changes/.test(col().textContent);
            const label = () => document.querySelector('[data-act=approve]').textContent, was = v.music; v.music = null; draw(); await wait(50); out.plain = label(); v.music = { status: 'none', sounds: {}, blockers: [] }; draw(); await wait(50); out.music = label(); v.music = was;
            return out;""")
        at = next(i for i, c in enumerate(r["first"]) if "decide" in c)
        self.assertTrue(all("notice" in c for c in r["first"][:at]), f"only what stops or changes the decision is above it: {r['first']}")
        self.assertNotIn("Id", r["facts"])
        self.assertEqual((r["fold"], r["how"]), ([True, True], True))
        self.assertNotIn("without music", r["plain"])
        self.assertIn("without music", r["music"])

    def test_today_says_what_the_pause_does(self):
        r = self.page("""
            const out = {}, at = (h) => new Date(new Date().setHours(h, 30, 0, 0)).toISOString(), late = (h) => new Date(Date.now() + h * 36e5).toISOString(), [x, y] = S.d.videos, row = (v, p, t, state) => ({ video_id: v.id, brand: v.brand, platform: p, at: t, state, version: 'plain', why: null, url: null });
            S.brand = S.platform = 'all'; S.d.mode = { ...S.d.mode, paused: true }; S.d.hold = null; S.d.schedule = []; go('today'); const card = (t) => document.querySelectorAll('#view .card').find((c) => c.querySelector('h3') && c.querySelector('h3').textContent === t).textContent;
            out.none = card('Goes out next'); out.idle = !!document.querySelector('#view > .notice');
            S.d.schedule = [row(x, 'tiktok', at(0), 'posted'), row(x, 'youtube', at(23), 'scheduled'), row(y, 'youtube', late(30), 'scheduled'), row(y, 'instagram', late(31), 'phone')]; draw();
            out.some = card('Goes out next'); out.order = $('view').children.map((c) => (c.dataset.fig || (c.querySelector('h3') || {}).textContent || c.className)); out.day = document.querySelectorAll('.dayrows .row').map((n) => [n.dataset.vid === x.id, n.querySelectorAll('.pl span').map((s) => [s.textContent, s.getAttribute('title')])]);
            press(document.querySelector('.dayrows .row')); await until(() => $('sheet'), 'the video opens'); out.opened = $('sheet').dataset.id === x.id; out.sheet = $('sheet').textContent.includes(DAYS_SET); sheetClose(); await until(() => !$('sheet'), 'it closes');
            go('calendar'); out.cal = $('view').textContent; paused(); out.strip = $('paused').textContent; S.d.mode.paused = false; go('today'); out.on = document.querySelectorAll('.dayrows .pl span').map((s) => s.getAttribute('title')); go('calendar'); out.calOn = $('view').textContent; return out;""")
        self.assertLess(r["order"].index("Needs you"), r["order"].index("td-day"))
        self.assertLess(r["order"].index("td-day"), r["order"].index("kpis"))
        self.assertIn("Nothing goes out, because the work is paused.", r["none"])
        self.assertFalse(r["idle"], "without the owner's own words the strip on top says it all")
        for x in ("nothing new is planned", "still go", "1 post needs you and doesn\u2019t go out by itself", "the pause doesn\u2019t stop it" if "11:30 PM" in r["some"] else "still go"):
            self.assertIn(x, r["some"])
        self.assertEqual([x[0] for x in r["day"]], [True])
        self.assertEqual([m[0] for m in r["day"][0][1]], ["TikTok, out", "YouTube, planned"])
        self.assertIn("also while the work is paused", r["day"][0][1][1][1])
        self.assertTrue(r["opened"] and r["sheet"])
        self.assertIn("with the platforms already and still goes out", r["cal"])
        self.assertNotIn("with the platforms already", r["calOn"])
        self.assertIn("Nothing new is being made or posted", r["strip"])
        self.assertTrue(all("paused" not in t for t in r["on"]))

    def test_sources_lead_to_system(self):
        r = self.page("""
            const out = {}, n = S.d.sources.length; S.d.sources.forEach((s) => { s.state = 'ok'; s.note = null; }); S.d.sources[0].state = 'damaged'; S.d.sources[0].note = 'two lines are odd'; S.d.sources[1].state = 'missing'; let sight = null; El.prototype.scrollIntoView = function () { sight = this.id; };
            press($('sources')); await wait(100); const card = $('datasources'); out.at = [S.tab, sight]; out.text = card.textContent; out.words = card.querySelectorAll('.badge').map((b) => b.textContent); out.n = n; out.fold = card.querySelectorAll('details').pop().textContent;
            sight = null; draw(); await wait(50); out.again = sight; S.d.health = null; draw(); out.bare = $('datasources').textContent; out.link = $('view').querySelectorAll('button').some((b) => b.textContent === 'Going on'); return out;""".replace("El.prototype", "Element.prototype"))
        self.assertEqual(r["at"], ["system", "datasources"])
        self.assertIn("Nothing is fetched from the internet.", r["text"])
        self.assertIn("Two lines are odd", r["text"])
        self.assertEqual(r["words"].count("OK") >= r["n"] - 2, True, r["words"])
        self.assertFalse({"Missing", "Partly unreadable", "Read"} & set(r["words"]), "one set of words for the state of data")
        self.assertIn(f"Show the {r['n'] - 2} that are fine", r["fold"])
        self.assertIsNone(r["again"], "only the button brings it into sight, not every drawing")
        self.assertIn("The files this app reads", r["bare"])
        self.assertTrue(r["link"])

    def test_empty_is_not_unreadable(self):
        r = self.page("""
            const out = {}, say = (t) => { go(t); draw(); return $('view').textContent; }; S.d.problems = []; S.d.sources.forEach((s) => { s.state = 'ok'; }); S.d.videos = []; S.d.schedule = []; S.brand = S.platform = 'all'; S.pick = null;
            out.empty = [say('drafts'), say('calendar')]; S.d.problems = [{ part: 'Videos', why: 'x' }, { part: 'Calendar', why: 'x' }]; out.failed = [say('drafts'), say('calendar')];
            out.link = $('view').querySelectorAll('button').some((b) => b.textContent === 'See what is wrong'); S.d.mode = null; paused(); out.mode = $('paused').textContent; return out;""")
        self.assertIn("No videos yet.", r["empty"][0])
        self.assertIn("New videos come from the content system by themselves.", r["empty"][0])
        self.assertIn("No posts yet.", r["empty"][1])
        for t in r["empty"]:
            self.assertNotIn("could be read", t)
        self.assertIn("No videos could be read.", r["failed"][0])
        self.assertIn("No posts could be read.", r["failed"][1])
        self.assertTrue(r["link"])
        self.assertIn("Couldn\u2019t read whether posting is paused.", r["mode"])

    def test_results_and_calendar_order(self):
        r = self.page("""
            const out = {}; S.brand = S.platform = 'all'; S.range = 'all'; go('results'); press(document.querySelector('.seg [data-v=posts]')); await wait(50); out.cards = $('view').children.map((c) => (c.querySelector('h3') || {}).textContent).filter(Boolean);
            press(document.querySelector('.seg [data-v=overview]')); await wait(50); const t = $('view').textContent; out.why = Object.values(RES_SURE).map((x) => t.split(`${x[0]}: ${x[2]}`).length - 1); out.rested = document.querySelectorAll('[data-fig=res-short] .badge').every((b) => !!b.getAttribute('title'));
            go('calendar'); const b = document.querySelector('.platmenu'); press(b); const items = document.querySelector('.menu').querySelectorAll('.item'); out.items = items.map((i) => i.textContent); press(items[1]); out.took = S.platform; out.button = document.querySelector('.platmenu').textContent; return out;""")
        self.assertLess(r["cards"].index("Every post"), r["cards"].index("Best against what\u2019s usual for the brand"))
        self.assertTrue(all(n <= 1 for n in r["why"]) and any(r["why"]), r["why"])
        self.assertTrue(r["rested"])
        self.assertEqual(r["items"], ["All platforms", "TikTok", "YouTube", "Instagram"])
        self.assertEqual((r["took"], r["button"]), ("tiktok", "TikTok"))

    def test_the_keys_of_the_kit(self):
        got = self.page("""
            const body = document.body, out = []; key('/', body); out.push(document.activeElement === $('q')); $('q').blur();
            key('f', body, { ctrlKey: true }); out.push(document.activeElement === $('q')); $('q').blur();
            key(',', body, { ctrlKey: true }); await wait(50); out.push(Suite.busy()); Suite.settings(false); await wait(400);
            key('?', body); await wait(50); const t = $('keys').textContent; out.push(['Ctrl F', 'Alt Left', 'Ctrl ,', 'Ctrl 0', 'side button', 'dragged', 'Drag'].filter((x) => !t.includes(x)));
            out.push(document.querySelectorAll('.dlg, .dialog').length <= 1, document.querySelector('.decide textarea').getAttribute('spellcheck'));
            return out;""")
        self.assertEqual(got[:3], [True, True, True])
        self.assertEqual(got[3], ["dragged"])
        self.assertEqual(got[4:], [True, "true"])


if __name__ == "__main__":
    unittest.main(verbosity=1, defaultTest="Drafts")
