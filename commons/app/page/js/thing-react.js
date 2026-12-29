/* Reactions on things: small emojis with a count under a thing; a press adds or takes back one's own. Everybody who may comment can react. */
import { newId } from '../shared/schema.js';
import { world } from './geo.js';
import { B, S, $, boxOf, canTalk, covered, edit, el, get, inView, me, nameOf, on, toScreen } from './core.js';
import { overlays, stage } from './view.js';
import { pins } from './tools.js';
import { look } from './thing-look.js';
import { within } from './thing-places.js';
import { closePop, pop } from './ui.js';
import { pickEmoji } from './thing-emoji.js';

const QUICK = ['👍', '👎', '❤️', '😂', '🎉', '👀', '✅', '❓'], EMO = '"Segoe UI Emoji","Apple Color Emoji","Noto Color Emoji",sans-serif';
let all = null; const build = () => { all = new Map(); for (const r of B.sync.view.values()) if (r.t === 'rea') { let m = all.get(r.o); if (!m) all.set(r.o, m = new Map()); if (!m.has(r.e)) m.set(r.e, new Map()); m.get(r.e).set(r.by, r.id); } return all; }; // thing -> emoji -> who -> its id
export const reactionsOf = (id) => (all || build()).get(id);
on('change', () => { all = null; });
export const react = (id, e) => { if (!canTalk() || B.sync.state !== 'live') { S.toast('This works again when the connection is back', { kind: 'warn' }); return; } const had = reactionsOf(id)?.get(e)?.get(me()); if (!had && (reactionsOf(id)?.size || 0) >= 20 && !reactionsOf(id).has(e)) { S.toast('There are enough different reactions here', { kind: 'warn' }); return; } edit([had ? ['-', had] : ['+', { id: newId(), t: 'rea', o: id, e }]]); };
export function reactMenu(at, ids) { const go = (e) => { closePop(); for (const id of ids) react(id, e); }, g = el('div', 'six quick'); for (const e of QUICK) { const b = el('button', 'tool emo', e); b.type = 'button'; b.setAttribute('aria-label', 'React with ' + e); if (ids.length === 1 && reactionsOf(ids[0])?.get(e)?.has(me())) b.classList.add('on'); b.onclick = () => go(e); g.append(b); } const more = S.btn('All emojis', 'small full', () => { closePop(); pickEmoji(at, go, 'React'); }); pop(at, [g, more], { label: 'React', focus: true }); }

let chips = []; const pad = document.createElement('canvas').getContext('2d'), size = new Map(), wide = (t) => { let w = size.get(t); if (w === undefined) { pad.font = '600 11.5px "Segoe UI",system-ui,sans-serif'; size.set(t, w = pad.measureText(t).width); } return w; };
overlays.unshift((k) => {
  chips = []; if (!B.sync?.me || !(all || build()).size) return; const z = B.cam.z, mine = me();
  for (const id of all.size < 400 ? all.keys() : within(B.cam.x - 30 / z, B.cam.y - 30 / z, (B.size.w + 60) / z, (B.size.h + 60) / z)) {
    const r = all.get(id), o = r && get(id); if (!o || covered(o) || B.dragging && B.sel.has(id)) continue; const b = boxOf(o); if (!inView(b, 30 / z) || Math.max(b.w, b.h) * z < 30) continue; let [x, y] = o.t === 'line' ? toScreen(b.x + b.w / 2, b.y + b.h / 2) : toScreen(...world(o, o.x, o.y + o.h)); const small = Math.min(b.w, b.h) * z < 70, s = small ? 0.8 : 1, x0 = x; y -= 9 * s; const far = x0 + Math.max(90, b.w * z);
    for (const [e, who] of r) { const n = who.size, w = (n > 1 ? 34 + wide(String(n)) : 28) * s, h = 22 * s; if (x + w > far && x > x0) { x = x0; y += h + 3; } chips.push([x, y, w, h, id, e]); const own = who.has(mine); k.fillStyle = own ? (look.light ? '#e1e9ff' : '#26345e') : look.light ? '#fff' : '#2a2a31'; k.strokeStyle = own ? look.blue : look.light ? 'rgba(0,0,0,.14)' : 'rgba(255,255,255,.18)'; k.lineWidth = 1; k.beginPath(); k.roundRect(x, y, w, h, h / 2); k.fill(); k.stroke();
      k.fillStyle = look.ink; k.textBaseline = 'middle'; k.textAlign = 'left'; k.font = `${13 * s}px ${EMO}`; k.fillText(e, x + 6 * s, y + h / 2 + 0.5); if (n > 1) { k.font = `600 ${11.5 * s}px "Segoe UI",system-ui,sans-serif`; k.fillText(String(n), x + 26 * s, y + h / 2 + 0.5); } x += w + 4; }
  }
});
const at = (sx, sy) => { for (let i = chips.length - 1; i >= 0; i--) { const [x, y, w, h] = chips[i]; if (sx >= x - 2 && sx <= x + w + 2 && sy >= y - 2 && sy <= y + h + 2) return chips[i]; } return null; };
pins.push((sx, sy) => { const c = at(sx, sy); return c && canTalk() ? { tap: () => react(c[4], c[5]), up() {} } : null; });
const tip = el('div', 'linktip float'); tip.hidden = true; stage.append(tip); // who it was
for (const n of ['mouse', 'change', 'cam']) on(n, () => { const c = B.mouse && !B.dragging && at(...B.mouse), who = c && reactionsOf(c[4])?.get(c[5]); tip.hidden = !who; if (!who) return; const l = [...who.keys()].map((id) => (id === me() ? 'You' : nameOf(id))); tip.textContent = l.slice(0, 8).join(', ') + (l.length > 8 ? ` and ${l.length - 8} more` : ''); tip.style.transform = `translate(${Math.round(Math.max(8, Math.min(c[0], B.size.w - tip.offsetWidth - 10)))}px,${Math.round(c[1] + c[3] + 8)}px)`; });
on('reactto', ({ at: n, ids }) => reactMenu(n || $('#bar'), ids));
