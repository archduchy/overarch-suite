"""Tests for the story layer: reader knowledge, engines, earned losses, big turns and the cold reader."""
from __future__ import annotations

import json
import unittest

from test_novelkit import DemoCase  # noqa: E402  (also puts tools/ on sys.path)

from novelkit.brief import build_brief, checkpack, ingest_prep  # noqa: E402
from novelkit.lint import lint  # noqa: E402
from novelkit.model import Story, is_sheet  # noqa: E402
from novelkit.reader import build_readpack, report  # noqa: E402
from novelkit.viewer import bible_data  # noqa: E402


class StoryCase(DemoCase):
    def append(self, rel: str, text: str):
        p = self.root / rel
        p.write_text(p.read_text(encoding="utf-8") + text, encoding="utf-8")

    def found(self, code: str) -> list:
        return [i for i in lint(self.book()) if i.code == code]


class TestReaderKnowledge(StoryCase):
    def test_reader_learns_with_the_pov_character(self):
        self.assertEqual(Story(self.book(), upto=2).secrets["wu-identity"]["reader"], "hidden")
        self.assertEqual(Story(self.book()).secrets["wu-identity"]["reader"], "knows")

    def test_explicit_state_beats_the_pov_rule(self):
        p = self.root / "facts" / "0003.yaml"
        p.write_text(p.read_text(encoding="utf-8").replace(
            "secrets:\n", "secrets:\n  reader:\n    - {id: wu-identity, state: suspects}\n"), encoding="utf-8")
        self.assertEqual(Story(self.book()).secrets["wu-identity"]["reader"], "suspects")

    def test_reader_id_is_not_an_entity(self):
        self.write("facts/0005.yaml", "chapter: 5\nsummary: s\npov: lin-feng\nsecrets:\n  new:\n"
                   "    - {id: a, text: A, known_by: [reader, mei-ling]}\n    - {id: b, text: B}\n"
                   "  learn:\n    - {id: b, who: reader}\n")
        s = Story(self.book())
        self.assertNotIn("reader", s.entities)
        self.assertEqual((s.secrets["a"]["reader"], s.secrets["b"]["reader"]), ("knows", "knows"))
        self.assertEqual(list(s.secrets["a"]["known_by"]), ["mei-ling"])

    def test_bad_states_and_reserved_id(self):
        self.write("facts/0005.yaml", "chapter: 5\nsummary: s\nsecrets:\n  new:\n    - {id: a, text: A, reader: maybe}\n"
                   "  reader:\n    - {id: nope, state: knows}\n    - junk\n")
        codes = [i.code for i in Story(self.book()).issues]
        self.assertEqual(codes.count("bad-reader-state"), 2)
        self.assertIn("secret-unknown", codes)
        self.write("canon/characters/reader.md", "---\nid: reader\nname: Reader\n---\n")
        self.assertIn("reserved-id", [i.code for i in Story(self.book()).issues])
        self.assertEqual(self.run_cli("new-entity", "character", "reader", "Reader")[0], 2)

    def test_brief_says_how_to_use_it(self):
        _, text = build_brief(self.book(), 3)  # reader hidden, Old Wu knows but isn't planned: Lin Feng's scene
        self.assertIn("the reader: does NOT know", text)
        self.write("outline/plan.yaml", "5:\n  cast: [lin-feng, mei-ling]\n")
        _, text = build_brief(self.book(), 5)
        self.assertIn("KNOWS → suspense: let the reader watch Mei Ling act without it", text)

    def test_unrecorded_state_is_a_warning_on_the_newest_chapter(self):
        self.write("facts/0005.yaml", "chapter: 5\nsummary: s\nsecrets:\n  new:\n    - {id: a, text: A}\n")
        self.assertEqual([i.level for i in self.found("reader-unrecorded")], ["warn"])
        self.write("facts/0006.yaml", "chapter: 6\nsummary: s\n")
        self.assertEqual([i.level for i in self.found("reader-unrecorded")], ["info"])

    def test_cli_lists_what_the_reader_knows(self):
        rc, out = self.run_cli("secrets", "--who", "reader", "--at", "2")
        self.assertEqual(rc, 0)
        self.assertIn("Hidden from the reader:", out)
        self.assertIn("reader: knows", self.run_cli("secrets")[1])


class TestEngine(StoryCase):
    def test_engine_in_brief_and_changed_by_a_chapter(self):
        self.append("facts/0004.yaml", "changes:\n  - {id: lin-feng, field: engine.false_belief, value: some gifts are "
                    "free, note: Mei Ling wanted nothing back}\n")
        early, late = Story(self.book(), upto=3), Story(self.book())
        self.assertEqual(early.entities["lin-feng"]["engine"]["false_belief"], "every kindness is a debt")
        self.assertEqual(late.entities["lin-feng"]["engine"]["false_belief"], "some gifts are free")
        self.assertNotIn("engine.false_belief", late.entities["lin-feng"]["fields"])
        _, text = build_brief(self.book(), 5)
        self.assertIn("wrongly believes some gifts are free", text)

    def test_unknown_key_and_bad_card(self):
        self.append("facts/0004.yaml", "changes:\n  - {id: lin-feng, field: engine.mood, value: x}\n")
        self.assertIn("engine-unknown-key", self.codes())
        self.write("canon/characters/x.md", "---\nid: x\nname: Xavier\nengine: brave\n---\n")
        self.assertIn("load-error", self.codes(level="error"))

    def test_missing_engine_warns_only_before_it_matters(self):
        self.write("canon/characters/hua.md", "---\nid: hua\nname: Hua\ntags: [major]\nengine: {want: gold, fear: ''}\n---\n")
        self.assertEqual([i.level for i in self.found("no-engine")], ["info"])
        self.assertNotIn("want", self.found("no-engine")[0].msg)
        self.write("outline/plan.yaml", "5:\n  cast: [hua]\n")
        self.assertEqual([i.level for i in self.found("no-engine")], ["warn"])

    def test_new_character_card_has_the_empty_engine(self):
        self.assertEqual(self.run_cli("new-entity", "character", "hua", "Hua")[0], 0)
        self.assertIn("false_belief", (self.root / "canon/characters/hua.md").read_text(encoding="utf-8"))
        self.assertEqual(self.book().entities()["hua"]["engine"], {})


class TestLosses(StoryCase):
    PLAN = "6:\n  pov: lin-feng\n  loss: {lost: mei-ling, kind: betrayal}\n"

    def test_planned_loss_counts_earlier_chapters(self):
        self.write("outline/plan.yaml", self.PLAN)
        hit = [i for i in self.found("loss-unearned") if i.ref == "mei-ling"]
        self.assertEqual([(i.level, i.ch) for i in hit], [("warn", 6)])
        self.assertIn("only 0 of 3", hit[0].msg)
        bond = "bonds:\n" + "  - {a: mei-ling, b: lin-feng, text: they share tea}\n" * 5
        self.append("facts/0004.yaml", bond)  # five moments in one chapter are still one chapter
        self.assertIn("only 1 of 3", [i for i in self.found("loss-unearned") if i.ref == "mei-ling"][0].msg)
        self.write("book.yaml", "title: Demo\nbonds_before_loss: 1\n")
        self.assertEqual([i for i in self.found("loss-unearned") if i.ref == "mei-ling"], [])

    def test_major_death_is_checked_but_not_a_villains(self):
        self.assertEqual([(i.ch, i.level) for i in self.found("loss-unearned")], [(3, "info")])
        p = self.root / "canon/characters/old-wu.md"
        p.write_text(p.read_text(encoding="utf-8").replace("mentor", "villain"), encoding="utf-8")
        self.assertEqual(self.found("loss-unearned"), [])

    def test_another_characters_planned_loss_keeps_the_death_check(self):
        self.write("outline/plan.yaml", "9:\n  loss: {who: mei-ling, lost: old-wu}\n")
        self.assertIn(3, [i.ch for i in self.found("loss-unearned")])

    def test_loss_chapter_brings_the_lost_one_into_the_brief(self):
        self.append("facts/0004.yaml", "bonds:\n  - {a: mei-ling, b: lin-feng, text: they share tea}\n")
        self.write("outline/plan.yaml", "5:\n  cast: [lin-feng]\n  loss: {who: lin-feng, lost: mei-ling}\n")
        _, text = build_brief(self.book(), 5)
        self.assertIn("they share tea", text)
        self.assertIn("### Mei Ling", text)

    def test_brief_asks_for_bonds_without_giving_the_loss_away(self):
        self.write("outline/plan.yaml", "5:\n  cast: [lin-feng, mei-ling]\n" + self.PLAN)
        _, text = build_brief(self.book(), 5)
        self.assertIn("Lin Feng and Mei Ling: 0 of 3 chapters so far", text)
        self.assertNotIn("betrayal", text)
        self.assertIn("Old Wu teaches him to breathe", text)  # the dead mentor's habits stay usable

    def test_malformed_loss_and_bond(self):
        self.write("outline/plan.yaml", "5:\n  loss: everything\n6:\n  loss: {who: ghost, lost: mei-ling}\n")
        self.append("facts/0004.yaml", "bonds:\n  - {a: lin-feng}\n  - nope\n")
        codes = self.codes()
        self.assertIn("bad-loss", codes)
        self.assertIn("outline-unknown-id", codes)
        self.assertEqual(codes.count("bad-bond"), 2)
        build_brief(self.book(), 5)


class TestTurns(StoryCase):
    def turn(self, rejected: int, rests: str):
        self.write("outline/plan.yaml", "5:\n  turn: Elder Qin hired the masked man\n  rejected: ["
                   + ", ".join(f"OBVIOUS{i}" for i in range(rejected)) + f"]\n  rests_on:\n{rests}")

    GOOD = ("    - {ch: 1, quote: 'Keep that hidden,   BOY'}\n"
            "    - {ch: 4, quote: told Lin Feng the pendant was a sect key}\n")

    def test_earned_turn_is_clean_and_rejects_stay_out_of_the_brief(self):
        self.turn(5, self.GOOD)
        self.assertEqual([c for c in self.codes() if c.startswith("turn-")], [])
        _, text = build_brief(self.book(), 5)
        self.assertIn("Elder Qin hired the masked man", text)
        self.assertIn('ch 4, quote "told Lin Feng', text)
        self.assertNotIn("OBVIOUS", text)
        self.write("chapters/0005.md", "Lin Feng waited.\n")
        self.assertNotIn("OBVIOUS", checkpack(self.book(), 5)[1])

    def test_padding_the_planted_details_does_not_count(self):
        same = "    - {ch: 1, quote: Keep that hidden}\n"
        for rests in (same + same, same + "    - {ch: 2, quote: ' '}\n", same + "    - {ch: 2, quote: the}\n"):
            self.turn(5, rests)
            self.assertIn("turn-unplanted", self.codes())

    def test_dashes_and_ellipses_match(self):
        self.append("chapters/0004.md", "\nHe waited\u2014then ran\u2026 and ran.\n")
        self.turn(5, "    - {ch: 4, quote: He waited - then ran... and ran}\n    - {ch: 1, quote: Keep that hidden}\n")
        self.assertEqual([c for c in self.codes() if c.startswith("turn-")], [])

    def test_invented_detail_is_caught(self):
        self.turn(2, "    - {ch: 1, quote: the beggar wore a steward's ring}\n    - {ch: 9, quote: later}\n    - loose\n")
        codes = self.codes()
        for c in ("turn-obvious", "turn-quote-missing", "turn-bad-detail", "turn-unplanted"):
            self.assertIn(c, codes)

    def test_old_turns_are_left_alone(self):
        self.write("outline/plan.yaml", "2:\n  turn: something\n")
        self.assertEqual([c for c in self.codes() if c.startswith("turn-")], [])


class TestColdReader(StoryCase):
    DIARY = ("chapter: 3\nmemory: A boy has a warm stone.\nhopes: [he is safe]\nfears: [the masked man comes back]\n"
             "expects:\n  - {text: the steward is behind it, confidence: 60}\n")

    def test_pack_holds_prose_only(self):
        self.write("outline/plan.yaml", "4:\n  dread: PLANNEDDREAD\n  turn: PLANNEDTURN\n")
        path, text = build_readpack(self.book(), 4)
        self.assertEqual(path, "briefs/read-0004.md")
        for n in range(1, 5):
            self.assertIn(self.book().chapter_body(n)[:40], text)
        for leak in ("PLANNED", "wu-identity", "false_belief", "every kindness", "masked-man"):
            self.assertNotIn(leak, text)

    def test_pack_continues_from_the_diary(self):
        self.write("reader/0003.yaml", self.DIARY)
        self.write("reader/0004.yaml", "memory: FROMLATER\n")
        _, text = build_readpack(self.book(), 4)
        self.assertIn("A boy has a warm stone.", text)
        self.assertIn("the steward is behind it (confidence: 60)", text)
        self.assertIn("already read this one", text)
        self.assertNotIn("FROMLATER", text)
        self.assertNotIn(self.book().chapter_body(1)[:40], text)

    def test_long_gap_uses_summaries(self):
        self.write("book.yaml", "title: Demo\nreader_catch_up_chapters: 2\n")
        _, text = build_readpack(self.book(), 4)
        self.assertIn("## You skipped chapters 1-2", text)
        self.assertIn(self.book().chapter_body(2)[-60:].split("\n")[-1], text)
        self.assertNotIn("Old Wu takes Lin Feng to Azure Peak", text)  # the fact-file summary
        self.assertEqual(self.run_cli("readpack", "9")[0], 2)

    def test_gap_stays_small_in_a_long_book(self):
        for n in range(5, 120):
            self.write(f"chapters/{n:04d}.md", "word " * 1000)
        _, text = build_readpack(self.book(), 119)
        self.assertLess(len(text.split()), 6 * 1000 + 8 * 160 + 200)

    def test_rerun_moves_the_old_diary_away(self):
        self.write("reader/0004.yaml", self.DIARY)
        self.assertIn("moved to briefs/reader-0004-old.yaml", self.run_cli("readpack", "4")[1])
        self.assertFalse((self.root / "reader/0004.yaml").exists())
        self.assertTrue((self.root / "briefs/reader-0004-old.yaml").exists())

    def test_odd_diaries_do_not_stop_anything(self):
        for bad in (b"when: 2026-02-30\n", b"2026-02-03: x\n", b"felt: \xff\xfe\n", b"- a\n"):
            (self.root / "reader").mkdir(exist_ok=True)
            (self.root / "reader/0003.yaml").write_bytes(bad)
            self.assertIn("reader-unreadable", self.codes())
            self.assertIn("1 diaries unreadable", self.run_cli("status")[1])
            self.assertIn("unreadable diary", self.run_cli("readpack", "4")[1])

    def test_report_compares_with_the_plan(self):
        self.assertIn("No reading diary yet", report(self.book()))
        self.write("reader/0003.yaml", self.DIARY)
        self.write("reader/0004.yaml", "fears: [the key]\n")
        self.write("outline/plan.yaml", "4:\n  dread: the masked man\n  turn: the steward did it\n6:\n  turn: Mei Ling lies\n")
        text = report(self.book())
        self.assertIn("Expected after ch 3: the steward is behind it", text)
        self.assertIn("Coming turn, ch 6: Mei Ling lies", text)
        self.assertEqual(self.run_cli("reader", "3")[0], 0)
        self.assertEqual(self.run_cli("reader", "1")[0], 2)
        self.assertIn("read through ch 4", self.run_cli("status")[1])

    def test_no_fear_and_broken_diary(self):
        self.write("reader/0004.yaml", "fears: []\n")
        self.assertEqual([i.level for i in self.found("reader-no-fear")], ["warn"])
        self.append("facts/0004.yaml", "hook_type: quiet\n")
        self.assertEqual([i.level for i in self.found("reader-no-fear")], ["info"])
        self.write("reader/0004.yaml", "fears: [a\n")
        self.assertIn("reader-unreadable", self.codes())
        self.assertNotIn("Canon problems", build_brief(self.book(), 5)[1])


class TestHandWrittenMistakes(StoryCase):
    def test_wrong_shapes_in_plans_are_reported(self):
        self.write("outline/plan.yaml", "5:\n  pov: {id: lin-feng}\n  cast: [{id: mei-ling}, [old-wu]]\n"
                   "  threads: [{id: masked-man}]\n  turn: {a: b}\n  rests_on: {ch: x}\n")
        self.write("outline/arcs.yaml", "arcs:\n  - {id: a, chapters: [1, 9], cast: [{id: lin-feng}]}\n")
        self.assertEqual(self.codes().count("bad-plan"), 5)
        build_brief(self.book(), 5)
        self.assertEqual(self.run_cli("status")[0], 0)

    def test_wrong_shapes_in_fact_files_are_reported(self):
        self.write("facts/0005.yaml", "chapter: 5\nsummary: s\npresent: [lin-feng]\nchanges:\n"
                   "  - {id: [lin-feng], field: status, value: dead}\nquotes:\n  - {who: [a, b], text: hi}\n")
        self.write("chapters/0006.md", "Lin Feng waited.\n")
        self.assertIn("bad-id", self.codes())
        build_brief(self.book(), 6)
        checkpack(self.book(), 6)
        self.write("facts/0005.yaml", "chapter: 5\ndate: 2026-02-30\n")
        self.write("chapters/0005.md", "Rain.\n")
        self.assertIn("facts-unreadable", self.codes())

    def test_blank_settings_use_defaults(self):
        self.write("book.yaml", "title: Demo\nbonds_before_loss:\nreader_catch_up_chapters:\n")
        self.assertIn("loss-unearned", self.codes())
        build_readpack(self.book(), 4)

    def test_engine_typos_and_whole_engine_changes(self):
        self.append("facts/0004.yaml", "changes:\n  - {id: lin-feng, field: engine, value: {want: peace}}\n"
                    "  - {id: mei-ling, field: engine, value: brave}\n")
        s = Story(self.book())
        self.assertEqual(s.entities["lin-feng"]["engine"]["want"], "peace")
        self.assertIn("bad-change", [i.code for i in s.issues])
        self.write("canon/characters/hua.md", "---\nid: hua\nname: Hua\nengine: {wants: gold}\n---\n")
        self.assertIn("engine-unknown-key", self.codes())


class TestPacks(StoryCase):
    def test_moments_and_clues_reach_the_packs(self):
        p = self.root / "facts" / "0003.yaml"
        p.write_text(p.read_text(encoding="utf-8").replace(
            "secrets:\n", "secrets:\n  reader:\n    - {id: wu-identity, state: suspects, note: the hidden door}\n"),
            encoding="utf-8")
        self.assertIn("(ch 3: the hidden door)", build_brief(self.book(), 5)[1])
        self.assertIn("the hidden door", self.run_cli("secrets", "--who", "reader")[1])
        pack = checkpack(self.book(), 4)[1]
        self.assertIn("the hidden door", pack)
        self.assertIn("Old Wu teaches him to breathe", pack)
        self.assertIn("Old Wu teaches him to breathe", self.run_cli("state", "lin-feng")[1])

    def test_no_directions_for_the_dead(self):
        self.write("outline/plan.yaml", "5:\n  cast: [lin-feng, old-wu]\n9:\n  loss: {who: lin-feng, lost: old-wu}\n")
        _, text = build_brief(self.book(), 5)
        self.assertNotIn("Bonds to build", text)
        self.assertNotIn("watch Old Wu", text)

    def test_ingest_prep_and_viewer(self):
        _, text = ingest_prep(self.book(), 4)
        self.assertIn("bonds: []", text)
        self.assertIn("reader: knows", text)
        json.dumps(bible_data(self.book()))


if __name__ == "__main__":
    unittest.main()


SHEET = "## In one line\nA boy.\n\n## Temper\nCalm.\n\n## Voice\n\"Hi.\"\n"


class TestCharacterSheet(StoryCase):
    def test_is_sheet_needs_all_three_headings(self):
        self.assertTrue(is_sheet(SHEET))
        self.assertTrue(is_sheet("## in one line\nx\n## TEMPER\n## Voice\n"))
        self.assertFalse(is_sheet("## In one line\nx\n## Voice\ny"))
        self.assertFalse(is_sheet("In one line\nTemper\nVoice"))
        self.assertFalse(is_sheet(""))

    def test_planned_unwritten_character_without_sheet_warns(self):
        self.write("canon/characters/hua.md", "---\nid: hua\nname: Hua\n---\n## Appearance\nTall.\n")
        self.write("outline/plan.yaml", "5:\n  pov: lin-feng\n  cast: [lin-feng, hua]\n")
        w = self.found("no-character-sheet")
        self.assertEqual([(i.level, i.ch, i.ref) for i in w if i.ref == "hua"], [("warn", 5, "hua")])
        self.assertIn("canon/characters/hua.md", w[0].msg)
        self.assertNotIn("lin-feng", [i.ref for i in w if i.level == "warn"])

    def test_written_only_character_is_a_note(self):
        self.write("canon/characters/mei-ling.md", "---\nid: mei-ling\nname: Mei Ling\n---\n## Appearance\nTall.\n")
        got = [(i.level, i.ref) for i in self.found("no-character-sheet")]
        self.assertIn(("info", "mei-ling"), got)
        self.assertNotIn("warn", [lv for lv, _ in got])

    def test_sheet_silences_the_check(self):
        self.write("canon/characters/hua.md", "---\nid: hua\nname: Hua\n---\n" + SHEET)
        self.write("outline/plan.yaml", "5:\n  cast: [hua]\n")
        self.assertEqual([i for i in self.found("no-character-sheet") if i.ref == "hua"], [])

    def test_brief_warns_about_cast_without_sheet(self):
        self.write("canon/characters/hua.md", "---\nid: hua\nname: Hua\n---\n## Appearance\nTall.\n")
        self.write("outline/plan.yaml", "5:\n  pov: lin-feng\n  cast: [lin-feng, hua]\n")
        _, text = build_brief(self.book(), 5)
        self.assertIn("No character sheet", text)
        self.assertIn("Hua (`hua`)", text)
        self.write("canon/characters/hua.md", "---\nid: hua\nname: Hua\n---\n" + SHEET)
        self.assertNotIn("Hua (`hua`)", build_brief(self.book(), 5)[1].split("## Style guide")[0])

    def test_viewer_data_flags_sheets(self):
        d = {e["id"]: e["sheet"] for e in bible_data(self.book(), Story(self.book()))["entities"]}
        self.assertTrue(d["lin-feng"])
        self.assertFalse(d["mei-ling"])

    def test_new_character_template_has_the_sheet_headings_in_order(self):
        self.assertEqual(self.run_cli("new-entity", "character", "hua", "Hua")[0], 0)
        body = (self.root / "canon/characters/hua.md").read_text(encoding="utf-8")
        heads = [l[3:] for l in body.splitlines() if l.startswith("## ")]
        self.assertEqual(heads[0], "In one line")
        self.assertEqual(heads[-1], "Voice")
        self.assertEqual(len(heads), 16)
        self.assertLess(heads.index("Temper"), heads.index("How they talk"))
        self.assertTrue(is_sheet(body))
        self.assertEqual(self.run_cli("new-entity", "place", "inn", "Inn")[0], 0)
        self.assertNotIn("In one line", (self.root / "canon/places/inn.md").read_text(encoding="utf-8"))


class TestStoryChecks(StoryCase):
    """The quiet notes of P5: a price for a win, an aftermath, an object's meaning, the theme's sides."""

    def on(self, extra: str = ""):
        self.append("book.yaml", "\nstory_checks: true\n" + extra)

    def fact(self, n: int, extra: str = "", summary: str = "They walk on."):
        self.write(f"facts/{n:04d}.yaml", f"chapter: {n}\ntitle: T{n}\nday: {100 + n}\nsummary: {summary}\n{extra}")

    def notes(self, code: str) -> list:
        got = self.found(code)
        self.assertEqual({i.level for i in got} - {"info"}, set())
        return [(i.ch, i.ref or None) for i in got]

    def test_a_book_without_the_fields_gets_nothing(self):
        for n in range(5, 13):
            self.fact(n, "payoff_type: win\n" if n == 9 else "changes:\n  - {id: mei-ling, field: status, value: dead}\n" if n == 6 else "")
        self.assertEqual([c for c in self.codes() if c.startswith("story-")], [])
        self.on()
        self.assertEqual({c for c in self.codes() if c.startswith("story-")}, {"story-cost", "story-aftermath"})

    def test_only_a_plain_true_switches_them_on(self):
        self.fact(5, "payoff_type: win\n")
        self.fact(6), self.fact(7)
        base = (self.root / "book.yaml").read_text(encoding="utf-8")
        for v in ("no", "maybe", "[1]", "1"):
            self.write("book.yaml", f"{base}\nstory_checks: {v}\n")
            self.assertEqual(self.found("story-cost"), [], v)

    def test_cost_hit_and_silence(self):
        self.on()
        for kind in ("win", "reversal", "breakthrough"):
            self.fact(5, f"payoff_type: {kind}\n")
            self.fact(6), self.fact(7)
            self.assertEqual(self.notes("story-cost"), [(5, None)], kind)
        for paid in ("changes:\n  - {id: lin-feng, field: spirit_stones, delta: -30}\n",
                     "threads:\n  open:\n    - {id: owe, title: He owes the broker a favour}\n",
                     "facts:\n  - {id: lin-feng, text: A scar across the palm}\n",
                     "changes:\n  - {id: mei-ling, field: status, value: injured}\n", "hook_type: victory-cost\n"):
            self.fact(7, paid)
            self.assertEqual(self.notes("story-cost"), [], paid)
        self.fact(7, summary="Lin Feng pays for it with his sword arm.")
        self.assertEqual(self.notes("story-cost"), [])
        self.fact(5, "payoff_type: reveal\n")
        self.fact(7)
        self.assertEqual(self.notes("story-cost"), [])

    def test_cost_waits_until_the_price_could_have_come(self):
        self.on()
        self.fact(5, "payoff_type: win\n")
        self.fact(6)
        self.assertEqual(self.notes("story-cost"), [])

    def test_what_drives_someone_is_no_price_and_no_injury(self):
        self.on()
        self.fact(5, "payoff_type: win\nchanges:\n  - {id: lin-feng, field: engine.wound, value: hurt by his father}\n")
        for n in range(6, 11):
            self.fact(n)
        self.assertEqual(self.notes("story-cost"), [(5, None)])
        self.assertEqual([x for x in self.notes("story-aftermath") if x[0] == 5], [])

    def test_aftermath_of_a_death(self):
        self.on()
        self.fact(5, "changes:\n  - {id: mei-ling, field: status, value: dead}\n")
        for n in range(6, 10):
            self.fact(n)
        self.assertNotIn((5, "mei-ling"), self.notes("story-aftermath"))       # chapter 10 is still to come
        self.fact(10)
        self.assertIn((5, "mei-ling"), self.notes("story-aftermath"))
        for trace in ("mentioned: [mei-ling]\n", "facts:\n  - {id: mei-ling, text: Buried on Willow Hill}\n",
                      "bonds:\n  - {a: lin-feng, b: mei-ling, text: He keeps her cup}\n"):
            self.fact(9, trace)
            self.assertNotIn((5, "mei-ling"), self.notes("story-aftermath"), trace)
        self.fact(9, summary="Lin Feng cannot stop thinking of Mei Ling.")
        self.assertNotIn((5, "mei-ling"), self.notes("story-aftermath"))

    def test_aftermath_of_an_injury_needs_the_wound_not_just_the_person(self):
        self.on()
        self.fact(5, "changes:\n  - {id: lin-feng, field: status, value: injured}\n")
        for n in range(6, 11):
            self.fact(n, "present: [lin-feng]\n")
        self.assertIn((5, "lin-feng"), self.notes("story-aftermath"))
        self.fact(8, "present: [lin-feng]\n", summary="The bandage comes off.")
        self.assertNotIn((5, "lin-feng"), self.notes("story-aftermath"))
        self.fact(8, "changes:\n  - {id: lin-feng, field: status, value: alive}\n")
        self.assertNotIn((5, "lin-feng"), self.notes("story-aftermath"))

    def test_aftermath_of_a_lost_thing(self):
        self.on()
        self.fact(5, "changes:\n  - {id: jade-pendant, field: status, value: stolen}\n")
        for n in range(6, 11):
            self.fact(n)
        self.assertIn((5, "jade-pendant"), self.notes("story-aftermath"))
        self.fact(5, "flashback: true\nchanges:\n  - {id: jade-pendant, field: status, value: stolen}\n")
        self.assertNotIn((5, "jade-pendant"), self.notes("story-aftermath"))

    def test_object_meaning(self):
        m = "facts:\n  - {{id: jade-pendant, text: He holds it, meaning: {}}}\n"
        self.fact(5, m.format("home"))
        self.fact(6, "mentioned: [jade-pendant]\n")
        self.assertEqual(self.notes("story-meaning"), [])                      # two chapters
        self.fact(7, m.format("Home"))
        self.assertEqual(self.notes("story-meaning"), [(7, "jade-pendant")])
        self.fact(7, m.format("a debt"))
        self.assertEqual(self.notes("story-meaning"), [])
        for n in (5, 7):                                                       # no meaning recorded at all
            self.fact(n, "mentioned: [jade-pendant]\n")
        self.assertEqual(self.notes("story-meaning"), [])

    def test_theme_sides(self):
        plan = "".join(f"{n}: {{goal: g, side: {'Mercy' if n == 25 else 'revenge'}}}\n" for n in range(10, 30))
        self.write("outline/plan.yaml", plan)
        self.assertEqual(self.notes("story-theme"), [])                        # no theme in the book
        self.append("book.yaml", "\ntheme: {question: Is it worth it?, sides: [revenge, mercy]}\n")
        self.assertEqual(self.notes("story-theme"), [(24, None)])              # 10 to 24; 26 to 29 is too short
        self.write("outline/plan.yaml", plan.replace("19: {goal: g, side: revenge}", "19: {goal: g}"))
        self.assertEqual(self.notes("story-theme"), [])                        # a plan with no side breaks the run
        self.write("outline/plan.yaml", "10: {side: greed}\n")
        self.assertEqual(self.notes("story-theme"), [(10, None)])

    def test_odd_values_are_quiet(self):
        base = (self.root / "book.yaml").read_text(encoding="utf-8")
        self.write("outline/plan.yaml", "10: {side: [a]}\n11: {side: 3}\n12: {loss: {lost: [x]}}\n")
        self.fact(5, "payoff_type: win\nchanges: [oops, {id: 4}, {id: nobody, field: status, value: fine}]\n"
                  "facts: {a: b}\nthreads: [x]\nsecrets: 3\nquotes: [1]\n")
        for n in range(6, 11):
            self.fact(n)
        for theme in ("yes", "[a, b]", "{sides: revenge}", "{sides: [a]}", "{question: x}", "{sides: {a: 1}}"):
            self.write("book.yaml", f"{base}\nstory_checks: true\ntheme: {theme}\n")
            self.assertEqual(self.notes("story-theme"), [], theme)
        self.assertIn((5, None), self.notes("story-cost"))
