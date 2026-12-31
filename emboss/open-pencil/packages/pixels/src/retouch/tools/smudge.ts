import type { RGBColor } from '#pixels/blend/paint'
import type { TileEdit } from '#pixels/edit'
import type { Mask } from '#pixels/mask/mask'
import type { PixelPoint } from '#pixels/mask/shapes'
import { DAB_FIELDS, DabPath, type PenPoint } from '#pixels/stroke/brush'
import { TILE, TILE_BYTES, growRect, keyOf, type PixelRect, type TileGrid } from '#pixels/tiles'

import { copyPixel, mixPixel } from '../mix'
import { between, readSettings, versionOne, type Rules } from '../settings'
import { NO_WRAP, edgesOf, insidePlace, stretches, type Edges, type Wrap } from '../source'
import { LiveTiles } from '../stroke/live'
import { checkPoint, checkTip, type Tip } from '../stroke/tip'
import { checkWrap } from '../stroke/wrap-dabs'
import { TipShape } from './tip-shape'

export interface SmudgeSettings {
  version: 1
  /** How much of what the finger carries stays on it from step to step, 0 to 1. */
  strength: number
}

/** A big tip goes this share of its size at a time, which is too little to see. */
const STEP = 1 / 128
/** So that a place that is a whole number but for rounding counts as that pixel. */
const TINY = 1e-6

const RULES: Rules<SmudgeSettings> = { version: versionOne, strength: between(0.5, 0, 1) }

export const smudgeSettings = (given?: Partial<SmudgeSettings>): SmudgeSettings =>
  readSettings(RULES, given)

export interface SmudgeOptions {
  selection?: Mask | null
  /** Paints on across the edges, for pictures that tile. */
  wrap?: Wrap
  /** Starts with this colour on the finger instead of what lies under it. */
  color?: RGBColor
}

/**
 * Pushes colour about like a finger in wet paint. Unlike the other tools every dab goes on from
 * what the dab before left, so a stroke is worked out in order and not split between workers.
 * The finger moves from pixel to pixel, whatever the spacing of the tip says: single dabs with
 * room between them leave ripples. How far colour is carried hardly depends on the steps.
 * It is kept finer than 8 bits until it is shown; the result does not depend on how often
 * `flush` is called.
 */
export class SmudgeStroke {
  private readonly path: DabPath
  private readonly live: LiveTiles
  private readonly selection: Mask | null
  private readonly edges: Edges
  /** Colour times alpha and alpha times 255, for tiles the finger has met. */
  private readonly canvas = new Map<number, Float32Array>()
  private readonly side: number
  private readonly shape: TipShape
  private readonly finger: Float32Array
  private loaded = false
  /** The whole pixel the finger was at last. */
  private last: PixelPoint | null = null
  /** The radius changes in steps this big, so that the tip is not drawn anew for every dab. */
  private readonly grain: number
  private dirty = new Map<number, PixelRect>()

  constructor(
    private readonly grid: TileGrid,
    private readonly tip: Tip,
    private readonly settings: SmudgeSettings,
    { selection = null, wrap = NO_WRAP, color }: SmudgeOptions = {}
  ) {
    checkTip(tip)
    checkWrap(tip.size, grid.width, grid.height, wrap)
    const spacing = Math.min(tip.spacing, Math.max(STEP, 1 / tip.size))
    this.path = new DabPath({ ...tip, spacing, color: [0, 0, 0] })
    this.grain = Math.max(0.25, tip.size / 200)
    this.live = new LiveTiles(grid)
    this.selection = selection
    this.edges = edgesOf(wrap, 'clear')
    this.side = 2 * Math.ceil(tip.size / 2) + 3
    this.shape = new TipShape(tip, this.side)
    this.finger = new Float32Array(this.side * this.side * 4)
    if (color) {
      const full = [color[0] * 255, color[1] * 255, color[2] * 255, 65025]
      for (let i = 0; i < this.finger.length; i++) this.finger[i] = full[i & 3]
      this.loaded = true
    }
  }

  add(x: number, y: number, pressure = 1): void {
    checkPoint({ x, y, pressure })
    this.path.add({ x, y, pressure })
    this.push()
  }

  line(from: PenPoint, to: PenPoint): void {
    checkPoint(from)
    checkPoint(to)
    this.path.line(from, to)
    this.push()
  }

  flush(): Map<number, PixelRect> {
    const dirty = this.dirty
    this.dirty = new Map()
    for (const [key, box] of dirty) this.show(key, box)
    return dirty
  }

  finish(): TileEdit {
    this.path.finish()
    this.push()
    this.flush()
    return this.live.finish()
  }

  cancel(): number[] {
    return this.live.cancel()
  }

  private push(): void {
    if (this.grid.width === 0 || this.grid.height === 0) return
    const dabs = this.path.take()
    for (let i = 0; i < dabs.length; i += DAB_FIELDS) {
      const x = Math.floor(dabs[i] + TINY)
      const y = Math.floor(dabs[i + 1] + TINY)
      const { last } = this
      this.last = { x, y }
      if (!this.loaded) this.load(x, y)
      else if (x !== last?.x || y !== last.y) {
        this.shape.set(Math.max(0.5, Math.round(dabs[i + 2] / this.grain) * this.grain))
        this.dab(x, y, dabs[i + 3] * dabs[i + 4])
      }
    }
  }

  /** Takes up what lies under the finger; past the border, what lies at the border. */
  private load(x: number, y: number): void {
    const { side, finger, grid, edges } = this
    const half = side >> 1
    for (let row = 0, o = 0; row < side; row++) {
      const v = insidePlace(y - half + row, grid.height, edges.y === 'wrap' ? 'wrap' : 'clamp')
      for (let col = 0; col < side; col++, o += 4) {
        const u = insidePlace(x - half + col, grid.width, edges.x === 'wrap' ? 'wrap' : 'clamp')
        const [r, g, b, a] = grid.colorAt(u, v)
        finger[o] = r * a
        finger[o + 1] = g * a
        finger[o + 2] = b * a
        finger[o + 3] = a * 255
      }
    }
    this.loaded = true
  }

  private dab(x: number, y: number, flow: number): void {
    const { side, edges, grid } = this
    const left = x - (side >> 1)
    const top = y - (side >> 1)
    const parts = stretches(left, left + side, grid.width, edges.x)
    for (let row = 0; row < side; row++) {
      const v = insidePlace(top + row, grid.height, edges.y)
      if (v < 0) continue
      for (let i = 0; i < parts.length; i += 3) {
        const u = parts[i + 1]
        const count = parts[i + 2]
        const key = keyOf(u >> 8, v >> 8)
        const at = (v & 255) * TILE + (u & 255)
        this.rub(key, at, row * side + parts[i], count, flow)
        const x0 = u & 255
        const y0 = v & 255
        const box = { x0, y0, x1: x0 + count, y1: y0 + 1 }
        const seen = this.dirty.get(key)
        if (seen) growRect(seen, box)
        else this.dirty.set(key, box)
      }
    }
  }

  /** `count` pixels of one row: the finger takes up a bit and leaves a bit. */
  private rub(key: number, at: number, from: number, count: number, flow: number): void {
    const { finger, settings } = this
    const { values } = this.shape
    const { strength } = settings
    const canvas = this.canvasAt(key)
    const picked = this.selection ? this.selection.tiles.get(key) : null
    for (let n = 0; n < count; n++) {
      let cover = values[from + n] * flow
      if (picked !== null) cover *= picked ? picked[at + n] / 255 : 0
      const f = (from + n) * 4
      const o = (at + n) * 4
      for (let c = 0; c < 4; c++) {
        const under = canvas[o + c]
        const carried = under + (finger[f + c] - under) * strength
        finger[f + c] = carried
        if (cover > 0) canvas[o + c] = under + (carried - under) * cover
      }
    }
  }

  private canvasAt(key: number): Float32Array {
    const there = this.canvas.get(key)
    if (there) return there
    const made = new Float32Array(TILE_BYTES)
    const tile = this.live.base(key)
    if (tile) {
      for (let o = 0; o < TILE_BYTES; o += 4) {
        const alpha = tile[o + 3]
        made[o] = tile[o] * alpha
        made[o + 1] = tile[o + 1] * alpha
        made[o + 2] = tile[o + 2] * alpha
        made[o + 3] = alpha * 255
      }
    }
    this.canvas.set(key, made)
    return made
  }

  private show(key: number, box: PixelRect): void {
    const canvas = this.canvasAt(key)
    const { opacity, lockAlpha } = this.tip
    const out = this.live.open(key)
    const base = this.live.base(key)
    const now = new Float64Array(4)
    for (let y = box.y0; y < box.y1; y++) {
      for (let o = (y * TILE + box.x0) * 4; o < (y * TILE + box.x1) * 4; o += 4) {
        copyPixel(base, out, o)
        const alpha = canvas[o + 3] / 255
        now[3] = Math.round(alpha)
        // Hardly there: the hidden colour stays what it was.
        for (let c = 0; c < 3; c++) now[c] = now[3] > 0 ? canvas[o + c] / alpha : out[o + c]
        mixPixel(out, o, now, 0, opacity, lockAlpha)
      }
    }
  }
}
