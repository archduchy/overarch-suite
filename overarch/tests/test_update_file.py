"""The signed file: what is believed and what isn't, and whether it is news. Run: python tests/test_update_file.py (a second)."""
import ast
import base64
import json
import unittest

from update_common import HUB, KEY, KEY2, STRANGER, content, signed, update_file, update_trust

GOOD = signed(content())
read = lambda raw, keys=None: update_file.read(raw, KEY.public if keys is None else keys)


class Signature(unittest.TestCase):
    def no(self, raw, why, keys=None):
        got, reason = read(raw, keys)
        self.assertIsNone(got)
        self.assertIn(why, reason)

    def test_good(self):
        got, why = read(GOOD)
        self.assertEqual(("", "2.5.0", {"overarch": "2.5.0", "keystone": "1.4.0"}), (why, got["version"], got["apps"]))

    def test_t1_unknown_key_and_another_keys_signature(self):
        self.no(signed(content(), STRANGER), "no known key")
        body = GOOD.split(b"\n")[2]
        self.no(b"\n".join([b"overarch-update-v1", STRANGER.pair(body, name="test-1"), body, b""]), "signature is wrong")

    def test_one_changed_letter(self):
        a, pairs, body, _ = GOOD.split(b"\n")
        other = base64.b64encode(json.dumps(content(version="2.5.1", apps={"overarch": "2.5.1"})).encode())
        self.no(b"\n".join([a, pairs, other, b""]), "signature is wrong")

    def test_t5_signed_for_something_else(self):
        """The right key signed the same content under another first line; and the same file with that line in it."""
        body = GOOD.split(b"\n")[2]
        pair = KEY.pair(body, first=b"another-program-v1")
        self.no(b"\n".join([b"overarch-update-v1", pair, body, b""]), "signature is wrong")
        self.no(b"\n".join([b"another-program-v1", pair, body, b""]), "right form")
        self.no(b"\n".join([b"overarch-update-v1", KEY.pair(body, first=b""), body, b""]), "signature is wrong")
        alone = b"test-1 " + base64.b64encode(KEY.key.sign(body))  # the content by itself, with no first line before it
        self.no(b"\n".join([b"overarch-update-v1", alone, body, b""]), "signature is wrong")

    def test_r4_change_of_key(self):
        both = signed(content(), KEY, KEY2)
        self.assertTrue(read(both)[0])             # a copy that missed the release with the new key
        self.assertTrue(read(both, KEY2.public)[0])
        self.assertTrue(read(signed(content(), STRANGER, KEY))[0])
        self.no(signed(content(), STRANGER, KEY2), "no known key")
        body = GOOD.split(b"\n")[2]
        wrong = STRANGER.pair(body, name="test-1")
        self.no(b"\n".join([b"overarch-update-v1", STRANGER.pair(body) + b" " + wrong, body, b""]), "signature is wrong")
        keys = {**KEY.public, **KEY2.public}
        self.assertTrue(read(b"\n".join([b"overarch-update-v1", wrong + b" " + KEY2.pair(body), body, b""]), keys)[0])

    def test_keys_twice_or_too_many(self):
        self.no(signed(content(), KEY, KEY), "twice")
        self.no(signed(content(), KEY, KEY2, STRANGER, type(KEY)("test-4")), "right form")

    def test_no_key_list_or_a_broken_one_believes_nothing(self):
        self.no(GOOD, "no known key", {})
        self.no(GOOD, "signature is wrong", {"test-1": "rubbish"})
        self.assertEqual({}, update_trust.KEYS)

    def test_t11_form(self):
        a, pairs, body, _ = GOOD.split(b"\n")
        for name, raw in {"CR LF": GOOD.replace(b"\n", b"\r\n"), "BOM": b"\xef\xbb\xbf" + GOOD, "a fourth line": GOOD + b"x\n", "an empty fourth line": GOOD + b"\n",
                          "no last line end": GOOD[:-1], "two spaces": GOOD.replace(b"test-1 ", b"test-1  "), "a capital in the key's name": GOOD.replace(b"test-1", b"Test-1"),
                          "a short signature": b"\n".join([a, pairs[:-3] + b"=", body, b""]), "a letter outside": b"\n".join([a, pairs, body[:-4] + b"!!==", b""]),
                          "empty": b"", "only zeros": bytes(300), "the words of a web page": b"<!DOCTYPE html>" * 9}.items():
            with self.subTest(name):
                self.no(raw, "right form")

    def test_t8_too_long_is_not_even_looked_at(self):
        self.no(signed(content(extra="x" * 20_000)), "too long")
        self.assertTrue(read(signed(content(extra="x" * 8_000)))[0])

    def test_broken_base64_though_signed(self):
        for body in (b"abc", b"abcde", b"ab=="[:3]):
            raw = b"\n".join([b"overarch-update-v1", KEY.pair(body), body, b""])
            self.assertIsNone(read(raw)[0])


class Content(unittest.TestCase):
    """All of these are signed with the right key: a mistake of ours must not do harm either."""

    def no(self, fields):
        got, why = read(signed(fields))
        self.assertIsNone(got, fields)
        self.assertNotEqual("", why)

    def test_every_field_is_needed(self):
        for name in content().keys() - {"licence"}:
            with self.subTest(name):
                self.no({k: v for k, v in content().items() if k != name})

    def test_r10_and_t11_wrong_values(self):
        many = {f"a{i}": "1.0.0" for i in range(50)}
        for name, values in {
                "for": ["overarch", None], "version": ["2.5", "2.5.0.1", "v2.5.0", "2.5.0\n", "1234567.0.0", "٢.٥.٠", 2.5, "2.5.0/../../x"], "made": ["2027-1-1", "2027-01-01T", 20270101],
                "size": [True, 0, -1, 2_000_000_001, 1000.0, "1000", None], "space": [True, 0, -1, 1e9, "1", 10**15],
                "sha256": ["A" * 64, "a" * 63, "a" * 65, "a" * 64 + "\n", 1],
                "apps": [{}, [], {"keystone": "1.4.0"}, {"overarch": "2.4.9"}, {"overarch": "2.5.0", "Bad": "1.0.0"}, {"overarch": "2.5.0", "../x": "1.0.0"},
                         {"overarch": "2.5.0", "a": 1}, {"overarch": "2.5.0", "a" * 32: "1.0.0"}, {"overarch": "2.5.0", **many}],
                "licence": ["", None, 1.1, 1, True, ["1.1"], "1.", ".1", "1..1", "v1.1", "1.1 ", "1.1\n", "1.1-beta", "1,1", "\u0661.\u0661", "1.1.1.1.1", "12345", "1.1 /VERYSILENT"],
                "news": [[], "a line", ["x"] * 9, [""], [7], ["x" * 141], ["x" * 10_000]]}.items():
            for v in values:
                with self.subTest(f"{name}: {v!r:.60}"):
                    self.no(content(**{name: v}))

    def test_the_licence(self):
        for v in ("1.1", "2", "1.10", "10.0.1.9999"):
            self.assertEqual(v, read(signed(content(licence=v)))[0]["licence"])
        without = {k: v for k, v in content().items() if k != "licence"}
        self.assertEqual("", read(signed(without))[0]["licence"])  # an update all the same, but never one without the pages

    def test_t9_characters_that_can_mislead(self):
        for c in "\n\r\t\0\x1b\x7f\x85\u2028\u2029\u200b\u200e\u200f\u202a\u202e\u2066\u2069\ufeff\u061c\ud800":
            with self.subTest(hex(ord(c))):
                self.no(json.dumps(content(news=[f"fine {c} fine"])).encode())
        for line in ("<script>alert(1)</script>", "Zoë's new brush – 100 % & more", "日本語"):  # text like any other: the page never reads it as HTML
            self.assertEqual([line], read(signed(content(news=[line])))[0]["news"])

    def test_r10_double_fields_deep_and_odd_json(self):
        text = json.dumps(content())
        for name, raw in {"twice": text[:-1] + ', "version": "2.5.0"}', "twice inside": text.replace('"keystone"', '"overarch"'), "NaN": text.replace('"size": 1000', '"size": NaN'),
                          "NaN in a field that is passed over": text[:-1] + ', "x": NaN}', "endless": text.replace('"size": 1000', '"size": Infinity'), "deep": "[" * 6000, "deep and whole": text[:-1] + ', "x": ' + "[" * 3000 + "]" * 3000 + "}",
                          "a list": "[]", "a number": "7", "nothing": " ", "something behind it": text + "x", "a BOM": "\ufeff" + text}.items():
            with self.subTest(name):
                self.no(raw.encode())
        self.no(b"\xff\xfe" + text.encode("utf-16-le"))

    def test_an_unknown_field_is_passed_over(self):
        got = read(signed(content(later="something new", serial=4)))[0]
        self.assertEqual({"version", "made", "size", "sha256", "space", "apps", "news", "licence"}, set(got))


class Newer(unittest.TestCase):
    HERE = {"apps": {"overarch": {"version": "2.4.0"}, "keystone": {"version": "1.4.0"}}, "known": ["overarch", "keystone"]}

    def says(self, there, highest="", here=None):
        return update_file.newer(content(there["overarch"], apps=there), here or self.HERE, highest)

    def test_numbers_part_by_part(self):
        self.assertTrue(self.says({"overarch": "2.10.0"}, "2.9.0")["news"])
        self.assertFalse(self.says({"overarch": "2.9.0"}, "2.10.0")["news"])

    def test_same_and_older(self):
        self.assertEqual({"news": False, "old": False, "ahead": []}, self.says({"overarch": "2.4.0", "keystone": "1.4.0"}))
        self.assertEqual({"news": False, "old": False, "ahead": ["overarch"]}, self.says({"overarch": "2.3.0", "keystone": "1.4.0"}))

    def test_t3_between_installed_and_highest_seen(self):
        r = self.says({"overarch": "2.5.0", "keystone": "1.4.0"}, "2.6.0")
        self.assertEqual((False, True), (r["news"], r["old"]))
        self.assertTrue(self.says({"overarch": "2.6.0"}, "2.6.0")["news"])

    def test_an_app_that_is_newer_here(self):
        r = self.says({"overarch": "2.5.0", "keystone": "1.3.0"})
        self.assertEqual((False, ["keystone"]), (r["news"], r["ahead"]))

    def test_new_apps(self):
        same = {"overarch": "2.4.0", "keystone": "1.4.0"}
        self.assertTrue(self.says({**same, "easel": "1.0.0"})["news"])
        left_out = {**self.HERE, "known": ["overarch", "keystone", "easel"]}
        self.assertFalse(self.says({**same, "easel": "1.0.0"}, here=left_out)["news"])

    def test_only_a_part_of_an_app_is_behind(self):
        self.assertTrue(self.says({"overarch": "2.4.0", "keystone": "1.4.1"})["news"])

    def test_a_number_here_that_is_none_counts_as_old(self):
        self.assertTrue(self.says({"overarch": "2.4.0"}, here={"apps": {"overarch": {"version": None}}, "known": []})["news"])


class Constants(unittest.TestCase):
    def test_nothing_of_a_test_in_the_real_constants(self):
        """The guard of the release reads the same file: real addresses, https only, and no test key."""
        text = (HUB / "update_trust.py").read_text(encoding="utf-8")
        for word in ("127.0.0.1", "localhost", "http://", "test-"):
            self.assertNotIn(word, text)
        for line in ast.parse(text).body[1:]:  # after the description: names with fixed values, nothing that is worked out
            self.assertIsInstance(line, ast.Assign)
            ast.literal_eval(line.value)
        self.assertEqual(("https://github.com/OWNER/overarch-suite/releases", ("github.com", "*.githubusercontent.com"), {}, "OverarchAppsSetup", None),
                         (update_trust.PAGE, update_trust.HOSTS, update_trust.KEYS, update_trust.MUTEX, update_trust.CERTIFICATES))


if __name__ == "__main__":
    unittest.main()
