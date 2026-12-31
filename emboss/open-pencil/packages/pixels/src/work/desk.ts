import { FULL_MASK_TILE, Mask, type MaskTile } from '../mask/mask'
import { TileGrid, type Tile } from '../tiles'
import type { InputInfo, Jobs, NearTile, SentResult, SentTile } from '../worker/protocol'
import type { TileResult, WorkInputs } from './kind'
import { kindOf } from './kinds'
import { packResult } from './results'
import { FULL_TILE } from './shelf'

/** A piece of work that a worker has open. */
interface OpenWork {
  inputs: Inputs
  tileOf(key: number): TileResult
}

/** The inputs of a piece of work, with the tiles that are needed at the moment. */
class Inputs {
  readonly named: WorkInputs = { pictures: {}, masks: {} }
  private readonly list: (TileGrid | Mask)[]

  constructor(private readonly infos: readonly InputInfo[]) {
    this.list = infos.map(({ name, is, width, height }) => {
      if (is === 'picture') return (this.named.pictures[name] = new TileGrid(width, height))
      return (this.named.masks[name] = new Mask(width, height))
    })
  }

  /** Exchanges the tiles. Inputs that are there whole keep theirs. */
  fill(near: readonly NearTile[], tiles: ReadonlyMap<number, Tile | MaskTile>): void {
    this.list.forEach((input, i) => {
      if (!this.infos[i].whole) input.tiles.clear()
    })
    this.put(near, tiles)
  }

  /** Whether a tile is one of those that were sent here. */
  has(tile: Tile | MaskTile): boolean {
    return this.list.some((input) => [...input.tiles.values()].includes(tile))
  }

  put(near: readonly NearTile[], tiles: ReadonlyMap<number, Tile | MaskTile>): void {
    for (const [index, key, sent] of near) {
      const input = this.list[index]
      const tile = sent === FULL_TILE ? FULL_MASK_TILE : tiles.get(sent)
      if (input instanceof TileGrid && tile instanceof Uint8ClampedArray) input.tiles.set(key, tile)
      else if (input instanceof Mask && tile && !(tile instanceof Uint8ClampedArray)) {
        input.tiles.set(key, tile)
      } else throw new RangeError('The page did not send a tile')
    }
  }
}

/** The tiles for one job: those that were here already, and those that come with it. */
class Arrivals {
  readonly tiles = new Map<number, Tile | MaskTile>()

  constructor(
    private readonly shelf: Map<number, Tile | MaskTile>,
    near: readonly NearTile[],
    forget: readonly number[]
  ) {
    for (const [, , sent] of near) {
      const tile = shelf.get(sent)
      if (tile) this.tiles.set(sent, tile)
    }
    for (const sent of forget) shelf.delete(sent)
  }

  add(sent: readonly SentTile[]): void {
    for (const { key, bytes } of sent) {
      if (!bytes) continue
      this.shelf.set(key, bytes)
      this.tiles.set(key, bytes)
    }
  }
}

/** Does pieces of work in a worker, tile by tile. */
export class WorkDesk {
  private readonly shelf = new Map<number, Tile | MaskTile>()
  private readonly works = new Map<number, OpenWork>()

  open({ work, type, settings, inputs: infos, near, forget }: Jobs['work-open']['open']) {
    const arrivals = new Arrivals(this.shelf, near, forget)
    return {
      tiles: (sent: SentTile[]) => arrivals.add(sent),
      run: async () => {
        const kind = await kindOf(type)
        const inputs = new Inputs(infos)
        inputs.put(near, arrivals.tiles)
        const tileOf = kind.open(kind.check(settings), inputs.named)
        this.works.set(work, { inputs, tileOf })
        return null
      }
    }
  }

  tile({ work, key, near, forget }: Jobs['work-tile']['open']) {
    const arrivals = new Arrivals(this.shelf, near, forget)
    return {
      tiles: (sent: SentTile[]) => arrivals.add(sent),
      run: (): SentResult => {
        const open = this.works.get(work)
        if (!open) throw new Error('This piece of work is not open')
        open.inputs.fill(near, arrivals.tiles)
        // An answer is handed over for good, but tiles that were sent here are needed again.
        const packed = packResult(open.tileOf(key))
        const { tile, mask } = packed
        if (tile instanceof Uint8ClampedArray && open.inputs.has(tile)) packed.tile = tile.slice()
        if (mask instanceof Uint8Array && open.inputs.has(mask)) packed.mask = mask.slice()
        return packed
      }
    }
  }

  close({ work }: Jobs['work-close']['open']) {
    return {
      run: () => {
        this.works.delete(work)
        return null
      }
    }
  }
}
