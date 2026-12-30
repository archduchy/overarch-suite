import { QuickPainter } from '../blend/quick'
import { FULL_MASK_TILE, type Mask } from '../mask/mask'
import {
  TILE,
  clipRect,
  emptyTile,
  growRect,
  keyOf,
  keysIn,
  TILE_PIXELS,
  txOf,
  tyOf,
  type PixelRect,
  type Tile,
  type TileGrid
} from '../tiles'
import { DAB_FIELDS, type Brush } from './brush'
import { DabMask } from './dab-mask'

/** Where a running stroke is shown. */
export interface PreviewTarget {
  /** The picture at the size it is shown in, such as every second pixel. */
  level: TileGrid
  /** Size of that picture as a share of the full one, such as 0.5. */
  scale: number
  /** The selection at the level's size; without one the stroke is not held back. */
  selection?: Mask | null
  /** The part that can be seen, in the level's pixels. The rest is left alone. */
  view?: PixelRect | null
}

/** Whole pixels as signed numbers, which every engine works on without going through fractions. */
const wordsOf = (tile: Tile) => new Int32Array(tile.buffer, tile.byteOffset, TILE_PIXELS)

/** A soft brush is worked out no smaller than this, and with an edge at least `EDGE` wide. */
const SMALLEST = 256
const EDGE = 8
/** The least a light pen makes of a brush that follows pressure. */
const LIGHT = 0.3

/** How many times smaller than the level a brush's cover can be worked out without a trace. */
function shrinkOf(brush: Brush, scale: number): number {
  if (brush.pencil) return 1
  const size = brush.size * scale * (brush.pressureSize ? LIGHT : 1)
  const edge = (size / 2) * (1 - brush.hardness) * Math.min(1, brush.roundness ?? 1)
  let shrink = 1
  while (shrink < 8 && size >= SMALLEST * shrink * 2 && edge >= EDGE * shrink * 2) shrink *= 2
  return shrink
}

/**
 * Shows a stroke on a smaller or cut-out copy of the picture while it is drawn, fast enough for
 * the biggest brushes. It writes unfinished tiles into the level until `end`.
 */
export class StrokePreview {
  private readonly mask: DabMask
  private readonly painter: QuickPainter
  private readonly shrink: number
  private readonly view: PixelRect | null
  private readonly before = new Map<number, Tile | undefined>()
  private readonly work = new Map<number, Tile>()
  /** Changed parts of the level that are not blended yet. */
  private readonly waiting = new Map<number, PixelRect>()
  private pen = { x: 0, y: 0 }
  private readonly cover = new Uint16Array(TILE)
  private readonly line: Int32Array
  private readonly strength: number

  constructor(
    private readonly target: PreviewTarget,
    brush: Brush
  ) {
    const { level, scale, view } = target
    this.shrink = shrinkOf(brush, scale)
    this.strength = Math.round(brush.opacity * 256)
    this.painter = new QuickPainter(brush)
    this.view = clipRect(view ?? level.bounds(), level.width, level.height)
    const width = Math.ceil(level.width / this.shrink)
    const height = Math.ceil(level.height / this.shrink)
    this.line = new Int32Array(TILE / this.shrink + 2)
    const seen = this.view ?? { x0: 0, y0: 0, x1: 0, y1: 0 }
    const clip = {
      x0: Math.floor(seen.x0 / this.shrink) - 1,
      y0: Math.floor(seen.y0 / this.shrink) - 1,
      x1: Math.ceil(seen.x1 / this.shrink) + 1,
      y1: Math.ceil(seen.y1 / this.shrink) + 1
    }
    this.mask = new DabMask(width, height, brush, null, clip)
  }

  stamp(dabs: Float64Array): void {
    if (dabs.length === 0) return
    const [x, y] = dabs.subarray(dabs.length - DAB_FIELDS)
    this.pen = { x: x * this.target.scale, y: y * this.target.scale }
    this.mask.stamp(dabs, this.target.scale / this.shrink)
  }

  /**
   * Blends what is new, from the pen outwards, and stops after `budget` milliseconds; the next
   * call goes on there. Returns the changed part of each of the level's tiles.
   */
  flush(budget = Infinity): Map<number, PixelRect> {
    const start = performance.now()
    const out = new Map<number, PixelRect>()
    this.collect(this.mask.takeDirty())
    for (const key of this.nearestFirst()) {
      if (out.size > 0 && performance.now() - start > budget) break
      const box = this.waiting.get(key)
      this.waiting.delete(key)
      if (!box) continue
      const picked = this.target.selection?.tiles.get(key)
      if (this.target.selection && !picked) continue
      const base = this.baseOf(key)
      const tile = this.workOf(key, base)
      const under = base ? wordsOf(base) : null
      const over = wordsOf(tile)
      for (let y = box.y0; y < box.y1; y++) {
        const count = box.x1 - box.x0
        if (this.shrink === 1) this.readCover(key, y, box.x0, count)
        else this.stretchCover(key, y, box.x0, count)
        if (picked && picked !== FULL_MASK_TILE) {
          const from = y * TILE + box.x0
          for (let i = 0; i < count; i++) {
            this.cover[i] = Math.round((this.cover[i] * picked[from + i]) / 255)
          }
        }
        this.painter.row(under, over, y * TILE + box.x0, this.cover, count)
      }
      out.set(key, box)
    }
    return out
  }

  /** Whether the last `flush` ran out of time and left something over. */
  get unfinished(): boolean {
    return this.waiting.size > 0
  }

  /** Puts the level's old tiles back and names them. */
  end(): number[] {
    for (const [key, tile] of this.before) {
      if (tile) this.target.level.tiles.set(key, tile)
      else this.target.level.tiles.delete(key)
    }
    const keys = [...this.before.keys()]
    this.before.clear()
    this.work.clear()
    this.waiting.clear()
    return keys
  }

  private baseOf(key: number): Tile | undefined {
    if (!this.before.has(key)) this.before.set(key, this.target.level.tiles.get(key))
    return this.before.get(key)
  }

  private workOf(key: number, base: Tile | undefined): Tile {
    let tile = this.work.get(key)
    if (!tile) {
      tile = base ? base.slice() : emptyTile()
      this.work.set(key, tile)
      this.target.level.tiles.set(key, tile)
    }
    return tile
  }

  private nearestFirst(): number[] {
    const far = (key: number) =>
      Math.hypot((txOf(key) + 0.5) * TILE - this.pen.x, (tyOf(key) + 0.5) * TILE - this.pen.y)
    return [...this.waiting.keys()].sort((a, b) => far(a) - far(b))
  }

  /** Notes the changed parts of the cover as boxes inside the level's tiles. */
  private collect(dirty: ReadonlyMap<number, PixelRect>): void {
    const { shrink, view, waiting } = this
    if (!view) return
    const spill = shrink === 1 ? 0 : 1
    for (const [key, box] of dirty) {
      const left = txOf(key) * TILE
      const top = tyOf(key) * TILE
      const area = {
        x0: Math.max(view.x0, (left + box.x0 - spill) * shrink),
        y0: Math.max(view.y0, (top + box.y0 - spill) * shrink),
        x1: Math.min(view.x1, (left + box.x1 + spill) * shrink),
        y1: Math.min(view.y1, (top + box.y1 + spill) * shrink)
      }
      if (area.x0 >= area.x1 || area.y0 >= area.y1) continue
      for (const place of keysIn(area)) {
        const x = txOf(place) * TILE
        const y = tyOf(place) * TILE
        const part = {
          x0: Math.max(0, area.x0 - x),
          y0: Math.max(0, area.y0 - y),
          x1: Math.min(TILE, area.x1 - x),
          y1: Math.min(TILE, area.y1 - y)
        }
        const old = waiting.get(place)
        if (old) growRect(old, part)
        else waiting.set(place, part)
      }
    }
  }

  private readCover(key: number, y: number, x: number, count: number): void {
    const pile = this.mask.tiles.get(key)
    if (!pile) {
      this.cover.fill(0, 0, count)
      return
    }
    const from = y * TILE + x
    for (let i = 0; i < count; i++) {
      this.cover[i] = (pile[from + i] * this.strength + 32768) >>> 16
    }
  }

  /** One row of the cover, stretched to the level's size between its four neighbours. */
  private stretchCover(key: number, y: number, x: number, count: number): void {
    const { shrink, line, cover } = this
    const down = (tyOf(key) * TILE + y + 0.5) / shrink - 0.5
    const top = Math.floor(down)
    const low = (down - top) * (this.strength / 64)
    const high = this.strength / 64 - low
    const left = txOf(key) * TILE + x
    const first = Math.floor((left + 0.5) / shrink - 0.5)
    const need = Math.ceil(count / shrink) + 2
    line.fill(0)
    this.addLine(top, first, need, high)
    this.addLine(top + 1, first, need, low)
    // Whole numbers from here: 256 steps between two neighbours, 1024 between two strengths.
    const step = 256 / shrink
    let at = Math.round(((left + 0.5) / shrink - 0.5 - first) * 256)
    for (let i = 0; i < count; i++, at += step) {
      const cell = at >> 8
      const from = line[cell]
      cover[i] = (from * 256 + (line[cell + 1] - from) * (at & 255) + 131072) >> 18
    }
  }

  private addLine(y: number, x: number, count: number, weight: number): void {
    const { line, mask } = this
    for (let i = 0; i < count;) {
      const inside = (x + i) & 255
      const run = Math.min(count - i, TILE - inside)
      const pile = mask.tiles.get(keyOf((x + i) >> 8, y >> 8))
      if (pile) {
        const from = (y & 255) * TILE + inside
        for (let j = 0; j < run; j++) line[i + j] += pile[from + j] * weight
      }
      i += run
    }
  }
}
