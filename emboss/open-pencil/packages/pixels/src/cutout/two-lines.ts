import { isRecord } from '@open-pencil/std/records'

import type { RGBColor } from '../blend/paint'
import type { TileEdit } from '../edit'
import { editTiles } from '../edited-tiles'
import { FULL_MASK_TILE, Mask, type MaskTile } from '../mask/mask'
import { polygonMask, type PixelPoint } from '../mask/shapes'
import { readSettings } from '../settings'
import {
  TILE,
  TILE_PIXELS,
  clipRect,
  keysIn,
  txOf,
  tyOf,
  type PixelRect,
  type Tile,
  type TileGrid
} from '../tiles'
import type { Size } from '../work/kind'
import { maskOfTiles } from '../work/near'
import { carry, colorsAlong, lineNear, type Carried, type LineColors } from './line-colors'

/** A closed line, by its corners. */
export type ClosedLine = readonly PixelPoint[]

/**
 * What somebody drew round an object. Everything inside `inner` is object, everything outside
 * `outer` is background. Several lines are fine: for several things, or for a hole, which needs a
 * line of each kind round it. The colours are only for when the lines find the wrong ones.
 */
export interface TwoLines {
  version: 1
  inner: ClosedLine[]
  outer: ClosedLine[]
  innerColor: RGBColor | null
  outerColor: RGBColor | null
}

const MOST_LINES = 1000
const MOST_POINTS = 200_000
const FARTHEST = 1_000_000
/** Colours less apart than this tell nothing; from the second number on they are fully trusted. */
const TOO_LIKE = 8
const APART = 24
/** Pixels are worked out in squares of this size that share the part of a line they look at. */
const SQUARE = 8

const isNear = (value: unknown): value is number =>
  typeof value === 'number' && Math.abs(value) <= FARTHEST

function readLines(name: string, value: unknown): ClosedLine[] {
  if (value === undefined) return []
  if (!Array.isArray(value) || value.length > MOST_LINES) {
    throw new RangeError(`${name} must be a list of at most ${MOST_LINES} lines`)
  }
  let points = 0
  for (const line of value) {
    if (Array.isArray(line)) points += line.length
    else throw new RangeError(`Each line of ${name} must be a list of points`)
  }
  if (points > MOST_POINTS) throw new RangeError(`${name} has more than ${MOST_POINTS} points`)
  return value.map((line: unknown[]) =>
    line.map((point) => {
      const { x, y } = (point ?? {}) as { x?: unknown; y?: unknown }
      if (isNear(x) && isNear(y)) return { x, y }
      throw new RangeError(`A point of ${name} is not a place`)
    })
  )
}

const readColor = (color: unknown): RGBColor | null =>
  color ? readSettings({ color: { start: [0, 0, 0] } }, { color }).color : null

/** Colours are read this near to a line, or nearer. */
const BESIDE = 4
/** Long lines are followed in stretches of this many pixels. */
const STRETCH = 128

/** The part of a line, from 0 to 1, that runs through a box, or null (Liang and Barsky, 1984). */
function stretchInside(from: PixelPoint, to: PixelPoint, box: PixelRect): [number, number] | null {
  let first = 0
  let last = 1
  const sides = [
    [from.x - to.x, from.x - box.x0],
    [to.x - from.x, box.x1 - from.x],
    [from.y - to.y, from.y - box.y0],
    [to.y - from.y, box.y1 - from.y]
  ]
  for (const [way, room] of sides) {
    if (way === 0 && room < 0) return null
    if (way < 0) first = Math.max(first, room / way)
    if (way > 0) last = Math.min(last, room / way)
  }
  return first <= last ? [first, last] : null
}

/** The tiles of a picture along closed lines: all that `TwoLineCutout` reads to get ready. */
export function tilesAlong(lines: readonly ClosedLine[], { width, height }: Size): number[] {
  const keys = new Set<number>()
  const near = { x0: -BESIDE, y0: -BESIDE, x1: width + BESIDE, y1: height + BESIDE }
  for (const line of lines) {
    let from = line.at(-1)
    for (const to of line) {
      const inside = from && stretchInside(from, to, near)
      if (from && inside) {
        const [dx, dy] = [to.x - from.x, to.y - from.y]
        const [first, last] = inside
        const steps = Math.max(1, Math.ceil(((last - first) * Math.hypot(dx, dy)) / STRETCH))
        for (let i = 0; i < steps; i++) {
          const a = first + ((last - first) * i) / steps
          const b = first + ((last - first) * (i + 1)) / steps
          const box = {
            x0: from.x + Math.min(dx * a, dx * b) - BESIDE,
            y0: from.y + Math.min(dy * a, dy * b) - BESIDE,
            x1: from.x + Math.max(dx * a, dx * b) + BESIDE,
            y1: from.y + Math.max(dy * a, dy * b) + BESIDE
          }
          const part = clipRect(box, width, height)
          if (part) for (const key of keysIn(part)) keys.add(key)
        }
      }
      from = to
    }
  }
  return [...keys]
}

/** Checks lines from anywhere, a file for example, and fills in what is missing. */
export function readTwoLines(value: unknown): TwoLines {
  readSettings({}, value)
  if (!isRecord(value)) throw new RangeError('Settings must be an object')
  return {
    version: 1,
    inner: readLines('inner', value.inner),
    outer: readLines('outer', value.outer),
    innerColor: readColor(value.innerColor),
    outerColor: readColor(value.outerColor)
  }
}

/** What lies inside closed lines. A line within another one cuts a hole. */
function insideOf(lines: readonly ClosedLine[], { width, height }: TileGrid): Mask {
  let out = new Mask(width, height)
  for (const line of lines) {
    const next = polygonMask(width, height, line)
    if (out.empty) {
      out = next
      continue
    }
    out = out.combine(next, 'add').combine(out.combine(next, 'intersect'), 'subtract')
  }
  return out
}

/** The six ways of looking at a colour: differences of two channels, and each one alone. */
const views = (r: number, g: number, b: number, to: Float64Array) => {
  to[0] = b - g
  to[1] = b - r
  to[2] = g - r
  to[3] = r
  to[4] = g
  to[5] = b
}
const VIEWS = 6

/**
 * Cuts out an object between two drawn lines, one inside it and one outside, with the soft edges
 * in between: hair, fur, blur.
 *
 * After US patent 6,134,346 (Berman, Dadourian and Vlahos, filed 1998, expired). The colours along
 * the inner line are carried outwards into the gap and those along the outer line inwards; see
 * `carry`. A pixel's share of background is then a ratio of distances between colours,
 * `(F(C) - F(object)) / (F(background) - F(object))`, for six simple functions F. The six are
 * averaged; the farther apart F sees the two colours, the more it counts, and those below half of
 * the best don't. What the background gave is taken out of the pixel's colour.
 *
 * Nothing else goes in: no mask, no selection, no guess where the edge might be. Where the two
 * colours are nearly the same, the share follows from the distances to the two lines instead.
 */
export class TwoLineCutout {
  /** The tiles whose colours along the lines matter to the whole gap. */
  readonly needs = new Set<number>()
  private readonly inside: Mask
  private readonly within: Mask
  private readonly object: LineColors
  private readonly ground: LineColors
  private readonly lines: TwoLines

  constructor(
    private readonly grid: TileGrid,
    lines: Partial<TwoLines>
  ) {
    this.lines = readTwoLines(lines)
    this.inside = insideOf(this.lines.inner, grid)
    this.within = insideOf(this.lines.outer, grid)
    this.requireOrder()
    this.object = colorsAlong(grid, this.inside, 255, this.needs)
    this.ground = colorsAlong(grid, this.within, 0, this.needs)
  }

  /** The new mask, and the colours without the background, as a change that can be undone. */
  whole(): { mask: Mask; colors: TileEdit } {
    const colors: TileEdit = { before: new Map(), after: new Map() }
    const mask = maskOfTiles(this.grid, null, (key) => {
      const tile = this.tile(key)
      for (const [at, old] of tile.colors.before) colors.before.set(at, old)
      for (const [at, now] of tile.colors.after) colors.after.set(at, now)
      return tile.mask
    })
    return { mask, colors }
  }

  /** The same for one tile. Without a mask tile, everything there is background. */
  tile(key: number): { mask: MaskTile | null; colors: TileEdit } {
    const inside = this.inside.tiles.get(key)
    const within = this.within.tiles.get(key)
    if (!within || inside === FULL_MASK_TILE) {
      const mask = within ? FULL_MASK_TILE : null
      return { mask, colors: { before: new Map(), after: new Map() } }
    }
    const mask = new Uint8Array(TILE_PIXELS)
    const colors = editTiles(this.grid, [key], (out) => {
      const object = lineNear(this.object, txOf(key) * TILE, tyOf(key) * TILE, TILE)
      const ground = lineNear(this.ground, txOf(key) * TILE, tyOf(key) * TILE, TILE)
      const gap = new Gap(out, mask, this.lines, txOf(key) * TILE, tyOf(key) * TILE)
      for (let y = 0; y < TILE; y += SQUARE) {
        for (let x = 0; x < TILE; x += SQUARE) gap.square(x, y, inside, within, object, ground)
      }
    })
    return { mask, colors }
  }

  /** Refuses lines that say of a pixel that it is object and background at once. */
  private requireOrder(): void {
    for (const [key, inside] of this.inside.tiles) {
      const within = this.within.tiles.get(key)
      if (within === FULL_MASK_TILE) continue
      for (let i = 0; i < TILE_PIXELS; i++) {
        if (inside[i] === 255 && (!within || within[i] === 0)) {
          throw new RangeError('The inner line must lie inside the outer one')
        }
      }
    }
  }
}

/** Works out the pixels of one tile between the lines. */
class Gap {
  private readonly object: Carried = { far: 0, r: 0, g: 0, b: 0 }
  private readonly ground: Carried = { far: 0, r: 0, g: 0, b: 0 }
  private readonly pixelView = new Float64Array(VIEWS)
  private readonly objectView = new Float64Array(VIEWS)
  private readonly groundView = new Float64Array(VIEWS)

  constructor(
    private readonly pixels: Tile,
    private readonly mask: MaskTile,
    private readonly lines: TwoLines,
    private readonly x0: number,
    private readonly y0: number
  ) {}

  square(
    x0: number,
    y0: number,
    inside: MaskTile | undefined,
    within: MaskTile,
    object: LineColors,
    ground: LineColors
  ): void {
    let near: [LineColors, LineColors] | null = null
    for (let y = y0; y < y0 + SQUARE; y++) {
      for (let x = x0; x < x0 + SQUARE; x++) {
        const at = y * TILE + x
        if (within[at] === 0) continue
        if (inside?.[at] === 255) {
          this.mask[at] = 255
          continue
        }
        if (this.pixels[at * 4 + 3] === 0) continue
        near ??= [
          lineNear(object, this.x0 + x0, this.y0 + y0, SQUARE, true),
          lineNear(ground, this.x0 + x0, this.y0 + y0, SQUARE, true)
        ]
        this.pixel(at, this.x0 + x, this.y0 + y, near[0], near[1])
      }
    }
  }

  private pixel(at: number, x: number, y: number, object: LineColors, ground: LineColors): void {
    const { innerColor, outerColor } = this.lines
    // With only one side known, everything in the gap belongs to it.
    if (object.count === 0 && !innerColor) return
    if (ground.count === 0 && !outerColor) {
      this.mask[at] = 255
      return
    }
    carry(object, innerColor, x, y, this.object)
    carry(ground, outerColor, x, y, this.ground)
    const share = this.groundShare(at * 4)
    this.mask[at] = Math.round((1 - share) * 255)
    if (share === 0 || this.mask[at] === 0) return
    this.clean(at * 4, share, this.ground.r)
    this.clean(at * 4 + 1, share, this.ground.g)
    this.clean(at * 4 + 2, share, this.ground.b)
  }

  /** Takes the background's part out of one value, and makes up for what is missing then. */
  private clean(at: number, share: number, ground: number): void {
    this.pixels[at] = (this.pixels[at] - share * ground) / (1 - share)
  }

  /** How much of a pixel is background, 0 to 1. */
  private groundShare(o: number): number {
    const { object, ground, pixels, pixelView, objectView, groundView } = this
    views(pixels[o], pixels[o + 1], pixels[o + 2], pixelView)
    views(object.r, object.g, object.b, objectView)
    views(ground.r, ground.g, ground.b, groundView)
    let widest = 0
    for (let i = 0; i < VIEWS; i++) {
      widest = Math.max(widest, Math.abs(groundView[i] - objectView[i]))
    }
    const trust = Math.min(1, Math.max(0, (widest - TOO_LIKE) / (APART - TOO_LIKE)))
    let share = 0
    if (trust > 0) {
      let sum = 0
      let all = 0
      for (let i = 0; i < VIEWS; i++) {
        const apart = groundView[i] - objectView[i]
        const weight = Math.abs(apart) - widest / 2
        if (weight <= 0) continue
        sum += ((pixelView[i] - objectView[i]) / apart) * weight
        all += weight
      }
      share = Math.min(1, Math.max(0, sum / all))
    }
    return trust === 1 ? share : share * trust + this.way() * (1 - trust)
  }

  /** How far a pixel is on its way from the inner to the outer line, 0 to 1. */
  private way(): number {
    const { object, ground } = this
    if (object.far === Infinity || ground.far === Infinity) return 0.5
    return object.far / (object.far + ground.far)
  }
}
