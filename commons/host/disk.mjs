// Files that are never half written: a new file is written beside the old one, forced to the disk, then swapped in.
import fs from 'node:fs/promises';
import path from 'node:path';

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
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
  } catch (e) { if (h) await h.close().catch(() => {}); await fs.rm(tmp, { force: true }).catch(() => {}); throw e; }
}
export async function readJson(file) { try { return JSON.parse(await fs.readFile(file, 'utf8')); } catch { return null; } }
export const exists = (f) => fs.access(f).then(() => true, () => false);
export async function freeBytes(dir) { try { const s = await fs.statfs(dir); return s.bavail * s.bsize; } catch { return Infinity; } }
export async function folderBytes(dir) {
  let n = 0;
  for (const e of await fs.readdir(dir, { withFileTypes: true }).catch(() => [])) {
    const p = path.join(dir, e.name);
    n += e.isDirectory() ? await folderBytes(p) : (await fs.stat(p).catch(() => ({ size: 0 }))).size;
  }
  return n;
}
