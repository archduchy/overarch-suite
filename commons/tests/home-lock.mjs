/* One browser or window at a time on this PC: takes the shared lock, runs the command, gives the lock back.
   node tests/home-lock.mjs [--wait minutes] <program> [arguments ...]      Ends with 75 when the lock stayed taken. */
import fs from 'node:fs';
import { spawn, spawnSync } from 'node:child_process';

const LOCK = 'D:/claude/claude app/work/look-audit/window.lock', LONGEST = 14 * 60_000;
const args = process.argv.slice(2); let wait = 9; if (args[0] === '--wait') { wait = +args[1]; args.splice(0, 2); }
const end = Date.now() + wait * 60_000, sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let mine = false;
for (; !mine;) {
  try { fs.mkdirSync(LOCK); mine = true; } catch (e) {
    if (e.code === 'ENOENT') break; // a PC without that folder has nobody to share with
    if (Date.now() > end) { let who = ''; try { who = fs.readFileSync(LOCK + '/owner.txt', 'utf8').trim(); } catch (e) { who = 'by whom is not written there (' + e.code + ')'; } console.log('lock still taken: ' + who); process.exit(75); }
    await sleep(3000);
  }
}
if (mine) fs.writeFileSync(LOCK + '/owner.txt', `commons home and window checks, pid ${process.pid}, ${new Date().toLocaleTimeString('en-US')}`);
const free = () => { if (mine) { mine = false; fs.rmSync(LOCK, { recursive: true, force: true }); } };
process.on('exit', free); for (const s of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(s, () => process.exit(1));
const c = spawn(args[0], args.slice(1), { stdio: 'inherit', windowsHide: true });
const late = setTimeout(() => { console.log('stopped after 14 minutes'); if (process.platform === 'win32') spawnSync('taskkill', ['/pid', String(c.pid), '/T', '/F'], { windowsHide: true }); else c.kill('SIGKILL'); }, LONGEST);
c.on('error', (e) => { console.log(String(e)); process.exit(1); });
c.on('exit', (n) => { clearTimeout(late); free(); process.exit(n ?? 1); });
