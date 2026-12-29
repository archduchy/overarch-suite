"""Tests for the craft layer: style examples in briefs, chapter contracts, the prose audit and reader metrics."""
from __future__ import annotations

import io
import tempfile
import unittest
from contextlib import redirect_stdout
from pathlib import Path

from test_novelkit import DemoCase  # noqa: E402  (also puts tools/ on sys.path)

from novelkit import audit, metrics  # noqa: E402
from novelkit.book import Book  # noqa: E402
from novelkit.brief import build_brief  # noqa: E402
from novelkit.cli import main  # noqa: E402
from novelkit.lint import lint  # noqa: E402

SLOP = """---
title: Slop
---
Elara took a deep breath, her heart pounding in her chest. The air was thick with the scent of rain and something
else entirely. Shadows lingered in the dimly lit room.

"We need to go," she whispered, her voice barely above a whisper.

Kael nodded. His gaze lingered on the door. It wasn't fear; it was something older. Not a threat. A promise.

She couldn't help but feel a sense of unease.

He nodded again. She nodded back. The room fell silent.

**The end.** Here is the chapter you asked for.
"""

CLEAN = """Lin Feng counted the steps to the main hall twice, because the first count came out at ninety-eight and the
sect insisted on ninety-nine. The second count found the missing one under a drift of plum petals.

"You're late," said the steward at the top. He did not look up from his ledger.

"The stairs were short a step."

The steward wrote something, crossed it out, and waved him through with the end of his brush. Inside, the hall
smelled of cold incense and lamp oil. Thirty disciples knelt in rows, and every one of them turned to see who had
come in last.
"""


def human_chapter(seed: int) -> str:
    sent = ["The cart stopped at the river and the driver got down to look at the ford.",
            "Water ran fast over the stones, brown with the week's rain.",
            f"He walked in up to his knees, felt for the bottom with his boots, and came back out {seed} times.",
            "Nobody on the cart said anything.", "The mule drank.",
            "When the driver climbed up again he took the reins in both hands and clicked his tongue twice."]
    return "\n\n".join(" ".join(sent[(i + seed) % len(sent)] for i in range(3)) for _ in range(30))


class TestAudit(DemoCase):
    def test_slop_is_flagged_with_quotes(self):
        self.write("chapters/0005.md", SLOP)
        _, findings = audit.audit_chapter(self.book(), 5)
        flagged = {f.code for f in findings if f.flagged}
        for code in ("banned-names", "phrase-voice", "phrase-body", "phrase-atmosphere", "phrase-filler", "words",
                     "contrast", "not-fragment", "fragments", "leftovers", "markup", "length"):
            self.assertIn(code, flagged)
        body = next(f for f in findings if f.code == "phrase-body")
        self.assertTrue(any("took a deep breath" in q for q in body.quotes))
        self.assertEqual(len(body.quotes), len(set(body.quotes)))

    def test_clean_prose_passes_phrase_checks(self):
        self.write("chapters/0005.md", CLEAN)
        _, findings = audit.audit_chapter(self.book(), 5)
        flagged = {f.code for f in findings if f.flagged}
        self.assertFalse(flagged & {"default-names", "phrase-voice", "phrase-body", "phrase-atmosphere",
                                    "phrase-filler", "contrast", "leftovers", "markup", "words"}, flagged)

    def test_banned_names_match_names_only(self):
        for bad in ("Kael", "Kaelen's", "Kaelan", "Elara", "Lord Vale", "Vance", "Voss", "VOSS"):
            self.assertTrue(audit.BANNED_RE.search(bad), bad)
        for fine in ("the vale below", "Valeria", "Vancement", "Vossen", "Elarand", "advance"):
            self.assertFalse(audit.BANNED_RE.search(fine), fine)

    def test_lint_reports_a_banned_name_on_a_card(self):
        from novelkit.lint import lint
        self.write("canon/characters/aldous.md", "---\nname: Aldous Vale\n---\n")
        hits = [i for i in lint(self.book()) if i.code == "banned-name"]
        self.assertEqual([(i.level, i.ref) for i in hits], [("error", "aldous")])

    def test_canon_names_and_allow_list_are_not_flagged(self):
        self.write("chapters/0005.md", SLOP)
        self.write("canon/characters/elara.md", "---\nname: Elara\n---\n")
        self.write("style/audit.yaml", "allow: [nod, whisper]\nlimits: {fragments: 500}\nnames: [Kaelen]\n")
        _, findings = audit.audit_chapter(self.book(), 5)
        by = {f.code: f for f in findings}
        self.assertNotIn("Elara", by["default-names"].detail)
        # the user's ban holds even for a name on a card, in `allow` or in `names`
        self.assertTrue(by["banned-names"].flagged)
        self.assertIn("Elara", by["banned-names"].detail)
        self.assertIn("Kael", by["banned-names"].detail)
        self.assertNotIn("nod ×", by["words"].detail)
        self.assertFalse(by["fragments"].flagged)

    def test_dialogue_is_not_counted_as_fragments(self):
        self.write("chapters/0005.md", '"No."\n\n"Yes."\n\n"Fine."\n\n' + CLEAN)
        _, findings = audit.audit_chapter(self.book(), 5)
        frag = next(f for f in findings if f.code == "fragments")
        self.assertFalse(any(q.startswith('"') for q in frag.quotes))

    def test_system_boxes_per_scene(self):
        boxes = "\n\n".join(f"[Stat {i}: +1]" for i in range(5))
        self.write("chapters/0005.md", CLEAN + "\n\n" + boxes + "\n\n* * *\n\n" + CLEAN + "\n\n[Level up]\n")
        _, findings = audit.audit_chapter(self.book(), 5)
        box = next(f for f in findings if f.code == "boxes-per-scene")
        self.assertEqual(box.value, 5)
        self.assertTrue(box.flagged)
        self.assertIn("6 boxes in 2 scenes", box.detail)

    def test_echoes_across_chapters(self):
        line = "He reached for the hilt of the old iron sword at his hip and drew it slowly."
        for n in range(5, 10):
            self.write(f"chapters/{n:04d}.md", f"Chapter {n} opens on day {n * 7} at gate number {n}.\n\n{line}\n")
        _, findings = audit.audit_chapter(self.book(), 9)
        echo = next(f for f in findings if f.code == "echo-ngrams")
        self.assertGreater(echo.value, 0)
        self.assertIn("iron sword", echo.detail)

    def test_cli_logs_counts_and_writes_report(self):
        rc, out = self.run_cli("audit", "4")
        self.assertEqual(rc, 0, out)
        self.assertTrue((self.root / "briefs" / "audit-0004.md").is_file())
        row = metrics.load(self.book())[4]
        self.assertTrue(row["words"])
        self.assertIn("phrase_per_1k", row)
        rc, _ = self.run_cli("audit", "1-3", "--no-log")
        self.assertEqual(rc, 0)
        self.assertEqual(sorted(metrics.load(self.book())), [4])

    def test_audit_file_and_json(self):
        p = self.root / "draft-a.txt"
        p.write_text(SLOP, encoding="utf-8")
        rc, out = self.run_cli("audit", "--file", str(p))
        self.assertEqual(rc, 0, out)
        self.assertTrue((self.root / "briefs" / "audit-draft-a.md").is_file())
        rc, out = self.run_cli("audit", "--file", str(p), "--json")
        self.assertIn('"findings"', out)
        self.assertFalse(metrics.path(self.book()).exists())

    def test_calibrate_sets_limits(self):
        with tempfile.TemporaryDirectory() as tmp:
            for i in range(4):
                Path(tmp, f"h{i}.txt").write_text(human_chapter(i), encoding="utf-8")
            rc, out = self.run_cli("audit", "--calibrate", tmp)
            self.assertEqual(rc, 0, out)
        cfg = audit.load_settings(self.book())
        self.assertIsNotNone(cfg["baseline"])
        self.assertIn("fragments", cfg["baseline"]["limits"])
        self.assertEqual(cfg["limits"]["fragments"], cfg["baseline"]["limits"]["fragments"])
        rc, _ = self.run_cli("audit", "--calibrate", str(self.root / "canon"))
        self.assertEqual(rc, 2)  # too few prose files

    def test_bad_extra_phrase_is_an_error(self):
        self.write("style/audit.yaml", "extra_phrases: ['(unclosed']\n")
        rc, _ = self.run_cli("audit", "4")
        self.assertEqual(rc, 2)


class TestContract(DemoCase):
    def test_contract_fields_and_exemplars_in_brief(self):
        self.write("outline/plan.yaml", "5:\n  pov: lin-feng\n  cast: [lin-feng]\n  goal: find the letter\n"
                   "  payoff_type: reveal\n  hook_type: decision\n  props: [the cracked inkstone]\n"
                   "  seeded_details: [a second seal on the letter]\n")
        self.write("style/exemplars/fight.md", "Steel rang. He stepped inside the swing.")
        self.write("style/exemplars/README.md", "INSTRUCTIONS NOT FOR THE BRIEF")
        _, text = build_brief(self.book(), 5)
        self.assertIn("payoff (what the chapter delivers): reveal", text)
        self.assertIn("hook (how the chapter ends): decision", text)
        self.assertIn("the cracked inkstone", text)
        self.assertIn("## Voice examples", text)
        self.assertIn("He stepped inside the swing", text)
        self.assertNotIn("INSTRUCTIONS NOT FOR THE BRIEF", text)
        self.assertLess(text.index("## Voice examples"), text.index("## This chapter's plan"))

    def test_plan_words_override_length(self):
        self.write("outline/plan.yaml", "5:\n  words: 40\n")
        self.write("chapters/0005.md", CLEAN)
        _, text = build_brief(self.book(), 5)
        self.assertIn("target length: ~40 words", text)
        _, findings = audit.audit_chapter(self.book(), 5)
        length = next(f for f in findings if f.code == "length")
        self.assertIn("target 32-48", length.detail)

    def test_exemplar_cap(self):
        self.write("book.yaml", "title: Demo\nexemplar_chars_in_brief: 50\n")
        self.write("style/exemplars/a.md", "First paragraph here.\n\n" + "x" * 200)
        _, text = build_brief(self.book(), 5)
        self.assertIn("First paragraph here.", text)
        self.assertNotIn("x" * 60, text)

    def test_hook_repeat_drought_and_unknown_type(self):
        plan = "".join(f"{n}:\n  goal: g\n  dread: d\n  payoff_type: {p}\n  hook_type: {h}\n" for n, p, h in
                       [(5, "none", "threat"), (6, "setup", "threat"), (7, "none", "question"),
                        (8, "none", "riddle"), (9, "victory", "decision")])
        self.write("outline/plan.yaml", plan)
        issues = lint(self.book())
        codes = {(i.code, i.ch) for i in issues}
        self.assertIn(("hook-repeat", 6), codes)
        self.assertIn(("payoff-drought", 8), codes)
        self.assertIn(("unknown-hook-type", 8), codes)
        self.assertNotIn("plan-no-contract", {c for c, _ in codes})

    def test_fact_file_shape_wins_over_plan(self):
        self.write("outline/plan.yaml", "4:\n  hook_type: threat\n5:\n  goal: g\n  payoff_type: reveal\n"
                   "  hook_type: threat\n")
        self.assertIn("hook-repeat", [i.code for i in lint(self.book())])
        p = self.root / "facts" / "0004.yaml"
        p.write_text(p.read_text(encoding="utf-8") + "hook_type: quiet\n", encoding="utf-8")
        self.assertNotIn("hook-repeat", [i.code for i in lint(self.book())])
        _, text = build_brief(self.book(), 5)
        self.assertIn("Recent chapter shapes", text)
        self.assertIn("→ quiet", text)


class TestMetrics(DemoCase):
    def test_log_import_and_report(self):
        rc, out = self.run_cli("metrics", "log", "1", "--views", "1000", "--follows", "120")
        self.assertEqual(rc, 0, out)
        csv_p = self.root / "rr.csv"
        views = [1000, 600, 560, 530, 500, 300, 285, 270, 258, 246, 234, 222, 211]
        csv_p.write_text("Chapter,Views,Comments\n" + "".join(f"{i + 1},{v},{i}\n" for i, v in enumerate(views)),
                         encoding="utf-8")
        rc, out = self.run_cli("metrics", "import", str(csv_p))
        self.assertEqual(rc, 0, out)
        rows = metrics.load(self.book())
        self.assertEqual(rows[1]["follows"], "120")  # kept from the earlier log
        self.assertEqual(rows[6]["views"], "300")
        rc, out = self.run_cli("metrics")
        self.assertEqual(rc, 0, out)
        self.assertIn("| 6 | 300 | 60% |", out)
        self.assertIn("⚠ drop", out)
        self.assertIn("Follow conversion: 120 follows", out)
        self.assertIn("Spearman", out)
        self.assertTrue((self.root / "briefs" / "metrics.md").is_file())

    def test_hook_groups_use_next_chapter(self):
        self.write("outline/plan.yaml", "".join(f"{n}:\n  hook_type: {'threat' if n % 2 else 'quiet'}\n"
                                                for n in range(5, 9)))
        for n, v in [(5, 100), (6, 90), (7, 50), (8, 45)]:
            self.run_cli("metrics", "log", str(n), "--views", str(v))
        _, out = self.run_cli("metrics")
        self.assertIn("## Hook type of a chapter", out)
        self.assertIn("threat: 90.0%", out)   # ch 5 (threat) kept 90% into ch 6
        self.assertIn("quiet: 55.6%", out)    # ch 6 (quiet) kept 50/90 into ch 7

    def test_errors(self):
        self.assertEqual(self.run_cli("metrics", "log", "3")[0], 2)
        self.assertEqual(self.run_cli("metrics", "import", str(self.root / "missing.csv"))[0], 2)
        bad = self.root / "bad.csv"
        bad.write_text("Views\n10\n", encoding="utf-8")
        self.assertEqual(self.run_cli("metrics", "import", str(bad))[0], 2)

    def test_spearman(self):
        self.assertEqual(metrics.spearman([1, 2, 3, 4], [10, 20, 30, 40]), 1.0)
        self.assertEqual(metrics.spearman([1, 2, 3, 4], [4, 3, 2, 1]), -1.0)
        self.assertIsNone(metrics.spearman([1, 1, 1], [1, 2, 3]))


class TestReviewFixesCraft(DemoCase):
    """Regression tests for the 2026-12-15 craft-layer review."""

    def run_check(self, text: str) -> dict:
        t = audit.Text(text)
        return {f.code: f for f in audit.check_text(t, audit.load_settings(None))}

    def test_multi_sentence_quotes_and_tags_are_dialogue(self):
        t = audit.Text('"I won\'t. Not today. Not ever," he said.\n\n"Run!" Lin Feng shouted.\n\n'
                       '"Is it?" she asked. The cart rolled on toward the gate.')
        self.assertEqual(t.narration_sentences, ["The cart rolled on toward the gate."])
        self.assertIn('"Run!" Lin Feng shouted.', t.sentences)

    def test_every_em_dash_is_flagged(self):
        by = self.run_check("\"Wait\u2014no!\" he said. The door -- the old one -- was open. He ran\u2013fast.")
        self.assertEqual(by["dashes"].value, 4)
        by = self.run_check("It took 20\u201330 well-made men.\n\n---\n\nThey left.")
        self.assertEqual(by["dashes"].value, 0)

    def test_curly_apostrophes_and_dashes(self):
        by = self.run_check("She couldn’t help but smile at the gate. It wasn’t fear—it was rage, plain and old.")
        self.assertGreater(by["phrase-filler"].value, 0)
        self.assertGreater(by["contrast"].value, 0)

    def test_plain_negation_and_two_item_lists_pass(self):
        by = self.run_check("He could not see the road, but he heard the cart. She did not answer, but she smiled. "
                            "Slowly, he stood and walked away.")
        self.assertEqual(by["contrast"].value, 0)
        self.assertEqual(by["triads"].value, 0)
        self.assertGreater(self.run_check("It was not anger, but grief that held him.")["contrast"].value, 0)

    def test_status_screen_and_angle_boxes(self):
        by = self.run_check(CLEAN + "\n\n[Status]\nName: Lin Feng\nLevel: 5\nQi: 40/100\n\n"
                            "<Skill acquired: Fireball>\n\nHe closed the screen.")
        self.assertEqual(by["boxes-per-scene"].value, 2)
        self.assertEqual(by["semicolons"].value, 0)
        self.assertEqual(by["markup"].value, 0)
        self.assertGreater(self.run_check(CLEAN + "\n\n<p>Hi</p>")["markup"].value, 0)

    def test_leftovers_patterns(self):
        self.assertEqual(self.run_check(CLEAN + "\n\nWord count: 3000\n\n[insert fight scene]")["leftovers"].value, 2)

    def test_quote_paragraph_numbers_match_file(self):
        t = audit.Text("[Box one]\n\n* * *\n\nShe took a deep breath and went in.")
        by = {f.code: f for f in audit.check_text(t, audit.load_settings(None))}
        self.assertTrue(by["phrase-body"].quotes[0].startswith("¶3:"))

    def test_bad_limit_keys(self):
        self.write("style/audit.yaml", "limits: {words: 2}\n")
        self.assertEqual(audit.load_settings(self.book())["limits"]["word"], 2)
        for bad in ("limits: {lenght: 2}\n", "limits: [1, 2]\n", "limits: {fragments: lots}\n"):
            self.write("style/audit.yaml", bad)
            self.assertEqual(self.run_cli("audit", "4", "--no-log")[0], 2, bad)

    def test_calibrate_without_boxes_keeps_box_limit(self):
        with tempfile.TemporaryDirectory() as tmp:
            for i in range(4):
                Path(tmp, f"h{i}.txt").write_text(human_chapter(i), encoding="utf-8")
            self.run_cli("audit", "--calibrate", tmp)
        self.assertEqual(audit.load_settings(self.book())["limits"]["boxes-per-scene"],
                         audit.DEFAULT_LIMITS["boxes-per-scene"][0])

    def test_range_json_is_one_document(self):
        import json
        rc, out = self.run_cli("audit", "1-4", "--json", "--no-log")
        self.assertEqual(rc, 0)
        self.assertEqual([d["chapter"] for d in json.loads(out)], [1, 2, 3, 4])

    def test_import_chapter_labels_and_bom(self):
        f = self.root / "stats.csv"
        f.write_text("Chapter,Views\nChapter 12,50\nCh. 13: The Gate,40\nTotal,90\n", encoding="utf-8")
        rc, out = self.run_cli("metrics", "import", str(f))
        self.assertEqual(rc, 0)
        self.assertIn("Imported 2 rows", out)
        self.assertIn("Skipped 1 rows", out)
        self.assertTrue(metrics.path(self.book()).read_bytes().startswith(b"\xef\xbb\xbf"))
        metrics.path(self.book()).write_bytes("chapter,views,notes\n12,50,caf\xe9\n".encode("cp1252"))
        self.assertEqual(metrics.load(self.book())[12]["notes"], "café")

    def test_console_table_is_trimmed(self):
        rows = {n: {"chapter": n, "views": 1000 - n} for n in range(1, 61)}
        metrics.save(self.book(), rows)
        rc, out = self.run_cli("metrics")
        self.assertNotIn("| 5 | 995 |", out)
        self.assertIn("| 60 | 940 |", out)
        self.assertIn("| 5 | 995 |", (self.root / "briefs" / "metrics.md").read_text(encoding="utf-8"))

    def test_old_written_chapters_are_info(self):
        for n in (3, 4):
            p = self.root / "facts" / f"{n:04d}.yaml"
            p.write_text(p.read_text(encoding="utf-8") + "hook_type: threat\n", encoding="utf-8")
        levels = {i.ch: i.level for i in lint(self.book()) if i.code == "hook-repeat"}
        self.assertEqual(levels, {4: "warn"})
        p = self.root / "facts" / "0002.yaml"
        p.write_text(p.read_text(encoding="utf-8") + "hook_type: threat\n", encoding="utf-8")
        levels = {i.ch: i.level for i in lint(self.book()) if i.code == "hook-repeat"}
        self.assertEqual(levels, {3: "info", 4: "warn"})


class TestSingleQuotesAndBible(DemoCase):
    BRITISH = ("'I won't go. Not today. Not ever,' Lin Feng said.\n\n'Run!' Old Wu shouted.\n\n"
               "'Is it Lin's?' she asked. The cart rolled on to the gate, and the boys' bags swung behind it.\n\n"
               "‘Fine,’ he said. ‘We’ll go.’")

    def test_single_quote_dialogue_is_detected(self):
        t = audit.Text(self.BRITISH)
        self.assertTrue(t.single)
        self.assertEqual(t.narration_sentences, ["The cart rolled on to the gate, and the boys' bags swung behind it."])
        self.assertIn("'Run!' Old Wu shouted.", t.sentences)
        self.assertNotIn("Not today", t.narration)

    def test_apostrophes_alone_do_not_switch_modes(self):
        t = audit.Text('Lin Feng\'s sword was the boys\' pride. "Go," he said. It wasn\'t far.')
        self.assertFalse(t.single)
        self.assertIn("Lin Feng's sword", t.narration)

    def test_dialogue_quotes_setting(self):
        self.write("chapters/0005.md", self.BRITISH)
        self.write("style/audit.yaml", "dialogue_quotes: double\n")
        t, _ = audit.audit_chapter(self.book(), 5)
        self.assertFalse(t.single)
        self.write("style/audit.yaml", "dialogue_quotes: sometimes\n")
        self.assertEqual(self.run_cli("audit", "5", "--no-log")[0], 2)

    def test_bible_rows_carry_hook_and_payoff(self):
        from novelkit.viewer import bible_data
        p = self.root / "facts" / "0004.yaml"
        p.write_text(p.read_text(encoding="utf-8") + "hook_type: Threat\npayoff_type: reveal\n", encoding="utf-8")
        rows = {c["n"]: c for c in bible_data(self.book())["chapters"]}
        self.assertEqual((rows[4]["hook"], rows[4]["payoff"]), ("threat", "reveal"))
        self.assertEqual(rows[1]["hook"], "")


class TestNewBookCraftFiles(unittest.TestCase):
    def test_new_book_has_style_layer(self):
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
                    self.assertEqual(main(["new-book", "b", "--title", "B"]), 0)
                    self.assertEqual(main(["--book", "b", "status"]), 0)
                root = Path(tmp) / "b"
                self.assertTrue((root / "style" / "exemplars" / "README.md").is_file())
                self.assertTrue((root / "style" / "audit.yaml").is_file())
                self.assertIn("placeholders", out.getvalue())
                book = Book(root)
                self.assertEqual(book.config["words_per_chapter"], 1350)
                self.assertIn("victory-cost", book.config["hook_types"])
                self.assertEqual(audit.load_settings(book)["allow"], set())
            finally:
                for mod in (nb, nc, ns):
                    mod.BOOKS_DIR = old


if __name__ == "__main__":
    unittest.main()
