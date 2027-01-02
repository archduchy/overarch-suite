/* For people who are new here: a few tips, one at a time, that go away for good, and a short help. */
import { $, B, S, canEdit, el, frames, get, icon, keep, on, say, saveSet } from './core.js';
import { act } from './together-keys.js';
import { iconBtn } from './ui.js';

const touch = () => matchMedia('(pointer:coarse)').matches || innerWidth <= 640;
const TIPS = [ // [words, when it fits]
  [() => (touch() ? 'Two fingers move and zoom the board.' : 'Hold Space and drag to move the board. Ctrl and the wheel zooms.'), () => true],
  [() => (touch() ? 'Tap twice on the board to write a note there.' : 'Press N and click for a note. The key ? shows all keys.'), canEdit],
  [() => 'Tap a face at the top to follow that person over the board.', () => B.sync.peers.size > 0],
  [() => 'Press / to say something right at your mouse. Everybody sees it for a moment.', () => !touch() && B.sync.peers.size > 0],
  [() => 'Frames can be shown one after the other, like slides: the button with the screen at the top.', () => canEdit() && !touch() && frames().length > 1],
  [() => 'Write @ and a name in a comment or the chat, and that person is told.', () => B.sync.members.size > 1],
];
const card = el('div', 'tipcard float'), text = el('span'); card.hidden = true; card.setAttribute('role', 'note'); let at = -1, wait = 0; const seen = () => keep.get('tips', []), off = () => seen() === 'off';
const put = (l) => keep.set('tips', l), done = () => { const l = seen(); if (at >= 0 && l !== 'off') put([...new Set([...l, at])]); at = -1; card.hidden = true; };
const next = S.btn('Next', 'small', () => { done(); show(); if (card.hidden) S.toast('That was it for now. The rest is under More, Help.'); });
card.append(icon('bulb'), text, next, iconBtn('x', 'No more tips', () => { put('off'); done(); S.toast('No more tips. You find them under More, Help.'); }, 'x')); $('#stage').append(card);
function show() { clearTimeout(wait); wait = 0; if (off() || at >= 0 || !B.sync?.me || B.sync.state !== 'live') return; const l = seen(); at = TIPS.findIndex(([, f], i) => !l.includes(i) && f()); if (at < 0) return; text.textContent = TIPS[at][0](); card.hidden = false; }
const plan = () => { if (!wait && at < 0 && !off()) wait = setTimeout(() => { wait = 0; const d = document.documentElement.classList; if (document.hidden || B.editing || B.dragging || S.busy() || d.contains('showing') || d.contains('shownto')) plan(); else show(); }, hints.wait); };
// While a note is written: the key for the next one, until it has been used once. A tip that stood there comes back afterwards
let noting = false; const tell = () => {
  const y = !!B.editing && get(B.editing)?.t === 'note' && !touch() && !off() && !seen().includes('tab'); if (y === noting) return; noting = y; next.hidden = y;
  text.textContent = y ? 'Tab: next note beside it' : at >= 0 ? TIPS[at][0]() : ''; card.hidden = !y && at < 0;
}; on('editing', tell);
on('tabbed', () => { const l = seen(); if (l !== 'off' && !l.includes('tab')) put([...l, 'tab']); tell(); });
export const hints = { wait: 12_000, plan }; // for tests
on('ready', plan); on('peers', () => { if (at < 0 && !wait && !off() && TIPS.some(([, f], i) => !seen().includes(i) && f())) plan(); });

const HELP = [
  ['Get around', ['Hold Space and drag, or drag with the middle button. On a phone: two fingers.', 'Ctrl and the wheel zooms. Shift+1 shows everything.', 'The small map at the bottom right jumps to another place.']],
  ['Make things', ['The bar at the left has all tools. N note, T text, L line, F frame, C comment.', 'Drag a frame round things that belong together.', 'Ctrl+Z takes back only what you did yourself.', 'Ctrl+K finds any action by its name.', 'Right-click the board for “Bring in from Miro”: words from a Miro board become notes.']],
  ['Together', ['Click a face to follow that person. Your own mouse, a press or Esc ends it.', 'Press / to write where your mouse is, K to point at something.', 'Timer, voting and private notes are under More.', 'Write @ and a name to tell somebody. The bell keeps it.']],
  ['Show it', ['The button with the screen shows the frames one after the other. The others come along and can look around.', 'The list of frames sets the order.']],
  ['Saving', ['Everything is saved on the host\u2019s PC while you work.', 'Without a connection you can go on working. It is sent later.', 'Deleted things stay in the bin of this board for up to 90 days.']],
];
const FINGERS = [['Get around', ['Two fingers move and zoom the board.', 'The button at the top right shows everything.']], ['Make things', ['The bar at the bottom has all tools. Push it sideways for more.', 'Tap twice on the board to write a note there.', 'Hold a thing for its menu.']], ['Together', ['Tap a face to follow that person.', 'Timer, voting and private notes are under More.', 'Write @ and a name to tell somebody. The bell under More keeps it.']], ['Show it', ['Under More, “Present the frames” shows them one after the other.', 'The list of frames sets the order.']], HELP[4]];
export function help() {
  const b = el('div', 'helpbody'); for (const [h, l] of touch() ? FINGERS : HELP) { const s = el('section'), u = el('ul'); for (const t of l) u.append(el('li', '', t)); s.append(el('h3', '', h), u); b.append(s); } const r = el('div', 'btns'); r.append(...(touch() ? [] : [S.btn('All keys', 'primary', () => { d.close(); say('keys'); })]), S.btn('Show the tips again', '', () => { put([]); at = -1; d.close(); show(); })); b.append(r);
  const d = S.dialog({ title: 'Help', body: b, wide: true, quick: true });
}
act('help', { group: 'More', text: 'Help', icon: 'bulb', run: help });
