import { Painter } from '../blend/paint'
import type { MaskTile } from '../mask/mask'
import { changedTile } from '../edited-tiles'
import { TILE, clipRect, keysIn, txOf, tyOf, type PixelRect, type Tile } from '../tiles'
import { DAB_FIELDS, type Brush } from './brush'
import { DabMask } from './dab-mask'

/** Which share of a stroke's tiles one worker does: `index` of `count`. */
export interface Share {
  index: number
  count: number
}

/** Deals tiles out so that neighbours go to different workers, in rows and in columns. */
export function isMine(key: number, { index, count }: Share): boolean {
  const skip = count > 2 ? (count >> 1) + 1 : 1
  const tx = txOf(key)
  const ty = tyOf(key)
  // Only places inside a picture count, so neither is negative.
  return (tx + ty * skip) % count === index
}

const WHOLE: PixelRect = { x0: 0, y0: 0, x1: TILE, y1: TILE }

/**
 * One share of a stroke at full size. All shares together give the very bytes `Stroke` gives,
 * because every tile depends on the dabs alone.
 */
export class StrokePart {
  private readonly mask: DabMask
  private readonly painter: Painter

  constructor(width: number, height: number, brush: Brush, share: Share) {
    this.mask = new DabMask(width, height, brush, (key) => isMine(key, share))
    this.painter = new Painter(brush)
  }

  stamp(dabs: Float64Array): void {
    this.mask.stamp(dabs)
  }

  /** The tiles this share has painted on so far. */
  keys(): Iterable<number> {
    return this.mask.tiles.keys()
  }

  /** The finished tile: new, `undefined` when it is empty now, `null` when nothing changed. */
  paint(key: number, base: Tile | undefined, picked: MaskTile | null): Tile | undefined | null {
    const pile = this.mask.tiles.get(key)
    if (!pile) return null
    return changedTile(base, key, (out) => this.painter.apply(base, pile, picked, out, WHOLE))
  }
}

/** Every tile a list of dabs can touch. */
export function dabTiles(dabs: Float64Array, width: number, height: number): Set<number> {
  const keys = new Set<number>()
  for (let i = 0; i < dabs.length; i += DAB_FIELDS) {
    const [x, y, radius] = dabs.subarray(i, i + 3)
    const far = Math.max(0.5, radius) + 0.5
    const box = clipRect({ x0: x - far, y0: y - far, x1: x + far, y1: y + far }, width, height)
    if (box) for (const key of keysIn(box)) keys.add(key)
  }
  return keys
}
