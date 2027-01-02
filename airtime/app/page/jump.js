// Jump to anything (Ctrl K) and the list of keys (?). Both only lead somewhere; nothing here changes anything.
const jmp = { q: '', at: 0, list: [], d: null, box: null, input: null };
const JMP_PARTS = [['overview', 'Overview'], ['growth', 'Growth'], ['viewers', 'Viewers'], ['works', 'What works'], ['voices', 'Voices'], ['sounds', 'Sounds'], ['posts', 'Every post']];
function jmpAll() { // screens first, then their parts, then every video, newest first
  const lead = (t) => () => go(t);
  return [...TABS.map(([k, t]) => ({ t, s: 'Screen', f: lead(k) })), ...JMP_PARTS.map(([k, t]) => ({ t, s: 'Part of Results', f: () => { res.part = k; go('results'); } })),
    { t: 'Replies', s: 'Part of Going on', f: () => { gon.part = 'replies'; go('goingon'); } }, { t: 'Data sources', s: 'Part of System: the files this app reads', f: showSources }, { t: 'Keys', s: 'Everything the keyboard does', f: keysShow },
    ...(S.d ? [...S.d.videos].sort((a, b) => (a.id < b.id ? 1 : -1)).map((v) => ({ t: v.title, s: v.brand + ', ' + (STATUS[v.status] || [words(v.status)])[0], id: v.id, f: () => sheet(v.id) })) : [])];
}
function jmpFind(q) {
  const w = q.toLowerCase().split(/\s+/).filter(Boolean), all = jmpAll().map((x, i) => ({ x, i, t: x.t.toLowerCase(), all: (x.t + ' ' + x.s + ' ' + (x.id || '')).toLowerCase() })).filter((o) => w.every((k) => o.all.includes(k)));
  const rank = (o) => (w.length && o.t.startsWith(w[0]) ? 0 : w.length && w.every((k) => o.t.includes(k)) ? 1 : 2);
  return all.sort((a, b) => rank(a) - rank(b) || a.i - b.i).slice(0, 40).map((o) => o.x);
}
function jmpList() {
  const box = jmp.box; jmp.list = jmpFind(jmp.q); jmp.at = Math.max(0, Math.min(jmp.at, jmp.list.length - 1));
  fill(box, jmp.list.length ? jmp.list.map((x, i) => h('button.row' + (i === jmp.at ? '.on' : ''), { id: 'jmp' + i, role: 'option', 'aria-selected': String(i === jmp.at), tabindex: '-1', onclick: () => jmpOpen(i), onmousemove: () => { if (jmp.at !== i) { jmp.at = i; jmpMark(); } } }, x.id ? pic(x.id) : null, h('span.g', null, h('span.t', null, x.t), h('small', null, x.s)))) : h('p.empty', null, 'Nothing matches.'));
  jmpMark();
}
function jmpMark() { [...jmp.box.children].forEach((n, i) => { if (n.tagName !== 'BUTTON') return; n.classList.toggle('on', i === jmp.at); n.setAttribute('aria-selected', String(i === jmp.at)); if (i === jmp.at) n.scrollIntoView({ block: 'nearest' }); }); jmp.input.setAttribute('aria-activedescendant', jmp.list.length ? 'jmp' + jmp.at : ''); }
function jmpOpen(i) { const x = jmp.list[i]; if (!x || !$('jump')) return; jmp.d.close(); x.f(); }
function jumpShow() {
  if ($('jump')) return;
  jmp.q = ''; jmp.at = 0;
  jmp.input = h('input', { type: 'search', placeholder: 'Jump to a screen or a video', 'aria-label': 'Jump to a screen or a video', role: 'combobox', 'aria-expanded': 'true', 'aria-controls': 'jmplist', autocomplete: 'off', spellcheck: 'false', oninput: (e) => { jmp.q = e.target.value; jmp.at = 0; jmpList(); },
    onkeydown: (e) => { if (e.isComposing) return; const d = { ArrowDown: 1, ArrowUp: -1 }[e.key]; if (d) { e.preventDefault(); if (jmp.list.length) { jmp.at = (jmp.at + d + jmp.list.length) % jmp.list.length; jmpMark(); } } else if (e.key === 'Enter' && !e.repeat) { e.preventDefault(); jmpOpen(jmp.at); } } });
  jmp.box = h('div.rows', { id: 'jmplist', role: 'listbox', 'aria-label': 'Results' }); jmpList();
  jmp.d = panel('jump', { quick: true, body: [h('label.search', null, icon('search'), jmp.input), jmp.box] });
  jmp.d.el.setAttribute('aria-label', 'Jump to a screen or a video'); jmp.input.focus({ preventScroll: true });
}
const WATCH = [[', and .', 'One picture back or on'], ['0', 'From the start'], ['M', 'Sound on or off (in the calendar: month)'], ['< and >', 'Slower or faster']];
const KEYS = [['Anywhere', [['Ctrl K', 'Jump to a screen or a video'], ['/', 'Search this screen, also with Ctrl F'], ['Alt Left', 'Back to where you were, also with the mouse\u2019s side button'], ['1 to 7', 'Switch screens, also with Ctrl'], ['F5', 'Refresh: reads the files again'], ['F11', 'Full screen'], ['Ctrl + and \u2212', 'Everything larger or smaller. Ctrl 0: the usual size'], ['Ctrl ,', 'Settings'], ['?', 'Show this list'], ['Esc', 'Close what is open'], ['Right-click', 'On a video: open it, show its file or copy its caption. Also with Shift F10. In text: cut, copy, paste'], ['Drag', 'The picture of an open video you approved: into a folder or an upload page. A copy goes there; nothing is posted by this app']]],
  ['Calendar', [['Left, Right', 'Earlier or later'], ['T', 'Today'], ['M, W, D', 'Month, week or day']]], ['Drafts', [['J or Down', 'The next video in the list'], ['K or Up', 'The one before'], ['Space', 'Play or pause'], ['Left, Right', '5 seconds back or on'], ...WATCH, ['Esc', 'Leave the note box; what you wrote stays']]], ['A video that is open', [['Left, Right', 'The video before or after it'], ['Space', 'Play or pause'], ...WATCH]]];
function keysShow() {
  if ($('keys')) return;
  const d = panel('keys', { title: 'Keys', body: kidsOf([KEYS.map(([t, l]) => [h('h4', null, t), h('dl.facts', null, l.map(([k, x]) => [h('dt', null, h('kbd', null, k)), h('dd', null, x)]))])]) });
  d.el.addEventListener('keydown', (e) => { if (e.key === '?') { e.preventDefault(); e.stopPropagation(); d.close(); } });
}
// the video before or after the open one, by the date in its name; the open one is kept by sheet() (video.js)
function sheetStep(id, n) { const l = S.d.videos.map((v) => v.id).sort(), i = l.indexOf(id); return i < 0 ? null : l[i + n] || null; }
function sheetKey(e) {
  if (e.key === 'ArrowLeft' && e.altKey && !e.ctrlKey && !e.shiftKey && !e.metaKey) { e.preventDefault(); if (!e.repeat) sheetClose(); return; } // back to the list it came from
  if (e.defaultPrevented || e.ctrlKey || e.altKey || e.metaKey || e.repeat || (/^(INPUT|TEXTAREA|SUMMARY)$/.test(e.target.tagName) && e.target.type !== 'range')) return;
  const d = { ArrowLeft: -1, ArrowRight: 1 }[e.key], p = e.currentTarget, v = p.querySelector('video');
  if (d) { const to = sheetStep(p.dataset.id, d); e.preventDefault(); if (to) sheet(to); } else if (watchKey(v, e)) e.preventDefault(); else if (e.key === ' ' && v && e.target.tagName !== 'BUTTON') { e.preventDefault(); if (v.paused) play(v); else v.pause(); }
}
// resting on a cover plays the finished video beside it, always without sound
const pre = { t: 0, box: null, bad: new Set() }; // bad: the files whose preview was already said to fail
function previewOff() { // back into the cover on its last picture; the file is let go when the box is gone
  clearTimeout(pre.t); const box = pre.box, v = box && box.firstChild; if (!box) return;
  pre.box = null; v.onplaying = v.onerror = null; v.pause();
  const end = () => { v.removeAttribute('src'); v.load(); box.remove(); };
  if (box.classList.contains('on')) Suite.outline(box, pre.from, true).then(end); else end();
}
function previewOn(img) {
  const v = S.d && video(img.dataset.vid); if (!v || !v.file || !img.isConnected || Suite.still()) return;
  const el = h('video', { muted: true, loop: true, playsinline: true, disablepictureinpicture: true, preload: 'auto', src: mediaUrl(v.id + '.mp4', v.export_stamp) }); el.muted = true;
  const r = img.getBoundingClientRect(), W = 150, H = 267, box = pre.box = h('div.preview', { 'aria-hidden': 'true', style: `left:${r.right + 10 + W > innerWidth ? Math.max(8, r.left - W - 10) : r.right + 10}px;top:${Math.max(8, Math.min(innerHeight - H - 8, r.top + r.height / 2 - H / 2))}px` }, el);
  pre.from = r; el.onplaying = () => { if (!box.classList.contains('on')) { box.classList.add('on'); Suite.outline(box, r); } }; el.onerror = previewOff; document.body.append(box);
  const file = v.id + v.export_stamp; play(el, () => { if (!pre.bad.has(file)) { pre.bad.add(file); noPlay(); } });
}
document.addEventListener('mouseover', (e) => { const img = e.target.closest && e.target.closest('img.pic[data-vid]'); if (!img) { if (pre.t || pre.box) previewOff(); return; } if (img === pre.img && pre.box) return; previewOff(); pre.img = img; pre.t = setTimeout(previewOn, 260, img); });
for (const n of ['wheel', 'mousedown', 'keydown']) document.addEventListener(n, previewOff, { passive: true, capture: true });
document.documentElement.addEventListener('mouseleave', previewOff);
