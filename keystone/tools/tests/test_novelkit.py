"""Tests for novelkit. Run: python -m unittest discover -s tools/tests -v   (from the project root)"""
from __future__ import annotations

import io
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import unittest
from contextlib import redirect_stderr, redirect_stdout
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent))
sys.path.insert(0, str(HERE))
import _log_guard  # noqa: E402,F401  (this run's app.log is a temp file)

from novelkit.book import Book  # noqa: E402
from novelkit.brief import build_brief, checkpack, ingest_prep, name_candidates, rollup_prep  # noqa: E402
from novelkit.cli import main  # noqa: E402
from novelkit.lint import edit_distance, lint  # noqa: E402
from novelkit.model import NameIndex, Story  # noqa: E402
from novelkit.viewer import build_view  # noqa: E402

DEMO = HERE / "fixtures" / "demo"


class DemoCase(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.root = Path(self.tmp.name) / "demo"
        shutil.copytree(DEMO, self.root, ignore=shutil.ignore_patterns("briefs", ".cache", "bible.html", "metrics", "audit-baseline.yaml"))

    def tearDown(self):
        self.tmp.cleanup()

    def book(self) -> Book:
        return Book(self.root)

    def write(self, rel: str, text: str):
        p = self.root / rel
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_text(text, encoding="utf-8")

    def codes(self, book=None, level=None):
        return [i.code for i in lint(book or self.book()) if level is None or i.level == level]

    def run_cli(self, *args) -> tuple[int, str]:
        out, err = io.StringIO(), io.StringIO()
        with redirect_stdout(out), redirect_stderr(err):
            rc = main(["--book", str(self.root), *args])
        return rc, out.getvalue() + err.getvalue()


class TestReplay(DemoCase):
    def test_state_after_all_chapters(self):
        s = Story(self.book())
        lf = s.entities["lin-feng"]
        self.assertEqual(lf["fields"]["realm"], "Qi Condensation 1")
        self.assertEqual(lf["fields"]["spirit_stones"], 5)
        self.assertEqual(lf["appearances"], [1, 2, 3, 4])
        self.assertEqual(lf["pov"], [1, 2, 3, 4])
        wu = s.entities["old-wu"]
        self.assertTrue(s.is_dead(wu))
        self.assertEqual(wu["died"], 3)
        self.assertEqual(wu["mentions"], [4])
        self.assertEqual(s.entities["mei-ling"]["first"], 3)

    def test_state_at_earlier_chapter(self):
        s = Story(self.book(), upto=2)
        self.assertFalse(s.is_dead(s.entities["old-wu"]))
        self.assertNotIn("lin-feng", s.secrets["wu-identity"]["known_by"])
        self.assertIsNone(s.entities["mei-ling"]["first"])
        self.assertEqual(Story(self.book(), upto=0).entities["lin-feng"]["fields"]["realm"], "Mortal")

    def test_threads_and_secrets(self):
        s = Story(self.book())
        self.assertEqual(s.threads["pendant-secret"]["closed"]["outcome"], "paid")
        self.assertEqual(s.thread_state(s.threads["sword-oath"], 41), "overdue")
        self.assertEqual(s.thread_state(s.threads["masked-man"], 25), "due")
        self.assertEqual(s.thread_state(s.threads["masked-man"], 5), "open")
        self.assertEqual(s.secrets["wu-identity"]["known_by"], {"old-wu": 2, "lin-feng": 3})
        self.assertEqual([x[0]["id"] for x in s.knows("mei-ling")], [])

    def test_relationship_latest_wins(self):
        self.write("facts/0005.yaml", "chapter: 5\nsummary: x\nrelationships:\n"
                   "  - {a: mei-ling, b: lin-feng, value: rivals}\n")
        s = Story(self.book())
        rel = dict(s.current_relationships(s.entities["lin-feng"]))
        self.assertEqual(rel["mei-ling"]["value"], "rivals")

    def test_find(self):
        s = Story(self.book())
        self.assertEqual(s.find("Young Master Lin"), ["lin-feng"])
        self.assertEqual(s.find("old-wu"), ["old-wu"])
        self.assertEqual(s.find("the peak"), ["azure-peak"])

    def test_cache_gives_same_result(self):
        b = self.book()
        first = Story(b).entities["lin-feng"]["fields"]
        b.save()
        self.assertTrue((self.root / ".cache" / "files.json").exists())
        second = Story(self.book()).entities["lin-feng"]["fields"]
        self.assertEqual(first, second)

    def test_cache_notices_edits(self):
        b = self.book()
        Story(b)
        b.save()
        p = self.root / "facts" / "0002.yaml"
        p.write_text(p.read_text(encoding="utf-8").replace("delta: -5", "delta: -7"), encoding="utf-8")
        self.assertEqual(Story(self.book()).entities["lin-feng"]["fields"]["spirit_stones"], 3)


class TestLint(DemoCase):
    def test_demo_is_clean(self):
        self.assertEqual([i.line() for i in lint(self.book()) if i.level in ("error", "warn")], [])

    def test_dead_character_on_page(self):
        self.write("chapters/0005.md", "x")
        self.write("facts/0005.yaml", "chapter: 5\nday: 12\nsummary: x\npresent: [old-wu]\n")
        self.assertIn("dead-present", self.codes())

    def test_flashback_allows_dead_and_earlier_day(self):
        self.write("chapters/0005.md", "x")
        self.write("facts/0005.yaml", "chapter: 5\nday: 2\nflashback: true\nsummary: x\npresent: [old-wu]\n")
        codes = self.codes()
        self.assertNotIn("dead-present", codes)
        self.assertNotIn("time-backward", codes)

    def test_revival_in_same_chapter_is_ok(self):
        self.write("chapters/0005.md", "x")
        self.write("facts/0005.yaml", "chapter: 5\nday: 12\nsummary: x\npresent: [old-wu]\n"
                   "changes:\n  - {id: old-wu, field: status, value: alive, note: revived}\n")
        s = Story(self.book())
        self.assertNotIn("dead-present", self.codes())
        self.assertIsNone(s.entities["old-wu"]["died"])

    def test_time_backward(self):
        self.write("chapters/0005.md", "x")
        self.write("facts/0005.yaml", "chapter: 5\nday: 4\nsummary: x\n")
        self.assertIn("time-backward", self.codes())

    def test_unknown_entity_and_thread(self):
        self.write("chapters/0005.md", "x")
        self.write("facts/0005.yaml", "chapter: 5\nsummary: x\npresent: [ghost-girl]\n"
                   "threads: {touch: [no-such-thread], close: [also-missing]}\n")
        codes = self.codes(level="error")
        self.assertIn("unknown-entity", codes)
        self.assertEqual(codes.count("thread-unknown"), 2)

    def test_delta_on_text_field(self):
        self.write("chapters/0005.md", "x")
        self.write("facts/0005.yaml", "chapter: 5\nsummary: x\nchanges:\n  - {id: lin-feng, field: realm, delta: 1}\n")
        self.assertIn("delta-non-number", self.codes())

    def test_secret_unknown_and_thread_after_close(self):
        self.write("chapters/0005.md", "x")
        self.write("facts/0005.yaml", "chapter: 5\nsummary: x\nsecrets: {learn: [{id: nope, who: mei-ling}]}\n"
                   "threads: {touch: [pendant-secret]}\n")
        codes = self.codes()
        self.assertIn("secret-unknown", codes)
        self.assertIn("thread-after-close", codes)

    def test_a_summary_with_a_damaged_header_is_reported(self):
        self.write("summaries/arcs/broken-arc.md", "---\ntitle: [\n---\nThey left the city.\n")
        b = self.book()
        self.assertIn("They left the city.", b.summary("arc", "broken-arc"))
        self.assertTrue(any("broken-arc" in e[0] for e in b.load_errors), b.load_errors)

    def test_not_ingested_and_missing_summary(self):
        self.write("chapters/0005.md", "x")
        self.write("chapters/0006.md", "x")
        self.write("facts/0006.yaml", "chapter: 6\n")
        codes = self.codes()
        self.assertIn("not-ingested", codes)
        self.assertIn("no-summary", codes)

    def test_chapter_gap(self):
        self.write("chapters/0007.md", "x")
        self.assertIn("chapter-gap", self.codes())

    def test_overdue_thread(self):
        for n in range(5, 42):
            self.write(f"chapters/{n:04d}.md", "x")
            self.write(f"facts/{n:04d}.yaml", f"chapter: {n}\nsummary: x\nday: {n + 20}\n")
        codes = self.codes()
        self.assertIn("thread-overdue", codes)
        self.assertIn("rollup-due", codes)  # the grove arc (3-6) is finished with no summary

    def test_name_clash_and_near(self):
        self.write("canon/characters/lin-fang.md", "---\nname: Lin Fang\naliases: [Feng]\n---\n")
        codes = self.codes(level=None)
        self.assertIn("name-clash", codes)
        self.assertIn("name-near", codes)

    def test_bad_yaml_is_reported_not_fatal(self):
        self.write("chapters/0005.md", "x")
        self.write("facts/0005.yaml", "chapter: 5\nsummary: [unclosed\n")
        issues = lint(self.book())
        self.assertTrue(any(i.code == "load-error" and "0005" in i.msg for i in issues))

    def test_duplicate_card_id(self):
        self.write("canon/characters/other.md", "---\nid: lin-feng\nname: Someone\n---\n")
        self.assertIn("load-error", self.codes())

    def test_lint_ignore(self):
        self.write("chapters/0005.md", "x")
        self.write("facts/0005.yaml", "chapter: 5\nday: 4\nsummary: x\n")
        cfg = (self.root / "book.yaml").read_text(encoding="utf-8")
        self.write("book.yaml", cfg + "lint_ignore: ['time-backward:5:']\n")
        self.assertNotIn("time-backward", self.codes())

    def test_edit_distance(self):
        self.assertEqual(edit_distance("lin feng", "lin fang"), 1)
        self.assertGreater(edit_distance("mei ling", "old wu"), 2)


class TestPacks(DemoCase):
    def test_brief_contents(self):
        path, text = build_brief(self.book(), 5)
        self.assertTrue((self.root / path).exists())
        self.assertIn("### Arc: The Gate (ch 1-2)", text)           # rollup used for the finished arc
        self.assertNotIn("**Ch 1: The Gate**", text)                 # ...instead of its chapter summaries
        self.assertIn("**Ch 4: Ashes**", text)
        self.assertIn("## Full text of chapter 4: Ashes", text)
        self.assertIn("## Full text of chapter 3", text)
        self.assertNotIn("## Full text of chapter 2", text)
        self.assertIn("spirit_stones: 5", text)
        self.assertIn("(DEAD since ch 3)", text)                     # Old Wu named in the plan beats
        self.assertIn("does NOT know: Mei Ling", text)
        self.assertIn("I will return your sword one day.", text)
        self.assertIn("`masked-man`", text)
        self.assertNotIn("\n## Appearance", text)                    # card headings demoted

    def test_brief_uses_state_before_chapter(self):
        _, text = build_brief(self.book(), 3)
        self.assertNotIn("DEAD", text)
        self.assertIn("Canon replayed from fact files through ch 2", text)

    def test_brief_warns_when_previous_not_ingested(self):
        self.write("chapters/0005.md", "Lin Feng walked.")
        _, text = build_brief(self.book(), 6)
        self.assertIn("written but not ingested (their events are NOT in this canon): 5", text)
        self.assertIn("Canon replayed from fact files through ch 4", text)

    def test_ingest_prep(self):
        _, text = ingest_prep(self.book(), 4)
        self.assertIn("`old-wu` Old Wu ×1 **DEAD**", text)
        self.assertIn("- Elder Qin ×1", text)
        self.assertNotIn("- Peak", text)
        self.assertIn("fact file for ch 4 already exists", text)

    def test_name_candidates(self):
        idx = NameIndex(Story(self.book()).entities)
        unknown, partial = name_candidates("Then Zhao Kai bowed to Lady Mei Ling. The Peak shook. Captain spoke.", idx)
        self.assertIn(("Zhao Kai", 1), unknown)
        self.assertIn(("Lady Mei Ling", 1), partial)
        self.assertFalse(any(n == "Captain" for n, _ in unknown))

    def test_checkpack(self):
        _, text = checkpack(self.book(), 4)
        self.assertIn("END of ch 3", text)
        self.assertIn("(DEAD since ch 3)", text)
        self.assertIn("Old Wu died before dawn", text)

    def test_rollup_prep(self):
        _, text = rollup_prep(self.book(), "grove")
        self.assertIn("summaries/arcs/grove.md", text)
        self.assertIn("**Ch 4: Ashes**", text)
        self.assertIn("(not ingested)", text)  # ch 5-6 not written yet
        with self.assertRaises(ValueError):
            rollup_prep(self.book(), "nope")

    def test_view(self):
        rel = build_view(self.book())
        html = (self.root / rel).read_text(encoding="utf-8")
        m = re.search(r"let D=(.*?),E=\{\};", html, re.S)
        data = json.loads(m.group(1))
        self.assertEqual(data["upto"], 4)
        self.assertEqual({e["id"] for e in data["entities"]} >= {"lin-feng", "old-wu"}, True)
        self.assertNotIn("</script>", m.group(1))


class TestCli(DemoCase):
    def test_every_command_runs(self):
        for args in (["status"], ["brief"], ["brief", "5"], ["ingest-prep", "4"], ["checkpack", "4"],
                     ["lint", "--level", "info"], ["state", "Old Wu", "--at", "2"], ["who", "--type", "character"],
                     ["threads", "--all", "-v"], ["secrets"], ["secrets", "--who", "mei-ling"], ["timeline", "--days"],
                     ["history", "--field", "realm"], ["search", "sect key"], ["search", r"Qi \w+", "--regex"],
                     ["names"], ["rollup"], ["rollup", "--prep", "vol-1"], ["view"], ["audit"],
                     ["audit", "1-4", "--print"], ["metrics"]):
            rc, out = self.run_cli(*args)
            self.assertEqual(rc, 0, f"{args}: {out}")

    def test_lint_exit_code_on_error(self):
        self.write("chapters/0005.md", "x")
        self.write("facts/0005.yaml", "chapter: 5\nsummary: x\npresent: [nobody-here]\n")
        rc, out = self.run_cli("lint")
        self.assertEqual(rc, 1)
        self.assertIn("unknown-entity", out)

    def test_names_check(self):
        rc, out = self.run_cli("names", "Lin Fen")
        self.assertIn("near", out)
        rc, out = self.run_cli("names", "Mei Ling")
        self.assertEqual(rc, 1)
        rc, out = self.run_cli("names", "Zhao Kai")
        self.assertIn("is free", out)

    def test_new_entity(self):
        rc, out = self.run_cli("new-entity", "character", "elder-qin", "Elder Qin", "--tags", "steward")
        self.assertEqual(rc, 0, out)
        card = Book(self.root).entities()["elder-qin"]
        self.assertEqual(card["tags"], ["steward"])
        self.assertEqual(card["initial"], {"status": "alive"})
        rc, out = self.run_cli("new-entity", "character", "elder-qin", "Again")
        self.assertEqual(rc, 2)
        rc, out = self.run_cli("new-entity", "character", "Bad Id", "X")
        self.assertEqual(rc, 2)

    def test_state_ambiguous_and_missing(self):
        self.assertEqual(self.run_cli("state", "zzz")[0], 2)
        self.write("canon/characters/lin-yue.md", "---\nname: Lin Yue\n---\n")
        rc, out = self.run_cli("state", "lin")
        self.assertEqual(rc, 2)
        self.assertIn("several", out)


class TestScaffold(unittest.TestCase):
    def test_new_book_then_status(self):
        import novelkit.book as nb
        import novelkit.cli as nc
        import novelkit.scaffold as ns
        with tempfile.TemporaryDirectory() as tmp:
            old = nb.BOOKS_DIR
            try:
                for mod in (nb, nc, ns):
                    mod.BOOKS_DIR = Path(tmp)
                out = io.StringIO()
                with redirect_stdout(out):
                    self.assertEqual(main(["new-book", "my-novel", "--title", 'A "Quoted": Title']), 0)
                    self.assertEqual(main(["--book", "my-novel", "status"]), 0)
                    self.assertEqual(main(["--book", "my-novel", "brief", "1"]), 0)
                self.assertEqual(Book(Path(tmp) / "my-novel").title, 'A "Quoted": Title')
                self.assertEqual(main(["new-book", "my-novel", "--title", "x"]), 2)
            finally:
                for mod in (nb, nc, ns):
                    mod.BOOKS_DIR = old


class TestReviewFixes(DemoCase):
    """Damaged and unusual input."""

    def test_broken_fact_file_fails_chapter_lint(self):
        self.write("facts/0004.yaml", "chapter: 4\nsummary: [unclosed\n")
        rc, out = self.run_cli("lint", "--chapter", "4")
        self.assertEqual(rc, 1, out)
        self.assertIn("facts-unreadable", out)
        self.assertIn("load-error", out)
        self.assertNotIn("not-ingested", out)

    def test_broken_middle_fact_file_shows_in_packs(self):
        self.write("facts/0002.yaml", "chapter: 2\nsummary: [unclosed\n")
        b = self.book()
        _, brief = build_brief(b, 5)
        self.assertIn("Canon problems", brief)
        self.assertIn("facts/0002.yaml", brief)
        _, pack = checkpack(self.book(), 4)
        self.assertIn("facts/0002.yaml", pack)
        _, prep = ingest_prep(self.book(), 4)
        self.assertIn("facts/0002.yaml", prep)

    def test_checkpack_includes_unnamed_pov_and_planned_threads(self):
        self.write("chapters/0005.md", "I knelt by the grave. Nobody came.")
        _, pack = checkpack(self.book(), 5)        # plan 5: pov lin-feng, threads [masked-man]
        self.assertIn("### Lin Feng (`lin-feng`)", pack)
        self.assertIn("`masked-man`", pack)
        self.assertIn("## Plan for this chapter", pack)

    def test_checkpack_uses_fact_file_ids_and_closed_threads(self):
        self.write("chapters/0005.md", "Quiet.")
        self.write("facts/0005.yaml", "chapter: 5\nsummary: x\nquotes:\n  - {who: mei-ling, text: hi}\n"
                   "threads: {touch: [sword-oath]}\n")
        _, pack = checkpack(self.book(), 5)
        self.assertIn("### Mei Ling", pack)
        self.assertIn("`sword-oath`", pack)

    def test_chunk_rollups_for_long_open_arc(self):
        arcs = (self.root / "outline/arcs.yaml").read_text(encoding="utf-8").replace("[3, 6]", "[3, 200]")
        self.write("outline/arcs.yaml", arcs)
        for n in range(5, 61):
            self.write(f"chapters/{n:04d}.md", "x")
            self.write(f"facts/{n:04d}.yaml", f"chapter: {n}\nsummary: Summary of {n}.\nday: {n + 20}\n")
        due = [i for i in lint(self.book()) if i.code == "rollup-due"]
        self.assertTrue(any("chunk '0003-0027'" in i.msg for i in due), [i.msg for i in due])
        _, prep = rollup_prep(self.book(), "ch-0003-0027")
        self.assertIn("summaries/chunks/0003-0027.md", prep)
        self.write("summaries/chunks/0003-0027.md", "Chunk rollup text.")
        _, brief = build_brief(self.book(), 61)
        self.assertIn("### Chapters 3-27", brief)
        self.assertNotIn("Summary of 10.", brief)
        self.assertIn("Summary of 59.", brief)
        self.assertFalse(any("0003-0027" in i.msg for i in lint(self.book()) if i.code == "rollup-due"))

    def test_pinned_facts_survive_the_cap(self):
        lines = "chapter: 5\nsummary: x\nfacts:\n  - {id: lin-feng, text: Chipped front tooth, pin: true}\n"
        self.write("chapters/0005.md", "x")
        self.write("facts/0005.yaml", lines)
        for n in range(6, 40):
            self.write(f"chapters/{n:04d}.md", "x")
            self.write(f"facts/{n:04d}.yaml", f"chapter: {n}\nsummary: x\npov: lin-feng\n"
                       f"facts:\n  - {{id: lin-feng, text: detail {n}}}\n")
        _, brief = build_brief(self.book(), 40)
        self.assertIn("Permanent facts:", brief)
        self.assertIn("Chipped front tooth", brief)
        self.assertNotIn("detail 6\n", brief)

    def test_oaths_never_fall_out_of_briefs(self):
        self.write("chapters/0005.md", "x")
        qs = "".join(f"  - {{who: lin-feng, text: chatter {k}}}\n" for k in range(20))
        self.write("facts/0005.yaml", "chapter: 5\nsummary: x\npov: lin-feng\nquotes:\n" + qs)
        _, brief = build_brief(self.book(), 6)
        self.assertIn("I will return your sword one day.", brief)
        self.assertIn("older lines not shown", brief)
        self.assertNotIn("chatter 0\"", brief)

    def test_skeleton_title_is_valid_yaml(self):
        import yaml
        self.write("chapters/0005.md", "---\ntitle: 'Dawn: the Return'\n---\nLin Feng woke.")
        _, prep = ingest_prep(self.book(), 5)
        skel = prep.split("```yaml\n")[1].split("```")[0]
        self.assertEqual(yaml.safe_load(skel)["title"], "Dawn: the Return")

    def test_rollup_prep_ignores_later_chapters(self):
        _, prep = rollup_prep(self.book(), "gate")     # ch 1-2; pendant closed in ch 4
        self.assertIn("`pendant-secret`", prep)
        self.assertNotIn("[paid]", prep)

    def test_reveal_keeps_first_chapter(self):
        for n, extra in ((5, ""), (6, "")):
            self.write(f"chapters/{n:04d}.md", "x")
            self.write(f"facts/{n:04d}.yaml", f"chapter: {n}\nsummary: x\n"
                       "secrets: {reveal: [{id: wu-identity, note: shouted}]}\n")
        s = Story(self.book())
        self.assertEqual(s.secrets["wu-identity"]["public"], 5)
        self.assertIn("secret-revealed-twice", [i.code for i in s.issues])

    def test_reopened_thread_keeps_closure_history(self):
        self.write("chapters/0005.md", "x")
        self.write("facts/0005.yaml", "chapter: 5\nsummary: x\nthreads:\n  open: [{id: pendant-secret, title: again}]\n")
        t = Story(self.book()).threads["pendant-secret"]
        self.assertIsNone(t["closed"])
        self.assertEqual(t["closures"][0]["ch"], 4)
        self.assertEqual(t["closures"][0]["reopened"], 5)

    def test_string_cast_is_one_id(self):
        self.write("outline/plan.yaml", "5:\n  cast: lin-feng\n")
        self.assertNotIn("outline-unknown-id", [i.code for i in lint(self.book())])

    def test_book_option_after_command(self):
        out = io.StringIO()
        with redirect_stdout(out), redirect_stderr(io.StringIO()):
            rc = main(["status", "--book", str(self.root)])
        self.assertEqual(rc, 0, out.getvalue())


class TestRunner(unittest.TestCase):
    def test_a_failed_file_with_odd_characters_does_not_end_the_run(self):
        """run_all.py prints every failed file, also when the console has no sign for a character in it."""
        code = ("import sys, run_all\n"
                "run_all.run = lambda n, k=0, parts=1: (n, 1, 1, 0.0, 'odd \\ufffd sign')\n"
                "sys.exit(run_all.main(['test_graph', 'test_library']))\n")
        p = subprocess.run([sys.executable, "-c", code], cwd=Path(__file__).resolve().parent, capture_output=True,
                           env={**os.environ, "PYTHONIOENCODING": "cp1252", "PYTHONUTF8": "0"})
        out = p.stdout.decode("cp1252")
        self.assertEqual(p.stderr.decode("cp1252"), "")
        self.assertEqual(out.count("odd \\ufffd sign"), 2, out)
        self.assertEqual(set(out.rpartition("FAILED: ")[2].strip().split(", ")), {"test_graph", "test_library"})
        self.assertEqual(p.returncode, 1)


if __name__ == "__main__":
    unittest.main()
