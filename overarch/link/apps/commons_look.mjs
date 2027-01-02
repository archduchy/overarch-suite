// Reads one Commons board with Commons' own code: where everything lies, what a drawn circle, arrow or cross points at, and what
// has to be drawn for a picture of it. It also builds a new board as an import file. One JSON answer; commons.py makes the text.
// Never prints a share link, a member, a voter or the text of a private note; never opens host.json; writes to no board that exists.
import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { answer, asked, cut } from '../cuts.mjs';

const root = path.resolve(process.argv[2]), data = path.join(root, 'data');
const load = (f) => import(pathToFileURL(path.join(root, f)).href);
let raw = ''; for await (const c of process.stdin) raw += c;
const ask = JSON.parse(raw); asked(ask);
const M = await load('app/page/shared/schema.js'), G = await load('app/page/js/geo.js'), I = await load('app/page/js/thing-ink.js'), K = await load('app/page/js/thing-look.js');
const { Boards } = await load('host/boards.mjs'), P = await load('host/pictures.mjs');
const one = (s, n = 400) => { s = String(s ?? '').replace(/\s+/g, ' ').trim(); return s.length > n ? `${s.slice(0, n - 1)}…` : s; };
class No extends Error {}
const gone = (v, what) => (e) => { if (e?.code !== 'ENOENT') console.error(`${what}: ${e?.code || e?.name || 'failed'}`); return v; };
const HOST = 'the-host', r0 = Math.round;

// ---- a board as it is on the disk now
async function open(id) {
  const boards = new Boards(data);
  if (!M.isId(id) || !await boards.has(id)) throw new No('There is no such board. `boards` lists them.');
  const door = await boards.door(id), { Store } = await load('host/store.mjs'), dir = path.join(data, 'boards', id);
  const store = new Store(dir), { state, lines } = await store.load(true).catch((e) => { if (!e.unread) throw e; console.error(e.stack); throw new No('A file of this board is there but can’t be read right now. Try again in a moment.'); });
  const names = state ? [] : await fs.readdir(dir), hurt = store.notes.length > 0 || (!names.includes('log-0.txt') && names.some((f) => /^log-[1-9]/.test(f))); // no whole copy and no edits from the start on: the beginning is missing
  const objs = new Map((state?.objs || []).map((o) => [o.id, o]));
  for (const l of lines || []) for (const step of l.ops || []) M.apply(objs, step);
  const seats = door ? Object.keys(door.members || {}).filter((m) => m !== HOST).length : null;
  const at = new Map(), nodes = [...objs.values()].filter((o) => o.t === 'node'); // where mind maps and kanban cards lie is worked out, not saved
  if (nodes.length) for (const [k, p] of (await load('app/page/js/mind.js')).arrange(nodes)) at.set(k, { x: p.x, y: p.y });
  for (const k of objs.values()) if (k.t === 'kan' && k.cl.length) {
    const w = (k.w - 24) / k.cl.length;
    k.cl.forEach((c, i) => { let y = k.y + 104; for (const o of [...objs.values()].filter((o) => o.t === 'card' && o.f === k.id && (o.col === c.i || (!i && !k.cl.some((q) => q.i === o.col)))).sort((a, b) => (a.no || 0) - (b.no || 0))) { at.set(o.id, { x: k.x + 12 + i * w + 8, y, w: w - 16 }); y += o.h + 10; } });
  }
  for (const [id2, p] of at) objs.set(id2, { ...objs.get(id2), ...p });
  const pics = new Map();
  for (const f of await fs.readdir(path.join(dir, 'pics')).catch(gone([], 'pics'))) { const m = /^([0-9a-f]{64})\.(png|jpg|webp)$/.exec(f); if (m) pics.set(m[1], { file: path.join(dir, 'pics', f), ext: m[2] }); }
  return { name: cut(door?.name || 'Damaged board', 120), others: seats, objs, pics, broken: hurt };
}
async function sizeOf(p) { // of a picture, from its first bytes
  if (!p || p.w) return p;
  const fh = await fs.open(p.file, 'r');
  try { const b = Buffer.alloc(256 * 1024), { bytesRead } = await fh.read(b, 0, b.length, 0), l = P.look(b.subarray(0, bytesRead)); if (l) { p.w = l.w; p.h = l.h; } } finally { await fh.close(); }
  return p;
}

// ---- words for places
const CALLED = { note: 'note', text: 'text', shape: 'shape', line: 'line', pen: 'drawing', img: 'picture', frame: 'frame', emo: 'emoji', card: 'card', kan: 'kanban', tab: 'table', node: 'mind map part', cmt: 'comment' };
const nice = (s, n = 60) => { s = cut(s, n); return s ? `“${s}”` : ''; };
const nameOf = (o) => (o.t === 'note' && o.pv ? `private note ${o.id}` : [o.t === 'shape' ? `${o.k} shape` : CALLED[o.t] || o.t, nice(o.tx) || o.id].join(' '));
const inner = (u, v) => { const a = u < 0.36 ? 'left' : u > 0.64 ? 'right' : '', b = v < 0.36 ? 'upper' : v > 0.64 ? 'lower' : ''; return a && b ? `${b} ${a}` : b ? `${b} middle` : a ? `middle ${a}` : 'middle'; };
const clip = (v) => Math.max(0, Math.min(1, v));
function partOf(o, b) { // where in o the box b lies: words and shares of its width and height
  const q = [[b.x, b.y], [b.x + b.w, b.y], [b.x, b.y + b.h], [b.x + b.w, b.y + b.h]].map(([x, y]) => G.local(o, x, y)), u = q.map((p) => (p[0] - o.x) / o.w), v = q.map((p) => (p[1] - o.y) / o.h);
  const s = [Math.min(...u), Math.min(...v), Math.max(...u), Math.max(...v)].map(clip), whole = s[2] - s[0] > 0.85 && s[3] - s[1] > 0.85;
  return { words: whole ? 'nearly all' : inner((s[0] + s[2]) / 2, (s[1] + s[3]) / 2), share: s.map((n) => r0(n * 100)) };
}
const gapOf = (a, b) => Math.hypot(Math.max(0, a.x - b.x - b.w, b.x - a.x - a.w), Math.max(0, a.y - b.y - b.h, b.y - a.y - a.h));
const areaOf = (b) => b.w * b.h, common = (a, b) => Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));

const dense = (p) => { const out = [p[0], p[1]]; for (let i = 2; i < p.length; i += 2) for (let j = 1; j <= 8; j++) out.push(p[i - 2] + ((p[i] - p[i - 2]) * j) / 8, p[i - 1] + ((p[i + 1] - p[i - 1]) * j) / 8); return out; }; // Commons keeps a straight stroke as two points, too few for its guess

// ---- what somebody drew by hand, and at what it points
function drawings(list) {
  const pens = list.filter((o) => o.t === 'pen').slice(0, 4000).map((o) => {
    const p = I.pointsOf(o), box = G.union([{ x: Math.min(...p.filter((_, i) => !(i % 2))), y: Math.min(...p.filter((_, i) => i % 2)), w: 0, h: 0 }, { x: Math.max(...p.filter((_, i) => !(i % 2))), y: Math.max(...p.filter((_, i) => i % 2)), w: 0, h: 0 }]);
    const big = Math.hypot(box.w, box.h) || 1, g = I.guess(p.length < 24 ? dense(p) : p, Math.max(1, 30 / big));
    return { ids: [o.id], o, p, box, big, g, c: o.c, kind: g ? (g.t === 'line' ? (g.arrow ? 'arrow' : 'line') : { ellipse: 'circle', rect: 'box' }[g.k] || g.k) : 'scribble', ends: g?.t === 'line' ? [g.x1, g.y1, g.x2, g.y2] : null };
  });
  const gone = new Set(), join = (a, b, kind) => { a.ids.push(...b.ids); a.box = G.union([a.box, b.box]); a.kind = kind; gone.add(b); };
  const lines = pens.filter((d) => d.kind === 'line' && !d.o.hl);
  for (let i = 0; i < lines.length; i++) for (let j = i + 1; j < lines.length && !gone.has(lines[i]); j++) { // a cross: two strokes through each other's middle
    const a = lines[i], b = lines[j]; if (gone.has(b) || a.kind !== 'line' || b.big > a.big * 2.2 || a.big > b.big * 2.2 || !common({ ...a.box, w: a.box.w + 1, h: a.box.h + 1 }, { ...b.box, w: b.box.w + 1, h: b.box.h + 1 })) continue;
    const [ax, ay, bx, by] = a.ends, [cx, cy, dx, dy] = b.ends, n = (bx - ax) * (dy - cy) - (by - ay) * (dx - cx);
    if (Math.abs(n) < 0.5 * a.big * b.big) continue; // too much side by side
    const t = ((cx - ax) * (dy - cy) - (cy - ay) * (dx - cx)) / n, u = ((cx - ax) * (by - ay) - (cy - ay) * (bx - ax)) / n;
    if (t > 0.2 && t < 0.8 && u > 0.2 && u < 0.8) { join(a, b, 'cross'); a.ends = null; }
  }
  for (const l of lines) if (l.kind === 'line' && !gone.has(l)) { // an arrow whose head was drawn as strokes of its own
    for (const e of [2, 0]) {
      const head = pens.filter((s) => s !== l && !gone.has(s) && !s.o.hl && s.big < l.big * 0.5 && s.kind !== 'cross' && Math.hypot(s.box.x + s.box.w / 2 - l.ends[e], s.box.y + s.box.h / 2 - l.ends[e + 1]) < l.big * 0.3 && s.p.some((_, i) => !(i % 2) && Math.hypot(s.p[i] - l.ends[e], s.p[i + 1] - l.ends[e + 1]) < Math.max(12, l.big * 0.12)));
      if (!head.length || head.length > 3) continue;
      if (!e) l.ends = [l.ends[2], l.ends[3], l.ends[0], l.ends[1]];
      for (const s of head) join(l, s, 'arrow');
      break;
    }
  }
  let left = pens.filter((d) => !gone.has(d));
  const loose = left.filter((d) => d.kind === 'scribble' && !d.o.hl).slice(0, 1500), root = loose.map((_, i) => i), find = (i) => (root[i] === i ? i : (root[i] = find(root[i])));
  for (let i = 0; i < loose.length; i++) for (let j = i + 1; j < loose.length; j++) if (loose[i].c === loose[j].c && gapOf(loose[i].box, loose[j].box) < 24) root[find(i)] = find(j); // letters of one word
  loose.forEach((d, i) => { const k = loose[find(i)]; if (k !== d) join(k, d, 'scribble'); });
  left = left.filter((d) => !gone.has(d));
  for (const d of left) if (d.o.hl) d.kind = 'highlighter stroke';
  return left;
}
function pointsAt(list, get) {
  const solid = list.filter((o) => G.isBox(o) && !['pen', 'frame', 'cmt'].includes(o.t) && !(o.t === 'shape' && o.fl === 'none' && !o.tx?.trim())), frames = list.filter((o) => o.t === 'frame'), words = solid.filter((o) => o.tx?.trim() && !o.pv && o.t !== 'img');
  const say = (o, b) => { const p = partOf(o, b); return { id: o.id, name: nameOf(o), part: p.words, share: p.share }; };
  const under = (b, skip) => { // -> {on: it lies on a part of this, holds: these are inside it, near}
    const l = solid.filter((o) => o.id !== skip && G.over(G.around(o), b)), holds = l.filter((o) => { const a = G.around(o); return common(a, b) >= 0.6 * areaOf(a) && areaOf(a) <= areaOf(b) * 1.1; });
    const cx = b.x + b.w / 2, cy = b.y + b.h / 2, on = l.filter((o) => !holds.includes(o) && G.holds({ x: G.around(o).x - 1, y: G.around(o).y - 1, w: G.around(o).w + 2, h: G.around(o).h + 2 }, { x: cx, y: cy, w: 0, h: 0 })).sort((a, c) => areaOf(a) - areaOf(c))[0]
      || (holds.length ? null : l.sort((a, c) => common(G.around(c), b) - common(G.around(a), b))[0]) || (holds.length ? null : frames.filter((f) => f.id !== skip && G.over(f, b)).sort((a, c) => areaOf(a) - areaOf(c))[0]);
    const far = Math.max(160, Math.hypot(b.w, b.h) * 0.6), near = words.filter((o) => o.id !== skip && o !== on && !holds.includes(o)).map((o) => [gapOf(G.around(o), b), o]).filter(([d]) => d <= far).sort((a, c) => a[0] - c[0]).slice(0, 2).map(([d, o]) => ({ id: o.id, name: nameOf(o), gap: r0(d) }));
    return { ...(on ? { on: say(on, b) } : {}), ...(holds.length ? { holds: holds.slice(0, 8).map((o) => ({ id: o.id, name: nameOf(o) })) } : {}), ...(near.length ? { near } : {}) };
  };
  const spot = (x, y, skip) => { // what a tip points at
    const b = { x, y, w: 0, h: 0 }, o = solid.filter((q) => q.id !== skip && gapOf(G.around(q), b) < 40).sort((a, c) => gapOf(G.around(a), b) - gapOf(G.around(c), b) || areaOf(a) - areaOf(c))[0];
    return o ? say(o, b) : null;
  };
  return { under, spot };
}

// ---- the list
async function map() {
  const B = await open(ask.board), every = [...B.objs.values()], get = (id) => B.objs.get(id), rnd = (o) => [r0(o.x), r0(o.y), r0(o.w), r0(o.h), ...(o.rot ? [o.rot] : [])];
  const room = ask.part ? get(ask.part) : null;
  if (ask.part && !(room && G.isBox(room))) throw new No(`This board has no part ${ask.part} with a place of its own. Leave \`part\` out to see all ids.`);
  const inRoom = (b) => !room || G.over(G.around(room), b), where = pointsAt(every, get), items = [], counts = {};
  const put = (k, o, d) => { counts[k] = (counts[k] || 0) + 1; items.push({ kind: k, id: o.id, ...d }); };
  const boxes = every.filter((o) => G.isBox(o) && o.t !== 'pen'), all = G.union(boxes.map(G.around)) || { x: 0, y: 0, w: 1, h: 1 };
  const place = (o) => { const f = o.f && get(o.f), b = G.around(o), h = f && f.t === 'frame' ? f : all, p = partOf(h, b); return { at: rnd(o), place: p.words, ...(f ? { in: nameOf(f) } : {}) }; };
  const col = (c) => (c && c !== 'none' ? c : '');
  for (const o of boxes) {
    if (!inRoom(G.around(o))) continue;
    const d = { ...place(o), text: o.t === 'note' && o.pv ? '' : cut(o.tx, 1000), ...(o.lk ? { locked: true } : {}), ...(o.url ? { link: true } : {}) };
    if (o.t === 'note') put('note', o, { ...d, color: o.c, ...(o.pv ? { private: true } : {}) });
    else if (o.t === 'text') put('text', o, { ...d, color: o.c });
    else if (o.t === 'shape') { const u = where.under(G.around(o), o.id), mark = !o.tx?.trim() && o.fl === 'none'; put('shape', o, { ...d, shape: o.k, color: col(o.fl), border: col(o.st), ...(mark || u.on?.name.startsWith('picture') ? { points: u } : {}) }); }
    else if (o.t === 'img') { const p = await sizeOf(B.pics.get(o.src)); put('picture', o, { ...d, pixels: p?.w ? [p.w, p.h] : null, ...(o.cp?.length ? { crop: o.cp } : {}), ...(o.ms ? { cut: o.ms } : {}) }); }
    else if (o.t === 'frame') put('frame', o, { ...d, color: col(o.fl), holds: every.filter((q) => q.f === o.id).length, ...(o.hd ? { hidden: true } : {}) });
    else if (o.t === 'emo') put('emoji', o, { ...d, points: where.under(G.around(o), o.id) });
    else if (o.t === 'card') { const k = o.f && get(o.f); put('card', o, { ...d, color: o.c, more: cut(o.ds, 500), ...(o.dn ? { done: true } : {}), ...(k?.t === 'kan' ? { column: cut((k.cl.find((c) => c.i === o.col) || k.cl[0])?.tx, 60) } : {}) }); }
    else if (o.t === 'kan') put('kanban', o, { ...d, columns: o.cl.map((c) => cut(c.tx, 60)) });
    else if (o.t === 'tab') put('table', o, { ...d, rows: o.rw.slice(0, 60).map((r) => o.cl.slice(0, 20).map((c) => cut(get(M.cellId(o.id, r.i, c.i))?.tx, 120))) });
    else if (o.t === 'node') put('mind map part', o, { ...d, ...(o.p && get(o.p) ? { below: cut(get(o.p).tx, 60) || o.p } : {}) });
  }
  const end = (l, k, p) => { const o = l[k].o && get(l[k].o); return o ? { id: o.id, name: nameOf(o) } : where.spot(p.x, p.y, l.id); };
  for (const l of every) if (l.t === 'line') {
    const w = G.linePath(l, get), b = G.union([0, 1].map((i) => (i ? w.e : w.a)).map((q) => ({ x: q.x, y: q.y, w: 0, h: 0 })));
    if (inRoom(b)) put('line', l, { from: end(l, 'a', w.a), to: end(l, 'e', w.e), ends: [M.CAPS[l.ha], M.CAPS[l.he]], at: [w.a.x, w.a.y, w.e.x, w.e.y].map(r0), color: l.c, text: cut([l.tx, ...(l.cs || []).map((c) => c.tx)].filter(Boolean).join(' / ')) });
  }
  for (const d of drawings(every)) if (inRoom(d.box)) {
    const [x1, y1, x2, y2] = d.ends || [];
    put('drawing', d.o, { is: d.kind, ids: d.ids.slice(0, 40), strokes: d.ids.length, color: d.c, at: [d.box.x, d.box.y, d.box.w, d.box.h].map(r0), ...(d.kind === 'arrow' ? { from: where.spot(x1, y1), to: where.spot(x2, y2) } : { points: where.under(d.box) }) });
  }
  const answers = (id) => every.filter((m) => m.t === 'msg' && m.th === id).sort((a, b) => (a.at || 0) - (b.at || 0)).map((m) => cut(m.tx, 400));
  for (const c of every) if (c.t === 'cmt') { const o = c.o && get(c.o); if (inRoom({ x: c.x, y: c.y, w: 0, h: 0 })) put('comment', c, { at: [r0(c.x), r0(c.y)], text: cut(c.tx, 800), done: !!c.ok, on: o ? { id: o.id, name: nameOf(o) } : where.spot(c.x, c.y), answers: answers(c.id) }); }
  return { name: B.name, others: B.others, broken: B.broken, size: [all.x, all.y, all.w, all.h].map(r0), counts, items, chat: every.filter((o) => o.t === 'say').length };
}

// ---- what a picture of it needs: outlines, texts and pictures in the order they are drawn
async function draw() {
  const B = await open(ask.board), every = [...B.objs.values()], get = (id) => B.objs.get(id), list = [], left = {}, miss = (k) => { left[k] = (left[k] || 0) + 1; };
  K.setLook(ask.light !== false);
  let R = null;
  if (ask.part) { const o = get(ask.part); if (!o || !(G.isBox(o))) throw new No(`This board has no part ${ask.part} with a place of its own. \`board_map\` gives the ids.`); const b = G.around(o), m = o.t === 'frame' ? 0 : Math.max(b.w, b.h) * 0.06 + 10; R = { x: b.x - m, y: b.y - m, w: b.w + 2 * m, h: b.h + 2 * m }; }
  else if (ask.area) { const [x, y, w, h] = ask.area; R = { x, y, w, h }; }
  else {
    const l = every.filter(G.isBox).map(G.around); for (const o of every) if (o.t === 'line') { const p = G.linePath(o, get).pts; for (let i = 0; i < p.length; i += 2) l.push({ x: p[i], y: p[i + 1], w: 0, h: 0 }); }
    const b = G.union(l); if (!b) throw new No('This board is empty, so there is nothing to draw.');
    const m = Math.max(b.w, b.h) * 0.02 + 10; R = { x: b.x - m, y: b.y - m, w: b.w + 2 * m, h: b.h + 2 * m };
  }
  const ring = (o, w = o.w, h = o.h) => Array.from({ length: 72 }, (_, i) => { const a = (i * Math.PI) / 36; return G.world(o, o.x + o.w / 2 + Math.cos(a) * w / 2, o.y + o.h / 2 + Math.sin(a) * h / 2); }).flat();
  const round = (o, r) => { r = Math.min(r, o.w / 2, o.h / 2); const out = []; for (const [cx, cy, s] of [[o.x + o.w - r, o.y + r, -90], [o.x + o.w - r, o.y + o.h - r, 0], [o.x + r, o.y + o.h - r, 90], [o.x + r, o.y + r, 180]]) for (let i = 0; i <= 8; i++) { const a = ((s + i * 11.25) * Math.PI) / 180; out.push(...G.world(o, cx + r * Math.cos(a), cy + r * Math.sin(a))); } return out; };
  const alpha = (o) => 1 - (o.tr || 0), poly = (pts, fill, line, w, more) => list.push({ k: 'poly', pts, fill, line: line || null, w: w || 0, ...more });
  const words = (o, b, more) => { if (o.tx?.trim()) list.push({ k: 'text', tx: o.tx, box: [b.x, b.y, b.w, b.h], fs: o.fs || 0, al: o.al || 'c', va: o.va || '', b: o.b || 0, i: o.i || 0, rot: o.rot || 0, mid: G.mid(o), color: K.textColor(o), ...more }); };
  const DASH = [0, [3, 2.2], [1, 2]], dash = (o) => (o.da ? DASH[o.da].map((n) => n * Math.max(2, o.sw)) : null);
  const cap = (n, q, d, c, w, fill) => { const s = Math.max(9, w * 4), a = Math.atan2(d[1], d[0]), pt = (l, t) => [q[0] - l * Math.cos(a + t), q[1] - l * Math.sin(a + t)]; if (!n) return; if (n === 1 || n === 4) poly([...q, ...pt(s, 0.42), ...pt(s, -0.42)], n === 1 ? c : fill, c, w); else if (n === 3) list.push({ k: 'way', pts: [...pt(s, 0.5), ...q, ...pt(s, -0.5)], line: c, w }); else if (n === 2 || n === 7) poly(ring({ x: q[0] - s / 3, y: q[1] - s / 3, w: s / 1.5, h: s / 1.5 }), n === 2 ? c : fill, c, w); else { miss('special line ends (drawn as a dot)'); poly(ring({ x: q[0] - s / 4, y: q[1] - s / 4, w: s / 2, h: s / 2 }), c, c, 0); } };
  const seen = (b) => G.over(R, { x: b.x - 1, y: b.y - 1, w: b.w + 2, h: b.h + 2 });
  const order = every.filter((o) => o.t !== 'cell').sort((a, b) => (a.t === 'frame' ? 0 : 1) - (b.t === 'frame' ? 0 : 1) || (a.t === 'frame' ? G.isBox(b) && areaOf(b) - areaOf(a) : 0) || (a.z || 0) - (b.z || 0));
  let pin = 0; const pins = [];
  const put = (o) => {
    if (G.isBox(o) && !seen(G.around(o))) return;
    if (o.t === 'frame') { poly([o.x, o.y, o.x + o.w, o.y, o.x + o.w, o.y + o.h, o.x, o.y + o.h], K.color(o.fl) || K.look.card, K.blend(K.look.ink, K.look.back, 0.25), 1); words({ ...o, tx: o.tx, fs: 0 }, { x: o.x, y: o.y - Math.max(18, o.w * 0.025), w: o.w, h: Math.max(18, o.w * 0.025) }, { al: 'l', most: Math.max(14, o.w * 0.02), color: K.look.ink, title: 1 }); }
    else if (o.t === 'note' || o.t === 'card') {
      poly(o.t === 'card' ? round(o, 8) : round(o, 3), K.paper(o.c), K.blend('#000000', K.paper(o.c), 0.12), 1);
      if (o.pv) miss('the texts of private notes'); else words({ ...o, tx: o.t === 'card' ? [o.tx, o.ds].filter(Boolean).join('\n') : o.tx, al: o.t === 'card' ? 'l' : o.al, fs: o.t === 'card' ? 14 : o.fs }, { x: o.x + o.w * 0.06, y: o.y + o.h * 0.06, w: o.w * 0.88, h: o.h * 0.88 }, { color: K.dark(K.paper(o.c)) ? '#ffffff' : '#1d1d1f' });
    } else if (o.t === 'text') { if (o.bg && o.bg !== 'none') poly(round(o, 4), K.color(o.bg), null, 0, { a: alpha(o) }); words(o, o, { a: alpha(o) }); }
    else if (o.t === 'shape') {
      const c = G.corners(o.k), pts = c ? c.map((_, i) => (i % 2 ? null : G.world(o, o.x + c[i] * o.w, o.y + c[i + 1] * o.h))).filter(Boolean).flat() : G.ROUND.has(o.k) ? ring(o) : round(o, o.cr || (o.k === 'rect' ? 0 : Math.min(32, Math.min(o.w, o.h) * 0.18)));
      if (!c && !G.ROUND.has(o.k) && !['rect', 'round'].includes(o.k)) miss(`the exact form of ${o.k} shapes (drawn as a box)`);
      poly(pts, K.color(o.fl), K.color(o.st), o.sw, { a: alpha(o), dash: dash(o) });
      const t = G.textRoom(o.k); words(o, { x: o.x + (t[0] + 0.03) * o.w, y: o.y + (t[1] + 0.02) * o.h, w: (t[2] - 0.06) * o.w, h: (t[3] - 0.04) * o.h });
    } else if (o.t === 'img') { const p = B.pics.get(o.src); if (p) list.push({ k: 'img', file: p.file, box: [o.x, o.y, o.w, o.h], rot: o.rot || 0, cp: o.cp?.length ? o.cp : null, ms: o.ms || '', a: alpha(o) }); else { miss('pictures whose file is missing'); poly(round(o, 0), '#888888', null, 0); } }
    else if (o.t === 'pen') { const p = I.pointsOf(o); if (o.fl && o.fl !== 'none') poly(p, K.color(o.fl), null, 0, { a: alpha(o) }); list.push({ k: 'way', pts: p, line: K.color(o.c) || K.look.ink, w: o.sw, a: o.hl ? 0.4 : alpha(o) }); }
    else if (o.t === 'line') {
      const w = G.linePath(o, get), c = K.color(o.c) || K.look.ink; list.push({ k: 'way', pts: w.pts, line: c, w: o.sw, a: alpha(o), dash: dash(o) });
      cap(o.ha, w.pts.slice(0, 2), w.da, c, o.sw, K.look.back); cap(o.he, w.pts.slice(-2), w.de, c, o.sw, K.look.back);
      const on = K.groundOf?.(o, get) || ''; // the filled frame it lies in: its words stand on that colour
      for (const [t, at] of [[o.tx, 0.5 + (o.tp || 0)], ...(o.cs || []).map((q) => [q.tx, 0.5 + q.p])]) if (t?.trim()) { const [x, y] = G.along(w.pts, at); list.push({ k: 'label', tx: t, at: [x, y], fs: o.fs || 14, color: on ? (K.dark(on) ? '#ffffff' : '#1d1d1f') : K.look.ink, back: on || K.look.back }); }
    } else if (o.t === 'emo') list.push({ k: 'emoji', tx: o.tx, box: [o.x, o.y, o.w, o.h] });
    else if (o.t === 'tab') {
      const W = o.cl.reduce((s, c) => s + c.w, 0) || 1, H = o.rw.reduce((s, r) => s + r.h, 0) || 1, X = [], Y = []; let x = o.x, y = o.y; for (const c of o.cl) { X.push(x); x += (c.w * o.w) / W; } X.push(x); for (const r of o.rw) { Y.push(y); y += (r.h * o.h) / H; } Y.push(y);
      o.rw.forEach((r, j) => o.cl.forEach((c, i) => { const q = get(M.cellId(o.id, r.i, c.i)), b = { x: X[i], y: Y[j], w: X[Math.min(o.cl.length, i + (q?.cw || 1))] - X[i], h: Y[Math.min(o.rw.length, j + (q?.ch || 1))] - Y[j] }; poly([b.x, b.y, b.x + b.w, b.y, b.x + b.w, b.y + b.h, b.x, b.y + b.h], (q?.fl && K.color(q.fl)) || K.look.card, K.blend(K.look.ink, K.look.back, 0.3), 1); if (q?.tx) list.push({ k: 'text', tx: q.tx, box: [b.x + 6, b.y + 3, b.w - 12, b.h - 6], fs: q.fs || 14, al: q.al || 'l', va: '', b: q.b || (o.hd && !j) || 0, i: q.i || 0, rot: 0, mid: G.mid(b), color: q.tc && q.tc !== 'auto' ? K.color(q.tc) : K.look.ink }); }));
    } else if (o.t === 'kan') { poly(round(o, 12), K.look.card, K.blend(K.look.ink, K.look.back, 0.25), 1); words({ ...o, fs: 18, al: 'l', b: 1 }, { x: o.x + 14, y: o.y + 8, w: o.w - 28, h: 36 }, { color: K.look.ink }); const w = (o.w - 24) / Math.max(1, o.cl.length); o.cl.forEach((c, i) => words({ ...o, tx: c.tx, fs: 14, al: 'l', b: 1 }, { x: o.x + 20 + i * w, y: o.y + 60, w: w - 16, h: 32 }, { color: K.look.ink })); miss('the exact kanban layout (cards stand roughly)'); }
    else if (o.t === 'node') { const p = o.p && get(o.p); if (p) { const l = o.x > p.x; list.push({ k: 'way', pts: [l ? p.x + p.w : p.x, p.y + p.h / 2, l ? o.x : o.x + o.w, o.y + o.h / 2], line: K.color(o.c), w: 2 }); } poly(round(o, 10), K.look.card, K.color(o.c), 2); words(o, { x: o.x + 6, y: o.y + 3, w: o.w - 12, h: o.h - 6 }, { color: K.look.ink }); }
    else if (o.t === 'cmt') { if (ask.comments && !o.ok && G.over(R, { x: o.x, y: o.y, w: 1, h: 1 })) { pin++; pins.push({ n: pin, text: cut(o.tx, 200) }); list.push({ k: 'pin', at: [o.x, o.y], n: pin }); } else if (!ask.comments) miss('comments (`comments: true` draws them as numbers)'); }
    else if (o.t === 'rea') miss('reactions');
    if (o.rt?.length) miss('colours and bold letters inside a text');
  };
  for (const o of order) if (K.inked) K.inked(o, get, () => put(o)); else put(o); // since 1.5.1: automatic colours that can be seen on a filled frame
  return { name: B.name, others: B.others, broken: B.broken, region: [R.x, R.y, R.w, R.h], back: K.look.back, list: list.sort((a, b) => (a.k === 'pin') - (b.k === 'pin')), left, pins };
}

// ---- a new board, checked piece by piece with Commons' own rules
async function make() {
  const objs = [], pics = {}, ids = new Map(), trouble = [], seen = new Map(); let z = 0, bytes = 0;
  for (const it of ask.items) if (it.id) { if (ids.has(it.id)) throw new No(`Two items are called “${one(it.id, 40)}”. Each \`id\` may stand once.`); ids.set(it.id, M.newId(12)); }
  const known = (n, i) => { if (!ids.has(n)) throw new No(`Item ${i + 1} names “${one(n, 40)}”, but no item has that \`id\`.`); return ids.get(n); }, made = new Map();
  for (const [i, it] of ask.items.entries()) {
    const id = it.id ? ids.get(it.id) : M.newId(12), base = { id, z: ++z, ...(it.in ? { f: known(it.in, i) } : {}) }, box = { x: it.x ?? 0, y: it.y ?? 0, ...(it.w ? { w: it.w } : {}), ...(it.h ? { h: it.h } : {}) }, tx = it.text || ''; let o;
    if (it.kind === 'note') o = { ...base, t: 'note', ...box, tx, ...(it.color ? { c: it.color } : {}), ...(it.size ? { fs: it.size } : {}) };
    else if (it.kind === 'text') o = { ...base, t: 'text', ...box, tx, aw: it.w ? 0 : 1, fs: it.size || 20, ...(it.size > 24 ? { b: 1 } : {}), ...(it.color ? { c: it.color } : {}) };
    else if (it.kind === 'shape') o = { ...base, t: 'shape', ...box, tx, k: it.shape || 'rect', fl: it.color || 'none', ...(it.size ? { fs: it.size } : {}) };
    else if (it.kind === 'frame') o = { ...base, t: 'frame', ...box, tx: tx || 'Frame', ...(it.color ? { fl: it.color } : {}) };
    else if (it.kind === 'line') { const end = (n, s) => (n ? { o: known(n, i), x: 0, y: 0, u: -1, v: -1 } : { o: '', x: it[`${s}x`] ?? 0, y: it[`${s}y`] ?? 0, u: 0, v: 0 }); o = { ...base, t: 'line', a: end(it.from, 'from_'), e: end(it.to, 'to_'), k: 's', he: it.arrow === false ? 0 : 1, tx, ...(it.color ? { c: it.color } : {}) }; }
    else if (it.kind === 'comment') o = { id, t: 'cmt', ...box, o: it.on ? known(it.on, i) : '', tx };
    else if (it.kind === 'picture') {
      if (!it.picture) throw new No(`Item ${i + 1} is a picture without a file: give \`picture\`.`);
      let p = seen.get(it.picture);
      if (!p) {
        const buf = await fs.readFile(it.picture).catch(gone(null, it.picture)), l = buf && P.look(buf); bytes += buf?.length || 0;
        if (!l || !M.picFits(l.w, l.h) || buf.length > M.LIMITS.imageBytes) { trouble.push(`${it.picture}: Commons takes PNG, JPEG and WebP up to ${M.LIMITS.imageLong} x ${M.LIMITS.imageSide} pixels and 30 MB; left out`); p = {}; }
        else if (bytes > ask.most) throw new No(`The pictures are over ${r0(ask.most / 1e6)} MB together. Make smaller copies first (Looking Glass), or two boards.`);
        else { p = { src: crypto.createHash('sha256').update(buf).digest('hex'), ...l }; pics[p.src] = buf.toString('base64'); }
        seen.set(it.picture, p);
      }
      if (!p.src) continue;
      const w = it.w || (it.h ? (it.h * p.w) / p.h : 320), h = it.h && !it.w ? it.h : (w * p.h) / p.w, fit = it.w && it.h ? Math.min(it.w / p.w, it.h / p.h) : 0; // never stretched
      o = { ...base, t: 'img', x: box.x + (fit ? (it.w - p.w * fit) / 2 : 0), y: box.y + (fit ? (it.h - p.h * fit) / 2 : 0), w: fit ? p.w * fit : w, h: fit ? p.h * fit : h, src: p.src, tx: one(tx || path.basename(it.picture), 120) };
    }
    const c = M.cleanObject(o);
    if (!c) throw new No(`Item ${i + 1} (${it.kind}) is not something Commons takes: look at its colour, sizes (1 to 200,000), places (within 5,000,000) and text length (note 6,000 letters, frame title 120, comment 2,000).`);
    objs.push(c); made.set(id, c);
  }
  for (const o of objs) if (o.t === 'cmt' && o.o) { const t = made.get(o.o); if (t && G.isBox(t) && !o.x && !o.y) { o.x = t.x + t.w; o.y = t.y; } }
  for (const o of objs) if (o.f && made.get(o.f)?.t !== 'frame') throw new No('`in` has to name an item of the kind frame.');
  const file = JSON.stringify({ board: 1, name: M.cleanBoardName(ask.name) || 'New board', saved: Date.now(), objs, pics });
  await fs.writeFile(ask.file, file);
  const out = { count: objs.length, pictures: Object.keys(pics).length, trouble };
  if (!ask.place) return out;
  // As a board of its own in Commons: built whole next to it, then moved in with one rename. Only while no host runs.
  let lock = null; try { lock = JSON.parse(await fs.readFile(path.join(data, 'host.lock'), 'utf8')); } catch (e) { if (e.code !== 'ENOENT') lock = { pid: 0, unsure: true }; }
  const up = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } }; // signal 0 only asks whether it is there
  if (lock && (lock.unsure || up(lock.pid))) return { ...out, placed: null, why: 'Commons is running (or its lock file says so), and a running host’s boards are never touched' };
  if (!await fs.stat(path.join(data, 'boards')).catch(gone(null, 'boards'))) return { ...out, placed: null, why: 'Commons has no folder for boards yet: open it once' };
  const temp = await fs.mkdtemp(path.join(path.dirname(ask.file), 'board-'));
  try {
    const b = new Boards(temp, { log: () => {} }); await fs.mkdir(path.join(temp, 'boards'), { recursive: true });
    const got = await b.putIn(file), id = got.id || got; await b.stop(); // since 1.5.1 {id, missing}, before that the id alone
    if (got.missing) out.trouble.push(`${got.missing} of its pictures did not come along into Commons`);
    const to = path.join(data, 'boards', id);
    if (await fs.stat(to).catch(gone(null, to))) throw new Error('taken');
    await fs.rename(path.join(temp, 'boards', id), to);
    return { ...out, placed: id };
  } catch (e) { console.error(e?.stack || e); return { ...out, placed: null, why: 'it could not be moved into Commons’ folder' }; } finally { await fs.rm(temp, { recursive: true, force: true }).catch(gone(null, temp)); }
}

try { await answer(await { map, draw, make }[ask.do]()); } catch (e) {
  if (!(e instanceof No)) console.error(e?.stack || e);
  await answer({ refused: e instanceof No ? e.message : 'Commons’ boards can’t be read right now.' });
}
process.exit(0);
