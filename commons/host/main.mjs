/* Starts the host.  node host/main.mjs [--port 4390] [--data <folder>] [--listen 0.0.0.0] [--name my.address.org] [--child] [--no-open]
   --child: started by the window; ends when the window ends. The same values can come from COMMONS_PORT, _DATA, _LISTEN, _NAME. */
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { Server } from './server.mjs';
import { secret } from './room.mjs';
import { aside, tell, told, writeWhole } from './disk.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2), has = (n) => args.includes('--' + n);
const val = (n) => { const i = args.indexOf('--' + n); return i >= 0 && args[i + 1] && !args[i + 1].startsWith('--') ? args[i + 1] : process.env['COMMONS_' + n.toUpperCase()]; };
const data = path.resolve(val('data') || path.join(root, 'data')); fs.mkdirSync(data, { recursive: true });
const child = has('child');

const logFile = path.join(data, 'host.log');
const log = (s) => { const line = `${new Date().toLocaleString('en-US')}  ${s}\n`; let not = ''; try { if (fs.existsSync(logFile) && fs.statSync(logFile).size > 1_000_000) fs.renameSync(logFile, logFile + '.old'); fs.appendFileSync(logFile, line); } catch (e) { not = `host.log can't be written (${e.code}): `; } if (!child || not) process.stderr.write(not + line); };
told.log = log;
const json = (f, d) => { let s; try { s = fs.readFileSync(f, 'utf8'); } catch (e) { if (e.code !== 'ENOENT') log(e.message); return d; } try { return JSON.parse(s); } catch { log(`${f} is damaged`); return d; } }; // without its words: the host key is in one
const brand = json(path.join(root, 'name.json'), { name: 'Board' }), version = json(path.join(root, 'version.json'), {}).version || '';

// One host per data folder: two would write over each other.
const lock = path.join(data, 'host.lock');
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };
const answers = (port) => new Promise((r) => { const s = net.connect(port, '127.0.0.1', () => { s.destroy(); r(true); }); s.on('error', () => r(false)); s.setTimeout(1500, () => { s.destroy(); r(false); }); });
// After a crash the lock stays, and Windows may have given its number to another program: then nobody answers at its port.
const holds = async (l) => !!l.pid && l.pid !== process.pid && alive(l.pid) && (l.port ? answers(l.port) : Date.now() - l.at < 30_000);
for (let n = 0; ; n++) {
  try { fs.writeFileSync(lock, JSON.stringify({ pid: process.pid, at: Date.now() }), { flag: 'wx' }); break; }
  catch (e) {
    if (e.code !== 'EEXIST') { if (n < 2) continue; log(`the lock can't be written: ${e.message}`); if (child) console.log(JSON.stringify({ error: e.code })); process.exit(4); }
    const l = json(lock, {}); if (n > 1 || await holds(l)) { const m = { error: 'running', pid: l.pid, port: l.port }; if (child) console.log(JSON.stringify(m)); else console.error(`${brand.name} is already running with this folder (process ${l.pid}). Close it first, or delete ${lock} if that is wrong.`); process.exit(3); } fs.rmSync(lock, { force: true });
  }
}

// The settings and the host key: host.json, and the copy before it. One that is there and can't be read is never written over, and a damaged one only when a copy of it is kept.
const conf = path.join(data, 'host.json');
async function readSettings() { // -> the settings, {} when there are none, null: stop
  let hurt = false;
  for (const f of [conf, conf + '.prev']) {
    let b = null; for (let n = 0; b === null; n++) { try { b = fs.readFileSync(f); } catch (e) { if (e.code === 'ENOENT') break; if (n >= 10) { log(`${f} can't be read (${e.code})`); return null; } await new Promise((r) => setTimeout(r, 100)); } } // a virus scanner or a backup lets go of it in a moment
    if (b === null) continue;
    try { const v = JSON.parse(b.toString('utf8')); if (v?.key) return v; } catch { /* said in the next line, without its words, the host key is among them */ }
    log(`${f} is damaged`); hurt = true; if (!(await aside(data, path.basename(f), b))) return null;
  }
  if (hurt) log('host.json could not be used: a new host key is made and the settings begin anew'); return {};
}
const save = async () => { await writeWhole(conf, JSON.stringify(settings, null, 1)); await writeWhole(conf + '.prev', JSON.stringify(settings, null, 1)).catch(tell); }; // the second is only for when the first is damaged
const settings = await readSettings(), fresh = settings && !settings.key; if (fresh) settings.key = secret();
const kept = settings && await save().then(() => true, (e) => { tell(e); return !fresh; }); // the old ones are on the disk already; a new key that isn't would be another one at the next start
if (!kept) {
  if (child) console.log(JSON.stringify({ error: 'settings' })); else console.error(`${brand.name} can't read or save its settings (${conf}). Nothing in there was changed. Close whatever may have the file open and start again.`);
  fs.rmSync(lock, { force: true }); process.exit(4);
}

const wanted = +(val('port') || settings.port || 4390), listen = val('listen') || '127.0.0.1';
const make = (port) => new Server({ root, data, key: settings.key, brand, version, settings, saveSettings: save, listen, port, names: (val('name') || '').split(',').filter(Boolean), log });
let server = make(wanted), port;
try { port = await server.start(); } catch (e) {
  if (e.code !== 'EADDRINUSE' || val('port')) { if (child) console.log(JSON.stringify({ error: e.code || 'start', port: wanted })); else console.error(e.code === 'EADDRINUSE' ? `Port ${wanted} is taken by another program. Choose another one with --port.` : e.stack); fs.rmSync(lock, { force: true }); process.exit(4); }
  server = make(0); port = await server.start(); log(`port ${wanted} was taken, using ${port}`);
}
fs.writeFileSync(lock, JSON.stringify({ pid: process.pid, port, at: Date.now() }));
const url = `http://127.0.0.1:${port}/#host=${settings.key}`;
log(`started, version ${version}, port ${port}`);
if (child) console.log(JSON.stringify({ ready: true, port, url }));
else {
  console.log(`\n  ${brand.name} ${version} is running. Keep this window open while people use your boards.\n\n  Your own page (keep this address to yourself, it opens everything):\n  ${url}\n\n  Press Ctrl+C here to stop. It then says whether everything was saved.\n`);
  if (!has('no-open') && listen === '127.0.0.1') { const [c, a] = process.platform === 'win32' ? ['rundll32', ['url.dll,FileProtocolHandler', url]] : process.platform === 'darwin' ? ['open', [url]] : ['xdg-open', [url]]; spawn(c, a, { stdio: 'ignore', detached: true }).on('error', (e) => log(`the browser could not be opened: ${e.message}`)).unref(); }
}

let ending = false;
// The last line for the window or the console: whether everything is on the disk, and the names of the boards of which something isn't
const report = (saved, lost = []) => new Promise((r) => {
  setTimeout(r, 1000).unref(); process.stdout.write((child ? JSON.stringify({ ended: true, saved, lost }) : saved ? 'Stopped. Everything is saved.' : `Stopped, but not everything could be saved${lost.length ? ' on: ' + lost.join(', ') : ''}. host.log says more.`) + '\n', r);
});
if (child) process.stdout.on('error', (e) => log(`the window did not hear how it ended (${e.code})`));
async function end(code = 0) {
  if (ending) return; ending = true; setTimeout(async () => { log('stopping took longer than 20 seconds: ended without waiting for the rest'); await report(false); process.exit(code || 5); }, 20_000).unref();
  let saved = false, lost = [];
  try { await server.stop(); const l = [...server.boards.lost]; saved = !l.length; lost = l.map((id) => server.boards.lostNames.get(id) || id); log(l.length ? `stopped, but not everything of these boards could be saved: ${l.join(', ')}` : 'stopped, everything saved'); } catch (e) { log('stopping: ' + e.stack); }
  await report(saved, lost); fs.rmSync(lock, { force: true }); process.exit(code);
}
for (const s of ['SIGINT', 'SIGTERM', 'SIGHUP', 'SIGBREAK']) process.on(s, () => end());
if (child) { process.stdin.resume(); process.stdin.on('end', () => end()); process.stdin.on('close', () => end()); process.stdin.on('error', () => end()); }
process.on('uncaughtException', (e) => { log('unexpected: ' + e.stack); end(1); });
process.on('unhandledRejection', (e) => { log('unexpected (went on): ' + (e && e.stack || e)); });
