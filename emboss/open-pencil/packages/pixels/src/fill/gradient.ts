import { Composer, type ComposeOptions } from '../blend/compose'
import type { RGBColor } from '../blend/paint'
import { emptyEdit, type TileEdit } from '../edit'
import { FULL_MASK_TILE, type Mask } from '../mask/mask'
import type { PixelPoint } from '../mask/shapes'
import { editTiles } from '../edited-tiles'
import { TILE, txOf, tyOf, type TileGrid } from '../tiles'
import { insideOf } from './fill'

export type GradientShape = 'line' | 'circle' | 'angle' | 'mirrored' | 'diamond'

export interface GradientStop {
  /** 0 at the start point, 1 at the end point. */
  at: number
  color: RGBColor
  /** 0 to 1. */
  alpha: number
}

export interface Gradient extends ComposeOptions {
  shape: GradientShape
  from: PixelPoint
  to: PixelPoint
  /** At least one, in any order. */
  stops: readonly GradientStop[]
  /** 0 to 1, over the whole gradient. */
  opacity: number
}

const STEPS = 4096

/** The colours of a gradient, worked out ahead: four numbers a step, alpha 0 to 1. */
function colorTable(stops: readonly GradientStop[], opacity: number): Float64Array {
  const sorted = [...stops].sort((a, b) => a.at - b.at)
  const out = new Float64Array((STEPS + 1) * 4)
  let next = 0
  for (let i = 0; i <= STEPS; i++) {
    const at = i / STEPS
    while (next < sorted.length && sorted[next].at <= at) next++
    const after = sorted[Math.min(next, sorted.length - 1)]
    const before = sorted[Math.max(0, next - 1)]
    const wide = after.at - before.at
    const k = wide > 0 ? Math.min(1, Math.max(0, (at - before.at) / wide)) : 0
    const mix = (a: number, b: number) => a + (b - a) * k
    for (let c = 0; c < 3; c++) out[i * 4 + c] = mix(before.color[c], after.color[c])
    out[i * 4 + 3] = mix(before.alpha, after.alpha) * opacity
  }
  return out
}

/** How far along the gradient a place is; the caller cuts it to 0 to 1. */
function placeOn(gradient: Gradient): (x: number, y: number) => number {
  const { shape, from, to } = gradient
  const dx = to.x - from.x
  const dy = to.y - from.y
  const square = dx * dx + dy * dy
  const along = (x: number, y: number) => ((x - from.x) * dx + (y - from.y) * dy) / square
  const beside = (x: number, y: number) => ((y - from.y) * dx - (x - from.x) * dy) / square
  if (shape === 'line') return along
  if (shape === 'mirrored') return (x, y) => Math.abs(along(x, y))
  if (shape === 'diamond') return (x, y) => Math.abs(along(x, y)) + Math.abs(beside(x, y))
  if (shape === 'circle') {
    const long = Math.sqrt(square)
    return (x, y) => Math.hypot(x - from.x, y - from.y) / long
  }
  return (x, y) => {
    const turn = Math.atan2(beside(x, y), along(x, y)) / (2 * Math.PI)
    return turn < 0 ? turn + 1 : turn
  }
}

/** The same small number between -0.5 and 0.5 for the same pixel, every time. */
function grain(x: number, y: number): number {
  let h = Math.imul(x, 0x9e3779b1) ^ Math.imul(y, 0x85ebca77)
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d)
  h = Math.imul(h ^ (h >>> 12), 0x297a2d39)
  return (((h ^ (h >>> 15)) >>> 0) + 0.5) / 4294967296 - 0.5
}

/**
 * Draws a gradient into the selection, or over the whole picture. Not applied yet. A fine grain,
 * the same every time, hides the steps between shades.
 */
export function gradientFill(
  grid: TileGrid,
  gradient: Gradient,
  selection: Mask | null = null
): TileEdit {
  const { from, to, stops, opacity } = gradient
  if ((from.x === to.x && from.y === to.y) || stops.length === 0) return emptyEdit()
  const table = colorTable(stops, opacity)
  const place = placeOn(gradient)
  const composer = new Composer(gradient)
  const keys = selection ? selection.tiles.keys() : grid.allKeys()
  return editTiles(grid, keys, (out, key) => {
    const picked = selection ? selection.tiles.get(key) : FULL_MASK_TILE
    if (!picked) return
    const left = txOf(key) * TILE
    const top = tyOf(key) * TILE
    const inside = insideOf(grid, key)
    for (let y = 0; y < inside.y1; y++) {
      for (let x = 0; x < inside.x1; x++) {
        const i = y * TILE + x
        if (picked[i] === 0) continue
        const at = place(left + x + 0.5, top + y + 0.5)
        const s = Math.round(Math.min(1, Math.max(0, at)) * STEPS) * 4
        const alpha = (table[s + 3] * picked[i]) / 255
        const noise = grain(left + x, top + y)
        composer.put(out, i * 4, table[s], table[s + 1], table[s + 2], alpha, noise)
      }
    }
  })
}
