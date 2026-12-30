/* A way in from the internet, only after the host pressed the button: starts Cloudflare's free program (cloudflared, "quick
   tunnel", no account) and reads the address it gets. It ends with this host. */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { tell } from './disk.mjs';

export function findProgram(root) {
  if (process.env.COMMONS_CLOUDFLARED) return process.env.COMMONS_CLOUDFLARED;
  const exe = process.platform === 'win32' ? 'cloudflared.exe' : 'cloudflared';
  const dirs = [path.join(root, 'tools'), ...(process.env.PATH || '').split(path.delimiter), 'C:\\Program Files (x86)\\cloudflared', 'C:\\Program Files\\cloudflared'];
  for (const d of dirs) if (d && path.isAbsolute(d) && fs.existsSync(path.join(d, exe))) return path.join(d, exe);
  return null;
}
export class Tunnel {
  constructor(root, port, change) { Object.assign(this, { root, port, change, state: 'off', url: '', why: '' }); }
  look() { return { state: this.state, url: this.url, why: this.why, found: !!findProgram(this.root) }; }
  start() {
    if (this.child) return;
    const program = findProgram(this.root); if (!program) { this.set('off', '', 'missing'); return; }
    this.set('starting');
    const args = ['tunnel', '--no-autoupdate', '--url', `http://127.0.0.1:${this.port()}`];
    const c = this.child = /\.mjs$/.test(program) ? spawn(process.execPath, [program, ...args], { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] }) : spawn(program, args, { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    let seen = '';
    const read = (d) => { if (this.url) return; seen = (seen + d).slice(-20_000); const m = /https:\/\/[a-z0-9-]+\.trycloudflare\.com/.exec(seen.replace(/https:\/\/api\.trycloudflare\.com/g, '')); if (m) this.set('on', m[0]); };
    c.stdout.on('data', read); c.stderr.on('data', read);
    c.on('error', (e) => { tell(e); this.child = null; this.set('off', '', 'failed'); });
    c.on('exit', () => { if (this.child !== c) return; this.child = null; this.set('off', '', this.stopping ? '' : 'ended'); this.stopping = false; });
    clearTimeout(this.wait); this.wait = setTimeout(() => { if (this.state === 'starting') { this.stop(); this.set('off', '', 'failed'); } }, 45_000); this.wait.unref();
  }
  stop() { clearTimeout(this.wait); const c = this.child; if (c) { this.child = null; c.kill(); } this.set('off'); }
  set(state, url = '', why = '') { this.state = state; this.url = url; this.why = why; this.change?.(); }
}
