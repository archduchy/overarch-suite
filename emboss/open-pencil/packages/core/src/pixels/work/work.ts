import { encodeBand, type PNGBand, type Tile } from '@open-pencil/pixels'

import {
  DocumentJournal,
  type JournalRoot,
  type JournalSummary,
  type PackedState,
  type SentState
} from '#core/pixels/journal/files'
import type { PictureNote } from '#core/pixels/journal/notes'

/**
 * The slow work behind painting: packing PNGs and keeping journals. Every method takes and gives
 * plain data, so the same calls run on another thread or on this one. Those that write give the
 * journal's size.
 */
export interface PictureWork {
  packBand(tiles: readonly (Tile | undefined)[], width: number, rows: number): Promise<PNGBand>
  openJournal(id: string): Promise<JournalSummary>
  addState(id: string, state: SentState): Promise<number>
  addNote(id: string, note: PictureNote): Promise<number>
  readState(id: string, name: string): Promise<PackedState | null>
  compact(id: string, names: readonly string[], notes: readonly PictureNote[]): Promise<number>
  closeJournal(id: string): Promise<void>
  removeJournal(id: string): Promise<void>
  /** The documents that have a journal here. */
  journals(): Promise<string[]>
  /** Removes the journals of documents that are neither open nor in `keep`. */
  removeOthers(keep: readonly string[]): Promise<void>
}

export const PICTURE_WORK = [
  'packBand',
  'openJournal',
  'addState',
  'addNote',
  'readState',
  'compact',
  'closeJournal',
  'removeJournal',
  'journals',
  'removeOthers'
] as const satisfies readonly (keyof PictureWork)[]

/** Does the work on this thread, with journals under `root`. */
export function createPictureWork(root: JournalRoot): PictureWork {
  const open = new Map<string, Promise<DocumentJournal>>()

  function journal(id: string): Promise<DocumentJournal> {
    let opening = open.get(id)
    if (!opening) {
      opening = root.folder(id).then((folder) => DocumentJournal.open(folder))
      open.set(id, opening)
      // One that failed to open may open later.
      opening.catch(() => open.delete(id))
    }
    return opening
  }

  async function closeJournal(id: string): Promise<void> {
    const opened = open.get(id)
    open.delete(id)
    await (await opened)?.close()
  }

  return {
    packBand: async (tiles, width, rows) => encodeBand(tiles, width, rows),
    openJournal: async (id) => (await journal(id)).summary(),
    addState: async (id, state) => (await journal(id)).add(state),
    addNote: async (id, note) => (await journal(id)).note(note),
    readState: async (id, name) => (await journal(id)).read(name),
    compact: async (id, names, notes) => (await journal(id)).compact(names, notes),
    closeJournal,
    async removeJournal(id) {
      await closeJournal(id).catch((error: unknown) => {
        console.warn('[Painting] A journal could not be closed before it was removed:', error)
      })
      await root.remove(id)
    },
    journals: () => root.ids(),
    async removeOthers(keep) {
      for (const id of await root.ids()) {
        if (open.has(id) || keep.includes(id)) continue
        // One open in another window stays.
        await root.remove(id).catch((error: unknown) => {
          if (error instanceof DOMException && error.name === 'NoModificationAllowedError') return
          console.warn('[Painting] An old journal could not be removed:', error)
        })
      }
    }
  }
}
