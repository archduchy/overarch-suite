import { ColorCount, Nearest, paletteOf } from './palette'
import type { TracedColor } from './palette'

/** A picture to trace: straight 8-bit RGBA. */
export interface TraceSource {
  pixels: Uint8ClampedArray
  width: number
  height: number
}

/** Which palette colour each pixel belongs to. */
export interface Areas {
  width: number
  height: number
  palette: TracedColor[]
  /** The palette index of each pixel, or `CLEAR`. */
  labels: Uint8Array
  /** For a pixel on the edge between two colours, the other one, else the same as its label. */
  others: Uint8Array
  /** How much of each pixel its own label covers, 0 to 255; the other colour has the rest. */
  covers: Uint8Array
}

/** The label of what is see-through. */
export const CLEAR = 255

/** Colour steps smaller than this are noise rather than an edge. */
const STEP = 24

/** The two neighbours on opposite sides of a pixel, four ways. */
const WAYS: readonly (readonly [dx: number, dy: number])[] = [
  [1, 0],
  [0, 1],
  [1, 1],
  [1, -1]
]

/** Reads a picture into areas of few colours. */
class AreaReader {
  readonly #pixels: Uint8ClampedArray
  readonly #width: number
  readonly #height: number
  /** 1 where a pixel is a step of the way from the colour on one side of it to that on the other. */
  readonly #edges: Uint8Array

  constructor(source: TraceSource) {
    this.#pixels = source.pixels
    this.#width = source.width
    this.#height = source.height
    this.#edges = new Uint8Array(source.width * source.height)
  }

  #isClear(index: number): boolean {
    return this.#pixels[index * 4 + 3] < 128
  }

  /** Whether the colour of `at` lies on the way between those of `a` and `b`. */
  #isBetween(at: number, a: number, b: number): boolean {
    const px = this.#pixels
    let along = 0
    let whole = 0
    for (let channel = 0; channel < 3; channel++) {
      const way = px[b * 4 + channel] - px[a * 4 + channel]
      along += way * (px[at * 4 + channel] - px[a * 4 + channel])
      whole += way * way
    }
    if (whole < STEP * STEP) return false
    const share = along / whole
    if (share < 0.06 || share > 0.94) return false
    let off = 0
    for (let channel = 0; channel < 3; channel++) {
      const from = px[a * 4 + channel]
      const way = px[b * 4 + channel] - from
      off += (px[at * 4 + channel] - from - way * share) ** 2
    }
    return off < STEP * STEP
  }

  #findEdges(): void {
    const width = this.#width
    for (let y = 0; y < this.#height; y++) {
      for (let x = 0; x < width; x++) {
        const at = y * width + x
        if (this.#isClear(at)) continue
        for (const [dx, dy] of WAYS) {
          if (x < dx || x + dx >= width || y < Math.abs(dy) || y + Math.abs(dy) >= this.#height)
            continue
          const [a, b] = [at - dy * width - dx, at + dy * width + dx]
          if (this.#isClear(a) || this.#isClear(b) || !this.#isBetween(at, a, b)) continue
          this.#edges[at] = 1
          break
        }
      }
    }
  }

  #palette(most: number): TracedColor[] {
    const [plain, all] = [new ColorCount(), new ColorCount()]
    let plainOnes = 0
    let shown = 0
    for (let at = 0; at < this.#edges.length; at++) {
      if (this.#isClear(at)) continue
      const [r, g, b] = this.#pixels.subarray(at * 4, at * 4 + 3)
      shown++
      all.add(r, g, b)
      if (this.#edges[at] === 1) continue
      plainOnes++
      plain.add(r, g, b)
    }
    // A picture that is soft all over has hardly a pixel that is not on some edge.
    return paletteOf((plainOnes > shown * 0.1 ? plain : all).bins(), most)
  }

  /** The labels of the pixels round `at` that are not on an edge themselves. */
  #around(at: number, labels: Uint8Array): Set<number> {
    const width = this.#width
    const [x, y] = [at % width, Math.floor(at / width)]
    const found = new Set<number>()
    for (let ny = Math.max(0, y - 2); ny <= Math.min(this.#height - 1, y + 2); ny++)
      for (let nx = Math.max(0, x - 2); nx <= Math.min(width - 1, x + 2); nx++) {
        const near = ny * width + nx
        if (this.#edges[near] === 0 && labels[near] !== CLEAR) found.add(labels[near])
      }
    return found
  }

  /** The two colours round an edge pixel that mix to its own, and how much of the first. */
  #mixAt(at: number, labels: Uint8Array, palette: readonly TracedColor[]) {
    const [r, g, b] = this.#pixels.subarray(at * 4, at * 4 + 3)
    const around = [...this.#around(at, labels)].toSorted((a, c) => a - c)
    let best: { first: number; second: number; share: number } | null = null
    let least = STEP * STEP * 2
    for (const [index, first] of around.entries())
      for (const second of around.slice(index + 1)) {
        const [from, to] = [palette[first].color, palette[second].color]
        const way = [to[0] - from[0], to[1] - from[1], to[2] - from[2]]
        const own = [r - from[0], g - from[1], b - from[2]]
        const whole = way[0] ** 2 + way[1] ** 2 + way[2] ** 2
        const share = Math.min(
          1,
          Math.max(0, (way[0] * own[0] + way[1] * own[1] + way[2] * own[2]) / whole)
        )
        const off = own.reduce(
          (sum, value, channel) => sum + (value - way[channel] * share) ** 2,
          0
        )
        if (off >= least) continue
        least = off
        best = { first, second, share: 1 - share }
      }
    return best
  }

  read(most: number): Areas {
    this.#findEdges()
    const palette = this.#palette(most)
    const nearest = new Nearest(palette)
    const px = this.#pixels
    const labels = new Uint8Array(this.#edges.length)
    for (let at = 0; at < labels.length; at++)
      labels[at] = this.#isClear(at)
        ? CLEAR
        : nearest.of(px[at * 4], px[at * 4 + 1], px[at * 4 + 2])
    const others = labels.slice()
    const covers = new Uint8Array(labels.length).fill(255)
    for (let at = 0; at < labels.length; at++) {
      if (this.#edges[at] === 0) continue
      const mix = this.#mixAt(at, labels, palette)
      if (!mix) continue
      const more = mix.share >= 0.5
      others[at] = more ? mix.second : mix.first
      covers[at] = Math.round(255 * Math.max(mix.share, 1 - mix.share))
      labels[at] = more ? mix.first : mix.second
    }
    this.#readClearEdges(labels, others, covers)
    return { width: this.#width, height: this.#height, palette, labels, others, covers }
  }

  /** Pixels only partly see-through lie on the edge of what is shown. */
  #readClearEdges(labels: Uint8Array, others: Uint8Array, covers: Uint8Array): void {
    const nearest = new Set<number>()
    for (let at = 0; at < labels.length; at++) {
      const alpha = this.#pixels[at * 4 + 3]
      if (alpha === 0 || alpha === 255) continue
      if (alpha >= 128) {
        others[at] = CLEAR
        covers[at] = alpha
        continue
      }
      nearest.clear()
      for (const label of this.#around(at, labels)) nearest.add(label)
      const [label] = nearest
      if (label === undefined) continue
      others[at] = label
      covers[at] = 255 - alpha
    }
  }
}

export const readAreas = (source: TraceSource, colors: number): Areas =>
  new AreaReader(source).read(colors)

/** Gives patches smaller than `smallest` pixels to the neighbour they touch most. */
export function mergeSpecks({ width, height, labels, others, covers }: Areas, smallest: number) {
  const patch = new Int32Array(labels.length).fill(-1)
  const queue = new Int32Array(labels.length)
  const neighbours = (at: number): number[] => {
    const x = at % width
    const near: number[] = []
    if (x > 0) near.push(at - 1)
    if (x < width - 1) near.push(at + 1)
    if (at >= width) near.push(at - width)
    if (at < width * (height - 1)) near.push(at + width)
    return near
  }
  for (let start = 0; start < labels.length; start++) {
    if (patch[start] !== -1) continue
    const label = labels[start]
    const touched = new Map<number, number>()
    let end = 1
    queue[0] = start
    patch[start] = start
    for (let next = 0; next < end; next++) {
      for (const near of neighbours(queue[next])) {
        if (labels[near] !== label) touched.set(labels[near], (touched.get(labels[near]) ?? 0) + 1)
        else if (patch[near] === -1) {
          patch[near] = start
          queue[end++] = near
        }
      }
    }
    if (end >= smallest || touched.size === 0) continue
    const [[into]] = [...touched].toSorted((a, b) => b[1] - a[1] || a[0] - b[0])
    for (const at of queue.subarray(0, end)) {
      labels[at] = into
      others[at] = into
      covers[at] = 255
    }
  }
}
