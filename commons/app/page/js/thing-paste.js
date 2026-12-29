/* Text with looks from the clipboard, and to it. What comes in is read by the browser's own parser into a document that runs nothing and
   loads nothing; only words, bold and the like, links and lists are taken from it. Nothing of it ever becomes part of the page. */
import { BOLD, ITALIC, STRIKE, UNDER, address, item, pieces, tidy } from './rich.js';
import { cleanText, LIMITS } from '../shared/schema.js';

const SKIP = /^(SCRIPT|STYLE|HEAD|TITLE|TEMPLATE|NOSCRIPT|SVG|MATH|IFRAME|OBJECT|SELECT|TEXTAREA)$/, BLOCK = /^(P|DIV|H[1-6]|LI|UL|OL|TR|TABLE|BLOCKQUOTE|PRE|SECTION|ARTICLE|HEADER|FOOTER|DL|DT|DD|HR|FIGURE)$/;
const BITS = { B: BOLD, STRONG: BOLD, I: ITALIC, EM: ITALIC, U: UNDER, INS: UNDER, S: STRIKE, STRIKE: STRIKE, DEL: STRIKE, H1: BOLD, H2: BOLD, H3: BOLD, TH: BOLD };
export function fromHtml(html) { // -> {tx, rt} or null
  const doc = new DOMParser().parseFromString(String(html).slice(0, 2_000_000), 'text/html'), rt = []; let tx = '', fresh = true, blank = false, seen = 0;
  const line = () => { tx = tx.replace(/[ \t]+$/, ''); if (tx && !tx.endsWith('\n')) tx += '\n'; fresh = true; blank = false; };
  const put = (s, bits, link, keep) => { s = cleanText(s, LIMITS.text) || ''; if (!keep) { s = s.replace(/[\s\u00a0]+/g, ' '); if ((fresh || tx.endsWith(' ')) && s[0] === ' ') s = s.slice(1); } if (!s) return; const a = tx.length; tx += s; fresh = false; if (bits || link) rt.push([a, tx.length, bits, link]); };
  const walk = (n, bits, link, deep, keep) => {
    if (tx.length > LIMITS.text || seen++ > 60_000) return; if (n.nodeType === 3) { put(n.data, bits, link, keep); return; } if (n.nodeType !== 1) return; const t = n.tagName.toUpperCase(); if (SKIP.test(t)) return; if (t === 'BR') { tx += '\n'; fresh = true; return; }
    const css = n.getAttribute('style') || '', w = /font-weight:\s*(\w+)/i.exec(css)?.[1]; bits |= BITS[t] || 0; if (w) bits = /^(bold|[6-9]\d\d)/i.test(w) ? bits | BOLD : t === 'B' || t === 'STRONG' || /^(normal|[1-5]\d\d)$/i.test(w) ? bits & ~BOLD : bits; if (/font-style:\s*italic/i.test(css)) bits |= ITALIC; if (/text-decoration[^;]*underline/i.test(css) && t !== 'A') bits |= UNDER; if (/text-decoration[^;]*line-through/i.test(css)) bits |= STRIKE; if (/white-space:\s*pre/i.test(css) || t === 'PRE') keep = true;
    if (t === 'A') { const u = address(n.getAttribute('href') || ''); if (u && u[0] !== '#') link = u; } const block = BLOCK.test(t); if (block) line();
    if (t === 'LI') { const ol = n.parentElement?.tagName === 'OL', box = n.querySelector(':scope > input[type=checkbox], :scope > label > input[type=checkbox], :scope > p > input[type=checkbox]'); tx += '  '.repeat(Math.max(0, Math.min(6, deep - 1))) + (box ? (box.hasAttribute('checked') ? '[x] ' : '[ ] ') : ol ? [...n.parentElement.children].filter((x) => x.tagName === 'LI').indexOf(n) + 1 + '. ' : '• '); fresh = true; }
    if (t === 'TD' && n.previousElementSibling) put('\t', 0, '', true); for (const c of n.childNodes) walk(c, bits, link, deep + (t === 'UL' || t === 'OL' ? 1 : 0), keep); if (block) line();
  };
  walk(doc.body, 0, '', 0, false); const end = tx.replace(/\s+$/, '').length, lead = /^\n*/.exec(tx)[0].length; tx = tx.slice(lead, end); if (!tx.trim()) return null; if (tx.length > LIMITS.text) tx = tx.slice(0, LIMITS.text);
  return { tx, rt: tidy(rt.map((r) => [Math.max(0, r[0] - lead), Math.min(tx.length, r[1] - lead), r[2], r[3]]).filter((r) => r[1] > r[0])) };
}
const safe = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
export function toHtml(tx, rt) { // for other programs, on its way out only
  let at = 0; return tx.split('\n').map((l) => { const a = at, it = item(l), n = it ? it.n : 0; at += l.length + 1; const inner = pieces(tx, rt).map((p) => { const f = Math.max(p.from, a + n), t = Math.min(p.to, a + l.length); if (t <= f) return ''; let s = safe(tx.slice(f, t)); if (p.bits & BOLD) s = `<b>${s}</b>`; if (p.bits & ITALIC) s = `<i>${s}</i>`; if (p.bits & UNDER) s = `<u>${s}</u>`; if (p.bits & STRIKE) s = `<s>${s}</s>`; return p.link && p.link[0] !== '#' ? `<a href="${safe(p.link)}">${s}</a>` : s; }).join(''); return `<div>${it ? safe(it.mark) + ' ' : ''}${inner || '<br>'}</div>`; }).join('');
}
export function part(tx, rt, from, to) { return { tx: tx.slice(from, to), rt: tidy(rt.filter((r) => r[1] > from && r[0] < to).map((r) => [Math.max(r[0], from) - from, Math.min(r[1], to) - from, ...r.slice(2)])) }; }
