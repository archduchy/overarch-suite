// Writes app/page/icons-board.js: the icons this app needs besides the kit's, from the Lucide set. Run only to add one: node tools/make-icons.mjs [path of lucide icons.json]
import fs from 'node:fs';
const L = JSON.parse(fs.readFileSync(process.argv[2] || 'D:/claude/design app/open-pencil/node_modules/@iconify-json/lucide/icons.json', 'utf8')).icons;
L.bold ??= { body: '<path d="M6 12h9a4 4 0 0 1 0 8H7a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1h7a4 4 0 0 1 0 8"/>' }; // Lucide's own path; this copy of the set has it under no name
L.weights = { body: '<path d="M3 5h18"/><path d="M3 11h18"/><path d="M3 12.4h18"/><path d="M3 18h18"/><path d="M3 19.4h18"/><path d="M3 20.8h18"/>' }; L.dashes = { body: '<path d="M3 12h4"/><path d="M10 12h4"/><path d="M17 12h4"/>' }; // made of Lucide's plain line: three of rising weight, and one in dashes
const MAP = { cursor: 'mouse-pointer-2', hand: 'hand', sticky: 'sticky-note', type: 'type', shapes: 'shapes', connector: 'spline', pen: 'pen-line', marker: 'highlighter', eraser: 'eraser', frame: 'frame', comment: 'message-circle', template: 'layout-template', undo: 'undo-2', redo: 'redo-2',
  share: 'share-2', users: 'users', timer: 'timer', vote: 'vote', map: 'map', copy: 'copy', trash: 'trash', unlock: 'lock-open', bold: 'bold', italic: 'italic', alignl: 'text-align-start', alignc: 'text-align-center', alignr: 'text-align-end', front: 'bring-to-front', sendback: 'send-to-back', group: 'group', ungroup: 'ungroup',
  link: 'link', download: 'download', upload: 'upload', userx: 'user-x', rect: 'square', round: 'squircle', ellipse: 'circle', diamond: 'diamond', triangle: 'triangle', hexagon: 'hexagon', cylinder: 'cylinder', bubble: 'message-square', bigarrow: 'arrow-big-right', follow: 'eye', bring: 'megaphone', offline: 'wifi-off', palette: 'palette',
  history: 'rotate-ccw', home: 'house', fit: 'fullscreen', screen: 'expand', keyboard: 'keyboard', mouse: 'mouse', straight: 'minus', elbow: 'corner-down-right', arrowend: 'move-right', distribute: 'align-horizontal-distribute-center', alignleft: 'align-start-vertical', aligncenter: 'align-center-vertical', alignright: 'align-end-vertical', aligntop: 'align-start-horizontal', alignmiddle: 'align-center-horizontal', alignbottom: 'align-end-horizontal', tidy: 'layout-grid', send: 'send', globe: 'globe', wifi: 'wifi', send2: 'send-horizontal', dash: 'dashes', weight: 'weights', key: 'key-round',
  underline: 'underline', strike: 'strikethrough', bullets: 'list', numbers: 'list-ordered', checks: 'list-checks', valigntop: 'align-vertical-justify-start', valignmiddle: 'align-vertical-justify-center', valignbottom: 'align-vertical-justify-end', smileadd: 'smile-plus', crop: 'crop', tag: 'tag', lasso: 'lasso', cuteraser: 'scissors', smartpen: 'wand-sparkles', turn: 'rotate-cw', openlink: 'external-link', stack: 'layers', fan: 'grid-2x2', author: 'user-round-pen', markerpen: 'highlighter', jumps: 'waypoints', shapecut: 'squircle-dashed', seethrough: 'blend', hide: 'eye-off', grip: 'grip-vertical', textalong: 'baseline', bend: 'spline-pointer', swapends: 'arrow-left-right', ratio: 'ratio', columns: 'columns-3', heart: 'heart', search2: 'search', pipette: 'pipette', zoomin: 'zoom-in' };
const gone = Object.values(MAP).filter((l) => !L[l]); if (gone.length) { console.log('not there:', gone.map((g) => g + ' (' + Object.keys(L).filter((k) => k.includes(g.split('-')[0])).slice(0, 14).join(' ') + ')').join('\n')); process.exit(1); }
const n = (x) => String(+(+x).toFixed(3));
function paths(name) {
  const body = (L[name] || (() => { throw new Error('no icon ' + name); })()).body, out = [];
  for (const [, tag, rest] of body.matchAll(/<(path|circle|rect|ellipse|line)\b([^>]*)>/g)) {
    const a = Object.fromEntries([...rest.matchAll(/([a-z0-9-]+)="([^"]*)"/g)].map((m) => [m[1], m[2]]));
    if (tag === 'path') out.push(a.d); else if (tag === 'line') out.push(`M${n(a.x1)} ${n(a.y1)}L${n(a.x2)} ${n(a.y2)}`);
    else if (tag !== 'rect') { const r = +(a.r || a.rx), q = +(a.r || a.ry); out.push(`M${n(a.cx - r)} ${n(a.cy)}a${n(r)} ${n(q)} 0 1 0 ${n(2 * r)} 0a${n(r)} ${n(q)} 0 1 0-${n(2 * r)} 0`); }
    else { const w = +a.width, h = +a.height, r = +(a.rx || a.ry || 0), x = +(a.x || 0), y = +(a.y || 0), c = (dx, dy) => (r ? `a${n(r)} ${n(r)} 0 0 1 ${n(dx)} ${n(dy)}` : ''); out.push(`M${n(x + r)} ${n(y)}h${n(w - 2 * r)}${c(r, r)}v${n(h - 2 * r)}${c(-r, r)}h${n(2 * r - w)}${c(-r, -r)}v${n(2 * r - h)}${c(r, -r)}z`); }
  }
  if (!out.length || /transform=|<(poly|text|use)/.test(body) || out.length !== (body.match(/<(path|circle|rect|ellipse|line)\b/g) || []).length) throw new Error(name + ': a shape this script does not convert');
  return out;
}
fs.writeFileSync(new URL('../app/page/icons-board.js', import.meta.url), `'use strict';
/* More icons for the kit's set: Lucide (https://lucide.dev, ISC License, Copyright (c) Lucide Icons and Contributors; some shapes from Feather, MIT License, Copyright (c) Cole Bemis). Made by tools/make-icons.mjs, never by hand. */
Object.assign(window.SuiteIcons, {
${Object.entries(MAP).map(([k, l]) => `  ${k}: [${paths(l).map((d) => `'${d}'`).join(', ')}],`).join('\n')}
});
`);
console.log(Object.keys(MAP).length, 'icons');
