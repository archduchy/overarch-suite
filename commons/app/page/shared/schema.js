/* The rules of a board: which objects exist, which values they may hold and what one edit does. The host and every
   browser use this same file, so both sides always come to the same result. Nothing in here touches the page or the disk. */

export const PROTOCOL = 1; // raise it when an old open page can no longer talk to a new host

export const LIMITS = {
  text: 6000,            // letters in one note, text or shape
  title: 120,            // frame titles, line labels
  comment: 2000,
  name: 40,              // a person's name
  boardName: 80,
  stroke: 100,          // width of a line, a pen stroke or a border
  points: 1200,          // points in one pen stroke
  opsPerEdit: 1000,      // steps in one edit; the page splits bigger ones
  editBytes: 400_000,    // one message from a guest
  objects: 30_000,       // on one board; measured, see docs/objects.md
  weight: 12_000_000,    // rough size of one board in bytes
  guestShare: 0.9,       // guests stop at 90 % of both, so the host always has room left
  mindDepth: 200, cells: 2500,        // nodes of a mind map one below the other
  frameDepth: 5,         // frames in one another
  coord: 5_000_000,
  votes: 99,
  imageLong: 8192, imageSide: 4096, imageBytes: 30_000_000, assetsPerBoard: 150_000_000, // a picture: its long and its short side, at most
};
export const picFits = (w, h) => w > 0 && h > 0 && Math.max(w, h) <= LIMITS.imageLong && Math.min(w, h) <= LIMITS.imageSide;

export const NOTE_COLORS = ['yellow', 'lightyellow', 'orange', 'red', 'pink', 'lightpink', 'violet', 'lightblue', 'blue', 'darkblue', 'cyan', 'teal', 'lightgreen', 'green', 'darkgreen', 'gray', 'white', 'black'];
export const INKS = ['auto', 'gray', 'red', 'orange', 'yellow', 'green', 'teal', 'blue', 'violet', 'pink', 'white'];
export const FILLS = ['none', ...INKS, 'softgray', 'softred', 'softorange', 'softyellow', 'softgreen', 'softteal', 'softblue', 'softviolet', 'softpink'];
export const SHAPES = ['rect', 'round', 'ellipse', 'diamond', 'triangle', 'hexagon', 'parallelogram', 'cylinder', 'star', 'bubble', 'arrow',
  'arrowleft', 'arrowboth', 'trapezoid', 'pentagon', 'octagon', 'cross', 'cloud', 'braceleft', 'braceright', 'process', 'document', 'documents', 'manual', 'delay', 'display', 'offpage',
  'bpstart', 'bpmid', 'bpend', 'bptime', 'bpmail', 'bpgate', 'bpone', 'bpall', 'bpany', 'bpsub', 'bpdata', 'bpnote']; // bp...: for drawing how work runs (BPMN)
export const FONTS = ['', 'serif', 'mono', 'hand', 'round', 'narrow']; // '' = the normal one; only fonts every PC has
export const CAPS = ['none', 'arrow', 'dot', 'open arrow', 'open triangle', 'diamond', 'open diamond', 'open dot', 'one', 'many', 'one or many', 'none or many', 'only one', 'none or one']; // a line's ends, by number
// What the host lets people do on a board. The first value is how it is when the host has chosen nothing.
export const MAY = {
  save: ['all', 'edit', 'host'], // who gets the buttons to save, copy and take things out. It hides buttons, nothing more: who can see a board can copy it
  lead: ['edit', 'host'],        // who runs timer, voting, private notes and "bring everyone"
  lock: [1, 0],                  // guests may lock and unlock
  back: [1, 0],                  // guests may bring back what was taken away
  react: [1, 0],                 // reactions
  priv: [0, 1],                  // others than its starter may end private notes
  name: [1, 0],                  // ask visitors for a name
}; // 'host' always means the host and the co-hosts
export const cleanMay = (raw) => { if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null; const out = {}; for (const k of Object.keys(raw)) { if (!Object.hasOwn(MAY, k) || !MAY[k].includes(raw[k])) return null; out[k] = raw[k]; } return Object.keys(out).length ? out : null; };
export const allMay = (set) => Object.fromEntries(Object.keys(MAY).map((k) => [k, MAY[k].includes(set?.[k]) ? set[k] : MAY[k][0]]));
export const SETTINGS = 'board-settings'; // the one object that holds the board's own settings

const ID = /^[A-Za-z0-9_-]{6,24}$/, HASH = /^[0-9a-f]{64}$/;
export const EVERYONE = 'everyone', ANON = 'nobody-known'; // among the people named with @: all of them; as writer of something: a name hidden for good
export const isId = (s) => typeof s === 'string' && ID.test(s) && !(s in Object.prototype); // "__proto__" is nobody's id
export const isHash = (s) => typeof s === 'string' && HASH.test(s);

// ---- one check per kind of value: gives the clean value, or undefined when it is not allowed
const num = (min, max, step = 100) => (v) => (typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max ? Math.round(v * step) / step + 0 : undefined);
const one = (list) => { const set = new Set(list); return (v) => (set.has(v) ? v : undefined); };
const flag = one([0, 1]);
// Text stays text: no control characters except line break and tab, no halves of a letter pair.
export function cleanText(v, max, lines = true) {
  if (typeof v !== 'string' || v.length > max * 2) return undefined;
  let s = v.replace(/\r\n?/g, '\n').replace(lines ? /[\u0000-\u0008\u000b-\u001f\u007f\u2028\u2029\ufeff]/g : /[\u0000-\u001f\u007f\u2028\u2029\ufeff\u202a-\u202e\u2066-\u2069]/g, lines ? '' : ' ');
  s = s.replace(/[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g, '');
  if (s.length > max) { s = s.slice(0, max); if (/[\ud800-\udbff]$/.test(s)) s = s.slice(0, -1); }
  return s;
}
const text = (max, lines) => (v) => cleanText(v, max, lines);
const ref = (v) => (v === '' || isId(v) ? v : undefined);
const C = LIMITS.coord, xy = num(-C, C), size = num(1, 200_000), font = (v) => (v === 0 ? 0 : num(4, 2000)(v));
// One end of a line. o: the object it holds on to ('' = none); u, v: where on it (0 to 1, or -1 = the nearest side);
// x, y: the place when it holds on to nothing, or when that object is gone.
function end(v) {
  if (!v || typeof v !== 'object') return undefined;
  const o = ref(v.o), x = xy(v.x), y = xy(v.y), u = v.u === -1 ? -1 : num(0, 1, 1000)(v.u), w = v.v === -1 ? -1 : num(0, 1, 1000)(v.v);
  return [o, x, y, u, w].includes(undefined) ? undefined : { o, x, y, u, v: w };
}
function points(v) {
  if (!Array.isArray(v) || v.length < 2 || v.length > LIMITS.points * 2 || v.length % 2) return undefined;
  const out = new Array(v.length);
  for (let i = 0; i < v.length; i++) { const n = v[i]; if (typeof n !== 'number' || !(n >= 0 && n <= 1_000_000)) return undefined; out[i] = Math.round(n); }
  return out;
}

const place = { x: xy, y: xy }, box = { ...place, w: size, h: size };
const layer = { z: num(-1e12, 1e12, 1e6), f: ref, g: ref, lk: one([0, 1, 2]) };
// Colours are names, so that they fit light and dark; a colour of one's own is #rrggbb.
const colour = (list) => { const known = one(list); return (v) => known(v) ?? (typeof v === 'string' && /^#[0-9a-f]{6}$/.test(v) ? v : undefined); };
const ink = colour(INKS), fill = colour(FILLS), paper = colour(NOTE_COLORS), align = one(['l', 'c', 'r']), dash = one([0, 1, 2]), THICK = [0.5, 200], thick = (v) => { const n = num(...THICK)(v); return n === undefined ? n : Math.max(1, Math.min(LIMITS.stroke, n)); }; // 1 to 100; a value from 0.5 to 200 becomes the nearest one
const part = num(0, 1, 1000), many = (max, f) => (v) => { if (!Array.isArray(v) || v.length > max) return undefined; const out = v.map(f); return out.includes(undefined) ? undefined : out; };
// maybe: parts that may be missing, [check, value when missing]; that value is never kept
const thing = (fields, maybe = {}) => (v) => { if (!v || typeof v !== 'object') return undefined; const out = {}; for (const k in fields) { out[k] = fields[k](v[k]); if (out[k] === undefined) return undefined; } for (const k in maybe) if (v[k] !== undefined) { const x = maybe[k][0](v[k]); if (x === undefined) return undefined; if (x !== maybe[k][1]) out[k] = x; } return out; };
// A link: a web page, a mail address or an object of this board (#id). Nothing else, above all no script.
export const link = (v) => (v === '' || (typeof v === 'string' && v.length <= 2000 && (/^https?:\/\/[^\s<>"'`\\]+$/i.test(v) || /^mailto:[^\s<>"'`\\]+$/i.test(v) || /^#[A-Za-z0-9_-]{6,24}$/.test(v))) ? v : undefined);
// Parts of a text that look different: [from, to, 1 bold | 2 italic | 4 underlined | 8 struck through, link, colour, marker colour], in order, not overlapping
function runs(v) {
  if (!Array.isArray(v) || v.length > 200) return undefined; const out = []; let at = 0;
  for (const r of v) {
    if (!Array.isArray(r) || r.length < 3 || r.length > 6) return undefined; const [a, b, k, l = '', c = '', m = ''] = r;
    if (!Number.isInteger(a) || !Number.isInteger(b) || a < at || b <= a || b > LIMITS.text || !Number.isInteger(k) || k < 0 || k > 15 || link(l) === undefined || (c !== '' && ink(c) === undefined) || (m !== '' && ink(m) === undefined)) return undefined;
    const n = [a, b, k, l, c, m]; while (n.length > 3 && n[n.length - 1] === '') n.pop(); out.push(n); at = b;
  }
  return out;
}
const day = (v) => (v === '' || (typeof v === 'string' && /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.test(v)) ? v : undefined);
const short = (v) => (typeof v === 'string' && /^[A-Za-z0-9_-]{4}$/.test(v) ? v : undefined), emoji = (v) => { const s = cleanText(v, 16, false); return s && s.trim() ? s : undefined; };
const apart = (n, f) => (v) => { const l = many(n, f)(v); return l && new Set(l.map((c) => c.i)).size === l.length ? l : undefined; }; // columns and rows: no short id twice, or one cell would stand in many places
const four = (min, max) => (v) => (Array.isArray(v) && !v.length ? [] : Array.isArray(v) && v.length === 4 ? many(4, num(min, max, 1000))(v) : undefined);
const off = (list) => one(['', ...list]), orNone = (f) => (v) => (v === '' ? '' : f(v));

const words = { tx: text(LIMITS.text), fs: font, al: align, b: flag, i: flag };
// [check, value when it is left out]
const D = { z: 0, f: '', g: '', lk: 0, tx: '', fs: 0, al: 'c', b: 0, i: 0, da: 0, sw: 2, r: 0 };
// `more`: fields most objects don't use. They are only there when set: [check, what a missing one means].
const turn = { rot: [(v) => { const n = num(-360_000, 360_000, 10)(v); return n === undefined ? undefined : Math.round((((n % 360) + 360) % 360) * 10) / 10 % 360; }, 0] }; // degrees, clockwise, around the middle
const edges = { oc: [orNone(ink), ''], ow: [(v) => (v === 0 ? 0 : num(1, LIMITS.stroke)(v)), 0] }; // the outline of a stroke: its colour ('' none) and its width on each side (0: 2)
const see = { tr: [part, 0] }, goes = { url: [link, ''] }, tags = { tg: [many(8, (v) => (isId(v) ? v : undefined)), []] }; // tr: how much shines through
const rich = { rt: [runs, []], u: [flag, 0], xs: [flag, 0], ff: [one(FONTS), ''], lh: [(v) => (v === 0 ? 0 : num(0.8, 3)(v)), 0], va: [one(['', 't', 'b']), ''] }; // va '': in the middle; lh 0: normal
const edge = { bc: [orNone(ink), ''], bw: [num(0, LIMITS.stroke), 0], cr: [num(0, 500), 0] };
const said = { mn: [many(20, (v) => (isId(v) ? v : undefined)), []] }; // people named with @
export const TYPES = {
  note: { fields: { ...box, ...layer, ...words, c: paper }, plain: { ...D, w: 200, h: 200, c: 'yellow' },
    more: { ...rich, ...goes, ...tags, sa: [flag, 0], sk: [flag, 0], pv: [flag, 0] } }, // sa: show who wrote it; sk: a stack to take notes from; pv: its text is hidden for now (only the host sets this)
  text: { fields: { ...box, ...layer, ...words, c: ink, aw: flag }, plain: { ...D, w: 200, h: 30, fs: 20, al: 'l', c: 'auto', aw: 1 }, more: { ...turn, ...see, ...rich, ...goes, bg: [orNone(fill), ''] } },
  shape: { fields: { ...box, ...layer, ...words, k: one(SHAPES), fl: fill, st: fill, sw: thick, da: dash, tc: ink }, plain: { ...D, w: 100, h: 100, k: 'rect', fl: 'none', st: 'auto', tc: 'auto', fs: 14 }, more: { ...turn, ...edges, ...see, ...rich, ...goes, sr: [part, 0], cr: edge.cr } }, // sr: how much shines through the border
  line: { fields: { ...layer, a: end, e: end, k: one(['s', 'e', 'c']), ha: num(0, CAPS.length - 1, 1), he: num(0, CAPS.length - 1, 1), c: ink, sw: thick, da: dash, tx: text(LIMITS.title, false), fs: font }, plain: { ...D, k: 'c', ha: 0, he: 1, c: 'auto', fs: 14 },
    more: { ...edges, ...see, pt: [(v) => (Array.isArray(v) && v.length % 2 === 0 ? many(40, xy)(v) : undefined), []], jp: [flag, 0], tp: [num(-0.5, 0.5, 1000), 0], ta: [flag, 0], tc: [orNone(ink), ''], cs: [many(9, thing({ p: num(-0.5, 0.5, 1000), tx: text(LIMITS.title, false) })), []] } }, // pt: bends moved by hand; jp: jumps over other lines; tp: place of the text, 0 = half way; ta: text along the line; cs: more texts
  pen: { fields: { ...box, ...layer, p: points, pw: size, ph: size, c: ink, sw: thick, hl: flag }, plain: { ...D, c: 'auto', sw: 3, hl: 0 }, more: { ...turn, ...edges, ...see, fl: [orNone(fill), ''] } },
  img: { fields: { ...box, ...layer, src: (v) => (isHash(v) ? v : undefined), tx: text(LIMITS.title, false) }, plain: { ...D }, more: { ...turn, ...see, ...goes, ...edge, cp: [(v) => { const c = four(0, 1)(v); return c?.length && !(c[2] > 0 && c[3] > 0) ? undefined : c; }, []], ms: [off(['round', 'ellipse', 'triangle', 'diamond', 'hexagon', 'star']), ''] } }, // tx: what it shows, in words; cp: the part that is seen; ms: cut out as this shape
  frame: { fields: { ...box, ...layer, tx: text(LIMITS.title, false), fl: fill }, plain: { ...D, tx: 'Frame', fl: 'none', w: 800, h: 600 }, more: { hd: [flag, 0], no: [num(-1e9, 1e9, 1e6), 0], nt: [text(LIMITS.comment), ''], ra: [num(0, 10, 1000), 0] } }, // hd: hidden; no: place in the presentation; nt: the presenter's notes; ra: fixed width to height
  emo: { fields: { ...box, ...layer, tx: emoji }, plain: { ...D, tx: '🙂', w: 80, h: 80 }, more: { ...turn, ...goes } },
  card: { fields: { ...box, ...layer, tx: text(500), c: paper }, plain: { ...D, w: 280, h: 120, c: 'white' }, more: { ...goes, ...tags, ds: [text(LIMITS.text), ''], wh: [text(LIMITS.name, false), ''], d1: [day, ''], d2: [day, ''], dn: [flag, 0], col: [orNone(short), ''], no: [num(-1e12, 1e12, 1e6), 0] } }, // f: the kanban it lies in, col: its column, no: its place there
  kan: { fields: { ...box, ...layer, tx: text(LIMITS.title, false), cl: apart(20, thing({ i: short, tx: text(LIMITS.title, false), c: paper }, { mx: [num(0, 999, 1), 0], fd: [flag, 0] })) }, plain: { ...D, tx: 'Kanban', w: 960, h: 560, cl: [] } }, // a column: mx = most cards it should hold (0: any), fd = folded
  tab: { fields: { ...box, ...layer, tx: text(LIMITS.title, false), cl: apart(50, thing({ i: short, w: num(20, 5000) })), rw: apart(200, thing({ i: short, h: num(16, 5000) })) }, plain: { ...D, tx: '', w: 480, h: 160, cl: [], rw: [] }, more: { hd: [flag, 0], bc: edge.bc } }, // hd: the first row is a heading
  cell: { fields: { o: (v) => (isId(v) && v.length <= 16 ? v : undefined), r: short, c: short, tx: words.tx }, plain: { tx: '' }, more: { rt: rich.rt, b: [flag, 0], i: [flag, 0], u: rich.u, xs: rich.xs, al: [off(['l', 'c', 'r']), ''], fs: [font, 0], fl: [orNone(fill), ''], tc: [orNone(ink), ''], cw: [num(0, 50, 1), 0], ch: [num(0, 200, 1), 0] } }, // cw, ch: covers this many columns and rows
  node: { fields: { ...box, ...layer, ...words, p: ref, no: num(-1e12, 1e12, 1e6), c: ink }, plain: { ...D, p: '', no: 0, w: 140, h: 40, fs: 16, c: 'auto' }, more: { ...rich, ...goes, sd: [one([-1, 0, 1]), 0], cd: [flag, 0], fr: [flag, 0] } }, // a mind map: p is the node above; sd: side; cd: branch folded in; fr: placed by hand
  tag: { fields: { tx: text(30, false), c: paper }, plain: { tx: '', c: 'gray' } },
  set: { fields: {}, plain: {}, more: { bg: [orNone(fill), ''], gr: [one([0, 1, 2]), 0], sv: [four(-C, C), []] } }, // the board's settings: background, 1 dots 2 lines 0 as each likes, first view
  rea: { fields: { o: (v) => (isId(v) ? v : undefined), e: emoji }, plain: {} },
  say: { fields: { tx: text(1000) }, plain: {}, more: said },
  cmt: { fields: { ...place, o: ref, tx: text(LIMITS.comment), ok: flag }, plain: { o: '', ok: 0 }, more: said },
  msg: { fields: { th: (v) => (isId(v) ? v : undefined), tx: text(LIMITS.comment) }, plain: {}, more: said },
};
for (const T of Object.values(TYPES)) T.more ||= {};
export const isTalk = (t) => t === 'cmt' || t === 'msg' || t === 'say' || t === 'rea'; // comments, answers, chat, reactions: only their writer or the host changes them
// Does this person follow a comment? By themselves: whoever began it or is named in it. on, off: what they chose themselves.
export const follows = (who, cmt, answers, on = [], off = []) => !off.includes(cmt.id) && (on.includes(cmt.id) || cmt.by === who || !!cmt.mn?.includes(who) || answers.some((a) => a.mn?.includes(who)));
// In how many things something lies, one in the other (`f`). Infinity: in a ring
export function depth(get, o) { let n = 0; for (let at = o; at.f;) { const up = get(at.f); if (!up) break; if (up.id === o.id || ++n > 20) return Infinity; at = up; } return n; }
export const depthOf = (t) => (t === 'frame' ? LIMITS.frameDepth - 1 : LIMITS.frameDepth + 1); // how deep it may lie: a card in a kanban in the innermost frame
export const isSpot = (t) => t === 'cell' || t === 'set'; // there is one place for it: adding it where it already is changes it
export const cellId = (tab, r, c) => tab + r + c;
const fits = (o) => (o.t === 'cell' ? o.id === cellId(o.o, o.r, o.c) : o.t === 'set' ? o.id === SETTINGS : o.id !== SETTINGS);
export const tooMany = (o) => o.t === 'tab' && o.cl.length * o.rw.length > LIMITS.cells; // places in a table
const isEmpty = (v) => v === 0 || v === '' || (Array.isArray(v) && !v.length);
// What a field is worth when the object doesn't have it
export const empty = (t, k) => TYPES[t]?.more[k]?.[1];
const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);

// A whole new object out of whatever came in: only known fields, each one checked. Null when something is wrong.
// kept: it was saved by an older version, so its stroke may be thinner or thicker than what may be made now
export function cleanObject(raw, kept = false) {
  if (!raw || typeof raw !== 'object' || !own(raw, 'id') || !isId(raw.id) || typeof raw.t !== 'string' || !own(TYPES, raw.t)) return null;
  const T = TYPES[raw.t], out = { id: raw.id, t: raw.t };
  for (const k in T.fields) {
    const v = own(raw, k) ? (kept === true && k === 'sw' ? num(...THICK) : T.fields[k])(raw[k]) : T.plain[k];
    if (v === undefined) return null;
    out[k] = v;
  }
  for (const k in T.more) if (own(raw, k)) { const v = T.more[k][0](raw[k]); if (v === undefined) return null; if (!isEmpty(v)) out[k] = v; }
  if ((isTalk(raw.t) && raw.t !== 'rea' && !out.tx.trim()) || !fits(out) || tooMany(out)) return null;
  if (own(raw, 'by') && isId(raw.by)) out.by = raw.by; // the host overwrites both
  if (own(raw, 'at') && Number.isSafeInteger(raw.at)) out.at = raw.at;
  return out;
}
export function cleanProps(type, raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const T = TYPES[type], out = {}; let n = 0;
  for (const k of Object.keys(raw)) {
    const check = own(T.fields, k) ? T.fields[k] : own(T.more, k) ? T.more[k][0] : null; if (!check) return null;
    const v = check(raw[k]); if (v === undefined) return null;
    out[k] = v; n++;
  }
  if ((isTalk(type) && own(out, 'tx') && !out.tx.trim()) || (type === 'cell' && (own(out, 'o') || own(out, 'r') || own(out, 'c')))) return null;
  return n ? out : null;
}

// ---- an edit is a list of steps: ['+', object], ['=', id, {field: value}], ['-', id]
// What a step does to a board (a Map of objects). Objects are never changed in place: a list taken earlier stays true.
export function apply(map, step) {
  const [k, a, b] = step;
  if (k === '+') { if (!map.has(a.id)) map.set(a.id, a); }
  else if (k === '=') { const o = map.get(a); if (o) map.set(a, { ...o, ...b }); }
  else if (k === '-') map.delete(a);
}
export const stepId = (s) => (s[0] === '+' ? s[1].id : s[1]);
export const runWeight = (l, size = bytesOf) => { let n = 0; if (l) for (const r of l) n += 40 + (r[3] ? size(r[3]) : 0); return n; }; // parts of a text; a link in them can be long
// Roughly the bytes of a text on the disk: plain letters with what stands around them, others with the two to four bytes each of them takes
const PLAIN = /^[\x00-\x7f]*$/;
export const bytesOf = (s) => { const n = s.length * 1.5; if (PLAIN.test(s)) return n; let m = 0; for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); m += c < 0x80 ? 1 : c < 0x800 || (c >= 0xd800 && c < 0xe000) ? 2 : 3; } return Math.max(n, m); };
const titles = (l, size) => { let n = 0; for (const c of l) if (c.tx) n += size(c.tx); return n; };
export const lettersOf = (s) => s.length * 1.5; // how hosts up to 1.5.0 count: a board they let grow can weigh twice as much in bytes
export const weight = (o, size = bytesOf) => 160 + (o.tx ? size(o.tx) : 0) + (o.p ? o.p.length * 5 : 0) + (o.t === 'line' ? 120 : 0) + runWeight(o.rt, size) + (o.ds ? size(o.ds) : 0) + (o.nt ? size(o.nt) : 0) + (o.url ? size(o.url) : 0) + (o.cl ? o.cl.length * 60 + titles(o.cl, size) : 0) + (o.rw ? o.rw.length * 30 + o.rw.length * o.cl.length * 16 : 0) + (o.pt ? o.pt.length * 8 : 0) + (o.cs ? o.cs.length * 50 + titles(o.cs, size) : 0) + (o.mn ? o.mn.length * 25 : 0) + (o.tg ? o.tg.length * 25 : 0) + (o.t === 'img' ? 70 : 0);

// Mind maps: the nodes that lie too deep and have to come loose, so that no branch is longer than LIMITS.mindDepth. of: only the maps these ids are in; without it, all.
export function tooDeep(nodes, of) {
  const all = new Map(), kids = new Map(), out = [], seen = new Set(); for (const o of nodes) if (o.t === 'node') { all.set(o.id, o); if (o.p) { const l = kids.get(o.p); if (l) l.push(o.id); else kids.set(o.p, [o.id]); } }
  for (const id of of || all.keys()) {
    if (seen.has(id) || !all.has(id)) continue; const up = new Set(); let top = all.get(id); while (!up.has(top.id) && all.has(top.p)) { up.add(top.id); top = all.get(top.p); } // round and round: any of the ring will do
    let row = [top.id]; seen.add(top.id); for (let deep = 1; row.length; deep++) { const next = []; for (const i of row) for (const k of kids.get(i) || []) if (!seen.has(k)) { seen.add(k); next.push(k); } if (deep === LIMITS.mindDepth) { out.push(...next); deep = 0; } row = next; }
  } return out;
}

// What the board looks like as one text, for comparing two boards
export function fingerprint(map) {

  const sorted = (v) => (Array.isArray(v) ? v.map(sorted) : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, sorted(v[k])])) : v);
  return [...map.values()].sort((p, q) => (p.id < q.id ? -1 : 1)).map((o) => JSON.stringify(sorted(o))).join('\n');
}

export const cleanName = (v) => { const s = cleanText(v, LIMITS.name, false); return s === undefined ? '' : s.replace(/\s+/g, ' ').trim().slice(0, LIMITS.name); };
export const cleanBoardName = (v) => { const s = cleanText(v, LIMITS.boardName, false); return s === undefined ? '' : s.replace(/\s+/g, ' ').trim(); };

const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
export function newId(n = 12) { const b = crypto.getRandomValues(new Uint8Array(n)); let s = ''; for (const x of b) s += LETTERS[x & 63]; return s; }
