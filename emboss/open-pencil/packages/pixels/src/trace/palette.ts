import type { RGBColor } from '../blend/paint'

/** A colour by how it looks: distances in it are about as large as they seem (OKLab). */
export type Seen = readonly [light: number, green: number, blue: number]

const LINEAR = Float64Array.from({ length: 256 }, (_, value) => {
  const share = value / 255
  return share <= 0.04045 ? share / 12.92 : ((share + 0.055) / 1.055) ** 2.4
})

export function seen(red: number, green: number, blue: number): Seen {
  const [r, g, b] = [LINEAR[red], LINEAR[green], LINEAR[blue]]
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b)
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b)
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b)
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s
  ]
}

export const apart = (a: Seen, b: Seen): number => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2])

/** A colour of a picture and how it looks. */
export interface TracedColor {
  color: RGBColor
  seen: Seen
}

/** Pixels of nearly one colour. */
interface Bin extends TracedColor {
  count: number
}

/** Colours nearer than this look alike. */
const ALIKE = 0.035

const ROUNDS = 12

const byte = (sum: number, count: number) => Math.round(sum / count)

/** Counts colours in cells 8 steps wide. */
export class ColorCount {
  readonly #counts = new Float64Array(32768)
  readonly #sums = new Float64Array(32768 * 3)

  add(red: number, green: number, blue: number): void {
    const cell = ((red >> 3) << 10) | ((green >> 3) << 5) | (blue >> 3)
    this.#counts[cell]++
    this.#sums[cell * 3] += red
    this.#sums[cell * 3 + 1] += green
    this.#sums[cell * 3 + 2] += blue
  }

  bins(): Bin[] {
    const bins: Bin[] = []
    for (const [cell, count] of this.#counts.entries()) {
      if (count === 0) continue
      const [r, g, b] = [0, 1, 2].map((channel) => byte(this.#sums[cell * 3 + channel], count))
      bins.push({ color: [r, g, b], seen: seen(r, g, b), count })
    }
    return bins
  }
}

function nearestOf(colors: readonly TracedColor[], to: Seen): { index: number; far: number } {
  let index = 0
  let far = Infinity
  for (const [at, color] of colors.entries()) {
    const distance = apart(color.seen, to)
    if (distance < far) [index, far] = [at, distance]
  }
  return { index, far }
}

/** The colour a cluster is painted in: its most frequent one when that stands out, else its mean. */
function clusterColor(bins: readonly Bin[]): TracedColor {
  const count = bins.reduce((sum, bin) => sum + bin.count, 0)
  const heaviest = bins.reduce((most, bin) => (bin.count > most.count ? bin : most))
  if (heaviest.count > count * 0.4) return heaviest
  const mean = (channel: number) =>
    byte(
      bins.reduce((sum, bin) => sum + bin.color[channel] * bin.count, 0),
      count
    )
  const [r, g, b] = [mean(0), mean(1), mean(2)]
  return { color: [r, g, b], seen: seen(r, g, b) }
}

/** At most `most` colours that stand for all of `bins`, fewer when no others stand out. */
export function paletteOf(bins: readonly Bin[], most: number): TracedColor[] {
  if (bins.length === 0) return []
  const total = bins.reduce((sum, bin) => sum + bin.count, 0)
  // A colour that hardly shows is left out rather than given a place of its own.
  const least = total * 0.0004
  let palette: TracedColor[] = [bins.reduce((top, bin) => (bin.count > top.count ? bin : top))]
  while (palette.length < most) {
    let best: Bin | null = null
    let worst = 0
    for (const bin of bins) {
      const { far } = nearestOf(palette, bin.seen)
      const wrong = bin.count * far * far
      if (far > ALIKE && bin.count >= least && wrong > worst) [best, worst] = [bin, wrong]
    }
    if (!best) break
    palette.push(best)
  }
  for (let round = 0; round < ROUNDS; round++) {
    const clusters = palette.map((): Bin[] => [])
    for (const bin of bins) clusters[nearestOf(palette, bin.seen).index].push(bin)
    palette = clusters.filter((cluster) => cluster.length > 0).map(clusterColor)
  }
  return palette.filter(
    (color, index) =>
      palette.findIndex((other) => apart(other.seen, color.seen) < ALIKE / 2) === index
  )
}

/** The palette's nearest colour to each colour, remembered for the next pixel that has it. */
export class Nearest {
  readonly #known = new Map<number, number>()

  constructor(private readonly palette: readonly TracedColor[]) {}

  of(red: number, green: number, blue: number): number {
    const key = (red << 16) | (green << 8) | blue
    let index = this.#known.get(key)
    if (index === undefined) {
      ;({ index } = nearestOf(this.palette, seen(red, green, blue)))
      this.#known.set(key, index)
    }
    return index
  }
}
