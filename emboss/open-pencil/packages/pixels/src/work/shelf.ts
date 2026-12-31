import { FULL_MASK_TILE, type MaskTile } from '../mask/mask'
import type { Tile } from '../tiles'
import type { NearTile, Port, SentTile } from '../worker/protocol'

/** The most tiles a worker keeps for later, in bytes. What a job needs right now comes on top. */
export const SHELF_BYTES = 32 * 1024 * 1024

/** The number of the shared full mask tile, which every worker has. */
export const FULL_TILE = 0

const numbers = new WeakMap<Tile | MaskTile, number>([[FULL_MASK_TILE, FULL_TILE]])
let next = FULL_TILE + 1

/** The number of a tile. Finished tiles never change, so it stands for these bytes for good. */
function numberOf(tile: Tile | MaskTile): number {
  let number = numbers.get(tile)
  if (number === undefined) {
    number = next++
    numbers.set(tile, number)
  }
  return number
}

/** A tile the next answer needs: which input, its place there, and the tile. */
export type WantedTile = [input: number, key: number, tile: Tile | MaskTile]

export interface Delivery {
  near: NearTile[]
  forget: number[]
  /** The tiles that have to go along, each once. */
  tiles: SentTile[]
}

/** The page's list of the tiles one worker has. The worker only does as it is told. */
export class PortShelf {
  /** Bytes by the number of the tile, the longest unused first. */
  private readonly held = new Map<number, number>()
  private bytes = 0
  private distrusted: number[] = []

  constructor(private readonly limit = SHELF_BYTES) {}

  /** What to send with a job that needs these tiles. */
  deliver(wanted: readonly WantedTile[]): Delivery {
    const near: NearTile[] = []
    const tiles = new Map<number, SentTile>()
    const needed = new Set<number>()
    for (const [input, key, tile] of wanted) {
      const number = numberOf(tile)
      near.push([input, key, number])
      if (number === FULL_TILE || needed.has(number)) continue
      needed.add(number)
      const bytes = this.held.get(number)
      if (bytes === undefined) {
        const set = tile instanceof Uint8ClampedArray ? 'pixels' : 'selection'
        tiles.set(number, { set, key: number, bytes: tile })
      } else {
        this.held.delete(number)
        this.held.set(number, bytes)
      }
    }
    const forget = this.distrusted
    this.distrusted = []
    for (const [number, bytes] of this.held) {
      if (this.bytes <= this.limit) break
      if (needed.has(number)) continue
      this.held.delete(number)
      this.bytes -= bytes
      forget.push(number)
    }
    return { near, forget, tiles: [...tiles.values()] }
  }

  /** Only a tile that is on its way counts as there: another job may come in between. */
  sent({ key, bytes }: SentTile): void {
    if (!bytes || this.held.has(key)) return
    this.held.set(key, bytes.byteLength)
    this.bytes += bytes.byteLength
  }

  /** After a failed job nobody knows what arrived, so everything is sent again. */
  distrust(): void {
    for (const number of this.held.keys()) this.distrusted.push(number)
    this.held.clear()
    this.bytes = 0
  }
}

const shelves = new WeakMap<Port, PortShelf>()

/** The list for a worker, the same one for everybody who gives it work. */
export function shelfOf(port: Port): PortShelf {
  let shelf = shelves.get(port)
  if (!shelf) {
    shelf = new PortShelf()
    shelves.set(port, shelf)
  }
  return shelf
}
