/* Starts the host.  node host/main.mjs [--port 4390] [--data <folder>] [--listen 0.0.0.0] [--name my.address.org] [--child] [--no-open]
   --child: started by the window; ends when the window ends. The same values can come from COMMONS_PORT, _DATA, _LISTEN, _NAME. */
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { Server } from './server.mjs';
import { secret } from './room.mjs';
import { writeWhole } from './disk.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2), has = (n) => args.includes('--' + n);
const val = (n) => { const i = args.indexOf('--' + n); return i >= 0 && args[i + 1] && !args[i + 1].startsWith('--') ? args[i + 1] : process.env['COMMONS_' + n.toUpperCase()]; };
const json = (f, d) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return d; } };
const brand = json(path.join(root, 'name.json'), { name: 'Board' }), version = json(path.join(root, 'version.json'), {}).version || '';
const data = path.resolve(val('data') || path.join(root, 'data')); fs.mkdirSync(data, { recursive: true });
const child = has('child');

const logFile = path.join(data, 'host.log');
const log = (s) => { const line = `${new Date().toLocaleString('en-US')}  ${s}\n`; try { if (fs.existsSync(logFile) && fs.statSync(logFile).size > 1_000_000) fs.renameSync(logFile, logFile + '.old'); fs.appendFileSync(logFile, line); } catch {} if (!child) process.stderr.write(line); };

// One host per data folder: two would write over each other.
const lock = path.join(data, 'host.lock');
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };
const answers = (port) => new Promise((r) => { const s = net.connect(port, '127.0.0.1', () => { s.destroy(); r(true); }); s.on('error', () => r(false)); s.setTimeout(1500, () => { s.destroy(); r(false); }); });
// After a crash the lock stays, and Windows may have given its number to another program: then nobody answers at its port.
const holds = async (l) => !!l.pid && l.pid !== process.pid && alive(l.pid) && (l.port ? answers(l.port) : Date.now() - l.at < 30_000);
for (let n = 0; ; n++) {
  try { fs.writeFileSync(lock, JSON.stringify({ pid: process.pid, at: Date.now() }), { flag: 'wx' }); break; }
  catch { const l = json(lock, {}); if (n > 1 || await holds(l)) { const m = { error: 'running', pid: l.pid, port: l.port }; if (child) console.log(JSON.stringify(m)); else console.error(`${brand.name} is already running with this folder (process ${l.pid}). Close it first, or delete ${lock} if that is wrong.`); process.exit(3); } fs.rmSync(lock, { force: true }); }
}

const conf = path.join(data, 'host.json'), settings = json(conf, null) || json(conf + '.prev', {});
if (!settings.key) settings.key = secret();
const save = async () => { await writeWhole(conf, JSON.stringify(settings, null, 1)); await writeWhole(conf + '.prev', JSON.stringify(settings, null, 1)); };
await save();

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
  console.log(`\n  ${brand.name} ${version} is running. Keep this window open while people use your boards.\n\n  Your own page (keep this address to yourself, it opens everything):\n  ${url}\n\n  Press Ctrl+C here to stop. Everything is saved.\n`);
  if (!has('no-open') && listen === '127.0.0.1') { const [c, a] = process.platform === 'win32' ? ['rundll32', ['url.dll,FileProtocolHandler', url]] : process.platform === 'darwin' ? ['open', [url]] : ['xdg-open', [url]]; try { spawn(c, a, { stdio: 'ignore', detached: true }).on('error', () => {}).unref(); } catch {} }
}

let ending = false;
async function end(code = 0) {
  if (ending) return; ending = true; setTimeout(() => process.exit(code || 5), 20_000).unref();
  try { await server.stop(); log('stopped, everything saved'); } catch (e) { log('stopping: ' + e.stack); }
  fs.rmSync(lock, { force: true }); process.exit(code);
}
for (const s of ['SIGINT', 'SIGTERM', 'SIGHUP', 'SIGBREAK']) process.on(s, () => end());
if (child) { process.stdin.resume(); process.stdin.on('end', () => end()); process.stdin.on('close', () => end()); process.stdin.on('error', () => end()); }
process.on('uncaughtException', (e) => { log('unexpected: ' + e.stack); end(1); });
process.on('unhandledRejection', (e) => { log('unexpected (went on): ' + (e && e.stack || e)); });
