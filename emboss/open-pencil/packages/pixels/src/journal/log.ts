import { TileGrid, type Tile } from '../tiles'
import {
  JOURNAL_START,
  noteRecord,
  readTile,
  scanJournal,
  stateRecord,
  tileId,
  tileRecord,
  type JournalContents,
  type JournalEntry,
  type JournalState
} from './format'

/** A file that is read and written at once; a `FileSystemSyncAccessHandle` is one. */
export interface JournalFile {
  read(into: Uint8Array<ArrayBuffer>, options: { at: number }): number
  write(from: Uint8Array<ArrayBuffer>, options: { at: number }): number
  truncate(size: number): void
  getSize(): number
  flush(): void
}

/** The journal of one open document: opens or starts it, cuts a torn end off, adds to it. */
export class JournalLog {
  private readonly read = (at: number, length: number): Uint8Array<ArrayBuffer> => {
    const out = new Uint8Array(length)
    return out.subarray(0, this.file.read(out, { at }))
  }

  /** What the file held when it was opened. */
  readonly found: JournalContents
  private readonly tiles: JournalContents['tiles']
  private readonly states = new Map<string, JournalState>()
  private end: number

  constructor(private readonly file: JournalFile) {
    this.found = scanJournal(this.read, file.getSize())
    this.tiles = new Map(this.found.tiles)
    this.end = this.found.end
    if (this.found.damaged) file.truncate(this.end)
    if (this.end === 0) this.append(JOURNAL_START)
    for (const entry of this.found.entries) {
      if (entry.kind === 'state') this.states.set(entry.state.name, entry.state)
    }
    file.flush()
  }

  /** Bytes in the file. */
  get size(): number {
    return this.end
  }

  /**
   * Writes a state: first the tiles the file doesn't have, then the list, so a list never names
   * a tile that is not there. `tiles` has to hold at least the new ones.
   */
  async addState(state: JournalState, tiles: Iterable<Tile>): Promise<void> {
    if (this.states.has(state.name)) return
    const list = [...tiles]
    const named = await Promise.all(list.map(async (tile) => ({ tile, id: await tileId(tile) })))
    const given = new Map(named.map(({ tile, id }) => [id, tile]))
    for (const id of new Set(state.tiles.values())) {
      if (this.tiles.has(id)) continue
      const tile = given.get(id)
      if (!tile) throw new RangeError('A tile of the state is missing')
      const at = this.end
      this.append(tileRecord(id, tile))
      this.tiles.set(id, { at, length: this.end - at })
    }
    this.append(stateRecord(state))
    this.states.set(state.name, state)
    this.file.flush()
  }

  addNote(note: unknown): void {
    this.append(noteRecord(note))
    this.file.flush()
  }

  hasState(name: string): boolean {
    return this.states.has(name)
  }

  /** A state's pixels, or null when the file has no such state or not all of its tiles. */
  readState(name: string): TileGrid | null {
    const state = this.states.get(name)
    if (!state) return null
    const grid = new TileGrid(state.width, state.height)
    const loaded = new Map<string, ReturnType<typeof readTile>>()
    for (const [key, id] of state.tiles) {
      const place = this.tiles.get(id)
      let tile = loaded.get(id)
      if (tile === undefined) {
        tile = place ? readTile(this.read, place) : null
        loaded.set(id, tile)
      }
      if (!tile) return null
      grid.tiles.set(key, tile)
    }
    return grid
  }

  /**
   * Copies only some states and notes, and the tiles they show, into another empty file. The
   * caller swaps the files; until then this one stays whole.
   */
  copyTo(file: JournalFile, entries: Iterable<JournalEntry>): JournalLog {
    const log = new JournalLog(file)
    for (const entry of entries) {
      if (entry.kind === 'note') {
        log.append(noteRecord(entry.note))
        continue
      }
      for (const id of new Set(entry.state.tiles.values())) {
        const place = this.tiles.get(id)
        if (!place || log.tiles.has(id)) continue
        const at = log.end
        log.append(this.read(place.at, place.length))
        log.tiles.set(id, { at, length: place.length })
      }
      log.append(stateRecord(entry.state))
      log.states.set(entry.state.name, entry.state)
    }
    file.flush()
    return log
  }

  private append(bytes: Uint8Array<ArrayBuffer>): void {
    if (this.file.write(bytes, { at: this.end }) !== bytes.length) {
      this.file.truncate(this.end)
      throw new Error('The journal could not be written')
    }
    this.end += bytes.length
  }
}
