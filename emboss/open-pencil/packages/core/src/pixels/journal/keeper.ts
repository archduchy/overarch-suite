import { uniq } from 'es-toolkit'

import { TileGrid, type Tile } from '@open-pencil/pixels'
import { createMutex } from '@open-pencil/std/async'

import type { ShownPicture } from '#core/pixels/recipe/layer'
import type { PictureStore } from '#core/pixels/store'
import type { PictureWork } from '#core/pixels/work/work'

import type { SentState } from './files'
import type { PicturePlace, ShowsNote } from './notes'

/** A journal is tidied once it is this large and has doubled since it was last tidied. */
const TIDY_BYTES = 256 * 1024 * 1024

/** The pictures whose pixels bring this one back. */
function picturesOf(picture: ShownPicture | null | undefined): string[] {
  if (!picture) return []
  const { hash, recipe } = picture
  if (!recipe) return [hash]
  const { source, mask, cut } = recipe
  return uniq([source, ...(mask ? [mask.image] : []), ...(cut ? [cut.from, cut.made] : [])])
}

/**
 * Keeps one document's painted states and which layer shows which, in the order they were made. It
 * writes behind the work: nothing waits for it, and a write that fails ends the journal, as one
 * with a hole could bring back less than it promises.
 */
export class JournalKeeper {
  /** States that are safely in the file, whose pixels memory may let go of. */
  private readonly kept = new Set<string>()
  /** States on their way there only so memory may let go of them. */
  private readonly asked = new Set<string>()
  private readonly turn = createMutex()
  /** The number each tile was sent under since the file was last tidied. */
  private numbers = new WeakMap<Tile, number>()
  private nextNumber = 0
  /** What each painted layer's last note says. */
  private readonly shows = new Map<string, ShowsNote>()
  /** Every note since the document was last saved, by which a copy of it finds its place. */
  private notes: ShowsNote[] = []
  /** Whether something was noted since the document was last saved. */
  private unsaved = false
  private failed = false
  private closed = false
  private tidiedSize = 0
  size = 0

  constructor(
    readonly id: string,
    private readonly work: PictureWork,
    private readonly store: PictureStore,
    /** Called after each write, as memory can let go of more. */
    private readonly onWritten: () => void
  ) {}

  get usable(): boolean {
    return !this.failed && !this.closed
  }

  get hasUnsaved(): boolean {
    return this.unsaved
  }

  has(name: string): boolean {
    return this.kept.has(name)
  }

  /** Bytes written since the file was last tidied. */
  get grown(): number {
    return this.size - this.tidiedSize
  }

  /** The picture a layer it follows showed last; undefined for one it does not follow. */
  tracked(nodeId: string): ShownPicture | null | undefined {
    const note = this.shows.get(nodeId)
    if (!note) return undefined
    return note.name === null ? null : { hash: note.name, recipe: note.recipe ?? null }
  }

  /** Writes in its turn, and gives up on the journal when a write fails. */
  private write(run: () => Promise<void>): Promise<void> {
    return this.turn.run(async () => {
      if (!this.usable) return
      try {
        await run()
      } catch (error) {
        this.failed = true
        console.warn('[Painting] The journal could not be written:', error)
      }
      this.onWritten()
    })
  }

  open(): Promise<void> {
    return this.write(async () => {
      await this.work.openJournal(this.id)
    })
  }

  /**
   * Notes that `node` shows `name` now, after `before`, and keeps the pixels of both first. Those of
   * `before` are new to it when the picture was made here, and a copy of the document that shows
   * them is known by them.
   */
  note(
    node: string,
    shown: ShownPicture | null,
    before: ShownPicture | undefined,
    place?: PicturePlace
  ): void {
    const note: ShowsNote = {
      kind: 'shows',
      node,
      name: shown?.hash ?? null,
      before: before?.hash,
      place,
      ...(shown?.recipe && { recipe: shown.recipe }),
      ...(before?.recipe && { recipeBefore: before.recipe })
    }
    this.shows.set(node, note)
    this.notes.push(note)
    this.unsaved = true
    // Taken now: undo and memory may let go of the states before it is their turn.
    const grids = [before, shown].flatMap((picture) =>
      picturesOf(picture).flatMap((name) => this.painted(name))
    )
    void this.write(async () => {
      for (const [name, grid] of grids) await this.keep(name, grid)
      this.size = await this.work.addNote(this.id, note)
      await this.tidyWhenLarge()
    })
  }

  private painted(name: string | null | undefined): [name: string, grid: TileGrid][] {
    const grid = name && this.store.has(name) && this.store.get(name)?.grid
    return grid ? [[name, grid]] : []
  }

  private async keep(name: string, grid: TileGrid): Promise<void> {
    if (this.kept.has(name)) return
    this.size = await this.work.addState(this.id, this.packed(name, grid))
    this.kept.add(name)
  }

  /** Writes the pixels of a state no note names, so memory can let go of them. */
  hold(name: string): void {
    if (this.kept.has(name) || this.asked.has(name)) return
    this.asked.add(name)
    void this.write(async () => {
      this.asked.delete(name)
      for (const [, grid] of this.painted(name)) await this.keep(name, grid)
    })
  }

  private packed(name: string, grid: TileGrid): SentState {
    const fresh: SentState['fresh'] = []
    const tiles = [...grid.tiles].map(([key, tile]): [number, number] => {
      let number = this.numbers.get(tile)
      if (number === undefined) {
        number = this.nextNumber++
        this.numbers.set(tile, number)
        fresh.push([number, tile])
      }
      return [key, number]
    })
    return { name, width: grid.width, height: grid.height, tiles, fresh }
  }

  /** The document's file holds everything noted so far. */
  saved(): Promise<void> {
    if (!this.unsaved) return Promise.resolve()
    this.unsaved = false
    this.notes = []
    return this.write(async () => {
      this.size = await this.work.addNote(this.id, { kind: 'saved' })
    })
  }

  /**
   * Nothing painted so far is wanted back after a crash. The file goes, unless memory let go of
   * pixels that only it has: the document may stay open, and undo still leads to them.
   */
  discard(): Promise<void> {
    this.unsaved = false
    this.notes = []
    return this.write(async () => {
      if ([...this.kept].some((name) => this.store.get(name)?.grid === null)) {
        this.size = await this.work.addNote(this.id, { kind: 'saved' })
        return
      }
      // At once, so nothing leaves memory for a file that is about to go.
      this.kept.clear()
      this.numbers = new WeakMap()
      this.size = 0
      this.tidiedSize = 0
      await this.work.removeJournal(this.id)
    })
  }

  async read(name: string): Promise<TileGrid | null> {
    if (this.closed || !this.kept.has(name)) return null
    const packed = await this.work.readState(this.id, name)
    if (!packed) return null
    const grid = new TileGrid(packed.width, packed.height)
    for (const [key, tile] of packed.tiles) grid.tiles.set(key, tile)
    return grid
  }

  private async tidyWhenLarge(): Promise<void> {
    if (this.size < Math.max(TIDY_BYTES, this.tidiedSize * 2)) return
    await this.tidyNow()
  }

  /** Leaves out states nothing can go back to any more. */
  tidy(): Promise<void> {
    return this.write(() => this.tidyNow())
  }

  private async tidyNow(): Promise<void> {
    const names = new Set(this.store.states.keys())
    for (const id of this.shows.keys()) {
      for (const name of picturesOf(this.tracked(id))) names.add(name)
    }
    const kept = [...this.kept].filter((name) => names.has(name))
    this.size = await this.work.compact(this.id, kept, this.notes)
    this.tidiedSize = this.size
    this.numbers = new WeakMap()
    this.kept.clear()
    for (const name of kept) this.kept.add(name)
  }

  /** Resolves once everything noted so far is written. */
  settled(): Promise<void> {
    return this.turn.run(() => undefined)
  }

  /** Ends it. The file goes too unless it holds work no save has, also when it misses the last. */
  close(): Promise<void> {
    return this.turn.run(async () => {
      if (this.closed) return
      this.closed = true
      if (!this.unsaved) await this.work.removeJournal(this.id)
      else await this.work.closeJournal(this.id)
    })
  }
}
