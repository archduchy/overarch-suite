import { smoothMask } from '../mask/feather'
import { Mask, type MaskTile } from '../mask/mask'
import { readSettings, type Given, type SettingsOf } from '../settings'
import { DAB_FIELDS, DabPath } from '../stroke/brush'
import {
  TILE,
  TILE_PIXELS,
  clipRect,
  growRect,
  keysIn,
  type PixelRect,
  type TileGrid
} from '../tiles'
import { boxRound, cutMask, readPixels, requireSameSize } from '../work/near'
import { colorGap, visibleColors } from './likeness'
import { RunOver, UNREACHED } from './run-over'

export const QUICK_RULES = {
  /** Diameter of the brush in pixels. */
  size: { start: 30, min: 1, max: 500 },
  /** How far the selection may run beyond the brush, in pixels. */
  spread: { start: 40, min: 0, max: 300, whole: true },
  /** How much colour change, 0 to 255, it may cross on the way, and how unlike it may be. */
  tolerance: { start: 32, min: 0, max: 255, whole: true },
  /** Adds to the selection there was, or takes away from it. */
  how: { start: 'add', choices: ['add', 'subtract'] },
  /** Rounds off single pixels and softens the edge by one pixel. */
  soft: { start: true }
} as const

/** The way from one dab to the next, as a share of the brush's size. */
export const QUICK_SPACING = 0.25

export type QuickSettings = SettingsOf<typeof QUICK_RULES>

/** `smoothMask` with a radius of 1 looks one pixel far; one more to be safe. */
const SOFT_REACH = 2
/** Colours that fill less than this share of the brush's middle don't count. */
const COMMON = 0.04
const MOST_COLORS = 16

const grownBox = ({ x0, y0, x1, y1 }: PixelRect, by: number): PixelRect => ({
  x0: x0 - by,
  y0: y0 - by,
  x1: x1 + by,
  y1: y1 + by
})

/** Which colours lie under the middle of the brush, the most common first. */
function commonColors(pixels: Int32Array, places: number[], tolerance: number): number[] {
  const bins = new Map<number, { count: number; sum: [number, number, number, number] }>()
  for (const place of places) {
    const word = pixels[place]
    const bin = (word >>> 4) & 0x0f0f0f0f
    const seen = bins.get(bin) ?? { count: 0, sum: [0, 0, 0, 0] }
    seen.count++
    for (let c = 0; c < 4; c++) seen.sum[c] += (word >>> (c * 8)) & 255
    bins.set(bin, seen)
  }
  const colors: number[] = []
  const sorted = [...bins].sort((a, b) => b[1].count - a[1].count || a[0] - b[0])
  for (const [, { count, sum }] of sorted) {
    if (colors.length > 0 && count < places.length * COMMON) break
    const [r, g, b, a] = sum.map((v) => Math.round(v / count))
    const color = (a << 24) | (b << 16) | (g << 8) | r
    if (colors.every((other) => colorGap(other, color) > tolerance / 3)) colors.push(color)
    if (colors.length === MOST_COLORS) break
  }
  return colors
}

/** The change from pixel to pixel that is normal under the brush, such as grain. */
function usualChange(pixels: Int32Array, places: number[], cols: number): number {
  const counts = new Uint32Array(256)
  let all = 0
  for (const place of places) {
    if (place % cols === 0 || place < cols) continue
    counts[colorGap(pixels[place], pixels[place - 1])]++
    counts[colorGap(pixels[place], pixels[place - cols])]++
    all += 2
  }
  let below = 0
  for (let gap = 0; gap < 256; gap++) {
    below += counts[gap]
    if (below >= all * 0.8) return Math.min(24, gap)
  }
  return 0
}

/**
 * A selection that grows along similar colours while the brush moves over the picture, and stops
 * at edges.
 *
 * Every dab looks at the colours under its middle. From there the selection runs from pixel to
 * pixel (seeded region growing after Adams and Bischof, 1994) along the way that crosses the
 * least colour change (shortest paths, Dijkstra). It ends where that change adds up to more than
 * the tolerance, at colours the brush hasn't seen, and `spread` pixels away from the brush.
 *
 * Dabs depend on nothing but the pen's points, so it makes no difference how often `flush` runs,
 * or how much of the work each one is given time for.
 */
export class QuickSelection {
  /** The selection so far. Its tiles stay as they are; `flush` puts new ones in. */
  readonly mask: Mask
  readonly settings: QuickSettings
  private readonly path: DabPath
  /** What was found, 0 or 255. Its tiles are written into while the brush moves. */
  private readonly found: Mask
  private readonly start: Mask
  /** `found` as it is shown, with a soft edge or not. */
  private readonly shown = new Map<number, MaskTile>()
  /** Holds every pixel that was found since the last `flush`. */
  private changed: PixelRect | null = null
  /** The dabs that are still to be worked out, from `at` on: x, y, x, y ... */
  private dabs: number[] = []
  private at = 0
  /** The dab that is being worked out. */
  private growing: Generator<void> | null = null
  private readonly over = new RunOver()

  constructor(
    private readonly grid: TileGrid,
    settings: Given<QuickSettings> = {},
    start: Mask | null = null
  ) {
    requireSameSize(grid, start)
    this.settings = readSettings(QUICK_RULES, settings)
    this.start = start ?? new Mask(grid.width, grid.height)
    this.mask = this.start.combine(new Mask(grid.width, grid.height), 'add')
    this.found = new Mask(grid.width, grid.height)
    this.path = new DabPath({
      size: this.settings.size,
      hardness: 1,
      flow: 1,
      spacing: QUICK_SPACING,
      opacity: 1,
      color: [0, 0, 0]
    })
  }

  /** The brush goes on to this place. The work is done by `flush`. */
  add(x: number, y: number): void {
    this.path.add({ x, y })
    const dabs = this.path.take()
    for (let i = 0; i < dabs.length; i += DAB_FIELDS) {
      if (this.isOver(dabs[i], dabs[i + 1])) this.dabs.push(dabs[i], dabs[i + 1])
    }
  }

  /** How far from its place a dab looks for colours to start from. */
  private get middle(): number {
    return Math.max(0.75, this.settings.size / 4)
  }

  /** Whether the middle of a dab here touches the picture. One beside it finds nothing. */
  private isOver(x: number, y: number): boolean {
    const { width, height } = this.grid
    const far = this.middle
    return x + far > 0 && y + far > 0 && x - far < width && y - far < height
  }

  /** Whether some of the brush's way is still to be worked out. */
  get waiting(): boolean {
    return this.growing !== null || this.at < this.dabs.length
  }

  /**
   * Brings `mask` up to date and names the tiles to show again. With a time in milliseconds it
   * works for about that long and leaves the rest for the next call, see `waiting`. The end of a
   * gesture is a call without a time.
   */
  flush(time = Infinity): number[] {
    this.work(time)
    const { width, height } = this.grid
    const box = this.changed && clipRect(grownBox(this.changed, SOFT_REACH), width, height)
    this.changed = null
    if (!box) return []
    const keys = [...keysIn(box)]
    const before = new Mask(width, height)
    const found = new Mask(width, height)
    for (const key of keys) {
      const old = this.start.tiles.get(key)
      if (old) before.tiles.set(key, old)
      const tile = this.shownTile(key, box)
      this.shown.set(key, tile)
      found.put(key, tile)
    }
    const now = before.combine(found, this.settings.how)
    for (const key of keys) {
      const tile = now.tiles.get(key)
      if (tile) this.mask.tiles.set(key, tile)
      else this.mask.tiles.delete(key)
    }
    return keys
  }

  /** A new tile of what was found, worked out again only inside a box. */
  private shownTile(key: number, box: PixelRect): MaskTile {
    if (!this.settings.soft)
      return this.found.tiles.get(key)?.slice() ?? new Uint8Array(TILE_PIXELS)
    const out = this.shown.get(key)?.slice() ?? new Uint8Array(TILE_PIXELS)
    const tile = boxRound(key, 0, this.grid)
    const part = {
      x0: Math.max(tile.x0, box.x0),
      y0: Math.max(tile.y0, box.y0),
      x1: Math.min(tile.x1, box.x1),
      y1: Math.min(tile.y1, box.y1)
    }
    const round = clipRect(grownBox(part, SOFT_REACH), this.grid.width, this.grid.height) ?? part
    const smooth = smoothMask(cutMask(this.found, round), 1)
    for (let y = part.y0; y < part.y1; y++) {
      const at = (y - tile.y0) * TILE - tile.x0
      smooth.readRow(y - round.y0, part.x0 - round.x0, out.subarray(at + part.x0, at + part.x1))
    }
    return out
  }

  private work(time: number): void {
    const end = time === Infinity ? time : performance.now() + time
    while (this.waiting) {
      if (!this.growing) {
        this.growing = this.grow(this.dabs[this.at], this.dabs[this.at + 1])
        this.at += 2
        if (this.at === this.dabs.length) {
          this.dabs = []
          this.at = 0
        }
      }
      if (this.growing.next().done) this.growing = null
      if (end !== Infinity && performance.now() >= end) return
    }
  }

  private *grow(cx: number, cy: number): Generator<void> {
    const { size, spread, tolerance } = this.settings
    const radius = Math.max(0.5, size / 2)
    const far = radius + spread
    const box = clipRect(
      { x0: cx - far, y0: cy - far, x1: cx + far, y1: cy + far },
      this.grid.width,
      this.grid.height
    )
    if (!box) return
    const pixels = visibleColors(readPixels(this.grid, box))
    yield
    const cols = box.x1 - box.x0
    const middle = this.placesWithin(box, cx, cy, this.middle)
    if (middle.length === 0) return
    const colors = commonColors(pixels, middle, tolerance)
    const usual = usualChange(pixels, middle, cols)
    const round = { x: cx - box.x0, y: cy - box.y0, far }
    yield
    yield* this.over.run(pixels, cols, round, middle, { colors, tolerance, usual })
    this.keep(this.over.least, box)
  }

  /** The pixels whose middle is this near, as places in the box. */
  private placesWithin(box: PixelRect, cx: number, cy: number, radius: number): number[] {
    const out: number[] = []
    const y1 = Math.min(box.y1, Math.ceil(cy + radius))
    for (let y = Math.max(box.y0, Math.floor(cy - radius)); y < y1; y++) {
      const half = radius * radius - (y + 0.5 - cy) ** 2
      if (half < 0) continue
      const wide = Math.sqrt(half)
      const from = Math.max(box.x0, Math.ceil(cx - wide - 0.5))
      const to = Math.min(box.x1 - 1, Math.floor(cx + wide - 0.5))
      for (let x = from; x <= to; x++) out.push((y - box.y0) * (box.x1 - box.x0) + x - box.x0)
    }
    return out
  }

  private keep(least: Uint16Array, box: PixelRect): void {
    const cols = box.x1 - box.x0
    for (const key of keysIn(box)) {
      const part = boxRound(key, 0, this.grid)
      const x0 = Math.max(box.x0, part.x0)
      const x1 = Math.min(box.x1, part.x1)
      const old = this.found.tiles.get(key)
      const tile = old ?? new Uint8Array(TILE_PIXELS)
      const fresh = { x0: x1, y0: box.y1, x1: x0, y1: box.y0 }
      for (let y = Math.max(box.y0, part.y0); y < Math.min(box.y1, part.y1); y++) {
        const from = (y - box.y0) * cols - box.x0
        const to = (y - part.y0) * TILE - part.x0
        let first = x1
        let last = -1
        for (let x = x0; x < x1; x++) {
          if (least[from + x] === UNREACHED || tile[to + x] === 255) continue
          tile[to + x] = 255
          if (last < 0) first = x
          last = x
        }
        if (last < 0) continue
        fresh.x0 = Math.min(fresh.x0, first)
        fresh.x1 = Math.max(fresh.x1, last + 1)
        fresh.y0 = Math.min(fresh.y0, y)
        fresh.y1 = y + 1
      }
      if (fresh.x0 >= fresh.x1) continue
      if (!old) this.found.tiles.set(key, tile)
      if (this.changed) growRect(this.changed, fresh)
      else this.changed = fresh
    }
  }
}
