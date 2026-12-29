/* Who may do what on this board: set by the host and the co-hosts, checked by the host program. Here are only the words and switches for it. */
import { B, S, canEdit, el, on } from './core.js';
import { live } from './together-bits.js';

export const boss = () => !!B.sync?.boss, may = (k) => !!B.sync?.me && !!B.sync.may(k), leads = () => canEdit() && may('lead');
const WHO = { all: 'Everybody', edit: 'Who can edit', host: 'Only hosts' };
let shown = null; const draw = () => {
  if (!shown) return; const b = shown.body, R = B.sync.rights, had = b.contains(document.activeElement) ? document.activeElement.getAttribute('aria-label') || document.activeElement.textContent : ''; b.replaceChildren(); const put = (k) => (v) => { if (!live()) S.toast('Not connected right now', { kind: 'warn' }); else B.sync.setMay({ [k]: typeof v === 'boolean' ? (v ? 1 : 0) : v }); };
  const pick = (k, label, list, tip) => S.row(label, S.seg(list.map((v) => [v, WHO[v]]), R[k], put(k), label), tip), flip = (k, label, tip) => S.row(label, S.toggle(!!R[k], put(k), label), tip);
  b.append(el('p', 'tip', 'The host and the co-hosts may always do all of this.'), pick('lead', 'Timer, voting, private notes', ['edit', 'host'], 'Also "Bring everyone to me".'), pick('save', 'Copy and save the board', ['all', 'edit', 'host'], 'This only hides the buttons. Whoever can see the board can still take a picture of the screen.'),
    flip('lock', 'Who can edit may lock things', 'Off: only hosts lock and unlock.'), flip('back', 'Who can edit may bring back deleted things'), flip('priv', 'Anyone who can edit may show private notes', 'Off: only who started them, and the hosts.'), flip('react', 'Reactions'), flip('name', 'Ask people for a name', 'Off: people come in at once and get a name like "Guest Fox".'));
  if (had) [...b.querySelectorAll('button')].find((n) => (n.getAttribute('aria-label') || n.textContent) === had)?.focus({ preventScroll: true });
};
export function rights() { if (!boss()) { S.toast('Only the host and the co-hosts set that'); return; } const d = S.dialog({ title: 'Who may do what', body: el('div', 'setbody rights'), quick: true }); d.body = d.body.firstChild; shown = d; draw(); d.done.then(() => { if (shown === d) shown = null; }); }
on('may', draw); on('role', () => { if (shown && !boss()) shown.close(); });
