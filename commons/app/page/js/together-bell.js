/* What concerns me: words that name me or everybody, and answers in comments I follow. Read or not is kept in this browser. After coming back: what happened in the meantime. */
import { EVERYONE } from '../shared/schema.js';
import { B, S, canEdit, colorOf, el, keep, me, nameOf, on, say, saveSet } from './core.js';
import { act } from './together-keys.js';
import { stamp } from './together-bits.js';
import { readTill } from './talk.js';
import { chat, chatBtn, chatRead } from './together-chat.js';
import { toMe, words } from './together-write.js';
import { activity } from './together-past.js';
import { closeSide, face, iconBtn, plural, redraw, side, sideOpen, sideTools } from './ui.js';

let base = null, one = null, only = true, away = null, cache = null; const key = () => 'bell:' + B.id;
function load() { if (base !== null) return; const k = keep.get(key(), null); base = k?.t ?? 0; one = new Set(k?.l || []); if (!k) { base = Date.now() + B.sync.skew - 2000; store(); } } // whoever comes for the first time has missed nothing
const store = () => keep.set(key(), { t: base, l: [...one].slice(-300) });
// Every line: {o, k: 'me' | 'all' | 'answer' | 'any', th: its comment}
function feed() {
  if (cache) return cache; const talks = new Map(), out = []; for (const o of B.sync.view.values()) if (o.t === 'msg') { if (!talks.has(o.th)) talks.set(o.th, []); talks.get(o.th).push(o); }
  for (const o of B.sync.view.values()) { if (!['cmt', 'msg', 'say'].includes(o.t) || o.by === me() || !o.at) continue; const th = o.t === 'cmt' ? o.id : o.th, k = o.mn?.includes(me()) || (!o.mn?.includes(EVERYONE) && toMe(o)) ? 'me' : o.mn?.includes(EVERYONE) ? 'all' : o.t === 'msg' && B.sync.follows(th, talks.get(th)) ? 'answer' : o.t !== 'say' && B.set.allnews ? 'any' : ''; if (k) out.push({ o, k, th }); }
  return (cache = out.sort((a, b) => b.o.at - a.o.at).slice(0, 300));
}
const fresh = (n) => n.o.at > base && !one.has(n.o.id) && !(n.o.t === 'say' ? chatRead() >= n.o.at : readTill(n.th) >= n.o.at || B.sync.view.get(n.th)?.ok);
export const bellBtn = iconBtn('bell', 'News for you', () => bell(bellBtn), 'iconbtn hidesmall'), num = el('span', 'num'); num.hidden = true; bellBtn.append(num);
export const bellCount = () => { if (!B.sync?.me) return 0; load(); return feed().filter(fresh).length; };
function count() { const n = bellCount(); document.documentElement.classList.toggle('news', !!n); num.hidden = !n; num.textContent = n > 99 ? '99+' : n; bellBtn.title = 'News for you' + (n ? `: ${n} new` : ''); bellBtn.setAttribute('aria-label', bellBtn.title); }
const WORD = { say: 'in the chat', cmt: 'in a comment', msg: 'in an answer' }, WHY = { me: 'to you', all: 'to everybody', answer: 'in a comment you follow', any: 'in a comment' };
export function bell(at) {
  only = bellCount() > 0; side('bell', 'News for you', (b) => {
    load(); const all = feed(), l = only ? all.filter(fresh) : all, seg = S.seg([['1', 'Unread'], ['', 'All']], only ? '1' : '', (v) => { only = !!v; redraw('bell'); }, 'Which news'); b.append(seg);
    if (all.some(fresh)) { const m = iconBtn('checkall', 'Mark all as read', () => { base = Math.max(base, ...all.map((n) => n.o.at)); one.clear(); store(); again(); }, 'x'); sideTools(m); } else sideTools();
    if (away) { const r = el('div', 'notice awaybox'); r.append(el('span', '', `While you were away: ${away.text}.`)); if (canEdit() && away.things) r.append(S.btn('See who changed what', 'small', () => { closeSide(); activity(at); })); b.append(r); }
    if (!l.length) b.append(el('p', 'empty', only ? 'Nothing new. Here you find what people write to you with @, and answers in comments you follow.' : 'Nobody has written to you here yet.'));
    for (const n of l) { const r = el('button', 'lrow'), t = el('span', 'lt'); r.type = 'button'; r.dataset.k = n.o.id; t.append(el('b', '', nameOf(n.o.by)), words(n.o.tx, 'cut'), el('small', '', `${n.k === 'me' || n.k === 'all' ? `${WHY[n.k]} ${WORD[n.o.t]}` : WHY[n.k]} · ${stamp(n.o.at)}`)); r.append(face(nameOf(n.o.by), colorOf(n.o.by)), t); if (fresh(n)) { r.classList.add('fresh'); }
      r.onclick = () => { one.add(n.o.id); store(); count(); if (n.o.t === 'say') { closeSide(); chat(chatBtn); } else { if (innerWidth <= 640) closeSide(); say('opencomment', n.th); redraw('bell'); } }; b.append(r); }
    b.append(S.row('All comments, not only mine', S.toggle(!!B.set.allnews, (v) => { B.set.allnews = v; saveSet(); again(); }, 'All comments, not only mine')));
  }, at?.nodeType && at.isConnected && at.offsetParent ? at : null);
}
let soon = 0; const again = () => { cache = null; count(); redraw('bell'); }, later = () => { cache = null; if (!soon) soon = setTimeout(() => { soon = 0; again(); }, 120); };
for (const n of ['change', 'threads', 'read', 'live', 'members']) on(n, () => { if (B.sync?.me) later(); });
// Since the last visit
const who = (l) => (l.length > 2 ? `${nameOf(l[0])}, ${nameOf(l[1])} and ${plural(l.length - 2, 'other')}` : l.map(nameOf).join(' and '));
on('missed', (m) => {
  const bits = []; if (m.n) bits.push(plural(m.n, 'message') + ' for you'); if (m.say) bits.push(plural(m.say, 'new line') + ' in the chat'); if (m.things) bits.push(`${m.people?.length ? who(m.people) : 'Others'} changed ${plural(m.things, 'thing')}`); if (!bits.length || (m.again && !m.n)) return; const text = bits.join(', '); if (!m.again) away = { text, things: m.things }; redraw('bell');
  S.toast((m.again ? 'While the connection was gone: ' : 'Since your last visit: ') + text, { ms: 12_000, button: { text: 'Show', run: () => { if (m.n || !canEdit()) { if (sideOpen() !== 'bell') bell(bellBtn); } else if (m.things) { if (sideOpen() !== 'acts') activity(bellBtn); } else if (sideOpen() !== 'chat') chat(chatBtn); } } });
});
act('bell', { text: 'News for you', icon: 'bell', run: (a) => bell(a) });
