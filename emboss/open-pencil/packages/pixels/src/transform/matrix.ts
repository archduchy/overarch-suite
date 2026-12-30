import type { PixelRect } from '../tiles'

/** `x' = a*x + c*y + e`, `y' = b*x + d*y + f`, the order a canvas uses. */
export type AffineMatrix = readonly [
  a: number,
  b: number,
  c: number,
  d: number,
  e: number,
  f: number
]

export const IDENTITY: AffineMatrix = [1, 0, 0, 1, 0, 0]

/** Closer than this to a whole number counts as whole: matrices come out of sines. */
const NEAR = 1e-6
const isWhole = (v: number) => Math.abs(v - Math.round(v)) < NEAR

/** First `first`, then `second`. */
export function thenMatrix(first: AffineMatrix, second: AffineMatrix): AffineMatrix {
  const [a, b, c, d, e, f] = first
  const [A, B, C, D, E, F] = second
  return [
    A * a + C * b,
    B * a + D * b,
    A * c + C * d,
    B * c + D * d,
    A * e + C * f + E,
    B * e + D * f + F
  ]
}

/** The way back, or null when the matrix squeezes everything flat. */
export function invertMatrix([a, b, c, d, e, f]: AffineMatrix): AffineMatrix | null {
  const det = a * d - b * c
  if (!Number.isFinite(det) || Math.abs(det) < 1e-12) return null
  return [d / det, -b / det, -c / det, a / det, (c * f - d * e) / det, (b * e - a * f) / det]
}

/**
 * The same matrix on whole pixels when it only moves by whole pixels, turns by quarters or
 * flips, so every pixel arrives exactly as it was; otherwise null. A turn or flip around a
 * middle between two pixels lands half a pixel off; that half is dropped.
 */
export function wholeMatrix(m: AffineMatrix): AffineMatrix | null {
  const [a, b, c, d, e, f] = m
  if (![a, b, c, d].every(isWhole)) return null
  const [ra, rb, rc, rd] = [a, b, c, d].map(Math.round)
  if (Math.abs(ra) + Math.abs(rb) !== 1 || Math.abs(rc) + Math.abs(rd) !== 1) return null
  if (Math.abs(ra * rd - rb * rc) !== 1) return null
  const onlyMoves = ra === 1 && rd === 1
  if (onlyMoves && !(isWhole(e) && isWhole(f))) return null
  return [ra, rb, rc, rd, Math.round(e), Math.round(f)]
}

export const isIdentity = (m: AffineMatrix) => m.every((v, i) => Math.abs(v - IDENTITY[i]) < NEAR)

/** The upright box around a box after the matrix. */
export function movedBounds(box: PixelRect, [a, b, c, d, e, f]: AffineMatrix): PixelRect {
  const xs = [a * box.x0, a * box.x1].map((v) => v + e)
  const ys = [b * box.x0, b * box.x1].map((v) => v + f)
  const cs = [c * box.y0, c * box.y1]
  const ds = [d * box.y0, d * box.y1]
  return {
    x0: Math.min(xs[0], xs[1]) + Math.min(cs[0], cs[1]),
    y0: Math.min(ys[0], ys[1]) + Math.min(ds[0], ds[1]),
    x1: Math.max(xs[0], xs[1]) + Math.max(cs[0], cs[1]),
    y1: Math.max(ys[0], ys[1]) + Math.max(ds[0], ds[1])
  }
}
