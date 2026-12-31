"""Keystone's window without opening one: the order of the saving calls, its own small files, one window at a time, closing
and signing out, the pick dialogs, the spelling answer. The window itself: tests/window_check.py."""
from __future__ import annotations

import ctypes
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import threading
import unittest
from pathlib import Path
from unittest import mock

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent))
sys.path.insert(0, str(HERE))
import _log_guard  # noqa: E402,F401  (this run's app.log is a temp file)
from novelkit import app, features, filedialog, shellwin, suitewin, window  # noqa: E402
from novelkit.features import spell, store  # noqa: E402

KIT = Path(app.__file__).resolve().parent
NODE = shutil.which("node")


class Base(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp(prefix="overarch-window-"))
        self.addCleanup(shutil.rmtree, self.tmp, ignore_errors=True)
        self.said: list[str] = []

    def win(self, **kw):
        return window.Window(lambda: "", data=self.tmp / "w", app_id="Test.Window", log=self.said.append, hidden=True, **kw)


class KitTests(unittest.TestCase):
    def test_the_kits_files_are_unchanged_copies(self):
        # Keystone still has the kit from before 2026-12-30 8:12 PM; the next version that takes the new one compares with kit/shell again.
        old = Path("claude app", "kit", "backups", "2026-12-30-before-window-program", "kit", "shell")
        kit = next((p / old for p in HERE.parents if (p / old).is_dir()), None)
        if kit is None:
            self.skipTest("the kit is not on this PC")
        for f in ("shellwin.py", "suitewin.py", "suiteparts.py"):
            self.assertEqual((KIT / f).read_bytes(), (kit / f).read_bytes(), f"{f} differs from the kit's")

    def test_no_edge_and_no_pywebview(self):
        """No app opens, needs or falls back to Edge, and WebView2 is Edge's engine."""
        for p in sorted(KIT.rglob("*.py")) + [KIT.parents[1] / "NovelBible.pyw"]:
            code = re.sub(r"pywebview\.api|window\.pywebview|\"pywebviewready\"", "", p.read_text(encoding="utf-8"))
            self.assertNotRegex(code, r"import webview|from webview|webview\.(start|windows|create)|import webbrowser|msedge", p.name)


class OrderTests(Base):
    def test_every_name_is_an_action(self):
        self.assertEqual(features.load_all(), [])
        self.assertEqual(sorted(window.BESIDE - set(features.ACTIONS)), [])

    @staticmethod
    def writers(name):
        """The calls that write, in this action's code and in every function of novelkit it calls."""
        import ast
        import inspect
        import textwrap
        import types
        ours = features.__name__.rsplit(".", 1)[0]
        always = {"write_text", "write_bytes", "safe_write", "unlink", "rmtree", "copytree"}
        some = {"update", "write", "replace", "_replace", "copy2", "move", "remove", "rename"}
        seen, todo, hits = set(), [inspect.unwrap(features.ACTIONS[name])], set()
        while todo:
            f = todo.pop()
            if f in seen:
                continue
            seen.add(f)
            mod = sys.modules[f.__module__]
            for c in ast.walk(ast.parse(textwrap.dedent(inspect.getsource(f)))):
                if not isinstance(c, ast.Call):
                    continue
                g = None
                if isinstance(c.func, ast.Name):
                    g = getattr(mod, c.func.id, None)
                elif isinstance(c.func, ast.Attribute):
                    of = getattr(mod, c.func.value.id, None) if isinstance(c.func.value, ast.Name) else None
                    if c.func.attr in always or (c.func.attr in some and isinstance(of, types.ModuleType) and of.__name__.rsplit(".", 1)[-1] in ("store", "shutil", "os")):
                        hits.add(f"{ast.unparse(c.func)} in {f.__module__.rsplit('.', 1)[-1]}.{f.__name__}")
                        continue
                    if isinstance(of, types.ModuleType):
                        g = getattr(of, c.func.attr, None)
                if inspect.isfunction(g) and g.__module__.startswith(ours) and g.__module__ != "novelkit.features.store":
                    todo.append(inspect.unwrap(g))
        return sorted(hits)

    def test_no_saving_action_runs_beside_the_others(self):
        """Every action whose code writes runs in order, or is named in LONG with its reason."""
        features.load_all()
        for a in ("edit.chapter_save", "edit.card_save", "safety.rescue_put", "safety.rescue_drop", "settings.set", "revise.spelling_set", "backup.now"):
            self.assertTrue(self.writers(a), f"{a} saves, and the search does not see it")
        found = {n: self.writers(n) for n in sorted(window.READS | window.DIALOGS)}
        self.assertEqual({k: v for k, v in found.items() if v}, {})

    def test_saves_are_in_order_and_reads_are_not(self):
        w = self.win()
        for a in ("edit.chapter_save", "edit.dirty", "safety.rescue_put", "safety.rescue_drop", "settings.set", "safety.copy_open", "no.such"):
            self.assertTrue(w.in_order("x", [a, {}]), a)
        self.assertTrue(w.in_order("x", []))
        self.assertTrue(w.in_order("scrape_start", ["quick", None]))
        for a in ("edit.chapter_open", "safety.rescue_get", "bringin.pick", "workflow.ask", "spell.wrong", "spell.near"):
            self.assertFalse(w.in_order("x", [a, {}]), a)
        self.assertFalse(w.in_order("load", ["b"]))

    def test_the_page_can_not_switch_the_theme_file(self):
        w = self.win()
        self.assertFalse(w.allowed("win_theme", ["dark"]))
        self.assertFalse(w.allowed("win_motion", [True]))
        self.assertFalse(w.allowed("x", "ab"))
        self.assertFalse(w.allowed("x", list(range(9))))
        self.assertTrue(w.allowed("x", ["settings.get", {}]))
        self.assertTrue(w.allowed("win_state", []))
        self.assertFalse(w.allowed("win_state", [1]))
        api = app.Api(dry_scrape=True)
        names = {n for n in dir(api) if not n.startswith("_") and callable(getattr(api, n))}
        self.assertFalse({"win_theme", "win_motion"} & names)
        self.assertTrue({"x", "win_state", "win_frame", "win_min", "win_zoom", "win_fullscreen", "win_close", "win_drag"} <= names)


class SwitchTests(Base):
    def win(self):
        w = super().win()
        w.shell = mock.Mock(leaving=False)
        w.shell.gone.is_set.return_value = False
        return w

    def test_a_size_switch_hands_on_whether_the_page_has_drawn(self):
        w = self.win()
        for drawn in (True, False):
            with self.subTest(drawn=drawn), mock.patch.object(suitewin.Window, "_stage_begin", return_value=drawn) as kit:
                self.assertEqual(w._stage_begin(3, "max", drawn), drawn)
            kit.assert_called_once_with(3, "max", drawn)

    def test_a_page_that_has_not_drawn_switches_without_a_morph_and_the_log_says_so(self):
        w = self.win()
        w.full.stage = mock.Mock()
        self.assertFalse(w._stage_begin(3, "max", False))
        w.full.stage.begin.assert_not_called()
        self.assertEqual(self.said, ["window switch max: cloak: page not drawn"])

    def test_a_window_that_is_going_is_no_fault_of_the_switch(self):
        w = self.win()
        w.full.stage = mock.Mock()
        w.shell.leaving = True
        self.assertFalse(w._stage_begin(3, "max", False))
        self.assertEqual(self.said, [])


class FileTests(Base):
    def test_a_missing_file_is_empty_and_a_damaged_one_is_kept(self):
        w = self.win()
        self.assertEqual(w._read("window.json"), {})
        (w.data / "window.json").write_text("{", encoding="utf-8")
        with mock.patch.object(window.time, "sleep"):
            self.assertEqual(w._read("window.json"), {})
        self.assertEqual((w.data / "window.json.damaged").read_text(encoding="utf-8"), "{")

    def test_a_file_that_can_not_be_read_just_now_is_never_empty(self):
        w = self.win()
        w._write("window.json", {"a": 1})
        real, left = Path.read_text, [3]

        def busy(p, *a, **k):
            if left[0]:
                left[0] -= 1
                raise PermissionError("in use")
            return real(p, *a, **k)
        with mock.patch.object(Path, "read_text", busy), mock.patch.object(window.time, "sleep"):
            self.assertEqual(w._read("window.json"), {"a": 1})
            left[0] = 10_000
            with self.assertRaises(OSError):
                w._read("window.json")
        self.assertEqual(w._read("window.json"), {"a": 1})

    def test_a_file_somebody_reads_is_still_replaced(self):
        w = self.win()
        w._write("window.json", {"a": 1})
        f = open(w.data / "window.json", encoding="utf-8")  # Windows refuses to replace a file that is open
        threading.Timer(0.3, f.close).start()
        self.assertTrue(w._write("window.json", {"a": 2}))
        self.assertEqual(w._read("window.json"), {"a": 2})

    def test_a_failed_save_is_not_taken_for_a_saved_one(self):
        w = self.win()
        self.assertTrue(w.look_save(theme="dark"))
        with mock.patch.object(window.os, "replace", side_effect=PermissionError("in use")), mock.patch.object(window.time, "sleep"):
            self.assertIs(w._write("window.json", {"a": 1}), False)
            self.assertFalse(w.look_save(theme="light"))
        self.assertIn("PermissionError", "\n".join(self.said))
        self.assertIn("theme not saved in", "\n".join(self.said))
        self.assertEqual(w._read(w.LOOK)["theme"], "dark")


class OneWindowTests(Base):
    def test_the_second_start_goes_and_the_way_is_free_afterwards(self):
        a, b = self.win(), self.win()
        a.app_id = b.app_id = f"Test.One.{os.getpid()}"
        self.assertTrue(a.first())
        with mock.patch.object(window, "find_window", return_value=4711), mock.patch.object(window, "_u") as u:
            self.assertFalse(b.first())
        self.assertEqual(u.PostMessageW.call_args[0], (4711, suitewin.WM_BRING, 0, 0))
        a.free()
        self.assertTrue(b.first())
        b.free()

    def test_a_window_that_is_just_ending_is_waited_for(self):
        a, b = self.win(), self.win()
        a.app_id = b.app_id = f"Test.Ends.{os.getpid()}"
        self.assertTrue(a.first())
        threading.Timer(0.5, a.free).start()
        self.assertTrue(b.first())
        b.free()

    def test_the_wait_is_longer_than_the_slowest_end(self):
        """What Shell.finish may take at most: the page's last calls, the program's own end, its end after it was stopped."""
        self.assertGreater(window.FIRST_LIMIT, shellwin.CALL_LIMIT + shellwin.END_LIMIT + shellwin.KILL_LIMIT)

    def test_no_window_and_no_end_gives_up_with_a_line_in_the_log(self):
        a, b = self.win(), self.win()
        a.app_id = b.app_id = f"Test.Stuck.{os.getpid()}"
        self.assertTrue(a.first())
        with mock.patch.object(window, "FIRST_LIMIT", 0.3):
            self.assertFalse(b.first())
        self.assertIn("holds the lock", self.said[-1])
        a.free()


class MaximizeTests(Base):
    """Chromium's first maximized size ends 2 px short for a moment; the morph takes the size after it."""

    def switched(self, sizes):
        w, seen, now = self.win(), [], [0.0]
        left = list(sizes)

        def sleep(secs):  # a clock of its own
            now[0] += secs
        with mock.patch.object(window, "_u") as u, mock.patch.object(window, "time", mock.Mock(perf_counter=lambda: now[0], sleep=sleep)), \
                mock.patch.object(window.winmotion, "client_rect", lambda _h: left.pop(0) if len(left) > 1 else left[0]), \
                mock.patch.object(suitewin.Window, "_size_moved", lambda _w, seq: seen.append((seq, left[0]))):
            u.IsZoomed.return_value = 1

            def monitor(_m, ref):
                ref._obj.rcWork = window.W.RECT(0, 0, 2560, 1392)
                return 1
            u.GetMonitorInfoW.side_effect = monitor
            w._size_moved(7)
        return w, seen

    def test_the_passing_size_is_waited_out(self):
        w, seen = self.switched([(0, 0, 2560, 1390)] * 4 + [(0, 0, 2560, 1392)])
        self.assertEqual((seen, w.bar_hides, self.said), ([(7, (0, 0, 2560, 1392))], False, []))

    def test_a_taskbar_that_hides_itself_is_waited_for_once(self):
        w, seen = self.switched([(0, 0, 2560, 1390)])
        self.assertEqual((seen, w.bar_hides, len(self.said)), ([(7, (0, 0, 2560, 1390))], True, 1))


class CloseTests(Base):
    def test_closing(self):
        dirty = [False]
        w = self.win(dirty=lambda: dirty[0])
        w.shell = mock.Mock()
        self.assertTrue(w.on_close())
        dirty[0] = True
        for answer, goes in ((True, False), (False, True), (None, True)):  # False: a page without the editor has nothing to ask
            w.shell.js.return_value = answer
            self.assertIs(w.on_close(), goes, answer)
        w.shell.js.return_value = True
        w.crashed = True  # nobody there to ask: its text is in the rescue copies
        self.assertTrue(w.on_close())

    def test_signing_out_flushes_the_page_first_and_ends_phone_access_even_when_it_hangs(self):
        order = []
        w = self.win(closed=lambda: order.append("closed"))
        w.shell = mock.Mock()
        w.shell.js.side_effect = lambda code, timeout: order.append(("flush" in code, timeout))
        w.signing_out()
        self.assertEqual(order, [(True, window.FLUSH_LIMIT), "closed"])
        w.shell.js.side_effect = shellwin.ShellError("no answer")
        w.signing_out()
        self.assertEqual(order[-1], "closed")
        self.assertIn("signing out", self.said[-1])

    def test_a_crashed_page_comes_back_with_the_page_of_now(self):
        w = self.win()
        w.page = lambda: "fresh"
        w.shell = mock.Mock()
        with mock.patch.object(window.time, "sleep"):
            w.window_event({"ev": "page-gone"})
            self.assertTrue(w.crashed)
            for _ in range(100):
                if w.shell.post.called:
                    break
                threading.Event().wait(0.02)
        w.shell.post.assert_called_once_with("html", html="fresh")
        w.window_event({"ev": "loaded"})
        self.assertFalse(w.crashed)

    def test_the_run_ends_with_the_mutex_free_and_the_phone_off_also_after_an_error(self):
        gone = []
        w = self.win(closed=lambda: gone.append(1))
        w.app_id = f"Test.Run.{os.getpid()}"
        self.assertTrue(w.first())
        with mock.patch.object(suitewin.Window, "show_window", side_effect=shellwin.ShellError("no program")), self.assertRaises(shellwin.ShellError):
            w.lost = ""
            w.run(app.Api(dry_scrape=True))
        self.assertEqual((gone, w.mutex), ([1], None))


@unittest.skipUnless(NODE, "node is not installed")
class RescueFlushTests(unittest.TestCase):
    def test_flush_writes_what_is_waiting_at_once_and_is_waited_for(self):
        src = (KIT / "page" / "91-safety.js").read_text(encoding="utf-8")
        part = src[src.index("const WAIT={}"):src.index('const nameOf=e=>')] + src[src.index("function flush()"):src.index("OA.rescue={")]
        body = ("const calls=[];const OA={call:(n,a)=>new Promise(r=>setTimeout(()=>{calls.push([n,a.ref,a.text]);r({})},20))};" + part +
                'note("chapter","b",1,"new text","old");note("card","b","x","card text","");'
                'flush().then(()=>{console.log(JSON.stringify({calls,left:Object.keys(WAIT).length}));process.exit()});')
        r = subprocess.run([NODE, "-"], input=body, capture_output=True, text=True, encoding="utf-8", timeout=30)
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertEqual(json.loads(r.stdout), {"calls": [["safety.rescue_put", 1, "new text"], ["safety.rescue_put", "x", "card text"]], "left": 0})

    def test_flush_takes_what_stands_in_the_editors_and_never_drops_a_copy(self):
        """The editor reports typing once a frame: a sign-out in that very frame lost the text. An editor that stands unchanged
        must not clear the copy that is just being offered for it."""
        ed, sf = ((KIT / "page" / n).read_text(encoding="utf-8").replace("\r\n", "\n") for n in ("85-edit.js", "91-safety.js"))
        keep = re.search(r"\n keep\(\)(\{.*\}),\n", ed).group(1)
        part = (sf[sf.index("const WAIT={}"):sf.index('const nameOf=e=>')] + sf[sf.index("function flush()"):sf.index("async function atStart")]
                + ed[ed.index("function keepRescue("):ed.index("function dropRescue(")])
        body = ("const calls=[],offer=0;let ED={ta:{value:"
                '"last word"},base:"old",book:"b",n:1},CE={ta:{value:"same"},base:"same",book:"b",id:"x"};'
                "const OA={call:async(n,a)=>{calls.push([n,a.ref,a.text])}};" + part +
                "OA.editor={keep()" + keep + "};flush().then(()=>{console.log(JSON.stringify(calls));process.exit()});")
        r = subprocess.run([NODE, "-"], input=body, capture_output=True, text=True, encoding="utf-8", timeout=30)
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertEqual(json.loads(r.stdout), [["safety.rescue_put", 1, "last word"]])


class PageStartTests(unittest.TestCase):
    def test_no_module_starts_before_the_page_is_there(self):
        """window.pywebview is there before the page's own scripts run, so its presence alone says nothing."""
        for p in (KIT / "bible_page.html", *sorted((KIT / "page").glob("*.js"))):
            for m in re.finditer(r"if\(([^()]*)window\.pywebview&&window\.pywebview\.api\)", p.read_text(encoding="utf-8")):
                self.assertEqual(m.group(1), 'document.readyState!=="loading"&&', p.name)


class DialogTests(Base):
    def pick(self, answer, **kw):
        seen = {}

        def show(dlg, owner):
            seen.update(owner=owner)
            return answer
        return filedialog.pick(5, show=show, **kw), seen

    def test_cancel_is_empty_and_the_window_is_the_owner(self):
        for kw in ({}, {"start": str(self.tmp)}, {"start": str(self.tmp / "gone")}, {"kind": "Moving file", "spec": "*.zip"}):
            out, seen = self.pick(ctypes.c_long(filedialog.CANCELLED).value, **kw)
            self.assertEqual((out, seen["owner"]), ("", 5), kw)

    def test_the_actions_ask_with_the_window_and_say_so_without_one(self):
        features.load_all()
        api = mock.Mock(_dry=False, _win=None)
        ctx = features.Ctx(api)
        for name, key in (("bringin.pick", "file"), ("pub.pick_folder", "folder"), ("safety.pick_folder", "folder"), ("safety.pick_file", "file")):
            api._win = None
            with mock.patch.object(filedialog, "pick", return_value="D:\\x") as p:
                self.assertIn("No window", features.ACTIONS[name](ctx)["error"], name)
                p.assert_not_called()
                api._win = mock.Mock(hwnd=77)
                self.assertEqual(features.ACTIONS[name](ctx), {key: "D:\\x"}, name)
                self.assertEqual(p.call_args[0][0], 77)


class SpellTests(unittest.TestCase):
    def test_wrong_words(self):
        self.assertEqual(spell.wrong(None, ["recieve", "walked", "don’t", "well-known", "teh", "I", "x" * 61, 5])["wrong"], ["recieve", "teh"])
        for bad in ("text", ["a"] * (spell.MOST + 1)):
            with self.assertRaises(ValueError):
                spell.wrong(None, bad)


class OwnWordTests(unittest.TestCase):
    """The novel's own words are right in the editors, and the text menu knows them."""

    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp(prefix="overarch-spell-"))
        self.addCleanup(shutil.rmtree, self.tmp, ignore_errors=True)
        self.book = self.tmp / "books" / "demo"
        shutil.copytree(app.DEMO, self.book, ignore=shutil.ignore_patterns(".cache", "briefs", "bible.html"))
        old = store.configure(appdata=self.tmp / "appdata", backups=self.tmp / "backups", books=self.tmp / "books")
        self.addCleanup(lambda: store.configure(**old))
        p = mock.patch.object(app, "list_books", return_value=[self.book])
        p.start()
        self.addCleanup(p.stop)
        self.api = app.Api(dry_scrape=True)

    def x(self, action, **a):
        r = self.api.x(action, {"book": str(self.book), **a})
        self.assertNotIn("error", r)
        return r

    def wrong(self, *words):
        return self.x("spell.wrong", words=list(words))["wrong"]

    def test_names_on_the_cards_are_right_only_in_this_novel(self):
        words = ["Feng", "Feng’s", "FENG", "Ling", "Wu", "Fengg", "feng"]
        self.assertEqual(self.wrong(*words), ["Fengg", "feng"])
        self.assertIn("Feng", self.api.x("spell.wrong", {"words": words})["wrong"])

    def test_a_listed_word_is_right_until_it_is_taken_off(self):
        forms = ["zhuvarin", "Zhuvarin", "ZHUVARIN", "zhuvarin’s", "zhuvarin-like", "Sky-zhuvarin"]
        self.assertEqual(self.wrong(*forms), forms)
        self.x("revise.spelling_set", add=["zhuvarin", "Old Dremmock"])
        self.assertEqual(self.wrong(*forms, "Dremmock", "dremmock"), ["dremmock"])
        self.assertEqual(self.x("spell.near", word="Zhuvarin’s"), {"wrong": False, "near": [], "mine": "zhuvarin"})
        self.assertIsNone(self.x("spell.near", word="Dremmock")["mine"])  # only a part of an entry
        self.x("revise.spelling_set", remove=["zhuvarin"])
        self.assertEqual(self.wrong(*forms), forms)

    def test_what_could_have_been_meant(self):
        self.x("revise.spelling_set", add=["zhuvarin"])
        r = self.x("spell.near", word="zhuvarim")
        self.assertEqual((r["wrong"], r["near"][0], r["mine"]), (True, "zhuvarin", None))
        self.assertIn("receive", self.x("spell.near", word="recieve")["near"])
        self.assertLessEqual(len(self.x("spell.near", word="wrogn")["near"]), 5)
        self.assertEqual(self.x("spell.near", word="walked"), {"wrong": False, "near": [], "mine": None})
        for bad in ("", "x" * 61, 5):
            self.assertIn("error", self.api.x("spell.near", {"book": str(self.book), "word": bad}))

    def test_a_damaged_list_takes_no_marks_away_and_is_not_touched(self):
        f = self.book / "app" / "spelling.json"
        f.parent.mkdir(exist_ok=True)
        f.write_text("{broken", encoding="utf-8")
        self.assertEqual(self.wrong("teh", "Feng", "walked"), ["teh"])
        self.assertEqual(f.read_text(encoding="utf-8"), "{broken")


@unittest.skipUnless(NODE, "node not installed")
class PageKeyTests(unittest.TestCase):
    """Parts of the page's own scripts, run by themselves in node."""

    def node(self, js):
        r = subprocess.run([NODE, "-e", js], capture_output=True, text=True, encoding="utf-8", timeout=60)
        self.assertEqual(r.returncode, 0, r.stderr[-2000:])
        return json.loads(r.stdout.strip().splitlines()[-1])

    def test_the_same_line_is_found_again(self):
        src = (KIT / "page" / "20-reading.js").read_text(encoding="utf-8")
        part = src[src.index("OA.firstAt="):src.index("function frac()")]
        got = self.node("const OA={};" + part + """
const s=(t,at,n)=>OA.sameLine(n||t.map((_,i)=>i),t,at);
console.log(JSON.stringify([s(["a","b","a","c"],{line:3,text:"a"}),s(["a","x","b"],{line:1,text:"gone"}),s([],{line:1,text:"a"}),
 s(["","new","","b"],{line:2,text:"b"}),s(["a","b"],{line:6,text:"q"},[0,4]),
 OA.firstAt(100,50,i=>({bottom:(Math.floor(i/10)+1)*10})),OA.firstAt(0,5,()=>({bottom:9})),OA.firstAt(30,999,()=>({bottom:9}))]))""")
        self.assertEqual(got, [2, 1, -1, 3, 1, 50, 0, 29])

    def test_a_key_belongs_to_a_command_only_when_it_says_so(self):
        src = (KIT / "page" / "00-core.js").read_text(encoding="utf-8")
        part = src[src.index("const ARROWS="):src.index("/* ---------- charts", src.index("const ARROWS="))]
        got = self.node("let OA_CUR='',F;const MODALS=[],CMDS=[],RESERVED=new Set(),V=new Map(),report=(a,e)=>{throw e},document={addEventListener:(n,f)=>{F=f}};\n"
                        + part + """
{let on=false,ran=0;command({title:"x",keys:"Alt+1",when:()=>on,run:()=>{ran++}});command({title:"y",keys:"Left",run:()=>{ran+=10}});
const press=(key,m)=>{let p=0;F(Object.assign({key,target:{tagName:"DIV"},preventDefault(){p=1}},m));return p};
const a=press("1",{altKey:true}),r0=ran;on=true;const b=press("1",{altKey:true}),r1=ran,c=press("ArrowLeft",{});console.log(JSON.stringify([a,r0,b,r1,c,ran]))}""")
        self.assertEqual(got, [0, 0, 1, 1, 1, 11])

    def test_every_screen_keeps_its_place(self):
        src = (KIT / "bible_page.html").read_text(encoding="utf-8")
        part = src[src.index("const PLC={"):src.index('{const sc=$("scroller");if(sc)sc.addEventListener("scroll"')]
        got = self.node("""let tab="A",cur="b1",pending=null,now=0;const GLOBAL=new Set(["All"]),q={value:""},performance={now:()=>now};
const manySize=()=>{},manyCards=()=>[],manyBack=()=>{};let max=900,y=0;const sc={get scrollTop(){return y},set scrollTop(v){y=Math.max(0,Math.min(max,v))}};
""" + part + """
const o=[],to=(t,c,m)=>{tab=t;cur=c||cur;max=m??900;y=Math.min(y,max);plcAfter(sc);o.push(y)},read=v=>{y=v;if(!PLC.want&&PLC.key===plcKey()&&!q.value.trim())PLC.m.set(PLC.key,{y})};
to("A");read(300);to("B");read(120);to("A");to("A","b2");to("A","b1");
to("B","b1",50);max=900;plcAfter(sc);o.push(y);                       // still loading: comes when the screen is long enough
to("A","b1",50);PLC.free();max=900;plcAfter(sc);o.push(y);            // something was pressed meanwhile: left alone
q.value="lin";to("B");q.value="";to("C");to("B");                     // a search starts at the top and changes nothing kept
pending="x";y=77;to("A");pending=null;
tab="All";cur="b1";plcAfter(sc);read(40);to("A");to("All","b2");
console.log(JSON.stringify(o))""")
        self.assertEqual(got, [0, 0, 300, 0, 300, 50, 120, 50, 50, 0, 0, 120, 77, 300, 40])


class StartupPhaseTests(unittest.TestCase):
    def test_the_start_of_the_pages_process_is_not_counted_as_the_page(self):
        """The page's clock runs before its process exists; the app's own part begins with its text. The whole wait stays whole."""
        su = {"origin": 2900.0, "text": 1400, "dom": 1440, "bridge": 1440, "todayPaint": 1610, "idle": 2000}
        with mock.patch.dict(app._BOOT, {"created": 1040.0, "form": 3000.0}, clear=True):
            got = app._startup_phases(su, 1000.0)
        ph = got["phases"]
        self.assertEqual((ph["webviewMs"], ph["domMs"], ph["dataPaintMs"], ph["pageMs"]), (1300, 40, 170, 210))
        self.assertEqual((got["openToTodayMs"], ph["prepMs"] + ph["formMs"] + ph["webviewMs"] + ph["pageMs"]), (3510, 3510))
        slow = app._startup_phases({**su, "dom": 3000, "bridge": 3000, "todayPaint": 3200}, 1000.0)
        self.assertFalse(slow["ok"])  # a slow page still fails
        self.assertTrue(got["ok"])
        late = {k: v + 1600 if k in ("text", "dom", "bridge", "todayPaint", "idle") else v for k, v in su.items()}
        with mock.patch.dict(app._BOOT, {"created": 1040.0, "form": 4600.0}, clear=True):
            whole = app._startup_phases({**late, "origin": 2900.0}, 1000.0)
        self.assertTrue(all(whole["phases"][k] <= lim for k, lim in app.STARTUP_LIMITS.items()), whole)
        self.assertGreaterEqual(whole["openToTodayMs"], 5000)
        self.assertFalse(whole["ok"])  # every part in its limit, the whole wait over five seconds
        self.assertEqual(app.STARTUP_LIMITS, {"prepMs": 250, "pageMs": 1500})


if __name__ == "__main__":
    unittest.main()
