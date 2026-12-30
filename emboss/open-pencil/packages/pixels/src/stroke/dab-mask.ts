import { COVER } from '../blend/paint'
import { TILE, TILE_PIXELS, clipRect, growRect, keyOf, type PixelRect } from '../tiles'
import { DAB_FIELDS } from './brush'

/** The part of a brush that shapes its dabs. */
export interface DabShape {
  hardness: number
  pencil?: boolean
  angle?: number
  roundness?: number
}

const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v))

const STEPS = 2048
/** From here on a brush is a flat disc; only its rim is soft, by one pixel. */
const HARD = 0.98

/**
 * The dabs of one stroke piled up, 16 bits a pixel. The pile is blended over the untouched
 * pixels only afterwards, so a stroke never gets stronger than its opacity where it crosses
 * itself. Every tile depends on nothing but the dabs, so workers can each do some of them.
 */
export class DabMask {
  readonly tiles = new Map<number, Uint16Array<ArrayBuffer>>()
  /** What changed since `takeDirty`, counted inside each tile. */
  private dirty = new Map<number, PixelRect>()
  private readonly falloff = new Float64Array(STEPS + 2)
  /** A pixel at dx, dy from the middle is `sqrt(xx*dx*dx + 2*xy*dx*dy + yy*dy*dy)` away. */
  private readonly xx: number
  private readonly xy: number
  private readonly yy: number
  /** Width divided by height of the tip. */
  private readonly flat: number
  /** Up to this share of the radius a dab has its full strength. */
  private readonly core: number

  /** `clip` keeps to a part of the picture, `mine` to some of the tiles. */
  constructor(
    private readonly width: number,
    private readonly height: number,
    private readonly shape: DabShape,
    private readonly mine: ((key: number) => boolean) | null = null,
    private readonly clip: PixelRect | null = null
  ) {
    const roundness = Math.min(1, Math.max(0.01, shape.roundness ?? 1))
    const turn = ((shape.angle ?? 0) * Math.PI) / 180
    const cos = roundness === 1 ? 1 : Math.cos(turn)
    const sin = roundness === 1 ? 0 : Math.sin(turn)
    this.flat = 1 / roundness
    const squash = this.flat * this.flat
    this.xx = cos * cos + sin * sin * squash
    this.xy = cos * sin * (1 - squash)
    this.yy = sin * sin + cos * cos * squash
    const hard = Math.min(shape.hardness, 0.999)
    this.core = shape.hardness > HARD ? 1 : Math.max(0, shape.hardness)
    for (let i = 0; i < this.falloff.length; i++) {
      const far = Math.sqrt(Math.min(1, i / STEPS))
      const u = far <= hard ? 0 : (far - hard) / (1 - hard)
      this.falloff[i] = shape.hardness > HARD ? 1 : (1 - u * u) ** 2
    }
  }

  /** Adds a list of dabs, `DAB_FIELDS` numbers each. `scale` shrinks them for a smaller level. */
  stamp(dabs: Float64Array, scale = 1): void {
    for (let i = 0; i < dabs.length; i += DAB_FIELDS) {
      const radius = Math.max(0.5, dabs[i + 2] * scale)
      const most = Math.round(dabs[i + 4] * COVER)
      this.dab(dabs[i] * scale, dabs[i + 1] * scale, radius, dabs[i + 3], most)
    }
  }

  takeDirty(): Map<number, PixelRect> {
    const out = this.dirty
    this.dirty = new Map()
    return out
  }

  private dab(cx: number, cy: number, radius: number, flow: number, most: number): void {
    const far = radius + 0.5
    const around = { x0: cx - far, y0: cy - far, x1: cx + far, y1: cy + far }
    let box = clipRect(around, this.width, this.height)
    if (box && this.clip) {
      box = {
        x0: Math.max(box.x0, this.clip.x0),
        y0: Math.max(box.y0, this.clip.y0),
        x1: Math.min(box.x1, this.clip.x1),
        y1: Math.min(box.y1, this.clip.y1)
      }
    }
    if (!box || box.x0 >= box.x1 || box.y0 >= box.y1) return
    for (let ty = box.y0 >> 8; ty <= (box.y1 - 1) >> 8; ty++) {
      for (let tx = box.x0 >> 8; tx <= (box.x1 - 1) >> 8; tx++) {
        const key = keyOf(tx, ty)
        if (this.mine && !this.mine(key)) continue
        const left = tx * TILE
        const top = ty * TILE
        const inside = {
          x0: Math.max(box.x0 - left, 0),
          y0: Math.max(box.y0 - top, 0),
          x1: Math.min(box.x1 - left, TILE),
          y1: Math.min(box.y1 - top, TILE)
        }
        let tile = this.tiles.get(key)
        if (!tile) {
          tile = new Uint16Array(TILE_PIXELS)
          this.tiles.set(key, tile)
        }
        if (this.shape.pencil) this.hardPart(tile, inside, cx - left, cy - top, radius, flow * most)
        else this.softPart(tile, inside, cx - left, cy - top, radius, flow, most)
        const seen = this.dirty.get(key)
        if (seen) growRect(seen, inside)
        else this.dirty.set(key, inside)
      }
    }
  }

  /** Half the width of a row of the tip whose edge is `reach` away, or -1 for no row. */
  private halfWidth(dy: number, reach: number): number {
    const inner = this.xy * dy * (this.xy * dy) - this.xx * (this.yy * dy * dy - reach * reach)
    return inner < 0 ? -1 : Math.sqrt(inner) / this.xx
  }

  private hardPart(
    tile: Uint16Array,
    box: PixelRect,
    cx: number,
    cy: number,
    radius: number,
    cover: number
  ): void {
    const value = Math.round(cover)
    for (let y = box.y0; y < box.y1; y++) {
      const dy = y + 0.5 - cy
      const half = this.halfWidth(dy, radius)
      if (half < 0) continue
      const middle = cx - (this.xy * dy) / this.xx - 0.5
      const from = Math.max(box.x0, Math.ceil(middle - half))
      const to = Math.min(box.x1, Math.floor(middle + half) + 1)
      for (let i = y * TILE + from; i < y * TILE + to; i++) if (tile[i] < value) tile[i] = value
    }
  }

  private softPart(
    tile: Uint16Array,
    box: PixelRect,
    cx: number,
    cy: number,
    radius: number,
    flow: number,
    most: number
  ): void {
    const { xx, xy, yy } = this
    const share = Math.round(flow * COVER)
    const perStep = STEPS / (radius * radius)
    const inner = radius - 0.5 * this.flat
    const outer = radius + 0.5 * this.flat
    for (let y = box.y0; y < box.y1; y++) {
      const dy = y + 0.5 - cy
      const wide = this.halfWidth(dy, outer)
      if (wide < 0) continue
      const middle = cx - (xy * dy) / xx - 0.5
      const from = Math.max(box.x0, Math.floor(middle - wide))
      const to = Math.min(box.x1, Math.ceil(middle + wide) + 1)
      const narrow = inner > 0 ? this.halfWidth(dy, inner) : -1
      const flatFrom = narrow < 0 ? to : Math.min(to, Math.max(from, Math.ceil(middle - narrow)))
      const flatTo =
        narrow < 0 ? to : Math.max(flatFrom, Math.min(to, Math.floor(middle + narrow) + 1))
      const row = y * TILE
      this.rim(tile, row, from, flatFrom, cx, dy, radius, flow, most)
      const strong = this.halfWidth(dy, Math.min(inner, radius * this.core))
      const coreFrom = strong < 0 ? flatTo : clamp(Math.ceil(middle - strong), flatFrom, flatTo)
      const coreTo = strong < 0 ? flatTo : clamp(Math.floor(middle + strong) + 1, coreFrom, flatTo)
      const c = yy * dy * dy
      this.slope(tile, row, flatFrom, coreFrom, cx, 2 * xy * dy, c, perStep, flow, most)
      if (flow >= 1 && most >= COVER) tile.fill(COVER, row + coreFrom, row + coreTo)
      else {
        for (let i = row + coreFrom; i < row + coreTo; i++) {
          const old = tile[i]
          if (old < most) tile[i] = old + ((Math.imul(most - old, share) + 32768) >>> 16)
        }
      }
      this.slope(tile, row, coreTo, flatTo, cx, 2 * xy * dy, c, perStep, flow, most)
      this.rim(tile, row, flatTo, to, cx, dy, radius, flow, most)
    }
  }

  /** Pixels between the strong middle and the edge. */
  private slope(
    tile: Uint16Array,
    row: number,
    from: number,
    to: number,
    cx: number,
    b: number,
    c: number,
    perStep: number,
    flow: number,
    most: number
  ): void {
    const { falloff, xx } = this
    let dx = from + 0.5 - cx
    for (let i = row + from; i < row + to; i++, dx++) {
      const old = tile[i]
      if (old >= most) continue
      const a = falloff[(((xx * dx + b) * dx + c) * perStep) | 0] * flow
      tile[i] = old + (most - old) * a + 0.5
    }
  }

  /** Pixels the edge of the tip runs through. */
  private rim(
    tile: Uint16Array,
    row: number,
    from: number,
    to: number,
    cx: number,
    dy: number,
    radius: number,
    flow: number,
    most: number
  ): void {
    const { falloff, xx, xy, yy } = this
    const perStep = STEPS / (radius * radius)
    for (let x = from; x < to; x++) {
      const old = tile[row + x]
      if (old >= most) continue
      const dx = x + 0.5 - cx
      const gx = xx * dx + xy * dy
      const gy = xy * dx + yy * dy
      const square = gx * dx + gy * dy
      const far = Math.sqrt(square)
      const steep = far > 0 ? Math.sqrt((gx * gx + gy * gy) / square) : 1
      const cover = 0.5 + (radius - far) / steep
      if (cover <= 0) continue
      const a = falloff[Math.min(STEPS, (square * perStep) | 0)] * Math.min(1, cover) * flow
      tile[row + x] = old + (most - old) * a + 0.5
    }
  }
}
