import type { JournalRoot, OpenFile } from '@open-pencil/core/pixels'

/** Journals that outlive the document that writes them, as files on a disk do. */
export function memoryJournals(): JournalRoot {
  const folders = new Map<string, Map<string, Uint8Array>>()
  const open = (files: Map<string, Uint8Array>, name: string): OpenFile => {
    const bytes = () => files.get(name) ?? new Uint8Array()
    files.set(name, bytes())
    return {
      read(into, { at }) {
        const part = bytes().subarray(at, at + into.length)
        into.set(part)
        return part.length
      },
      write(from, { at }) {
        const next = new Uint8Array(Math.max(bytes().length, at + from.length))
        next.set(bytes())
        next.set(from, at)
        files.set(name, next)
        return from.length
      },
      truncate: (size) => void files.set(name, bytes().slice(0, size)),
      getSize: () => bytes().length,
      flush: () => undefined,
      close: () => undefined
    }
  }
  return {
    ids: async () => [...folders.keys()],
    async folder(id) {
      const files = folders.get(id) ?? new Map<string, Uint8Array>()
      folders.set(id, files)
      return {
        names: async () => [...files.keys()],
        open: async (name) => open(files, name),
        remove: async (name) => void files.delete(name)
      }
    },
    remove: async (id) => void folders.delete(id)
  }
}
