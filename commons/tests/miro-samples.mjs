// Made-up boards for the tests of bringing in. Everything in here is invented; nothing was copied from another program.
import zlib from 'node:zlib';
import { dice } from './help.mjs';

export const COLORS = ['#fff9b1', '#f5d128', '#ff9d48', '#d5f692', '#c9df56', '#93d275', '#67c6c0', '#ffcee0', '#ea94bb', '#b384bb', '#f16c7f', '#a6ccf5', '#6cd8fa', '#9ea9ff', '#1a1a1a', '#f5f6f8'];
export const one = (thing, more = {}) => ({ source: 'rest', things: [].concat(thing), ...more });
export const box = (x = 0, y = 0, w = 200, h = 200) => ({ x, y, w, h });
// A board with n things of all kinds, the same for the same number
export function bigPlan(n, { pictures = 0, seed = 7 } = {}) {
  const d = dice(seed), things = [], words = ['plan', 'later', 'ask the team', 'why not', 'draft', 'two weeks', 'ok', 'colors'], frames = Math.max(1, Math.round(n / 100)), side = Math.ceil(Math.sqrt(frames)), pics = {};
  for (let i = 0; i < frames; i++) things.push({ key: 'f' + i, kind: 'frame', name: 'Part ' + (i + 1), box: box((i % side) * 2600, Math.floor(i / side) * 2600, 2500, 2500), order: i });
  for (let i = 0; i < pictures; i++) pics['p' + i] = { size: 1000 + i };
  while (things.length < n) {
    const i = things.length, parent = 'f' + d.int(frames), at = box(d.int(2200), d.int(2200)), text = `${d.of(words)} ${d.of(words)} ${i}`, kind = d.int(100);
    if (kind < 45) things.push({ key: 't' + i, kind: 'note', parent, box: at, words: text, looks: { fill: d.of(COLORS) }, order: i });
    else if (kind < 65) things.push({ key: 't' + i, kind: 'shape', parent, box: { ...at, w: 240, h: 120 }, turn: d.int(4) ? 0 : d.int(360), words: text, looks: { shape: d.of(['rectangle', 'circle', 'rhombus', 'star']), fill: d.of(COLORS), border: '#1a1a1a', width: 2, size: 18 }, order: i });
    else if (kind < 75) things.push({ key: 't' + i, kind: 'text', parent, box: { ...at, h: 30 }, words: [{ text, bold: d.int(2) === 1 }], looks: { size: 20, color: '#1a1a1a' }, order: i });
    else if (kind < 80) things.push({ key: 't' + i, kind: 'pen', parent, points: Array.from({ length: 80 }, (_, k) => (k % 2 ? 100 + d.int(50) : k * 3)), looks: { color: '#f16c7f', width: 4 }, order: i });
    else if (kind < 82 && pictures) things.push({ key: 't' + i, kind: 'picture', parent, picture: 'p' + d.int(pictures), box: at, order: i });
    else { const some = () => { for (let k = 0; k < 9; k++) { const t = things[d.int(i)]; if (t.kind !== 'line' && t.kind !== 'frame') return t; } return things[0]; }, a = some(), b = some(); things.push({ key: 't' + i, kind: 'line', from: { at: a.key, u: 1, v: 0.5 }, to: { at: b.key, u: 0, v: 0.5 }, looks: { line: d.of(['straight', 'elbow', 'curved']), ends: ['none', 'arrow'], border: '#1a1a1a', width: 2 }, order: i }); }
  }
  return { source: 'rest', relative: true, things, pictures: pics, notes: {}, missing: ['comments'] };
}
const bytes = (...l) => Uint8Array.from(l.flat()), low = (s) => [...Buffer.from(s, 'utf16le')], high = (s) => { const b = Buffer.from(s, 'utf16le'); b.swap16(); return [...b]; }, utf = (s) => [...Buffer.from(s, 'utf8')];
// The same three lines in all the ways programs save them
const C = 'Topic,Says\r\n"Lunch, late","two\nlines and a ""word"""\r\nCafé,=1+1\r\n', S = C.replace('Topic,Says', 'Topic;Says').replace('"Lunch, late",', '"Lunch, late";').replace('Café,', 'Café;'), T = C.replace('Topic,Says', 'Topic\tSays').replace('"Lunch, late",', '"Lunch, late"\t').replace('Café,', 'Café\t');
export const CSV_ROWS = [['Topic', 'Says'], ['Lunch, late', 'two\nlines and a "word"'], ['Café', '=1+1']];
export const CSVS = { 'commas': bytes(utf(C)), 'semicolons': bytes(utf(S)), 'tabs': bytes(utf(T)), 'only line feeds': bytes(utf(C.replace(/\r\n/g, '\n'))), 'old Mac lines': bytes(utf(C.replace(/\r\n/g, '\r').replace('two\nlines', 'two\rlines'))), 'UTF-8 with a mark': bytes(0xef, 0xbb, 0xbf, utf(C)), 'UTF-16 with a mark': bytes(0xff, 0xfe, low(C)), 'UTF-16 the other way round': bytes(0xfe, 0xff, high(C)), 'UTF-16 without a mark': bytes(low(C)), 'old Windows letters': bytes([...Buffer.from(C, 'latin1')]), 'a line that names the separator': bytes(utf('sep=;\r\n' + S)) };
// A real picture of one colour, different for each number
export function png(n, w = 4, h = 4) {
  const part = (t, d) => { const b = Buffer.concat([Buffer.from(t), d]), l = Buffer.alloc(4), c = Buffer.alloc(4); l.writeUInt32BE(d.length); c.writeUInt32BE(zlib.crc32(b)); return Buffer.concat([l, b, c]); }, head = Buffer.alloc(13); head.writeUInt32BE(w); head.writeUInt32BE(h, 4); head[8] = 8; head[9] = 2;
  const row = Buffer.alloc(1 + w * 3); for (let i = 0; i < w; i++) row.set([(n * 40) % 256, 90, (n * 7) % 256], 1 + i * 3); return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), part('IHDR', head), part('IDAT', zlib.deflateSync(Buffer.concat(Array(h).fill(row)))), part('IEND', Buffer.alloc(0))]);
}
