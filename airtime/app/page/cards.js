// The card every figure sits in, and the drawing of charts. Own marks in the family's look: thin bars, 2 px lines, quiet grid.
// Colour goes with the thing, never with its rank: a platform or a brand keeps its colour whatever is filtered.
const TONE = { tiktok: 'var(--c1)', youtube: 'var(--c2)', instagram: 'var(--c3)', brand1: 'var(--c4)', brand2: 'var(--c5)' };
const toneOf = (k) => TONE[k] || 'var(--blue)';
const openCards = {}; // which tables stay open over a redraw

// table: { cols: ['Video', ...], rows: [[...], ...] } (first column is text); info: how to read it; means: "What this means"
function figure(title, { id = title, sub, info, table, means, right } = {}, ...body) {
  const grid = table && table.rows.length ? h('div.sheetbox.inset', { hidden: !openCards[id] }, h('table.sheet', null, h('thead', null, h('tr', null, table.cols.map((c) => h('th', null, c)))), h('tbody', null, table.rows.map((r) => h('tr', null, r.map((c) => h('td', null, c == null ? '–' : c))))))) : null;
  const flip = grid && h('button.btn.small', { 'aria-expanded': String(!!openCards[id]), onclick: () => { openCards[id] = !openCards[id]; Suite.show(grid, openCards[id]); flip.setAttribute('aria-expanded', String(openCards[id])); flip.textContent = openCards[id] ? 'Hide numbers' : 'Numbers'; } }, openCards[id] ? 'Hide numbers' : 'Numbers');
  if (grid) grid.prepend(h('div.save', null, h('button.link', { onclick: () => saveTable(id, table) }, 'Export...')));
  return h('section.card.fig', { 'data-fig': id }, h('div.chead', null, h('h3', null, title), sub ? h('span.count', null, sub) : null, right || flip ? h('div.ctrls', null, right, flip) : null),
    kidsOf(body).length ? body : h('p.empty', null, 'Nothing has been read for this yet.'), means ? h('p.means', null, h('b', null, 'What this means: '), means) : null,
    info ? more('How to read this', h('p.note', null, info)) : null, grid);
}
// a cell that starts like a formula gets an apostrophe, so that a spreadsheet shows it and doesn't run it
const csvCell = (c) => { let t = c == null ? '' : c instanceof Node ? c.textContent : String(Array.isArray(c) ? kidsOf(c).map((x) => (x instanceof Node ? x.textContent : x)).join(' ') : c); if (/^[=+@\t\r]/.test(t) || (/^-/.test(t) && !/^-[\d.,]+%?$/.test(t))) t = "'" + t; return /[",\r\n]/.test(t) ? '"' + t.replace(/"/g, '""') + '"' : t; };
const csvOf = (t) => [t.cols, ...t.rows].map((r) => r.map(csvCell).join(',')).join('\r\n') + '\r\n';
async function saveTable(id, table) { // Python asks where; it never saves into the content project
  const a = await Suite.callLong('save_table', String(id).toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 60), csvOf(table));
  if (a && a.ok) Suite.toast('Saved as ' + a.name, { kind: 'ok', button: { text: 'Show in folder', run: showSaved } }); else if (!a || a.why !== '') Suite.toast((a && a.why) || 'It could not be saved.', { kind: 'error' });
}
async function showSaved() { const r = await call('show_saved'); if (!r || !r.ok) Suite.toast('The file isn\u2019t there any more.', { kind: 'error' }); }
const legend = (items) => h('div.legend', null, items.map(([k, name, extra]) => h('span', null, h('i', { style: 'background:' + toneOf(k), 'aria-hidden': 'true' }), name, extra ? h('small', null, extra) : null)));
const st = (style) => ({ style });
const label = (x, y, text, anchor = 'middle', cls = '') => svg('text', { x, y, 'text-anchor': anchor, class: cls }, document.createTextNode(text));

// draws again whenever its width changes, so text keeps its size in every window
function plot(height, name, make) {
  const box = h('div.plot', { style: `height:${height}px` });
  let w = 0;
  new ResizeObserver(() => { const n = Math.floor(box.clientWidth); if (n < 40 || n === w) return; w = n; box.replaceChildren(svg('svg', { viewBox: `0 0 ${w} ${height}`, width: w, height, class: 'chart', role: 'img', 'aria-label': name }, make(w, height))); }).observe(box);
  return box;
}
// a mark with its tooltip and, for a video, a click that opens it; reachable with the keyboard when it opens something
const mark = (tag, props, tip, vid) => svg(tag, { ...props, onmousemove: (e) => tipOn(e, ...tip), onmouseleave: tipOff, ...(vid ? { class: (props.class || '') + ' go', 'data-vid': vid, tabindex: 0, role: 'button', 'aria-label': tip.join(', '), onclick: () => { tipOff(); sheet(vid); }, onkeydown: (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); sheet(vid); } } } : {}) });
const nice = (top) => { if (!(top > 0)) return 1; const p = 10 ** Math.floor(Math.log10(top)); return [1, 2, 2.5, 5, 10].map((k) => k * p).find((k) => k >= top * 0.999); };
const steps = (a, b) => { const s = nice((b - a) / 4), out = []; for (let v = Math.ceil(a / s) * s; v <= b + 1e-9; v += s) out.push(+v.toFixed(6)); return out; };
const across = (n, w, min) => Math.max(1, Math.ceil(n / Math.max(1, Math.floor(w / min))));
const textW = (s, px = 6.4) => String(s).length * px;
let pen = null; // measured, not guessed: capitals are much wider than small letters
function wide(s, size = 13) { pen = pen || document.createElement('canvas').getContext('2d'); pen.font = `${size}px ${getComputedStyle(document.body).fontFamily}`; return pen.measureText(s).width; }
// the column of names beside a chart: as wide as they are, up to a good third of the room
const namesW = (rows, W) => Math.max(110, Math.min(W * 0.42, 22 + Math.max(...rows.map((r) => Math.max(wide(r.name || ''), wide(r.sub || '', 11.5))))));
function clip(s, w, size = 13) {
  if (wide(s, size) <= w) return s;
  let n = s.length; while (n > 3 && pen.measureText(s.slice(0, n) + '…').width > w) n--;
  return s.slice(0, n).trimEnd() + '…';
}
function grid(w, top, y, L, R, fmt, n = 2) { const out = []; for (let i = 0; i <= n; i++) { const v = (top * i) / n; out.push(svg('line', { x1: L, x2: w - R, y1: y(v), y2: y(v), class: i ? 'gridl' : 'base' }), label(L - 8, y(v) + 4, fmt(v), 'end')); } return out; }
const capped = (x, y, w, hh, up = true) => { const r = Math.min(4, w / 2, hh); return up ? `M${x},${y + hh}v${-(hh - r)}q0,${-r} ${r},${-r}h${w - 2 * r}q${r},0 ${r},${r}v${hh - r}z` : `M${x},${y}h${w}v${hh}h${-w}z`; };

// upright bars, stacked. xs: [{name, tip}], series: [{k, name, v: [..]}]
function columns(name, xs, series, { fmt = short, height = 200, top, total = true, labels = false } = {}) {
  const sum = xs.map((_, i) => series.reduce((a, s) => a + (s.v[i] || 0), 0)), most = top || nice(Math.max(0, ...sum));
  return plot(height, name, (W, H) => {
    const L = 46, B = 24, w = (W - L) / Math.max(1, xs.length), y = (v) => 14 + (1 - v / most) * (H - B - 14), bw = Math.max(2, Math.min(24, w - 2)), far = Math.max(0, ...xs.map((x) => wide(x.name || '', 11.5))), every = across(xs.length, W - L, Math.max(74, far + 14)); let said = null, end = -1e9; // several bars of one day: its date once
    const under = (cx, t) => { const l = wide(t, 11.5), a = Math.min(cx - l / 2, W - l); if (a < end + 8) return null; end = a + l; return label(a + l / 2, H - 6, said = t); }; // stays inside, and never on the one before
    return [grid(W, most, y, L, 0, fmt), xs.map((x, i) => {
      const cx = L + i * w + w / 2; let at = 0; const live = series.filter((s) => s.v[i] > 0), bars = live.map((s, j) => { const y0 = y(at), y1 = y(at + s.v[i]); at += s.v[i]; const gap = j ? 2 : 0; return y0 - y1 - gap > 0.5 ? svg('path', { d: capped(cx - bw / 2, y1, bw, y0 - y1 - gap, j === live.length - 1), ...st('fill:' + toneOf(s.k)) }) : null; });
      return [mark('rect', { class: 'hit', x: L + i * w, y: 0, width: w, height: H - B }, [x.tip || x.name, ...series.filter((s) => s.v[i] != null && (series.length === 1 || s.v[i])).map((s) => (s.name ? s.name + ' ' : '') + fmt(s.v[i])), ...(series.length > 1 && total ? ['Together ' + fmt(sum[i])] : []), ...(x.more || [])]), bars,
        i % every || x.name === said ? null : under(cx, x.name), labels && w > 34 && sum[i] ? label(cx, y(sum[i]) - 5, fmt(sum[i]), 'middle', 'val') : null];
    })];
  });
}
// lines over time. series: [{k, name, pts: [[t, v], ..]}]
function lines(name, series, { fmt = short, tick = shortDay, height = 200, area = false } = {}) {
  const all = series.flatMap((s) => s.pts).filter((p) => p[1] != null); if (!all.length) return null;
  const t0 = Math.min(...all.map((p) => p[0])), t1 = Math.max(...all.map((p) => p[0])), most = nice(Math.max(...all.map((p) => p[1]))), times = [...new Set(all.map((p) => p[0]))].sort((a, b) => a - b);
  return plot(height, name, (W, H) => {
    const L = 46, R = 14, B = 24, x = (t) => (t1 === t0 ? (L + W - R) / 2 : L + ((t - t0) / (t1 - t0)) * (W - L - R)), y = (v) => 10 + (1 - v / most) * (H - B - 10); let seen = -1e9; // labels keep their distance on the page, however uneven the readings are
    const cross = svg('line', { y1: 8, y2: H - B, class: 'cross', style: 'display:none' });
    const at = (t) => series.map((s) => { const p = s.pts.filter((q) => q[0] <= t && q[1] != null).pop(); return p ? `${s.name} ${fmt(p[1])}` : null; }).filter(Boolean);
    return [grid(W, most, y, L, R, fmt), times.map((t) => { const l = wide(tick(t), 11.5), a = Math.max(L, Math.min(W - R - l, x(t) - l / 2)); if (a - seen < Math.max(14, 78 - l)) return null; seen = a + l; return label(a + l / 2, H - 6, tick(t)); }), cross, series.map((s) => { const p = s.pts.filter((q) => q[1] != null); if (!p.length) return null; const d = 'M' + p.map((q) => x(q[0]) + ',' + y(q[1])).join('L'), z = p[p.length - 1]; return [area && p.length > 1 ? svg('path', { d: `${d}L${x(z[0])},${y(0)}L${x(p[0][0])},${y(0)}z`, ...st(`fill:${toneOf(s.k)};fill-opacity:.1`) }) : null, svg('path', { d, class: 'ln', ...st('stroke:' + toneOf(s.k)) }), svg('circle', { cx: x(z[0]), cy: y(z[1]), r: 4, class: 'dot', ...st('fill:' + toneOf(s.k)) })]; }),
      svg('rect', { x: L, y: 0, width: Math.max(1, W - L - R), height: H - B, class: 'clear', onmousemove: (e) => { const r = e.currentTarget.getBoundingClientRect(), px = L + ((e.clientX - r.left) / r.width) * (W - L - R), t = times.reduce((a, b) => (Math.abs(x(b) - px) < Math.abs(x(a) - px) ? b : a)); cross.setAttribute('x1', x(t)); cross.setAttribute('x2', x(t)); cross.style.display = ''; tipOn(e, tick(t), ...at(t)); }, onmouseleave: () => { cross.style.display = 'none'; tipOff(); } })];
  });
}
// lying bars. rows: [{name, sub, v | parts: [[k, v, name]], k, tip, vid, note, onpick, on}]; two-sided when `middle` names the zero line
function bars(name, rows, { fmt = num, middle, top } = {}) {
  const tot = (r) => (r.parts ? r.parts.reduce((a, p) => a + (p[1] || 0), 0) : r.v || 0), most = top || Math.max(...rows.map((r) => Math.abs(tot(r)))) || 1, RH = rows.some((r) => r.sub) ? 42 : 32, T = middle ? 20 : 2;
  return plot(rows.length * RH + T + 4, name, (W, H) => {
    const L = namesW(rows, W), R = Math.min(150, 20 + Math.max(...rows.map((r) => textW(fmt(tot(r)) + (r.note ? '  ' + r.note : ''))))), room = Math.max(40, W - L - R), zero = middle ? L + R + (room - R) / 2 : L, half = middle ? Math.max(20, (room - R) / 2) : room;
    return [middle ? [svg('line', { x1: zero, x2: zero, y1: T - 2, y2: H, class: 'base' }), label(zero, 12, middle)] : null, rows.map((r, i) => {
      const y = T + i * RH, mid = y + RH / 2, v = tot(r), len = Math.min(1, Math.abs(v) / most) * half, x0 = v < 0 ? zero - len : zero; let at = x0;
      const tip = [r.name, ...(r.sub ? [r.sub] : []), ...(r.tip || [fmt(v)])], hit = mark('rect', { class: 'hit' + (r.on ? ' on' : ''), x: 0, y, width: W, height: RH - 2, rx: 8 }, tip, r.vid);
      if (r.onpick) { hit.classList.add('go'); hit.setAttribute('tabindex', 0); hit.setAttribute('role', 'button'); hit.setAttribute('aria-label', tip.join(', ')); hit.addEventListener('click', () => { tipOff(); r.onpick(); }); hit.addEventListener('keydown', (e) => { if (e.key === 'Enter') r.onpick(); }); }
      const parts = r.parts ? r.parts.filter((p) => p[1] > 0) : [[r.k, v]];
      return [hit, label(L - 12, r.sub ? mid - 3 : mid + 4, clip(r.name, L - 16), 'end', 'name'), r.sub ? label(L - 12, mid + 12, clip(r.sub, L - 16, 11.5), 'end') : null,
        parts.map(([k, pv], j) => { const w = r.parts ? (Math.abs(pv) / most) * half : len, x = at; at += w; return w > 0.4 ? svg('rect', { x, y: mid - 6, width: Math.max(1.5, w - (j < parts.length - 1 ? 2 : 0)), height: 12, rx: Math.min(4, w / 2), class: 'nohit', ...st('fill:' + (middle && !k ? (v < 0 ? 'var(--neg)' : 'var(--pos)') : toneOf(k))) }) : null; }),
        label(v < 0 ? x0 - 7 : zero + len + 7, mid + 4, fmt(v) + (r.note ? '  ' + r.note : ''), v < 0 ? 'end' : 'start', 'val')];
    })];
  });
}
// dots. pts: [{x, y, k, tip, vid}]; axes: {fmt, log, ticks, name}; ref: [value, name] draws a named level
function dots(name, pts, X, Y, { ref, trend = true, height = 260 } = {}) {
  if (pts.length < 2) return null;
  const axis = (A, vals) => { const f = A.log ? (v) => Math.log(Math.max(v, 1e-6)) : (v) => v, lo = f(Math.min(...vals)), hi = f(Math.max(...vals)), pad = (hi - lo || 1) * 0.06; const a = A.zero ? 0 : lo - pad, b = hi + pad;
    const ticks = A.ticks || (A.log ? [0.01, 0.05, 0.1, 0.25, 0.5, 1, 2, 4, 10, 30, 100, 300, 1e3, 3e3, 1e4, 3e4, 1e5, 3e5, 1e6].filter((t) => f(t) >= a && f(t) <= b) : steps(a, b)); return { f, a, b, ticks }; };
  const ax = axis(X, pts.map((p) => p.x)), ay = axis(Y, pts.map((p) => p.y).concat(ref ? [ref[0]] : []));
  return plot(height, name, (W, H) => {
    const L = 54, R = 14, B = 40, T = 10, x = (v) => L + ((ax.f(v) - ax.a) / (ax.b - ax.a)) * (W - L - R), y = (v) => T + (1 - (ay.f(v) - ay.a) / (ay.b - ay.a)) * (H - B - T), P = pts.map((p) => [x(p.x), y(p.y)]);
    let fit = null; if (trend && P.length > 2) { const mx = N.mean(P.map((p) => p[0])), my = N.mean(P.map((p) => p[1])), sx = P.reduce((a, p) => a + (p[0] - mx) ** 2, 0); if (sx) { const m = P.reduce((a, p) => a + (p[0] - mx) * (p[1] - my), 0) / sx, a = Math.min(...P.map((p) => p[0])), b = Math.max(...P.map((p) => p[0])); fit = svg('line', { x1: a, x2: b, y1: my + m * (a - mx), y2: my + m * (b - mx), class: 'trend' }); } }
    return [ay.ticks.map((t) => [svg('line', { x1: L, x2: W - R, y1: y(t), y2: y(t), class: 'gridl' }), label(L - 8, y(t) + 4, Y.fmt(t), 'end')]), ax.ticks.filter((_, i, a) => i % across(a.length, W - L, Math.max(56, ...a.map((t) => wide(X.fmt(t), 11.5) + 12))) === 0).map((t) => label(x(t), H - B + 16, X.fmt(t))), label((L + W - R) / 2, H - 4, X.name), ref ? [svg('line', { x1: L, x2: W - R, y1: y(ref[0]), y2: y(ref[0]), class: 'ref' })] : null, fit,
      pts.map((p, i) => mark('circle', { cx: P[i][0], cy: P[i][1], r: 5, class: 'dot', ...st('fill:' + toneOf(p.k)) }, p.tip, p.vid)), ref ? label(W - R, y(ref[0]) - 7, ref[1], 'end', 'refname') : null];
  });
}
// one row of dots per group, with the middle half and the middle one. rows: [{name, k, pts: [{v, tip, vid}]}]
// times: the values are "times typical". Their middle is taken the way N.byTag does it (halfway between 0.5 and 2 is 1), so that the
// chart, its table and the cards show the same figure
function spread(name, rows, fmt = short, times = false) {
  const at = (v, k) => (times ? Math.exp(N.quantile(v.map(Math.log), k)) : N.quantile(v, k));
  const vals = rows.flatMap((r) => r.pts.map((p) => p.v)); if (vals.length < 2) return null;
  const f = (v) => Math.log(Math.max(v, 0.01)), a = f(Math.min(...vals)), b = f(Math.max(...vals)), RH = 46, T = 8; // T: room for the first row's figure
  return plot(rows.length * RH + 24 + T, name, (W, H) => { const L = Math.min(150, W * 0.28), R = 20, x = (v) => (b === a ? (L + W) / 2 : L + ((f(v) - a) / (b - a)) * (W - L - R)), ticks = [0.05, 0.1, 0.25, 0.5, 1, 2, 4, 10, 100, 1e3, 1e4, 1e5, 1e6].filter((t) => f(t) >= a && f(t) <= b);
    return [ticks.filter((_, i) => i % across(ticks.length, W - L, 50) === 0).map((t) => [svg('line', { x1: x(t), x2: x(t), y1: 2, y2: H - 20, class: 'gridl' }), label(x(t), H - 5, fmt(t))]), rows.map((r, i) => { const m = T + i * RH + RH / 2, v = r.pts.map((p) => p.v), q = [0.25, 0.5, 0.75].map((k) => at(v, k));
      return [label(L - 14, m + 4, clip(r.name, L - 16), 'end', 'name'), svg('rect', { x: x(q[0]), y: m - 9, width: Math.max(2, x(q[2]) - x(q[0])), height: 18, rx: 6, class: 'mid' }), r.pts.map((p, j) => mark('circle', { cx: x(p.v), cy: m + ((j % 3) - 1) * 4, r: 4.5, class: 'dot', ...st('fill:' + toneOf(r.k)) }, p.tip, p.vid)), svg('line', { x1: x(q[1]), x2: x(q[1]), y1: m - 13, y2: m + 13, class: 'now' }), label(x(q[1]), m - 16, 'middle ' + fmt(q[1]), x(q[1]) > W - 70 ? 'end' : x(q[1]) < L + 40 ? 'start' : 'middle', 'val')]; })]; });
}
// "times typical" next to a usual post with next to no views looks huge and means little. v: one of N.indexVideos on views
const TINY = 10, tinyUsual = (x) => x != null && x < TINY, tinyOn = (v) => PLATS.filter((p) => v && v.plats && v.plats[p] && tinyUsual(v.plats[p].base));
const tinyTip = (v) => { const on = tinyOn(v); return on.length ? [`Means little: the usual post on ${on.map((p) => PNAME[p]).join(' and ')} had under ${TINY} views`] : []; };
const tinyMark = (v) => (tinyOn(v).length ? ' (means little)' : '');
function tinyNote(vidx) {
  const bad = vidx.filter((v) => tinyOn(v).length), on = PLATS.filter((p) => bad.some((v) => tinyOn(v).includes(p)));
  return bad.length ? h('p.note', null, `${plural(bad.length, 'video is', 'videos are')} held against a usual post with under ${TINY} views on ${on.map((p) => PNAME[p]).join(' and ')}. Any figure looks huge next to that, so ${bad.length === 1 ? 'its' : 'their'} "times typical" means little.`) : null;
}
// a finding of N.insights about one video's "times typical"
function tinyFound(x, plat) {
  const id = /typical views/.test(x.title) && /^video\/(.+)/.exec(x.go || ''); if (!id) return '';
  const p = S.M.posts.find((y) => y.vid === id[1]), v = p && N.indexVideos(S.M.posts.filter((y) => y.brand === p.brand && (plat === 'all' || y.platform === plat)), 'views').find((y) => y.id === id[1]);
  return tinyTip(v).map((t) => ` ${t}.`).join('');
}
function tinyPosts(posts) { // the same for a card that counts posts, not videos
  const n = [...N.indexPosts(posts, 'views').values()].filter((x) => tinyUsual(x.base)).length;
  return n ? h('p.note', null, `${plural(n, 'post is', 'posts are')} held against a usual post with under ${TINY} views; what ${n === 1 ? 'it adds' : 'they add'} here means little.`) : null;
}
const tinyMost = (who, vs) => (vs.filter((v) => tinyOn(v).length).length * 2 >= Math.max(1, vs.length) ? ` ${who} rests mostly on videos held against a usual post with under ${TINY} views, so that figure means little.` : '');
// the usual way a post grows: middle line and middle half per platform; own: [{k, name, pts: [[age, v]], vid}] drawn on top
const AGE = (a) => (a < 48 ? a + ' h' : a / 24 + ' d');
function growth(name, bands, own = [], height = 260) {
  const vals = [...bands.flatMap((b) => b.band.flatMap((p) => [p.p25, p.p75, p.p50])), ...own.flatMap((o) => o.pts.map((p) => p[1]))].filter((v) => v != null); if (!vals.length) return null;
  const most = nice(Math.max(...vals)), lo = Math.log(2), hi = Math.log(168);
  return plot(height, name, (W, H) => { const L = 46, R = 14, B = 24, x = (a) => L + ((Math.log(Math.min(168, Math.max(2, a))) - lo) / (hi - lo)) * (W - L - R), y = (v) => 10 + (1 - v / most) * (H - B - 10), ages = W < 560 ? [2, 6, 24, 48, 168] : N.AGES;
    const path = (p) => 'M' + p.map((q) => x(q[0]) + ',' + y(q[1])).join('L');
    return [grid(W, most, y, L, R, short), ages.map((a) => label(x(a), H - 6, AGE(a))), bands.map((b) => { const p = b.band.filter((q) => q.p50 != null); return p.length > 1 ? [svg('path', { d: path(p.map((q) => [q.age, q.p75])) + 'L' + [...p].reverse().map((q) => x(q.age) + ',' + y(q.p25)).join('L') + 'z', ...st(`fill:${toneOf(b.k)};fill-opacity:.1`) }), svg('path', { d: path(p.map((q) => [q.age, q.p50])), class: 'ln' + (own.length ? ' soft' : ''), ...st('stroke:' + toneOf(b.k)) })] : null; }), own.map((o) => { const p = o.pts.filter((q) => q[0] <= 168); return p.length ? [svg('path', { d: path(p), class: 'ln' + (o.thin ? ' thin' : ''), ...st('stroke:' + toneOf(o.k)) }), o.thin ? null : svg('circle', { cx: x(p[p.length - 1][0]), cy: y(p[p.length - 1][1]), r: 4, class: 'dot', ...st('fill:' + toneOf(o.k)) })] : null; }),
      svg('rect', { x: L, y: 0, width: Math.max(1, W - L - R), height: H - B, class: 'clear', onmousemove: (e) => { const r = e.currentTarget.getBoundingClientRect(), px = L + ((e.clientX - r.left) / r.width) * (W - L - R), a = N.AGES.reduce((m, n) => (Math.abs(x(n) - px) < Math.abs(x(m) - px) ? n : m)); tipOn(e, `${AGE(a)} after posting`, ...bands.flatMap((b) => { const q = b.band.find((p) => p.age === a && p.p50 != null); return q ? [`${b.name}: typical ${num(q.p50)}, middle half ${num(q.p25)} to ${num(q.p75)}`] : []; }), ...own.filter((o) => !o.thin).flatMap((o) => { const v = N.interpAt(o.pts, a); return v == null ? [] : [`${o.name}: ${num(v)}`]; })); }, onmouseleave: tipOff })]; });
}
// weekday by time of day; cell: {li, n} or null
const heat = (cells, cols, rows) => h('div.heat', { style: `grid-template-columns:auto repeat(${cols.length},minmax(0,1fr))` }, h('span'), cols.map((c) => h('span.hc', null, c)), cells.flatMap((r, i) => [h('span.hr', null, rows[i]), ...r.map((c, j) => { const t = c ? [`${rows[i]}, ${cols[j]}`, `Middle post: ${N.fmtMult(c.li)} typical (${N.fmtLift(c.li)})`, plural(c.n, 'post') + (c.n < 3 ? ': too few to go by' : '')] : [`${rows[i]}, ${cols[j]}`, 'No posts'];
  return h('span.cell' + (c && c.n < 3 ? '.few' : ''), { 'data-l': c ? (c.li <= -0.35 ? -2 : c.li <= -0.1 ? -1 : c.li < 0.1 ? 0 : c.li < 0.35 ? 1 : 2) : null, onmousemove: (e) => tipOn(e, ...t), onmouseleave: tipOff, 'aria-label': t.join(', '), role: 'img' }, c ? N.fmtMult(c.li) : ''); })]));
// difference with its likely range. rows: [{name, sub, est, lo, hi, sure, tip}] in natural logs
function ranges(name, rows) {
  const lim = Math.min(2.5, Math.max(Math.log(1.6), ...rows.flatMap((r) => [Math.abs(r.lo), Math.abs(r.hi)]))), RH = 42;
  return plot(rows.length * RH + 24, name, (W, H) => { const L = namesW(rows, W), R = 24, x = (v) => L + ((Math.max(-lim, Math.min(lim, v)) + lim) / (2 * lim)) * (W - L - R);
    return [[-lim, -lim / 2, 0, lim / 2, lim].map((v) => [svg('line', { x1: x(v), x2: x(v), y1: 0, y2: H - 20, class: v ? 'gridl' : 'base' }), label(x(v), H - 5, v ? N.fmtLift(v) : 'no difference', v === lim ? 'end' : 'middle')]), rows.map((r, i) => { const m = i * RH + RH / 2, c = !r.sure ? 'var(--mute)' : r.est < 0 ? 'var(--neg)' : 'var(--pos)'; return [mark('rect', { class: 'hit', x: 0, y: i * RH, width: W, height: RH - 2, rx: 8 }, [r.name, ...r.tip]), label(L - 14, m - 3, clip(r.name, L - 16), 'end', 'name'), label(L - 14, m + 12, clip(r.sub, L - 16, 11.5), 'end'), svg('line', { x1: x(r.lo), x2: x(r.hi), y1: m, y2: m, class: 'nohit', style: `stroke:${c};stroke-width:2` }), svg('circle', { cx: x(r.est), cy: m, r: 5, class: 'dot nohit', ...st('fill:' + c) })]; })]; });
}
