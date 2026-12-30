import { clipRect } from '../tiles'
import { Mask } from './mask'

/** Counts as selected from here on when distances are measured. */
const HALF = 128
const FAR = 65535

/** How far up or down the nearest selected pixel of the same column is, `FAR` beyond `reach`. */
function columnDistances(
  mask: Mask,
  x0: number,
  y0: number,
  cols: number,
  rows: number,
  reach: number
) {
  const out = new Uint16Array(cols * rows)
  const values = new Uint8Array(cols)
  for (let y = 0; y < rows; y++) {
    mask.readRow(y0 + y, x0, values)
    const at = y * cols
    for (let x = 0; x < cols; x++) {
      const above = y > 0 ? out[at + x - cols] : FAR
      if (values[x] >= HALF) out[at + x] = 0
      else out[at + x] = above >= reach ? FAR : above + 1
    }
  }
  for (let y = rows - 2; y >= 0; y--) {
    const at = y * cols
    for (let x = 0; x < cols; x++) {
      const below = out[at + x + cols]
      if (below < reach && below + 1 < out[at + x]) out[at + x] = below + 1
    }
  }
  return out
}

/**
 * Turns one row of column distances into squared distances to the nearest selected pixel
 * anywhere: the lowest of the parabolas that stand over the row (Felzenszwalb, Huttenlocher).
 */
class RowDistances {
  private readonly place: Int32Array
  private readonly from: Float64Array
  readonly squared: Float64Array

  constructor(private readonly cols: number) {
    this.place = new Int32Array(cols)
    this.from = new Float64Array(cols + 1)
    this.squared = new Float64Array(cols)
  }

  run(down: Uint16Array, at: number): void {
    const { cols, place, from, squared } = this
    let k = -1
    for (let x = 0; x < cols; x++) {
      const d = down[at + x]
      if (d === FAR) continue
      // In the middle of a selected stretch nobody is nearest to anything outside it.
      if (d === 0 && x > 0 && x < cols - 1 && down[at + x - 1] === 0 && down[at + x + 1] === 0) {
        continue
      }
      let start = -Infinity
      while (k >= 0) {
        const other = place[k]
        const o = down[at + other]
        start = (d * d + x * x - o * o - other * other) / (2 * (x - other))
        if (start > from[k]) break
        k--
        start = -Infinity
      }
      k++
      place[k] = x
      from[k] = start
    }
    if (k < 0) {
      squared.fill(Infinity)
      return
    }
    from[k + 1] = Infinity
    for (let x = 0, j = 0; x < cols; x++) {
      while (from[j + 1] < x) j++
      const d = down[at + place[j]]
      squared[x] = down[at + x] === 0 ? 0 : (x - place[j]) ** 2 + d * d
    }
  }
}

function grown(mask: Mask, by: number): Mask {
  const { width, height } = mask
  const bounds = mask.bounds()
  if (!bounds) return mask
  const far = Math.ceil(by) + 1
  const box = clipRect(
    { x0: bounds.x0 - far, y0: bounds.y0 - far, x1: bounds.x1 + far, y1: bounds.y1 + far },
    width,
    height
  )
  if (!box) return mask
  const cols = box.x1 - box.x0
  const down = columnDistances(mask, box.x0, box.y0, cols, box.y1 - box.y0, far)
  const distances = new RowDistances(cols)
  const old = new Uint8Array(cols)
  return Mask.fromRows(width, height, box, (y, row) => {
    distances.run(down, (y - box.y0) * cols)
    mask.readRow(y, box.x0, old)
    const { squared } = distances
    for (let x = 0; x < cols; x++) {
      const share = by + 1 - Math.sqrt(squared[x])
      const value = share >= 1 ? 255 : Math.max(0, Math.round(share * 255))
      row[x] = Math.max(old[x], value)
    }
  })
}

/**
 * Makes a selection larger by some pixels, or smaller when `by` is below 0, with round corners.
 * The picture's own border is no edge: a selection that reaches it doesn't shrink from there.
 */
export function growMask(mask: Mask, by: number): Mask {
  if (by === 0) return mask
  return by > 0 ? grown(mask, by) : grown(mask.invert(), -by).invert()
}

/** A band of the given width along the edge, half of it inside and half outside. */
export function borderMask(mask: Mask, width: number): Mask {
  if (width <= 0) return new Mask(mask.width, mask.height)
  return growMask(mask, width / 2).combine(growMask(mask, -width / 2), 'subtract')
}
