import { COVER, Painter, type Paint } from '../blend/paint'
import type { TileEdit } from '../edit'
import { editTiles } from '../edited-tiles'
import type { Mask } from '../mask/mask'
import {
  TILE,
  TILE_PIXELS,
  clipRect,
  growRect,
  keyOf,
  type PixelRect,
  type TileGrid
} from '../tiles'

/** How much of a pixel at `dx`, `dy` from its middle a mark covers, 0 to 1. */
export type MarkShape = (dx: number, dy: number) => number

/** A mark of a brush: where it lies, how far it reaches, and what it adds. */
export interface Mark {
  x: number
  y: number
  reach: number
  /** How much it adds to what is there, 0 to 1. */
  flow: number
  /** The most it may cover, 0 to 1. */
  most: number
  /** Which of the pile's paints it leaves. */
  shade: number
}

interface PileTile {
  cover: Uint16Array<ArrayBuffer>
  shade: Uint8Array<ArrayBuffer>
  changed: PixelRect
}

/**
 * The marks of one stroke in several colours, piled up before any is painted, so a stroke never
 * gets stronger than its opacity where it crosses itself. A pixel shows the colour of the mark
 * that last covered it well.
 */
export class ShadedPile {
  private readonly tiles = new Map<number, PileTile>()

  constructor(
    private readonly width: number,
    private readonly height: number,
    private readonly selection: Mask | null = null
  ) {}

  stamp({ x, y, reach, flow, most, shade }: Mark, shape: MarkShape): void {
    const around = { x0: x - reach, y0: y - reach, x1: x + reach, y1: y + reach }
    const box = clipRect(around, this.width, this.height)
    if (!box) return
    const full = Math.round(most * COVER)
    for (let ty = box.y0 >> 8; ty <= (box.y1 - 1) >> 8; ty++) {
      for (let tx = box.x0 >> 8; tx <= (box.x1 - 1) >> 8; tx++) {
        const [left, top] = [tx * TILE, ty * TILE]
        const inside = {
          x0: Math.max(box.x0 - left, 0),
          y0: Math.max(box.y0 - top, 0),
          x1: Math.min(box.x1 - left, TILE),
          y1: Math.min(box.y1 - top, TILE)
        }
        const tile = this.tileAt(keyOf(tx, ty), inside)
        if (!tile) continue
        for (let row = inside.y0; row < inside.y1; row++) {
          for (let column = inside.x0; column < inside.x1; column++) {
            const covered = shape(left + column + 0.5 - x, top + row + 0.5 - y) * flow
            const at = row * TILE + column
            const old = tile.cover[at]
            if (covered <= 0 || old >= full) continue
            const added = (full - old) * covered
            tile.cover[at] = old + added + 0.5
            if (added >= old * 0.5) tile.shade[at] = shade
          }
        }
      }
    }
  }

  /** The stroke on `grid`, each shade as the paint at its place in `paints`. */
  paint(grid: TileGrid, paints: readonly Paint[]): TileEdit {
    const painters = paints.map((paint) => new Painter(paint))
    const only = new Uint16Array(TILE_PIXELS)
    return editTiles(grid, this.tiles.keys(), (out, key) => {
      const tile = this.tiles.get(key)
      if (!tile) return
      const picked = this.selection?.tiles.get(key) ?? null
      const base = grid.tiles.get(key)
      for (const [shade, painter] of painters.entries()) {
        let some = false
        for (let at = 0; at < TILE_PIXELS; at++) {
          only[at] = tile.shade[at] === shade ? tile.cover[at] : 0
          some ||= only[at] > 0
        }
        if (some) painter.apply(base, only, picked, out, tile.changed)
      }
    })
  }

  private tileAt(key: number, inside: PixelRect): PileTile | null {
    if (this.selection && !this.selection.tiles.has(key)) return null
    const there = this.tiles.get(key)
    if (there) {
      growRect(there.changed, inside)
      return there
    }
    const made = {
      cover: new Uint16Array(TILE_PIXELS),
      shade: new Uint8Array(TILE_PIXELS),
      changed: { ...inside }
    }
    this.tiles.set(key, made)
    return made
  }
}
