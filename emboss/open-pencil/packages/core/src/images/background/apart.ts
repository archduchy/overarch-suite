import type { RGBAImage } from './types'

/** A removal as a layer keeps it: the picture's own colours, and a mask that hides what went. */
export interface RemovalParts {
  /** The picture with nothing hidden, clean where it is half seen; null when it is as it was. */
  colors: RGBAImage | null
  /** White where the picture stays, black where it went, grey between. */
  mask: RGBAImage
}

/**
 * Takes what a removal left of `before` apart. The pixels of `result` are used for the colours, so
 * whoever needs them reads them first. The mask on the colours gives `result` again.
 */
export function takeApart(before: RGBAImage, result: RGBAImage): RemovalParts {
  const { width, height } = before
  const from = before.data
  const colors = result.data
  const mask = new Uint8ClampedArray(from.length)
  let isChanged = false
  for (let at = 0; at < from.length; at += 4) {
    const whole = from[at + 3]
    const left = colors[at + 3]
    const share = whole === 0 ? 0 : (left * 255) / whole
    mask[at] = share
    mask[at + 1] = share
    mask[at + 2] = share
    mask[at + 3] = 255
    colors[at + 3] = whole
    const isAsBefore =
      left === 0 ||
      (colors[at] === from[at] &&
        colors[at + 1] === from[at + 1] &&
        colors[at + 2] === from[at + 2])
    if (isAsBefore) {
      colors[at] = from[at]
      colors[at + 1] = from[at + 1]
      colors[at + 2] = from[at + 2]
    } else isChanged = true
  }
  return {
    colors: isChanged ? { data: colors, width, height } : null,
    mask: { data: mask, width, height }
  }
}
