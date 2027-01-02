// node tools/look/make-icons.mjs : writes app/out/renderer/look/icons.css, the icons the app's own css draws. Most as masks, so they take the colour of the text; those of
// the timeline's rows as pictures in the colours of the kit, because a mask costs the graphics card a layer of its own and the rows are drawn again in every frame.
// Lucide (https://lucide.dev, ISC License, Copyright (c) Lucide Icons and Contributors; some shapes from Feather, MIT License, Copyright (c) Cole Bemis), from the copy Emboss has on this PC.
import fs from 'node:fs';
const L = JSON.parse(fs.readFileSync('D:/claude/design app/open-pencil/node_modules/@iconify-json/lucide/icons.json', 'utf8'));
const MAP = { solo: 'circle-dot', shy: 'eye-closed', closed: 'chevron-right', open: 'chevron-down', stopwatch: 'timer', key: 'diamond', prev: 'chevron-left', next: 'chevron-right',
  warn: 'triangle-alert', play: 'play', stop: 'square', check: 'check', edit: 'pencil', razor: 'scissors', slip: 'move-horizontal', x: 'x', dot: 'circle', eye: 'eye', unseen: 'eye-off', lock: 'lock', unlock: 'lock-open',
  pick: 'mouse-pointer-2', brush: 'brush', eraser: 'eraser', fill: 'paint-bucket', pipette: 'pipette', hand: 'hand', plus: 'plus', sound: 'volume-2', camera: 'video' };
const SOLID = new Set(['play', 'stop', 'dot']); // drawn filled
const body = (n) => (L.icons[n] ?? L.icons[L.aliases[n].parent]).body;
const uri = (n, fill, colour = '#000') => `url("data:image/svg+xml,${encodeURIComponent(`<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' width='24' height='24' fill='none' stroke='${colour}' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'><g fill='${fill ? colour : 'none'}'>${body(n).replace(/ (fill|stroke|stroke-width|stroke-linecap|stroke-linejoin)="[^"]*"/g, '').replaceAll('"', "'")}</g></svg>`).replace(/%20/g, ' ').replace(/%3D/g, '=').replace(/%2F/g, '/').replace(/%3A/g, ':')}")`;
const out = Object.entries(MAP).map(([k, n]) => ` --i-${k}:${uri(n, SOLID.has(k))};`);
out.push(` --i-keyon:${uri('diamond', true)};`);
// the rows' icons: at rest --mute, under the pointer --ink, and on
const ROWS = { solo: 'orange', shy: 'orange', stopwatch: 'blue', keyon: 'blue', warn: 'orange', closed: null, open: null, prev: null, next: null, key: null, eye: null, unseen: null, lock: 'orange', unlock: null };
const kit = fs.readFileSync(new URL('../../app/out/renderer/kit/suite.css', import.meta.url), 'utf8'), block = (sel) => { const at = kit.indexOf(sel + '{color-scheme'); return kit.slice(at, kit.indexOf('}', at)); };
const token = (n, light) => ((light && block(':root.light').match(new RegExp(`--${n}:([^;]+)`))) || block(':root').match(new RegExp(`--${n}:([^;]+)`)))[1];
const rows = (light) => Object.entries(ROWS).flatMap(([k, on]) => (k === 'keyon' || k === 'warn' ? [on] : ['mute', 'ink', ...(on ? [on] : [])]).map((c) => ` --p-${k}-${c}:${uri(k === 'keyon' ? 'diamond' : MAP[k], k === 'keyon', token(c, light))};`)).join('\n');
fs.writeFileSync(new URL('../../app/out/renderer/look/icons.css', import.meta.url), `/* Lucide (https://lucide.dev, ISC License, Copyright (c) Lucide Icons and Contributors; some shapes from Feather, MIT License, Copyright (c) Cole Bemis).\n   --i-: masks, they take the colour of the text. --p-: pictures in the kit's colours, for the timeline's rows. Made by tools/look/make-icons.mjs, never by hand. */\n:root{\n${out.join('\n')}\n${rows(false)}\n}\n:root.light{\n${rows(true)}\n}\n`);
console.log(out.length, 'icons');
