import { isEqual } from 'es-toolkit'

import {
  TILE,
  TILE_PIXELS,
  TileGrid,
  txOf,
  tyOf,
  type MaskSettings,
  type PixelRect,
  type Tile
} from '@open-pencil/pixels'

import {
  PictureLevels,
  WHOLE_TILE,
  addChanged,
  keysAtLevel,
  keysInside,
  wholeTiles,
  type Changed
} from '#core/pixels/show/levels'

import { differing, type PartName } from './parts'
import type { KnownResult } from './result'
import { SoftPart, hardRow, softPlan, type LevelTiles, type SoftPlan } from './soft'

/** How long a frame may work on the preview. At least one tile gets done in each. */
const FRAME_MS = 3
/** The same while a slider moves, when a frame has little else to do and all of it changes. */
const SLIDER_MS = 12

/** What a layer is painted on and what it is hidden by, as they are now. */
export interface LiveParts {
  source: PictureLevels
  mask: PictureLevels
}

/** The tiles that a box of a level lands in once it grew by `reach` on every side. */
function spread(changed: Changed, reach: number, width: number, height: number): Changed {
  const out: Changed = new Map()
  for (const [key, box] of changed) {
    const [left, top] = [txOf(key) * TILE, tyOf(key) * TILE]
    const wide = {
      x0: Math.max(0, left + box.x0 - reach),
      y0: Math.max(0, top + box.y0 - reach),
      x1: Math.min(width, left + box.x1 + reach),
      y1: Math.min(height, top + box.y1 + reach)
    }
    for (const near of keysInside(wide, width, height)) {
      const [x, y] = [txOf(near) * TILE, tyOf(near) * TILE]
      addChanged(out, near, {
        x0: Math.max(0, wide.x0 - x),
        y0: Math.max(0, wide.y0 - y),
        x1: Math.min(TILE, wide.x1 - x),
        y1: Math.min(TILE, wide.y1 - y)
      })
    }
  }
  return out
}

/** What a mask lets through for each of its values. */
function densityTable(density: number): Uint8Array {
  return Uint8Array.from({ length: 256 }, (_, value) => Math.round(255 - (255 - value) * density))
}

/**
 * What a layer with a mask shows while either is painted on. The finished picture is worked out
 * once a stroke has ended; until then only what is on screen is, on the level it is drawn at.
 */
export class LiveResult {
  readonly levels: PictureLevels
  private readonly grid: TileGrid
  /** The last finished picture; null before there is one. */
  private exact: KnownResult | null = null
  private level: number | null = null
  private cover: TileGrid | null = null
  /** The tiles of `cover` that were drawn here. The others are the finished picture's own. */
  private readonly drawn = new Set<number>()
  private dirty: Changed = new Map()
  private isStale = true
  /** Whether other settings are still being brought to the screen. */
  private isAdjusting = false
  private table: Uint8Array
  private readonly row = new Uint8Array(TILE)

  constructor(
    private readonly parts: LiveParts,
    private settings: MaskSettings,
    /** Says which tiles of a level show something else now. */
    private readonly touched: (levels: PictureLevels, level: number, changed: Changed) => void,
    /** The same for the picture itself, which brings its smaller copies up to date. */
    private readonly changed: (levels: PictureLevels, changed: Changed) => void
  ) {
    const { width, height } = parts.source.grid
    this.grid = new TileGrid(width, height)
    this.levels = new PictureLevels(this.grid)
    this.table = densityTable(settings.density)
  }

  /** Whether the finished picture is what the parts make now. */
  get isExact(): boolean {
    const { exact, parts } = this
    return (
      exact?.mask != null &&
      isEqual(exact.settings, this.settings) &&
      differing(exact.source, parts.source.grid).length === 0 &&
      differing(exact.mask, parts.mask.grid).length === 0
    )
  }

  /** The finished picture, when it is what the parts make now. */
  get finished(): TileGrid | null {
    return this.isExact ? this.grid : null
  }

  /** Shows the mask with other settings. */
  setSettings(settings: MaskSettings): void {
    if (isEqual(settings, this.settings)) return
    this.settings = settings
    this.table = densityTable(settings.density)
    this.isStale = true
    this.isAdjusting = true
  }

  /** Takes a finished picture over. What was painted since it was asked for stays in view. */
  take(exact: KnownResult): void {
    this.exact = exact
    const changed = differing(this.grid, exact.grid)
    this.grid.tiles = new Map(exact.grid.tiles)
    if (changed.length > 0) this.changed(this.levels, wholeTiles(changed))
    this.isStale = true
  }

  /** Tiles of a part's own pixels changed. */
  touch(part: PartName, changed: Changed): void {
    const each = this.parts[part].touch(changed)
    if (changed.size > 0) this.mark(part, this.level === null ? undefined : each[this.level])
  }

  /** One level of a part shows something else, as while a big brush is only drawn there. */
  touchLevel(part: PartName, level: number, changed: Changed): void {
    if (level === this.level) this.mark(part, changed)
  }

  private mark(part: PartName, changed: Changed | undefined): void {
    if (!this.cover || !changed || this.level === null) {
      this.isStale = true
      return
    }
    const { width, height } = this.cover
    const reach = part === 'mask' ? this.plan(this.level).reach : 0
    const here = reach > 0 ? spread(changed, reach, width, height) : changed
    for (const [key, box] of here) addChanged(this.dirty, key, box)
  }

  private get hides(): boolean {
    return this.settings.enabled && this.settings.density > 0
  }

  private plan(level: number): SoftPlan {
    const { feather } = this.settings
    if (!this.hides || feather === 0) return { step: 1, feather: 0, reach: 0 }
    return softPlan(feather / 2 ** level)
  }

  /** Brings `level` up to date; false when there was no time for all of it. */
  show(level: number, visible: () => ReadonlySet<number>): boolean {
    if (this.isStale || level !== this.level) this.start(level)
    const until = performance.now() + (this.isAdjusting ? SLIDER_MS : FRAME_MS)
    if (this.dirty.size === 0) return this.ready(level, until)
    const done: Changed = new Map()
    const seen = this.dirty.size > 1 ? visible() : new Set<number>()
    const keys = [...this.dirty.keys()]
    const first = keys.filter((key) => seen.has(key))
    for (const key of [...first, ...keys.filter((key) => !seen.has(key))]) {
      const box = this.dirty.get(key)
      if (!box) continue
      this.dirty.delete(key)
      done.set(key, this.draw(level, key, box))
      if (performance.now() > until) break
    }
    this.touched(this.levels, level, done)
    if (this.dirty.size === 0) this.isAdjusting = false
    return this.dirty.size === 0
  }

  /** Makes the smaller copies that the next stroke starts from while there is nothing to draw. */
  private ready(level: number, until: number): boolean {
    const { source, mask } = this.parts
    return source.fill(level, until) && mask.fill(level, until)
  }

  /** Shows the finished picture's own pixels again, and marks what is behind it. */
  private start(level: number): void {
    const before = this.level
    this.levels.uncover()
    if (before !== null) this.touched(this.levels, before, wholeTiles(this.drawn))
    this.drawn.clear()
    this.isStale = false
    this.level = level
    this.dirty = wholeTiles(this.behind(level))
    this.cover = this.dirty.size > 0 ? this.levels.coverLevel(level) : null
  }

  /** The tiles of a level where the finished picture is not what the parts make now. */
  private behind(level: number): Set<number> {
    const { exact } = this
    const { source, mask } = this.parts
    if (!exact?.mask || !isEqual(exact.settings, this.settings)) {
      return new Set([...source.keysAt(level), ...this.levels.keysAt(level)])
    }
    const width = Math.max(1, this.grid.width >> level)
    const height = Math.max(1, this.grid.height >> level)
    const hidden = new Set([
      ...keysAtLevel(differing(exact.mask, mask.grid), level),
      ...mask.coveredKeys(level)
    ])
    return new Set([
      ...keysAtLevel(differing(exact.source, source.grid), level),
      ...source.coveredKeys(level),
      ...spread(wholeTiles(hidden), this.plan(level).reach, width, height).keys()
    ])
  }

  /** Draws a box of one tile, or all of it the first time. Gives what was drawn. */
  private draw(level: number, key: number, part: PixelRect): PixelRect {
    const { cover } = this
    if (!cover) return part
    const from = this.parts.source.tilesAt(level).get(key)
    const box = this.drawn.has(key) && cover.tiles.has(key) ? part : { ...WHOLE_TILE }
    this.drawn.add(key)
    if (!from) {
      cover.tiles.delete(key)
      return { ...WHOLE_TILE }
    }
    let to = box === part ? cover.tiles.get(key) : undefined
    if (!to) {
      to = new Uint8ClampedArray(TILE_PIXELS * 4)
      cover.tiles.set(key, to)
    }
    this.compose(level, key, box, from, to)
    return box
  }

  private compose(level: number, key: number, box: PixelRect, from: Tile, to: Tile): void {
    const { cover, row, table } = this
    if (!cover) return
    const mask: LevelTiles = {
      tiles: this.parts.mask.tilesAt(level),
      width: cover.width,
      height: cover.height
    }
    const [left, top] = [txOf(key) * TILE, tyOf(key) * TILE]
    const x1 = Math.min(box.x1, cover.width - left)
    const y1 = Math.min(box.y1, cover.height - top)
    if (x1 <= box.x0 || y1 <= box.y0) return
    const plan = this.plan(level)
    const soft =
      plan.reach > 0
        ? new SoftPart(
            mask,
            { x0: left + box.x0, y0: top + box.y0, x1: left + x1, y1: top + y1 },
            plan
          )
        : null
    const grey = mask.tiles.get(key)
    const values = row.subarray(0, x1 - box.x0)
    for (let y = box.y0; y < y1; y++) {
      const start = (y * TILE + box.x0) * 4
      to.set(from.subarray(start, start + values.length * 4), start)
      if (!this.hides) continue
      if (soft) soft.row(top + y, left + box.x0, values)
      else hardRow(grey, y, box.x0, values)
      for (let i = 0, o = start + 3; i < values.length; i++, o += 4) {
        const value = table[values[i]]
        if (value !== 255) to[o] = (to[o] * value) / 255
      }
    }
  }
}
