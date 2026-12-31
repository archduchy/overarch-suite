import type { RGBColor } from '../blend/paint'
import type { PixelPoint } from '../mask/shapes'
import { CLEAR, mergeSpecks, readAreas, type Areas, type TraceSource } from './areas'
import { areaOf, contoursOf, type Field } from './contours'

export interface TraceOptions {
  /** At most this many colours. */
  colors: number
  /** Patches of fewer pixels go to what is round them. */
  smallest: number
}

/** The outlines of everything in one colour, and of what lies over it. */
export interface TracedLayer {
  color: RGBColor
  /** Closed lines in pixels; a hole runs the other way round. */
  loops: PixelPoint[][]
  /** Whether it is the colour most of the picture's edge has. */
  background: boolean
}

/**
 * The colours in the order they are painted: what is behind everything first, then from the
 * thickest shapes to the thinnest. Lines come last so, and never show at the seam of what they
 * are drawn on.
 */
function paintOrder({ width, labels, palette }: Areas, background: number): number[] {
  const pixels = palette.map(() => 0)
  const borders = palette.map(() => 1)
  for (const [at, label] of labels.entries()) {
    if (label === CLEAR) continue
    pixels[label]++
    if (at % width < width - 1 && labels[at + 1] !== label) borders[label]++
    if (at % width > 0 && labels[at - 1] !== label) borders[label]++
    if (at >= width && labels[at - width] !== label) borders[label]++
    if (at + width < labels.length && labels[at + width] !== label) borders[label]++
  }
  const thickness = (label: number) =>
    label === background ? Infinity : pixels[label] / borders[label]
  return [...pixels.keys()]
    .filter((label) => pixels[label] > 0)
    .toSorted((a, b) => (thickness(a) === thickness(b) ? a - b : thickness(b) - thickness(a)))
}

/** The colour, or `CLEAR`, that most of the picture's edge has. */
function edgeColor({ width, height, labels }: Areas): number {
  const counts = new Map<number, number>()
  const count = (at: number) => counts.set(labels[at], (counts.get(labels[at]) ?? 0) + 1)
  for (let x = 0; x < width; x++) {
    count(x)
    count((height - 1) * width + x)
  }
  for (let y = 0; y < height; y++) {
    count(y * width)
    count(y * width + width - 1)
  }
  return [...counts].reduce((most, entry) => (entry[1] > most[1] ? entry : most))[0]
}

/** 1 for each pixel of a patch in `within` that has at least one pixel of `label`. */
function patchesWith(
  { width, height, labels }: Areas,
  within: readonly boolean[],
  label: number
): Uint8Array {
  const reached = new Uint8Array(labels.length)
  const queue = new Int32Array(labels.length)
  let end = 0
  const reach = (at: number) => {
    if (reached[at] === 1 || labels[at] === CLEAR || !within[labels[at]]) return
    reached[at] = 1
    queue[end++] = at
  }
  for (let at = 0; at < labels.length; at++) if (labels[at] === label) reach(at)
  for (let next = 0; next < end; next++) {
    const at = queue[next]
    const x = at % width
    if (x > 0) reach(at - 1)
    if (x < width - 1) reach(at + 1)
    if (at >= width) reach(at - width)
    if (at < width * (height - 1)) reach(at + width)
  }
  return reached
}

/** How much of each pixel `patches` cover, with a row and column of nothing round the picture. */
function fieldOf(
  { width, height, labels, others, covers }: Areas,
  within: readonly boolean[],
  patches: Uint8Array
): Field {
  const values = new Uint8Array((width + 2) * (height + 2))
  for (let at = 0; at < labels.length; at++) {
    const own = patches[at] === 1 ? covers[at] : 0
    const other = others[at] !== CLEAR && within[others[at]] ? 255 - covers[at] : 0
    const place = (Math.floor(at / width) + 1) * (width + 2) + (at % width) + 1
    values[place] = own + other
  }
  return { width: width + 2, height: height + 2, values }
}

/**
 * A picture as few areas of few colours, from the back to the front. Each reaches under what lies
 * on it, so that no gaps show between them.
 */
export function traceAreas(source: TraceSource, { colors, smallest }: TraceOptions): TracedLayer[] {
  const areas = readAreas(source, colors)
  mergeSpecks(areas, smallest)
  const background = edgeColor(areas)
  const order = paintOrder(areas, background)
  return order.map((label, index) => {
    const within = areas.palette.map((_, other) => order.indexOf(other) >= index)
    const patches = patchesWith(areas, within, label)
    const loops = contoursOf(fieldOf(areas, within, patches)).filter(
      (loop) => Math.abs(areaOf(loop)) >= smallest / 2
    )
    return { color: areas.palette[label].color, loops, background: label === background }
  })
}
