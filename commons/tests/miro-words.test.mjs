// Words and lists from another program: every way a CSV is saved, damaged files, and what lies beside the words of a copy.
import test from 'node:test';
import assert from 'node:assert/strict';
import { CSVS, CSV_ROWS } from './miro-samples.mjs';
import * as W from '../app/page/js/miro-words.js';
import * as M from '../app/page/js/miro-map.js';
import { LIMITS } from '../app/page/shared/schema.js';
import { dice } from './help.mjs';

const bring = async (o) => { const d = await M.mapPlan(W.planOf(o)), s = await M.settle(d, { x: 0, y: 0 }); return { ...s, told: M.changedWords(s.sums) }; }, inside = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

test('a CSV reads the same however it was saved', () => { for (const [name, b] of Object.entries(CSVS)) assert.deepEqual(W.csv(W.decode(b)).rows, CSV_ROWS, name); const far = '会议,明天', b = Buffer.from(far, 'utf16le'); assert.equal(W.decode(Uint8Array.from([0xff, 0xfe, ...b])), far); b.swap16(); assert.equal(W.decode(Uint8Array.from([0xfe, 0xff, ...b])), far); });
test('every line of a CSV becomes a note, none on top of another; = is only a letter', async () => {
  const r = await bring(W.csv(W.decode(CSVS.commas))); assert.deepEqual(r.objs.map((o) => o.tx), ['Topic\nSays', 'Lunch, late\ntwo\nlines and a "word"', 'Café\n=1+1']); const many = await bring(W.words(Array.from({ length: 60 }, (_, i) => 'line ' + i).join('\n'))); assert.equal(many.objs.length, 60); for (const a of many.objs) for (const b of many.objs) assert.ok(a === b || !inside(a, b)); assert.deepEqual(many.objs.slice(0, 2).map((o) => o.tx), ['line 0', 'line 1']); assert.ok(many.objs[1].x > many.objs[0].x);
});
test('or a table', async () => { const r = await bring({ ...W.csv(W.decode(CSVS.semicolons)), as: 'table' }), t = r.objs.find((o) => o.t === 'tab'); assert.deepEqual([t.cl.length, t.rw.length, t.hd], [2, 3, 1]); assert.equal(r.objs.find((o) => o.t === 'cell' && o.r === t.rw[2].i && o.c === t.cl[1].i).tx, '=1+1'); assert.ok(t.rw[1].h > t.rw[0].h); });
test('copied words: each line with something in it, without its bullet', () => { assert.deepEqual(W.words('one\r\n\r\n  • two\n3. three\n\t\n- \n2027 plans\u2028last').rows, [['one'], ['two'], ['three'], ['2027 plans'], ['last']]); assert.deepEqual(W.words(' \n ').rows, []); });
test('too much of it: 5,000 lines and 50 columns, the rest is counted', async () => {
  const r = W.csv(Array.from({ length: 5200 }, (_, i) => 'a' + i).join('\n')); assert.equal(r.rows.length, 5000); assert.equal(r.notes.rows, 200); const w = W.csv(Array(70).fill('x').join(',') + '\n1'); assert.equal(w.rows[0].length, 50); assert.equal(w.notes.cells, 20); assert.equal(W.words('x\n'.repeat(5001)).notes.rows, 1); assert.deepEqual((await bring({ ...w })).told, ['20 columns were left out']);
  const long = await bring(W.csv(`"${'y'.repeat(9000)}",b`)); assert.equal(long.objs[0].tx.length, LIMITS.text); assert.deepEqual(long.told, ['1 text was too long and was cut']);
});
test('damaged files: cut off anywhere, a quote without an end, any bytes at all: no error, and quick', () => {
  const b = CSVS.commas; for (let i = 0; i <= b.length; i++) assert.ok(Array.isArray(W.csv(W.decode(b.subarray(0, i))).rows)); assert.deepEqual(W.csv('a,"b\nc,d').rows, [['a', '"b'], ['c', 'd']]); assert.deepEqual(W.csv('a "quoted" word,b').rows, [['a "quoted" word', 'b']]); assert.deepEqual(W.csv('').rows, []); assert.deepEqual(W.csv('"a"x,b').rows, [['ax', 'b']]);
  const d = dice(3); for (let n = 0; n < 300; n++) W.csv(W.decode(Uint8Array.from({ length: d.int(300) }, () => (d.int(3) ? d.of([34, 44, 10, 13, 59, 9, 65]) : d.int(256)))));
  for (const s of [',"'.repeat(1e6), '"'.repeat(2e6), '\n'.repeat(2e6), 'a'.repeat(2e6), '"",'.repeat(6e5), '""""\n'.repeat(4e5)]) { const at = performance.now(); W.csv(s); const ms = performance.now() - at; assert.ok(ms < 1500, `${s.slice(0, 4)}: ${Math.round(ms)} ms`); }
});
test('a file that is no text is noticed', () => { assert.ok(W.looksBinary(W.decode(Uint8Array.from({ length: 900 }, (_, i) => (i * 37) % 256)))); for (const b of Object.values(CSVS)) assert.ok(!W.looksBinary(W.decode(b))); });
test('words beside a copy: only the sign at the beginning counts, and nothing of it gets into the words', () => { assert.ok(W.fromMiro('<meta charset="utf-8"><span data-meta="<--(miro-data-v1)AAAA-->"></span>')); assert.ok(!W.fromMiro('<p>my miro board</p>')); assert.ok(!W.fromMiro('')); assert.ok(!W.fromMiro(undefined)); assert.ok(!W.fromMiro('x'.repeat(5000) + '(miro-data-v1)')); });
test('what a person is told is what happens: a PDF comes in only as pictures, and nobody is promised the whole board', () => {
  for (const t of [W.RTB, W.ONLY_WORDS]) { assert.doesNotMatch(t, /vector|whole board|editable/i); assert.match(t, /PDF/); } assert.match(W.RTB, /Commons can’t read them/); assert.doesNotMatch(W.RTB, /other app/, 'only what is known here'); assert.match(W.RTB, /^Miro locks its backup files, .*Save as CSV.*notes\. A PDF comes in as a picture of each page\.$/); assert.match(W.ONLY_WORDS, /^Only the words came along\. .*PDF or picture of the board can lie beside them/);
  const l = W.planOf({ backs: [0, 1].map((i) => ({ key: 'b' + i, file: { size: 9 }, w: 100, h: 50, name: 'page' })) }).things; assert.deepEqual([...new Set(l.map((o) => o.kind))].sort(), ['backdrop', 'frame'], 'a page of a PDF is a picture and nothing else');
});
test('a picture of the board lies beside the notes and under everything; several pages are frames', async () => {
  const back = (i) => ({ key: 'b' + i, file: { size: 9 }, w: 1000, h: 500, name: 'page ' + i }), r = await bring({ ...W.words('a\nb\nc'), source: 'words', backs: [back(0)] }), i = r.objs.find((o) => o.t === 'img'); assert.deepEqual([i.w, i.h, i.tr, i.lk], [2000, 1000, 0.5, 0]); const notes = r.objs.filter((o) => o.t === 'note'); assert.equal(notes.length, 3); for (const n of notes) { assert.ok(!inside(n, i)); assert.ok(n.z > i.z); }
  const p = await bring({ backs: [back(0), back(1), back(2)] }), f = p.objs.filter((o) => o.t === 'frame'); assert.deepEqual(f.map((o) => o.tx).sort(), ['Page 1', 'Page 2', 'Page 3']); for (const a of f) for (const b of f) assert.ok(a === b || !inside(a, b)); for (const o of p.objs.filter((v) => v.t === 'img')) assert.ok(inside(o, f.find((v) => v.id === o.f)));
});
