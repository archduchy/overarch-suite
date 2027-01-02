// One video: player, captions, checks, history, posts. Used by the Drafts screen and by the sheet other screens open.
const mediaUrl = (name, v) => `media://${INFO.host}/${encodeURIComponent(name)}?v=${encodeURIComponent(v)}`;

const coverSay = (box) => { const b = box.parentNode.querySelector('.coverbtn'); if (b) b.textContent = box.querySelector('img') ? 'Show the video' : 'Show the cover'; };
function player(v) {
  const box = h('div.player', { 'data-vid': v.id, 'data-stay': `player ${v.id} ${v.export_stamp} ${v.cover}` });
  if (!v.file) {
    if (v.cover) box.append(h('img', { src: mediaUrl(v.id + '_cover.jpg', v.cover), alt: 'Cover' }));
    else box.append(h('div.none', null, 'There is no finished video file yet.'));
    return h('div', null, box);
  }
  // always starts without sound; only the button below turns it on
  const el = h('video', { muted: true, preload: 'metadata', playsinline: true, disablepictureinpicture: true, tabindex: '-1', 'data-rate': (v.file.rate || PICTURE), src: mediaUrl(v.id + '.mp4', v.export_stamp), poster: v.cover ? mediaUrl(v.id + '_cover.jpg', v.cover) : null });
  el.muted = true;
  const t = (s) => (isFinite(s) ? Math.floor(s / 60) + ':' + String(Math.floor(s % 60)).padStart(2, '0') : '–');
  const go = h('button.iconbtn', { 'aria-label': 'Play' }, icon('play', true)), mute = h('button.iconbtn', { 'aria-label': 'Turn the sound on', title: 'Turn the sound on' }, icon('mute'));
  const seek = h('input', { type: 'range', min: 0, max: 1, step: 'any', value: 0, 'aria-label': 'Position' }), time = h('span.time', null, '0:00');
  const rate = h('span.time.rate', { 'aria-live': 'polite', title: 'Speed: < slower, > faster', hidden: true });
  const show = () => { const p = el.duration ? el.currentTime / el.duration : 0; if (el.duration) seek.max = el.duration; if (!seek.matches(':active')) seek.value = el.currentTime; seek.style.setProperty('--p', (el.duration ? seek.value / el.duration : p) * 100 + '%'); seek.setAttribute('aria-valuetext', t(el.currentTime) + ' of ' + t(el.duration)); time.textContent = t(el.currentTime) + ' / ' + t(el.duration); };
  const flip = () => { if (el.paused) play(el); else el.pause(); };
  go.onclick = flip; el.onclick = () => { if (el.dataset.held) delete el.dataset.held; else flip(); }; // the press that began a drag is no click
  mute.onclick = (e) => { if (!e.isTrusted && !INFO.test) return; el.muted = !el.muted; };
  el.onvolumechange = () => { const x = el.muted ? 'Turn the sound on' : 'Turn the sound off'; mute.replaceChildren(icon(el.muted ? 'mute' : 'sound')); mute.title = x; mute.setAttribute('aria-label', x); };
  el.onplay = el.onpause = () => { go.replaceChildren(icon(el.paused ? 'play' : 'pause', true)); go.setAttribute('aria-label', el.paused ? 'Play' : 'Pause'); };
  el.ontimeupdate = el.onloadedmetadata = show;
  el.onratechange = () => { rate.hidden = el.playbackRate === 1; rate.textContent = el.playbackRate + '\u00d7'; };
  el.onended = () => { S.watched[v.id + v.export_stamp] = true; };
  seek.oninput = () => { if (el.duration) el.currentTime = +seek.value; show(); };
  seek.onkeydown = (e) => { const s = { ArrowLeft: -1, ArrowDown: -1, ArrowRight: 1, ArrowUp: 1, PageDown: -5, PageUp: 5 }[e.key]; if (s && el.duration) { e.preventDefault(); e.stopPropagation(); el.currentTime = Math.max(0, Math.min(el.duration, el.currentTime + s)); show(); } };
  el.onerror = () => { box.replaceChildren(h('div.none', null, 'This video can\u2019t be played here. "Show the file" opens its folder.')); };
  box.append(el); dragOut(el, v); el.onpointerdown = () => { delete el.dataset.held; };
  return h('div', null, box, h('div.pbar', { 'data-stay': 'bar' + box.dataset.stay }, go, seek, time, rate, mute),
    h('div.acts', null, h('button.btn.small', { onclick: () => showFile(v) }, 'Show the file'), dragButton(v),
      v.cover ? h('button.btn.small.coverbtn', { onclick: (e) => { const at = e.target.closest('.acts').parentNode.querySelector('.player'), on = at.querySelector('img'), film = at.querySelector('video'); if (on) on.remove(); else { if (film) film.pause(); at.append(h('img', { src: mediaUrl(v.id + '_cover.jpg', v.cover), alt: 'Cover' })); } coverSay(at); } }, 'Show the cover') : null));
}

// Dragging the finished video into a folder or an upload page. Python looks up the approval anew at every drag and hands over a copy;
// what the page thinks only decides how the button looks
const dragNo = (v) => (v.never_post ? `The brand ${v.brand} is never posted, so its videos stay here.` : !approvedNow(v) ? 'Only a video you approved can be dragged out, and only while its file is still the same.' : '');
const DRAG_HOW = 'Hold the mouse button down on this and drag it into a folder or an upload page. A copy goes there. This app posts nothing.';
function dragOut(n, v) {
  n.draggable = true;
  n.addEventListener('dragstart', async (e) => {
    e.preventDefault(); n.dataset.held = '1'; previewOff(); tipOff();
    const slow = setTimeout(() => Suite.toast('Looking up your approval. Keep the button down\u2026', { ms: 1500 }), 700);
    const r = await Suite.callLong('win_dragout', [v.id]); clearTimeout(slow);
    if (r && (r.ok || r.why === 'busy')) return;
    if (r && r.why !== 'gone') { Suite.toast('You let go before the file was ready. Keep the button down until it hangs on the pointer.', { kind: 'warn' }); return; }
    const a = await call('drag_why', v.id); Suite.toast((a && a.why) || 'This video can\u2019t be dragged out.', { kind: 'warn' });
  });
}
function dragButton(v) {
  const no = dragNo(v), b = h('button.btn.small.dragout', { 'aria-disabled': no ? 'true' : null, title: no || DRAG_HOW, onclick: () => Suite.toast(no || DRAG_HOW, no ? { kind: 'warn' } : {}) }, 'Drag it out');
  dragOut(b, v); if (!no) b.onmouseenter = () => call('drag_look', v.id); return b; // looked up before he presses, so the drag can start at once
}

async function showFile(v) { const r = await call('show_file', v.id); if (!r || !r.ok) Suite.toast('The file isn\u2019t there.', { kind: 'error' }); }
// The watching keys, for the player in Drafts and in the video's sheet; a held key counts once. True: the key was one of them
const SPEEDS = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 1.75, 2], PICTURE = 30; // pictures a second, when the file doesn't name its own
function watchKey(v, e) {
  const k = e.key.toLowerCase();
  if (!v || !/^([m0,.<>]|arrow(left|right))$/.test(k)) return false;
  if (e.repeat) return true;
  if (k === 'm') { if (e.isTrusted || INFO.test) v.muted = !v.muted; return true; } // sound: only from a real press
  if (k === '<' || k === '>') { v.playbackRate = SPEEDS[Math.max(0, Math.min(SPEEDS.length - 1, SPEEDS.indexOf(v.playbackRate) + (k === '<' ? -1 : 1)))]; return true; }
  if (!v.duration) return true; // not loaded yet: there is nowhere to go
  const go = (t) => { v.currentTime = Math.max(0, Math.min(v.duration, t)); };
  if (k === '0') go(0); else if (k[0] === 'a') go(v.currentTime + (k === 'arrowleft' ? -5 : 5));
  else { v.pause(); const rate = +v.dataset.rate || PICTURE, last = Math.ceil(v.duration * rate - 0.01) - 1, n = Math.min(last, Math.floor(v.currentTime * rate + 0.001)) + (k === ',' ? -1 : 1); go(n < 0 ? 0 : (Math.min(last, n) + 0.5) / rate); } // the middle of a picture, so that rounding never shows its neighbour
  return true;
}
// Right-click (or Shift F10) on anything that stands for a video. It leads somewhere or copies; it never decides anything
document.addEventListener('contextmenu', (e) => {
  const n = e.target.closest && e.target.closest('#view [data-vid]'), v = n && S.d && video(n.dataset.vid);
  if (!v || Suite.busy()) return;
  e.preventDefault(); previewOff(); tipOff();
  const r = n.getBoundingClientRect(), text = v.captions && v.captions.tiktok && v.captions.tiktok.caption;
  Suite.menu(e.button === 2 ? { x: e.clientX, y: e.clientY } : { x: r.left + 12, y: Math.max(8, Math.min(innerHeight - 8, r.bottom, r.top + 32)) }, [
    { text: 'Open', run: () => sheet(v.id) }, { text: 'Show the file', disabled: v.file ? null : 'There is no finished file yet', run: () => showFile(v) },
    { text: 'Copy the TikTok caption', disabled: text ? null : 'No caption is stored', run: () => { if (!copyPlain(text)) Suite.toast('Copying did not work here. Open the video and copy it there.', { kind: 'warn' }); } }], { label: v.title });
});

const MARK = { pass: ['check', 'k-ok', 'Passed'], not_applicable: ['minus', 'k-na', 'Not needed'], fail: ['x', 'k-bad', 'Failed'], unverified: ['help', 'k-warn', 'Open'] };
function checks(v) {
  if (!v.checks.length) return h('p.empty', null, 'No check results are stored for this video.');
  const n = (...s) => v.checks.filter((c) => s.includes(c.status)).length;
  const row = (c) => { const [m, k, t] = MARK[c.status] || ['help', 'k-warn', String(c.status)]; return h('li', null, h('span.' + k, { role: 'img', 'aria-label': t, title: t }, icon(m)), h('span', { title: c.id }, checkName(c.id)), h('span.copyable', null, c.evidence)); };
  const open = v.checks.filter((c) => !['pass', 'not_applicable'].includes(c.status)), fine = v.checks.filter((c) => !open.includes(c));
  return h('div', null, h('p.count', { style: 'margin:0 0 4px' }, `${n('pass', 'not_applicable')} passed, ${n('unverified')} open, ${n('fail')} failed`),
    open.length ? h('ul.checks', null, open.map(row)) : null,
    fine.length ? more(`Show the ${fine.length} that passed`, h('ul.checks', null, fine.map(row))) : null);
}
function captions(v) {
  if (!v.captions) return h('p.empty', null, 'No complete caption is stored' + (v.captions_problem ? ': ' + v.captions_problem : '.'));
  const c = v.captions;
  const cap = (name, text) => { const t = h('span', null, text); return h('div.cap.copyable', null, h('div.caphd', null, h('b', null, name), text ? copyButton(t, 'Copy', `Copy the ${name}${/^You/.test(name) ? '' : ' caption'}`) : null), t); };
  return h('div', null, cap('TikTok', c.tiktok && c.tiktok.caption), more('YouTube and Instagram',
    cap('YouTube title', c.youtube && c.youtube.title), cap('YouTube description', c.youtube && c.youtube.description), cap('Instagram', c.instagram && c.instagram.caption)));
}
// the steps of making it, for one that isn't finished
const stepsOf = (v) => ((v.stages || []).length && v.status === 'production' ? [h('h4', null, 'How far it is'), h('ul.steps', null, v.stages.map((s) => h('li', { k: s.done ? 'ok' : null }, s.done ? icon('check') : null, s.name, h('span.sr', null, s.done ? ': done' : ': not yet'))))] : null);
const DECIDED = { approve: 'Approved', changes: 'Changes asked', reject: 'Rejected', reset: 'Decision taken back' };
function history(v) {
  if (!v.history || !v.history.length) return null;
  return [h('h4', null, 'Your decisions so far'), [...v.history].reverse().map((e) => h('p.copyable', { style: 'margin:4px 0' }, h('b', null, DECIDED[e.decision] || e.decision), ' ', h('span.mute', null, when(e.at) + (e.artifact_stamp !== v.export_stamp ? ', an earlier file' : '')), e.note ? h('div.mute', null, e.note) : null))];
}
const MUSIC_DECIDED = { approve: 'Music approved', changes: 'Asked for another sound', reject: 'No music for this one' };
const MUSIC_WHY = { meme: 'a trending meme, because nothing fitted', skibidi: 'a Skibidi Toilet track, because nothing fitted', trending: 'the most trending sound, though it is off the theme', reference: 'from the reference pages' };
function musicUpload(v, p, x) { // where the version with music stands on one platform
  const s = (x || {}).state, at = x && x.at ? ' ' + when(x.at) : '';
  return s === 'posted' ? ['Posted' + at, 'ok'] : s === 'scheduled' ? ['Planned' + at, 'info'] : s === 'needs_app' ? [p === 'tiktok' ? 'Its song isn\u2019t among TikTok Studio\u2019s sounds: it needs a new one' : 'Has to be posted in the phone app, which is the only place to pick a sound', 'warn']
    : ['Waiting for the next upload' + (S.d.mode && S.d.mode.paused ? ', once the work goes on' : ''), ''];
}
function musicNote(v) { // to read only: a version with music is approved where its sound can be heard
  if (!v.music) return null;
  const m = v.music, all = Object.entries(m.sounds || {}).filter(([, x]) => x.title), missing = Object.entries(m.missing || {}), up = m.uploads || {}, d = m.decision && m.decision.decision !== 'reset' ? m.decision : null, open = m.status !== 'posted';
  const about = (x) => [x.rank == null ? null : `number ${num(x.rank)} there when picked${x.rising ? ', rising' : ''}`, x.score == null ? null : `fit score ${num(x.score * 100)}`, x.business_ok ? 'in the business library' : null, x.fallback ? 'chosen as ' + (MUSIC_WHY[x.fallback] || words(x.fallback)) : null, (x.ref_pages || []).length ? 'used by ' + x.ref_pages.map((r) => (typeof r === 'string' ? r : r.name || r.page || '')).filter(Boolean).join(', ') : null].filter(Boolean).join(', ');
  const redo = (p) => { const r = (m.redo || {})[p]; return r && r.title ? h('small', null, `New sound for it: ${r.title}${r.artist ? ' by ' + r.artist : ''}, ${{ waiting: 'waiting for your OK', approved: 'approved', changes: 'sent back', rejected: 'turned down' }[r.state] || words(r.state).toLowerCase()}`) : null; };
  const shown = all.length && (['approved', 'posted'].includes(m.status) || Object.values(up).some((x) => x && x.state !== 'none'));
  const vol = m.volume_pct == null ? null : m.volume_pct;
  return [h('h4', null, 'Version with music'), h('p.sysline', { style: 'margin:0' }, badge(m.status), m.picked_at ? h('span.count', null, 'Sounds picked ' + when(m.picked_at)) : null),
    all.length ? h('div.rows', { style: 'margin-top:8px' }, all.map(([p, x]) => { const [t, k] = musicUpload(v, p, up[p]);
      return h('div.row', null, h('span.g', null, h('span.t.copyable', null, `${PNAME[p] || p}: ${x.title}${x.artist ? ' by ' + x.artist : ''}`), about(x) ? h('small', null, about(x)) : null, x.why ? h('small', null, 'Why this one: ' + x.why) : null, redo(p), shown ? h('small.k-' + (k === 'ok' ? 'ok' : k === 'warn' ? 'warn' : 'na'), null, t) : null),
        up[p] && up[p].state === 'posted' ? openButton(v.id, p) : null); })) : null,
    m.problem && !all.length ? h('div.notice', { k: 'warn' }, 'No sound to suggest: ' + m.problem) : null,
    !m.problem && !all.length && missing.length ? h('div.notice', { k: 'warn' }, h('b', null, 'No sound found for any platform'), h('ul', null, missing.map(([p, x]) => h('li', null, `${PNAME[p] || p}: ${x}`)))) : null,
    all.length && missing.length ? h('p.note', null, `No sound for ${missing.map(([p, x]) => `${PNAME[p] || p} (${x})`).join(', ')}: it goes out without music there.`) : null,
    d ? h('p.note', null, h('b', null, MUSIC_DECIDED[d.decision] || words(d.decision)), ` ${when(d.at)}${d.volume_pct ? `, the added sound at ${num(d.volume_pct)}%` : ''}.${m.status === 'rereview' ? ' The video or the sound has changed since, so it needs a new listen.' : ''}`) : null,
    open ? h('p.note', null, 'It needs its own approval. That is done in the content dashboard, where its sound can be heard.') : null,
    m.blockers.length && m.status === 'blocked' ? h('div.notice', { k: 'warn' }, h('b', null, 'What stops it'), stops(m.blockers), m.fixing ? CHECKS_AGAIN() : null) : null,
    m.status === 'approved' && m.gate && m.gate.ok === false ? h('div.notice', { k: 'warn' }, h('b', null, 'Approved, but it still can\u2019t be posted'), stops(m.gate.reasons || [])) : null,
    all.length ? more('How it is uploaded', h('ul.note', null, h('li', null, `The file exports/${v.id}.mp4 goes up as it is. It holds only our voice and effects.`), all.map(([p, x]) => h('li', null, `${PNAME[p] || p}: the sound \u201c${x.title}\u201d${x.artist ? ' by ' + x.artist : ''} is added in the app, the original at 100%${vol == null ? '' : ` and the added one at ${num(vol)}%`}.`)), h('li', null, 'Sounds can only be picked by hand: for TikTok in the browser, for Instagram and YouTube in their phone apps.'))) : null];
}
// the project repeats checks by itself after some changes (videos[].fixing)
const CHECKS_AGAIN = () => 'Its checks are marked to run again by themselves' + (S.d.mode && S.d.mode.paused ? ', but not while the work is paused.' : '.');
const DAYS_SET = 'Days are set by the content system, not here.';
function postsOf(v) {
  const ps = S.M.posts.filter((p) => p.vid === v.id), rows = S.d.schedule.filter((r) => r.video_id === v.id);
  if (!rows.length) return null;
  return [h('h4', null, 'Posts'), h('div.rows', null, rows.map((r) => {
    const p = ps.find((x) => x.platform === r.platform), l = p && last(p, 'views');
    return h('div.row', null, h('span.g', null, h('span.t', null, PNAME[r.platform] || r.platform), h('small', null, (r.state === 'posted' ? 'Posted ' : words((POST[r.state] || [r.state])[0]) + ', ') + when(r.at) + (r.version === 'music' ? ', with music' : '')), r.why ? h('small', null, r.why) : null),
      h('span', { style: 'text-align:right' }, l ? [h('b', null, num(l.v)), ' views', h('small', null, 'read ' + shortDay(l.t))] : h('small', null, 'no figures stored')),
      r.url ? openButton(v.id, r.platform) : null);
  })), rows.some((r) => r.state !== 'posted') ? h('p.note', null, DAYS_SET) : null, curve(ps)];
}
const last = (p, k) => { for (let i = p.rs.length - 1; i >= 0; i--) { const v = k === 'pct' ? N.value(p, p.rs[i], 'pct') : p.rs[i].m[k]; if (v != null) return { v, t: p.rs[i].t }; } return null; };
function curve(ps) { // views over time, one small picture per platform: same height scale, so they compare
  const all = ps.map((p) => ({ p, pts: p.rs.filter((r) => r.m.views != null).map((r) => [r.t, r.m.views]) })).filter((x) => x.pts.length > 1);
  if (!all.length) return null;
  const top = Math.max(1, ...all.flatMap((x) => x.pts.map((q) => q[1]))), W = 260, H = 90;
  return [h('h4', null, 'Views over time'), h('div', { style: 'display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:16px' }, all.map(({ p, pts }) => {
    const a = pts[0][0], b = pts[pts.length - 1][0], x = (t) => 4 + ((t - a) / (b - a || 1)) * (W - 8), y = (v) => H - 4 - (v / top) * (H - 14);
    const near = (e) => { const r = s.getBoundingClientRect(), t = a + ((e.clientX - r.left) / r.width) * (b - a); const q = pts.reduce((m, z) => (Math.abs(z[0] - t) < Math.abs(m[0] - t) ? z : m)); tipOn(e, num(q[1]) + ' views', 'read ' + when(q[0])); };
    const s = svg('svg', { viewBox: `0 0 ${W} ${H}`, class: 'bars', style: 'height:auto', role: 'img', 'aria-label': `${PNAME[p.platform]}: ${num(pts[pts.length - 1][1])} views on ${shortDay(b)}`, onmousemove: near, onmouseleave: tipOff },
      svg('line', { x1: 0, x2: W, y1: H - 4, y2: H - 4 }), svg('path', { d: 'M' + pts.map(([t, v]) => x(t).toFixed(1) + ',' + y(v).toFixed(1)).join('L') }), svg('circle', { cx: x(b), cy: y(pts[pts.length - 1][1]), r: 4 }));
    return h('div', null, h('b', null, `${PNAME[p.platform]}: ${num(pts[pts.length - 1][1])}`), h('small.mute', { style: 'display:block' }, `${shortDay(a)} to ${shortDay(b)}`), s);
  }))];
}
const factsOf = (v, more = []) => [['Brand', v.brand], v.n == null ? null : ['Number', 'v' + String(v.n).padStart(2, '0')], ['Length', v.duration ? Math.round(v.duration) + ' seconds' : 'unknown'], ['Voice', voiceName(v.voice)], ...more].filter(Boolean);
const fileFacts = (v) => [v.file ? ['File', (v.file.size / 1e6).toFixed(1) + ' MB, made ' + when(v.file.made)] : null, ['Id', v.id]].filter(Boolean);
const factList = (f) => h('dl.facts.copyable', null, f.map(([a, b]) => [h('dt', null, a), h('dd', null, b)]));
// the video other screens open. Going to the one before or after (jump.js) refills the open panel
let shown = null;
const sheetClose = () => { const d = shown; shown = null; if (d) d.close(); };
function sheet(id) {
  const v = video(id);
  if (!v) { Suite.toast('This video\u2019s folder isn\u2019t in the content project any more.', { kind: 'warn' }); return; }
  const toDrafts = () => { sheetClose(); toDraft(v.id); };
  const body = h('div.look', null, player(v), h('div', null, v.promise ? h('p.copyable.first', null, v.promise) : null, factList([...factsOf(v), ...fileFacts(v)]), stepsOf(v), postsOf(v), videoNumbers(v), h('h4', null, 'Captions'), captions(v), v.may.includes('changes') ? h('p.note', null, 'To change one, open the video in Drafts, write it in the note and press Ask for changes.') : null, musicNote(v), h('h4', null, 'Checks'), checks(v), history(v),
    v.status === 'posted' && v.may.length ? h('p.note', null, undecided(v) ? 'It isn\u2019t on every platform yet, and you haven\u2019t decided on the rest. ' : 'Your last decision still counts for ' + openOn(v).join(' and ') + '. ', h('button.link', { onclick: () => { if (!undecided(v)) S.done[v.id] = true; toDrafts(); } }, undecided(v) ? 'Decide in Drafts' : 'Change it in Drafts')) : null));
  if (shown) { stopIn(shown.el); fill(shown.body, body); shown.body.scrollTop = 0; } else {
    const d = shown = panel('sheet', { title: v.title, wide: true, body });
    d.el.addEventListener('keydown', sheetKey); d.veil.addEventListener('mouseup', (e) => { if (e.button === 3) { e.preventDefault(); sheetClose(); } }); d.done.then(() => { if (shown === d) shown = null; });
  }
  const d = shown, head = d.el.querySelector('.chead h3');
  d.el.dataset.id = id; d.el.setAttribute('aria-label', v.title); head.textContent = v.title;
  while (head.nextElementSibling !== head.parentNode.lastElementChild) head.nextElementSibling.remove(); // up to Close
  const step = (n, name, text) => { const to = sheetStep(v.id, n); return h('button.iconbtn', { title: text, 'aria-label': text, disabled: !to, onclick: () => sheet(to) }, icon(name)); };
  head.after(...kidsOf([badge(v.status), step(-1, 'back', 'The video before'), step(1, 'next', 'The video after'), v.status !== 'posted' ? h('button.btn', { onclick: toDrafts }, 'Open in Drafts') : null]));
  d.el.focus({ preventScroll: true }); // not on the player's slider
}
