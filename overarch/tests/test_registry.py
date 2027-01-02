import json
import unittest

from common import PYW, Bench
from hub import winapi
from hub.registry import Registry, script_of


class Config(unittest.TestCase):
    def setUp(self):
        self.b = Bench()
        self.addCleanup(self.b.clean)

    def test_mistakes_keep_the_last_good_list(self):
        self.b.app("one")
        p = self.b.write()
        r = Registry(p)
        good = p.read_text()
        self.assertEqual(([a.id for a in r.apps], r.error), (["one"], ""))
        d = json.loads(good)
        bad = ["{", "[]", json.dumps({"apps": [1]}), json.dumps({"apps": d["apps"] * 2})]
        for change in ({"id": "../x"}, {"run": "calc.exe"}, {"run": []}, {"run": ["go.bat"]}, {"run": ["x.cmd", "a"]},
                       {"run": [PYW]}, {"folder": "relative"}, {"name": ""}, {"start_seconds": "9"}, {"server": {}},
                       {"beta": "yes"}, {"beta": 1}, {"beta": None}):
            bad.append(json.dumps({"apps": [{**d["apps"][0], **change}]}))
        for i, text in enumerate(bad):
            p.write_text(text + " " * i)
            r.refresh()
            self.assertTrue(r.error, text)
            self.assertEqual([a.id for a in r.apps], ["one"])
        p.unlink()
        r.refresh()
        self.assertIn("not there", r.error)
        rev = r.rev
        r.refresh()
        self.assertEqual(r.rev, rev)
        p.write_text("\ufeff" + good, encoding="utf-8")
        r.refresh()
        self.assertEqual(r.error, "")

    def test_beta_is_passed_to_the_page(self):
        self.b.app("one", {"beta": True})
        self.b.app("two")
        self.assertEqual([a["beta"] for a in self.b.control().info()["apps"]], [True, False])

    def test_an_edit_shows_at_once(self):
        self.b.app("one")
        c = self.b.control()
        rev = c.state()["rev"]
        self.b.entries[0]["name"] = "Renamed app"
        self.b.write()
        self.assertGreater(c.state()["rev"], rev)
        self.assertEqual(c.info()["apps"][0]["name"], "Renamed app")

    def test_refresh_reads_everything_again(self):
        d = self.b.app("one", {"icon": "i.svg", "updated": {"record": "r.json", "time": "at"}})
        (d / "i.svg").write_text("<svg/>")
        (d / "r.json").write_text('{"at": 1767225600}')
        c = self.b.control()
        before = c.info()
        rev = c.state()["rev"]
        self.assertEqual(c.state()["rev"], rev)
        (d / "i.svg").write_text("<svg id='new'/>")
        (d / "r.json").write_text('{"at": 1767312000}')
        self.assertEqual(c.do("refresh"), {"ok": True})
        self.assertGreater(c.state()["rev"], rev)
        after = c.info()["apps"][0]
        self.assertNotEqual(after["icon"], before["apps"][0]["icon"])
        self.assertEqual(after["update"]["at"], 1767312000)

    def test_last_update(self):
        d = self.b.app("one", {"updated": {"record": "v/*/m.json", "time": "at", "note": "label"}})
        c = self.b.control()
        a = c.reg.get("one")
        self.assertIsNone(a.last_update())
        for n, t in (("20260101-a", 1767225600000), ("20260202-b", 1770000000000)):
            (d / "v" / n).mkdir(parents=True)
            (d / "v" / n / "m.json").write_text(json.dumps({"at": t, "label": "<b>" + n}))
        self.assertEqual(a.last_update(), {"at": 1770000000.0, "note": "<b>20260202-b", "kind": "version"})
        (d / "v" / "20260202-b" / "m.json").write_text("broken")
        self.assertIsNone(a.last_update())

    def test_command_lines(self):
        for line, want in ((r'"C:\p\pythonw.exe" "D:\a b\x.pyw"', (r"D:\a b\x.pyw", [])),
                           (r'pythonw.exe -X utf8 -u D:\x.pyw --selftest', (r"D:\x.pyw", ["--selftest"])),
                           (r'python.exe -m http.server', ("", [])), (r'python.exe -c "print(1)" D:\x.pyw', ("", []))):
            self.assertEqual(script_of(winapi.split_command_line(line)), want)


class Told(unittest.TestCase):
    def test_what_cannot_be_read_is_said_once(self):
        b = Bench()
        self.addCleanup(b.clean)
        d = b.app("one", {"version": {"file": "v.json", "key": "version"}, "icon": "i.ico", "wordmark": {"dark": "d.svg", "light": "l.svg", "baseline": 1},
                          "edge_profile": "p/edge-profile", "browser_file": "b.json", "updated": {"record": "m.json", "time": "at"}})
        lines = []
        a = Registry(b.write(), log=lines.append).get("one")

        def look():
            return [a.version.read(), a.wordmark.read(), a.profile.folder(), a.last_update(), a.icon_uri()]
        nothing = look()
        self.assertEqual(lines, [])  # no file yet is no fault
        for n in ("v.json", "d.svg", "l.svg", "b.json", "m.json", "i.ico"):
            (d / n).write_text("{")
        self.assertEqual((look(), look()), (nothing, nothing))
        self.assertEqual(sorted(next(n for n in ("v.json", "d.svg", "b.json", "last update", "i.ico") if n in x) for x in lines),
                         ["b.json", "d.svg", "i.ico", "last update", "v.json"])


class Versions(unittest.TestCase):
    """The number each app (and the hub) keeps for itself, read from the file apps.json points to."""
    SPOT = {"file": "v.json", "key": "version"}

    def setUp(self):
        self.b = Bench()
        self.addCleanup(self.b.clean)
        self.app = self.b.app("one", {"version": self.SPOT}) / "v.json"
        self.own = self.b.root / "hub.json"
        self.b.hub_extra = {"version": {"file": "hub.json", "key": "version"}}

    def put(self, text, file=None):
        (file or self.app).write_text(text, encoding="utf-8")

    def numbers(self, c):
        s, i = c.state(), c.info()
        self.assertEqual((s["apps"][0]["version"], s["version"]), (i["apps"][0]["version"], i["version"]))
        return s["apps"][0]["version"], s["version"]

    def test_shown_and_changed(self):
        self.put('{"version": "1.0.0"}')
        self.put('\ufeff{"name": "x", "version": "2.3.4"}', self.own)
        c = self.b.control()
        self.assertEqual(self.numbers(c), ("1.0.0", "2.3.4"))
        self.put('{"version": "1.0.1"}')  # while the hub is open
        self.assertEqual(self.numbers(c), ("1.0.1", "2.3.4"))
        self.put('{"version": "1.10.0"}')  # and between two openings of it
        self.assertEqual(self.numbers(self.b.control()), ("1.10.0", "2.3.4"))

    def test_missing_or_broken_shows_nothing(self):
        c = self.b.control()
        self.assertEqual(self.numbers(c), ("", ""))
        self.assertEqual((c.state()["apps"][0]["state"], c.state()["apps"][0]["message"]), ("closed", None))
        for i, text in enumerate(("", "{", "[]", '"1.0.0"', "{}", '{"Version": "1.0.0"}', '{"version": 1.0}',
                                  '{"version": ["1.0.0"]}', '{"version": null}', "[" * 50000,
                                  '{"version": "1.0.0", "x": "' + "y" * 200000 + '"}')):
            self.put(text + " " * i)  # a new size each time, so it is read again
            self.assertEqual(self.numbers(c)[0], "", text[:40])
        self.app.write_bytes(b'\xff\xfe\x00junk')
        self.assertEqual(self.numbers(c)[0], "")
        self.app.unlink()
        self.app.mkdir()
        self.assertEqual(self.numbers(c)[0], "")
        self.app.rmdir()
        self.put('{"version": "1.0.0"}')  # and it comes back
        self.assertEqual(self.numbers(c)[0], "1.0.0")

    def test_odd_text_is_not_taken(self):
        c = self.b.control()
        for i, v in enumerate(("v1.0.0", "1.0", "1", "1.0.0.0", "0.19.0-beta.2", " 1.0.0", "1.0.0\n", "1..0",
                               "<b>1.0.0</b>", "\u0661.0.0", "\uff11.0.0", "10000.0.0", "1.0.0" + "0" * 500, "")):
            self.put(json.dumps({"version": v}) + " " * i)
            self.assertEqual(self.numbers(c)[0], "", repr(v))

    def test_apps_without_one_and_mistakes_in_the_list(self):
        self.b.app("two")
        self.put('{"version": "1.0.0"}')
        c = self.b.control()
        self.assertEqual([a["version"] for a in c.state()["apps"]], ["1.0.0", ""])
        r, good = c.reg, c.reg.path.read_text()
        d = json.loads(good)
        for i, change in enumerate(("1.0.0", {}, {"file": "v.json"}, {"file": 1, "key": "version"}, {"file": "", "key": "v"})):
            for bad in ({**d, "apps": [{**d["apps"][0], "version": change}]}, {**d, "hub": {"version": change}}):
                r.path.write_text(json.dumps(bad) + " " * i)
                r.refresh()
                self.assertIn('"version"', r.error, change)
                self.assertEqual([a.id for a in r.apps], ["one", "two"])


class BetaBuild(unittest.TestCase):
    """The unfinished newer build beside an app: what its block may say, and when there is one to open."""

    def setUp(self):
        self.b = Bench()
        self.addCleanup(self.b.clean)
        self.d = self.b.app("one")
        self.beta = self.b.beta("one")

    def why(self, live=None, new=None):
        for v, f in ((live, self.d / "v.json"), (new, self.beta / "v.json")):
            if v is not None:
                f.write_text(json.dumps({"version": v}) + " " * len(f.read_text()))  # another size: read again
        return self.a.no_beta()

    def test_only_a_higher_version_counts(self):
        self.a = self.b.control().reg.get("one")
        self.assertEqual(self.why(), "")
        for live, new, on in (("1.0.0", "1.0.1", 1), ("1.9.9", "1.10.0", 1), ("9.9.9", "10.0.0", 1), ("1.1.0", "1.1.0", 0),
                              ("1.10.0", "1.9.0", 0), ("2.0.0", "1.99.99", 0), ("1.0.0", "2.0.0-beta", 0), ("x", "2.0.0", 0)):
            why = self.why(live, new)
            self.assertEqual(why == "", bool(on), (live, new, why))
        self.assertIn("cannot be read", why)
        self.assertEqual(self.why("1.1.0", "1.1.0"), "No beta right now: v1.1.0 is the newest")
        (self.beta / "v.json").unlink()
        self.assertIn("No beta right now", self.why())

    def test_an_entry_whose_folder_is_gone_is_no_mistake(self):
        import shutil
        shutil.rmtree(self.beta)
        c = self.b.control()
        self.assertEqual((c.reg.error, c.reg.get("one").no_beta()), ("", "No beta right now"))
        self.b.app("two")  # and an app that never had one
        c = self.b.control()
        self.assertEqual([r["beta_build"]["why"] for r in c.state()["apps"]], ["No beta right now"] * 2)
        self.assertEqual([r["message"] for r in c.state()["apps"]], [None, None])

    def test_the_page_is_told_its_version_from_its_own_file(self):
        c = self.b.control()
        r = c.state()["apps"][0]
        self.assertEqual((r["version"], r["beta_build"]), ("1.0.0", {"state": "closed", "busy": "", "version": "1.1.0", "why": ""}))
        self.assertIsNone(c.reg.get("one:beta"))  # it is no app of the list

    def test_mistakes_keep_the_last_good_list(self):
        self.b.entries[0].update(edge_profile="data/p-profile", browser_file="data/browser.json")
        self.b.entries[0]["beta_build"].update(edge_profile="beta/data/p-profile")
        r = self.b.control().reg
        self.assertEqual(r.error, "")
        d = json.loads(r.path.read_text())
        app, block = d["apps"][0], d["apps"][0]["beta_build"]
        whole = ["beta", True, [], {}, {k: v for k, v in block.items() if k != "run"}, {k: v for k, v in block.items() if k != "version"}]
        part = ({"run": "calc.exe"}, {"run": ["go.bat"]}, {"run": [PYW]}, {"run": [1]}, {"version": "1.1.0"}, {"version": {"file": "v"}},
                {"start_in": 5}, {"icon": 5}, {"log": ["x"]}, {"start_seconds": 0}, {"start_seconds": "9"}, {"edge_profile": 5},
                {"edge_profile": "", "browser_file": "x.json"},
                {"run": app["run"]}, {"run": [PYW, "beta/../app.pyw"]},                       # the app itself
                {"edge_profile": "data/p-profile"}, {"edge_profile": "beta/../DATA/p-profile"},  # the app's own data
                {"browser_file": "data/browser.json"})
        for i, bad in enumerate(whole + [{**block, **c} for c in part]):
            r.path.write_text(json.dumps({**d, "apps": [{**app, "beta_build": bad}]}) + " " * i)
            r.refresh()
            self.assertIn('"beta_build"', r.error, bad)
            self.assertIn('"one"', r.error, bad)
            self.assertEqual([(a.id, a.beta_build.id) for a in r.apps], [("one", "one:beta")])
        r.path.write_text(json.dumps({**d, "apps": [{**app, "also_runs_as": ["*/app.pyw"]}]}))
        r.refresh()
        self.assertIn("same program", r.error)  # an app that would take its beta for itself


class BrowserFile(unittest.TestCase):
    """Which profile folder an app in a browser uses: its own small file says it, else the one from apps.json."""

    def setUp(self):
        self.b = Bench()
        self.addCleanup(self.b.clean)
        self.d = self.b.app("one", {"edge_profile": "data/edge-profile", "browser_file": "data/browser.json"}) / "data"
        self.d.mkdir()
        self.file = self.d / "browser.json"
        self.p = self.b.control().reg.get("one").profile
        self.edge = str(self.d / "edge-profile")

    def says(self, text):
        self.file.write_bytes(text if isinstance(text, bytes) else text.encode("utf-8"))
        return self.p.folder()

    def test_it_is_read_at_every_look(self):
        self.assertEqual(self.p.folder(), self.edge)  # no file yet
        for n in ("chrome-profile", "firefox-profile", "firefox-profile-2", "edge-profile"):
            self.assertEqual(self.says(json.dumps({"id": "x", "engine": "?", "exe": "x", "profile": n})), str(self.d / n))
        self.assertEqual(self.says("\ufeff" + json.dumps({"profile": "brave-profile"})), str(self.d / "brave-profile"))
        self.file.unlink()
        self.assertEqual(self.p.folder(), self.edge)

    def test_damaged_missing_or_huge(self):
        good = json.dumps({"profile": "chrome-profile"})
        for text in ("", "{", good[:-3], "[]", "null", "1", "{}", '{"profile": null}', '{"profile": 5}', '{"profile": ["chrome-profile"]}',
                     '{"profile": {"a": 1}}', "[" * 15000, good + " " * 20000, '{"x": "' + "y" * 5_000_000 + '", ' + good[1:],
                     b"\xff\xfe\x00junk", b"\x00" * 300):
            self.assertEqual(self.says(good), str(self.d / "chrome-profile"))
            self.assertEqual(self.says(text), self.edge, text[:40])

    def test_a_name_with_a_path_in_it_is_refused(self):
        for n in ("../chrome-profile", "..\\chrome-profile", "a/chrome-profile", "a\\chrome-profile", "C:\\x\\chrome-profile",
                  "C:chrome-profile", "\\\\server\\chrome-profile", "/chrome-profile", ".", "..", "", "chrome-profile/", "chrome-profile/..",
                  "chrome-profile\n", " chrome-profile", "chrome-profile ", "chrome-profile.", "chrome-profile:x", "chrome-profile\0",
                  "Chrome-profile", "chrome-profile-", "chrome-profile-x", "chrome-profile-\u0661", "User Data", "profile", "-profile",
                  "a" * 500 + "-profile", "%TEMP%-profile", "chrome-profile_RemoteWindow"):
            self.assertEqual(self.says(json.dumps({"profile": n})), self.edge, repr(n))

    def test_just_being_replaced(self):
        self.assertEqual(self.says(json.dumps({"profile": "chrome-profile"})), str(self.d / "chrome-profile"))
        import ctypes
        k = ctypes.WinDLL("kernel32")
        k.CreateFileW.restype = ctypes.c_void_p
        h = k.CreateFileW(str(self.file), 0x80000000, 0, None, 3, 0, None)  # held so that nobody else can read it
        try:
            self.assertRaises(PermissionError, open, self.file)
            self.assertEqual(self.p.folder(), str(self.d / "chrome-profile"))
        finally:
            k.CloseHandle(ctypes.c_void_p(h))

    def test_mistakes_in_the_list(self):
        c = self.b.control()
        r = c.reg
        d = json.loads(r.path.read_text())
        for i, change in enumerate(({"browser_file": 5}, {"browser_file": ["x"]}, {"edge_profile": ""})):
            r.path.write_text(json.dumps({**d, "apps": [{**d["apps"][0], **change}]}) + " " * i)
            r.refresh()
            self.assertIn('"browser_file"', r.error, change)
            self.assertEqual([a.id for a in r.apps], ["one"])


class Wordmarks(unittest.TestCase):
    """An app's drawn name: two .svg files of its own, or the typed name."""
    SPOT = {"dark": "d.svg", "light": "l.svg", "baseline": 320}
    SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 948.43 323"><path d="M0,0H9V9Z"/></svg>'

    def setUp(self):
        self.b = Bench()
        self.addCleanup(self.b.clean)
        self.folder = self.b.app("one", {"wordmark": self.SPOT})

    def put(self, name, text):
        (self.folder / name).write_text(text, encoding="utf-8")

    def mark(self, c):
        return c.info()["apps"][0]["wordmark"]

    def test_both_looks_are_passed_on(self):
        self.put("d.svg", self.SVG)
        self.put("l.svg", self.SVG.replace("M0", "M1"))
        m = self.mark(self.b.control())
        self.assertEqual((m["w"], m["h"], m["base"]), (948.43, 323, 320))
        self.assertTrue(all(m[k].startswith("data:image/svg+xml;base64,") for k in ("dark", "light")))
        self.assertNotEqual(m["dark"], m["light"])

    def test_anything_odd_leaves_the_typed_name(self):
        c = self.b.control()
        self.assertIsNone(self.mark(c))  # no files at all
        self.put("d.svg", self.SVG)
        self.assertIsNone(self.mark(c))  # only one of the two
        for text in ("", "<html></html>", "junk", "<svg></svg>", '<svg viewBox="0 0 10 10"></svg>',
                     '<svg viewBox="0 0 90000 323"></svg>', self.SVG + " " * 200000):
            self.put("l.svg", text)
            self.assertIsNone(self.mark(c), text[:60])
        (self.folder / "l.svg").unlink()
        (self.folder / "l.svg").mkdir()
        self.assertIsNone(self.mark(c))

    def test_apps_without_one_and_mistakes_in_the_list(self):
        self.b.app("two")
        c = self.b.control()
        self.assertIsNone(c.info()["apps"][1]["wordmark"])
        r, good = c.reg, c.reg.path.read_text()
        d = json.loads(good)
        for i, change in enumerate(("d.svg", {}, {"dark": "d.svg"}, {"dark": 1, "light": "l.svg"},
                                    {**self.SPOT, "baseline": "320"})):
            r.path.write_text(json.dumps({**d, "apps": [{**d["apps"][0], "wordmark": change}]}) + " " * i)
            r.refresh()
            self.assertIn('"wordmark"', r.error, change)
            self.assertEqual([a.id for a in r.apps], ["one", "two"])


if __name__ == "__main__":
    unittest.main()
