/**
 * The colour of a 32-bit pixel multiplied by its alpha, so that all fully see-through pixels are
 * one colour, whatever they hide.
 */
function visibleColor(word: number): number {
  const alpha = word >>> 24
  if (alpha === 255) return word
  if (alpha === 0) return 0
  const part = (shift: number) => Math.round((((word >>> shift) & 255) * alpha) / 255) << shift
  return (alpha << 24) | part(16) | part(8) | part(0)
}

/** How far two pixels are apart: the largest difference of any of their four values. */
export function colorGap(a: number, b: number): number {
  if (a === b) return 0
  return Math.max(
    Math.abs((a & 255) - (b & 255)),
    Math.abs(((a >>> 8) & 255) - ((b >>> 8) & 255)),
    Math.abs(((a >>> 16) & 255) - ((b >>> 16) & 255)),
    Math.abs((a >>> 24) - (b >>> 24))
  )
}

/**
 * Turns the pixels of a window into visible colours, in place. As signed numbers they are small
 * enough for fast arithmetic; `colorGap` takes both kinds.
 */
export function visibleColors(pixels: Uint32Array<ArrayBuffer>): Int32Array<ArrayBuffer> {
  const out = new Int32Array(pixels.buffer, pixels.byteOffset, pixels.length)
  for (let i = 0; i < out.length; i++) out[i] = visibleColor(out[i])
  return out
}
