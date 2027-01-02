"""Runs the groups of Overarch's own tests/all.sh that need nothing but this folder.
Usage: python groups.py <part> <parts>   Every group is in exactly one part. What is left out is named, and a skipped test is counted by itself."""
import concurrent.futures as cf, os, re, subprocess, sys, time
from pathlib import Path

sys.stdout.reconfigure(encoding='utf-8')
TESTS = Path(__file__).resolve().parent / 'overarch' / 'tests'
OUT = {   # start of a group's name: what this computer lacks
    'test_real': 'the installed apps', 'test_update.py': 'the earlier versions kept as backups', 'test_app_commons': 'the app Commons',
    'test_app_keystone': 'the app Keystone', 'test_app_relay': 'the app Relay', 'test_app_easel': 'the app Easel',
    'test_easel_draw': 'the app Easel', 'test_emboss': 'the app Emboss', 'test_updates.py Starting': 'the compiler of the installer', 'test_restart': 'the window program and Claude Code',
    'test_app_marquee_copies': 'the program lune', 'test_app_marquee_views': 'the program lune', 'test_state_after': 'the program lune', 'test_app_airtime': 'the program ffmpeg', 'test_pics_tools': 'the program ffmpeg'}
text = (TESTS / 'all.sh').read_text(encoding='utf-8')
groups = re.findall(r'"(test_[^"]+)"', re.search(r'^groups=\((.*?)\)$', text, re.S | re.M)[1])
fit = [g for g in groups if not any(g.startswith(k) for k in OUT)]
part, parts = int(sys.argv[1]), int(sys.argv[2])

def one(group):
    at = time.time()
    try:
        r = subprocess.run([sys.executable, *group.split(), '-v'], cwd=TESTS, capture_output=True, text=True, encoding='utf-8', errors='replace', timeout=900)
        code, said = r.returncode, r.stdout + r.stderr
    except subprocess.TimeoutExpired as e:
        code, said = 'STOPPED after 15 minutes', str(e.stdout or '') + str(e.stderr or '')
    ran = re.search(r'^Ran (\d+) tests?', said, re.M); skipped = re.search(r'skipped=(\d+)', said)
    return group, code, int(ran[1]) if ran else 0, int(skipped[1]) if skipped else 0, time.time() - at, said

if part == 1:
    for g in groups:
        if g not in fit: print('LEFT OUT', g, '| needs', next(v for k, v in OUT.items() if g.startswith(k)))
bad = tests = skips = 0
with cf.ThreadPoolExecutor(2) as pool:
    for group, code, ran, skipped, took, said in pool.map(one, fit[part - 1::parts]):
        ok = code == 0 and ran > 0; bad += not ok; tests += ran; skips += skipped
        print(f"{'ok ' if ok else 'BAD'} {took:6.1f} s  {group}: {ran} tests, {skipped} skipped", flush=True)
        for name, why in re.findall(r"^(test_\w+) [^\n]*\n?(?:(?!test_)[^\n]*)?skipped ['\"](.*)['\"]$", said, re.M): print('      SKIPPED', name, '|', why, flush=True)
        if not ok: print('\n'.join('      ' + x[:1800] for x in said.splitlines()[-60:]), flush=True)
print(f'{tests} tests in {len(fit[part - 1::parts])} groups, {bad} groups red, {skips} tests skipped')
sys.exit(bool(bad or not tests))
