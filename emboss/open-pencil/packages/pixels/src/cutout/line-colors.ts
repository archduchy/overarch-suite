import type { RGBColor } from '../blend/paint'
import type { Mask } from '../mask/mask'
import { TILE, keyOf, pixelsOf, type TileGrid } from '../tiles'

/** Pixels along a line with their colours, by columns so that loops over them stay fast. */
export interface LineColors {
  count: number
  x: Float32Array
  y: Float32Array
  r: Float32Array
  g: Float32Array
  b: Float32Array
}

/** What a line gives to one pixel: its colour there, and how far the line is. */
export interface Carried {
  far: number
  r: number
  g: number
  b: number
}

/** From this distance on only some of a line's pixels are asked, fewer the farther it is. */
const SAMPLED_FROM = 32
/** But never fewer than this. */
const FEWEST = 24

/** A repeatable number, 0 to 255, that follows no pattern along a line. */
const scatter = (x: number, y: number) =>
  Math.imul(Math.imul(x, 73856093) ^ Math.imul(y, 19349663), 0x9e3779b1) >>> 24

const lineColors = (length: number): LineColors => ({
  count: 0,
  x: new Float32Array(length),
  y: new Float32Array(length),
  r: new Float32Array(length),
  g: new Float32Array(length),
  b: new Float32Array(length)
})

/** Lists the pixels that hold `value` and touch, side by side, one that doesn't. */
function pixelsAlong(area: Mask, value: 0 | 255): number[] {
  const out: number[] = []
  const box = area.bounds()
  if (!box) return out
  const { width, height } = area
  // Around an area that holds 0 outside, the pixels wanted lie one pixel beyond its bounds.
  const [y0, y1] = [Math.max(0, box.y0 - 1), Math.min(height, box.y1 + 1)]
  const [x0, x1] = [Math.max(0, box.x0 - 1), Math.min(width, box.x1 + 1)]
  const readRow = (y: number) => {
    const row = new Uint8Array(width).fill(value)
    if (y >= 0 && y < height) area.readRow(y, 0, row)
    return row
  }
  let above = readRow(y0 - 1)
  let row = readRow(y0)
  for (let y = y0; y < y1; y++) {
    const below = readRow(y + 1)
    for (let x = x0; x < x1; x++) {
      if (row[x] !== value) continue
      const left = x > 0 && row[x - 1] !== value
      const right = x + 1 < width && row[x + 1] !== value
      if (left || right || above[x] !== value || below[x] !== value) out.push(x, y)
    }
    above = row
    row = below
  }
  return out
}

/**
 * The colours along a drawn line: along the inside of an area (`value` 255) or along its outside
 * (0). Each is the average of the pixel and its neighbours on the same side of the line, counted
 * by alpha, so that grain matters less. See-through pixels give none. `needs` gets the tiles that
 * were looked at.
 */
export function colorsAlong(
  grid: TileGrid,
  area: Mask,
  value: 0 | 255,
  needs: Set<number>
): LineColors {
  const places = pixelsAlong(area, value)
  const out = lineColors(places.length / 2)
  for (let i = 0; i < places.length; i += 2) {
    let r = 0
    let g = 0
    let b = 0
    let all = 0
    for (
      let y = Math.max(0, places[i + 1] - 1);
      y <= Math.min(grid.height - 1, places[i + 1] + 1);
      y++
    ) {
      for (let x = Math.max(0, places[i] - 1); x <= Math.min(grid.width - 1, places[i] + 1); x++) {
        if (area.at(x, y) !== value) continue
        const key = keyOf(Math.floor(x / TILE), Math.floor(y / TILE))
        needs.add(key)
        const tile = grid.tiles.get(key)
        if (!tile) continue
        const word = pixelsOf(tile)[(y % TILE) * TILE + (x % TILE)]
        const alpha = word >>> 24
        r += (word & 255) * alpha
        g += ((word >>> 8) & 255) * alpha
        b += ((word >>> 16) & 255) * alpha
        all += alpha
      }
    }
    if (all === 0) continue
    const at = out.count++
    out.x[at] = places[i]
    out.y[at] = places[i + 1]
    out.r[at] = r / all
    out.g[at] = g / all
    out.b[at] = b / all
  }
  return out
}

/**
 * The part of a line that can matter to any pixel of a square: `size` pixels wide, its first pixel
 * at x, y. Nothing beyond twice the shortest way counts, see `carry`. With `sampled`, a line far away
 * gives only some of its pixels, always the same ones.
 */
export function lineNear(
  line: LineColors,
  x: number,
  y: number,
  size: number,
  sampled = false
): LineColors {
  const cx = x + (size - 1) / 2
  const cy = y + (size - 1) / 2
  const half = ((size - 1) / 2) * Math.SQRT2
  let nearest = Infinity
  for (let i = 0; i < line.count; i++) {
    nearest = Math.min(nearest, (line.x[i] - cx) ** 2 + (line.y[i] - cy) ** 2)
  }
  const far = (2 * (Math.sqrt(nearest) + half) + half + 1) ** 2
  let picked: number[] = []
  for (let i = 0; i < line.count; i++) {
    if ((line.x[i] - cx) ** 2 + (line.y[i] - cy) ** 2 <= far) picked.push(i)
  }
  if (sampled && nearest >= SAMPLED_FROM ** 2) {
    const step = 2 ** Math.floor(Math.log2(Math.sqrt(nearest) / 8))
    const some = picked.filter((i) => scatter(line.x[i], line.y[i]) % step === 0)
    if (some.length >= FEWEST) picked = some
  }
  const out = lineColors(picked.length)
  out.count = picked.length
  for (const name of ['x', 'y', 'r', 'g', 'b'] as const) {
    for (let i = 0; i < picked.length; i++) out[name][i] = line[name][picked[i]]
  }
  return out
}

/**
 * Carries the colours of a line to a pixel: the average of the line's pixels, where the nearest
 * counts most and the weight falls evenly to nothing at twice its distance. A colour that was
 * given by hand is used as it is.
 */
export function carry(
  line: LineColors,
  given: RGBColor | null,
  x: number,
  y: number,
  to: Carried
): void {
  let nearest = Infinity
  for (let i = 0; i < line.count; i++) {
    const dx = line.x[i] - x
    const dy = line.y[i] - y
    const way = dx * dx + dy * dy
    if (way < nearest) nearest = way
  }
  to.far = Math.sqrt(nearest)
  if (given) {
    to.r = given[0]
    to.g = given[1]
    to.b = given[2]
    return
  }
  const end = 4 * nearest
  const slope = 1 / (2 * to.far)
  let r = 0
  let g = 0
  let b = 0
  let all = 0
  for (let i = 0; i < line.count; i++) {
    const dx = line.x[i] - x
    const dy = line.y[i] - y
    const way = dx * dx + dy * dy
    if (way >= end) continue
    const weight = 1 - Math.sqrt(way) * slope
    r += line.r[i] * weight
    g += line.g[i] * weight
    b += line.b[i] * weight
    all += weight
  }
  to.r = r / all
  to.g = g / all
  to.b = b / all
}
