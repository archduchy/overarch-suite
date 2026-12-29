import { SUBJECT } from './flood'
import type { RGBAImage } from './types'

/** How many pixels an outline may be mixed with the background, on both sides of its middle. */
const EDGE = 2
/** Farthest a mixed pixel looks for the subject's own colour, in pixels. */
const SEARCH = 4
/** A pixel this much less different from the background than its strongest neighbour is mostly background. */
const MOSTLY_BACKGROUND = 0.4

interface CutOut {
  image: RGBAImage
  /** Pixels of the outline, and how many of them are nearly the background's colour. */
  outline: number
  faint: number
}

/** Steps from the nearest pixel that is not the subject, up to `most` + 1. */
function depths(
  isSubject: (index: number) => boolean,
  width: number,
  height: number,
  most: number
): Uint8Array {
  const depth = new Uint8Array(width * height)
  const far = most + 1
  for (let index = 0; index < depth.length; index++) depth[index] = isSubject(index) ? far : 0
  for (let step = 1; step <= most; step++) {
    const before = step - 1
    for (let row = 0, index = 0; row < height; row++) {
      for (let column = 0; column < width; column++, index++) {
        if (depth[index] !== far) continue
        if (
          (column > 0 && depth[index - 1] === before) ||
          (column < width - 1 && depth[index + 1] === before) ||
          (row > 0 && depth[index - width] === before) ||
          (row < height - 1 && depth[index + width] === before)
        ) {
          depth[index] = step
        }
      }
    }
  }
  return depth
}

/**
 * The nearest of the `seeds` to each pixel of the outline, found by walking outwards from them all
 * at once through the pixels `through` allows; -1 where none reaches.
 */
function nearest(
  seeds: (index: number) => boolean,
  through: (index: number) => boolean,
  width: number,
  height: number
): Int32Array {
  const total = width * height
  const source = new Int32Array(total).fill(-1)
  let front: number[] = []
  for (let index = 0; index < total; index++) {
    if (!seeds(index)) continue
    source[index] = index
    const column = index % width
    if (
      (column > 0 && through(index - 1)) ||
      (column < width - 1 && through(index + 1)) ||
      (index >= width && through(index - width)) ||
      (index + width < total && through(index + width))
    ) {
      front.push(index)
    }
  }
  while (front.length > 0) {
    const next: number[] = []
    for (const from of front) {
      const column = from % width
      const take = (index: number) => {
        if (source[index] !== -1 || !through(index)) return
        source[index] = source[from]
        next.push(index)
      }
      if (column > 0) take(from - 1)
      if (column < width - 1) take(from + 1)
      if (from >= width) take(from - width)
      if (from + width < total) take(from + width)
    }
    front = next
  }
  return source
}

/**
 * Cuts the subject out. The flood stops where the picture first differs from the background, which
 * in a JPEG is a few pixels outside the subject, so the outline is taken where the picture is
 * halfway between the two. Each pixel around it is a mix of the background beside it and the
 * subject's colour just inside, which gives how much of it stays and its colour without the
 * background's.
 */
export function cutOut(
  image: RGBAImage,
  distances: Uint8Array,
  region: Uint8Array,
  { reach, unclean }: { reach: number; unclean: boolean }
): CutOut {
  const { data, width, height } = image
  const total = width * height
  const reached = depths((index) => region[index] === SUBJECT, width, height, 2 * EDGE)
  const near = (index: number) => reached[index] > 0 && reached[index] <= 2 * EDGE
  const strongest = new Int32Array(total)
  const mostly = new Uint8Array(total)
  for (let index = 0; index < total; index++) {
    if (!near(index)) continue
    const best = strongestNear(distances, reached, index, width, height)
    strongest[index] = best
    if (distances[index] < distances[best] * MOSTLY_BACKGROUND) mostly[index] = 1
  }
  const isCore = (index: number) => reached[index] > 0 && !mostly[index]
  const depth = depths(isCore, width, height, EDGE)
  const mixed = (index: number) =>
    reached[index] > 0 && (mostly[index] === 1 || depth[index] <= EDGE)
  const inner = nearest((index) => isCore(index) && !mixed(index), mixed, width, height)
  const outer = nearest((index) => reached[index] === 0, mixed, width, height)
  const result = new Uint8ClampedArray(data)
  const faintest = 4 * Math.min(40, Math.max(12, reach * 2))
  let outline = 0
  let faint = 0
  for (let index = 0; index < total; index++) {
    const at = index * 4
    if (reached[index] === 0) {
      result.fill(0, at, at + 4)
      continue
    }
    if (reached[index] === 1) {
      outline++
      if (distances[strongest[index]] < faintest) faint++
    }
    if (!mixed(index)) continue
    const own = (strongest[index] || index) * 4
    const back = outer[index] === -1 ? -1 : outer[index] * 4
    if (back === -1) continue
    const inside = inner[index]
    const front = inside !== -1 && canMix(data, back, inside * 4, own) ? inside * 4 : own
    mixAt(data, result, at, back, front, unclean)
  }
  return { image: { data: result, width, height }, outline, faint }
}

/** The pixel of the subject around `index` that differs most from the background. */
function strongestNear(
  distances: Uint8Array,
  reached: Uint8Array,
  index: number,
  width: number,
  height: number
): number {
  const column = index % width
  const row = (index - column) / width
  let best = index
  for (let y = Math.max(0, row - SEARCH); y <= Math.min(height - 1, row + SEARCH); y++) {
    for (let x = Math.max(0, column - SEARCH); x <= Math.min(width - 1, column + SEARCH); x++) {
      const at = y * width + x
      if (reached[at] > 0 && distances[at] > distances[best]) best = at
    }
  }
  return best
}

const difference = { luma: 0, cb: 0, cr: 0 }

/** The colour at `at` less the one at `from`, as brightness and two hues. */
function differ(data: Uint8ClampedArray, at: number, from: number) {
  const red = data[at] - data[from]
  const green = data[at + 1] - data[from + 1]
  const blue = data[at + 2] - data[from + 2]
  const luma = 0.299 * red + 0.587 * green + 0.114 * blue
  difference.luma = luma
  difference.cb = 0.564 * (blue - luma)
  difference.cr = 0.713 * (red - luma)
  return difference
}

/** A JPEG keeps hues at half its sharpness, so brightness decides wherever it tells enough. */
const hueWeight = (luma: number) => (Math.abs(luma) > 40 ? 0.05 : 1)

/**
 * How much of `front` is in the pixel at `at`, the rest being `back`; null when the two are too
 * close to tell.
 */
function partOf(data: Uint8ClampedArray, at: number, back: number, front: number): number | null {
  const { luma, cb, cr } = differ(data, front, back)
  const hue = hueWeight(luma)
  const whole = luma * luma + hue * (cb * cb + cr * cr)
  if (whole < 64) return null
  const own = differ(data, at, back)
  return (own.luma * luma + hue * (own.cb * cb + own.cr * cr)) / whole
}

/** Whether the colour at `middle` can be a mix of those at `back` and `front`. */
function canMix(data: Uint8ClampedArray, back: number, front: number, middle: number): boolean {
  const { luma, cb, cr } = differ(data, front, back)
  const hue = hueWeight(luma)
  const whole = luma * luma + hue * (cb * cb + cr * cr)
  if (whole < 100) return false
  const own = differ(data, middle, back)
  const along = (own.luma * luma + hue * (own.cb * cb + own.cr * cr)) / whole
  if (along > 1.1) return false
  const off = (own.cb - along * cb) ** 2 + (own.cr - along * cr) ** 2
  return (own.luma - along * luma) ** 2 + (hue < 1 ? off / 8 : off) < 144
}

/** Writes the pixel at `at` as the part of `front` in it, over nothing. */
function mixAt(
  data: Uint8ClampedArray,
  result: Uint8ClampedArray,
  at: number,
  back: number,
  front: number,
  unclean: boolean
) {
  const share = partOf(data, at, back, front)
  // Too close in colour to tell a mix from the subject itself, which then stays.
  if (share === null) return
  // Grain and a JPEG's ripples move a clear or a full pixel this much.
  const slack = unclean ? 0.07 : 0.03
  const part = (share - slack) / (1 - 1.7 * slack)
  if (part >= 1) return
  if (part <= 0) {
    result.fill(0, at, at + 4)
    return
  }
  // A JPEG blurs the background's hue into the pixel, so there the colour just inside is truer.
  const own = unclean ? 0 : part
  for (let channel = 0; channel < 3; channel++) {
    const back1 = data[back + channel]
    const solved = Math.min(255, Math.max(0, back1 + (data[at + channel] - back1) / part))
    result[at + channel] = solved * own + data[front + channel] * (1 - own)
  }
  result[at + 3] = Math.round(part * 255)
}
