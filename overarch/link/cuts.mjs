// A text that is shown shortened goes out whole, once, and where it stands goes a mark with the length it may have there. cuts.py
// hides the keys and passwords in the whole text and shortens it then: a piece of a key doesn't look like one any more.
// A session opened with an older version still has its old Python half and doesn't ask for that: it gets the short text itself.
const kept = new Map();
let whole = false;
export const asked = (ask) => { whole = ask.whole === true; };
export const cut = (s, n = 400) => {
  s = String(s ?? '').replace(/[\x01\x02\s]+/g, ' ').trim();
  if (!whole) return s.length > n ? `${s.slice(0, n - 1)}…` : s;
  if (!s) return '';
  if (!kept.has(s)) kept.set(s, kept.size);
  return `\x01${kept.get(s)},${n}\x02`;
};
export const answer = (d) => new Promise((r) => process.stdout.write(JSON.stringify(whole ? { ...d, texts: [...kept.keys()] } : d), r));
