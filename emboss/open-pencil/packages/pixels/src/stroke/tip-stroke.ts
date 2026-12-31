import type { TileEdit } from '../edit'
import type { Mask } from '../mask/mask'
import type { TileGrid } from '../tiles'
import { DAB_FIELDS, DabPath, type Brush, type PenPoint } from './brush'
import { ShadedPile, type MarkShape } from './shaded-pile'

/** A brush tip made from a picture: how much it covers, 0 to 1, row by row. */
export interface PictureTip {
  width: number
  height: number
  cover: Float32Array
}

/** How the marks of a picture tip stray from the stroke. */
export interface TipStray {
  /** How far off the stroke marks land, in brush sizes. */
  scatter: number
  /** How far each is turned by chance, in degrees to each side. */
  turn: number
  /** How much smaller some are, 0 to 1. */
  shrink: number
  /** Turns every mark the way the stroke goes. */
  follow: boolean
  random: () => number
}

/** The shape of a picture as a tip. `dark` takes its dark parts where nothing is see-through. */
export function tipFromPicture(grid: TileGrid, dark = false): PictureTip {
  const { width, height } = grid
  const pixels = grid.toRgba()
  const cover = new Float32Array(width * height)
  let through = !dark
  for (let at = 0; at < cover.length; at++) through ||= pixels[at * 4 + 3] < 250
  for (let at = 0; at < cover.length; at++) {
    const [r, g, b, a] = pixels.subarray(at * 4, at * 4 + 4)
    cover[at] = through ? a / 255 : 1 - (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255
  }
  return { width, height, cover }
}

/** `tip` at half its size, for marks smaller than the picture. */
function halved({ width, height, cover }: PictureTip): PictureTip {
  const [wide, high] = [Math.ceil(width / 2), Math.ceil(height / 2)]
  const out = new Float32Array(wide * high)
  for (let y = 0; y < high; y++) {
    for (let x = 0; x < wide; x++) {
      const [left, top] = [x * 2, y * 2]
      const right = Math.min(width - 1, left + 1)
      const below = Math.min(height - 1, top + 1) * width
      const above = top * width
      out[y * wide + x] =
        (cover[above + left] + cover[above + right] + cover[below + left] + cover[below + right]) /
        4
    }
  }
  return { width: wide, height: high, cover: out }
}

/** The tip in every size a stroke can need, each half the one before. */
function sizesOf(tip: PictureTip): PictureTip[] {
  const sizes = [tip]
  for (let last = tip; last.width > 2 && last.height > 2;) {
    last = halved(last)
    sizes.push(last)
  }
  return sizes
}

const at = ({ width, height, cover }: PictureTip, x: number, y: number) =>
  x < 0 || y < 0 || x >= width || y >= height ? 0 : cover[y * width + x]

/** The tip's cover at a place in its own pixels, between the four around it. */
function blended(tip: PictureTip, x: number, y: number): number {
  const [left, top] = [Math.floor(x - 0.5), Math.floor(y - 0.5)]
  const [across, down] = [x - 0.5 - left, y - 0.5 - top]
  const above = at(tip, left, top) * (1 - across) + at(tip, left + 1, top) * across
  const below = at(tip, left, top + 1) * (1 - across) + at(tip, left + 1, top + 1) * across
  return above * (1 - down) + below * down
}

/** The tip `size` pixels at its longer side, turned by `turn` radians. */
function shapeOf(sizes: readonly PictureTip[], size: number, turn: number): MarkShape {
  const longest = Math.max(sizes[0].width, sizes[0].height)
  const level = Math.min(sizes.length - 1, Math.max(0, Math.floor(Math.log2(longest / size))))
  const tip = sizes[level]
  const scale = Math.max(tip.width, tip.height) / size
  const [cos, sin] = [Math.cos(turn) * scale, Math.sin(turn) * scale]
  return (dx, dy) =>
    blended(tip, dx * cos + dy * sin + tip.width / 2, dy * cos - dx * sin + tip.height / 2)
}

/** One stroke that leaves the marks of a picture tip. */
export function tipStroke(
  grid: TileGrid,
  brush: Brush,
  tip: PictureTip,
  stray: TipStray,
  points: readonly PenPoint[],
  selection: Mask | null = null
): TileEdit {
  const { random } = stray
  const path = new DabPath({ ...brush, pencil: false })
  for (const point of points) path.add(point)
  path.finish()
  const dabs = path.take()
  const sizes = sizesOf(tip)
  const pile = new ShadedPile(grid.width, grid.height, selection)
  const last = dabs.length - DAB_FIELDS
  const [start, end] = [points[0], points[points.length - 1]]
  // A stroke too short for a second mark still goes somewhere.
  const whole = Math.atan2(end.y - start.y, end.x - start.x)
  for (let index = 0; index < dabs.length; index += DAB_FIELDS) {
    const [x, y, radius, flow, most] = dabs.subarray(index, index + DAB_FIELDS)
    const [from, to] = [Math.max(0, index - DAB_FIELDS), Math.min(last, index + DAB_FIELDS)]
    const heading =
      from === to ? whole : Math.atan2(dabs[to + 1] - dabs[from + 1], dabs[to] - dabs[from])
    const size = radius * 2 * (1 - stray.shrink * random())
    const turned = (brush.angle ?? 0) + (random() * 2 - 1) * stray.turn
    const turn = (turned * Math.PI) / 180 + (stray.follow ? heading : 0)
    const [way, far] = [random() * 2 * Math.PI, Math.sqrt(random()) * stray.scatter * brush.size]
    const mark = {
      x: x + Math.cos(way) * far,
      y: y + Math.sin(way) * far,
      reach: size * Math.SQRT1_2 + 1,
      flow,
      most,
      shade: 0
    }
    pile.stamp(mark, shapeOf(sizes, size, turn))
  }
  return pile.paint(grid, [brush])
}
