/* Actions of the parts that people do together: rows for the table in actions.js, so that they are in the list of keys and can be found by name.
   Their keys are heard here, before the table's own keys. */
import { B, S } from './core.js';
import { ACTIONS, can, combo } from './actions.js';
import { TOOLS } from './tools.js';

const mine = new Map(), first = []; // key -> action; functions that may take a key before everything else (presenting)
export function act(id, row) { ACTIONS[id] = { group: 'Together', ...row }; for (const k of row.keys || []) mine.set(k, id); }
export const beforeKeys = (f) => first.push(f);
export const inField = (t) => /^(INPUT|TEXTAREA|SELECT)$/.test(t?.tagName || '') || !!t?.isContentEditable;
addEventListener('keydown', (e) => {
  if (!B.sync?.me || e.defaultPrevented || e.isComposing || S.busy() || inField(e.target) || B.editing) return; const k = combo(e);
  for (const f of first) if (f(k, e)) { e.preventDefault(); e.stopPropagation(); return; }
  const id = mine.get(k); if (!id || !can(id)) return; if (k.length === 1 && (!B.set.letters || B.sel.size || Object.values(TOOLS).some((t) => t.key === k || t.also === k))) return; // a letter goes into what is selected
  e.preventDefault(); e.stopPropagation(); ACTIONS[id].run();
}, true);
