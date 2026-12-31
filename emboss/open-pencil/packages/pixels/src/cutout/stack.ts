import { blendOver, closeTile, openPicture, openTile, type OpenTile } from '../blend/mix'
import type { PaintBlend } from '../blend/modes'
import { FULL_MASK_TILE } from '../mask/mask'
import { TILE_PIXELS, TileGrid, type Tile } from '../tiles'
import { requireSameSize, tilesRound } from '../work/near'
import { maskReach, maskTileOf, type LayerMask } from './layer-mask'

/** One layer of a stack. All pictures and masks have the size of the stack. */
export interface StackLayer {
  /** A picture, or the layers of a group, the lowest first. A group is mixed by itself first. */
  content: TileGrid | readonly StackLayer[]
  /** 0 to 1. */
  opacity?: number
  blend?: PaintBlend
  hidden?: boolean
  mask?: LayerMask | null
  /** Shows only inside the shape of the nearest layer below that isn't clipped itself. */
  clipped?: boolean
}

const isGroup = (content: StackLayer['content']): content is readonly StackLayer[] =>
  !(content instanceof TileGrid)

/** Layers together with what is clipped to them. */
interface Run {
  base: StackLayer
  clipped: StackLayer[]
}

/**
 * Sorts a stack into runs. Several clipped layers in a row all belong to the same base; without
 * one below them, the lowest is the base. A hidden base hides its whole run.
 */
function runsOf(layers: readonly StackLayer[]): Run[] {
  const runs: Run[] = []
  for (const layer of layers) {
    const last = runs.at(-1)
    if (layer.clipped && last) last.clipped.push(layer)
    else runs.push({ base: layer, clipped: [] })
  }
  return runs
}

const shows = (layer: StackLayer) => !layer.hidden && (layer.opacity ?? 1) > 0

/**
 * Mixes a stack of layers with masks and clipping, tile by tile. It is the measure for whatever
 * draws the same stack on the screen: worked out with unrounded numbers and rounded once.
 *
 * A base with clipped layers is a small picture of its own: the clipped layers are blended with
 * the base alone and keep its shape, and the result goes onto the stack with the blend mode and
 * opacity of the base. Fully see-through pixels of the result are 0 everywhere.
 */
export class LayerStack {
  constructor(
    readonly width: number,
    readonly height: number,
    readonly layers: readonly StackLayer[]
  ) {
    this.check(layers)
  }

  /** One tile of the finished picture, or none where it is empty. */
  tile(key: number): Tile | undefined {
    const open = openTile()
    return this.draw(this.layers, key, open) ? closeTile(open) : undefined
  }

  /** The whole picture. */
  picture(): TileGrid {
    const grid = new TileGrid(this.width, this.height)
    for (const key of grid.allKeys()) {
      const tile = this.tile(key)
      if (tile) grid.tiles.set(key, tile)
    }
    return grid
  }

  /** The tiles to work out again when tiles of a layer's painted mask changed. */
  changedByMask(layer: LayerMask, keys: Iterable<number>): Set<number> {
    return tilesRound(keys, maskReach(layer.settings), this)
  }

  private check(layers: readonly StackLayer[]): void {
    for (const { content, mask, opacity = 1 } of layers) {
      if (!(opacity >= 0 && opacity <= 1)) throw new RangeError('Opacity must be from 0 to 1')
      requireSameSize(this, mask?.mask)
      if (isGroup(content)) this.check(content)
      else requireSameSize(this, content)
    }
  }

  /** Draws layers onto a tile. Answers whether anything was there to draw. */
  private draw(layers: readonly StackLayer[], key: number, onto: OpenTile): boolean {
    let any = false
    for (const { base, clipped } of runsOf(layers)) {
      const part = shows(base) ? this.open(base, key) : null
      if (!part) continue
      for (const layer of clipped) {
        const over = shows(layer) ? this.open(layer, key) : null
        if (over) blendOver(part, over, layer.opacity ?? 1, layer.blend, true)
      }
      blendOver(onto, part, base.opacity ?? 1, base.blend)
      any = true
    }
    return any
  }

  /** A layer's own tile with its mask, without its opacity. */
  private open({ content, mask }: StackLayer, key: number): OpenTile | null {
    const group = isGroup(content)
    const tile = group ? undefined : content.tiles.get(key)
    if (!group && !tile) return null
    const picked = mask ? maskTileOf(mask, key) : FULL_MASK_TILE
    if (!picked) return null
    if (tile) return openPicture(tile, picked)
    const out = openTile()
    if (!group || !this.draw(content, key, out)) return null
    if (picked === FULL_MASK_TILE) return out
    for (let i = 0; i < TILE_PIXELS; i++) out[i * 4 + 3] *= picked[i] / 255
    return out
  }
}
