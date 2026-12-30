import { BROWSER_NAVIGATOR } from '#core/constants'
import type { JournalFolder, JournalRoot, OpenFile } from '#core/pixels/journal/files'

const FOLDER = 'painted-pictures'

/** Only workers have it, which the DOM's types leave out. */
interface SyncFileHandle extends FileSystemFileHandle {
  createSyncAccessHandle(): Promise<OpenFile>
}

const canOpenSync = (handle: FileSystemFileHandle): handle is SyncFileHandle =>
  'createSyncAccessHandle' in handle

async function namesIn(folder: FileSystemDirectoryHandle): Promise<string[]> {
  const names: string[] = []
  for await (const name of folder.keys()) names.push(name)
  return names
}

function journalFolder(folder: FileSystemDirectoryHandle): JournalFolder {
  return {
    names: () => namesIn(folder),
    async open(name) {
      const handle = await folder.getFileHandle(name, { create: true })
      if (!canOpenSync(handle)) throw new Error('This browser cannot keep a painting journal')
      return handle.createSyncAccessHandle()
    },
    remove: (name) => folder.removeEntry(name)
  }
}

/** Journals in the browser's private storage. A journal another window has open stays there. */
export function browserJournals(): JournalRoot {
  const root = async () => {
    const storage = await BROWSER_NAVIGATOR?.storage.getDirectory()
    if (!storage) throw new Error('There is no private storage here')
    return storage.getDirectoryHandle(FOLDER, { create: true })
  }
  return {
    ids: async () => namesIn(await root()),
    folder: async (id) =>
      journalFolder(await (await root()).getDirectoryHandle(id, { create: true })),
    async remove(id) {
      await (await root()).removeEntry(id, { recursive: true }).catch((error: unknown) => {
        if (error instanceof DOMException && error.name === 'NotFoundError') return
        throw error
      })
    }
  }
}
