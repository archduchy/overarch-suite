/* One picture over the whole window: a press on it switches between "all of it" and its real size, Escape or a press beside it closes. */
import { S, el, on, say } from './core.js';
import { blobOf } from './view.js';
import { may } from './actions.js';

let open = null; const close = () => { if (!open) return; const o = open; open = null; removeEventListener('keydown', key, true); o.box.remove(); URL.revokeObjectURL(o.url); (o.back?.isConnected ? o.back : document.querySelector('#stage')).focus({ preventScroll: true }); };
const key = (e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopImmediatePropagation(); close(); } else if (e.key !== 'Tab' && e.key !== 'Enter' && e.key !== ' ' && !/^Arrow/.test(e.key)) e.stopImmediatePropagation(); };
on('large', async (o) => {
  if (!o || o.t !== 'img') return; let b; try { b = await blobOf(o.src); } catch { S.toast('The picture could not be loaded', { kind: 'warn' }); return; } close();
  const box = el('div', 'large'), row = el('div', 'largebar float'), i = el('img'), hold = el('div', 'largeroom'), url = URL.createObjectURL(b), done = S.btn('Close', 'primary small', close); i.src = url; i.alt = o.tx || 'Picture'; box.setAttribute('role', 'dialog'); box.setAttribute('aria-modal', 'true'); box.setAttribute('aria-label', o.tx || 'Picture'); hold.tabIndex = 0;
  row.append(el('span', 'largename', o.tx || 'Picture')); if (may('save')) row.append(S.btn('Save', 'small', () => say('saveimg', o))); row.append(done); hold.append(i); box.append(hold, row); box.onclick = (e) => { if (e.target === i) { box.classList.toggle('real'); if (box.classList.contains('real')) { hold.scrollLeft = (hold.scrollWidth - hold.clientWidth) / 2; hold.scrollTop = (hold.scrollHeight - hold.clientHeight) / 2; } } else if (e.target === hold) close(); };
  for (const t of ['pointerdown', 'wheel', 'contextmenu']) box.addEventListener(t, (e) => e.stopPropagation()); open = { box, url, back: document.activeElement }; document.body.append(box); addEventListener('keydown', key, true); done.focus({ preventScroll: true });
});
