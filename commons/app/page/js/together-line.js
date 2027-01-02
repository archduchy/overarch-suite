/* The line to the host: when it is gone, a strip says so, counts down to the next try and can try at once. On a phone it also carries what has no room in the bar at the top. */
import { B, S, canEdit, canTalk, on } from './core.js';
import { SHORT } from './join-words.js';
import { joined } from './joined.js';
import { boss } from './together-rights.js';
import { plural, strip } from './ui.js';

let tick = 0, since = 0; const small = () => innerWidth <= 640;
// The wait is set here and not in sync.js, so that its end is known and can be shown
export function watchLine(s) { const lost = s.lost.bind(s); s.lost = (code) => { lost(code); if (s.state !== 'waiting') return; clearTimeout(s.again); const ms = Math.max(code === 4003 ? 4000 : 0, Math.min(10_000, 400 * 2 ** (s.tries - 1)) * (0.7 + Math.random() * 0.6)); s.nextAt = Date.now() + ms; s.again = setTimeout(() => s.connect(), ms); line(); }; }
export function line() {
  clearTimeout(tick); const s = B.sync, root = document.documentElement; if (!s) return; if (s.state === 'live' || s.state === 'out' || s.state === 'off') { since = 0; root.classList.remove('nolink'); strip('line', ''); ask(); return; } since ||= Date.now(); ask();
  const now = Date.now(), n = s.unsaved, first = !s.wasLive, late = now - since; if (late < (first ? 2500 : 1200)) { tick = setTimeout(line, 300); return; } const left = s.state === 'waiting' ? Math.max(1, Math.ceil((s.nextAt - now) / 1000)) : 0; root.classList.add('nolink');
  strip('line', `${joined ? SHORT[s.why] || 'Commons on this PC does not answer.' : s.why === 'busy' ? 'Too many people are here.' : first ? 'The host does not answer.' : 'No connection to the host.'}${n ? ` ${plural(n, 'change')} kept here.` : ''} ${left ? `Next try in ${left} s` : 'Trying now'}`, [['Try now', () => s.hurry()]], { icon: 'warn' }); tick = setTimeout(line, left ? Math.max(120, (s.nextAt - now) % 1000 + 15) : 300);
}
export const wantEdit = () => S.toast(B.sync.send({ t: 'ask' }) ? 'The host was asked' : 'Not connected right now');
function ask() { const s = B.sync; strip('role', small() && s?.state === 'live' && !canEdit() ? (canTalk() ? 'Comment only' : 'View only') : '', [['Ask to edit', wantEdit]], { icon: 'eye' }); }
for (const n of ['live', 'role', 'may']) on(n, ask); addEventListener('resize', ask);
// Becoming co-host, or no longer
let co = null; on('welcome', () => { co = boss(); }); on('role', () => { const now = boss(); if (co !== null && now !== co && B.sync.me.role === 'edit') S.toast(now ? 'You are a co-host now: you can let people edit, send them away and set who may do what' : 'You are not a co-host any more', { ms: 9000 }); co = now; });
