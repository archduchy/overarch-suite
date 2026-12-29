/* Small things the parts share that people do together: the host's time, names of things, going to a thing, who may press what. */
import { $, B, S, boxOf, el, select } from './core.js';
import { goTo, loose } from './view.js';
import { kind } from './kinds.js';

export const nowThere = () => Date.now() + (B.sync?.skew || 0); // the host's clock: everybody sees the same time
export const live = () => B.sync?.state === 'live';
export const send = (m) => { const ok = live() && B.sync.send(m); if (!ok) S.toast('Not connected right now', { kind: 'warn' }); return ok; };
export const span = (ms) => { const s = Math.max(0, Math.ceil(ms / 1000)), h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60; return h >= 48 ? Math.round(h / 24) + ' days' : (h ? h + ':' + String(m).padStart(2, '0') : m) + ':' + String(s % 60).padStart(2, '0'); };
export const titleOf = (o) => (o.veil ? 'Private note' : (o.tx || '').replace(/\s+/g, ' ').trim() || kind(o).name);
// "Today 5:59 PM", "Yesterday 5:59 PM", "Dec 26, 5:59 PM"
export const hour = (ms) => new Date(ms).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }), days = (ms) => { const d = new Date(ms), n = new Date(); return Math.round((new Date(n.getFullYear(), n.getMonth(), n.getDate()) - new Date(d.getFullYear(), d.getMonth(), d.getDate())) / 86400_000); };
export const stamp = (ms) => { const n = days(ms), d = new Date(ms); return n === 0 ? 'Today ' + hour(ms) : n === 1 ? 'Yesterday ' + hour(ms) : `${d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', ...(d.getFullYear() === new Date().getFullYear() ? {} : { year: 'numeric' }) })}, ${hour(ms)}`; };
// The part of the board that no panel covers, and showing things there
const clear = () => { const p = $('#side'), open = p && !p.hidden && !p.classList.contains('leaving'), big = innerWidth > 640, talk = $('.thread')?.offsetHeight || 0; return big ? { l: 60, t: 50, w: B.size.w - 72 - (open ? p.offsetWidth + 24 : 0), h: B.size.h - 62 } : { l: 0, t: 50, w: B.size.w, h: B.size.h - 50 - Math.max(open ? p.offsetHeight : 64, talk) }; };
export function place(box, pad = 60, max = 1) { if (!box) return; const c = clear(), z = Math.max(0.02, Math.min(max, (c.w - 2 * pad) / Math.max(1, box.w), (c.h - 2 * pad) / Math.max(1, box.h))); goTo({ x: box.x + box.w / 2 - (c.l + c.w / 2) / z, y: box.y + box.h / 2 - (c.t + c.h / 2) / z, z }); }
export function uncover(box) { if (!box) return; const c = clear(), z = B.cam.z, x = (box.x - B.cam.x) * z, y = (box.y - B.cam.y) * z; if (x < c.l || y < c.t || x + box.w * z > c.l + c.w || y + box.h * z + 30 > c.t + c.h) place(box, 40, z); }
export const seek = (o) => { loose(); select([o.id]); const small = B.size.w <= 640; place(boxOf(o), small ? 30 : Math.min(B.size.w, B.size.h) * 0.2, Math.max(0.6, Math.min(1.2, B.cam.z))); };
export const spot = (at) => (at?.nodeType && at.isConnected ? at : $('#tools [aria-label^="More"]') || $('#title')); // where a panel opens when it was called by a key or by name
export const off = (b, no = !live()) => { b.disabled = !!no; return b; };
// A number with − and +, also to be typed
export function amount(value, min, max, run, label) {
  const d = el('div', 'amount'), t = el('input'), put = (v, w) => { value = Math.max(min, Math.min(max, v || min)); if (w) t.value = value; run(value); }, b = (s, by, name) => { const n = S.btn(s, 'small', () => put(value + by, true)); n.setAttribute('aria-label', name); return n; };
  t.type = 'text'; t.inputMode = 'numeric'; t.maxLength = String(max).length; t.value = value; t.setAttribute('aria-label', label); t.onfocus = () => t.select(); t.oninput = () => put(parseInt(t.value, 10), false); t.onblur = () => { t.value = value; }; t.onkeydown = (e) => { const k = { ArrowUp: 1, ArrowDown: -1 }[e.key]; if (k) { e.preventDefault(); put(value + k, true); } };
  d.append(b('−', -1, 'Less'), t, b('+', 1, 'More')); return d;
}
