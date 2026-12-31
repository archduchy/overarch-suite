"Airtime's tools:"
import json
import shutil
import subprocess
import sys
import tempfile
import threading
import unittest
import wave
from pathlib import Path
from types import SimpleNamespace
from unittest import mock

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
import numpy as np  # noqa: E402

from link import folders, safe, small  # noqa: E402
from link.apps import airtime, airtime_store as at, foley_store as fs, foley_worker  # noqa: E402
from link.apps.airtime_zones import covered  # noqa: E402

RATE = 48000
T = {**{t.name: t for t in airtime.TOOLS}, **{t.name: t for t in small.AIRTIME}}
A, B = "2026-11-01_zap_v01_first", "2026-11-02_vox_v02_second"


def film(p: Path, seconds, source, sound=None, crf=30):
    p.parent.mkdir(parents=True, exist_ok=True)
    subprocess.run(["ffmpeg", "-v", "error", "-nostdin", "-y", "-threads", "2", "-f", "lavfi", "-i", f"{source}:r=30:d={seconds}", *(["-f", "lavfi", "-i", f"{sound}:d={seconds}"] if sound else []),
                    "-c:v", "libx264", "-preset", "ultrafast", "-crf", str(crf), "-pix_fmt", "yuv420p", str(p)], check=True, timeout=60)


def tone(p: Path, x):
    with wave.open(str(p), "wb") as w:
        w.setnchannels(1), w.setsampwidth(2), w.setframerate(RATE)
        w.writeframes((np.clip(x, -1, 1) * 32767).astype("<i2").tobytes())


def here(cmd, cwd, seconds, feed="", cancel=None, env=None, memory=None):
    """The child's work in this process; the reader runs for real."""
    if not str(cmd[3] if len(cmd) > 3 else "").endswith("_worker.py"):
        return safe.run(cmd, cwd, seconds, feed, cancel=cancel, env=env, memory=memory)
    sys.path.insert(0, str(Path(fs.__file__).parent))
    import airtime_worker
    return {"airtime_worker.py": airtime_worker, "foley_worker.py": foley_worker}[Path(cmd[3]).name].answer(json.loads(feed))


def loud(p: Path) -> tuple:
    """(LUFS, true peak) by ffmpeg itself."""
    e = subprocess.run(["ffmpeg", "-hide_banner", "-nostats", "-nostdin", "-i", str(p), "-af", "ebur128=peak=true:framelog=quiet", "-f", "null", "-"], capture_output=True, text=True, timeout=60).stderr
    e = e[e.rindex("Summary"):]
    return float(e.split("I:")[1].split()[0]), float(e.split("Peak:")[1].split()[0])


def video(id, brand, **more):
    return {"id": id, "brand": brand, "title": f"Film {id[-6:]}", "status": "done", "duration": 60.0, "features": {"character": "robot" if brand == "zap" else "person"}, "file": True,
            **dict.fromkeys(("voice", "world", "posted_on", "never_post", "decision", "history", "captions", "promise")), **more}


class Tools(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        fs.run = here
        cls.top = Path(tempfile.mkdtemp(prefix="ovair-"))
        cls.home, cls.content, cls.proj = cls.top / "airtime", cls.top / "content", cls.top / "project"
        for d in (cls.home / "app", cls.content / "analytics", cls.content / "exports", cls.proj):
            d.mkdir(parents=True)
        film(cls.content / f"exports/{A}.mp4", 2, "color=c=0x224466:s=180x320")
        film(cls.content / f"saves/_superseded/old/{A}.mp4", 2, "color=c=0xddddaa:s=180x320")
        film(cls.proj / "raw/wide.mp4", 3, "testsrc2=s=320x180", "sine=f=300")
        film(cls.proj / "raw/tall.mp4", 3, "color=c=0x774411:s=180x320")
        n = np.arange(RATE * 4) / RATE
        tone(cls.proj / "music.wav", 0.5 * np.sin(2 * np.pi * 220 * n))
        tone(cls.proj / "gap.wav", 0.5 * np.sin(2 * np.pi * 220 * n) * ((n < 1) | (n > 2.2)))
        tone(cls.proj / "bang.wav", 0.9 * np.sin(2 * np.pi * 900 * n[:RATE // 4]) * np.exp(-n[:RATE // 4] * 30))
        new, old = ((lambda s: f"{s.st_size}:{int(s.st_mtime)}")(p.stat()) for p in (cls.content / f"exports/{A}.mp4", cls.content / f"saves/_superseded/old/{A}.mp4"))
        said = [{"video_id": A, "at": "2026-11-02T00:05:00-05:00", "decision": "approve", "note": "", "artifact_stamp": "1:1"}, {"video_id": A, "at": "2026-11-02T23:31:00-05:00", "decision": "changes", "note": "too\u2028stiff", "artifact_stamp": old}]
        (cls.content / "analytics/approvals.jsonl").write_text("\n".join(json.dumps(x, ensure_ascii=False) for x in said) + "\nbroken\n", "utf-8")
        d = cls.content / f"saves/other/{A}"
        d.mkdir(parents=True)
        (d / "episode.json").write_text(json.dumps({"hook": {"question": "Which door?"}, "beats": [{"say": ["He opened one.", {"t": "Now all of them.", "c": "NOW"}]}]}), "utf-8")
        (d / "sfx.json").write_text(json.dumps({"sounds": [{"source": "whoosh\\air_01.wav", "cue": "door", "frame": 3}] * 3 + [{"source": "click/tap.wav", "cue": "tap", "frame": 9}]}), "utf-8")
        (cls.content / "saves/other/torn").mkdir()
        (cls.content / "saves/other/torn/sfx.json").write_text('{"sounds": [', "utf-8")
        vids = [video(A, "zap", export_stamp=new, decision=said[1], history=said), video(B, "vox", export_stamp="5:5"), video("2026-11-03_vox_v03_third", "vox", export_stamp="6:6", decision={**said[0], "artifact_stamp": "6:6"}),
                *(video(f"2026-11-1{k}_{'vox' if k < 5 else 'zap'}_v1{k}_more", "vox" if k < 5 else "zap", posted_on=["youtube"]) for k in range(9))]
        reads = [{"video_id": v["id"], "platform": "youtube", "age_hours": h, "snapshot_at": f"2026-11-{12 + h // 24:02d}T10:00", "m": {"views": (900 - 90 * k) * h // 48, **({"avg_watch_seconds": 30 + k} if h == 48 else {})}} for k, v in enumerate(vids[3:]) for h in (24, 48, 168)]
        data = {"videos": vids, "ideas": {"ideas": [{"id": "p1", "brand": "vox", "title": "Snowball", "text": "one snowball doubling", "score": 50, "why": ["Evergreen"]}]},
                "sounds": {"uses": [{"video_id": B, "platform": "tiktok", "title": "Slow Song", "artist": "Ann", "sound_id": "s1"}]}, "analytics": {"readings": reads, "posts": []}}
        (cls.home / "app/settings.py").write_text(f"CONTENT = {str(cls.content)!r}\n", "utf-8")
        (cls.home / "app/reader.py").write_text(f"print({json.dumps(json.dumps(data))})\n", "utf-8")
        cls.app = SimpleNamespace(id="airtime", name="Airtime", folder=cls.home, python=True, exe=Path(sys.executable), missing=lambda: "")
        folders.begin(cls.top / "over", cls.proj, guarded=([], []))
        cls.before = cls.seen()

    @classmethod
    def seen(cls):
        return {p: (p.stat().st_size, p.stat().st_mtime_ns) for d in (cls.home, cls.content) for p in d.rglob("*")}

    @classmethod
    def tearDownClass(cls):
        fs.run = safe.run
        same = cls.seen() == cls.before
        shutil.rmtree(cls.top, ignore_errors=True)
        assert same, "something in Airtime or content was changed"

    def go(self, tool, **a):
        safe.check(T[tool].schema, a)
        r = T[tool].fn(self.app, a, threading.Event())
        return {"text": r} if isinstance(r, str) else r

    def no(self, tool, **a) -> str:
        with self.assertRaises(safe.Refused) as e:
            self.go(tool, **a)
        return str(e.exception)

    # ---- reading ------------------------------------------------------------------------------------------------------------
    def test_verdicts(self):
        r = self.go("video", id=A)["text"]
        self.assertIn("wants changes (2026-11-02, 11:31 PM; about an earlier version of the file): “too stiff”", r)
        self.assertIn("before that: OK (2026-11-02, 12:05 AM)", r)
        self.assertIn("none yet", self.go("video", id=B)["text"])
        self.assertIn("no video", self.no("video", id="2026-11-01_none"))
        d = self.go("drafts")["data"]
        self.assertEqual((d["waiting"], d["sent_back"], d["ok"]), ([A, B], [], ["2026-11-03_vox_v03_third"]))
        self.assertEqual(self.go("drafts", brand="vox")["data"]["waiting"], [B])

    def test_figures(self):
        r = self.go("figures")
        self.assertEqual([v["score"] for v in r["data"]["videos"]][:2], [3150, 2835])
        self.assertEqual({t for c in r["data"]["more_often"] for t in c["traits"]}, {"brand vox", "character person", "brand zap", "character robot"})
        self.assertEqual(len(r["data"]["more_often"]), 2)   # the same videos: one finding each
        self.assertIn("no proof", r["text"])
        self.assertEqual(self.go("figures", hours=48)["data"]["videos"][0]["score"], 900)
        self.assertEqual(self.go("figures", by="avg_watch_seconds")["data"]["videos"][0]["score"], 38)
        self.assertIn("too few", self.go("figures", brand="zap")["text"])
        self.assertIn("No stored figures", self.go("figures", platform="tiktok")["text"])
        self.assertIn("a day: 450, two days: 900, a week: 3,150", self.go("figures", id="2026-11-10_vox_v10_more")["text"])
        self.no("figures", id=B)
        self.no("figures", id="../../x")

    def test_ideas_and_search(self):
        self.assertIn("Snowball", self.go("ideas", brand="vox")["text"])
        self.assertIn("0 ideas", self.go("ideas", brand="zap")["text"])
        hit = lambda w: airtime.search(self.app, w, threading.Event())  # noqa: E731
        self.assertEqual(len(hit("snowball")), 1)
        self.assertIn(A, hit("stiff")[0])
        self.assertIn("hook of", hit("opened one")[0])
        self.assertEqual(hit("zzz"), [])

    def test_used_before(self):
        d = self.go("used_before", kind="effect", video=A)["data"]["used"]
        self.assertEqual([(x["name"], x["times"]) for x in d][:2], [("whoosh/air_01.wav", 3), ("click/tap.wav", 1)])
        self.assertIn("He opened one. Now all of them.", self.go("used_before", kind="hook")["text"])
        self.assertIn("Slow Song by Ann", self.go("used_before", text="slow")["text"])
        self.assertIn("Nothing", self.go("used_before", text="slow", kind="effect")["text"])

    def test_what_cannot_be_read_is_said(self):
        self.assertIn("1 line of approvals.jsonl can't be read", self.go("draft_versions", id=A)["text"])
        r = self.go("used_before", kind="effect")["text"]
        self.assertIn("Not counted: ", r)
        self.assertIn("torn/sfx.json can't be read", r)
        self.assertEqual(airtime.health(self.app), ["the content folder has no saves/_scrapped", "Foley isn't beside Airtime, so sounds go by path only, without licence"])
        kept = at.READS[("videos",)]
        try:
            at.READS[("videos",)] = (*kept, "renamed")
            self.assertIn("Airtime's reader gives no videos.renamed", airtime.health(self.app))
        finally:
            at.READS[("videos",)] = kept

    # ---- clips and films ----------------------------------------------------------------------------------------------------
    def test_clips(self):
        self.assertIn("nothing", self.no("clip_note", clips=[{"file": "raw/none.mp4", "words": "x"}]).lower())
        r = self.go("clip_note", clips=[{"file": "raw/wide.mp4", "start": 0.5, "end": 2, "place": "Harbor", "save": 12, "words": "night, boss", "game": "Game"}, {"file": "raw/tall.mp4", "words": "sunset"}, {"file": "raw/tall.mp4"}])
        self.assertEqual(len(r["problems"]), 1)
        r = self.go("clips", text="harbor boss")
        self.assertEqual((r["data"]["found"], len(r["images"])), (1, 1))
        n = r["data"]["clips"][0]["number"]
        self.assertEqual(self.go("clips", save=12, picture=False)["data"]["found"], 1)
        self.go("cut_list", clips=[{"number": n}], half_size=True, to="used.mp4")
        self.assertIn("used in used.mp4", self.go("clips", text="boss", picture=False)["text"])
        self.assertEqual(self.go("clips", unused=True, picture=False)["data"]["found"], 1)
        self.assertIn("wide.mp4", self.go("used_before", kind="clip")["text"])
        self.go("clip_note", clips=[{"number": n, "place": "Harbour"}, {"number": n + 1, "remove": True}])
        self.assertEqual([c["place"] for c in self.go("clips", picture=False)["data"]["clips"]], ["Harbour"])
        self.assertTrue((self.proj / "raw/tall.mp4").is_file())
        (at.place() / "clips.json").rename(at.place() / "gone.json")

    def test_a_clip_of_a_closed_folder_is_not_shown(self):
        out = self.top / "elsewhere/secret.mp4"
        out.parent.mkdir()
        shutil.copy(self.proj / "raw/wide.mp4", out)
        self.addCleanup(lambda: (at.place() / "clips.json").unlink())
        at.change("clips", {"clips": []}, lambda d: d["clips"].append({"number": 1, "file": out.as_posix(), "place": "Cellar", "words": "dark"}))
        r = self.go("clips", text="cellar")
        self.assertEqual((r["data"]["found"], r["images"], r["data"]["clips"][0]["file"]), (1, [], ""))
        self.assertIn("in a folder this session may not use", r["text"])
        self.assertNotIn("secret", json.dumps(r))

    def test_cut_list_and_preview(self):
        a = {"clips": [{"file": "raw/wide.mp4", "start": 0.5, "seconds": 1}, {"file": "raw/tall.mp4", "end": 1}], "half_size": True, "music": {"sound": "music.wav"}, "sounds": [{"sound": "bang.wav", "at": 1}],
             "texts": [{"text": "one tower", "at": 0, "to": 1}, {"text": "too low", "at": 1, "y": 90}]}
        r = self.go("cut_list", **a, dry_run=True)
        self.assertEqual(r["data"]["seconds"], 2)
        self.assertIn("LIES UNDER", r["text"])
        self.assertFalse((self.proj / "a.mp4").exists())
        r = self.go("cut_list", **a, to="a.mp4")
        p = self.proj / "a.mp4"
        lufs, peak = loud(p)
        self.assertAlmostEqual(lufs, -14, delta=1)
        self.assertLess(peak, 0)
        self.assertIn("without a gap", r["text"])
        self.assertIn("music.wav", (self.proj / "sound-sources.json").read_text("utf-8"))
        d = json.loads(subprocess.run(["ffprobe", "-v", "error", "-show_entries", "stream=codec_type,width,height,nb_frames", "-of", "json", str(p)], capture_output=True, text=True).stdout)["streams"]
        v = next(s for s in d if s["codec_type"] == "video")
        self.assertEqual((v["width"], v["height"], v["nb_frames"]), (540, 960, "60"))
        self.no("cut_list", **a, to="a.mp4")   # it is there already
        s = self.go("platform_preview", file="a.mp4", at=1.5)
        self.assertTrue(s["data"]["exact"])
        self.assertTrue(all(any(h["text"] == "too low" for h in s["data"]["platforms"][x]) for x in ("tiktok", "shorts", "reels")))
        self.assertFalse(any(h["text"] == "one tower" for x in s["data"]["platforms"].values() for h in x))
        f = self.go("platform_preview", file="a.mp4", platform="tiktok", film=True, seconds=1)["data"]["film"]
        self.assertNotIn("audio", subprocess.run(["ffprobe", "-v", "error", "-show_entries", "stream=codec_type", "-of", "csv", f], capture_output=True, text=True).stdout)

    def test_music_gap_and_refusals(self):
        r = self.go("cut_list", clips=[{"file": "raw/tall.mp4"}], half_size=True, music={"sound": "gap.wav"}, to="gap.mp4")
        self.assertIn("THE MUSIC HAS A GAP of 1.2 s", r["text"])
        self.assertIn("Clip 2", self.no("cut_list", clips=[{"file": "raw/tall.mp4"}, {"file": "raw/none.mp4"}], to="n.mp4"))
        self.assertIn("either", self.no("cut_list", clips=[{"seconds": 1}]))
        self.assertIn("not both", self.no("cut_list", clips=[{"file": "raw/tall.mp4", "end": 1, "seconds": 1}]))
        self.no("cut_list", clips=[{"file": "raw/tall.mp4"}], to="n.avi")
        self.no("cut_list", clips=[{"file": "raw/tall.mp4", "start": 50}], to="n.mp4")
        self.assertFalse((self.proj / "n.mp4").exists())

    def test_draft_versions(self):
        r = self.go("draft_versions", id=A, columns=3)
        self.assertEqual(len(r["data"]["versions"]), 2)
        self.assertEqual(len(r["data"]["versions"][1]["changed"]), 3)
        self.assertIn("Owner: wants changes", r["text"])
        self.assertIn("1 file no longer kept", r["text"])
        self.assertTrue(r["images"])
        self.no("draft_versions")
        self.no("draft_versions", id=A, files=["raw/wide.mp4", "raw/tall.mp4"])

    def test_places(self):
        self.assertTrue(covered([10, 88, 60, 94], "tiktok"))
        self.assertFalse(covered([15, 40, 70, 50], "reels"))
        r = self.go("platform_preview", file="raw/tall.mp4", platform="reels", texts=[{"left": 85, "top": 60, "right": 99, "bottom": 80, "text": "side"}])
        self.assertIn("“side”", r["text"])
        self.no("platform_preview", file="raw/tall.mp4", film=True)
        self.no("platform_preview")

    def test_calendar_says_what_it_leaves_out_and_that_posting_rests(self):
        rows = [{"video_id": f"v{k}", "brand": "zap" if k % 2 else "vox", "platform": "youtube", "state": "posted", "at": f"2026-11-{k // 24 + 1:02d}T{k % 24:02d}:00:00-05:00"} for k in range(71)]
        with mock.patch.object(small, "_air", lambda *a: {"schedule": rows, "mode": {"mode": "auto_after_qa", "paused": True}, "hold": {"until_at": "2027-11-21T18:14", "note": "the owner: stop for now"}}):
            r = self.go("calendar")
            self.assertIn("71 entries, the last 60 of them here; limit: 71 gives all", r["text"])
            self.assertIn("Posting is paused in Airtime", r["text"])
            self.assertIn("the owner: stop for now", r["text"])
            self.assertEqual((len(r["data"]["entries"]), r["data"]["all"], r["data"]["posting_paused"]), (60, 71, True))
            self.assertEqual(r["data"]["entries"][-1]["video_id"], "v70")
            r = self.go("calendar", brand="zap")
            self.assertEqual((r["data"]["all"], len(r["data"]["entries"])), (35, 35))
            self.assertRegex(r["text"], "(?m)^35 entries:$")
        with mock.patch.object(small, "_air", lambda *a: {"schedule": rows[:2], "mode": {"paused": False}}):
            self.assertNotIn("paused in Airtime", self.go("calendar")["text"])

    def test_list(self):
        names = [t.name for t in airtime.TOOLS]
        self.assertEqual(len(set(names)), len(names))
        self.assertFalse({"video", "drafts", "calendar", "results"} & set(names))
        self.assertEqual({t.name for t in airtime.TOOLS if t.changes}, {"clip_note", "cut_list"})
        for t in airtime.TOOLS:
            self.assertFalse(set(t.name.split("_")) & {"approve", "post", "publish", "comment", "key", "upload"}, t.name)


if __name__ == "__main__":
    unittest.main()
