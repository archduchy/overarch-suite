/* A PDF made on this page: one page for each frame in its order, or one page with the whole board. A page is a drawing written down by thing-vector.js
   ({ops}: real words, shapes, links) or just a picture ({jpg}). Words and addresses go in as numbers only, so nothing in them can end a string or begin a command. */
const enc = new TextEncoder(), r = (v) => Math.round(v * 100) / 100 || 0, hexOf = (b) => { let s = ''; for (const v of b) s += v.toString(16).padStart(2, '0'); return s.toUpperCase(); };
const wide = (t) => { let s = 'FEFF'; for (let i = 0; i < t.length; i++) s += t.charCodeAt(i).toString(16).padStart(4, '0'); return s.toUpperCase(); };
const MORE = '€\0‚ƒ„…†‡ˆ‰Š‹Œ\0Ž\0\0‘’“”•–—˜™š›œ\0žŸ'; // what the letters 128 to 159 are in a PDF's plain fonts
export const plainOf = (t) => { const o = []; for (const c of t) { const n = c.codePointAt(0), i = n > 0 ? MORE.indexOf(c) : -1; if ((n >= 32 && n < 127) || (n >= 160 && n < 256)) o.push(n); else if (i >= 0) o.push(128 + i); else return null; } return o; }; // -> its bytes, or null: a letter those fonts do not have
export const pieces = (t) => { const l = []; for (const { segment: g } of new Intl.Segmenter('en', { granularity: 'grapheme' }).segment(t)) { const y = !!plainOf(g), e = l[l.length - 1]; if (e && e[1] === y) e[0] += g; else l.push([g, y]); } return l; }; // -> [[text, whether it is plain]]
export const faceOf = (p) => { const k = /mono/i.test(p.fam) ? 2 : /^Georgia|(^|,)serif/i.test(p.fam) ? 1 : 0; return k * 4 + (p.heavy >= 600 ? 1 : 0) + (p.slant ? 2 : 0); };
export const FACES = ['Helvetica', 'Helvetica-Bold', 'Helvetica-Oblique', 'Helvetica-BoldOblique', 'Times-Roman', 'Times-Bold', 'Times-Italic', 'Times-BoldItalic', 'Courier', 'Courier-Bold', 'Courier-Oblique', 'Courier-BoldOblique'];
export const nearFont = (p) => `${p.slant ? 'italic ' : ''}${p.heavy >= 600 ? 700 : 400} ${p.size}px ${['Arial,Helvetica,"Liberation Sans"', '"Times New Roman",Times,"Liberation Serif"', '"Courier New",Courier,"Liberation Mono"'][faceOf(p) >> 2]}`; // as wide as the PDF's own font
export function pageSize(w, h) { const k = Math.min(1, 1400 / Math.max(w, h)), f = 0.75; return [Math.max(72, w * f * Math.max(k, 0.0001)), Math.max(72, h * f * Math.max(k, 0.0001))]; } // points; huge boards get a page a reader can still open

// pages: [{pw, ph (points), and jpg, w, h (pixels) or ops, back [r, g, b]}]; pics: id -> {w, h, jpg or rgb, alpha (both packed)}; measure(font, text) -> {width}; pack(bytes) -> packed, if there is one
export async function pdfOf(pages, title = '', { pics = new Map(), measure, pack } = {}) {
  const parts = [], places = []; let size = 0, last = 3; const put = (p) => { const b = typeof p === 'string' ? enc.encode(p) : p; parts.push(b); size += b.length; }, obj = (n, head, data) => { places[n] = size; put(`${n} 0 obj\n${head}\n`); if (data) { put('stream\n'); put(data); put('\nendstream\n'); } put('endobj\n'); }, next = () => ++last;
  const pageNo = pages.map(next), fonts = new Map(), images = new Map(), clear = new Map(), picNo = (id) => { if (!images.has(id)) images.set(id, next()); return images.get(id); }, aNo = (a) => { a = Math.round(a * 100) / 100; if (!clear.has(a)) clear.set(a, clear.size + 1); return clear.get(a); };
  put('%PDF-1.4\n%\u00e2\u00e3\u00cf\u00d3\n'); obj(1, '<< /Type /Catalog /Pages 2 0 R >>'); obj(2, `<< /Type /Pages /Count ${pages.length} /Kids [${pageNo.map((n) => `${n} 0 R`).join(' ')}] >>`); obj(3, `<< /Title <${wide(title)}> /Producer (Commons) >>`); const late = [];
  for (const [i, p] of pages.entries()) {
    const s = [], links = [], X = new Set(), F = new Set(), A = new Set(), H = p.ph; let body;
    if (p.jpg) { const n = next(); body = `q ${r(p.pw)} 0 0 ${r(p.ph)} 0 0 cm /I${n} Do Q`; X.add(n); obj(n, `<< /Type /XObject /Subtype /Image /Width ${p.w} /Height ${p.h} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${p.jpg.length} >>`, p.jpg); }
    else {
      const c = (v) => v.slice(0, 3).map((n) => Math.round((n / 255) * 1000) / 1000).join(' '), d = (w) => w.map(([k, ...v]) => (k === 'Z' ? 'h' : v.map(r).join(' ') + { M: ' m', L: ' l', C: ' c' }[k])).join('\n'), see = (a) => { const n = aNo(a); A.add(n); return `/A${n} gs`; }, rect = (u, l) => links.push([u, Math.min(...l.map((q) => q[0])), H - Math.max(...l.map((q) => q[1])), Math.max(...l.map((q) => q[0])), H - Math.min(...l.map((q) => q[1]))]);
      const line = (o, first, hue) => [first, o.fill ? `${hue || c(o.fill)} rg` : `${hue || c(o.line)} RG ${r(o.lw)} w ${{ butt: 0, round: 1, square: 2 }[o.cap] ?? 0} J ${{ miter: 0, round: 1, bevel: 2 }[o.join] ?? 0} j [${o.dash.map(r).join(' ')}] 0 d`, d(o.d), o.fill ? 'f' : 'S'];
      const form = (body, looks) => { const b = enc.encode(body), n = next(); obj(n, `<< /Type /XObject /Subtype /Form /BBox [0 0 ${r(p.pw)} ${r(H)}] /Group << /S /Transparency /CS /DeviceRGB /I true >> /Resources << /ExtGState << ${looks} >> >> /Length ${b.length} >>`, b); return n; };
      const group = (o) => { // a stroke with its outline: what lies under the stroke is masked out when the stroke lets something through
        const all = [...o.under, ...o.over].map((q) => Math.round(q.a * 100) / 100), looks = [...new Set(all)].map((a, i) => [a, `/B${i}`]), gs = (a) => looks.find(([v]) => v === Math.round(a * 100) / 100)[1] + ' gs', see = o.over.some((q) => q.a < 0.999), mask = see ? form(['1 1 1 rg', `0 0 ${r(p.pw)} ${r(H)} re f`, ...o.over.flatMap((q) => line(q, '', '0 0 0'))].join('\n'), '') : 0;
        return form([...(see ? ['q /M gs'] : []), ...o.under.flatMap((q) => line(q, gs(q.a))), ...(see ? ['Q'] : []), ...o.over.flatMap((q) => line(q, gs(q.a)))].join('\n'), looks.map(([a, k]) => `${k} << /ca ${a} /CA ${a} >>`).join(' ') + (see ? ` /M << /SMask << /Type /Mask /S /Luminosity /G ${mask} 0 R >> >>` : ''));
      };
      s.push(`q 1 0 0 -1 0 ${r(H)} cm`); if (p.back) s.push(`${c(p.back)} rg 0 0 ${r(p.pw)} ${r(H)} re f`); let deep = 0;
      for (const o of p.ops) {
        if (o.k === 'push') { s.push('q'); deep++; } else if (o.k === 'pop') { if (deep) { s.push('Q'); deep--; } } else if (o.k === 'clip') s.push(d(o.d), 'W n'); else if (o.k === 'a') rect(o.url, [[o.box[0], o.box[1]], [o.box[2], o.box[3]]]);
        else if (o.k === 'path') s.push(...line(o, see(o.a)));
        else if (o.k === 'group') { const n = group(o); X.add(n); s.push('q', see(o.a), `/I${n} Do Q`); }
        else if (o.k === 'img') { const q = pics.get(o.pic.id); if (!q || !(o.sw > 0) || !(o.sh > 0)) continue; const n = picNo(o.pic.id), [a, b, e, f, x, y] = o.m, cut = o.sx || o.sy || o.sw !== 1 || o.sh !== 1; X.add(n); s.push('q', see(o.a), `${[a, b, e, f].map((v) => Math.round(v * 1e4) / 1e4).join(' ')} ${r(x)} ${r(y)} cm`); if (cut) s.push('0 0 1 1 re W n', `${1 / o.sw} 0 0 ${1 / o.sh} ${-o.sx / o.sw} ${-o.sy / o.sh} cm`); s.push(`1 0 0 -1 0 1 cm /I${n} Do Q`); }
        else if (o.k === 'text') {
          const [a, b, e, f, x, y] = o.m, all = pieces(o.t); let at = 0; for (const [t, plain] of all) {
            const w = all.length === 1 ? o.w : measure(o.font, t).width, m = `${[a, b].map((v) => Math.round(v * 1e5) / 1e5).join(' ')} ${[-e, -f].map((v) => Math.round(v * 1e5) / 1e5).join(' ')} ${r(x + a * at)} ${r(y + b * at)}`;
            if (plain) { const k = faceOf(o), own = measure(nearFont(o), t).width; if (!fonts.has(k)) fonts.set(k, next()); F.add(k); s.push(see(o.a), `${c(o.fill)} rg BT /F${k} ${r(o.size)} Tf ${r(own ? Math.min(400, (w / own) * 100) : 100)} Tz ${m} Tm <${hexOf(plainOf(t))}> Tj ET`); }
            else { const q = pics.get(wordKey(o, t)); if (q) { const n = picNo(wordKey(o, t)), u = q.box; X.add(n); s.push(`/Span << /ActualText <${wide(t)}> >> BDC q`, see(o.a), `${[a, b, e, f].map((v) => Math.round(v * 1e5) / 1e5).join(' ')} ${r(x + a * at)} ${r(y + b * at)} cm ${r(u.w)} 0 0 ${r(-u.h)} ${r(u.x)} ${r(u.y + u.h)} cm /I${n} Do Q EMC`); } }
            at += w;
          }
          if (o.url) { const q = (u, v) => [x + a * u + e * v, y + b * u + f * v]; rect(o.url, [q(0, -o.size), q(o.w, -o.size), q(o.w, o.size * 0.3), q(0, o.size * 0.3)]); }
        }
      }
      while (deep--) s.push('Q'); s.push('Q'); body = s.join('\n');
    }
    const raw = enc.encode(body), small = pack && raw.length > 400 ? await pack(raw) : null, n = next(); if (small) obj(n, `<< /Filter /FlateDecode /Length ${small.length} >>`, small); else obj(n, `<< /Length ${raw.length} >>`, raw);
    const l = links.slice(0, 5000).map(([u, x1, y1, x2, y2]) => { const k = next(); let to = u; try { to = new URL(u).href; } catch { /* as it is */ } obj(k, `<< /Type /Annot /Subtype /Link /Rect [${r(x1)} ${r(y1)} ${r(x2)} ${r(y2)}] /Border [0 0 0] /A << /S /URI /URI <${hexOf(enc.encode(to))}> >> >>`); return `${k} 0 R`; });
    late.push(() => obj(pageNo[i], `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${r(p.pw)} ${r(p.ph)}] /Resources << /XObject << ${[...X].map((k) => `/I${k} ${k} 0 R`).join(' ')} >> /Font << ${[...F].map((k) => `/F${k} ${fonts.get(k)} 0 R`).join(' ')} >> /ExtGState << ${[...clear].filter(([, k]) => A.has(k)).map(([a, k]) => `/A${k} << /ca ${a} /CA ${a} >>`).join(' ')} >> >>${l.length ? ` /Annots [${l.join(' ')}]` : ''} /Contents ${n} 0 R >>`));
  }
  for (const f of late) f(); for (const [k, n] of fonts) obj(n, `<< /Type /Font /Subtype /Type1 /BaseFont /${FACES[k]} /Encoding /WinAnsiEncoding >>`);
  for (const [id, n] of images) { const q = pics.get(id); let m = 0; if (q.alpha) { m = next(); obj(m, `<< /Type /XObject /Subtype /Image /Width ${q.w} /Height ${q.h} /ColorSpace /DeviceGray /BitsPerComponent 8 /Filter /FlateDecode /Length ${q.alpha.length} >>`, q.alpha); } const b = q.jpg || q.rgb; obj(n, `<< /Type /XObject /Subtype /Image /Width ${q.w} /Height ${q.h} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /${q.jpg ? 'DCTDecode' : 'FlateDecode'}${m ? ` /SMask ${m} 0 R` : ''} /Length ${b.length} >>`, b); }
  const at = size, all = last + 1; put(`xref\n0 ${all}\n0000000000 65535 f \n`); for (let i = 1; i < all; i++) put(String(places[i]).padStart(10, '0') + ' 00000 n \n'); put(`trailer\n<< /Size ${all} /Root 1 0 R /Info 3 0 R >>\nstartxref\n${at}\n%%EOF\n`);
  const out = new Uint8Array(size); let o = 0; for (const p of parts) { out.set(p, o); o += p.length; } return out;
}
export const wordKey = (o, t) => `${o.font}|${o.fill.slice(0, 3)}|${t}`; // letters no plain font has: painted, but they can still be found and copied
