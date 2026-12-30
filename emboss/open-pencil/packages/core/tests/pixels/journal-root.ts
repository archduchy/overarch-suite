import {
  closeSync,
  existsSync,
  fstatSync,
  fsyncSync,
  ftruncateSync,
  mkdirSync,
  openSync,
  readdirSync,
  readSync,
  rmSync,
  writeSync
} from 'node:fs'
import { join } from 'node:path'

import type { JournalRoot, OpenFile } from '#core/pixels/journal/files'

function openFile(path: string): OpenFile {
  const file = openSync(path, existsSync(path) ? 'r+' : 'w+')
  return {
    read: (into, { at }) => readSync(file, into, 0, into.length, at),
    write: (from, { at }) => writeSync(file, from, 0, from.length, at),
    truncate: (size) => ftruncateSync(file, size),
    getSize: () => fstatSync(file).size,
    flush: () => fsyncSync(file),
    close: () => closeSync(file)
  }
}

/** Journals in a folder on disk, as the browser's private storage keeps them. */
export function diskJournals(root: string): JournalRoot {
  mkdirSync(root, { recursive: true })
  return {
    ids: async () => readdirSync(root),
    async folder(id) {
      const folder = join(root, id)
      mkdirSync(folder, { recursive: true })
      return {
        names: async () => readdirSync(folder),
        open: async (name) => openFile(join(folder, name)),
        remove: async (name) => rmSync(join(folder, name), { force: true })
      }
    },
    remove: async (id) => rmSync(join(root, id), { recursive: true, force: true })
  }
}
