/* No test may touch the real clipboard: whoever starts a browser or a window here gives every page tests/clipboard.js first.
   And none may be heard: every browser is started with --mute-audio. */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { root } from './help.mjs';

const dir = path.join(root, 'tests'), text = (f) => fs.readFileSync(path.join(dir, f), 'utf8'), all = fs.readdirSync(dir).filter((f) => /\.(mjs|py)$/.test(f) && f !== 'standin.test.mjs');
const drives = (t) => /remote-debugging-port|Target\.createTarget|\bcdp\(|from '\.\/board-drive\.mjs'/.test(t), CLIP = /writeText|readText|ClipboardEvent|execCommand|toClipboard|Ctrl\+(Shift\+)?[cvx]\b/;
test('every browser test has the stand-in for the clipboard', () => {
  const l = all.filter((f) => f.endsWith('.mjs') && drives(text(f))); assert.ok(l.length >= 7, l.join()); assert.match(text('board-drive.mjs'), /addScriptToEvaluateOnNewDocument', \{ source: CLIPBOARD \}/);
  for (const f of l) if (f !== 'board-drive.mjs') assert.ok(/from '\.\/board-drive\.mjs'/.test(text(f)) || /addScriptToEvaluateOnNewDocument', \{ source: fs\.readFileSync\(new URL\('\.\/clipboard\.js'/.test(text(f)), f + ' opens pages without tests/clipboard.js');
});
test('the tests of the window too, wherever they copy or paste', () => { for (const f of all.filter((f) => f.endsWith('.py'))) { const t = text(f); if (CLIP.test(t.replace(/#.*$/gm, ''))) assert.ok(t.includes('clipboard.js'), f + ' copies without tests/clipboard.js'); } });
// Every call that starts a program, up to the bracket that closes it. Brackets in texts are left out of the count
function* starts(t) {
  for (const m of t.matchAll(/\b(?:spawn|spawnSync|execFile|execFileSync|exec|execSync|fork|Popen|subprocess\.(?:run|call|check_call|check_output)|os\.startfile)\(/g)) {
    let i = m.index + m[0].length, deep = 1, q = ''; for (; i < t.length && deep; i++) { const c = t[i]; if (q) { if (c === '\\') i++; else if (c === q) q = ''; } else if (`'"\``.includes(c)) q = c; else if ('([{'.includes(c)) deep++; else if (')]}'.includes(c)) deep--; }
    yield t.slice(m.index, i);
  }
}
const BROWSER = /--headless|--remote-debugging|--user-data-dir|chrom(e|ium)|electron|firefox/i;
test('no browser a test or a tool starts can be heard', () => {
  let n = 0; for (const d of ['tests', 'tools']) for (const f of fs.readdirSync(path.join(root, d), { recursive: true }).filter((f) => /\.(mjs|cjs|js|py)$/.test(f) && f !== 'standin.test.mjs')) {
    const t = fs.readFileSync(path.join(root, d, f), 'utf8'), l = [...starts(t)].filter((c) => BROWSER.test(c) && !/\(\[?\s*['"]taskkill['"]/.test(c)); n += l.length; for (const c of l) assert.match(c, /(['"])--mute-audio\1/, `${d}/${f} starts a browser that can be heard: ${c.slice(0, 120)}`);
    assert.ok(l.length || !/['"`]--(headless|remote-debugging-port)/.test(t), `${d}/${f} names a browser's switches, but no start of one was found in it`); // a way of starting this test doesn't know yet
  }
  assert.ok(n >= 2, 'both starts were found: ' + n);
});
test('nor the app\'s own window and its boxes in a test', () => {
  // Nothing is opened here: the calls that would start the window's program and show the box are taken down instead
  const py = `
import os, subprocess, sys
from pathlib import Path
from app import shellwin, suitewin, window
got, boxes = [], []
class Stop(Exception): pass
def popen(args, *a, **k): got.append(list(args)); raise Stop
subprocess.Popen = popen
shellwin.runtime = lambda *a: Path(sys.executable)
class Box:
    def MessageBoxW(self, *a): boxes.append(a); return 1
window._u = suitewin._u = Box()
def start(hidden):
    s = shellwin.Shell()
    try: s.open({"hidden": hidden}, sys.argv[1])
    except Stop: pass
    return "--mute-audio" in got[-1]
os.environ.pop("TESTS_SILENT", None); a = [start(True), start(False)]; window.message_box("loud"); a.append(len(boxes))
os.environ["TESTS_SILENT"] = "1"; a += [start(True), start(False)]; window.message_box("silent words"); a.append(len(boxes))
print("ANSWER", a)`;
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'commons-silent-')), r = spawnSync('python', ['-B', '-c', py, tmp], { cwd: root, encoding: 'utf8', windowsHide: true }); fs.rmSync(tmp, { recursive: true });
  // hidden: always mute; shown: only in a test; one box without the sign for a test, none with it, but its words can be read
  assert.match(r.stdout, /ANSWER \[True, False, 1, True, True, 1\]/, r.stdout + r.stderr); assert.match(r.stderr, /BOX silent words/);
});
