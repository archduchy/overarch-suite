import { Mask } from '../mask/mask'
import { polygonMask, type PixelPoint } from '../mask/shapes'
import { readSettings, type Given, type SettingsOf } from '../settings'
import { clipRect, type PixelRect, type TileGrid } from '../tiles'
import { readPixels } from '../work/near'
import { BucketQueue } from './bucket-queue'
import { colorGap, visibleColors } from './likeness'

export const LASSO_RULES = {
  /** How far from the pointer an edge is looked for, in pixels. */
  width: { start: 10, min: 0, max: 100 },
  /** How strong a colour change must be to count as an edge, 1 to 255. */
  contrast: { start: 16, min: 1, max: 255 },
  /** After this many pixels of line a point is set by itself. 0 turns that off. */
  interval: { start: 120, min: 0, max: 1000, whole: true },
  /** Slanted lines instead of the pixels' own corners. Off for hard-edged pictures. */
  soft: { start: true }
} as const

export type LassoSettings = SettingsOf<typeof LASSO_RULES>

/** Beyond this many places to look at, the line is simply straight. */
const MOST_PLACES = 1 << 20
/** Costs are counted in this part of a pixel. */
const FINE = 16
/** How many pixels of way an edge may save against plain ground. */
const DETOUR = 40
const LONGEST = FINE * (DETOUR + 1)

/** The colour change along the sides of pixels in a window. Places are the pixels' corners. */
class Sides {
  readonly cols: number
  readonly rows: number
  private readonly pixels: Int32Array
  private readonly wide: number
  private readonly high: number

  constructor(
    grid: TileGrid,
    readonly box: PixelRect,
    private readonly atBorder: number
  ) {
    this.pixels = visibleColors(readPixels(grid, box))
    this.wide = box.x1 - box.x0
    this.high = box.y1 - box.y0
    this.cols = this.wide + 1
    this.rows = this.high + 1
  }

  /** Between the pixels above and below the side from corner x, y to x + 1, y. */
  across(x: number, y: number): number {
    if (x < 0 || x >= this.wide) return 0
    if (y <= 0 || y >= this.high) return this.atBorder
    const at = y * this.wide + x
    return colorGap(this.pixels[at], this.pixels[at - this.wide])
  }

  /** Between the pixels left and right of the side from corner x, y to x, y + 1. */
  down(x: number, y: number): number {
    if (y < 0 || y >= this.high) return 0
    if (x <= 0 || x >= this.wide) return this.atBorder
    const at = y * this.wide + x
    return colorGap(this.pixels[at], this.pixels[at - 1])
  }

  /** The strongest side that ends in a corner. */
  strongest(x: number, y: number): number {
    return Math.max(this.across(x - 1, y), this.across(x, y), this.down(x, y - 1), this.down(x, y))
  }
}

/** Replaces the corners of a stair by the middles of its steps, which gives slanted lines. */
export function slantStairs(points: readonly PixelPoint[]): PixelPoint[] {
  return points.map((p, i) => {
    const next = points[(i + 1) % points.length]
    return { x: (p.x + next.x) / 2, y: (p.y + next.y) / 2 }
  })
}

/**
 * A lasso whose line runs along the strongest edges between the points that were set.
 *
 * The line follows the sides between pixels, so on a hard-edged shape it lies exactly on the
 * edge. It is the cheapest way from the last point to the pointer: a step costs little along a
 * strong colour change and much on plain ground (after Mortensen and Barrett, 1995).
 */
export class EdgeLasso {
  readonly settings: LassoSettings
  private readonly costs: Uint16Array
  /** Every point that was set, and the way from it to the next one. */
  private readonly parts: { from: PixelPoint; way: PixelPoint[] }[] = []
  private live: PixelPoint[] = []

  constructor(
    private readonly grid: TileGrid,
    settings: Given<LassoSettings> = {}
  ) {
    this.settings = readSettings(LASSO_RULES, settings)
    const { contrast } = this.settings
    this.costs = Uint16Array.from({ length: 256 }, (_, gap) =>
      Math.round(FINE * (1 + DETOUR * (contrast / (contrast + gap)) ** 2))
    )
  }

  /** The points that are set. */
  get points(): PixelPoint[] {
    return this.parts.map(({ from }) => from)
  }

  /** Sets a point: the first one, or the end of the line so far. */
  press(x: number, y: number): void {
    const last = this.parts.at(-1)
    if (!last) {
      this.parts.push({ from: this.snap(x, y), way: [] })
      return
    }
    this.move(x, y)
    const end = this.live.at(-1)
    if (end) this.setAt(this.live.length - 1)
  }

  /** The pointer goes here. The line then ends at the nearest strong edge. */
  move(x: number, y: number): void {
    const last = this.parts.at(-1)
    if (!last) return
    this.live = this.way(last.from, this.snap(x, y))
    const { interval } = this.settings
    // The half near the pointer still changes; the half behind it has settled.
    if (interval > 0 && this.live.length > interval) this.setAt(this.live.length >> 1)
  }

  /** Takes back the last point. */
  back(): void {
    this.parts.pop()
    const last = this.parts.at(-1)
    if (last) last.way = []
    this.live = []
  }

  /** The line from the first point to the pointer, for showing. */
  line(): PixelPoint[] {
    return [
      ...this.parts.flatMap(({ from, way }) => [from, ...way.slice(1, -1)]),
      ...this.live.slice(1)
    ]
  }

  /** Closes the line back to the first point, along edges too, and gives what is inside. */
  close(): Mask {
    const { width, height } = this.grid
    const first = this.parts.at(0)
    const last = this.parts.at(-1)
    if (!first || !last || first === last) return new Mask(width, height)
    const settled = this.parts.flatMap(({ from, way }) => [from, ...way.slice(1, -1)])
    const outline = [...settled, ...this.way(last.from, first.from).slice(1, -1)]
    const { soft } = this.settings
    return polygonMask(width, height, soft ? slantStairs(outline) : outline, soft)
  }

  /** Sets a point on the live line; what lies behind it stays as it is. */
  private setAt(index: number): void {
    const last = this.parts.at(-1)
    const at = this.live.at(index)
    if (!last || !at || index === 0) return
    last.way = this.live.slice(0, index + 1)
    this.parts.push({ from: at, way: [] })
    this.live = this.live.slice(index)
  }

  /** The corner with the strongest edge near a place, or the nearest corner without one. */
  private snap(x: number, y: number): PixelPoint {
    const { width, height } = this.grid
    const near = {
      x: Math.min(width, Math.max(0, Math.round(x))),
      y: Math.min(height, Math.max(0, Math.round(y)))
    }
    const reach = this.settings.width
    const box = clipRect(
      {
        x0: near.x - reach - 1,
        y0: near.y - reach - 1,
        x1: near.x + reach + 1,
        y1: near.y + reach + 1
      },
      width,
      height
    )
    if (reach === 0 || !box) return near
    const sides = new Sides(this.grid, box, 0)
    let best = near
    let most = this.settings.contrast - 1
    let nearest = Infinity
    for (let cy = 0; cy < sides.rows; cy++) {
      for (let cx = 0; cx < sides.cols; cx++) {
        const far = (cx + box.x0 - x) ** 2 + (cy + box.y0 - y) ** 2
        if (far > reach * reach) continue
        const gap = sides.strongest(cx, cy)
        if (gap < most || (gap === most && far >= nearest)) continue
        most = gap
        nearest = far
        best = { x: cx + box.x0, y: cy + box.y0 }
      }
    }
    return best
  }

  /** The cheapest way between two corners, both included, one pixel's side per step. */
  private way(from: PixelPoint, to: PixelPoint): PixelPoint[] {
    if (from.x === to.x && from.y === to.y) return [from]
    const margin = Math.ceil(this.settings.width) + 24
    const box = clipRect(
      {
        x0: Math.min(from.x, to.x) - margin,
        y0: Math.min(from.y, to.y) - margin,
        x1: Math.max(from.x, to.x) + margin,
        y1: Math.max(from.y, to.y) + margin
      },
      this.grid.width,
      this.grid.height
    )
    if (!box || (box.x1 - box.x0) * (box.y1 - box.y0) > MOST_PLACES) return [from, to]
    // The picture's own border is a very weak edge: cut-out things may end there, but it must not
    // draw the line away from plain ground beside it.
    const sides = new Sides(this.grid, box, Math.round(this.settings.contrast / 4))
    const { cols } = sides
    const start = (from.y - box.y0) * cols + from.x - box.x0
    const end = (to.y - box.y0) * cols + to.x - box.x0
    const before = this.search(sides, start, end)
    const out: PixelPoint[] = []
    for (let at = end; at !== start; at = before[at]) {
      out.push({ x: (at % cols) + box.x0, y: Math.floor(at / cols) + box.y0 })
    }
    return [...out, from].reverse()
  }

  /** For every corner on the cheapest way to `end`: the corner before it. */
  private search(sides: Sides, start: number, end: number): Int32Array {
    const { cols, rows } = sides
    const least = new Int32Array(cols * rows).fill(0x7fffffff)
    const before = new Int32Array(cols * rows)
    const queue = new BucketQueue(LONGEST)
    const step = (at: number, to: number, gap: number) => {
      const cost = queue.cost + this.costs[gap]
      if (cost >= least[to]) return
      least[to] = cost
      before[to] = at
      queue.push(to, cost)
    }
    least[start] = 0
    queue.push(start, 0)
    for (let at = queue.pop(); at >= 0 && at !== end; at = queue.pop()) {
      if (queue.cost > least[at]) continue
      const x = at % cols
      const y = Math.floor(at / cols)
      if (x > 0) step(at, at - 1, sides.across(x - 1, y))
      if (x < cols - 1) step(at, at + 1, sides.across(x, y))
      if (y > 0) step(at, at - cols, sides.down(x, y - 1))
      if (y < rows - 1) step(at, at + cols, sides.down(x, y))
    }
    return before
  }
}
