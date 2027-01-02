// The row of frames with its tags, durations and ghosts, and the preview. Needs model.js, render.js (its clock) and the small parts of panels.js.
//
// Nothing else knows this row: a timeline can take its place. Small pictures are drawn only for frames in sight, only where something changed.
import { MAX_FRAMES, addFrame, addTag, duplicateFrames, moveFrames, removeFrames, removeTag, setDuration, setRate, setTag } from './model.js';
import { Track } from './render.js';
import { Bites, Picture, able, attempt, choice, choices, closePopover, dragging, grownFrom, h, icon, iconButton, keepFocus, many, mark, onMenu, panel, popover, pressed, put, setChoice, slice, textButton, wholeScale, write } from './panels.js';

export const TAG_COLOURS = [['blue', '#4b76ff'], ['green', '#16a34a'], ['orange', '#f59e2c'], ['red', '#e5484d'], ['purple', '#9a5cf0'], ['teal', '#12a5a5'], ['pink', '#e0559f'], ['grey', '#8a8a99']];
const PLAYED = { forward: 'forward', backward: 'backward', pingpong: 'there and back' }, PLAY_ICON = { forward: 'right', backward: 'left', pingpong: 'swap' };
const WIDE = 64, NARROW = 34;
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
/** The position of the tag that a frame is in, or null. */
export const tagAt = (state, frame) => { const i = state.tags.findIndex(t => frame >= t.from && frame <= t.to); return i < 0 ? null : i; };
const range = (a, b) => Array.from({ length: Math.abs(b - a) + 1 }, (_, i) => Math.min(a, b) + i);

const gcd = (a, b) => b ? gcd(b, a % b) : a;
/** The rates whose times alternate, because a frame lasts whole steps of 10 ms: 12 is 80, 80, 90. ms(k): the k-th frame of setRate().
 *  beat: after so many frames it starts again. usual: the more frequent one of its two times. */
const ALTERNATING = range(2, 199).filter(twice => 200 % twice).map(twice => {
  const rate = twice / 2, at = k => Math.floor(k * 100 / rate + 1e-9);
  return { rate, beat: twice / gcd(200, twice), low: at(1) * 10, usual: Math.round(100 / rate) * 10, ms: k => (at(k + 1) - at(k)) * 10 };
});
const rates = new WeakMap();
/** For each frame the alternating rate that its time belongs to, or null when its time is its own.
 *  An animation has a rate when the times from its first frame on fit it, or two beats in a row somewhere do, for a part with another rate.
 *  80 and 90 together are always the 12 that Easel begins with, as for a new frame in model.js.
 *  Where frames were added, removed or moved, one beat around a frame is enough, or the usual time. */
function ratesOf(frames) {
  if (rates.has(frames)) return rates.get(frames);
  const all = frames.map(f => f.ms), n = all.length, times = new Map(), best = all.map(() => null);
  for (const t of all) times.set(t, (times.get(t) ?? 0) + 1);
  const [often, most] = [...times].reduce((a, b) => b[1] > a[1] ? b : a), even = 1000 % often === 0;
  for (const { rate, beat, low, usual, ms } of ALTERNATING) {
    // Both times must be there, or nobody could tell it from a fixed time: only 12 is known from its first frames. A half rate needs a whole beat.
    if (rate !== 12 && !(times.has(low) && times.has(low + 10)) || rate % 1 && n < beat) continue;
    const start = range(0, n - 1).filter(f => all[f] === ms(f)), one = new Set(), two = new Set();
    for (let phase = 0; phase < beat; phase++) for (let f = 0, from = 0; f <= n; f++) {
      if (f < n && all[f] === ms(f + phase)) continue;
      if (f - from >= beat) for (let i = from; i < f; i++) { one.add(i); if (f - from >= 2 * beat) two.add(i); }
      from = f + 1;
    }
    const both = new Set(start.map(f => all[f])).size > 1, begins = 2 * start.length >= n && (even ? start.length > most : start.length >= most) && (both || rate === 12);
    const fits = new Set([...two, ...begins ? start : []]);
    const own = rate === 12 && times.has(80) && times.has(90) && 2 * (times.get(80) + times.get(90)) >= n;
    if (own || 2 * fits.size >= n) { for (const f of one) fits.add(f); all.forEach((t, f) => { if (t === usual) fits.add(f); }); }
    const off = Math.abs(rate - 1000 * fits.size / [...fits].reduce((t, f) => t + all[f], 0)), found = { rate, size: fits.size, whole: rate % 1 === 0, off };
    for (const f of fits) { const b = best[f]; if (!b || found.size > b.size || found.size === b.size && (found.whole > b.whole || found.whole === b.whole && off < b.off)) best[f] = found; }
  }
  const out = best.map(b => b?.rate ?? null);
  rates.set(frames, out);
  return out;
}
/** Frames a second for these frames, as it is shown: 80, 80, 90 is 12, and so is each of the three. */
export function rateOf(state, chosen) {
  const of = ratesOf(state.frames), rate = of[chosen[0]], n = chosen.length, all = chosen.reduce((t, f) => t + state.frames[f].ms, 0);
  // Frames side by side that are a whole step of 10 ms off the rate have an average of their own.
  const row = n > 1 && Math.max(...chosen) - Math.min(...chosen) === n - 1;
  if (rate !== null && chosen.every(f => of[f] === rate) && !(row && Math.abs(all - 1000 * n / rate) > 9.999)) return rate;
  return Math.round(10000 * n / all) / 10;
}

/** How long a frame lasts, as it stands below its picture. From 100 frames on there is no room for the unit beside the number. */
export const lasts = (ms, frames) => ms >= 10000 ? `${+(ms / 1000).toFixed(1)} s` : `${ms}${frames < 100 ? ' ms' : ''}`;

/** box: gets the row. small(on) makes it large or small (Shift+F), small() asks. ui.say, ui.menu and ui.changed as in INTERFACE.md. */
export function frameRow(box, ed, render, ui) {
  const s = () => ed.state, cells = new Map(), low = matchMedia('(max-height: 599.98px)');
  const change = (label, f, view, grows) => attempt(ui, () => ed.change(label, f, view, grows));
  const under = e => { const r = e.currentTarget.getBoundingClientRect(); return [r.left, r.top - 4]; };
  let pitch = WIDE, size = 0, small = false, seen = null, order = [];

  // ---------------------------------------------------------------- what can be done
  const act = {
    add: copy => change(copy ? 'New frame' : 'New empty frame', t => addFrame(t, ed.frame, copy), { frame: ed.frame + 1 }, true),
    copy: () => { const c = ed.chosen, at = c.at(-1) + 1; change(c.length > 1 ? 'Copy frames' : 'Copy a frame', t => duplicateFrames(t, c), { frame: at + c.indexOf(ed.frame), chosen: c.map((_, i) => at + i) }, true); },
    remove: () => { const c = ed.chosen; if (change(c.length > 1 ? 'Delete frames' : 'Delete a frame', t => removeFrames(t, c), { frame: clamp(c[0], 0, s().frames.length - c.length - 1) })) ui.say(`${many(c.length, 'frame')} deleted. Ctrl+Z brings ${c.length > 1 ? 'them' : 'it'} back.`); },
    /** In front of the frame that is at `to` now. */
    move: to => { const c = ed.chosen, at = to - c.filter(f => f < to).length; change(c.length > 1 ? 'Move frames' : 'Move a frame', t => moveFrames(t, c, to), { frame: at + c.indexOf(ed.frame), chosen: c.map((_, i) => at + i) }); },
    time: (label, f) => { const c = ed.chosen; if (change(label, t => f(t, c)) && c.length > 1) ui.say(`Changed the time of ${many(c.length, 'frame')}.`); update(); },
  };
  const shift = d => act.move(d < 0 ? ed.chosen[0] - 1 : ed.chosen.at(-1) + 2);
  const off = {
    add: n => s().frames.length + n > MAX_FRAMES ? `A drawing holds up to ${MAX_FRAMES} frames` : '',
    remove: () => ed.chosen.length >= s().frames.length ? 'A drawing needs at least one frame' : '',
    left: () => ed.chosen[0] ? '' : 'It is at the start', right: () => ed.chosen.at(-1) < s().frames.length - 1 ? '' : 'It is at the end',
    tag: () => { const c = ed.chosen; return c.at(-1) - c[0] + 1 !== c.length ? 'Choose frames that lie side by side' : s().tags.some(t => t.from <= c.at(-1) && t.to >= c[0]) ? 'One of these frames has a tag already' : ''; },
  };
  const go = f => { render.stop(); ed.goFrame(f); };
  const pick = (f, how) => {
    render.stop();
    if (how === 'range') ed.choose(range(ed.frame, f));
    else if (how !== 'add') ed.goFrame(f);
    else if (!ed.chosen.includes(f)) ed.choose([...ed.chosen, f]);
    else if (ed.chosen.length > 1) { const left = ed.chosen.filter(x => x !== f); if (f === ed.frame) ed.goFrame(left.find(x => x > f) ?? left.at(-1)); ed.choose(left); }
  };
  const menu = (x, y) => {
    const n = ed.chosen.length, own = tagAt(s(), ed.frame), what = n > 1 ? `${n} frames` : 'this frame';
    ui.menu(x, y, [
      ['New frame, a copy of this one', () => act.add(true), { key: 'Alt+N', off: off.add(1) }],
      ['New empty frame', () => act.add(false), { key: 'Alt+Shift+N', off: off.add(1) }],
      ...(n > 1 ? [[`Copy ${what}`, act.copy, { off: off.add(n) }]] : []),
      null,
      [`Move ${what} left`, () => shift(-1), { off: off.left() }],
      [`Move ${what} right`, () => shift(1), { off: off.right() }],
      ['Choose all frames', () => ed.choose(s().frames.map((_, i) => i)), {}],
      null,
      [n > 1 ? `Tag ${what}…` : 'Tag this frame…', () => tagBox({ x, y }, null), { off: off.tag() }],
      ...(own === null ? [] : [[`Edit the tag “${s().tags[own].name}”…`, () => tagBox({ x, y }, own), {}]]),
      ['Play all frames', () => render.play(null), {}],
      [render.onion.all ? 'Onion skin of this layer only' : 'Onion skin of all layers', () => { render.onion = { ...render.onion, on: true, all: !render.onion.all }; told(); }, {}],
      null,
      [n > 1 ? `Delete ${what}` : 'Delete this frame', act.remove, { danger: true, off: off.remove() }],
    ]);
  };
  const tagMenu = (i, x, y) => {
    const t = s().tags[i], set = play => () => change('Change a tag', d => setTag(d, i, { play }));
    ui.menu(x, y, [
      ['Play this tag', () => render.play(i), {}],
      ['Choose its frames', () => chooseTag(i), {}],
      ['Edit this tag…', () => tagBox({ x, y }, i), {}],
      null,
      ...Object.entries(PLAYED).map(([k, text]) => [`Play it ${text}`, set(k), { off: t.play === k ? 'It plays like that now' : '' }]),
      null,
      ['Delete this tag', () => change('Delete a tag', d => removeTag(d, i)), { danger: true }],
    ]);
  };
  const chooseTag = i => { const { from, to } = s().tags[i]; render.stop(); if (ed.frame < from || ed.frame > to) ed.goFrame(from); ed.choose(range(from, to)); };

  /** A new tag for the chosen frames (i null), or an old one to change. */
  function tagBox(at, i) {
    const old = i === null ? { name: `Tag ${s().tags.length + 1}`, from: ed.chosen[0], to: ed.chosen.at(-1), play: 'forward', colour: [0, 1, 2, 3, 4, 5, 6, 7].find(c => !s().tags.some(t => t.colour === c)) ?? 0 } : s().tags[i];
    const field = (label, v, more) => h('input', { class: 'dr-field', value: v, 'aria-label': label, ...more }), end = (label, v) => field(label, v + 1, { type: 'number', min: 1, max: s().frames.length });
    const name = field('Name', old.name, { maxlength: 80 }), from = end('First frame', old.from), to = end('Last frame', old.to);
    const colour = choices('Colour', TAG_COLOURS.map(([, c], k) => ['', k]), old.colour, () => {}), play = choices('Plays', Object.entries(PLAYED).map(([k, t]) => [t, k]), old.play, () => {});
    colour.node.classList.add('dr-tagcolours');
    [...colour.node.children].forEach((b, k) => { put(b, 'aria-label', TAG_COLOURS[k][0]); put(b, 'title', TAG_COLOURS[k][0]); b.style.setProperty('--t', TAG_COLOURS[k][1]); b.append(icon('check')); });
    const form = h('form', { on: { submit: e => {
      e.preventDefault();
      const what = { name: name.value.trim() || old.name, from: clamp(Math.round(+from.value) || 1, 1, s().frames.length) - 1, to: clamp(Math.round(+to.value) || 1, 1, s().frames.length) - 1, colour: colour.value, play: play.value };
      if (what.from > what.to) [what.from, what.to] = [what.to, what.from];
      me.close();
      change(i === null ? 'New tag' : 'Change a tag', t => i === null ? addTag(t, what) : setTag(t, i, what));
    } } }, h('label', { class: 'dr-beside' }, 'Name', name), h('div', { class: 'dr-beside' }, 'Frames', from, 'to', to), colour.node, play.node,
      h('div', { class: 'dr-foot' }, textButton('Cancel', () => me.close()), h('button', { class: 'dr-btn dr-main', type: 'submit' }, i === null ? 'Add the tag' : 'Change')));
    const me = popover(at, i === null ? 'New tag' : 'Edit the tag', form);
  }

  // ---------------------------------------------------------------- what stands in the row
  const play = iconButton('play', 'Play', () => { if (render.playing) render.stop(); else render.play(tagAt(s(), ed.frame)); }, { key: 'Space', cls: 'dr-playb' });
  const plus = iconButton('plus', 'New frame, a copy of this one', () => act.add(true), { key: 'Alt+N' }), more = iconButton('more', 'Everything for the chosen frames', e => menu(...under(e)));
  const tags = h('div', { class: 'dr-tags' }), line = h('div', { class: 'dr-drop', hidden: true }), head = h('i', { class: 'dr-head2', hidden: true });
  const film = h('div', { class: 'dr-cells', role: 'listbox', tabindex: '0', 'aria-label': 'Frames', 'aria-multiselectable': 'true', 'aria-orientation': 'horizontal' }, head, line);
  const reel = h('div', { class: 'dr-reel' }, tags, film), view = h('div', { class: 'dr-film' }, reel);
  const number = (label, unit, set) => {
    const f = h('input', { class: 'dr-field', inputmode: 'decimal', 'aria-label': label, title: label, autocomplete: 'off', maxlength: 6 });
    const take = () => { const v = +f.value.replace(',', '.'); if (f.value.trim() === f.was || !f.value.trim()) return; if (v > 0) set(v); else ui.say('Write a number above 0.'); };
    f.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); take(); f.was = null; fields(); f.select(); } if (e.key === 'Escape') { e.preventDefault(); f.value = f.was ?? ''; f.blur(); } });
    f.addEventListener('blur', () => { take(); f.was = null; fields(); });
    const says = h('span', {}, unit);
    return { f, says, node: h('label', { class: 'dr-num' }, f, says) };
  };
  const ms = number('How long each chosen frame is seen, in milliseconds (1000 are a second)', 'ms', v => act.time('Duration', (t, c) => setDuration(t, c, v))), fps = number('How many frames are seen in a second, for the chosen ones', 'frames a second', v => act.time('Frames a second', (t, c) => setRate(t, c, v)));
  const whose = h('span', { class: 'dr-whose', role: 'status' });
  const ghost = h('button', { type: 'button', class: 'dr-btn dr-ghost', 'aria-label': 'Onion skin: show the frames before and after faintly', title: 'Show the frames before and after faintly (K)', 'data-key': 'K', on: { click: () => { render.onion = { ...render.onion, on: !render.onion.on }; told(); } } }, icon('ghost'), h('span', {}, 'Onion skin'));
  const near = side => h('button', { type: 'button', class: `dr-btn dr-near dr-${side}`, 'aria-haspopup': 'menu', on: { click: e => {
    const word = side === 'before' ? 'before' : 'after';
    ui.menu(...under(e), [0, 1, 2, 3, 4, 5].map(n => [n ? many(n, 'frame') + ' ' + word : `None ${word}`, () => { render.onion = { ...render.onion, on: true, [side]: n }; told(); }, { on: render.onion[side] === n }]));
  } } });
  const before = near('before'), after = near('after');
  const node = h('div', { class: 'dr-row', role: 'group', 'aria-label': 'Frames' }, play, view,
    h('div', { class: 'dr-set' }, h('div', { class: 'dr-times' }, whose, ms.node, fps.node), h('div', { class: 'dr-ghosts' }, ghost, before, after)), h('div', { class: 'dr-ends' }, plus, more));
  const told = () => { update(); ui.changed(); };

  // ---------------------------------------------------------------- pointer and keys
  const at = e => Math.floor((e.clientX - reel.getBoundingClientRect().left) / pitch);
  film.addEventListener('click', e => { const f = at(e); if (s().frames[f]) pick(f, e.shiftKey ? 'range' : e.ctrlKey ? 'add' : 'one'); });
  onMenu(film, e => { const f = at(e); if (!s().frames[f]) return; if (!ed.chosen.includes(f)) go(f); menu(e.clientX, e.clientY); });
  view.addEventListener('wheel', e => { if (e.deltaY && !e.shiftKey && !e.ctrlKey) { view.scrollLeft += e.deltaY; e.preventDefault(); } }, { passive: false });
  film.addEventListener('keydown', e => {
    const n = s().frames.length, d = { ArrowLeft: -1, ArrowRight: 1, Home: -n, End: n }[e.key];
    if (d && e.altKey) { if (Math.abs(d) === 1 && !(d < 0 ? off.left() : off.right())) shift(d); }
    else if (d && e.shiftKey) { const c = ed.chosen, far = c[0] === ed.frame ? c.at(-1) : c[0]; render.stop(); ed.choose(range(ed.frame, clamp(far + d, 0, n - 1))); show(clamp(far + d, 0, n - 1)); }
    else if (d) go(clamp(ed.frame + d, 0, n - 1));
    else if (e.key === 'a' && e.ctrlKey) ed.choose(s().frames.map((_, i) => i));
    else if (e.key === 'Delete') { const no = off.remove(); if (no) ui.say(`${no}.`); else act.remove(); }
    else if (e.key === 'ContextMenu' || e.key === 'F10' && e.shiftKey) { const r = cells.get(s().frames[ed.frame].id).node.getBoundingClientRect(); menu(r.left, r.top); }
    else return;
    e.preventDefault(); e.stopPropagation();
  });
  dragging(film, e => {
    const f = at(e);
    if (!s().frames[f]) return null;
    render.stop();
    if (!ed.chosen.includes(f)) ed.goFrame(f);
    let last = e, gap = null;
    const aim = () => { gap = clamp(Math.round((last.clientX - reel.getBoundingClientRect().left) / pitch), 0, s().frames.length); line.style.transform = `translateX(${gap * pitch - 2}px)`; line.hidden = false; };
    const roll = setInterval(() => { const r = view.getBoundingClientRect(), d = last.clientX < r.left + 24 ? -14 : last.clientX > r.right - 24 ? 14 : 0; if (d && gap !== null) { view.scrollLeft += d; aim(); } }, 30);
    node.classList.add('dr-moving');
    return { move: m => { last = m; aim(); }, drop: () => act.move(gap), stop: () => { clearInterval(roll); line.hidden = true; node.classList.remove('dr-moving'); } };
  });
  tags.addEventListener('click', e => { const t = e.target.closest('.dr-tag'); if (t) { const i = [...tags.children].indexOf(t); if (e.target.closest('.dr-ib')) { const r = t.getBoundingClientRect(); tagMenu(i, r.left, r.top - 4); } else chooseTag(i); } });
  tags.addEventListener('dblclick', e => { const t = e.target.closest('.dr-tag'); if (t && !e.target.closest('.dr-ib')) tagBox(t, [...tags.children].indexOf(t)); });
  tags.addEventListener('contextmenu', e => { e.preventDefault(); const t = e.target.closest('.dr-tag'); if (t) tagMenu([...tags.children].indexOf(t), e.clientX, e.clientY); });
  keepFocus(node);
  pressed(node, ui);

  // ---------------------------------------------------------------- keeping it up to date
  const bites = new Bites(ed, until => {
    if (small || order.length < 2) return false;
    const a = Math.floor(view.scrollLeft / pitch), b = Math.min(order.length, Math.ceil((view.scrollLeft + size) / pitch));
    for (let i = a; i < b; i++) {
      const c = order[i];
      if (c.fresh) continue;
      c.pic.show(slice(s(), i));
      c.fresh = c.pic.draw(until);
      if (performance.now() >= until) return true;
    }
    return false;
  });
  const show = f => { const x = f * pitch; if (size && x < view.scrollLeft) view.scrollLeft = x; else if (size && x + pitch > view.scrollLeft + size) view.scrollLeft = x + pitch - size; };
  const watch = new ResizeObserver(([e]) => { const first = !size; size = e.contentRect.width; if (first) show(ed.frame); bites.wake(); });
  view.addEventListener('scroll', () => bites.wake(), { passive: true });

  function makeCell(id) {
    const c = { id, pic: new Picture(56, 42), fresh: false, n: h('b'), ms: h('span') };
    c.node = h('div', { class: 'dr-cell', role: 'option', id: `dr-frame-${id}` }, h('span', { class: 'dr-thumb' }, c.pic.canvas), h('span', { class: 'dr-label' }, c.n, c.ms));
    return c;
  }
  function drawFrames(t) {
    const old = seen?.state;
    if (old?.frames !== t.frames) {
      const ids = new Set(t.frames.map(f => f.id));
      for (const [id, c] of cells) if (!ids.has(id)) { c.node.remove(); cells.delete(id); }
      order = t.frames.map((f, i) => {
        let c = cells.get(f.id);
        if (!c) cells.set(f.id, c = makeCell(f.id));
        if (c.i !== i) { c.i = i; write(c.n, String(i + 1)); c.node.style.setProperty('--i', i); c.label = null; }
        const time = lasts(f.ms, t.frames.length);
        if (c.time !== f.ms || c.ms.textContent !== time) { c.time = f.ms; write(c.ms, time); c.label = null; }
        return c;
      });
      let next = film.firstChild;                                      // the same order in the page as on the screen, for screen readers
      for (const { node: n } of order) if (n === next) next = n.nextSibling; else film.insertBefore(n, next);
      reel.style.setProperty('--n', t.frames.length);
    }
    const table = old && old.colours !== t.colours, grown = table && grownFrom(old.colours, t.colours);
    // which frames look different: layers that stayed the same are not looked into
    const whole = !old || table && !grown || old.frames !== t.frames || old.layers.length !== t.layers.length || t.layers.some((l, k) => l !== old.layers[k] && (l.id !== old.layers[k].id || l.show !== old.layers[k].show));
    if (grown) for (const c of order) c.pic.grew(old.colours, t.colours);
    if (whole) for (const c of order) c.fresh = false;
    else t.layers.forEach((l, k) => { const was = old.layers[k].cels; if (l.show && l.cels !== was) for (let i = 0; i < order.length; i++) if (l.cels[i] !== was[i]) order[i].fresh = false; });
  }
  function drawTags(t) {
    if (seen && seen.state.tags === t.tags) return;
    tags.replaceChildren(...t.tags.map(g => {
      const text = `${g.name}, frames ${g.from + 1} to ${g.to + 1}, plays ${PLAYED[g.play]}`, n = h('div', { class: `dr-tag${g.from === g.to ? ' dr-short' : ''}`, title: text, style: `--a:${g.from};--b:${g.to - g.from + 1};--t:${TAG_COLOURS[g.colour][1]}` },
        h('button', { type: 'button', tabindex: -1, 'aria-label': `Choose the frames of the tag ${text}` }, icon(PLAY_ICON[g.play]), h('span', {}, g.name)), iconButton('more', `Everything for the tag ${g.name}`, () => {}));
      n.lastChild.tabIndex = -1;
      return n;
    }));
    for (const c of order) c.label = null;
  }
  function fields() {
    const t = s(), c = ed.chosen, times = new Set(c.map(f => t.frames[f].ms));
    write(whose, c.length > 1 ? `${c.length} frames chosen` : `Frame ${ed.frame + 1}`);
    for (const [{ f }, v] of [[ms, times.size > 1 ? '' : String([...times][0])], [fps, String(rateOf(t, c))]]) if (document.activeElement !== f || f.was === undefined || f.was === null) { f.value = f.was = v; put(f, 'placeholder', v ? null : 'Different times'); mark(f, 'dr-mixed', !v); }
    write(ms.says, times.size > 1 ? '' : c.length > 1 ? 'ms each' : 'ms');
    write(fps.says, small ? 'frames/s' : `frames a second${times.size > 1 ? ' on average' : ''}`);
  }
  const ghosts = () => {
    const o = render.onion;
    for (const [b, side] of [[before, 'before'], [after, 'after']]) { write(b, `${small ? o[side] : many(o[side], 'frame')} ${side}`); put(b, 'aria-label', `Onion skin: ${many(o[side], 'frame')} ${side}`); put(b, 'title', `How many frames ${side} this one are seen as ghosts${o.on ? '' : ' (ghosts are off now)'}`); }
  };
  const moving = () => {
    const on = render.playing;
    put(play, 'aria-label', on ? 'Stop' : 'Play'); put(play, 'title', `${on ? 'Stop' : tagAt(s(), ed.frame) === null ? 'Play' : `Play the tag “${s().tags[tagAt(s(), ed.frame)].name}”`} (Space)`);
    if (play.firstChild.name !== (on ? 'stop' : 'play')) play.firstChild.replaceWith(icon(on ? 'stop' : 'play'));
    head.hidden = !on;
    if (on) head.style.setProperty('--i', render.track.frame);
  };
  const resize = () => {
    small = choice(ui, low.matches ? 'small-low' : 'small', low.matches);
    pitch = small ? NARROW : WIDE;
    mark(node, 'dr-small', small);
    if (seen) { fields(); ghosts(); }
    bites.wake();
    show(ed.frame);
  };

  function update() {
    const t = s(), one = t.frames.length < 2, o = render.onion;
    if (!seen || seen.state !== t) {
      drawFrames(t);
      drawTags(t);
      mark(node, 'dr-one', one);
      mark(node, 'dr-tagged', t.tags.length > 0);
    }
    if (!seen || seen.state !== t || seen.frame !== ed.frame || seen.chosen !== ed.chosen) {
      const chosen = new Set(ed.chosen);
      order.forEach((c, i) => {
        const cur = i === ed.frame, cho = chosen.has(i);
        if (c.cur !== cur) mark(c.node, 'dr-on', c.cur = cur);
        if (c.cho !== cho) { c.cho = cho; put(c.node, 'aria-selected', cho); }
        if (!c.label) { const g = tagAt(t, i); put(c.node, 'aria-label', c.label = `Frame ${i + 1}, seen for ${c.time} ms${g === null ? '' : `, tag ${t.tags[g].name}`}`); put(c.node, 'title', c.label); }
      });
      mark(node, 'dr-several', ed.chosen.length > 1);
      put(film, 'aria-activedescendant', order[ed.frame].node.id);
      fields();
      if (!seen || seen.frame !== ed.frame || seen.state.frames !== t.frames) show(ed.frame);
      able(plus, off.add(1));
      moving();
    }
    put(ghost, 'aria-pressed', o.on); mark(node, 'dr-haunted', o.on);
    ghosts();
    seen = { state: t, frame: ed.frame, chosen: ed.chosen };
    bites.wake();
  }
  const offs = [ed.on(what => { if (what === 'change' || what === 'view') update(); }), render.on(what => { if (what === 'play' || what === 'frame') moving(); })];
  low.addEventListener('change', resize);
  box.append(node);
  resize();
  update();
  watch.observe(view);
  return { update, small(on) { if (on === undefined) return small; setChoice(ui, low.matches ? 'small-low' : 'small', on); resize(); return small; },
    destroy() { for (const f of offs) f(); low.removeEventListener('change', resize); bites.stop(); watch.disconnect(); closePopover(); node.remove(); } };
}

/** The drawing, enlarged by a whole number to fill its place or at its real size, playing while somebody draws. It plays the tag that the present frame is in, or all frames. */
export function preview(box, ed, render, ui = {}) {
  const narrow = matchMedia('(max-width: 1149.98px)'), pic = new Picture(1, 1), says = h('span', { class: 'dr-n' }), stage = h('div', { class: 'dr-stage', role: 'img', 'aria-label': 'Preview' }, pic.canvas, says);
  let track = null, timer = 0, asked = 0, room = [0, 0], live = false, on = choice(ui, 'preview-plays', !matchMedia('(prefers-reduced-motion: reduce)').matches && !document.querySelector('.oa-reduced'));
  const times = choices('Size of the preview', [['Fit', 0], ['1x', 1], ['2x', 2]], choice(ui, 'preview-size', 0), v => { setChoice(ui, 'preview-size', v); draw(); });
  ['As large as it fits', 'Real size', 'Twice its real size'].forEach((t, i) => put(times.node.children[i], 'title', t));
  const button = iconButton('pause', 'Pause', () => { setChoice(ui, 'preview-plays', on = !on); track = null; draw(); });
  const part = panel(ui, 'preview', 'Preview', [button, times.node], stage);
  const fold = () => part.set(choice(ui, narrow.matches ? 'open-preview-narrow' : 'open-preview', !narrow.matches));
  part.key = () => narrow.matches ? 'open-preview-narrow' : 'open-preview';

  function draw() {
    clearTimeout(timer);
    cancelAnimationFrame(asked);
    timer = asked = 0;
    const many = ed.state.frames.length > 1;
    button.hidden = !many;
    put(button, 'aria-label', on ? 'Pause the preview' : 'Play the preview'); put(button, 'title', button.getAttribute('aria-label'));
    if (button.firstChild.name !== (on ? 'pause' : 'play')) button.firstChild.replaceWith(icon(on ? 'pause' : 'play'));
    if (!room[0] || !part.open) { track = null; return; }
    let frame = ed.frame;
    if (on && many) {
      const tag = tagAt(ed.state, ed.frame), now = performance.now();
      if (!track || track.tag !== tag) track = new Track(ed.state, tag, ed.frame);
      frame = track.at(ed.state, now);
      const t = (now - track.start) % track.total;
      timer = setTimeout(draw, Math.max(1, track.ends.find(e => t < e) - t + 1));
    } else track = null;
    const { w, h: tall } = ed.state, k = times.value / devicePixelRatio, most = wholeScale(w, tall, ...room), fits = !!k && k <= most + 1e-6, shown = (fits ? k : most) * devicePixelRatio;
    [pic.boxW, pic.boxH] = fits ? [w * k, tall * k] : room;
    write(says, fits || !k && shown >= 1 ? '' : `Shown at ${Math.round(shown * 100)} %`);
    // a stroke changes its tiles where they are, so they have to be drawn again without being asked
    const air = !!(ed.work || ed.float) && frame === ed.frame;
    pic.show(slice(ed.shown, frame), air || live);
    live = air;
    pic.draw(Infinity);
  }
  const soon = () => { asked ||= requestAnimationFrame(draw); };
  const offs = [ed.on(what => { if (what !== 'saved') soon(); })];
  const follow = () => { if ((ed.work || ed.float) && ed.state.w * ed.state.h <= 65536) soon(); };
  addEventListener('pointermove', follow, { passive: true });
  const watch = new ResizeObserver(([e]) => { room = [e.contentRect.width, e.contentRect.height]; draw(); });
  watch.observe(stage);
  part.onFold(draw);
  narrow.addEventListener('change', fold);
  keepFocus(part.node);
  box.append(part.node);
  fold();
  return { update: draw, destroy() { for (const f of offs) f(); removeEventListener('pointermove', follow); narrow.removeEventListener('change', fold); watch.disconnect(); clearTimeout(timer); cancelAnimationFrame(asked); part.node.remove(); } };
}
