/* No test may touch the real clipboard: whoever starts a browser or a window here gives every page tests/clipboard.js first. */
import assert from 'node:assert/strict';
import fs from 'node:fs';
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
