/* One table of the kinds of things on a board. A new kind gets its row here, its fields in shared/schema.js, its drawing in draw.js.
   style: what the bar can change; grips: 8 all round, 6 without top and bottom, 4 corners, 0 none; ratio: keeps its proportions; write: has text;
   dots: lines can be pulled out of its sides; carry: things that lie in it move along; edge: only its edge can be pressed; spin: can be turned;
   plain: its words have no looks of their own; max: how many letters. A kind with a file of its own (kind-*.js) adds functions to its row there:
   real(o): the thing as it is shown; draw(c, o, env, s); words(o): the box of its words while they are written; save(o, {tx, rt}): the steps for new words;
   key(e, o): a key while they are written, true when it was dealt with; at(o, x, y): what a press meets there, {run}; twice(o, x, y, e): a double click;
   bar(o): what the bar over it depends on; grips may be a function too; texts(o): all its words, for the search; swap(o, to): the steps that put other
   words in; away(o): it is not shown now; grab(o, x, y): a press on it that is not a plain move; hand(o, x, y): the mouse there; beside(o): the next one;
   pin(o): where the comments on it hang; nudge(dx, dy, g): the arrow keys; press(e, o): a key while it alone is selected, true when dealt with;
   menu(o, [x, y]): rows for the right mouse button there; size(o, p): the values for a new place and size; rims: false: only its grips change the size;
   train(id): the names of what hangs on it and goes where it goes; fit(o): {w, h, ...} for new words or looks; left(o, g): writing in it has ended;
   wide(o): how far it draws outside its box */
const TEXT = ['fs', 'b', 'i', 'u', 'xs', 'ff', 'lh', 'al'];
export const KINDS = {
  note: { name: 'Note', style: ['c', ...TEXT, 'va', 'sa'], paper: true, grips: 4, ratio: true, write: true, dots: true, next: true },
  text: { name: 'Text', style: ['c', 'bg', 'tr', ...TEXT], grips: 6, ratio: true, write: true, dots: true, spin: true },
  shape: { name: 'Shape', style: ['k', 'fl', 'tr', 'st', 'sr', 'cr', 'tc', 'sw', 'oc', 'ow', 'da', ...TEXT, 'va'], grips: 8, write: true, dots: true, next: true, spin: true },
  line: { name: 'Line', style: ['c', 'lk', 'ha', 'he', 'sw', 'oc', 'ow', 'da', 'jp', 'tr', 'tc', 'ta', 'fs'], grips: 0, write: true, one: true },
  pen: { name: 'Drawing', style: ['c', 'sw', 'oc', 'ow', 'tr'], grips: 4, ratio: true, spin: true },
  img: { name: 'Picture', style: ['ms', 'bc', 'bw', 'cr', 'tr'], grips: 4, ratio: true, dots: true, spin: true },
  frame: { name: 'Frame', style: ['fl'], grips: 8, write: true, one: true, carry: true, holds: true },
  card: { name: 'Card', style: ['c'], grips: 6, write: true, plain: true, paper: true, dots: true, next: true },
  kan: { name: 'Kanban', style: [], grips: 8, write: true, plain: true, dots: true, holds: true },
  tab: { name: 'Table', style: [], grips: 8, write: true, one: true, dots: 42, rims: false },
  node: { name: 'Thought', style: ['c', ...TEXT], grips: 0, write: true, dots: 30 },
  emo: { name: 'Emoji', style: [], grips: 4, ratio: true, dots: true, spin: true },
};
export const INNER = {}; // what lies inside another thing and is never on the board by itself: the cells of a table
export const kind = (o) => KINDS[o.t] || INNER[o.t] || { name: 'Thing', style: [], grips: 0 };
export const rank = (o) => (o.t === 'frame' ? 0 : o.t === 'kan' ? 1 : 2); // frames lie under everything, then what holds cards
export const gripsOf = (o) => { const g = kind(o).grips; return typeof g === 'function' ? g(o) : g; };
// 'lk' in style means the kind of a line; its field is called k like the kind of a shape
export const fieldOf = (s) => (s === 'lk' ? 'k' : s);
