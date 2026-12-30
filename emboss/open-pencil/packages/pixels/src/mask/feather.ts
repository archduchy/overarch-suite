import { clipRect, type PixelRect } from '../tiles'
import { Mask } from './mask'

/** Three box blurs come within a hair of a true soft edge. Gives how far each one reaches. */
function boxReaches(sigma: number): number[] {
  const ideal = Math.sqrt(4 * sigma * sigma + 1)
  let low = Math.floor(ideal)
  if (low % 2 === 0) low--
  const small = Math.round((12 * sigma * sigma - 3 * low * low - 12 * low - 9) / (-4 * low - 4))
  return [0, 1, 2].map((i) => ((i < small ? low : low + 2) - 1) / 2)
}

/** One box blur along a line of `n` values. What lies past the ends is like the end itself. */
function blurLine(from: Uint16Array, to: Uint16Array, n: number, reach: number): void {
  const share = 1 / (2 * reach + 1)
  const first = from[0]
  const last = from[n - 1]
  let sum = first * (reach + 1)
  for (let i = 0; i < reach; i++) sum += i < n ? from[i] : last
  for (let i = 0; i < n; i++) {
    sum += i + reach < n ? from[i + reach] : last
    sum -= i > reach ? from[i - reach - 1] : first
    to[i] = sum * share + 0.5
  }
}

/** One box blur down all columns at once, row by row, which is how the memory lies. */
function blurDown(
  from: Uint16Array,
  to: Uint16Array,
  width: number,
  height: number,
  reach: number
): void {
  const share = 1 / (2 * reach + 1)
  const sums = new Int32Array(width)
  const row = (y: number) => Math.min(height - 1, Math.max(0, y)) * width
  for (let y = -reach - 1; y < reach; y++) {
    const at = row(y)
    for (let x = 0; x < width; x++) sums[x] += from[at + x]
  }
  for (let y = 0; y < height; y++) {
    const next = row(y + reach)
    const gone = row(y - reach - 1)
    const at = y * width
    for (let x = 0; x < width; x++) {
      const sum = sums[x] + from[next + x] - from[gone + x]
      sums[x] = sum
      to[at + x] = sum * share + 0.5
    }
  }
}

/** Blurs a mask and lets `shape` turn each strength, 0 to 65280, into 0 to 255. */
function blurred(mask: Mask, radius: number, shape: (strength: number) => number): Mask {
  const { width, height } = mask
  const bounds = mask.bounds()
  if (!bounds) return mask
  const reaches = boxReaches(radius)
  const far = reaches[0] + reaches[1] + reaches[2]
  const grown: PixelRect = {
    x0: bounds.x0 - far,
    y0: bounds.y0 - far,
    x1: bounds.x1 + far,
    y1: bounds.y1 + far
  }
  const box = clipRect(grown, width, height)
  if (!box) return mask
  const cols = box.x1 - box.x0
  const rows = box.y1 - box.y0
  let a = new Uint16Array(cols * rows)
  let b = new Uint16Array(cols * rows)
  const values = new Uint8Array(cols)
  let line = new Uint16Array(cols)
  let other = new Uint16Array(cols)
  for (let y = 0; y < rows; y++) {
    mask.readRow(box.y0 + y, box.x0, values)
    for (let x = 0; x < cols; x++) line[x] = values[x] << 8
    for (const reach of reaches) {
      if (reach === 0) continue
      blurLine(line, other, cols, reach)
      ;[line, other] = [other, line]
    }
    a.set(line, y * cols)
  }
  for (const reach of reaches) {
    if (reach === 0) continue
    blurDown(a, b, cols, rows, reach)
    ;[a, b] = [b, a]
  }
  return Mask.fromRows(width, height, box, (y, row) => {
    const at = (y - box.y0) * cols
    for (let x = 0; x < cols; x++) row[x] = shape(a[at + x])
  })
}

/**
 * Makes the edge soft over about `radius` pixels to both sides. The picture's own border is no
 * edge: a selection that reaches it stays full there.
 */
export function featherMask(mask: Mask, radius: number): Mask {
  if (radius <= 0) return mask
  return blurred(mask, radius, (strength) => (strength + 128) >> 8)
}

/** Rounds corners and drops specks and notches smaller than about `radius`; the edge stays sharp. */
export function smoothMask(mask: Mask, radius: number): Mask {
  if (radius <= 0) return mask
  // How much the blurred edge has to be steepened to be one pixel wide again.
  const steep = radius * Math.sqrt(2 * Math.PI)
  return blurred(mask, radius, (strength) =>
    Math.min(255, Math.max(0, Math.round((strength / 256 - 127.5) * steep + 127.5)))
  )
}
