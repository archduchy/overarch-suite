"""The last look at every answer: what is hidden, and what stays readable."""
import random
import re
import sys
import threading
import time
import unittest

from bench import CODE, LINK

sys.path.insert(0, str(LINK.parent))
sys.path.insert(1, str(CODE))
from link.safe import HIDDEN, Refused, hide, run  # noqa: E402
from link.tools import Tools  # noqa: E402

SEED = "JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP"
GONE = {  # text: what may not be left of it
    "http://192.168.1.5:4600/b/k3x9#Ab3_Ab3_Ab3_Ab3_Ab3_Ab3_Ab3_Ab3_": "Ab3_", "open /#host=abcdEFGH12345678xyz please": "abcdEFGH",
    "otpauth://totp/Relay?secret=" + SEED: SEED, "key sk-ant-" + "api03-abcdefghijklmnop": "abcdefgh", "token ghp_" + "a1B2" * 9: "a1B2"}
TYPED = {
    f"the seed is {SEED}": SEED, "JBSW Y3DP EHPK 3PXP JBSW Y3DP EHPK 3PXP": "EHPK", "Tether PIN 482913": "482913", "pin: 4829": "4829",
    "the PIN for Tether is 48 29 13": "48 29", "PIN is\n482913": "482913", "482913 is the PIN": "482913", "my password is swordfish.": "swordfish",
    "Password: hunter2": "hunter2", 'password="a b"': '"a', "passphrase was correct-horse": "horse", "password hunter2": "hunter2",
    "secret " + "Zx9k" * 8: "Zx9k"}
STAYS = ("the password is not needed", "password is wrong", "pins 4 and 5 on the board", "Chapter 12, 2026-12-28 10:15 PM", "a 1920x1080 picture",
         "11111111-2222-4333-8444-555555555555", "http://x/b/k3x9#~thing12345", "UPPERCASE WORDS STAY HERE", "2026-01-01_demo_v1_known-draft-of-a-video",
         "name: 347142_Knocking_on_Door_Rattle_knob.wav", "0019_Mountain_Bike_Brake_Skid_on_Wet_Dirt_1", "8BitRetroSFXPack1_Contemporary_Explosion03.wav",
         "D:/sounds/AMBPubl_ShopAmbience04_InMotionAudio_UKShopSamples.wav", "Fabric-Sofa-Rubbing-Wooshes-Stereo-96000.wav")
MIXED = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789"


class HideTest(unittest.TestCase):
    def test_hidden(self):
        for text, secret in {**GONE, **TYPED}.items():
            with self.subTest(text):
                self.assertNotIn(secret, hide(text))
                self.assertIn(HIDDEN, hide(text))

    def test_a_long_name_is_no_way_out(self):
        """What a file name may show, a token next to words or inside a file name may not."""
        r = random.Random(7)
        some = [r.choice(("", "service_token_", "my-app-Secret-", "Relay_session_", "the_Upload_folder_")) + "".join(r.choice(MIXED + more) for _ in range(r.randint(32, 64)))
                + r.choice(("", ".txt", ".wav")) for more in ("", "-_") for _ in range(4000)]
        some += [j.join("".join(r.choice(MIXED) for _ in range(5)) for _ in range(6)) for j in "-_" for _ in range(4000)]
        some = [x for x in some if re.search(r"\d", x) and re.search("[a-z]", x) and re.search("[A-Z]", x)]
        self.assertGreater(len(some), 15000)
        self.assertEqual([x for x in some if HIDDEN not in hide(x)], [])
        for text in ("Correct-Horse-Battery-Staple-Orange-42", "password: 347142_Knocking_on_Door_Rattle_knob.wav", "Api_Key_for_the_server_73ef19edd649eba1.txt"):
            self.assertIn(HIDDEN, hide(text), text)

    def test_random_keys(self):
        """Of 300,000 keys that are nothing but chance, as good as none may pass for a name."""
        r, shown = random.Random(11), 0
        for _ in range(300_000):
            key = "".join(r.choices(MIXED + "-_", k=32))
            if re.search(r"\d", key) and re.search("[a-z]", key) and re.search("[A-Z]", key):
                shown += HIDDEN not in hide(key)
        self.assertLessEqual(shown, 2)

    def test_stays(self):
        for text in STAYS:
            with self.subTest(text):
                self.assertEqual(hide(text), text)

    def test_books_and_designs(self):
        for text, secret in GONE.items():
            self.assertNotIn(secret, hide(text, False))
        for text in TYPED:
            self.assertEqual(hide(text, False), text)

    def test_quick(self):
        for text in ("PIN " * 100_000, "PIN" + " " * 400_000, "a" * 400_000, "ABCD " * 80_000, "password is " * 30_000, "/b/" * 130_000, "aA1-" * 100_000,
                     "1234 " * 80_000, "Door_1_" * 60_000, "Ab1-" * 100_000 + ".wav", "password" + " " * 400_000):
            t = time.monotonic()
            hide(text)
            self.assertLess(time.monotonic() - t, 3, text[:12])

    def test_names_in_foleys_list(self):
        """A name no rule can tell from a key is shown when Foley's list has it, in Foley's answers and the search over all apps only."""
        import sqlite3
        import tempfile
        from pathlib import Path
        from types import SimpleNamespace
        name, title, key = "DSGNGlss_BoxHit10_InMotion_BlueTextures4.wav", "Clock_Tick_OmegaBay_F6_LCT440_192kHz_32bit", "q7Rk2mVx9TzL4bNc8WpH3sYd6JfG1aEu"
        with tempfile.TemporaryDirectory(prefix="ovlink-f-", ignore_cleanup_errors=True) as d:
            (Path(d) / "data").mkdir()
            db = sqlite3.connect(Path(d) / "data/index.db")
            db.execute("CREATE TABLE files(id, name, title, dir)")
            db.execute("INSERT INTO files VALUES(1,?,?,'')", (name, title))
            db.commit()
            db.close()
            foley = SimpleNamespace(id="foley", name="Foley", folder=Path(d))
            said = f"- 1: {name}, {title}, {name[:38]}…, {key}, x{name}, ghp_{key}, PIN 482913"

            class Fake(Tools):
                def __init__(self):
                    self.reg = SimpleNamespace(get=lambda id: foley if id == "foley" else None)

                def _call(self, name, args, cancel):
                    return [{"type": "text", "text": said}], False
            for app in ("foley", "overarch"):
                out = Fake().call("read_app", {"app": app}, None)[0][0]["text"]
                self.assertEqual(out, f"- 1: {name}, {title}, {name[:38]}…, {HIDDEN}, {HIDDEN}.wav, {HIDDEN}, PIN {HIDDEN}")
            self.assertEqual(Fake().cleaned("foley", {"ok": True, "text": name, "data": {"a": [name, key]}, "files": [], "problems": []})["data"], {"a": [name, HIDDEN]})
            self.assertNotIn(name, Fake().call("read_app", {"app": "relay"}, None)[0][0]["text"])
            (Path(d) / "data/index.db").unlink()
            self.assertNotIn(name, Fake().call("read_app", {"app": "foley"}, None)[0][0]["text"])

    def test_every_way_out(self):
        class Fake(Tools):
            def __init__(self):
                pass

            def _call(self, name, args, cancel):
                if name == "bad":
                    raise Refused("No: PIN 482913")
                return [{"type": "text", "text": "PIN 482913"}, {"type": "image", "data": "x"}], False
        out, _ = Fake().call("read_app", {"app": "relay"}, None)
        self.assertEqual(out, [{"type": "text", "text": f"PIN {HIDDEN}"}, {"type": "image", "data": "x"}])
        with self.assertRaisesRegex(Refused, r"PIN \[hidden\]"):
            Fake().call("bad", {"app": "relay"}, None)

    def test_a_stopped_helper_takes_its_own_along(self):
        import subprocess
        import tempfile
        from pathlib import Path
        with tempfile.TemporaryDirectory(prefix="ovlink-h-", ignore_cleanup_errors=True) as d:
            told = Path(d) / "pid"
            child = "import time; time.sleep(60)"
            code = f"import subprocess,sys,time; p=subprocess.Popen([sys.executable,'-c',{child!r}]); open({str(told)!r},'w').write(str(p.pid)); time.sleep(60)"
            stop = threading.Event()

            def when_there():
                while not told.is_file() or not told.read_text():
                    time.sleep(0.05)
                stop.set()
            threading.Thread(target=when_there, daemon=True).start()
            with self.assertRaises(Refused):
                run([sys.executable, "-c", code], Path(d), 30, cancel=stop)
            pid = told.read_text()
            seen = subprocess.run(["tasklist", "/FI", f"PID eq {pid}", "/NH"], capture_output=True, text=True, creationflags=0x08000000).stdout
            self.assertNotIn(f" {pid} ", seen)


if __name__ == "__main__":
    sys.exit(unittest.main(verbosity=1))
