/* Private notes: while it is on, only the writer can read a new or changed note; the others see scribbles until all are shown. */
import { $, B, S, canEdit, el, get, isHost, me, nameOf, on, say, toScreen } from './core.js';
import { overlays, paint } from './view.js';
import { act } from './together-keys.js';
import { boss, leads, may } from './together-rights.js';
import { live, nowThere, off, send, span, spot } from './together-bits.js';
import { closePop, plural, pop, strip } from './ui.js';

const P = () => B.sync?.side?.priv; let tick = 0, was = false, mineToo = true, noNames = false;
export function startPrivate(at) {
  if (P()) { S.toast('Private notes are on already'); return; }
  const early = S.row('Each may show their own early', S.toggle(mineToo, (v) => { mineToo = v; }, 'Each may show their own early')); early.hidden = noNames;
  pop(spot(at), [el('p', 'tip', 'What people write into notes from now on stays hidden from the others until you show all notes. Everybody can read their own.'), early, S.row('Without names, for good', S.toggle(noNames, (v) => { noNames = v; early.hidden = v; }, 'Without names, for good'), 'Nobody is ever told who wrote what, also not later. Mouse pointers are hidden meanwhile.'), off(S.btn('Start', 'primary', () => { closePop(); send({ t: 'priv', do: 'start', each: mineToo && !noNames ? 1 : 0, anon: noNames ? 1 : 0 }); }))], { label: 'Private notes', side: 'right' });
}
function draw() {
  clearTimeout(tick); const p = P(); if (!p) { strip('private', ''); if (was) { was = false; if (live()) S.toast('All notes can be read now', { kind: 'ok' }); } return; }
  const starter = boss() || (leads() && p.by === me()) || (canEdit() && may('priv')); if (!was) { was = true; if (p.by !== me()) S.toast(`${nameOf(p.by)} turned on private notes${p.anon ? ' without names' : ''}. What you write is hidden from the others for now.${p.anon ? ' Nobody is told who wrote what, also not later.' : ''}`, { ms: 8000 }); }
  if (p.end) {
    const l = p.end - nowThere(); strip('private', l > 0 ? `${p.who === me() ? 'You are' : nameOf(p.who) + ' is'} showing all notes in ${Math.max(1, Math.ceil(l / 1000))}` : 'Showing all notes', starter && l > 0 ? [['Wait', () => send({ t: 'priv', do: 'wait' })]] : [], { icon: 'eye', loud: true }); if (l > 0) tick = setTimeout(draw, (l % 1000) + 20); return;
  }
  const own = [...B.sync.hush.keys()].filter(get).length, b = []; if (p.each && own && canEdit()) b.push(['Show mine', () => send({ t: 'priv', do: 'mine' })]); if (starter) b.push(['Show all', () => send({ t: 'priv', do: 'end' })]);
  strip('private', innerWidth > 640 ? `Private notes${p.anon ? ' without names' : ''}: others see only scribbles${own ? ` · ${plural(own, 'note')} of yours hidden` : ''}` : 'Private notes', b, { icon: 'eyeoff' });
}
on('clock', draw); on('change', () => { if (P()) draw(); }); on('live', draw); on('role', draw); on('may', draw); on('members', () => { if (P()) draw(); });
// A closed eye on the own notes that nobody else can read yet
const eye = new Path2D('M10.733 5.076a10.744 10.744 0 0 1 11.205 6.575 1 1 0 0 1 0 .696 10.747 10.747 0 0 1-1.444 2.49M14.084 14.158a3 3 0 0 1-4.242-4.242M17.479 17.499a10.75 10.75 0 0 1-15.417-5.151 1 1 0 0 1 0-.696 10.75 10.75 0 0 1 4.446-5.143M2 2l20 20');
overlays.push((k) => {
  if (!P()) return; for (const id of B.sync.hush.keys()) { const o = get(id); if (!o || o.w * B.cam.z < 50) continue; const [x, y] = toScreen(o.x + o.w, o.y); if (x < 0 || y < -30 || x > B.size.w + 30 || y > B.size.h) continue; k.save(); k.translate(x - 25, y + 6); k.fillStyle = 'rgba(0,0,0,.55)'; k.beginPath(); k.arc(9, 9, 10, 0, 7); k.fill(); k.translate(2.4, 2.4); k.scale(0.55, 0.55); k.strokeStyle = '#fff'; k.lineWidth = 2.2; k.lineCap = 'round'; k.stroke(eye); k.restore(); }
});
act('private', { text: 'Private notes', icon: 'eyeoff', also: 'hidden secret', when: leads, run: startPrivate });
