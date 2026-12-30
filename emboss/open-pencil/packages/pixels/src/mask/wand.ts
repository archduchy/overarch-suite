import type { RGBColor } from '../blend/paint'
import { TILE, TILE_PIXELS, pixelsOf, txOf, tyOf, type TileGrid } from '../tiles'
import { Mask } from './mask'

export interface WandOptions {
  /** How far each of red, green, blue and alpha may be from the clicked pixel, 0 to 255. */
  tolerance: number
  /** Only what is joined to the clicked pixel by its sides. On unless turned off. */
  contiguous?: boolean
  /** Softens the edge by one pixel. On unless turned off. */
  soft?: boolean
}

/** Answers whether a pixel is like the clicked one. All see-through pixels are one colour. */
function likeness([r, g, b, a]: readonly number[], tolerance: number): (word: number) => boolean {
  let last = -1
  let answer = false
  return (word) => {
    if (word === last) return answer
    last = word
    const alpha = word >>> 24
    if (Math.abs(alpha - a) > tolerance) answer = false
    else if (alpha === 0 || a === 0) answer = true
    else {
      answer =
        Math.abs((word & 255) - r) <= tolerance &&
        Math.abs(((word >>> 8) & 255) - g) <= tolerance &&
        Math.abs(((word >>> 16) & 255) - b) <= tolerance
    }
    return answer
  }
}

const LIKE = 1
const PICKED = 2

function findLike(grid: TileGrid, isLike: (word: number) => boolean): Uint8Array {
  const { width, height } = grid
  const out = new Uint8Array(width * height)
  const nothing = isLike(0)
  for (const key of grid.allKeys()) {
    const left = txOf(key) * TILE
    const top = tyOf(key) * TILE
    const cols = Math.min(TILE, width - left)
    const rows = Math.min(TILE, height - top)
    const tile = grid.tiles.get(key)
    if (!tile && !nothing) continue
    const px = tile && pixelsOf(tile)
    for (let y = 0; y < rows; y++) {
      const at = (top + y) * width + left
      if (!px) out.fill(LIKE, at, at + cols)
      else for (let x = 0; x < cols; x++) if (isLike(px[y * TILE + x])) out[at + x] = LIKE
    }
  }
  return out
}

/** Marks everything joined to a place, whole rows at a time. */
function flood(field: Uint8Array, width: number, height: number, x: number, y: number): void {
  const stack = [x, y]
  for (;;) {
    const row = stack.pop()
    const start = stack.pop()
    if (row === undefined || start === undefined) return
    const line = row * width
    if (field[line + start] !== LIKE) continue
    let from = start
    while (from > 0 && field[line + from - 1] === LIKE) from--
    let to = start + 1
    while (to < width && field[line + to] === LIKE) to++
    field.fill(PICKED, line + from, line + to)
    for (const next of [row - 1, row + 1]) {
      if (next < 0 || next >= height) continue
      let open = false
      for (let i = from; i < to; i++) {
        const like = field[next * width + i] === LIKE
        if (like && !open) stack.push(i, next)
        open = like
      }
    }
  }
}

/** Selects what has the colour of a pixel, for the magic wand and the paint bucket. */
export function wandMask(grid: TileGrid, x: number, y: number, options: WandOptions): Mask {
  const { width, height } = grid
  const px = Math.floor(x)
  const py = Math.floor(y)
  if (px < 0 || py < 0 || px >= width || py >= height) return new Mask(width, height)
  const field = findLike(grid, likeness(grid.colorAt(px, py), options.tolerance))
  const joined = options.contiguous ?? true
  if (joined) flood(field, width, height, px, py)
  const wanted = joined ? PICKED : LIKE
  for (let i = 0; i < field.length; i++) field[i] = field[i] === wanted ? 1 : 0
  return maskOfField(field, width, height, options.soft ?? true)
}

/** A field of 0 and 1 as a mask; softly, every pixel takes a share of its eight neighbours. */
function maskOfField(field: Uint8Array, width: number, height: number, soft: boolean): Mask {
  const whole = { x0: 0, y0: 0, x1: width, y1: height }
  if (!soft) {
    return Mask.fromRows(width, height, whole, (y, row) => {
      const at = y * width
      for (let x = 0; x < width; x++) row[x] = field[at + x] * 255
    })
  }
  const column = new Uint8Array(width + 2)
  return Mask.fromRows(width, height, whole, (y, row) => {
    const at = y * width
    const above = y > 0 ? at - width : at
    const below = y < height - 1 ? at + width : at
    for (let x = 0; x < width; x++) {
      column[x + 1] = field[above + x] + 2 * field[at + x] + field[below + x]
    }
    column[0] = column[1]
    column[width + 1] = column[width]
    for (let x = 0; x < width; x++) {
      const sum = column[x] + 2 * column[x + 1] + column[x + 2]
      row[x] = sum === 16 ? 255 : sum * 16
    }
  })
}

/**
 * Selects by how close pixels are to any of some colours, anywhere in the picture. Up to half
 * the fuzziness away a pixel is fully selected, from there on less and less.
 */
export function colorRangeMask(
  grid: TileGrid,
  colors: readonly RGBColor[],
  fuzziness: number
): Mask {
  const reach = Math.max(1, fuzziness)
  const share = (v: number, wanted: number) => {
    const far = Math.abs(v - wanted)
    if (far <= fuzziness / 2) return 255
    return Math.max(0, Math.round(255 * (1 - (far - fuzziness / 2) / (reach / 2))))
  }
  const tables = colors.map((color) =>
    color.map((wanted) => Uint8Array.from({ length: 256 }, (_, v) => share(v, wanted)))
  )
  const mask = new Mask(grid.width, grid.height)
  for (const [key, tile] of grid.tiles) {
    const out = new Uint8Array(TILE_PIXELS)
    for (const [r, g, b] of tables) {
      for (let i = 0, o = 0; i < TILE_PIXELS; i++, o += 4) {
        const close = Math.min(r[tile[o]], g[tile[o + 1]], b[tile[o + 2]])
        if (close > out[i]) out[i] = close
      }
    }
    for (let i = 0, o = 3; i < TILE_PIXELS; i++, o += 4) {
      if (tile[o] < 255) out[i] = Math.round((out[i] * tile[o]) / 255)
    }
    mask.put(key, out)
  }
  return mask
}
