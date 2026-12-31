import { delay } from 'es-toolkit'

import {
  PNGWriter,
  TILE,
  TILE_BYTES,
  bandTiles,
  encodeBand,
  type PNGBand,
  type Tile,
  type TileGrid
} from '@open-pencil/pixels'
import {
  LAZY_IMAGE_PREFIX,
  asPaintedPicture,
  isLazyImageName
} from '@open-pencil/scene-graph/images'
import { createMutex } from '@open-pencil/std/async'
import { randomHex } from '@open-pencil/std/random'

/** Packs one band of a PNG, on another thread where there is one. */
export type BandPacker = (
  tiles: readonly (Tile | undefined)[],
  width: number,
  rows: number
) => Promise<PNGBand>

/** Lets input and drawing run between two pieces of work. */
export const pause = (): Promise<void> => delay(0)

async function packHere(tiles: readonly (Tile | undefined)[], width: number, rows: number) {
  await pause()
  return encodeBand(tiles, width, rows)
}

/**
 * One state of a picture: what a layer shows under `name`. Its pixels never change; painting makes
 * the next state, which shares every tile the stroke left alone.
 */
export interface PictureState {
  readonly name: string
  readonly width: number
  readonly height: number
  /** Null while the pixels are only in the journal. */
  grid: TileGrid | null
  /** The picture file, once something asked for it. */
  png: Uint8Array | null
  /** Shared by the states that follow each other, so only what changed between them is packed. */
  readonly packer: PicturePacker
  /** How its pixels are made from other pictures, for one that can be made again at any time. */
  readonly making: PictureMaking | null
}

export interface PictureMaking {
  /** The pictures it is made from. */
  readonly from: readonly string[]
  /** Works the pixels out. `signal` says that nobody wants them any more. */
  readonly make: (signal: AbortSignal) => Promise<TileGrid>
}

interface PictureSize {
  width: number
  height: number
}

/** Writes the PNGs of one picture's states, and which of them holds its file now. */
class PicturePacker {
  readonly writer = new PNGWriter()
  private latest: PictureState | null = null

  /** Keeps `png` for `state` and lets go of the file of the state before. */
  keep(state: PictureState, png: Uint8Array): void {
    if (this.latest && this.latest !== state) this.latest.png = null
    this.latest = state
    state.png = asPaintedPicture(png)
  }
}

/** Gets back the pixels of a state that memory let go of; null when they are nowhere. */
export type StateLoader = (name: string) => Promise<TileGrid | null>

/**
 * The painted pictures of one document by the names its layers show them under, and the decoded
 * originals painting started from, by their hash.
 */
export class PictureStore {
  readonly states = new Map<string, PictureState>()
  /** How many states hold each tile, which gives the memory they take together. */
  private readonly held = new Map<Tile, number>()
  /** Every painted picture there ever was here. */
  private readonly names = new Set<string>()
  private readonly packing = createMutex()
  private readonly loading = new Map<string, Promise<TileGrid | null>>()
  private readonly makings = new Map<PictureState, AbortController>()
  /** How many pieces of work need each of these states now. */
  private readonly reserved = new Map<string, number>()
  packBand: BandPacker = packHere
  load: StateLoader | null = null

  /** Bytes of all pixels held, each shared tile counted once. */
  get bytes(): number {
    return this.held.size * TILE_BYTES
  }

  /** Whether `name` is or was a painted picture of this document. */
  made(name: string): boolean {
    return this.names.has(name)
  }

  /** Whether `name` is a painted picture of this document. */
  has(name: string): boolean {
    return isLazyImageName(name) && this.states.has(name)
  }

  get(name: string): PictureState | undefined {
    return this.states.get(name)
  }

  /** Keeps `grid` as it is now under a new name, as the state after `previous`. */
  add(grid: TileGrid, previous?: PictureState): PictureState {
    return this.keep(LAZY_IMAGE_PREFIX + randomHex(16), grid, previous)
  }

  /**
   * Keeps a picture that is made from others under a new name, before its pixels are there. They
   * are worked out when something first asks for them, and again after memory let go of them.
   */
  addLater(making: PictureMaking, size: PictureSize, previous?: PictureState): PictureState {
    return this.register(LAZY_IMAGE_PREFIX + randomHex(16), size, making, previous)
  }

  /** Gives a state from `addLater` its pixels, when they were worked out already. */
  setPixels(state: PictureState, grid: TileGrid): void {
    if (state.grid || this.states.get(state.name) !== state) return
    this.fill(state, grid.clone())
  }

  /** Keeps the pixels of the image `hash`, which the document holds as a file. */
  addOriginal(hash: string, grid: TileGrid): PictureState {
    return this.states.get(hash) ?? this.keep(hash, grid)
  }

  /** The image `hash` of the document, whose pixels `making` gives sooner than its file. */
  addMade(hash: string, making: PictureMaking, size: PictureSize): PictureState {
    return this.states.get(hash) ?? this.register(hash, size, making)
  }

  private keep(name: string, grid: TileGrid, previous?: PictureState): PictureState {
    const state = this.register(name, grid, null, previous)
    this.fill(state, grid.clone())
    return state
  }

  private register(
    name: string,
    { width, height }: PictureSize,
    making: PictureMaking | null,
    previous?: PictureState
  ): PictureState {
    const packer = previous?.packer ?? new PicturePacker()
    const state: PictureState = { name, width, height, grid: null, png: null, packer, making }
    this.states.set(name, state)
    if (isLazyImageName(name)) this.names.add(name)
    return state
  }

  private fill(state: PictureState, grid: TileGrid): void {
    state.grid = grid
    for (const tile of grid.tiles.values()) this.held.set(tile, (this.held.get(tile) ?? 0) + 1)
  }

  /** The states work needs now that nothing in the document may name yet. */
  get reservedNames(): Iterable<string> {
    return this.reserved.keys()
  }

  /**
   * Keeps `states` and their pixels, however little memory there is, until what this gives is
   * called: for pictures that no layer shows yet while something is waited for.
   */
  reserve(states: Iterable<PictureState>): () => void {
    const names = Array.from(states, ({ name }) => name)
    for (const name of names) this.reserved.set(name, (this.reserved.get(name) ?? 0) + 1)
    return () => {
      for (const name of names.splice(0)) {
        const left = (this.reserved.get(name) ?? 1) - 1
        if (left > 0) this.reserved.set(name, left)
        else this.reserved.delete(name)
      }
    }
  }

  /** Lets go of a state's pixels; `load` gets them back. */
  spill(state: PictureState): void {
    if (!state.grid) return
    for (const tile of state.grid.tiles.values()) {
      const left = (this.held.get(tile) ?? 1) - 1
      if (left > 0) this.held.set(tile, left)
      else this.held.delete(tile)
    }
    state.grid = null
  }

  forget(state: PictureState): void {
    this.makings.get(state)?.abort()
    this.spill(state)
    this.states.delete(state.name)
  }

  /** The pixels of `name`, from the journal when memory let go of them. */
  async pixels(name: string): Promise<TileGrid | null> {
    const state = this.states.get(name)
    if (!state) return null
    if (state.grid) return state.grid
    let loading = this.loading.get(name)
    if (!loading) {
      loading = this.bring(state).finally(() => {
        this.loading.delete(name)
      })
      this.loading.set(name, loading)
    }
    const grid = await loading
    // oxlint-disable-next-line typescript/no-unnecessary-condition -- filled meanwhile, as by a second reader
    if (grid && !state.grid && this.states.get(name) === state) {
      this.fill(state, shareTiles(grid, this.states.values()))
    }
    return state.grid
  }

  /** The pixels as they were kept, or made again from the pictures they come from. */
  private async bring(state: PictureState): Promise<TileGrid | null> {
    // A finished picture that a file holds takes longer to read than to make.
    const isInFile = state.making && !this.has(state.name)
    const kept = isInFile ? null : await this.load?.(state.name)
    if (kept || !state.making) return kept ?? null
    const stop = new AbortController()
    this.makings.set(state, stop)
    try {
      return await state.making.make(stop.signal)
    } catch (error) {
      if (stop.signal.aborted) return null
      throw error
    } finally {
      this.makings.delete(state)
    }
  }

  /** The PNG of `name`, made now unless it was made before. */
  png(name: string): Uint8Array | undefined {
    const state = this.states.get(name)
    if (!state) return undefined
    if (!state.png && state.grid) {
      state.packer.keep(state, state.packer.writer.encode(state.grid))
    }
    return state.png ?? undefined
  }

  /** Whether the pixels of `name` are at hand, or its file is. */
  readable(name: string): boolean {
    const state = this.states.get(name)
    return Boolean(state?.png ?? state?.grid)
  }

  /**
   * Makes the PNGs of `names` piece by piece, so reading them afterwards takes no time. One whose
   * pixels cannot be had is left as it is.
   */
  async prepare(names: Iterable<string>): Promise<void> {
    for (const name of names) {
      if (!this.has(name)) continue
      await this.packing.run(async () => {
        const state = this.states.get(name)
        if (!state || state.png) return
        const grid = await this.pixels(name).catch((error: unknown) => {
          console.warn('[Painting] Pixels could not be read back:', error)
          return null
        })
        if (!grid) return
        const { writer } = state.packer
        for (const band of writer.stale(grid)) {
          const tiles = bandTiles(grid, band)
          if (tiles.every((tile) => tile === undefined)) continue
          const rows = Math.min(TILE, grid.height - band * TILE)
          writer.accept(band, tiles, await this.packBand(tiles, grid.width, rows))
        }
        this.png(name)
      })
    }
  }
}

const sameBytes = (a: Tile, b: Tile): boolean => {
  const x = new Uint32Array(a.buffer, a.byteOffset, a.byteLength >> 2)
  const y = new Uint32Array(b.buffer, b.byteOffset, b.byteLength >> 2)
  return x.every((value, index) => value === y[index])
}

/** `grid` with the tiles other states already hold instead of its own copies of them. */
function shareTiles(grid: TileGrid, states: Iterable<PictureState>): TileGrid {
  for (const other of states) {
    if (other.width !== grid.width || other.height !== grid.height || !other.grid) continue
    for (const [key, tile] of grid.tiles) {
      const held = other.grid.tiles.get(key)
      if (held && held !== tile && sameBytes(held, tile)) grid.tiles.set(key, held)
    }
  }
  return grid
}
