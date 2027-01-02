/* Sharing: the three links with their switches, the password, new links. Only the host's page has the secrets; they are shown nowhere else. */
import { B, S, el, icon, isHost, keep, on, role, toClipboard } from './core.js';
import { ROLE, api, people, peopleButton } from './people.js';
import { joined, theirLink } from './joined.js';
import { LET_IN, LINKS, LOCK_OUT, NEW_LINKS, ONLY_HERE, WHERE, WITH, passWord } from './links.js';
import { can } from './actions.js';
import { savePicture } from './clip.js';
import { rights } from './together-rights.js';
import { field } from './ui.js';

const copyIt = async (text) => { const ok = await toClipboard(text); S.toast(ok ? 'Link copied' : 'Copying did not work. Mark the link and press Ctrl+C.', { kind: ok ? 'ok' : 'warn' }); };
function guest() {
  const tk = joined || B.sync.who.token, b = S.btn('Copy link', 'primary', async () => { let l = ''; try { l = joined ? await theirLink() : `${location.origin}/b/${B.id}#${tk}`; } catch (e) { console.error(e); S.toast('The link could not be read', { kind: 'error' }); return; } copyIt(l); }), row = el('div', 'btns'); row.append(b);
  S.dialog({ title: 'Share', quick: true, body: tk ? [el('p', 'ask', `Whoever has the link you came with gets in with the same rights as that link gives. You: "${ROLE[role()]}". Other links come from the host.`), row] : el('p', 'ask', 'Ask the host for a link to give away.') });
}
let fresh = null, bans = 0; const banned = () => [...(B.sync?.members.values() || [])].filter((m) => m.ban).length; on('members', () => { const n = banned(), more = n > bans; bans = n; if (more && fresh) setTimeout(() => fresh?.(), 250); }); // sending somebody away makes new links
export async function share() {
  if (!isHost() || !B.key) { guest(); return; }
  let L; const body = el('div', 'share'), d = S.dialog({ title: `Share “${B.sync.name}”`, quick: true, body }), put = async (m) => { try { L = { ...L, ...(await (await api(`boards/${B.id}/links`, m)).json()) }; draw(); return true; } catch { S.toast('That did not work. Is the host program still running?', { kind: 'error' }); await fresh?.(); return false; } };
  try { L = await (await api(`boards/${B.id}/links`)).json(); } catch { body.append(el('p', 'notice', 'The links could not be loaded. Is the host program still running?')); return; }
  fresh = async () => { try { L = { ...L, ...(await (await api(`boards/${B.id}/links`)).json()) }; draw(); } catch { body.replaceChildren(el('p', 'notice', 'The links could not be loaded, and the ones you had may not work any more. Is the host program still running?'), S.btn('Try again', '', () => fresh?.())); } }; d.done.then(() => { fresh = null; });
  let at = keep.get('shareat', ''), halfPass = '', changing = false; // what is typed there outlives a new drawing of the panel
  const draw = () => {
    const had = body.contains(document.activeElement) ? document.activeElement.dataset.k : ''; body.replaceChildren(); const places = L.at, use = places.find((p) => p.url === at) || places.find((p) => p.kind === 'internet') || places.find((p) => p.kind === 'own') || places[places.length - 1], shut = new Set(L.shut || []);
    const only = use.kind === 'pc'; if (only) { // said first: a link that is given away now opens nowhere else
      const n = el('div', 'notice asks', ONLY_HERE), row = el('div', 'btns'), b = S.btn(LET_IN, 'primary', () => { location.href = '/#sharing=' + B.id; }); n.dataset.k = 'info'; b.dataset.k = 'let'; row.append(b); if (places.every((p) => p.kind === 'pc')) n.append(row); body.append(n);
    }
    if (places.length > 1) { const s = el('select'); s.setAttribute('aria-label', 'Links for'); for (const p of places) { const o = el('option', '', `${WHERE[p.kind] || p.kind}: ${p.url.replace(/^https?:\/\//, '')}`); o.value = p.url; o.selected = p === use; s.append(o); } s.onchange = () => { at = s.value; keep.set('shareat', at); draw(); }; body.append(field('Links for', s)); }
    body.append(el('h3', 'sect', WITH));
    for (const [k, name, hint] of LINKS) {
      const on = !shut.has(k), r = el('div', 'onelink' + (on ? '' : ' off')), h = el('div', 'lhead'), row = el('div', 'linkrow'), link = el('input', 'copyable'), t = S.toggle(on, (v) => { const n = new Set(shut); if (v) n.delete(k); else n.add(k); put({ shut: [...n] }); }, `Link: ${name.toLowerCase()}`); t.dataset.k = 't' + k; const says = el('div', 'says'); says.append(el('b', '', name), el('small', '', hint)); const c = S.btn('Copy link', k === 'edit' && !only ? 'primary' : '', () => copyIt(link.value)); c.dataset.k = 'c' + k; c.disabled = !on; h.append(says, c, t); r.append(h);
      if (on) { link.type = 'text'; link.readOnly = true; link.value = link.defaultValue = `${use.url}/b/${B.id}#${L.links[k]}`; link.setAttribute('aria-label', `Link: ${name.toLowerCase()}`); link.onfocus = () => link.select(); row.append(link); r.append(row); } else r.append(el('p', 'tip', 'Off. Nobody new gets in with it; people who were here before still do.')); body.append(r);
    }
    const ask = !L.pass || changing, pw = el('form', 'linkrow'), t = el('input'), go = S.btn('Set', ''), turn = (v) => { changing = v; halfPass = ''; draw(); body.querySelector(v ? '[data-k=pw]' : '[data-k=other]')?.focus(); }; t.type = 'password'; t.autocomplete = 'new-password'; t.maxLength = 200; t.placeholder = 'New password'; t.setAttribute('aria-label', 'Password for guests'); t.dataset.k = 'pw'; t.value = halfPass; t.oninput = () => { halfPass = t.value; }; go.type = 'submit'; if (ask) pw.append(t, go, ...(changing ? [S.btn('Cancel', '', () => turn(false))] : [])); else { const other = S.btn('Change', '', () => turn(true)); other.dataset.k = 'other'; pw.append(other, S.btn('Remove', '', async () => { if (await put({ pass: '' })) S.toast('Guests need no password any more', { kind: 'ok' }); })); }
    pw.onsubmit = async (e) => { e.preventDefault(); const v = t.value.trim(); if (!v) { t.focus(); return; } halfPass = ''; changing = false; if (await put({ pass: v })) S.toast('Password set. Guests have to type it now, also those who are here.', { kind: 'ok', ms: 7000 }); };
    const lock = el('div', 'onelink'), word = el('div', 'sayslock'); word.append(el('b', '', 'Password'), el('small', '', passWord(L.pass))); lock.append(word, pw); body.append(lock);
    const more = el('div', 'btns wrap'); more.append(S.btn('Make new links', '', async () => { if (await S.confirm(NEW_LINKS) && await put({})) S.toast('New links are ready', { kind: 'ok' }); }), S.btn('Lock everybody out', '', async () => { if (await S.confirm(LOCK_OUT)) put({ all: true }); }), S.btn('People', '', () => { d.close(); people(peopleButton); }), S.btn('Who may do what', '', () => { d.close(); rights(); })); more.children[2].prepend(icon('users')); more.lastChild.prepend(icon('shield')); body.append(more);
    if (can('savePic')) { const p = el('p', 'tip', 'Or '), k = el('button', 'linkbtn', 'save it as a picture or PDF'); k.type = 'button'; k.dataset.k = 'pic'; k.onclick = () => { d.close(); savePicture(null); }; p.append(k); body.append(p); }
    if (had) body.querySelector(`[data-k="${had}"]`)?.focus();
  }; draw();
}
