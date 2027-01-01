/* A board of somebody else, open in the own Commons: the address is /j/<number in the own list>. The own host talks to theirs (host/joined.mjs);
   this page only knows where the board is at home, to make links to it. */
import { B } from './core.js';

export const joined = location.pathname.startsWith('/j/');
let there = null; // {at: 'https://…', board}
class Trouble extends Error { constructor(why) { super(why); this.why = why; } }
export async function askOwn(what, body) { // the own host, with the key of the start page
  let r; try { r = await fetch('/api/host/joined' + what, { method: body === undefined ? 'GET' : 'POST', headers: { 'x-key': B.own }, body: body === undefined ? undefined : JSON.stringify(body), cache: 'no-store' }); } catch { throw new Trouble('net'); }
  const v = await r.json().catch(() => null); if (!r.ok || !v) throw new Trouble(v?.why || 'error'); return v;
}
export const theirLink = async () => (await askOwn(`/${B.id}/link`)).link;
export async function findHome() { const { at, board } = await askOwn(`/${B.id}/link`); there = { at, board }; }
// The address other people know this board by, without its secret
export const boardAt = () => (there ? `${there.at}/b/${there.board}` : `${location.origin}/b/${B.id}`), isThis = (id) => id === B.id || id === there?.board;
