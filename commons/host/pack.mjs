/* Big JSON without holding everybody up. A board of 50,000 things takes a tenth of a second to write or read in one go, and
   nobody's mouse moves meanwhile. Here it goes in slices of a few milliseconds, with everything else in between.
   The result is ordinary JSON; long lists just have one item per line, so that reading can be sliced as well. */
import zlib from 'node:zlib';

const SLICE = 6, LONG = 200;
const breath = () => new Promise((r) => setImmediate(r));

// -> Buffer. The lists in `v` may not change meanwhile; what is in them never does (objects of a board are replaced, not changed).
export async function pack(v, checked = false) {
  const out = checked ? [Buffer.alloc(9)] : []; let crc = 0, first = true, head = '{', at = performance.now(); const put = (s) => { const b = Buffer.from(s); if (checked) crc = zlib.crc32(b, crc); out.push(b); };
  for (const [k, w] of Object.entries(v)) {
    if (w === undefined) continue;
    head += `${first ? '' : ','}${JSON.stringify(k)}:`; first = false;
    if (!Array.isArray(w) || w.length < LONG) { head += JSON.stringify(w); continue; }
    put(head + '[\n'); head = '';
    for (let i = 0; i < w.length;) {
      let s = ''; const n = Math.min(w.length, i + 50); for (; i < n; i++) s += JSON.stringify(w[i]) + (i < w.length - 1 ? ',\n' : '\n'); put(s);
      if (performance.now() - at > SLICE) { await breath(); at = performance.now(); }
    }
    head = ']';
  }
  put(head + '}'); if (checked) { out[0].write(hex(crc) + '\n', 'latin1'); out.push(Buffer.from('\n')); } return Buffer.concat(out);
}

// text -> the value, or null when it isn't JSON
export async function unpack(text) {
  try {
    if (!text.includes(':[\n')) return JSON.parse(text);
    let rest = '', pos = 0, at = performance.now(); const lists = {};
    for (;;) {
      const a = text.indexOf(':[\n', pos); if (a < 0) { rest += text.slice(pos); break; }
      const stop = text.indexOf('\n]', a + 2); if (stop < 0) return null;
      const l = lists[JSON.parse(/"(?:[^"\\]|\\.)*"$/.exec(text.slice(Math.max(pos, a - 300), a))[0])] = []; rest += text.slice(pos, a) + ':['; pos = a + 3;
      while (pos < stop) {
        let end = text.indexOf('\n', pos + 60_000); if (end < 0 || end > stop) end = stop;
        for (const x of JSON.parse(`[${text.slice(pos, end === stop ? end : end - 1)}]`)) l.push(x); pos = end + 1; // without the comma at its end
        if (performance.now() - at > SLICE) { await breath(); at = performance.now(); }
      }
      pos = stop + 1;
    }
    const v = Object.assign(JSON.parse(rest), lists);
    return v;
  } catch { return null; }
}

// ---- with a check number in front: eight letters, a line break, the text, a line break
const hex = (n) => n.toString(16).padStart(8, '0'), sum = (b) => hex(zlib.crc32(b));
export const seal = (v) => pack(v, true);
export function sealed(b) { return b.length > 9 && b[8] === 10 && sum(b.subarray(9, b[b.length - 1] === 10 ? -1 : undefined)) === b.toString('latin1', 0, 8); }
export async function unseal(b) { try { return sealed(b) ? await unpack(b.toString('utf8', 9, b[b.length - 1] === 10 ? b.length - 1 : b.length)) : null; } catch { return null; } } // also when it is too long to be a text at all
