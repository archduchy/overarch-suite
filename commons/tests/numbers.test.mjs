// The parts of the page that only calculate: looks inside a text, mind maps, tables.
import test from 'node:test';
import assert from 'node:assert/strict';
import { dice } from './help.mjs';
import * as R from '../app/page/js/rich.js';
import * as M from '../app/page/js/mind.js';
import * as G from '../app/page/js/grid.js';
import { apply, cleanObject, newId } from '../app/page/shared/schema.js';

test('looks inside a text stay with their letters, whatever is typed', () => {
  assert.deepEqual(R.paint('hello world', [], 0, 5, { on: 1 }), [[0, 5, 1]]); assert.deepEqual(R.paint('hello world', [[0, 5, 1]], 3, 8, { on: 2 }), [[0, 3, 1], [3, 5, 3], [5, 8, 2]]); assert.deepEqual(R.paint('hello', [[0, 5, 1]], 0, 5, { off: 1 }), []);
  assert.deepEqual(R.typed('ab', [[0, 2, 1]], 'abc'), [[0, 3, 1]]); assert.deepEqual(R.typed('ab', [[0, 2, 0, 'https://a.b']], 'abc'), [[0, 2, 0, 'https://a.b']]); assert.deepEqual(R.typed('xab', [[1, 3, 1]], 'xYab', 2), [[2, 4, 1]]); assert.deepEqual(R.shift([[0, 4, 0, 'https://a.b']], 2, 0, 3), [[0, 7, 0, 'https://a.b']]); assert.deepEqual(R.shift([[0, 3, 1]], 0, 3, 2), [[0, 2, 1]]); assert.equal(R.common('abcd', [[0, 2, 1]], 0, 4).bits, 0); assert.equal(R.common('abcd', [[0, 2, 3]], 1, 2).bits, 3);
  const d = dice(5); for (let n = 0; n < 4000; n++) { // against the plain way: a look for each letter
    const len = 1 + d.int(12), tx = Array.from({ length: len }, () => d.of(['a', 'b', 'c'])).join(''); let rt = []; for (let i = 0; i < 3; i++) { const a = d.int(len), b = a + 1 + d.int(len - a); rt = R.paint(tx, rt, a, b, d.int(3) ? { on: 1 << d.int(4) } : { link: d.of(['', 'https://a.b', 'https://c.d']) }); }
    const each = R.pieces(tx, rt).flatMap((p) => Array(p.tx.length).fill(p.bits + p.link)); assert.equal(each.length, len); const at = d.int(len + 1), gone = d.int(len - at + 1), come = d.int(4), is = tx.slice(0, at) + 'z'.repeat(come) + tx.slice(at + gone), out = R.shift(rt, at, gone, come), got = R.pieces(is, out).flatMap((p) => Array(p.tx.length).fill(p.bits + p.link));
    assert.deepEqual([...got.slice(0, at), ...got.slice(at + come)], [...each.slice(0, at), ...each.slice(at + gone)], JSON.stringify([tx, rt, at, gone, come, out])); assert.ok(cleanObject({ id: 'abcdefgh', t: 'note', x: 0, y: 0, tx: is, rt: out }), JSON.stringify(out));
  }
});
test('lists go on, end and count by themselves; addresses are only good ones', () => {
  const press = (tx, at, r) => (r ? tx.slice(0, r.from) + r.put + tx.slice(r.to) : null); assert.equal(press('• one', 5, R.onReturn('• one', 5)), '• one\n• '); assert.equal(press('1. a', 4, R.onReturn('1. a', 4)), '1. a\n2. '); assert.equal(press('• one\n• ', 8, R.onReturn('• one\n• ', 8)), '• one\n'); assert.equal(R.onReturn('plain', 5), null); assert.equal(press('-', 1, R.onBlank('-', 1)), '• '); assert.equal(press('[x] a', 5, R.onReturn('[x] a', 5)), '[x] a\n[ ] ');
  assert.equal(R.count('1. a\n5. b\n  1. c\n  1. d\n9. e'), '1. a\n2. b\n  1. c\n  2. d\n3. e'); const l = R.list('a\nb', 0, 3, '1.'); assert.equal(l.put, '1. a\n2. b'); assert.equal(R.list(l.put, 0, 9, '1.').put, 'a\nb');
  assert.equal(R.address('example.org/x'), 'https://example.org/x'); assert.equal(R.address('me@example.org'), 'mailto:me@example.org'); for (const s of ['javascript:alert(1)', 'data:text/html,x', 'hello', 'java\nscript:x', 'vbscript:x']) assert.equal(R.address(s), '', s); assert.deepEqual(R.findLinks('see https://a.b/c.'), [[4, 17, 'https://a.b/c']]);
});
test('mind maps: nothing overlaps, order and sides hold, rings and lost parents do no harm', () => {
  const d = dice(9); for (let n = 0; n < 150; n++) {
    const l = [{ id: 'n0', p: '', no: 0, sd: 0, x: 50, y: 70, w: 120, h: 50 }]; for (let i = 1; i < 2 + d.int(40); i++) l.push({ id: 'n' + i, p: 'n' + d.int(i), no: d.int(100), sd: d.of([0, 0, 1, -1]), x: 0, y: 0, w: 40 + d.int(200), h: 20 + d.int(80), cd: 0 });
    const at = M.arrange(l); assert.equal(at.size, l.length); assert.deepEqual([at.get('n0').x, at.get('n0').y], [50, 70]); const b = l.map((o) => ({ ...o, ...at.get(o.id) })); for (const p of b) for (const q of b) if (p.id < q.id) assert.ok(p.x + p.w <= q.x || q.x + q.w <= p.x || p.y + p.h <= q.y + 0.01 || q.y + q.h <= p.y + 0.01, `${p.id} lies on ${q.id}`);
    const again = M.arrange(b); for (const o of b) assert.ok(Math.abs(again.get(o.id).y - o.y) < 0.01, 'a second time changes nothing');
  }
  const ring = [{ id: 'a', p: 'b', no: 0, x: 0, y: 0, w: 9, h: 9 }, { id: 'b', p: 'a', no: 0, x: 0, y: 0, w: 9, h: 9 }, { id: 'c', p: 'lost', no: 0, x: 5, y: 5, w: 9, h: 9 }]; assert.equal(M.arrange(ring).size, 3); assert.equal(M.family(ring).tops.length, 2); assert.equal(M.between([], 0), 0); assert.equal(M.between([{ no: 1 }, { no: 2 }], 1), 1.5);
});
test('tables: changes of their shape keep every text in its place', () => {
  const d = dice(3); for (let n = 0; n < 120; n++) {
    const m = new Map(), T = cleanObject(G.make(newId(), 0, 0, 2 + d.int(4), 2 + d.int(4))), get = (id) => m.get(id), now = () => m.get(T.id), run = (s) => { if (s) for (const x of s) { if (x[0] === '+' && m.has(x[1].id)) { const { id, t, o, r, c, ...p } = x[1]; apply(m, ['=', id, p]); } else if (x[0] === '+') { const o = cleanObject(x[1]); assert.ok(o, JSON.stringify(x)); apply(m, ['+', o]); } else apply(m, x); } }; m.set(T.id, T);
    let k = 0; for (let r = 0; r < T.rw.length; r++) for (let c = 0; c < T.cl.length; c++) if (d.int(3)) run([G.step(T, r, c, { tx: 't' + k++ })]);
    for (let i = 0; i < 25; i++) {
      const t = now(), a = d.of(['c', 'r']), len = t[a === 'c' ? 'cl' : 'rw'].length, L = G.lay(t, get), words = () => [...m.values()].filter((o) => o.t === 'cell').flatMap((o) => o.tx.split('\n')).filter(Boolean).sort().join(), was = words(), what = d.int(5);
      if (what === 0) run(G.insert(t, get, a, d.int(len + 1))); else if (what === 1) run(G.move(t, get, a, d.int(len), d.int(len + 1))); else if (what === 2) run(G.join(t, get, G.box(L, d.of(L.all), d.of(L.all)))); else if (what === 3) run(G.split(d.of(L.all))); else if (len > 2) run(G.remove(t, get, a, d.int(len)));
      if (what < 4) assert.equal(words(), was, 'a text was lost by ' + what); const N = now(), Z = G.lay(N, get); assert.equal(Z.all.reduce((s, p) => s + p.rs * p.cs, 0), N.rw.length * N.cl.length); assert.equal(N.w, G.size(N).w); assert.ok(cleanObject(N)); const seen = new Set(Z.all.map((p) => p.id)); for (const o of m.values()) if (o.t === 'cell' && o.tx) assert.ok(seen.has(o.id), 'a text lies hidden');
    }
  }
  assert.deepEqual(G.read('a\t"b\n""c"""\r\nd\t'), [['a', 'b\n"c"'], ['d', '']]); assert.deepEqual(G.read('a;b\n1,5;2'), [['a', 'b'], ['1,5', '2']]); const rows = [['a,b', 'c"d', 'e\nf'], ['', '1', 'x']]; assert.deepEqual(G.read(G.write(rows)), rows); assert.equal(G.write([['=1+1', '-5']]), "'=1+1,-5");
  const T = cleanObject(G.make(newId(), 0, 0, 2, 2)), s = G.fill(T, () => null, 1, 1, [['a', 'b'], ['c', 'd']]); assert.equal(s[0][2].rw.length, 3); assert.equal(s.length, 5);
});
