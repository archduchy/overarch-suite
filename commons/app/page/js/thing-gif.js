/* Pictures that move. A GIF is read here, painted anew frame by frame and packed as one moving WebP; no hidden facts stay in it.
   To show one, its frames are taken out again and become plain pictures, so it plays wherever WebP can be shown, without help from the browser. */
const MOST = { frames: 300, side: 800, pixels: 60e6, bytes: 12e6, shown: 20e6 }; // what one moving picture may cost whoever looks at it
const four = (b, i) => String.fromCharCode(b[i], b[i + 1], b[i + 2], b[i + 3]), three = (b, i) => b[i] | (b[i + 1] << 8) | (b[i + 2] << 16), long = (b, i) => (three(b, i) | (b[i + 3] << 24)) >>> 0;
const canvas = (w, h) => { const c = document.createElement('canvas'); c.width = Math.max(1, w); c.height = Math.max(1, h); return c; }, rest = () => new Promise((f) => setTimeout(f, 0));
export const isGif = (b) => four(b, 0) === 'GIF8', isFilm = (b) => b.length > 30 && four(b, 0) === 'RIFF' && four(b, 8) === 'WEBP' && four(b, 12) === 'VP8X' && !!(b[20] & 2);

// ---- a GIF: its frames, each as the whole picture at that moment
function unpack(data, min, size) { // LZW, as GIF has it
  const out = new Uint8Array(size), end = (1 << min) + 1, clear = 1 << min, from = new Uint16Array(4096), last = new Uint8Array(4096), pile = new Uint8Array(4097); for (let i = 0; i < clear; i++) last[i] = i; let bits = 0, n = 0, wide = min + 1, next = end + 1, old = -1, first = 0, at = 0;
  for (let i = 0; i < data.length && at < size;) {
    while (n < wide && i < data.length) { bits |= data[i++] << n; n += 8; } if (n < wide) break; let code = bits & ((1 << wide) - 1); bits >>>= wide; n -= wide; if (code === clear) { wide = min + 1; next = end + 1; old = -1; continue; } if (code === end) break;
    let k = 0, c = code; if (old < 0) { if (code >= clear) return out; out[at++] = first = code; old = code; continue; } if (code > next) return out; if (code === next) { pile[k++] = first; c = old; } while (c >= clear) { pile[k++] = last[c]; c = from[c]; } pile[k++] = first = last[c]; while (k && at < size) out[at++] = pile[--k];
    if (next < 4096) { from[next] = old; last[next++] = first; if (next === 1 << wide && wide < 12) wide++; } old = code;
  } return out;
}
function* readGif(b) { // -> {w, h}, then {ms, pixels} for each frame
  const two = (i) => b[i] | (b[i + 1] << 8), W = two(6), H = two(8); if (!W || !H || W * H > 34e6) throw new Error('big'); yield { w: W, h: H }; let i = 13, table = null; const colours = (n) => { const t = b.subarray(i, i + 3 * n); i += 3 * n; return t; }; if (b[10] & 128) table = colours(2 << (b[10] & 7));
  let all = new Uint8ClampedArray(W * H * 4), ms = 100, clear = -1, drop = 0, before = null; const blocks = () => { const l = []; let n = 0; while (i < b.length && b[i]) { const p = b.subarray(i + 1, i + 1 + b[i]); l.push(p); n += p.length; i += b[i] + 1; } i++; const o = new Uint8Array(n); n = 0; for (const p of l) { o.set(p, n); n += p.length; } return o; };
  while (i < b.length) {
    const k = b[i++]; if (k === 0x3b) return; if (k === 0x21) { const what = b[i++], p = blocks(); if (what === 0xf9 && p.length >= 4) { drop = (p[0] >> 2) & 7; ms = (p[1] | (p[2] << 8)) * 10; if (ms < 20) ms = 100; clear = p[0] & 1 ? p[3] : -1; } continue; } if (k !== 0x2c) return;
    const x = two(i), y = two(i + 2), w = two(i + 4), h = two(i + 6), f = b[i + 8]; i += 9; const own = f & 128 ? colours(2 << (f & 7)) : table, min = b[i++], data = blocks(); if (!own || !w || !h || w * h > 34e6 || min < 2 || min > 8) return; const px = unpack(data, min, w * h); if (drop === 3) before = all.slice();
    const rows = f & 64 ? [[0, 8], [4, 8], [2, 4], [1, 2]].flatMap(([a, s]) => { const l = []; for (let r = a; r < h; r += s) l.push(r); return l; }) : null; for (let r = 0; r < h; r++) { const to = y + (rows ? rows[r] : r); if (to >= H) continue; for (let c = 0; c < w && x + c < W; c++) { const v = px[r * w + c]; if (v === clear || v * 3 + 2 >= own.length) continue; const d = (to * W + x + c) * 4; all[d] = own[v * 3]; all[d + 1] = own[v * 3 + 1]; all[d + 2] = own[v * 3 + 2]; all[d + 3] = 255; } }
    yield { ms, pixels: all }; if (drop === 2) for (let r = y; r < Math.min(H, y + h); r++) all.fill(0, (r * W + x) * 4, (r * W + Math.min(W, x + w)) * 4); else if (drop === 3 && before) { all = before; before = null; } ms = 100; clear = -1; drop = 0;
  }
}

// ---- WebP: the parts of the file
const parts = (b, from = 12, to = b.length) => { const l = []; for (let i = from; i + 8 <= to;) { const n = long(b, i + 4); if (i + 8 + n > to) break; l.push([four(b, i), b.subarray(i + 8, i + 8 + n)]); i += 8 + n + (n & 1); } return l; };
const part = (name, data) => { const o = new Uint8Array(8 + data.length + (data.length & 1)); for (let i = 0; i < 4; i++) o[i] = name.charCodeAt(i); new DataView(o.buffer).setUint32(4, data.length, true); o.set(data, 8); return o; };
const join = (l) => { let n = 0; for (const p of l) n += p.length; const o = new Uint8Array(n); n = 0; for (const p of l) { o.set(p, n); n += p.length; } return o; }, riff = (l) => { const body = join([Uint8Array.from('WEBP', (c) => c.charCodeAt(0)), ...l]); return part('RIFF', body); }, put3 = (o, i, v) => { o[i] = v; o[i + 1] = v >> 8; o[i + 2] = v >> 16; };
const head = (w, h, flags) => { const o = new Uint8Array(10); o[0] = flags; put3(o, 4, w - 1); put3(o, 7, h - 1); return part('VP8X', o); };
const still = (b) => parts(b).filter(([k]) => k === 'ALPH' || k === 'VP8 ' || k === 'VP8L');
// A picture inside must be as big as it says: else a small file could ask for a gigabyte of memory
const fits = ([n, d], w, h) => (n === 'ALPH' ? true : n === 'VP8 ' ? d.length > 9 && ((d[6] | (d[7] << 8)) & 0x3fff) === w && ((d[8] | (d[9] << 8)) & 0x3fff) === h : d.length > 4 && 1 + (d[1] | ((d[2] & 0x3f) << 8)) === w && 1 + ((d[2] >> 6) | (d[3] << 2) | ((d[4] & 15) << 10)) === h) && w * h <= 16e6;
function* cuts(b) { const [W, H] = sizeOf(b); for (const [k, d] of parts(b)) if (k === 'ANMF' && d.length > 24) { const l = parts(d, 16).filter(([n]) => n === 'ALPH' || n === 'VP8 ' || n === 'VP8L'), w = 1 + three(d, 6), h = 1 + three(d, 9); if (l.length && 2 * three(d, 0) + w <= W && 2 * three(d, 3) + h <= H && l.every((p) => fits(p, w, h))) yield { x: 2 * three(d, 0), y: 2 * three(d, 3), w, h, ms: Math.max(20, three(d, 12) || 100), over: !(d[15] & 2), drop: !!(d[15] & 1), blob: new Blob([riff([...(l.some(([n]) => n === 'ALPH') ? [head(w, h, 16)] : []), ...l.map(([n, x]) => part(n, x))])], { type: 'image/webp' }) }; } }

// The frames of either kind, painted on a canvas of this size
async function* paint(b, f, c, k) {
  if (isGif(b)) { const g = readGif(b), { w, h } = g.next().value, raw = canvas(w, h), r = raw.getContext('2d'); for (const { ms, pixels } of g) { r.putImageData(new ImageData(pixels.slice(), w, h), 0, 0); k.clearRect(0, 0, c.width, c.height); k.drawImage(raw, 0, 0, c.width, c.height); yield ms; } return; }
  let old = null; for (const p of cuts(b)) { if (old) k.clearRect(old.x * f, old.y * f, old.w * f, old.h * f); const m = await createImageBitmap(p.blob); if (!p.over) k.clearRect(p.x * f, p.y * f, p.w * f, p.h * f); k.drawImage(m, p.x * f, p.y * f, p.w * f, p.h * f); m.close(); old = p.drop ? p : null; yield p.ms; }
}
const sizeOf = (b) => (isGif(b) ? [b[6] | (b[7] << 8), b[8] | (b[9] << 8)] : [1 + three(b, 24), 1 + three(b, 27)]);
const count = (b) => { let n = 0; if (!isGif(b)) { for (const [k] of parts(b)) if (k === 'ANMF') n++; return n; } let i = 13 + (b[10] & 128 ? 3 * (2 << (b[10] & 7)) : 0); const skip = () => { while (i < b.length && b[i]) i += b[i] + 1; i++; }; while (i < b.length) { const k = b[i++]; if (k === 0x21) { i++; skip(); } else if (k === 0x2c) { n++; const f = b[i + 8]; i += 9 + (f & 128 ? 3 * (2 << (f & 7)) : 0) + 1; skip(); } else break; } return n; }; // without unpacking

// A file -> {blob, w, h, W, H} of a moving WebP, or null: it does not move. An error: it moves, but can't be made into one
export async function film(file, tell = () => {}) {
  if (file.size > 60e6) return null; const b = new Uint8Array(await file.arrayBuffer()); if (b.length < 30 || !(isGif(b) || isFilm(b))) return null; const all = count(b), n = Math.min(MOST.frames, all); if (n < 2) return null; const [W, H] = sizeOf(b); let f = Math.min(1, MOST.side / Math.max(W, H), Math.sqrt(MOST.pixels / (W * H * n)));
  for (let again = 0; again < 4; again++, f *= 0.7) {
    const c = canvas(Math.round(W * f), Math.round(H * f)), k = c.getContext('2d', { willReadFrequently: true }), out = []; k.imageSmoothingQuality = 'high'; let clear = false, size = 0, i = 0;
    for await (const ms of paint(b, f, c, k)) { if (i++ >= n) break; const p = await new Promise((r) => c.toBlob(r, 'image/webp', 0.8)); if (p?.type !== 'image/webp') throw new Error('This browser cannot pack WebP'); const l = still(new Uint8Array(await p.arrayBuffer())); if (l.some(([x]) => x !== 'VP8 ')) clear = true; const d = new Uint8Array(16); put3(d, 6, c.width - 1); put3(d, 9, c.height - 1); put3(d, 12, ms); d[15] = 2; out.push(part('ANMF', join([d, ...l.map(([x, y]) => part(x, y))]))); size += p.size; tell(i / n); if (size > MOST.bytes) break; if (i % 8 === 0) await rest(); }
    if (size > MOST.bytes) continue; if (out.length < 2) throw new Error('The moving picture is damaged'); return { blob: new Blob([riff([head(c.width, c.height, 2 | (clear ? 16 : 0)), part('ANIM', new Uint8Array(6)), ...out])], { type: 'image/webp' }), w: c.width, h: c.height, W, H, ...(all > n ? { cut: [n, all] } : {}) };
  } throw new Error('The moving picture is too big');
}
// To show it: {list: pictures, ends: when each one is over, all}. side: as long as it is shown
export async function reel(blob, side) {
  const b = new Uint8Array(await blob.arrayBuffer()); if (!isFilm(b)) return null; const n = Math.min(MOST.frames, count(b)), [W, H] = sizeOf(b); if (n < 2) return null; const f = Math.min(1, side / Math.max(W, H), Math.sqrt(MOST.shown / (W * H * n))), c = canvas(Math.round(W * f), Math.round(H * f)), k = c.getContext('2d'), list = [], ends = []; let all = 0, whole = f === 1; for await (const ms of paint(b, f, c, k)) { if (list.length >= n) break; list.push(await createImageBitmap(c)); ends.push(all += ms); } return list.length > 1 ? { list, ends, all, whole } : null;
}
