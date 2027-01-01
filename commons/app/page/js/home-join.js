/* Boards of other people on the start page: joining one with its link, and the list of those joined before. Nobody is asked whether they are
   there until a board is opened. */
import { AWAY } from './join-words.js';
const S = window.Suite, { el, icon, btn } = S, $ = (s) => document.querySelector(s);
let H = null, print = '';
const say = (e) => AWAY[e.why] || H.say(e), open = (id) => { location.href = '/j/' + id; };

// into: the joined board that gets a new link
function dialog(into) {
  const f = el('form', 'joinform'), l = el('label', 'field'), i = el('input'), err = el('p', 'notice'), row = el('div', 'btns'), go = btn(into ? 'Use this link' : 'Join', 'primary'); let d = null, busy = false;
  i.type = 'text'; i.autocomplete = 'off'; i.spellcheck = false; i.placeholder = 'https://…/b/…#…'; i.setAttribute('autofocus', ''); go.type = 'submit'; err.hidden = true; err.dataset.k = 'bad'; err.setAttribute('role', 'alert');
  l.append(el('span', '', 'Link to the board'), i); row.append(btn('Cancel', '', () => d.close()), go);
  f.append(el('p', 'mute', into ? `Paste the new link to “${into.name || 'this board'}”. The board knows you as before.` : 'Paste the link somebody sent you. Their board opens here, and stays in your list.'), l, err, row);
  const no = (text) => { err.textContent = text; err.hidden = false; i.focus(); i.select(); };
  const send = async (more) => { const r = await H.ask('joined', { link: i.value.trim(), ...more }); if (r.id) { d.close(true); if (into) { H.toast('The new link is saved', { kind: 'ok' }); await H.load(); } else open(r.id); } return r; };
  f.onsubmit = async (e) => {
    e.preventDefault(); if (busy) return; if (!i.value.trim()) { i.focus(); return; } busy = true; err.hidden = true; go.textContent = 'Looking…'; go.setAttribute('aria-disabled', 'true');
    try {
      const r = await send(into ? { into: into.id } : {}); if (!d.el.isConnected) return;
      if (r.own) { d.close(true); if (await S.confirm({ title: 'This is your own board', text: 'The link leads to a board on this PC. It is in your list already.', ok: 'Open it' })) location.href = '/b/' + r.own; }
      else if (r.own === '') no('This link leads to this PC, but the board is not here any more.'); else if (r.twin) { const v = await which(r); if (v) await send(v === 'new' ? { anew: true } : { into: r.twin }); }
    } catch (x) { if (!x.why) console.error(x); no(say(x)); } finally { busy = false; go.textContent = into ? 'Use this link' : 'Join'; go.removeAttribute('aria-disabled'); }
  };
  d = S.dialog({ title: into ? 'New link' : 'Join a board', quick: true, body: f }); d.el.classList.add('asks');
}
function which(r) {
  const row = el('div', 'btns'); let d = null; row.append(btn('Cancel', '', () => d.close()), btn('Add as another board', '', () => d.close('new')), btn('Use the new address', 'primary', () => d.close('same')));
  d = S.dialog({ title: `Has “${r.name || 'this board'}” moved?`, quick: true, body: [el('p', 'ask', `You joined it at ${r.was}. This link leads to ${r.at}. If the same person sent it, use the new address: the board knows you as before.`), row] }); d.el.classList.add('asks'); return d.done;
}
const waiting = (id) => { try { return Object.keys(localStorage).some((k) => k.startsWith(`g/q:${id}:`)); } catch (e) { console.error(e); return false; } };
function forget(id) { try { for (const k of Object.keys(localStorage)) if (k.split(':').includes(id)) localStorage.removeItem(k); } catch (e) { console.error(e); } }
async function menu(b, anchor) {
  const v = await S.menu(anchor, [{ text: 'Open', value: 'open', icon: 'sticky' }, { text: 'Copy the link', value: 'copy', icon: 'link' }, { text: 'New link', value: 'new', icon: 'refresh' }, '-', { text: 'Take off the list', value: 'drop', icon: 'x', danger: true }], { label: b.name || 'Joined board' });
  if (v === 'open') open(b.id); if (v === 'new') dialog(b);
  if (v === 'copy') await H.busy(null, async () => { const { link } = await H.ask(`joined/${b.id}/link`), ok = await H.copy(link); H.toast(ok ? 'Link copied' : 'Copying did not work', { kind: ok ? 'ok' : 'warn' }); });
  if (v === 'drop' && await S.confirm({ title: `Take “${b.name || 'this board'}” off your list?`, text: 'The board itself stays as it is. To open it again you need its link.' + (waiting(b.id) ? ' You have changes that have not reached it yet: they are lost then.' : ''), ok: 'Take it off', danger: true })) await H.busy(null, async () => { await H.ask(`joined/${b.id}/remove`, {}); forget(b.id); await H.load(); });
}
function row(b) {
  const r = el('div', 'row'), pic = el('div', 'pic'), txt = el('div', 'txt'), nm = el('a', 'nm', b.name || 'A board'), meta = el('div', 'meta'), m = el('button', 'iconbtn'); r.setAttribute('role', 'listitem'); r.dataset.id = b.id; pic.append(icon('users')); nm.href = '/j/' + b.id; nm.draggable = false; nm.title = nm.textContent;
  H.parts(meta, [b.at, b.opened ? 'Opened ' + H.time(b.opened) : 'Not opened yet']); txt.append(nm, meta); m.type = 'button'; m.title = 'More'; m.setAttribute('aria-label', 'More for ' + nm.textContent); m.append(icon('more')); m.onclick = () => menu(b, m); r.append(pic, txt, m);
  r.addEventListener('contextmenu', (e) => { e.preventDefault(); menu(b, { x: e.clientX, y: e.clientY }); }); return r;
}
export function draw() {
  const l = [...(H.state()?.joined || [])].sort((a, b) => (b.opened || b.added) - (a.opened || a.added)), q = $('#find').value.trim().toLowerCase(), show = q ? l.filter((b) => b.name.toLowerCase().includes(q)) : l, p = JSON.stringify([show, new Date().toDateString()]); if (p === print) return; print = p;
  const box = $('#joined'), had = box.contains(document.activeElement) ? document.activeElement.closest('.row')?.dataset.id : ''; $('#joinedpart').hidden = !show.length; box.replaceChildren(...show.map(row)); if (had) box.querySelector(`[data-id="${had}"] a`)?.focus({ preventScroll: true });
}
export function start(parts) { H = parts; for (const b of document.querySelectorAll('.joinbtn')) b.onclick = () => dialog(); }
