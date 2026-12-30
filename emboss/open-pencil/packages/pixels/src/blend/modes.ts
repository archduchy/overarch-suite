/** The blend modes a layer can have, under the same names, so a stroke can use any of them. */
export type PaintBlend =
  | 'NORMAL'
  | 'DARKEN'
  | 'MULTIPLY'
  | 'LINEAR_BURN'
  | 'COLOR_BURN'
  | 'LIGHTEN'
  | 'SCREEN'
  | 'LINEAR_DODGE'
  | 'COLOR_DODGE'
  | 'OVERLAY'
  | 'SOFT_LIGHT'
  | 'HARD_LIGHT'
  | 'DIFFERENCE'
  | 'EXCLUSION'
  | 'HUE'
  | 'SATURATION'
  | 'COLOR'
  | 'LUMINOSITY'

type WholeColorBlend = 'HUE' | 'SATURATION' | 'COLOR' | 'LUMINOSITY'
export type ChannelBlend = Exclude<PaintBlend, WholeColorBlend>

/** Whether a mode needs all three channels at once. */
export const isWholeColor = (mode: PaintBlend): mode is WholeColorBlend =>
  mode === 'HUE' || mode === 'SATURATION' || mode === 'COLOR' || mode === 'LUMINOSITY'

function colorBurn(b: number, s: number): number {
  if (b >= 1) return 1
  return s <= 0 ? 0 : 1 - Math.min(1, (1 - b) / s)
}

function colorDodge(b: number, s: number): number {
  if (b <= 0) return 0
  return s >= 1 ? 1 : Math.min(1, b / (1 - s))
}

const hardLight = (b: number, s: number) => (s <= 0.5 ? 2 * b * s : 1 - 2 * (1 - b) * (1 - s))

/**
 * As the design canvas draws it, which is not the W3C's formula: the two halves are swapped. Can
 * go below 0; the pixel it ends up in clamps.
 */
function softLight(b: number, s: number): number {
  if (s > 0.5) return b + (2 * s - 1) * b * (1 - b)
  const d = b <= 0.25 ? ((16 * b - 12) * b + 4) * b : Math.sqrt(b)
  return b - (1 - 2 * s) * (d - b)
}

/** One channel, 0 to 1, `b` what is there and `s` what is painted (W3C Compositing level 1,
 * with the canvas's own soft light and linear modes). */
export const CHANNEL_BLENDS: Record<ChannelBlend, (b: number, s: number) => number> = {
  NORMAL: (_b, s) => s,
  DARKEN: Math.min,
  MULTIPLY: (b, s) => b * s,
  LINEAR_BURN: (b, s) => Math.max(0, b + s - 1),
  COLOR_BURN: colorBurn,
  LIGHTEN: Math.max,
  SCREEN: (b, s) => b + s - b * s,
  LINEAR_DODGE: (b, s) => Math.min(1, b + s),
  COLOR_DODGE: colorDodge,
  OVERLAY: (b, s) => hardLight(s, b),
  SOFT_LIGHT: softLight,
  HARD_LIGHT: hardLight,
  DIFFERENCE: (b, s) => Math.abs(b - s),
  EXCLUSION: (b, s) => b + s - 2 * b * s
}

export type RGB = readonly [number, number, number]
export type RGBOut = [number, number, number]

const lum = (c: RGB) => 0.3 * c[0] + 0.59 * c[1] + 0.11 * c[2]
const sat = (c: RGB) => Math.max(c[0], c[1], c[2]) - Math.min(c[0], c[1], c[2])

function withLum(c: RGB, l: number, out: RGBOut): void {
  const d = l - lum(c)
  let r = c[0] + d
  let g = c[1] + d
  let b = c[2] + d
  const low = Math.min(r, g, b)
  const high = Math.max(r, g, b)
  if (low < 0) {
    const k = l / (l - low)
    r = l + (r - l) * k
    g = l + (g - l) * k
    b = l + (b - l) * k
  }
  if (high > 1) {
    const k = (1 - l) / (high - l)
    r = l + (r - l) * k
    g = l + (g - l) * k
    b = l + (b - l) * k
  }
  out[0] = r
  out[1] = g
  out[2] = b
}

function withSat(c: RGB, s: number, out: RGBOut): void {
  const low = Math.min(c[0], c[1], c[2])
  const range = sat(c)
  const k = range > 0 ? s / range : 0
  for (let i = 0; i < 3; i++) out[i] = (c[i] - low) * k
}

/** Hue, saturation, colour and luminosity, 0 to 1. `out` may not be `b` or `s`. */
export function blendWholeColor(mode: WholeColorBlend, b: RGB, s: RGB, out: RGBOut): void {
  if (mode === 'COLOR') withLum(s, lum(b), out)
  else if (mode === 'LUMINOSITY') withLum(b, lum(s), out)
  else {
    if (mode === 'HUE') withSat(s, sat(b), out)
    else withSat(b, sat(s), out)
    withLum(out, lum(b), out)
  }
}
