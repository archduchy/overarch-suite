/* All tests: node tests/run.mjs [part of a name ...] [--at-once 6]
   Every test runs as a program of its own, some side by side, each with a time limit: a stuck one can't hold up the others. */
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url)), args = process.argv.slice(2), i = args.indexOf('--at-once'), width = i >= 0 ? +args.splice(i, 2)[1] : 6;
const jobs = [];
for (const f of fs.readdirSync(here)) if (f.endsWith('.test.mjs')) for (const m of fs.readFileSync(path.join(here, f), 'utf8').matchAll(/^test\((['"])((?:\\.|(?!\1).)*)\1/gm)) { const name = m[2].replace(/\\(.)/g, '$1'); if (!args.length || args.some((a) => (f + ' ' + name).includes(a))) jobs.push({ f, name }); }
const start = Date.now(), bad = []; let done = 0;
async function one({ f, name }) {
  const at = Date.now(), c = spawn(process.execPath, ['--test-force-exit', '--test-timeout=75000', '--test-reporter=tap', '--test-name-pattern', '^' + name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '$', path.join(here, f)], { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  let out = ''; c.stdout.on('data', (d) => { out += d; }); c.stderr.on('data', (d) => { out += d; });
  const limit = setTimeout(() => { out += '\nSTOPPED after 90 seconds'; c.kill('SIGKILL'); }, 90_000), code = await new Promise((r) => c.on('close', r)); clearTimeout(limit);
  const ok = code === 0 && /^ok \d+/m.test(out) && !/# SKIP/.test(out); done++;
  console.log(`${ok ? 'ok ' : 'BAD'} ${((Date.now() - at) / 1000).toFixed(1).padStart(5)} s  ${f.replace('.test.mjs', '')}: ${name}`); if (!ok) { bad.push(name); console.log(out.split('\n').filter((l) => !/^(TAP|# |1\.\.|\s*duration_ms|\s*type:|\s*\.\.\.|\s*---)/.test(l)).slice(0, 30).map((l) => '      ' + l.slice(0, 260)).join('\n')); }
}
const line = [...jobs]; await Promise.all(Array.from({ length: width }, async () => { while (line.length) await one(line.shift()); }));
console.log(`\n${done - bad.length} of ${done} tests passed, ${((Date.now() - start) / 1000).toFixed(0)} s`); process.exit(bad.length || !done ? 1 : 0);
