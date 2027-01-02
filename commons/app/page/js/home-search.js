/* Searching in the words on all boards. The names are filtered at once in home.js; what the host finds in the texts comes underneath. */
const S = window.Suite, { el, icon } = S, $ = (s) => document.querySelector(s);
const KINDS = { note: 'Note', text: 'Text', shape: 'Shape', frame: 'Frame', line: 'Line', cmt: 'Comment', msg: 'Comment', chat: 'Chat', cell: 'Table', card: 'Card', tab: 'Table', kan: 'Kanban', mind: 'Mind map', link: 'Link', img: 'Picture', pdf: 'PDF' };
let H = null, timer = 0, turn = 0, asked = '', got = null;
// The words looked for are marked; all of it is put in as plain text
export function marked(text, words) { const n = el('span', 'cut'), low = text.toLowerCase(); let i = 0; if (low.length !== text.length) { n.textContent = text; return n; } while (i < text.length) { let p = -1, w = ''; for (const x of words) { const q = low.indexOf(x, i); if (q >= 0 && (p < 0 || q < p)) { p = q; w = x; } } if (p < 0) { n.append(text.slice(i)); break; } if (p > i) n.append(text.slice(i, p)); n.append(el('mark', '', text.slice(p, p + w.length))); i = p + w.length; } return n; }
export function draw() {
  const box = $('#hits'), q = $('#find').value.trim(), words = q.toLowerCase().split(/\s+/).filter(Boolean), there = new Map((H.state()?.boards || []).map((b) => [b.id, b])); const l = q.length > 1 && got?.q === q ? got.boards.filter((b) => b.hits.length && there.has(b.id)) : [];
  const not = q.length > 1 && got?.q === q ? got.unread : []; box.hidden = q.length < 2 || !(l.length || not.length || got?.q !== q || got.bad); if (box.hidden) { box.replaceChildren(); return 0; } if (got?.q !== q) { if (!box.childElementCount) box.append(el('p', 'mute looking', 'Looking on the boards…')); return -1; }
  if (got.bad) { box.replaceChildren(el('h2', '', 'On the boards'), el('p', 'mute', 'The words on the boards could not be searched. ' + got.bad)); return -1; }
  box.replaceChildren(el('h2', '', 'On the boards'), ...l.map((b) => {
    const s = el('section', 'card hit'), h = el('a', 'hb'); h.href = '/b/' + b.id; h.append(icon('sticky'), el('b', 'cut', there.get(b.id).name), el('small', '', b.n === 1 ? '1 place' : b.n + ' places')); s.append(h);
    for (const x of b.hits) { const a = el('a', 'hr'); a.href = `/b/${b.id}#~${x.t === 'cell' || x.t === 'msg' ? x.in || x.id : x.id}`; a.append(el('small', '', KINDS[x.t] || 'Thing'), marked(x.tx, words)); s.append(a); }
    if (b.n > b.hits.length) s.append(el('p', 'mute', `and ${b.n - b.hits.length} more on this board`)); return s;
  }), ...(not.length ? [el('p', 'mute', `Not everything on ${not.length === 1 ? 'this board' : 'these boards'} could be searched, because ${not.length === 1 ? 'its file is' : 'their files are'} damaged or can’t be read: ${not.slice(0, 8).join(', ')}${not.length > 8 ? ` and ${not.length - 8} more` : ''}.`)] : [])); return l.length;
}
export function look() {
  clearTimeout(timer); const q = $('#find').value.trim(); if (q.length < 2) { got = null; asked = ''; turn++; draw(); return; } if (q === asked) return;
  timer = setTimeout(async () => { const mine = ++turn; asked = q; try { const r = await H.ask('search', { q }); if (mine === turn) { got = { q, boards: r.boards, unread: r.unread || [] }; H.draw(); } } catch (e) { if (mine !== turn) return; asked = ''; if (e.why === 'wait' || e.why === 'newer') timer = setTimeout(look, 1200); else { got = { q, boards: [], unread: [], bad: H.say(e) }; H.draw(); } } }, 280); draw();
}
export const start = (home) => { H = home; };
