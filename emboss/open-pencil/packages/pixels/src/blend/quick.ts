import { CHANNEL_BLENDS, blendWholeColor, isWholeColor, type RGB, type RGBOut } from './modes'
import { linearMix, linearOf, type Paint } from './paint'

const pack = (r: number, g: number, b: number) =>
  Math.round(r) | (Math.round(g) << 8) | (Math.round(b) << 16)

/**
 * One colour over pixels in whole numbers, for pictures that are only shown while a stroke
 * runs. Three to four times as fast as `Painter` and at most a shade or two off; what is kept in
 * the end always comes from `Painter`.
 */
export class QuickPainter {
  private readonly color: number
  /** What the blend mode makes of each value of a channel, in the channel's place. */
  private readonly tables: [Int32Array, Int32Array, Int32Array] | null
  /** For modes that need the whole colour: answers for 64 steps a channel, filled when asked. */
  private readonly known: Int32Array | null = null
  /** The colour's share for each cover, rounding included: red and blue, and green. */
  private readonly shareRB = new Int32Array(257)
  private readonly shareG = new Int32Array(257)
  private readonly mixed: RGBOut = [0, 0, 0]
  private readonly linear: 'dodge' | 'burn' | null

  constructor(private readonly paint: Paint) {
    const { color, blend = 'NORMAL' } = paint
    this.color = pack(color[0], color[1], color[2])
    this.linear = linearOf(blend)
    for (let c = 0; c <= 256; c++) {
      this.shareRB[c] = Math.imul(this.color & 0xff00ff, c) + 0x800080
      this.shareG[c] = ((this.color >>> 8) & 0xff) * c + 128
    }
    this.tables = null
    if (isWholeColor(blend)) this.known = new Int32Array(1 << 18)
    else if (blend !== 'NORMAL' && !this.linear) {
      const f = CHANNEL_BLENDS[blend]
      const table = (s: number, shift: number) =>
        Int32Array.from({ length: 256 }, (_, b) => {
          const v = Math.round(255 * f(b / 255, s / 255))
          return Math.min(255, Math.max(0, v)) << shift
        })
      this.tables = [table(color[0], 0), table(color[1], 8), table(color[2], 16)]
    }
  }

  /**
   * `cover` holds 0 to 256, the opacity already in it, for each of `count` pixels that start at
   * `at` in both tiles.
   */
  row(
    base: Int32Array | null,
    out: Int32Array,
    at: number,
    cover: Uint16Array,
    count: number
  ): void {
    if (this.paint.erase) this.eraseRow(base, out, at, cover, count)
    else if (this.paint.blend === undefined || this.paint.blend === 'NORMAL') {
      this.plainRow(base, out, at, cover, count)
    } else this.mixedRow(base, out, at, cover, count)
  }

  private eraseRow(
    base: Int32Array | null,
    out: Int32Array,
    at: number,
    cover: Uint16Array,
    count: number
  ): void {
    if (!base || this.paint.lockAlpha) return
    for (let i = 0; i < count; i++) {
      const c = cover[i]
      if (c === 0) continue
      const b = base[at + i]
      out[at + i] = (b & 0xffffff) | ((((b >>> 24) * (256 - c) + 128) >>> 8) << 24)
    }
  }

  private plainRow(
    base: Int32Array | null,
    out: Int32Array,
    at: number,
    cover: Uint16Array,
    count: number
  ): void {
    const { color } = this
    const lock = this.paint.lockAlpha ?? false
    const { shareRB, shareG } = this
    for (let i = 0; i < count; i++) {
      const c = cover[i]
      if (c === 0) continue
      const b = base ? base[at + i] : 0
      const alpha = b >>> 24
      if (alpha === 255 || (lock && alpha > 0)) {
        const k = 256 - c
        const outRB = (Math.imul(b & 0xff00ff, k) + shareRB[c]) >>> 8
        const outG = ((b >>> 8) & 0xff) * k + shareG[c]
        out[at + i] = (b & 0xff000000) | (outRB & 0xff00ff) | (outG & 0xff00)
      } else if (!lock) out[at + i] = alpha === 0 ? this.fresh(c) : this.over(b, color, c)
    }
  }

  private mixedRow(
    base: Int32Array | null,
    out: Int32Array,
    at: number,
    cover: Uint16Array,
    count: number
  ): void {
    const { tables, linear } = this
    const lock = this.paint.lockAlpha ?? false
    for (let i = 0; i < count; i++) {
      const c = cover[i]
      if (c === 0) continue
      const b = base ? base[at + i] : 0
      const alpha = b >>> 24
      if (alpha === 0) {
        if (!lock) out[at + i] = this.fresh(c)
        continue
      }
      if (linear) {
        out[at + i] = this.linearOver(b, c, linear)
        continue
      }
      const m = tables
        ? tables[0][b & 255] | tables[1][(b >>> 8) & 255] | tables[2][(b >>> 16) & 255]
        : this.wholeMix(b)
      if (alpha < 255 && !lock) {
        out[at + i] = this.over(b, m, c)
        continue
      }
      const k = 256 - c
      const outRB = (Math.imul(b & 0xff00ff, k) + Math.imul(m & 0xff00ff, c) + 0x800080) >>> 8
      const outG = ((b >>> 8) & 0xff) * k + ((m >>> 8) & 0xff) * c + 128
      out[at + i] = (b & 0xff000000) | (outRB & 0xff00ff) | (outG & 0xff00)
    }
  }

  /** The colour over nothing. */
  private fresh(c: number): number {
    return this.color | (((c * 255 + 128) >>> 8) << 24)
  }

  /** Over a half see-through pixel; `m` is what the blend mode makes of the two colours. */
  private over(b: number, m: number, c: number): number {
    const { color } = this
    const a = c / 256
    const ab = (b >>> 24) / 255
    const both = a * ab
    const only = a - both
    const rest = ab - both
    const all = a + rest
    const mix = (shift: number) =>
      (((m >>> shift) & 255) * both +
        ((color >>> shift) & 255) * only +
        ((b >>> shift) & 255) * rest) /
      all
    return pack(mix(0), mix(8), mix(16)) | (Math.round(all * 255) << 24)
  }

  private linearOver(b: number, c: number, linear: 'dodge' | 'burn'): number {
    const { color } = this
    const a = c / 256
    const lock = this.paint.lockAlpha ?? false
    const ab = lock ? 1 : (b >>> 24) / 255
    const all = a + ab * (1 - a)
    const mix = (shift: number) =>
      linearMix((b >>> shift) & 255, ab, (color >>> shift) & 255, a, linear) / all
    const alpha = lock ? b >>> 24 : Math.round(all * 255)
    return pack(mix(0), mix(8), mix(16)) | (alpha << 24)
  }

  private wholeMix(b: number): number {
    const { known, mixed } = this
    const mode = this.paint.blend
    if (!known || !mode || !isWholeColor(mode)) return b
    const at = ((b >>> 2) & 63) | (((b >>> 10) & 63) << 6) | (((b >>> 18) & 63) << 12)
    let m = known[at]
    if (m === 0) {
      const [r, g, blue] = this.paint.color
      const under: RGB = [(at & 63) / 63, ((at >>> 6) & 63) / 63, (at >>> 12) / 63]
      blendWholeColor(mode, under, [r / 255, g / 255, blue / 255], mixed)
      // The top byte only marks the answer as known.
      m = pack(mixed[0] * 255, mixed[1] * 255, mixed[2] * 255) | 0xff000000
      known[at] = m
    }
    return m & 0xffffff
  }
}
