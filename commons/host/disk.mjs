// Files that are never half written: a new file is written beside the old one, forced to the disk, then swapped in.
import fs from 'node:fs/promises';
import path from 'node:path';

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
// A failure nobody above hears of is written down here, the same line once an hour at most. The host puts its own log in `told.log`.
export const told = { log: (s) => process.stderr.write(s + '\n') };
const when = new Map();
export function tell(e) {
  const s = String(e?.stack || e); if (Date.now() - (when.get(s) ?? -Infinity) < 3600_000) return;
  if (when.size > 500) when.clear(); when.set(s, Date.now()); told.log(s);
}
// For a .catch: gives `other` instead. A file that isn't there is no failure, everything else is written down.
export const miss = (other = null) => (e) => { if (e.code !== 'ENOENT') tell(e); return other; };
// Windows refuses a swap for a moment while a virus scanner or a backup has the file open: try again, never write over the old one.
export async function swap(from, to) {
  for (let n = 0; ; n++) {
    try { return await fs.rename(from, to); }
    catch (e) { if (n >= 12 || !['EPERM', 'EACCES', 'EBUSY'].includes(e.code)) throw e; await wait(40 + n * 40); }
  }
}
export async function writeWhole(file, data) {
  const tmp = `${file}.${process.pid}.tmp`;
  let h;
  try {
    h = await fs.open(tmp, 'w');
    await h.writeFile(data); await h.sync(); await h.close(); h = null;
    await swap(tmp, file);
  } catch (e) { if (h) await h.close().catch(tell); await fs.rm(tmp, { force: true }).catch(tell); throw e; }
}
export async function readJson(file) { // null: not there, or not readable, which is written down (without its words: there are keys in some)
  const s = await fs.readFile(file, 'utf8').catch(miss()); if (s === null) return null;
  try { return JSON.parse(s); } catch { tell(`${file} is damaged`); return null; }
}
// A copy of a damaged file beside it, damaged-<time>-<name>: one for each content, however often it is tried. true: there is one.
export async function aside(dir, name, data) {
  try {
    for (const f of await fs.readdir(dir)) {
      if (!/^damaged-\d+-/.test(f) || f.replace(/^damaged-\d+-/, '') !== name) continue;
      const had = await fs.readFile(path.join(dir, f)).catch(miss()); if (had?.equals(data)) return true;
    }
    await writeWhole(path.join(dir, `damaged-${Date.now()}-${name}`), data); return true;
  } catch (e) { tell(e); return false; }
}
// Of a file that is there and can't be read: named, without a stack that changes from try to try
export function unread(file, e) { const x = new Error(`${file} can't be read (${e.code || e.message})`, { cause: e }); x.stack = x.message; return Object.assign(x, { code: e.code, unread: true }); }
export const exists = (f) => fs.access(f).then(() => true, () => false);
export async function freeBytes(dir) { try { const s = await fs.statfs(dir); return s.bavail * s.bsize; } catch (e) { return miss(Infinity)(e); } }
export async function folderBytes(dir) {
  let n = 0;
  for (const e of await fs.readdir(dir, { withFileTypes: true }).catch(miss([]))) {
    const p = path.join(dir, e.name);
    n += e.isDirectory() ? await folderBytes(p) : (await fs.stat(p).catch(miss({ size: 0 }))).size;
  }
  return n;
}
