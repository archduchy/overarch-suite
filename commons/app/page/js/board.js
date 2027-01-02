/* The board page: gets in (with a link, or as the host), joins everything together, shows how the connection is doing.
   The other files know each other only through core.js: `on` and `say`. */
import { Sync } from './sync.js';
import { cleanBoardName, isId } from '../shared/schema.js';
import { $, B, S, boxOf, canEdit, canTalk, changed, el, get, icon, isHost, keep, layers, on, role, say, select, selected, everything } from './core.js';
import { camFor, forgetBad, jumpTo, onlyPics, paint, showBox, stats } from './view.js';
import { finish } from './text.js';
import { drawTools } from './bars.js';
import { lastOverlay, setTool } from './tools.js';
import { GUEST, api, askName, faces, peopleButton } from './people.js';
import { share } from './together-share.js';
import { freshCount, list as talkList, openCount } from './talk.js';
import { iconBtn, plural, sideOpen } from './ui.js';
import { saveBoard } from './clip.js';
import { settings } from './extras.js';
import { ownWork, saveOwn, wipe } from './together-gone.js';
import { boardColor } from './together-colour.js';
import { askOwn, findHome, joined } from './joined.js';
import { AWAY } from './join-words.js';
import { line, wantEdit, watchLine } from './together-line.js';
import { may } from './together-rights.js';
import './together-private.js';
import './together-timer.js';
import './together-vote.js';
import { start as present, stop as endShow } from './together-show.js';
import { smile } from './together-live.js';
import { chatBtn } from './together-chat.js';
import { bellBtn } from './together-bell.js';
import './together-hints.js';
import './together-past.js';
import { firstView, home } from './together-board.js';
import './templates.js';
import './thing-lost.js';
import './kind-kanban.js';
import './kind-table.js';
import './kind-mind.js';

const id = B.id = location.pathname.split('/')[2] || '', state = $('#state'), title = $('#title'), right = $('#right');
const app = $('.wtitle .name').textContent, sess = { get(k) { try { return sessionStorage.getItem(k); } catch (e) { console.error(e); return null; } }, set(k, v) { try { if (v === null) sessionStorage.removeItem(k); else sessionStorage.setItem(k, v); return true; } catch (e) { console.error(e); return false; } } };
window.Look.icons();

// ---- a message over the whole board
function screen(head, text, buttons = [], more) {
  $('#screen')?.remove(); if (!head) return; const s = el('div'), c = el('div', 'card'), b = el('div', 'btns'); s.id = 'screen'; s.setAttribute('role', 'alertdialog'); s.setAttribute('aria-label', head);
  c.append(el('h1', '', head)); if (text) c.append(el('p', '', text)); if (more) c.append(more); if (buttons.length) { b.append(...buttons); c.append(b); } s.append(c); $('#stage').append(s); S.outline(c, c.getBoundingClientRect()); (c.querySelector('input,button.primary,button') || c).focus?.();
}
const back = () => S.btn('Back to my boards', '', () => { location.href = '/'; });
function needLink(head, text, buttons = []) { // a link can be put in by hand
  document.documentElement.classList.add('outside');
  const f = el('form', 'linkrow'), t = el('input'); t.type = 'text'; t.placeholder = 'Link to this board'; t.setAttribute('aria-label', 'Link'); const go = S.btn('Open', 'primary'); go.type = 'submit'; f.append(t, go);
  if (joined) buttons = [...buttons, back()];
  f.onsubmit = (e) => { e.preventDefault(); if (joined) { newLink(t, go); return; } const m = /\/b\/([\w-]+)#([\w-]{8,})/.exec(t.value.trim()); if (!m) { S.toast('That is not a link to a board', { kind: 'warn' }); return; } location.href = `/b/${m[1]}#${m[2]}`; if (m[1] === id) location.reload(); };
  screen(head, text, buttons, f);
}

// Somebody else's board gets a new link: kept by the own host, which looks first whether it is good
async function newLink(t, go) {
  if (!t.value.trim() || go.disabled) return; go.disabled = true; let text = '';
  try { const r = await askOwn('', { link: t.value.trim(), into: id }); if (r.id) { location.reload(); return; } text = 'This link leads to one of your own boards.'; } catch (e) { text = AWAY[e.why] || 'The link could not be saved. Try again.'; } go.disabled = false; S.toast(text, { kind: 'warn', ms: 9000 }); t.focus(); t.select();
}

// ---- how to get in: the link's secret, the host's key from the home page, or who I was here before
let goal = ''; // an object the address points at: #~<id>
function secretFromAddress() {
  const m = /^#([A-Za-z0-9_-]*)(?:~([\w-]+))?$/.exec(location.hash); if (location.hash) history.replaceState(null, '', location.pathname); if (!m) return ''; if (isId(m[2])) goal = m[2]; return m[1];
}
addEventListener('hashchange', () => { const m = /^#([A-Za-z0-9_-]*)(?:~([\w-]+))?$/.exec(location.hash), had = goal, s = secretFromAddress(); if (s) { keep.set('link:' + id, s); sess.set('how:' + id, 'guest'); location.reload(); } else if (m && goal && goal !== had) point(); });
// The question for a name, with what a guest should know first: what the host's PC keeps, who carries the connection, and the licence when the host has its text
async function askWho(door, buttons = []) {
  document.documentElement.classList.add('outside'); const box = el('div'), form = el('div'); box.append(form);
  if (door?.licence) { const p = el('p', 'fine', 'Free app, no warranty. '), a = el('a', '', 'Licence'); a.href = '/licence'; a.target = '_blank'; a.rel = 'noopener'; p.append(a); box.append(p); }
  screen('Join the board', "This board is on the host's own PC. It keeps the name you type, what you do here and when." + (door?.cloud ? ' The connection runs through Cloudflare.' : ''), buttons, box);
  const who = await askName({ ok: 'Join', inside: form }); screen(); document.documentElement.classList.remove('outside'); return who;
}
async function enter() {
  if (!isId(id)) { screen('There is no board here', 'The address is not complete. Ask for the link again.'); return; }
  if (joined) B.own = keep.raw('hostkey') || ''; // also for a page that only says why it ended: a new link is saved with it
  const ended = sess.get('gone:' + id); if (ended) { sess.set('gone:' + id, null); const [pre, why] = ended.split(' '); if (why !== 'pass') { over(pre, why); return; } } // emptied and loaded again just now: only the message is left
  if (joined) { await enterTheirs(); return; } const fresh = secretFromAddress(); if (fresh) { keep.set('link:' + id, fresh); sess.set('how:' + id, 'guest'); }
  const key = keep.raw('hostkey'), link = fresh || keep.get('link:' + id, ''), mine = keep.get('me:' + id, null), guest = sess.get('how:' + id) === 'guest' || !key;
  if (guest && !link) { needLink('You need a link', 'This board can only be opened with a link from its host. Put it in here, or open it from the message you got.'); return; }
  if (guest) {
    let who = keep.get('name', '') ? { name: keep.get('name', ''), color: boardColor() } : null, door;
    if (!who) { door = await Sync.door({ http: location.origin, board: id, token: link }).catch((e) => { console.error(e); }); if (door === null || door?.name === 0) { let name = keep.get('guest:' + id, ''); if (!name) keep.set('guest:' + id, name = GUEST()); who = { name, color: boardColor() }; } } // the board asks for no name, or the link is no good: the host says which
    if (!who) who = await askWho(door);
    start({ token: link, member: mine?.member, secret: mine?.secret, ...who }, 'g/');
  } else { B.key = key; start({ key, name: keep.get('name', '') || 'Host', color: boardColor() }, 'h/'); }
}

async function enterTheirs() { // somebody else's board: the own host goes there, so its key is needed, and nothing else
  secretFromAddress(); if (!B.own) { screen('This page is locked', `Open ${app} on your PC and go to the board from there.`); return; }
  let who = keep.get('name', '') ? { name: keep.get('name', ''), color: boardColor() } : null, door = null;
  try { await findHome(); if (!who) door = await askOwn(`/${id}/door`, {}); } catch (e) { if (['key', 'unjoined'].includes(e.why)) { over('g/', e.why); return; } if (e.why === 'refused') door = { name: 0 }; else if (!AWAY[e.why]) console.error(e); } // the others are said once more when the board is opened
  if (!who && door?.name === 0) { let name = keep.get('guest:' + id, ''); if (!name) keep.set('guest:' + id, name = GUEST()); who = { name, color: boardColor() }; }
  if (!who) who = await askWho(door, [back()]);
  start({ key: B.own, ...who }, 'g/');
}
// Not there yet, and nothing to show: why, and it goes on trying
let told = ''; function notThere(s) {
  if (!joined || !first) return; if (s.state === 'live') { if (told) { told = ''; screen(); } return; } if (s.state !== 'waiting' || told === s.why || !AWAY[s.why] || s.why === 'unread') return; told = s.why; const now = S.btn('Try now', 'primary', () => s.hurry());
  if (s.why === 'offline' || s.why === 'slow') { document.documentElement.classList.add('outside'); screen('This board does not answer', AWAY[s.why], [back(), now]); } else needLink('This board cannot be reached', AWAY[s.why], [now]);
}

// ---- the link to the host
const memory = (pre) => ({ get: (k) => keep.raw(pre + k), set(k, v) { try { localStorage.setItem(pre + k, v); return true; } catch (e) { console.error(e); return false; } }, remove: (k) => keep.drop(pre + k), keys() { const out = []; try { for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); if (k.startsWith(pre)) out.push(k.slice(pre.length)); } } catch (e) { console.error(e); } return out; } });
let first = true, way = '', leaving = false, noStore = !keep.set('test', 1); keep.drop('test');
const WHY = { bad: 'That did not work', view: 'You can only look at this board', locked: 'Something in there is locked', author: 'Only its writer can change that', picture: 'A picture is missing', gone: 'Somebody deleted this in the meantime', full: 'The board is full', disk: 'The host cannot save right now', votes: 'You have no votes left', running: 'Somebody else is doing that already', private: 'Only its writer can change a private note', area: 'That thing is not part of this vote', version: 'That version is not there any more', busy: 'Too much at once. Wait a moment.', may: 'The host has switched that off on this board', who: 'That person is not on this board any more' };
function start(who, pre) {
  way = pre;
  const s = B.sync = new Sync({ live: location.origin.replace(/^http/, 'ws') + (joined ? '/join' : '/live'), http: location.origin, at: joined ? '/api/j/' : '/api/b/', board: id, who, store: noStore ? null : memory(pre) });
  watchLine(s); s.on('secret', (m) => keep.set('me:' + id, m));
  let wiped = ''; s.on('welcome', (m) => { if (m.wiped && wiped !== m.epoch) wiped = '?' + m.epoch; }); s.on('change', (ids) => { if (ids || wiped !== '?' + s.epoch) return; wiped = s.epoch; onlyPics(new Set([...s.view.values()].map((o) => o.src).filter(Boolean))); }); // pictures the host has deleted everywhere don't stay in here either
  s.on('welcome', () => { title.textContent = s.name; document.title = `${s.name} - ${app}`; drawTools(); chrome(); say('welcome'); say('members'); });
  s.on('change', (ids) => { changed(ids); paint(); say('change', ids); pillSoon(); });
  s.on('left', () => S.toast('Some things on this board cannot be shown here. The other side may have a newer version of Commons.', { kind: 'warn', ms: 12_000 }));
  s.on('state', () => { notThere(s); if (s.state === 'live') { changed(null); /* what was asked before the things came is out of date */ document.documentElement.classList.remove('outside'); arrived(); say('live'); } else if (s.state === 'out') out(); pill(); line(); paint(false); });
  s.on('saved', pillSoon); s.on('trouble', pill); s.on('members', () => say('members')); s.on('peers', () => say('peers')); for (const n of ['past', 'fly', 'revived', 'may', 'follow', 'missed']) s.on(n, (v) => say(n === 'follow' ? 'threads' : n, v)); s.on('side', () => say('clock')); s.on('come', (m) => say('come', m));
  s.on('name', () => { title.textContent = s.name; document.title = `${s.name} - ${app}`; });
  s.on('ask', (m) => say('ask', m.m)); let had = ''; s.on('welcome', () => { had = role(); }); s.on('role', () => { drawTools(); chrome(); say('role'); if (had === role()) return; had = role(); S.toast({ edit: 'You can edit now', comment: 'You can comment now, but not change things', view: 'You can only look now' }[role()] || 'Your rights changed'); });
  s.on('refused', ({ why }) => S.toast((WHY[why] || WHY.bad) + (['view', 'votes', 'running', 'area', 'may', 'who'].includes(why) ? '' : '. The change was taken back.'), { kind: 'warn' })); s.on('sorry', ({ why }) => S.toast(WHY[why] || WHY.bad, { kind: 'warn' })); s.on('may', () => { drawTools(); chrome(); });
  s.on('storefull', () => { if (!noStore) { noStore = true; S.toast('This browser has no room to remember changes. Keep the page open until it says "Saved".', { kind: 'warn', ms: 9000 }); } });
  s.on('twotexts', (n) => S.toast('Two people wrote the same text. Both are kept.', { ms: 9000, button: { text: 'Show', run: () => { select([n]); const o = get(n); if (o) showBox(boxOf(o), 160, 1); } } }));
  if (s.damaged) S.toast('Changes this browser had kept for this board were damaged and are lost', { kind: 'error', ms: 9000 });
  lastOverlay(); s.start();
}
const seenAny = (c) => layers().some((i) => { const b = boxOf(get(i)); return b && b.x + b.w / 2 > c.x && b.y + b.h / 2 > c.y && b.x + b.w / 2 < c.x + B.size.w / c.z && b.y + b.h / 2 < c.y + B.size.h / c.z; }); // a phone shows little: never begin where nothing is
function arrived() {
  $('#corner').hidden = false; forgetBad(); if (!first) return; first = false; const cam = keep.get('cam:' + id, null), all = everything();
  if (cam && [cam.x, cam.y, cam.z].every(Number.isFinite) && cam.z > 0 && !(innerWidth <= 640 && layers().length && !seenAny(cam))) jumpTo(cam); else jumpTo(firstView() || (layers().length ? camFor(all, 70, 1) : { x: -B.size.w / 2, y: -B.size.h / 2, z: 1 }));
  if (goal) point(); say('ready'); $('#stage').focus({ preventScroll: true });
}
function point() { const o = get(goal); if (!o) { S.toast('The thing this link points at is not here any more', { kind: 'warn' }); goal = ''; return; } goal = ''; if (o.t === 'cmt' || o.t === 'msg') { say('opencomment', o.t === 'cmt' ? o.id : o.th); return; } select([o.id]); showBox(boxOf(o), 120, 1.2); }

// ---- always to be seen: is my work safe?
let slow = 0, was = '', woke = false;
function pillSoon() { if (B.sync.unsaved) { if (!slow) slow = setTimeout(() => { slow = 0; pill(); }, 400); } else pill(); }
function pill() {
  const s = B.sync, n = s.unsaved, left = n ? plural(n, 'change') + ' not saved' : ''; let text, k = '', tip = '';
  if (s.state === 'out') { text = s.why === 'pass' ? '' : 'Closed'; k = s.why === 'pass' ? '' : 'bad'; } else if (s.state === 'live') { if (s.trouble) { text = 'The host cannot save'; k = 'bad'; tip = 'The host\'s disk is full or not reachable. Changes are kept in this page until it works again.'; } else if (n) { text = 'Saving'; tip = left; } else { text = 'Saved'; tip = 'Everything is on the host\'s disk'; } }
  else if (first) text = s.why === 'busy' ? 'Too many people, waiting' : s.tries > 1 || told ? 'The host does not answer' : 'Opening'; else { text = left ? `Offline · ${left}` : 'Offline, trying again'; k = 'warn'; tip = 'You can go on working. The changes are sent when the host answers again.'; if (s.why === 'busy') text = 'Too many people, waiting'; if (s.why === 'unread') { text = `The host cannot read this board${left ? ` · ${left}` : ''}`; k = 'bad'; tip = 'The file of this board cannot be read on the host\'s PC right now. Changes are kept in this page and sent when it can be read again.'; } }
  state.textContent = text; state.hidden = !text; state.classList.toggle('calmly', text === 'Saved'); state.title = tip; if (k) state.dataset.k = k; else delete state.dataset.k; const now = s.state === 'live' ? 'live' : s.state === 'out' ? 'out' : 'away'; if (now === 'live' && was === 'away' && !first && !woke) S.toast('Connected again', { kind: 'ok' }); if (now === 'live') woke = false; if (!first || now === 'live') was = now;
}
const again = (text = 'Try again') => S.btn(text, 'primary', () => location.reload());
function askPass() {
  document.documentElement.classList.add('outside');
  const f = el('form', 'linkrow'), t = el('input'), go = S.btn('Open', 'primary'), had = !!B.sync.who.pass; go.type = 'submit'; t.type = 'password'; t.autocomplete = 'off'; t.setAttribute('aria-label', 'Password of this board'); t.placeholder = 'Password'; f.append(t, go); f.onsubmit = (e) => { e.preventDefault(); if (!t.value) return; B.sync.who.pass = t.value; screen(); document.documentElement.classList.remove('outside', 'gone'); B.sync.start(); };
  screen('This board has a password', had ? 'That was not the right one. Try again.' : 'The host has set one. Ask them for it.', joined ? [back()] : [], f);
}
function out() {
  const s = B.sync, why = s.why, had = !first || s.view.size > 0; finish(); setTool('select'); document.documentElement.classList.add('outside'); s.keep(); if (why === 'version') { screen('There is a newer version', 'Load the page again to go on.', [again('Load again')]); return; }
  if (had) { wipe(); if (!noStore && sess.set('gone:' + id, way + ' ' + why)) { leaving = true; location.reload(); } } else document.documentElement.classList.add('gone'); ended(why);
}
function over(pre, why) { way = pre; const s = B.sync = new Sync({ live: '', http: location.origin, board: id, who: {}, store: memory(pre) }); s.state = 'out'; s.why = why; if (pre === 'h/') B.key = keep.raw('hostkey') || ''; document.documentElement.classList.add('outside', 'gone'); ended(why); pill(); }
function ended(why) { // what the person reads: why, and what of their own is still here
  if (why === 'pass') { askPass(); return; } const n = ownWork().length, more = n ? [S.btn('Save my unsent work', '', saveOwn)] : [], lost = n ? ` ${plural(n, 'thing')} you made or wrote did not get to the host any more. Save ${n === 1 ? 'it' : 'them'} as a file to keep ${n === 1 ? 'it' : 'them'}.` : '';
  if (why === 'unread') { // nothing is lost yet: the file is there, and what is unsent stays in this browser
    const kept = n ? ` ${plural(n, 'thing')} you made or wrote ${n === 1 ? 'is' : 'are'} not on the host yet and ${n === 1 ? 'stays' : 'stay'} in this browser until the board opens again.` : '';
    if (way === 'h/') screen('The file of this board cannot be read', 'Another program may have it open, or the disk has a problem. Nothing in it was changed. Try again, or open an older version as a new board.' + kept, [...more, S.btn('Older versions', '', () => { location.href = '/#old=' + id; }), again()]);
    else screen('This board cannot be opened right now', 'The host has to look at it. Tell them, or try again later.' + kept, [...more, again()]); return;
  }
  if (joined) { // what only happens on somebody else's board
    const head = { other: 'The two versions do not fit', odd: 'This board cannot be shown', address: 'This address is not opened', unjoined: 'This board is not in your list' }[why]; more.push(back());
    if (head) { screen(head, AWAY[why] + lost, [...more, ...(why === 'other' || why === 'odd' ? [again()] : [])]); return; } if (why === 'key') { screen('This page is locked', `Your key does not fit any more. Open ${app} on your PC and go to the board from there.` + lost, more); return; }
    if (why === 'link') { more.pop(); needLink('This link no longer works', 'Ask the host for a new one and put it in here.' + lost, more); return; }
  }
  if (why === 'removed') screen('You were taken off this board', 'If that was a mistake, ask the host to let you back in.' + lost, [...more, again()]); else if (why === 'board') screen('This board is gone', 'The host has deleted it.' + lost, more);
  else if (way === 'h/') screen('Your key does not fit any more', `Open ${app} on your PC and go to the board from there.` + lost, more); else needLink('This link no longer works', 'Ask the host for a new one and put it in here.' + lost, more);
}

// ---- the bar at the top
const talkBtn = iconBtn('comment', 'Comments', () => talkList(talkBtn), 'iconbtn'), num = el('span', 'num'); talkBtn.append(num);
const badge = el('button', 'badge askrole'); badge.type = 'button'; badge.title = 'Ask the host for the right to edit'; badge.onclick = wantEdit; badge.dataset.k = 'info'; badge.hidden = true; title.after(badge);
const presentBtn = iconBtn('present', 'Present the frames', () => (document.documentElement.classList.contains('showing') ? endShow() : present()), 'iconbtn hidesmall');
function chrome() {
  $('#home').hidden = !B.key && !joined; title.classList.toggle('still', !isHost()); title.title = isHost() ? 'Change the name' : ''; badge.hidden = canEdit(); badge.replaceChildren(canTalk() ? 'Comment only' : 'View only', el('span', 'askword', '· Ask to edit'));
  if (!right.childElementCount) { const f = iconBtn('search', 'Search (Ctrl+F)', () => say('search', f), 'iconbtn hidesmall'), g = iconBtn('gear', 'My settings', () => settings(), 'iconbtn hidesmall'), sh = S.btn('Share', 'primary', () => share()); sh.prepend(icon('share')); sh.classList.add('sharebtn'); sh.title = 'Share'; smile.classList.add('hidesmall'); right.append(f, talkBtn, chatBtn, bellBtn, smile, presentBtn, g, faces, peopleButton, sh); for (const b of [talkBtn, smile, g]) b.classList.add('apart'); for (const [b, t] of [[talkBtn, 'Comments'], [chatBtn, 'Chat'], [presentBtn, 'Present']]) { b.classList.add('worded'); b.querySelector('.ic').after(el('span', 'word', t)); } for (const [b, a] of [[f, 'search'], [peopleButton, 'people'], [talkBtn, 'talklist'], [chatBtn, 'chat'], [bellBtn, 'bell'], [smile, 'reactions'], [presentBtn, 'present'], [g, 'settings']]) b.dataset.act = a; right.hidden = false; } presentBtn.hidden = !canEdit(); counts();
}
function counts() { if (!B.sync?.me) return; const n = freshCount(), all = openCount(); num.hidden = !n; num.textContent = n > 99 ? '99+' : n; talkBtn.title = `Comments: ${all} open${n ? `, ${n} new` : ''}`; talkBtn.setAttribute('aria-label', talkBtn.title); }
on('change', (ids) => { if (!ids || [...ids].some((i) => ['cmt', 'msg', undefined].includes(B.sync.view.get(i)?.t))) counts(); }); on('read', counts);
on('side', () => { const now = sideOpen(); document.documentElement.classList.toggle('sideon', !!now); for (const [n, b] of [['people', peopleButton], ['talk', talkBtn], ['chat', chatBtn], ['bell', bellBtn]]) { b.classList.toggle('on', now === n); b.setAttribute('aria-pressed', String(now === n)); } });
title.onclick = () => {
  if (!isHost()) return; const f = el('form', 'askname'), t = el('input'), go = S.btn('Save', 'primary'), row = el('div', 'btns'); t.type = 'text'; t.maxLength = 80; t.value = B.sync.name; t.setAttribute('aria-label', 'Name of the board'); go.type = 'submit'; row.append(go); f.append(t, row); const d = S.dialog({ title: 'Name of the board', body: f, quick: true }); t.focus(); t.select();
  f.onsubmit = async (e) => { e.preventDefault(); const name = cleanBoardName(t.value); if (!name) { t.focus(); return; } d.close(true); try { await api(`boards/${id}/name`, { name }); } catch { S.toast('The name could not be saved', { kind: 'error' }); } };
};

// ---- leaving and coming back
let camTimer = 0; const keepCam = () => { clearTimeout(camTimer); camTimer = 0; if (!first) keep.set('cam:' + id, B.cam); };
on('cam', () => { if (!camTimer && !first) camTimer = setTimeout(keepCam, 700); });
// The browser may put a left page to sleep instead of ending it. Asleep it must not count as being here: what is unsent goes out, the connection ends, and coming back opens it again.
let asleep = false; addEventListener('pagehide', (e) => { const s = B.sync; if (!s || leaving) return; finish(); keepCam(); s.pump(); s.keep(); if (!e.persisted || !s.wanted) return; asleep = true; if (B.follow) { B.follow = ''; say('follow'); } s.wanted = false; s.lost(); s.stop(); }); // lost() marks what was not answered to be sent again
addEventListener('pageshow', (e) => { if (e.persisted && asleep) { asleep = false; was = ''; woke = true; B.sync.start(); } });
addEventListener('beforeunload', (e) => { if (!B.sync || leaving || B.sync.state === 'out' && !noStore) return; finish(); B.sync.keep(); if (B.sync.unsaved && (B.sync.state !== 'live' || noStore) && !leaveAnyway) { e.preventDefault(); if (window.pywebview) stay(); } });
// The app's own window has no question of the engine's for this: the page stays and says why
let leaveAnyway = false, stayed = 0; function stay() { if (Date.now() - stayed < 3000) return; stayed = Date.now(); setTimeout(() => S.toast(noStore ? 'The last changes have not reached the host yet, and there is no room to keep them here' : 'The last changes have not reached the host yet. They are kept here and go out when this board is open again.', { kind: 'warn', ms: 12_000, button: { text: 'Leave anyway', run: () => { leaveAnyway = true; location.href = '/'; } } })); }
addEventListener('online', () => B.sync?.hurry()); document.addEventListener('visibilitychange', () => { if (!document.hidden) { B.sync?.hurry(); paint(); } });
window.beforeClose = async () => { if (!B.sync) return; finish(); keepCam(); B.sync.keep(); const end = Date.now() + 2500; while (B.sync.unsaved && B.sync.state === 'live' && Date.now() < end) await new Promise((f) => setTimeout(f, 50)); };

window.board = { get objects() { return B.sync ? [...B.sync.view.values()] : []; }, get cam() { return B.cam; }, get sync() { return B.sync; }, get selection() { return selected().map((o) => o.id); }, stats, B, select, showBox, jumpTo, home }; // for tests and for looking around in the console
enter();
// The line around the board shows that the keyboard is on it: only when it was reached with Tab
const stage = $('#stage'); addEventListener('keydown', (e) => { if (e.key !== 'Tab') stage.classList.remove('bykey'); }, true); addEventListener('keyup', (e) => { if (e.key === 'Tab') stage.classList.toggle('bykey', document.activeElement === stage); }, true); stage.addEventListener('blur', () => stage.classList.remove('bykey'));
