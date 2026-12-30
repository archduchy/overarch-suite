import type { JournalEntry } from '../journal/format'
import type { PNGLimits } from '../png/decode'
import { bandTiles, type PNGWriter } from '../png/encode'
import { TILE, TileGrid, type Tile } from '../tiles'
import { sendInSlices, type WorkerPool } from './pool'
import type { Port, SentPicture } from './protocol'

const received = ({ width, height, tiles }: SentPicture): TileGrid => {
  const grid = new TileGrid(width, height)
  for (const [key, tile] of tiles) if (tile) grid.tiles.set(key, tile)
  return grid
}

/**
 * The PNG file of a picture as it is now, packed by the workers side by side. Painting may go
 * on meanwhile. Bands `writer` still knows are not packed again.
 */
export async function encodeInBackground(
  pool: WorkerPool,
  writer: PNGWriter,
  grid: TileGrid,
  signal?: AbortSignal
): Promise<Uint8Array<ArrayBuffer>> {
  const state = grid.clone()
  const stale = writer.stale(state)
  const next = stale.values()
  const pack = async (port: Port) => {
    for (const index of next) {
      signal?.throwIfAborted()
      const tiles = bandTiles(state, index)
      const rows = Math.min(TILE, state.height - index * TILE)
      const job = pool.open('band', { width: state.width, rows }, port)
      await sendInSlices(
        tiles.flatMap((bytes, key) =>
          bytes ? [() => job.tile({ set: 'pixels', key, bytes })] : []
        )
      )
      writer.accept(index, tiles, await job.run())
    }
  }
  await Promise.all(pool.ports.map(pack))
  signal?.throwIfAborted()
  return writer.encode(state)
}

/** A PNG file into tiles, away from the page. */
export async function decodeInBackground(
  pool: WorkerPool,
  file: Uint8Array<ArrayBuffer>,
  limits?: PNGLimits
): Promise<TileGrid> {
  return received(await pool.open('decode', { file, limits }).run())
}

/**
 * The page's side of the crash journal, which one worker writes. Every tile is sent once, and
 * everything lands in the file in the order it was asked for.
 */
export class BackgroundJournal {
  private readonly numbers = new WeakMap<Tile, number>()
  private next = 1
  private last: Promise<unknown> = Promise.resolve()

  constructor(
    private readonly pool: WorkerPool,
    private readonly port: Port
  ) {}

  /** Resolves once the state is safely in the file. */
  addState(name: string, grid: TileGrid): Promise<void> {
    const { width, height } = grid
    const fresh: [number, Tile][] = []
    const tiles = [...grid.tiles].map(([key, tile]): [number, number] => {
      let number = this.numbers.get(tile)
      if (number === undefined) {
        number = this.next++
        this.numbers.set(tile, number)
        fresh.push([number, tile])
      }
      return [key, number]
    })
    return this.inTurn(async () => {
      try {
        const open = { name, width, height, tiles }
        const job = this.pool.open('journal-state', open, this.port)
        await sendInSlices(
          fresh.map(
            ([key, bytes]) =>
              () =>
                job.tile({ set: 'pixels', key, bytes })
          )
        )
        await job.run()
      } catch (error) {
        // Not known to be in the file, so they are sent again with the next state.
        for (const [, tile] of fresh) this.numbers.delete(tile)
        throw error
      }
    })
  }

  addNote(note: unknown): Promise<void> {
    return this.inTurn(async () => {
      await this.pool.open('journal-note', { note }, this.port).run()
    })
  }

  private inTurn(work: () => Promise<void>): Promise<void> {
    const next = this.last.then(work)
    this.last = next.catch(() => undefined)
    return next
  }

  /** What was in the file when it was opened, in the order it was written. */
  async entries(): Promise<{ entries: JournalEntry[]; damaged: boolean }> {
    return this.pool.open('journal-entries', null, this.port).run()
  }

  /** A state's pixels, or null when the file does not have all of it. */
  async readState(name: string): Promise<TileGrid | null> {
    const picture = await this.pool.open('journal-read', { name }, this.port).run()
    return picture && received(picture)
  }
}
