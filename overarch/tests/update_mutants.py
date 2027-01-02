"""Shows that no test is empty: takes one protection out of a copy of the code, and the tests named beside it have to fail.
Run: python tests/update_mutants.py [1/8 ... 8/8, or words of the names]. Every part takes one to three minutes.
Of the page (needs the test line, see window_update.py): python tests/update_mutants.py page"""
import os
import shutil
import subprocess
import sys
import tempfile
import time
from pathlib import Path

HERE = Path(__file__).resolve().parent
HUB = Path(os.environ.get("UPDATE_HUB") or HERE.parent / "hub")
F, U, S, L, J = "update_file.py", "updates.py", "update_start.py", "update_link.py", "page/update.js"
SIG, CON, NEW = "Signature.", "Content.", "Newer."
LIST = [  # what is taken out; the file; the text there and what stands there instead; the tests that have to notice
    ("length of the signed file", F, "len(raw) <= LIMIT", "True", [SIG + "test_t8_too_long_is_not_even_looked_at"]),
    ("the signature", F, "        try:\n            Ed25519", "        try:\n            return m[2]\n            Ed25519", [SIG + "test_t1_unknown_key_and_another_keys_signature", SIG + "test_one_changed_letter"]),
    ("the first line is signed too", F, 'FIRST + b"\\n" + m[2])', "m[2])", [SIG + "test_t5_signed_for_something_else"]),
    ("nothing behind the third line", F, "SHAPE.fullmatch", "SHAPE.match", [SIG + "test_t11_form"]),
    ("no key twice", F, "len({k for k, _ in pairs}) == len(pairs)", "True", [SIG + "test_keys_twice_or_too_many"]),
    ("a wrong signature beside a good one", F, "            continue\n", "            break\n", [SIG + "test_r4_change_of_key"]),
    ("what it is for", F, 'd.get("for") == "overarch-suite"', "True", [CON + "test_r10_and_t11_wrong_values"]),
    ("the version is Overarch's", F, 'apps.get("overarch") == d["version"]', "True", [CON + "test_r10_and_t11_wrong_values"]),
    ("true is no number", F, "type(d.get(name)) is int", "isinstance(d.get(name), int)", [CON + "test_r10_and_t11_wrong_values"]),
    ("the highest size", F, "<= d[name] <= most", "<= d[name]", [CON + "test_r10_and_t11_wrong_values"]),
    ("the whole number", F, "NUMBER.fullmatch", "NUMBER.match", [CON + "test_r10_and_t11_wrong_values"]),
    ("names of apps", F, "APP.fullmatch(k)", "True", [CON + "test_r10_and_t11_wrong_values"]),
    ("no field twice", F, "len(d) == len(pairs)", "True", [CON + "test_r10_double_fields_deep_and_odd_json"]),
    ("NaN", F, ", parse_constant=_no_number", "", [CON + "test_r10_double_fields_deep_and_odd_json"]),
    ("JSON that is too deep", F, "    except Exception as e:\n        return None", "    except ValueError as e:\n        return None", [CON + "test_r10_double_fields_deep_and_odd_json"]),
    ("characters that mislead", F, '("Cc", "Cf", "Zl", "Zp", "Cs")', "()", [CON + "test_t9_characters_that_can_mislead"]),
    ("length of the news", F, "1 <= len(line) <= 140", "True", [CON + "test_r10_and_t11_wrong_values"]),
    ("numbers are compared part by part", F, 'tuple(map(int, version.split(".")))', 'tuple(version.split("."))', [NEW + "test_numbers_part_by_part"]),
    ("older than one seen before", F, "and not old,", ",", [NEW + "test_t3_between_installed_and_highest_seen"]),
    ("an app that is newer here", F, "and not ahead", "", [NEW + "test_an_app_that_is_newer_here"]),
    ("apps that were left out", F, 'k not in installed["known"]', "True", [NEW + "test_new_apps"]),

    ("a leftover without an installer", S, " and at_work(trust.MUTEX)", "", ["StartCheck.test_a_leftover_never_locks_overarch"]),
    ("an installer at work", S, "while unfinished(root) and at_work(trust.MUTEX)", "while False", ["StartCheck.test_an_installer_at_work"]),
    ("the twenty seconds", S, "            if time.monotonic() >= end:\n                say", "            if True:\n                say", ["StartCheck.test_an_installer_that_ends_after_a_moment"]),
    ("a damaged list", S, "    except Exception:  # no list", "    except OSError:  # no list", ["StartCheck.test_missing_or_damaged_list"]),
    ("only Python's own library", S, "import time\n", "import time\nimport ssl\n", ["StartCheck.test_it_needs_only_pythons_own_library"]),
    ("the line without update_trust", S, "from pathlib import Path\n", "from pathlib import Path\nfrom . import update_trust\n", ["StartCheck.test_the_line_comes_also_when_update_trust_is_damaged"]),
    ("a file that is held for a moment", S, "            if time.monotonic() >= end:\n                raise", "            if True:\n                raise", ["Words.test_a_list_that_windows_holds_for_a_moment"]),

    ("only the installer's copy", U, "        return type(there) is str and", "        return True or type(there) is str and", ["Looking.test_r5_only_the_copy_that_the_installer_put_here"]),
    ("only in its own folder", U, "os.path.normcase(os.path.realpath(there)) == os.path.normcase(self.root)", "True", ["Looking.test_r5_only_the_copy_that_the_installer_put_here"]),
    ("the switch", U, 'if words["on"] and not 0 <=', "if not 0 <=", ["Looking.test_switch"]),
    ("switched off just before the look", U, 'if not pressed and not (self._may() and self._kept_words()["on"])', "if not pressed and not self._may()", ["Looking.test_switched_off_just_before_the_look"]),
    ("it says only that it is Overarch", U, '{"User-Agent": "Overarch"}', '{"User-Agent": "Overarch", "X-Version": "2.4.0"}', ["Looking.test_it_says_only_that_it_is_overarch"]),
    ("once a day", U, 'if words["on"] and not 0 <= self.now() - words["looked"] < DAY', 'if words["on"]', ["Looking.test_once_a_day_and_the_strip_is_there_again_after_a_restart"]),
    ("clock set back, the look", U, 'not 0 <= self.now() - words["looked"]', 'not self.now() - words["looked"]', ["Looking.test_clock_set_back"]),
    ("clock set back, Later", U, 'not 0 <= self.now() - words["later"]', 'not self.now() - words["later"]', ["Looking.test_clock_set_back"]),
    ("the kept signed file is proved again", U, 'update_file.read((self.data / "update.txt").read_bytes(), self.trust.KEYS)[0]', 'update_file._content((self.data / "update.txt").read_bytes().split(b"\\n")[2])',
     ["Looking.test_a_kept_file_is_proved_again"]),
    ("the highest version seen", U, 'if content and number(content["version"]) < number(highest):', "if False:", ["Looking.test_t3_an_old_genuine_file_and_r2_the_repair"]),
    ("a withdrawn one is forgotten", U, '(self.data / "update.txt").unlink(missing_ok=True)', "pass", ["Looking.test_withdrawn"]),
    ("only the nine words", U, "type(word) is not str or word not in WORDS", "False", ["Words.test_anything_else_is_refused"]),
    ("numbers in update.json", U, 'which = lambda v: v if number(v) else ""', 'which = lambda v: v or ""', ["Words.test_r11_update_json_changed_by_hand"]),
    ("times in update.json", U, "when = lambda v: v if type(v) in (int, float) and abs(v) < 1e12 else 0", "when = lambda v: v or 0", ["Words.test_r11_update_json_changed_by_hand"]),
    ("https only", U, 'if u.scheme != "https" or', "if", ["Getting.test_t7_sent_on_to_other_places", "Getting.test_t7_the_real_list_of_hosts"]),
    ("the list of hosts", U, "host.endswith(h[1:]) if h.startswith(\"*.\") else host == h for h in hosts", "True for h in hosts", ["Getting.test_t7_sent_on_to_other_places"]),
    ("the dot before the host's name", U, "host.endswith(h[1:])", "host.endswith(h[2:])", ["Getting.test_t7_the_real_list_of_hosts"]),
    ("the certificate", U, "ssl.create_default_context(cadata=trust.CERTIFICATES)", "ssl._create_unverified_context()", ["Getting.test_t7_sent_on_to_other_places"]),
    ("four hops", U, "HOPS = 4", "HOPS = 40", ["Getting.test_t7_in_a_circle"]),
    ("no more bytes than signed", U, "            if got > most:", "            if False:", ["Getting.test_t8_slow_silent_and_without_an_end", "Looking.test_t8_a_file_without_an_end_is_cut_at_its_limit"]),
    ("the time for the whole of it", U, "        if time.monotonic() > self.end:", "        if False:", ["Getting.test_t8_slow_silent_and_without_an_end"]),
    ("the time of silence", U, "                if time.monotonic() > end:", "                if False:", ["Getting.test_t8_slow_silent_and_without_an_end"]),
    ("Cancel", U, "        self.stopped = True", "        pass", ["Getting.test_cancel", "Getting.test_cancel_while_the_page_says_nothing"]),
    ("closing ends the download", U, "            f.stop()\n", "            pass\n", ["Getting.test_overarch_is_closed_during_the_download"]),
    ("a download that was cut short", U, 'if self.got != content["size"]:', "if False:", ["Getting.test_t2_changed_or_cut_or_longer"]),
    ("parts of a download go", U, "            if not whole:\n", "            if False:\n", ["Getting.test_t2_changed_or_cut_or_longer"]),
    ("the checksum", U, "return h.hexdigest() == sha256", "return True", ["Getting.test_t2_changed_or_cut_or_longer", "Getting.test_t4_signed_file_of_another_version", "Getting.test_a_kept_file_that_was_changed_is_not"]),
    ("the size", U, "if os.fstat(self.fd).st_size != size:", "if False:", ["Getting.test_size_and_checksum_both_count"]),
    ("a wrong file is deleted", U, "        self._delete(exe.parent)\n", "", ["Getting.test_t2_changed_or_cut_or_longer"]),
    ("free space", U, "if not self._enough(content):", "if False:", ["Getting.test_disk_full"]),
    ("disk full during the download", U, "e.errno == 28", "False", ["Getting.test_disk_full"]),
    ("only its own folders are deleted", U, r"-\w{8}", "-?.*", ["Getting.test_left_over_parts_go_and_other_things_stay"]),
    ("the lock", U, "0x80000000, 1, None, 3", "0x80000000, 7, None, 3", ["Starting.test_how_it_is_started_and_t6_and_r9"]),
    ("the installer keeps the lock", U, "os.set_handle_inheritable(held.handle, True)", "pass", ["Starting.test_how_it_is_started_and_t6_and_r9"]),
    ("out of the job or not at all", U, "BREAKAWAY = 0x01000000 | 0x00000200", "BREAKAWAY = 0x00000200", ["Starting.test_r8_no_way_out_of_the_job", "Starting.test_r8_overarch_ends_and_the_installer_lives_on"]),
    ("the installer's questions are seen", U, '"/SILENT " if silent', '"/VERYSILENT " if silent', ["Starting.test_how_it_is_started_and_t6_and_r9"]),
    ("unreadable counts as accepted", U, "counts as not accepted: {type(e).__name__}: {e}\")\n            return \"\"", "counts as not accepted: {type(e).__name__}: {e}\")\n            return self.content[\"licence\"]",
     ["Licence.test_licence_files_that_are_broken", "Licence.test_a_licence_file_that_can_not_be_opened"]),
    ("no file counts as accepted", U, "        except FileNotFoundError:\n            return \"\"\n        except (OSError, ValueError, RecursionError)", "        except FileNotFoundError:\n            return self.content[\"licence\"]\n        except (OSError, ValueError, RecursionError)",
     ["Licence.test_licence", "Licence.test_a_licence_that_goes_after_the_strip_was_read"]),
    ("silent although different", U, 'content["licence"] == self._accepted()', "bool(self._accepted())", ["Licence.test_licence"]),
    ("silent although the update does not say", U, 'return bool(content["licence"]) and content["licence"] ==', 'return not content["licence"] or content["licence"] ==', ["Licence.test_licence"]),
    ("the person is told of the licence first", U, "                    rest = READY_PAGES", "                    pass", ["Licence.test_licence"]),
    ("the licence's number", F, '"licence" not in d or licence(d["licence"])', "True", [CON + "test_r10_and_t11_wrong_values"]),
    ("the licence's whole number", F, "LICENCE.fullmatch", "LICENCE.match", [CON + "test_r10_and_t11_wrong_values"]),
    ("a closed Overarch leaves the end to the next one", U, "            if self.closing:  # the next Overarch does it, and has to find what was started\n                self._let_go()\n                return\n", "",
     ["Starting.test_a_closed_overarch_leaves_the_end_to_the_next_one"]),
    ("quotes around the folder", U, '"/DIR={self.root}"', "/DIR={self.root}", ["Starting.test_how_it_is_started_and_t6_and_r9"]),
    ("the person's own environment", U, "env=self.environment()", "env=None", ["Starting.test_how_it_is_started_and_t6_and_r9"]),
    ("Tether put away", U, 'if tether and not tether["window"]:', "if False:", ["Starting.test_r15_tether"]),
    ("Tether was on", U, "tether_was_on=bool(tether)", "tether_was_on=False", ["Starting.test_r15_tether"]),
    ("exit 7", U, "if code == 7:", "if False:", ["Starting.test_r7_newer_here"]),
    ("cut short", U, "            elif un:\n", "            elif False:\n", ["Starting.test_r3_stopped_half_way_while_overarch_is_open", "Unfinished.test_try_again_gets_the_same_version_again"]),
    ("an installer that is still there", U, "update_start.at_work(self.trust.MUTEX)", "False", ["Starting.test_opened_while_the_installer_is_still_there"]),
    ("the shortcut is made", U, "            update_link.make(link, exe, words, exe.parent, ABOUT)\n", "            pass\n", ["Starting.test_r3_power_cut_try_again_and_the_desktop_shortcut"]),
    ("closing leaves the file held during a start", U, 'if self.kind != "starting":\n                self._let_go()', "self._let_go()", ["Starting.test_closed_at_the_moment_of_the_start"]),
    ("closed just before the start", U, "            if self.closing:\n                self.log(", "            if False:\n                self.log(", ["Starting.test_closed_just_before_the_start"]),
    ("the shortcut goes when nothing was started", U, "                    self._unlink()\n", "", ["Starting.test_closed_just_before_the_start"]),
    ("a half update keeps its shortcut", U, "if not un:  # a half update still needs the shortcut", "if True:", ["Starting.test_closed_just_before_the_start"]),
    ("no repair from before the installed one", U, 'max(self._here(), number(un.get("version")))', 'number(un.get("version"))', ["Unfinished.test_an_older_kept_installer_repairs_nothing"]),
    ("no repair from before the half one", U, 'max(self._here(), number(un.get("version")))', "self._here()", ["Unfinished.test_an_older_kept_installer_repairs_nothing"]),
    ("the strip knows which can repair", U, 'if self._repairers(un) or words["on"]', 'if self._kept_installers() or words["on"]', ["Unfinished.test_an_older_kept_installer_repairs_nothing"]),
    ("Try again takes only what can repair", U, 'self._repairers(d["unfinished"]) if d["unfinished"] else self._kept_installers()', "self._kept_installers()", ["Unfinished.test_an_older_kept_installer_repairs_nothing"]),
    ("damaged counts as off", U, '{"on": False, **self.aside} if d is None', "dict(self.aside) if d is None", ["Words.test_a_damaged_update_json_counts_as_switched_off"]),
    ("another form is damaged too", U, "if type(d) is not dict:", "if False:", ["Words.test_a_damaged_update_json_counts_as_switched_off"]),
    ("a damaged one is not written over", U, 'if d is None and "on" not in new:', "if False:", ["Words.test_a_damaged_update_json_counts_as_switched_off"]),
    ("the switch writes over a damaged one", U, 'if d is None and "on" not in new:', "if d is None:", ["Words.test_a_damaged_update_json_counts_as_switched_off"]),
    ("the highest one seen counts while it is damaged", U, "                self.aside.update(new)\n", "", ["Words.test_an_older_one_is_passed_over_while_update_json_is_damaged"]),
    ("what Settings says about looking", U, ", and again at the next start if that didn't work,", "", ["Looking.test_what_settings_says_about_looking_is_true"]),
    ("somebody else's file on the Desktop", L, "return file.is_file() and", "return file.is_file() or", ["Starting.test_the_shortcut_cannot_be_made"]),
]
PAGE = [
    ("news as text", J, "list.append(el('li', '', line))", "{ const e = el('li'); e.innerHTML = line; list.append(e); }", "only plain text"),
    ("a failure is an alert", J, "(s.bad ? loud : polite).textContent = [", "polite.textContent = [", "read out"),
    ("the focus stays", J, "if (inside) (acts.querySelector('button') || host).focus({ preventScroll: true });", "", "the focus stays on the strip"),
    ("one word for each press", J, "press(word, b))", "{ press(word, b); send(word); })", "one word is sent"),
    ("every button", J, "s.buttons.forEach(", "s.buttons.slice(0, 1).forEach(", "words"),
]


def copy(top, name, file, old, new):
    hub = Path(tempfile.mkdtemp(dir=top)) / "hub"
    shutil.copytree(HUB, hub)
    text = (hub / file).read_text(encoding="utf-8")
    if text.count(old) != 1:
        raise SystemExit(f"BAD: {name}: the text stands there {text.count(old)} times, not once")
    (hub / file).write_text(text.replace(old, new), encoding="utf-8", newline="\n")
    return hub


def run(hub, *args):
    return subprocess.run([sys.executable, "-B", "-X", "utf8", *args], env={**os.environ, "UPDATE_HUB": str(hub)}, capture_output=True, text=True, encoding="utf-8", creationflags=0x08000000, timeout=300)


def said(r):
    """The end of what a run wrote, errors first."""
    return "\n".join(f"--- {name}:\n{text.strip()[-3000:]}" for name, text in (("errors", r.stderr), ("output", r.stdout)) if text.strip()) or "--- it wrote nothing"


def test(name):
    return str(HERE / ("test_update_file.py" if name.split(".")[0] in ("Signature", "Content", "Newer") else "test_updates.py")), name


def main():
    what, at, empty = sys.argv[1:], time.monotonic(), []
    with tempfile.TemporaryDirectory(prefix="overarch-update-mutants-", ignore_cleanup_errors=True) as top:
        if what == ["page"]:
            r = run(HUB, str(HERE / "window_update.py"), "dark", "whole")
            if r.returncode:
                print(f"FAILS WITH EVERY PROTECTION IN PLACE, exit {r.returncode}:", *[x for x in r.stdout.splitlines() if x.startswith("FAIL")], said(r), sep="\n", flush=True)
                empty.append("the page checks")
            for name, file, old, new, notices in PAGE:
                r = run(copy(top, name, file, old, new), str(HERE / "window_update.py"), "dark", "whole")
                ok = r.returncode == 1 and any(line.startswith("FAIL") and notices in line for line in r.stdout.splitlines())
                print(("noticed " if ok else "EMPTY   ") + name, flush=True)
                if not ok:
                    print(said(r), flush=True)
                empty += [] if ok else [name]
            todo = PAGE
        else:
            part = what[0].split("/") if what and "/" in what[0] else None
            todo = LIST[int(part[0]) - 1::int(part[1])] if part else [m for m in LIST if not what or any(w in m[0] for w in what)]
            for t in sorted({t for m in todo for t in m[4]}):  # a test that fails anyway would notice everything
                r = run(HUB, *test(t))
                if r.returncode:
                    print(f"FAILS WITH EVERY PROTECTION IN PLACE: {t}, exit {r.returncode}\n{said(r)}", flush=True)
                    empty.append(t)
            for name, file, old, new, tests in todo:
                hub = copy(top, name, file, old, new)
                for t in tests:  # each one by itself has to notice
                    r = run(hub, *test(t))
                    ok = r.returncode == 1 and "Ran 1 test" in r.stderr and f"{t.split('.')[1]} (" in r.stderr
                    print(("noticed " if ok else "EMPTY   ") + f"{name}: {t}", flush=True)
                    if not ok:
                        empty.append(name)
                        print(said(r), flush=True)
    print(f"{len(todo)} protections taken out, {len(empty)} not noticed, {time.monotonic() - at:.0f} s")
    return 1 if empty or not todo else 0


if __name__ == "__main__":
    sys.exit(main())
