/* Colours of things, and how they look in the light and the dark theme. No drawing in here. */
const NOTE = { yellow: '#ffe27a', lightyellow: '#fff6b8', orange: '#ffc48a', red: '#ff9f9f', pink: '#ffb8dc', lightpink: '#ffe0ef', violet: '#d0bcff', lightblue: '#d6e6ff', blue: '#aecdff', darkblue: '#3d63c9', cyan: '#a5e8f7', teal: '#9fe6e0', lightgreen: '#def6c8', green: '#b9e9a8', darkgreen: '#4a9d5b', gray: '#d8d9df', white: '#ffffff', black: '#26262b' };
export const paper = (c) => NOTE[c] || (c?.[0] === '#' ? c : NOTE.yellow); // a colour is a name or #rrggbb
const HUE = { gray: '#8b8b96', red: '#e5484d', orange: '#f08c1a', yellow: '#e8b90c', green: '#16a34a', teal: '#0aa3b5', blue: '#3f6dff', violet: '#8b5cf6', pink: '#ec4899', white: '#ffffff' };
export const look = { light: false, ink: '#f1f1f5', back: '#111115', card: '#1a1a20', dot: 'rgba(255,255,255,.10)', blue: '#4b76ff' };
export function setLook(light) { Object.assign(look, light ? { light, ink: '#1d1d1f', back: '#f5f5f7', card: '#ffffff', dot: 'rgba(0,0,0,.13)', blue: '#2f5bff' } : { light, ink: '#f1f1f5', back: '#111115', card: '#1a1a20', dot: 'rgba(255,255,255,.10)', blue: '#4b76ff' }); }
const part = (h, i) => parseInt(h.slice(i, i + 2), 16);
export const blend = (a, b, t) => '#' + [1, 3, 5].map((i) => Math.round(part(a, i) * t + part(b, i) * (1 - t)).toString(16).padStart(2, '0')).join('');
export const color = (c) => (!c ? look.ink : c[0] === '#' ? c : c === 'auto' ? look.ink : c === 'none' ? null : c.startsWith('soft') ? blend(HUE[c.slice(4)] || HUE.gray, look.light ? '#ffffff' : '#1a1a20', look.light ? 0.2 : 0.32) : HUE[c] || look.ink);
export const dark = (hex) => part(hex, 1) * 0.3 + part(hex, 3) * 0.59 + part(hex, 5) * 0.11 < 150;
export const glass = (hex, a) => `rgba(${part(hex, 1)},${part(hex, 3)},${part(hex, 5)},${a})`;
const light = (hex) => { const f = (i) => { const v = part(hex, i) / 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }; return f(1) * 0.2126 + f(3) * 0.7152 + f(5) * 0.0722; };
const apart = (a, b) => { const [x, y] = [light(a), light(b)]; return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); }; // the contrast of two colours, 1 to 21
// What lies in a frame that somebody filled stands on that colour, not on the board: where the theme's ink could hardly be seen there, the other one is taken.
// Things with paper of their own (cards, tables, boards, mind maps) keep the theme's.
const BARE = ['text', 'shape', 'pen', 'line', 'img', 'emo'];
export const groundOf = (o, get) => { const F = o.f && BARE.includes(o.t) ? get(o.f) : null; return F?.t === 'frame' && F.fl && F.fl !== 'none' ? color(F.fl) : ''; };
export const inkOf = (o, get) => { const g = groundOf(o, get); if (!g || apart(look.ink, g) >= 3) return look.ink; const other = look.light ? '#f1f1f5' : '#1d1d1f'; return apart(other, g) > apart(look.ink, g) ? other : look.ink; };
export function inked(o, get, run) { const was = look.ink; look.ink = inkOf(o, get); try { return run(); } finally { look.ink = was; } }
const open = (o) => o.fl === 'none' || !o.fl || (o.tr || 0) >= 0.5 || /^brace/.test(o.k || ''); // the board shines through: letters in the colour of the theme
export const textColor = (o) => (o.t === 'note' ? (dark(paper(o.c)) ? '#ffffff' : '#1d1d1f') : o.t === 'text' ? (o.c && o.c !== 'auto' ? color(o.c) : o.bg && o.bg !== 'none' && (o.tr || 0) < 0.5 ? (dark(color(o.bg)) ? '#ffffff' : '#1d1d1f') : look.ink) : o.tc && o.tc !== 'auto' ? color(o.tc) : open(o) ? look.ink : dark(color(o.fl)) ? '#ffffff' : '#1d1d1f');
export const linkColor = (o) => (dark(textColor(o)) ? '#1f4fd8' : '#9db8ff'); // readable wherever the ordinary letters are
export const markColor = (c) => glass(color(c) || HUE.yellow, 0.42); // under letters that are marked
