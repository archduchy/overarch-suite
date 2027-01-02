const on = (...s) => (v) => s.includes(v.status);
const GROUPS = [['Just decided', (v) => v.status === 'posted' && S.done[v.id]], ['Partly posted, not decided', (v) => v.status === 'posted' && !S.done[v.id]], ['Waiting for your OK', on('ready', 'rereview')], ['Can\u2019t be approved yet', on('blocked')], ['Approved, not posted', on('approved')], ['Sent back or rejected', on('changes', 'rejected')], ['Being made', on('production')]];
const isOn = (v) => PLATS.filter((p) => (v.posted_on || []).includes(p)).map((p) => PNAME[p]), openOn = (v) => (v.standing ? v.standing.left : PLATS.filter((p) => !(v.posted_on || []).includes(p))).map((p) => PNAME[p]);
const waiting = () => S.d.videos.filter((v) => ['ready', 'rereview'].includes(v.status));
const undecided = (v) => !v.decision || v.decision.decision === 'reset';
const approvedNow = (v) => v.decision && v.decision.decision === 'approve' && v.decision.artifact_stamp === v.export_stamp;
const free = (v) => (v.standing && !approvedNow(v) ? v.standing.left.filter((p) => v.standing.now[p] === 'plain' && !v.standing.failed.includes(p)).map((p) => PNAME[p]) : []); // goes out there without his OK

// ---- moving through the list, and approving all of it one question at a time
const dr = { list: [], run: null }; // list: what the screen shows, in its order; run: "approve all" under way
const canOk = (v) => ['ready', 'rereview'].includes(v.status) && v.may.includes('approve');
function draftStep(n) {
  const i = dr.list.findIndex((v) => v.id === S.pick), to = dr.list[i + n];
  if (i < 0 || !to || dr.run) return;
  const f = document.activeElement, inList = f && f.closest && f.closest('.queue');
  S.pick = to.id; draw(); draftShow(inList);
}
function draftShow(focus) { // a new video starts at its top
  const row = document.querySelector('.queue .row.on');
  $('scroller').scrollTop = 0;
  if (!row) return; // the narrow window has its one line on top
  if (focus) row.focus({ preventScroll: true });
  row.scrollIntoView({ block: 'nearest' });
}
// true: the key was for this screen
function draftKey(e) {
  if (e.shiftKey && !/^[<>]$/.test(e.key)) return false;
  const n = { ArrowDown: 1, j: 1, J: 1, ArrowUp: -1, k: -1, K: -1 }[e.key], v = document.querySelector('.drafts video');
  if (n && dr.list.length) { draftStep(n); return true; }
  if (watchKey(v, e)) return true;
  if (e.key !== ' ' || !v || e.repeat || /^(BUTTON|SUMMARY|A)$/.test((e.target || {}).tagName)) return false;
  if (v.paused) play(v); else v.pause();
  return true;
}
// the next one that waits for his OK: further down the list first, then from the top
function draftNext(id) {
  const i = dr.list.findIndex((v) => v.id === id), l = [...dr.list.slice(i + 1), ...dr.list.slice(0, Math.max(i, 0))].filter(canOk);
  return l.length ? l[0].id : null;
}
// "Approve all" only saves him the way from one video to the next. Each video gets the same question as with its own button, with its own
// click, and is saved before the next one is asked about. Anything but a saved approval ends it, and so does a video that has changed.
async function approveAll() {
  if (dr.run || asking || Suite.busy()) return;
  const l = dr.list.filter(canOk).map((v) => ({ id: v.id, title: v.title, mark: v.mark }));
  if (!l.length) return;
  const run = dr.run = { n: 0, of: l.length, stop: false };
  let done = 0, why = '', unclear = false;
  try {
    for (const x of l) {
      const v = S.d.videos.find((y) => y.id === x.id);
      if (run.stop || S.tab !== 'drafts' || Suite.busy()) { why = 'You stopped it.'; break; }
      if (!v || v.mark !== x.mark || !canOk(v)) { why = `${x.title} has changed since you started.`; break; }
      run.n++; S.pick = v.id; draw(); draftShow();
      const r = await ask(v, 'approve', { value: '' }, `Video ${run.n} of ${run.of}. Cancel stops here; what you approved before stays approved.`);
      if (r.end !== 'saved') { unclear = r.saved !== 'no'; why = r.end === 'cancelled' ? 'You cancelled.' : `It stopped at ${v.title}: ${r.saved === 'yes' ? 'your approval was saved, but not everything went well' : unclear ? 'it isn\u2019t certain that your approval was saved' : 'nothing was saved for it'}. See its own message.`; break; }
      done++;
      if (done < l.length) await r.read;
    }
  } finally { dr.run = null; }
  Suite.toast(done === l.length ? `All ${num(done)} approved, one by one.` : `${why} ${num(done)} of ${num(l.length)} approved${unclear ? ' before it, and the ones after it were not touched' : ', the rest was not touched'}.`, { kind: done === l.length ? 'ok' : 'warn', ms: 9000 });
  draw();
}

// a window too narrow for the list beside the video: one line on top instead (app.css has the same width)
const slim = matchMedia('(max-width:980px)');
slim.addEventListener('change', () => { if (S.tab === 'drafts' && S.d) draw(); });
function draftLine(groups, flat, v, every) { // the one before, the whole list as a menu, the next one
  const i = flat.indexOf(v), step = (n, name, text) => h('button.iconbtn', { title: text, 'aria-label': text, disabled: !flat[i + n] || !!dr.run, onclick: () => draftStep(n) }, icon(name));
  const list = () => groups.flatMap(([t, l]) => [{ head: `${t} · ${l.length}` }, ...l.map((x) => ({ text: x.title, on: x === v, title: x.brand, run: () => { if (dr.run) return; S.pick = x.id; draw(); draftShow(); } }))]);
  return h('div.card.dline', { role: 'group', 'aria-label': 'Drafts' }, step(-1, 'back', 'The video before'),
    h('button.btn.dpick', { 'aria-haspopup': 'listbox', 'aria-label': 'Choose a draft', title: v.title, disabled: !!dr.run, onclick: (e) => Suite.menu(e.currentTarget, list(), { label: 'Drafts', list: true }) }, h('span.t', null, v.title), h('span.count', null, `${num(i + 1)} of ${num(flat.length)}`), Suite.arrow()),
    step(1, 'next', 'The video after'), every);
}

function draftsView() {
  const others = (S.d.brands_never || []).filter((b) => S.d.videos.some((v) => v.brand === b)).map((b) => [b, b]);
  const list = S.d.videos.filter((v) => (v.status !== 'posted' || S.done[v.id] || (v.may.length && undecided(v))) && inBrand(v.brand) && match(v.title, v.brand, v.id));
  const groups = GROUPS.map(([t, s]) => [t, list.filter(s)]).filter(([, l]) => l.length);
  const flat = groups.flatMap(([, l]) => l), v = flat.find((x) => x.id === S.pick) || flat[0], w = waiting().filter((x) => inBrand(x.brand)), n = w.length, m = w.filter((x) => free(x).length).length;
  const music = S.d.videos.filter((x) => x.music && ['ready', 'rereview'].includes(x.music.status) && inBrand(x.brand));
  const head = title('Drafts', h('span.count', null, n ? `${plural(n, 'video')} waiting for your OK` + (m ? (n === 1 ? ', but it can go out without it' : `, but ${m === n ? 'they' : m + ' of them'} can go out without it`) : '') : 'Nothing is waiting for your OK'), h('div.ctrls', null, brandPills(others)));
  dr.list = flat;
  if (!v) return [head, h('div.card', null, h('p.empty', null, S.q ? 'Nothing matches.' : S.d.videos.length ? 'No drafts here: every video that matches has been posted.' : failed('videos') ? lookUp('No videos could be read.') : 'No videos yet.'), S.q || failed('videos') ? null : h('p.note', null, 'New videos come from the content system by themselves.'))];
  S.pick = v.id;
  const oks = flat.filter(canOk).length, all = waiting().filter(canOk).length;
  const every = dr.run ? h('div.every', null, h('button.btn.small', { id: 'approveall', onclick: () => { dr.run.stop = true; } }, `Stop approving (${dr.run.n} of ${dr.run.of})`))
    : oks > 1 ? h('div.every', null, h('button.btn.small', { id: 'approveall', onclick: approveAll }, `Approve all ${num(oks)}`), h('p.note', null, 'Asks about each video on its own.' + (all > oks ? ` ${num(all - oks)} more ${all - oks === 1 ? 'waits' : 'wait'} but ${all - oks === 1 ? 'is' : 'are'} not shown here.` : ''))) : null;
  const withMusic = music.length ? [h('h4', null, 'With music · ' + music.length), h('p.note', { style: 'margin:0 8px' }, music.map((x) => x.title).join(', ') + ': the version with music waits for your OK in the content dashboard.')] : null;
  if (slim.matches) return [head, draftLine(groups, flat, v, every), h('div.drafts', null, draftCard(v)), withMusic ? h('div.card', null, withMusic) : null];
  const queue = h('aside.card.queue', { 'aria-label': 'Drafts' }, every, groups.map(([t, l]) => [h('h4', null, `${t} · ${l.length}`), h('div.rows', null, l.map((x) => h('button.row' + (x === v ? '.on' : ''), { 'data-vid': x.id, 'aria-pressed': String(x === v), onclick: () => { if (dr.run) return; S.pick = x.id; draw(); } }, pic(x.id), h('span.g', null, h('span.t', null, x.title), h('small', null, `${x.brand} · ` + (isOn(x).length ? 'already on ' + isOn(x).join(' and ') : dayName(x.date + 'T12:00')))))))]),
    withMusic);
  return [head, h('div.drafts', null, queue, draftCard(v))];
}
function draftCard(v) {
  const f = v.features || {}, box = [], old = v.decision && v.export_stamp && v.decision.artifact_stamp !== v.export_stamp && v.decision.decision !== 'reset';
  if (v.never_post) box.push(h('div.notice', { k: 'info' }, `The brand ${v.brand} is never posted. You can ask for changes or reject, but there is nothing to approve.`));
  if (v.status === 'rereview') box.push(h('div.notice', { k: 'info' }, `The file has changed since your last decision (${(DECIDED[v.decision.decision] || '').toLowerCase()}, ${when(v.decision.at)}). That decision doesn\u2019t count for the new file.`));
  else if (old) box.push(h('div.notice', { k: 'info' }, 'The file has changed since your last decision.'));
  if (isOn(v).length) box.unshift(h('div.notice', { k: 'warn' }, `Already posted on ${isOn(v).join(' and ')}. ` + (v.status === 'posted' ? '' : 'The file was made again after that. ') + (openOn(v).length ? `What you decide here is about ${openOn(v).join(' and ')} only.` : '')));
  if ((v.on_way || []).length) box.push(h('div.notice', { k: 'warn' }, h('b', null, 'On its way already'), h('ul', null, v.on_way.map((x) => h('li', null, x))), v.standing.on_way.every((x) => x[1] === 'running') ? 'What you decide here may come too late for that. Look on the platform afterwards.' : 'What you decide here doesn\u2019t stop that. Remove it on the platform itself.'));
  if (v.standing && v.standing.failed.length) box.push(h('div.notice', { k: 'info' }, `The upload to ${v.standing.failed.map((p) => PNAME[p]).join(' and ')} failed. The video isn\u2019t there, and it isn\u2019t tried again by itself.`));
  const why = v.blockers.filter((b) => !(v.never_post && b === v.never_post));
  if (why.length && v.status !== 'production') box.push(h('div.notice', { k: 'warn' }, h('b', null, 'What stops it'), stops(why), v.fixing ? CHECKS_AGAIN() : null));
  if (v.gate && v.gate.ok === false && v.gate.reasons) box.push(h('div.notice', { k: 'warn' }, h('b', null, 'Approved, but it still can\u2019t be posted'), stops(v.gate.reasons)));
  if (v.status === 'production') box.push(h('div.notice', { k: 'plain' }, 'Still being made. Done so far: ' + (v.stages.filter((s) => s.done).map((s) => s.name.toLowerCase()).join(', ') || 'nothing yet') + '.'));
  if (free(v).length) box.push(h('div.notice', { k: 'info' }, `It passes every check, so it can go to ${free(v).join(' and ')} without your OK${S.d.mode && S.d.mode.paused ? ' once content work starts again' : ''}. Only asking for changes or rejecting stops it.`));
  return h('article.card', null, h('div.chead', null, h('h3', null, v.title), badge(v.status), h('div.ctrls', null, h('button.btn.small', { title: 'Everything about this video', onclick: () => sheet(v.id) }, 'Details'))),
    h('div.look', null, player(v), h('div', null, box, decideBox(v), v.promise ? h('p.copyable.promise', null, v.promise) : null, factList(factsOf(v, v.test_variable ? [['Testing', words(v.test_variable)]] : [])), more('More about the file', factList([...fileFacts(v), ...(f.engine ? [['Engine', words(f.engine)]] : [])])),
      h('h4', null, 'Captions'), captions(v), v.may.includes('changes') ? h('p.note', null, 'To change one, write it in the note and press Ask for changes.') : null, h('h4', null, 'Checks'), checks(v), musicNote(v), history(v), (v.engagement || []).length ? [h('h4', null, 'Quality scores'), vnGate(v)] : null)));
}
const LABEL = { approve: 'Approve', changes: 'Ask for changes', reject: 'Reject', reset: 'Take back my decision' };
// A typed note lives in S.notes until it is saved. Python hears whether there is one, so that closing asks (closeAsk in app.js), and keeps
// each one in a file, so that it outlives a sign-out or a crash. S.kept: those a start found there and nobody has touched yet. They stay in
// the file whatever happens, so closing doesn't ask about them; the line at the top offers them (keptBar).
let noteTold = false, leave = false;
const unsaved = () => Object.entries(S.notes).some(([i, t]) => t && t.trim() && !S.kept.has(i));
function noteTell(on) { if (on !== noteTold) { noteTold = on; call('app_unsaved', on); } }
function noteKeep(id, text) { leave = false; S.kept.delete(id); if (text) S.notes[id] = text; else delete S.notes[id]; noteTell(unsaved()); noteWrite(id); keptBar(); }
const toWrite = new Set(), noteSaid = new Set(); let writing = false; // noteSaid: what was said about failed writes since the last one that worked
async function noteWrite(id) { // one at a time, and always what the note says by then: fast typing writes less often, never something old
  toWrite.add(id); if (writing) return;
  writing = true;
  for (const i of toWrite) {
    toWrite.delete(i);
    const text = S.notes[i] || '', r = await call('app_note', i, text);
    if (r && r.ok) { noteSaid.clear(); continue; }
    const say = text.trim() ? 'Your note could not be kept for the next start. Save it before you close.' : 'The saved note could not be taken out of the list of unsaved notes; it may be offered again at the next start.';
    if (!noteSaid.has(say)) { noteSaid.add(say); Suite.toast(say, { kind: 'error' }); }
  }
  writing = false;
}
function keptBar() {
  const l = [...S.kept].filter((i) => S.notes[i]), n = $('kept'); n.hidden = !l.length || !S.d; if (n.hidden) return;
  fill(n, l.length === 1 ? ['Your note about ', h('b', null, titleOf(l[0])), ' was never saved. '] : `${num(l.length)} of your notes were never saved. `, h('button.link', { onclick: keptShow }, l.length === 1 ? 'Show it' : 'Show them'));
}
function keptShow() {
  if (Suite.busy()) return;
  const d = panel('keptnotes', { title: 'Never saved', quick: true });
  const off = (id, box) => { box.remove(); if (!d.body.querySelector('.cap')) d.close(); };
  d.body.append(h('p.count', null, 'You typed this, and the app ended before you saved it. Nothing was decided with it.'), ...[...S.kept].filter((i) => S.notes[i]).map((id) => {
    const v = video(id), can = v && (v.may || []).length, t = h('span', null, S.notes[id]);
    const box = h('div.cap.copyable', null, h('b', null, titleOf(id)), t, can ? null : h('p.note', null, 'Nothing can be decided about this video any more. You can still copy the text.'),
      h('div.acts', null, can ? h('button.btn.small.primary', { onclick: () => { S.kept.delete(id); noteTell(unsaved()); keptBar(); d.close(); if (v.status === 'posted' && !undecided(v)) S.done[id] = true; toDraft(id); const n = document.querySelector('.decide textarea'); if (n) n.focus(); } }, 'Go on with it') : null,
        copyButton(t, 'Copy'), h('button.btn.small', { onclick: () => { noteKeep(id, ''); off(id, box); if (S.tab === 'drafts') draw(); } }, 'Throw it away')));
    return box;
  }));
}
function decideBox(v) {
  const o = v.may;
  if (!o.length && v.status === 'posted') return null;
  if (!o.length) return v.status === 'production' ? null : h('div.decide', null, h('p.empty', null, S.d.can_decide ? v.file ? v.cannot || 'Nothing can be decided here right now.' : 'Nothing can be decided here: this video has no readable file.' : 'Decisions are off: the approval files or rules of the content project could not be read.'));
  const note = h('textarea', { maxlength: 2000, spellcheck: 'true', placeholder: 'What should change? Needed for changes and reject.', 'aria-label': 'Note', 'data-stay': 'note ' + v.id, oninput: (e) => noteKeep(v.id, e.target.value) });
  note.value = S.notes[v.id] || '';
  return h('div.decide', null, note, v.cannot ? h('p.note', null, v.cannot) : null, h('div.acts', null, o.map((d) => h('button.btn' + (d === 'approve' ? '.primary' : ''), { 'data-act': d, onclick: (e) => ask(v, d, e.target.closest('.decide').querySelector('textarea')) }, LABEL[d] + (d === 'approve' ? (v.music ? ' the version without music' : '') + (isOn(v).length ? ' for ' + openOn(v).join(' and ') : '') : '')))));
}
let asking = false;
async function ask(v, decision, note, line) {
  if (asking || $('ask')) return { end: 'no', saved: 'no' };
  if (['changes', 'reject'].includes(decision) && !note.value.trim()) { note.focus(); Suite.toast('Write a note first, so it is clear what is wrong.', { kind: 'error' }); return { end: 'no', saved: 'no' }; }
  asking = true;
  const q = await call('decide_ask', v.id, decision, note.value.slice(0, 2000), v.mark);
  asking = false;
  if (!q || !q.ok) { if (q && q.old) { draw(); load(); } Suite.toast((q && q.why) || 'That didn\u2019t work. Nothing was saved.', { kind: 'error' }); return { end: 'no', saved: 'no' }; }
  let sent = false, tell; const ended = new Promise((r) => { tell = r; });
  const leave = () => d.leave(), no = h('button.btn', { onclick: leave }, 'Cancel'), x = h('button.btn', { onclick: leave }, 'Close'); // the same answer twice
  const yes = h('button.btn' + (decision === 'reject' ? '.danger' : '.primary'), { id: 'askyes', disabled: true, onclick: async (e) => {
    if (sent || e.detail > 1 || (!e.isTrusted && !INFO.test)) return; // the second half of a double click is no answer
    sent = true; yes.disabled = no.disabled = x.disabled = true; yes.textContent = 'Saving\u2026';
    const r = await call('decide_do', q.token);
    if (r && r.early) { sent = yes.disabled = no.disabled = x.disabled = false; yes.textContent = q.go; return; }
    d.close();
    if (r && r.saved === 'yes') S.done[v.id] = true;
    if (r && r.ok && decision === 'approve' && !line) { const to = draftNext(v.id); if (to && S.tab === 'drafts' && S.pick === v.id) { S.pick = to; draw(); draftShow(); } }
    if (r && r.ok) { if (decision !== 'approve') noteKeep(v.id, ''); Suite.toast(`${DECIDED[decision]}: ${q.title}`, { kind: 'ok' }); }
    else Suite.toast((r && r.why) || 'It isn\u2019t certain that this was saved. Look at the video\u2019s history.', { kind: 'error', ms: 600000, button: { text: 'Close', run() {} } }); // stays until it is read
    tell({ end: r && r.ok ? 'saved' : 'no', saved: (r && r.saved) || 'unsure', read: load() });
  } }, q.go);
  // no title for the kit: its own Close button could not be held back while the answer is being saved, this one is
  const d = panel('ask', { quick: true, mayClose: () => !sent, body: kidsOf([h('div.chead', null, h('h3', null, q.head), x), line ? h('p.count', null, line) : null, h('div.t', null, q.title), h('dl.facts', null, q.facts.map(([a, b]) => [h('dt', null, a), h('dd', null, b)])),
    q.note ? h('div.cap', null, h('b', null, 'Your note'), q.note) : null, q.text.map((x, i) => h(i ? 'p.mute' : 'p', null, x)),
    decision === 'approve' && !S.watched[v.id + v.export_stamp] ? h('div.notice', { k: 'warn' }, 'You haven\u2019t watched this file to the end here since opening the app.') : null]) });
  d.el.setAttribute('aria-label', q.head); d.el.append(h('div.btns', null, no, yes));
  d.veil.addEventListener('mousedown', (e) => { if (e.target === d.veil) { e.preventDefault(); e.stopImmediatePropagation(); } }, true);
  d.done.then(() => { yes.disabled = true; yes.removeAttribute('id'); if (!sent) { call('decide_cancel'); tell({ end: 'cancelled', saved: 'no' }); } });
  no.focus();
  setTimeout(() => { if (!sent && d.el.id) yes.disabled = false; }, 1200); // it can open under the pointer: time to see it first
  return ended;
}
