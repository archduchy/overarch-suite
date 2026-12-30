import { CHANNEL_BLENDS, blendWholeColor, isWholeColor, type PaintBlend } from './modes'
import { linearMix, linearOf } from './paint'

export interface ComposeOptions {
  blend?: PaintBlend
  /** Keeps every pixel as see-through as it is. */
  lockAlpha?: boolean
}

/**
 * Puts single pixels of any colour over others, for gradients and moved pixels. Colours are
 * straight, 0 to 255; the alpha that is painted is 0 to 1. Where a pixel covers fully or covers
 * nothing, its exact bytes arrive.
 */
export class Composer {
  private readonly plain: boolean
  private readonly linear: 'dodge' | 'burn' | null
  private readonly channel: ((b: number, s: number) => number) | null
  private readonly mixed: [number, number, number] = [0, 0, 0]

  constructor(private readonly options: ComposeOptions) {
    const { blend = 'NORMAL' } = options
    this.plain = blend === 'NORMAL'
    this.linear = linearOf(blend)
    this.channel = isWholeColor(blend) ? null : CHANNEL_BLENDS[blend]
  }

  /**
   * Writes pixel `at` (counted in bytes) of `out`, whose bytes are still the untouched ones.
   * `noise` is added just before rounding, to hide steps in soft gradients.
   */
  put(
    out: Uint8ClampedArray,
    at: number,
    r: number,
    g: number,
    b: number,
    a: number,
    noise = 0
  ): void {
    const { lockAlpha = false } = this.options
    const under = out[at + 3]
    if (a <= 0 || (lockAlpha && under === 0)) return
    const ab = lockAlpha ? 1 : under / 255
    const all = a + ab * (1 - a)
    const br = out[at]
    const bg = out[at + 1]
    const bb = out[at + 2]
    if (this.linear) {
      out[at] = linearMix(br, ab, r, a, this.linear) / all + noise
      out[at + 1] = linearMix(bg, ab, g, a, this.linear) / all + noise
      out[at + 2] = linearMix(bb, ab, b, a, this.linear) / all + noise
    } else {
      const rest = (ab * (1 - a)) / all
      let mr = r
      let mg = g
      let mb = b
      if (!this.plain && ab > 0) {
        this.mix(br, bg, bb, r, g, b)
        mr += (this.mixed[0] - r) * ab
        mg += (this.mixed[1] - g) * ab
        mb += (this.mixed[2] - b) * ab
      }
      const share = a / all
      out[at] = mr * share + br * rest + noise
      out[at + 1] = mg * share + bg * rest + noise
      out[at + 2] = mb * share + bb * rest + noise
    }
    if (!lockAlpha) out[at + 3] = all >= 1 ? 255 : all * 255 + noise
  }

  private mix(br: number, bg: number, bb: number, r: number, g: number, b: number): void {
    const { mixed, channel } = this
    if (channel) {
      mixed[0] = 255 * channel(br / 255, r / 255)
      mixed[1] = 255 * channel(bg / 255, g / 255)
      mixed[2] = 255 * channel(bb / 255, b / 255)
      return
    }
    const mode = this.options.blend
    if (!mode || !isWholeColor(mode)) return
    blendWholeColor(mode, [br / 255, bg / 255, bb / 255], [r / 255, g / 255, b / 255], mixed)
    for (let i = 0; i < 3; i++) mixed[i] *= 255
  }
}
