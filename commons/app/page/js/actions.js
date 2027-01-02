/* One table of everything that can be done: name, icon, keys, when it makes sense, what it does. The keyboard, the right-click menus,
   the bar's "More" and the list of keys are all made from it. A new action is one row (and its name in a menu, if it belongs in one). */
import { $, B, S, change, layers, gesture, inView, canEdit, canTalk, get, isHost, keep, say, saveSet, select, selected, sizeKey, toClipboard, toScreen, viewBox, boxOf } from './core.js';
import { kind } from './kinds.js';
import { align, copyStyle, duplicate, group, hasStyle, inside, lock, nudge, onward, order, pasteStyle, pile, piled, remove, selectAll, spread, style, toFrame, toward, turnInto, turnRound, ungroup, unlockAll, unpile } from './acts.js';
import { TOOLS, busy, lastDrawn, mayUse, selBox, setSpace, setTool, stop, toolList } from './tools.js';
import { fitAll, loose, paint, pan, showBox, stage, zoomAt } from './view.js';
import { canWrite, finish, flip, part, write } from './text.js';
import { common } from './rich.js';
import { union } from './geo.js';
import { empty } from '../shared/schema.js';
import { boardAt } from './joined.js';
import { openLink } from './thing-link.js';
import { giveColours, hasSize, keepTool, like, sizeText, takeTool } from './thing-quick.js';
import { reactMenu } from './thing-react.js';
import { SIZED, next, setSize, sizeOf } from './thing-size.js';
import { closePop } from './ui.js';
import { tagPop } from './thing-tags.js';
import { allDone, openCard } from './kind-card.js';
import { flagCells, flagOn, heading, picks, rename, saveCsv } from './kind-table.js';
import { arrangeAgain, byHand, child, fold, hangs, only, own, sibling, touched, train } from './kind-mind.js';
import './thing-emoji.js';
import './thing-crop.js';
import './thing-hold.js';
import './thing-large.js';

// The rights of this board (set by the host) decide which buttons there are. "save" only hides: who can see a board can always copy it somehow.
export const may = (k) => B.sync?.may?.(k) ?? true;
const can3 = (t) => free() && selected().every((o) => ['note', 'text', 'shape', 'card'].includes(o.t)) && selected().some((o) => o.t !== t);
const some = () => B.sel.size > 0, free = () => canEdit() && some() && !selected().some((o) => o.lk), locked = () => selected().some((o) => o.lk);
// A size bigger or smaller: of the tool in the hand, or of what is selected
const strokes = () => canEdit() && !B.editing && (SIZED[B.tool] ? true : free() && selected().every((o) => o.sw !== undefined && kind(o).style.includes('sw') && o.st !== 'none'));
function resize(d) { closePop(); if (SIZED[B.tool]) { setSize(B.tool, next(sizeOf(B.tool), d, SIZED[B.tool].max)); paint(false); return; } const l = selected(), v = next(l[0].sw, d); if (v !== l[0].sw || l.length > 1) style({ sw: v }); }
// Bold and the like: on for the whole text, for all its parts, or for what is being written
const BIT = { bold: ['b', 1], italic: ['i', 2], underline: ['u', 4], strike: ['xs', 8] };
export function flagged(id) { const [k, bit] = BIT[id], p = part(); if (p) return p.bits & bit; if (picks()) return flagOn(k); const l = selected().filter((o) => kind(o).style.includes(k)); return l.length > 0 && l.every((o) => o[k] || (o.rt?.length && common(o.tx, o.rt, 0, o.tx.length).bits & bit)); }
const flag = (id, text, keys) => ({ group: 'Change', text, icon: id, keys, when: () => free() && (B.editing ? !!part() : (id !== 'strike' && !!picks()) || selected().some((o) => kind(o).style.includes(BIT[id][0]))), run: () => (part() ? flip(BIT[id][1]) : picks() ? flagCells(BIT[id][0]) : style({ [BIT[id][0]]: flagged(id) ? 0 : 1 })) });
const all = (t) => some() && selected().every((o) => o.t === t), oneOf = (t) => B.sel.size === 1 && all(t), goes = () => B.sel.size === 1 && empty(selected()[0].t, 'url') !== undefined;
export const zoomTo = (z) => zoomAt(B.size.w / 2, B.size.h / 2, z / B.cam.z), zoomBy = (f) => zoomAt(B.size.w / 2, B.size.h / 2, f);
export function turn(which) { if (B.dragging || !canEdit()) return; const pickOut = touched(), ids = B.sync[which](); if (!ids) return; const l = pickOut(ids.filter((id) => get(id))).slice(0, 500); if (l.length) select(l); else say('sel'); } // what came back is selected
const several = (n) => free() && !B.editing && B.sel.size >= n, more1 = (l) => l.some((id) => !B.sel.has(id)), plain = (o) => (o ? kind(o).name.toLowerCase() + 's' : 'of this kind');
// The right-click menu by the keyboard, at the middle of what is selected (or of the screen)
let menuAt = -1e9; addEventListener('contextmenu', (e) => { if (performance.now() - menuAt < 1000 && !e.button) e.preventDefault(); }, true); // the key's own event would open the browser's menu on top
function menuHere() { menuAt = performance.now(); const b = some() && selBox()?.box, v = viewBox(), at = b ? [b.x + b.w / 2, b.y + b.h / 2] : [v.x + v.w / 2, v.y + v.h / 2], [sx, sy] = toScreen(...at), into = (n, max) => Math.max(20, Math.min(max - 20, n)); say('menu', { x: B.size.left + into(sx, B.size.w), y: B.size.top + into(sy, B.size.h), at, id: b ? [...B.sel][0] : '' }); }
// native: the browser does the key itself (copy events); asks: something is still asked after the press, so menus put dots behind it; hide: not in the list of keys; once: a held key counts once; writes: also while a text is written; text may be a function
export const ACTIONS = {
  undo: { group: 'Change', text: 'Undo', icon: 'undo', keys: ['Ctrl+Z'], when: canEdit, run: () => turn('undo') },
  redo: { group: 'Change', text: 'Redo', icon: 'redo', keys: ['Ctrl+Shift+Z', 'Ctrl+Y'], when: canEdit, run: () => turn('redo') },
  cut: { group: 'Change', text: 'Cut', keys: ['Ctrl+X'], native: true, when: () => free() && may('save'), run: () => document.execCommand('cut') },
  copy: { group: 'Change', text: 'Copy', keys: ['Ctrl+C'], native: true, when: () => some() && may('save'), run: () => document.execCommand('copy') },
  copyText: { group: 'Change', text: 'Copy as text', icon: 'type', hide: true, when: () => some() && may('save') && selected().some((o) => o.tx || o.t === 'tab'), run: () => say('copytext') },
  paste: { group: 'Change', text: 'Paste', keys: ['Ctrl+V'], native: true, when: canEdit, run: (at) => say('paste', at) },
  pasteSame: { group: 'Change', text: 'Paste in the same place', keys: ['Ctrl+Shift+V'], native: true, when: () => canEdit() && (keep.raw('clip') || 'null') !== 'null', run: () => say('pastesame') },
  duplicate: { group: 'Change', text: 'Duplicate', icon: 'copy', keys: ['Ctrl+D'], when: () => canEdit() && some(), run: () => duplicate() },
  remove: { group: 'Change', text: 'Delete', icon: 'trash', keys: ['Delete', 'Backspace'], danger: true, when: () => canEdit() && some(), run: () => remove() },
  removeAll: { group: 'Change', text: 'Delete with everything in it', danger: true, hide: true, when: () => free() && selected().some((o) => kind(o).carry), run: () => remove(undefined, { all: true }) },
  all: { group: 'Change', text: 'Select everything', keys: ['Ctrl+A'], when: canEdit, run: selectAll },
  allKind: { group: 'Change', text: () => `All ${plain(selected()[0])}`, hide: true, when: () => canEdit() && !B.editing && more1(like()), run: () => select(like()) },
  allColour: { group: 'Change', text: () => `All ${plain(selected()[0])} in this colour`, hide: true, when: () => canEdit() && !B.editing && more1(like(true)), run: () => select(like(true)) },
  write: { group: 'Change', text: 'Write in it', icon: 'edit', keys: ['Enter', 'F2'], when: () => B.sel.size === 1 && canWrite(selected()[0]), run: () => write([...B.sel][0]) },
  bold: flag('bold', 'Bold', ['Ctrl+B']), italic: flag('italic', 'Italic', ['Ctrl+I']), underline: flag('underline', 'Underlined', ['Ctrl+U']), strike: flag('strike', 'Crossed out', ['Ctrl+Shift+X', 'Ctrl+Shift+S']),
  textUp: { group: 'Change', text: 'Larger text', keys: ['Ctrl+Shift+.'], once: true, writes: true, when: () => free() && hasSize(), run: () => sizeText(1) },
  textDown: { group: 'Change', text: 'Smaller text', keys: ['Ctrl+Shift+,'], once: true, writes: true, when: () => free() && hasSize(), run: () => sizeText(-1) },
  takeColour: { group: 'Change', text: 'Take a colour from the board', icon: 'pipette', keys: ['I', 'Alt+I'], once: true, when: () => free() && !B.editing && giveColours(), run: () => takeTool('dropper') },
  linkTo: { group: 'Change', text: 'Link', icon: 'link', asks: true, keys: ['Ctrl+K'], when: () => free() && goes(), run: () => say('linkto', $('#bar')) },
  openLink: { group: 'Change', text: 'Open the link', icon: 'openlink', keys: ['Alt+Enter'], when: () => goes() && !!selected()[0].url, run: () => openLink(selected()[0].url) },
  react: { group: 'Change', text: 'React', icon: 'smileadd', hide: true, when: () => canTalk() && may('react') && some() && B.sel.size <= 50, run: () => reactMenu($('#bar'), [...B.sel]) },
  tags: { group: 'Change', text: 'Tags', icon: 'tag', hide: true, when: () => free() && selected().every((o) => o.t === 'note' || o.t === 'card'), run: () => tagPop($('#bar')) },
  author: { group: 'Change', text: 'Show or hide the writer', icon: 'author', hide: true, when: () => free() && all('note'), run: () => style({ sa: selected().every((o) => o.sa) ? 0 : 1 }) },
  stack: { group: 'Change', text: 'Stack to take notes from', icon: 'stack', hide: true, when: () => free() && all('note'), run: () => { const y = selected().every((o) => o.sk) ? 0 : 1; change([...B.sel], { sk: y }, { gesture: gesture() }); if (y) S.toast('Drag from it to take a new note. Hold Alt or use the arrow keys to move the stack.'); } },
  pile: { group: 'Arrange', text: 'Put on a pile', icon: 'stack', hide: true, when: () => free() && B.sel.size > 1 && all('note') && !piled(), run: pile },
  unpile: { group: 'Arrange', text: 'Spread out', icon: 'fan', hide: true, when: () => free() && piled(), run: unpile },
  crop: { group: 'Change', text: 'Crop', icon: 'crop', hide: true, when: () => free() && all('img') && B.sel.size <= 50, run: () => say('crop', [...B.sel]) },
  large: { group: 'View', text: 'Look at it large', icon: 'full', hide: true, when: () => oneOf('img'), run: () => say('large', selected()[0]) },
  inFrame: { group: 'Arrange', text: 'Into the nearest frame', icon: 'frame', keys: ['Ctrl+Shift+ArrowDown'], when: free, run: () => { if (!toFrame(false)) S.toast('No frame with enough room'); else come(selBox()?.box); } },
  outFrame: { group: 'Arrange', text: 'Out of the frame', keys: ['Ctrl+Shift+ArrowUp'], when: () => free() && selected().some((o) => o.f && get(o.f)?.t === 'frame'), run: () => { if (toFrame(true)) come(selBox()?.box); } },
  drawn: { group: 'Arrange', text: 'Group what I just drew', icon: 'group', hide: true, when: () => canEdit() && lastDrawn().length > 1, run: () => { const l = lastDrawn(); setTool('select'); select(l); group(); } },
  unturn: { group: 'Arrange', text: 'Set straight', icon: 'turn', hide: true, when: () => free() && selected().some((o) => o.rot), run: () => change([...B.sel], (o) => (o.rot ? { rot: 0 } : null), { gesture: gesture() }) },
  cover: { group: 'Arrange', text: 'Hide what is in the frame', icon: 'hide', hide: true, when: () => free() && all('frame') && selected().some((o) => !o.hd), run: () => change([...B.sel], { hd: 1 }, { gesture: gesture() }) },
  uncover: { group: 'Arrange', text: 'Show what is in the frame', icon: 'eye', hide: true, when: () => free() && all('frame') && selected().some((o) => o.hd), run: () => change([...B.sel], { hd: 0 }, { gesture: gesture() }) },
  shrinkFrame: { group: 'Arrange', text: 'Fit the frame to its contents', icon: 'fit', hide: true, when: () => free() && oneOf('frame') && inside([...B.sel][0]).length > 0, run: () => { const id = [...B.sel][0], b = union(inside(id).map((x) => boxOf(get(x)))); change([id], { x: b.x - 40, y: b.y - 40, w: b.w + 80, h: b.h + 80, ra: 0 }, { gesture: gesture() }); } },
  copyStyle: { group: 'Change', text: 'Copy style', icon: 'palette', keys: ['Ctrl+Alt+C'], when: () => canEdit() && B.sel.size === 1 && kind(selected()[0]).style.length > 0, run: () => { copyStyle(); S.toast('Style copied. Paste it with Ctrl+Alt+V.'); } },
  pasteStyle: { group: 'Change', text: 'Paste style', keys: ['Ctrl+Alt+V'], when: () => free() && hasStyle(), run: pasteStyle },
  front: { group: 'Arrange', text: 'Bring to front', icon: 'front', keys: ['PageUp'], when: free, run: () => order('front') },
  up: { group: 'Arrange', text: 'One step up', keys: ['Shift+PageUp', 'Ctrl+]'], when: free, run: () => order('up') },
  down: { group: 'Arrange', text: 'One step down', keys: ['Shift+PageDown', 'Ctrl+['], when: free, run: () => order('down') },
  back: { group: 'Arrange', text: 'Send to back', icon: 'sendback', keys: ['PageDown'], when: free, run: () => order('back') },
  ...Object.fromEntries([['alignLeft', 'Line up: left edges', 'alignleft', 'Alt+A', 'left'], ['alignCenter', 'Line up: middles across', 'aligncenter', 'Alt+H', 'center'], ['alignRight', 'Line up: right edges', 'alignright', 'Alt+D', 'right'], ['alignTop', 'Line up: top edges', 'aligntop', 'Alt+W', 'top'], ['alignMiddle', 'Line up: middles down', 'alignmiddle', 'Alt+V', 'middle'], ['alignBottom', 'Line up: bottom edges', 'alignbottom', 'Alt+S', 'bottom']].map(([id, text, icon, key, how]) => [id, { group: 'Arrange', text, icon, keys: [key], once: true, when: () => several(2), run: () => align(how) }])),
  gapsAcross: { group: 'Arrange', text: 'Equal gaps across', icon: 'distribute', keys: ['Alt+Shift+H'], once: true, when: () => several(3), run: () => spread('x') },
  gapsDown: { group: 'Arrange', text: 'Equal gaps down', keys: ['Alt+Shift+V'], once: true, when: () => several(3), run: () => spread('y') },
  group: { group: 'Arrange', text: 'Group', icon: 'group', keys: ['Ctrl+G'], when: () => free() && B.sel.size > 1 && !(selected()[0].g && selected().every((o) => o.g === selected()[0].g)), run: group },
  ungroup: { group: 'Arrange', text: 'Ungroup', icon: 'ungroup', keys: ['Ctrl+Shift+G'], when: () => free() && selected().some((o) => o.g), run: ungroup },
  lock: { group: 'Arrange', text: 'Lock', icon: 'lock', keys: ['Ctrl+Shift+L'], when: () => free() && may('lock'), run: () => lock(1) },
  lockHost: { group: 'Arrange', text: 'Lock for everyone but me', keys: ['Ctrl+Shift+P'], when: () => free() && isHost(), run: () => lock(2) },
  unlock: { group: 'Arrange', text: 'Unlock', icon: 'unlock', keys: ['Ctrl+Shift+L'], when: () => canEdit() && may('lock') && locked() && (isHost() || !selected().some((o) => o.lk === 2)), run: () => lock(0) },
  unlockAll: { group: 'Arrange', text: 'Unlock everything', icon: 'unlock', hide: true, when: () => canEdit() && may('lock') && layers().some((id) => get(id)?.lk), run: unlockAll },
  turn: { group: 'Arrange', text: 'Swap the ends', icon: 'swapends', hide: true, when: () => free() && selected().every((o) => o.t === 'line'), run: turnRound },
  toNote: { group: 'Change', text: 'Turn into note', icon: 'sticky', hide: true, when: () => can3('note'), run: () => turnInto('note') },
  toText: { group: 'Change', text: 'Turn into text', icon: 'type', hide: true, when: () => can3('text'), run: () => turnInto('text') },
  toShape: { group: 'Change', text: 'Turn into shape', icon: 'shapes', hide: true, when: () => can3('shape'), run: () => turnInto('shape') },
  toCard: { group: 'Change', text: 'Turn into card', icon: 'card', hide: true, when: () => can3('card'), run: () => turnInto('card') },
  openCard: { group: 'Change', text: 'Open the card', icon: 'card', keys: ['Ctrl+Shift+Enter'], when: () => oneOf('card'), run: () => openCard([...B.sel][0]) },
  cardDone: { group: 'Change', text: 'Done or not done', icon: 'check', hide: true, when: () => free() && all('card'), run: allDone },
  replace: { group: 'More', text: 'Another picture', icon: 'picture', asks: true, hide: true, when: () => free() && B.sel.size === 1 && selected()[0].t === 'img', run: () => say('swap', [...B.sel][0]) },
  saveImg: { group: 'More', text: 'Save this picture', icon: 'download', hide: true, when: () => oneOf('img') && may('save'), run: () => say('saveimg', selected()[0]) },
  nodeChild: { group: 'Change', text: 'New thought below it', icon: 'plus', hide: true, when: () => free() && oneOf('node'), run: () => child([...B.sel][0]) },
  nodeNext: { group: 'Change', text: 'New thought beside it', hide: true, when: () => free() && oneOf('node') && hangs(selected()[0]), run: () => sibling([...B.sel][0]) },
  nodeFold: { group: 'Change', text: 'Fold in or out', icon: 'mindmap', keys: ['Ctrl+.'], when: () => free() && all('node') && [...B.sel].some((id) => train(id).length), run: () => fold([...B.sel]) },
  nodeOwn: { group: 'Change', text: 'Make it a map of its own', hide: true, when: () => free() && oneOf('node') && hangs(selected()[0]), run: () => own([...B.sel][0]) },
  nodeAgain: { group: 'Arrange', text: 'Arrange the mind map again', icon: 'tidy', hide: true, when: () => free() && all('node') && byHand(), run: arrangeAgain },
  nodeOnly: { group: 'Change', text: 'Delete only this thought', danger: true, hide: true, when: () => free() && oneOf('node') && hangs(selected()[0]) && train([...B.sel][0]).length > 0, run: () => only([...B.sel][0]) },
  tabName: { group: 'Change', text: 'Name of the table', icon: 'edit', hide: true, when: () => free() && oneOf('tab'), run: () => rename([...B.sel][0]) },
  tabHead: { group: 'Change', text: 'First row is a heading: on or off', hide: true, when: () => free() && oneOf('tab'), run: () => heading(selected()[0]) },
  tabCsv: { group: 'More', text: 'Save as a spreadsheet file (CSV)', icon: 'download', hide: true, when: () => oneOf('tab') && may('save') && selected()[0].cl.length > 0, run: () => saveCsv(selected()[0]) },
  csv: { group: 'More', text: 'Save notes and cards as a table', icon: 'download', hide: true, when: () => may('save') && selected().filter((o) => o.t === 'note' || o.t === 'card').length > 1, run: () => say('csv', selected()) },
  link: { group: 'More', text: 'Copy link to this', icon: 'link', hide: true, when: () => B.sel.size === 1, run: async () => { const ok = await toClipboard(`${boardAt()}#~${[...B.sel][0]}`); S.toast(ok ? 'Link copied. It works for people who were on this board before.' : 'Copying did not work', { kind: ok ? 'ok' : 'warn' }); } },
  comment: { group: 'More', text: 'Comment on this', icon: 'comment', hide: true, when: () => canTalk() && B.sel.size === 1, run: () => { const o = selected()[0], b = boxOf(o); say('comment', { x: b.x + b.w, y: b.y, o: o.id }); } },
  copyPicture: { group: 'More', text: 'Copy as picture', keys: ['Ctrl+Shift+C'], when: () => some() && may('save'), run: () => say('copypng', [...B.sel]) },
  picture: { group: 'More', text: 'Save as picture or PDF', icon: 'picture', asks: true, hide: true, when: () => may('save') && B.sync.view.size > 0, run: () => say('export', [...B.sel]) },
  miro: { group: 'More', text: 'Bring in from Miro', icon: 'upload', asks: true, also: 'import csv', hide: true, when: canEdit, run: () => say('miro') },
  template: { group: 'More', text: 'Make a template', icon: 'template', asks: true, hide: true, when: () => B.sync?.me?.role === 'host' && !!B.key && B.sync.view.size > 0, run: () => say('template', [...B.sel]) },
  pdf: { group: 'More', text: 'Save as PDF', icon: 'download', hide: true, when: () => may('save'), run: () => say('pdf', [...B.sel]) },
  menu: { group: 'More', text: 'Menu of what is selected', keys: ['Shift+F10', 'ContextMenu'], once: true, when: () => [stage, document.body].includes(document.activeElement), run: menuHere },
  search: { group: 'More', text: 'Search', icon: 'search', keys: ['Ctrl+F'], run: () => say('search') },
  find: { group: 'More', text: 'Find an action', icon: 'dash', keys: ['Ctrl+K'], run: () => say('palette') },
  talk: { group: 'View', text: 'Comments on or off', icon: 'comment', keys: ['Shift+C'], run: () => { B.set.talk = !B.set.talk; saveSet(); S.toast(B.set.talk ? 'Comments are shown' : 'Comments are hidden'); } },
  keys: { group: 'More', text: 'All keys', icon: 'keyboard', keys: ['?', 'F1'], run: () => say('keys') },
  larger: { group: 'View', text: 'Zoom in', icon: 'plus', keys: ['Ctrl+=', 'Ctrl++', '+', '='], run: () => zoomBy(1.3) },
  smaller: { group: 'View', text: 'Zoom out', icon: 'mini', keys: ['Ctrl+-', '-'], run: () => zoomBy(1 / 1.3) },
  full: { group: 'View', text: 'Zoom to 100%', keys: ['Ctrl+0'], run: () => zoomTo(1) },
  fit: { group: 'View', text: 'Show everything', icon: 'fit', keys: ['Alt+1', '0', 'Shift+1'], run: fitAll },
  show: { group: 'View', text: 'Show the selection', keys: ['Alt+2', 'Shift+2'], when: some, run: () => { loose(); showBox(selBox()?.box); } },
  zoomArea: { group: 'View', text: 'Zoom to an area: drag over it', icon: 'zoomin', keys: ['Z'], once: true, run: () => takeTool('zoom') },
  keepTool: { group: 'Tools', text: 'Keep the tool in the hand: on or off', icon: 'lock', keys: ['Q'], once: true, when: canTalk, run: keepTool },
  thinner: { group: 'Change', text: 'Thinner stroke', icon: 'mini', keys: ['['], when: strokes, run: () => resize(-1) },
  thicker: { group: 'Change', text: 'Thicker stroke', icon: 'plus', keys: [']'], when: strokes, run: () => resize(1) },
  grid: { group: 'View', text: 'Grid on or off', icon: 'grid', keys: ['G'], run: () => { B.set.grid = B.set.grid ? false : B.set.lines ? 'lines' : 'dots'; saveSet(); } },
  screen: { group: 'View', text: 'Full screen on or off', icon: 'screen', hide: true, when: () => !!document.fullscreenEnabled, run: () => fullScreen() },
  toolset: { group: 'View', text: 'Change the tool bar', icon: 'gear', hide: true, when: canEdit, run: () => say('toolset') },
  map: { group: 'View', text: 'Small map', icon: 'map', keys: ['M'], run: () => { B.set.map = !B.set.map; saveSet(); if (B.set.map && $('#map').hidden) S.toast('The small map shows when a part of the board is out of sight and the window is high enough'); } },
};
export const fullScreen = () => (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen()).catch(() => S.toast('This browser does not allow it', { kind: 'warn' }));
const nice = (k) => k.replace('ArrowDown', '↓').replace('ArrowUp', '↑').replace('PageUp', 'PgUp').replace('PageDown', 'PgDn').replace('Delete', 'Del');
export const keyOf = (id) => (ACTIONS[id].keys ? nice(ACTIONS[id].keys[0]) : ''), can = (id) => !ACTIONS[id].when || !!ACTIONS[id].when();
const reached = (id) => { const l = byKey.get(ACTIONS[id].keys?.[0]); return !l?.includes(id) || l.find(can) === id; }; // one key may do two things; it stands only where it does this one
export function menuOf(list, arg) { // rows for Suite.menu; what makes no sense now is left out
  const out = []; for (const id of list) { if (typeof id !== 'string') { out.push(id); continue; } if (id === '-') { if (out.length && out[out.length - 1] !== '-') out.push('-'); continue; } if (!can(id)) continue; const a = ACTIONS[id]; out.push({ text: (typeof a.text === 'function' ? a.text() : a.text) + (a.asks ? '…' : ''), icon: a.icon, danger: a.danger, also: a.also, count: reached(id) ? keyOf(id) : '', run: () => a.run(arg) }); }
  while (out[out.length - 1] === '-') out.pop(); return out;
}
export const ON_THING = ['write', 'nodeChild', 'nodeNext', 'nodeFold', 'nodeOwn', 'nodeAgain', 'tabName', 'tabHead', 'tabCsv', 'openCard', 'cardDone', 'large', 'crop', 'replace', 'openLink', 'cut', 'copy', 'copyText', 'paste', 'pasteSame', 'duplicate', '-', 'allKind', 'allColour', '-', 'copyStyle', 'pasteStyle', 'takeColour', 'linkTo', 'tags', 'author', 'stack', 'toNote', 'toText', 'toShape', 'toCard', 'turn', '-', 'front', 'up', 'down', 'back', '-', 'group', 'ungroup', 'pile', 'unpile', 'unturn', 'cover', 'uncover', 'shrinkFrame', 'inFrame', 'outFrame', 'lock', 'lockHost', 'unlock', '-', 'react', 'comment', 'link', 'show', 'copyPicture', 'picture', 'pdf', 'saveImg', 'csv', 'template', '-', 'nodeOnly', 'remove', 'removeAll'];
export const ON_BOARD = ['paste', 'pasteSame', 'all', 'drawn', 'unlockAll', '-', 'fit', 'full', 'map', 'screen', 'toolset', 'talk', 'words', 'picture', 'template', 'miro', '-', 'search', 'find', 'keys'];

// ---- keys
export function combo(e) { // 'Ctrl+Shift+G'; letters and digits by what they are, also with Shift or on another keyboard
  if (e.getModifierState?.('AltGraph')) return e.key; const size = sizeKey(e); if (size) return size > 0 ? 'Ctrl+Shift+.' : 'Ctrl+Shift+,'; let k = e.key; if (/^Digit\d$/.test(e.code)) { if (e.shiftKey || e.altKey || e.ctrlKey) k = e.code.slice(5); } else if (/^Key[A-Z]$/.test(e.code) && !/^[a-z]$/i.test(k)) k = e.code.slice(3);
  const sign = k.length === 1 && !/[a-z0-9]/i.test(k); if (k.length === 1) k = k.toUpperCase(); return (e.ctrlKey || e.metaKey ? 'Ctrl+' : '') + (e.altKey ? 'Alt+' : '') + (e.shiftKey && !sign ? 'Shift+' : '') + k;
}
const byKey = new Map(); for (const [id, a] of Object.entries(ACTIONS)) for (const k of a.keys || []) { if (!byKey.has(k)) byKey.set(k, []); byKey.get(k).push(id); }
const come = (b) => { if (b && !inView(b, -20 / B.cam.z)) showBox(b, 120, B.cam.z); }; // the board follows a selection that left the screen
let push = null, pushAt = 0; const ARROW = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
addEventListener('keydown', (e) => {
  if (!B.sync?.me || e.defaultPrevented || S.busy() || e.isComposing) return; const t = e.target, inField = /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName) || t.isContentEditable; if (inField) return;
  const onButton = t.closest?.('button,a,[role=dialog]') && t !== stage; if (onButton && (e.key === ' ' || e.key === 'Enter' || ARROW[e.key])) return;
  if (e.key === ' ') { e.preventDefault(); setSpace(true); return; }
  const alone = B.sel.size === 1 && B.tool === 'select' && !busy() && !onButton ? selected()[0] : null; if (alone && kind(alone).press?.(e, alone)) { e.preventDefault(); return; }
  if (e.key === 'Escape') { e.preventDefault(); if (busy()) stop(true); else if (B.tool !== 'select') setTool('select'); else if (B.sel.size) select([]); else if (B.follow) loose(); else say('escape'); return; }
  const ctrl = e.ctrlKey || e.metaKey, one = B.sel.size === 1 ? selected()[0] : null;
  if (one && B.set.letters && e.key.length === 1 && !ctrl && !e.altKey && B.tool === 'select' && kind(one).write && !kind(one).one && canWrite(one)) { e.preventDefault(); write(one.id, { add: e.key }); return; } // typing goes into what is selected
  if (ARROW[e.key] && some() && (ctrl || e.altKey) && !(ctrl && e.shiftKey && !e.altKey && ARROW[e.key][1])) { e.preventDefault(); const [x, y] = ARROW[e.key]; if (ctrl) come(toward(x, y)); else if (canEdit()) { const b = selBox().box; duplicate([...B.sel], x * (b.w + 20), y * (b.h + 20)); come(selBox()?.box); } return; }
  if (ARROW[e.key] && !ctrl && !e.altKey) {
    e.preventDefault(); const [x, y] = ARROW[e.key], n = e.shiftKey ? 10 : 1; if (B.sel.size && canEdit()) { const now = performance.now(); if (!push || now - pushAt > 900) push = gesture(); pushAt = now; nudge(x * n, y * n, push); } else pan(-x * 60 * (e.shiftKey ? 4 : 1), -y * 60 * (e.shiftKey ? 4 : 1)); return;
  }
  const k = combo(e); if (k.endsWith('Tab') && !ctrl && some() && !onButton) { e.preventDefault(); come(onward(e.shiftKey)); return; } // without a selection Tab leaves the board as usual
  if (!B.set.letters && k.length === 1) return; // single letters can be switched off
  for (const id of byKey.get(k) || []) if (can(id)) { if (ACTIONS[id].native) return; e.preventDefault(); if (e.repeat && ACTIONS[id].once) return; if (B.editing && !BIT[id] && !ACTIONS[id].writes) finish(); ACTIONS[id].run(); return; }
  if (byKey.has(k) && (ctrl || e.altKey) && !ACTIONS[byKey.get(k)[0]].native) { e.preventDefault(); return; } // Ctrl+D without a selection is not the browser's bookmark
  if (ctrl || e.altKey || !B.set.letters) return; for (const id in TOOLS) if ((TOOLS[id].key === k || TOOLS[id].also === k) && mayUse(id)) { e.preventDefault(); setTool(id); return; }
  if (/^[1-9]$/.test(k)) { const l = toolList().filter(mayUse); if (l[k - 1]) { e.preventDefault(); setTool(l[k - 1]); } return; }
  if (canEdit() && (k === 'R' || k === 'O')) { e.preventDefault(); B.style.kind = k === 'R' ? 'rect' : 'ellipse'; setTool('shape'); }
});
addEventListener('keyup', (e) => { if (e.key === ' ') setSpace(false); }); addEventListener('blur', () => setSpace(false));
