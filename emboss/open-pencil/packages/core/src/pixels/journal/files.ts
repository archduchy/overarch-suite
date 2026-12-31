import {
  JournalLog,
  stateName,
  tileId,
  type JournalEntry,
  type JournalFile,
  type JournalState,
  type Tile,
  type TileId
} from '@open-pencil/pixels'
import { createMutex } from '@open-pencil/std/async'

import { contentOfRecipe } from './contents'
import { noteOf, type PictureNote, type ShowsNote } from './notes'

/** A picture's pixels as they come back from another thread. */
export interface PackedState {
  width: number
  height: number
  tiles: [key: number, tile: Tile][]
}

/** A state on its way to a journal. Each tile has a number, and its pixels are sent only once. */
export interface SentState {
  name: string
  width: number
  height: number
  tiles: [key: number, tile: number][]
  /** The pixels of the tiles no earlier state had. */
  fresh: [tile: number, pixels: Tile][]
}

/** A state a journal holds, named by its content too, so equal pictures are found. */
export interface KeptState {
  name: string
  content: string
}

export interface JournalSummary {
  states: KeptState[]
  notes: PictureNote[]
}

export interface OpenFile extends JournalFile {
  close(): void
}

/** The files of one document's journal. */
export interface JournalFolder {
  names(): Promise<string[]>
  open(name: string): Promise<OpenFile>
  remove(name: string): Promise<void>
}

/** Where journals are kept, one folder for each document. */
export interface JournalRoot {
  ids(): Promise<string[]>
  folder(id: string): Promise<JournalFolder>
  remove(id: string): Promise<void>
}

/** Whether a file is complete; one a crash left half copied has no such note. */
const isWhole = (entries: readonly JournalEntry[]) =>
  entries.some((entry) => entry.kind === 'note' && noteOf(entry.note)?.kind === 'whole')

const numberOf = (name: string): number => Number(/^(\d+)\.px$/.exec(name)?.[1] ?? 0)

/**
 * One document's journal: a file that only grows, and is copied without what nobody needs into the
 * next one now and then. A copy counts once it is whole, so a crash in between loses nothing.
 */
export class DocumentJournal {
  private readonly turn = createMutex()
  private readonly states = new Map<string, JournalState>()
  /** What states left out when the file was tidied are named by their pixels. */
  private readonly past = new Map<string, string>()
  /** The content of the tiles sent since the file was last tidied, by their numbers. */
  private readonly sent = new Map<number, TileId>()

  private constructor(
    private readonly folder: JournalFolder,
    private file: OpenFile,
    private log: JournalLog,
    private number: number
  ) {
    for (const entry of log.found.entries) {
      if (entry.kind === 'state') this.states.set(entry.state.name, entry.state)
    }
  }

  static async open(folder: JournalFolder): Promise<DocumentJournal> {
    const numbers = (await folder.names()).map(numberOf).filter((n) => n > 0)
    numbers.sort((a, b) => b - a)
    let found: DocumentJournal | null = null
    for (const number of numbers) {
      const name = `${number}.px`
      if (!found) {
        const file = await folder.open(name)
        const log = new JournalLog(file)
        if (isWhole(log.found.entries)) {
          found = new DocumentJournal(folder, file, log, number)
          continue
        }
        file.close()
      }
      await folder.remove(name)
    }
    if (found) return found
    const number = (numbers.at(0) ?? 0) + 1
    const file = await folder.open(`${number}.px`)
    const log = new JournalLog(file)
    log.addNote({ kind: 'whole' } satisfies PictureNote)
    return new DocumentJournal(folder, file, log, number)
  }

  get size(): number {
    return this.log.size
  }

  add({ name, width, height, tiles, fresh }: SentState): Promise<number> {
    return this.turn.run(async () => {
      for (const [number, pixels] of fresh) this.sent.set(number, await tileId(pixels))
      const shown = tiles.map(([key, number]) => {
        const id = this.sent.get(number)
        if (!id) throw new RangeError('The state names a tile that was never sent')
        return [key, id] as const
      })
      const state = { name, width, height, tiles: new Map(shown) }
      // Only the new tiles: the file has the others.
      await this.log.addState(
        state,
        fresh.map(([, pixels]) => pixels)
      )
      this.states.set(name, state)
      return this.log.size
    })
  }

  note(note: PictureNote): Promise<number> {
    return this.turn.run(() => {
      this.log.addNote(note)
      return this.log.size
    })
  }

  read(name: string): Promise<PackedState | null> {
    return this.turn.run(() => {
      const grid = this.log.readState(name)
      return grid && { width: grid.width, height: grid.height, tiles: [...grid.tiles] }
    })
  }

  /** What the file held when it was opened. */
  async summary(): Promise<JournalSummary> {
    const { entries } = this.log.found
    const states = entries.flatMap((entry) => (entry.kind === 'state' ? [entry.state] : []))
    return {
      states: await Promise.all(
        states.map(async ({ name, width, height, tiles }) => ({
          name,
          content: await stateName(width, height, tiles)
        }))
      ),
      notes: entries.flatMap((entry) => (entry.kind === 'note' ? (noteOf(entry.note) ?? []) : []))
    }
  }

  /**
   * Goes on in a new file with only the states `names` and the notes `notes`. Tiles sent before
   * may be gone with the others, so the next state sends all of its tiles again.
   */
  compact(names: readonly string[], notes: readonly PictureNote[]): Promise<number> {
    return this.turn.run(async () => {
      const kept = names.flatMap((name): JournalEntry[] => {
        const state = this.states.get(name)
        return state ? [{ kind: 'state', state }] : []
      })
      const told = await Promise.all(notes.map((note) => this.withContent(note)))
      const whole: PictureNote = { kind: 'whole' }
      const next = `${this.number + 1}.px`
      const file = await this.folder.open(next)
      let log: JournalLog
      try {
        file.truncate(0)
        log = this.log.copyTo(file, [
          ...kept,
          ...[...told, whole].map((note): JournalEntry => ({ kind: 'note', note }))
        ])
      } catch (error) {
        file.close()
        await this.folder.remove(next)
        throw error
      }
      const before = `${this.number}.px`
      this.file.close()
      this.file = file
      this.log = log
      this.number++
      this.sent.clear()
      const left = new Set(names)
      for (const name of this.states.keys()) if (!left.has(name)) this.states.delete(name)
      await this.folder.remove(before)
      return log.size
    })
  }

  /** A note that still tells which pixels it means once its states are left out. */
  private async withContent(note: PictureNote): Promise<PictureNote> {
    if (note.kind !== 'shows') return note
    const [content, contentBefore] = await Promise.all([
      this.contentOf(note.name, note.recipe),
      this.contentOf(note.before, note.recipeBefore)
    ])
    return { ...note, ...(content && { content }), ...(contentBefore && { contentBefore }) }
  }

  private async contentOf(
    name: string | null | undefined,
    recipe: ShowsNote['recipe']
  ): Promise<string | undefined> {
    if (!name) return undefined
    if (recipe) {
      const [source, mask] = await Promise.all([
        this.contentOf(recipe.source, undefined),
        this.contentOf(recipe.mask?.image, undefined)
      ])
      return contentOfRecipe(recipe, source, mask)
    }
    const state = this.states.get(name)
    if (!state) return this.past.get(name)
    const content = await stateName(state.width, state.height, state.tiles)
    this.past.set(name, content)
    return content
  }

  close(): Promise<void> {
    return this.turn.run(() => this.file.close())
  }
}
