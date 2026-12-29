import { surfaceAt, type Backdrop } from './backdrop'
import type { RGBAImage } from './types'

/** What a pixel is: the subject, background, or background in the subject's shadow. */
export const SUBJECT = 0
export const BACKGROUND = 1
export const SHADOW = 2

export interface Flood {
  region: Uint8Array
  /** Pixels that are background, shadowed or not. */
  count: number
  /** Whether a dark or large shadow went with it, which may be a part of the subject. */
  shaded: boolean
}

/** A shadow leaves at least this much of the background's light; what is darker is an object. */
const DARKEST_SHADOW = 0.5
/** A shadow this dark is taken off only once a person has looked. */
const DARK_SHADOW = 0.62
/** Most a shadow's brightness changes from one pixel to the next, of 255, in a clean picture. */
const SHADOW_STEP = 4
/** How far in from its rim a shadow is looked at for an outline, as a share of the shorter side. */
const OUTLINE = 0.004
/** How much further from the background it is there when the rim is an outline: 7 levels. */
const OUTLINE_RISE = 7 * 4
/** Most rim a shadow has that looks like an outline, as a share of the picture's side. */
const MOST_STEEP = 0.006
/** Most of the picture that may be evenly darker than the background and still count as shadow. */
const MOST_EVEN = 0.005

/**
 * How bright a pixel is beside the background there, when it is the background darkened evenly in
 * all its colours, as a shadow darkens it; 0 for any other pixel.
 */
function shadeOf(
  { data, width, height }: RGBAImage,
  { surfaces, spread }: Backdrop,
  index: number
): number {
  const x = ((index % width) * 2) / Math.max(1, width - 1) - 1
  const y = (Math.floor(index / width) * 2) / Math.max(1, height - 1) - 1
  const at = index * 4
  let along = 0
  let whole = 0
  const back = [0, 0, 0]
  for (let channel = 0; channel < 3; channel++) {
    back[channel] = surfaceAt(surfaces[channel], x, y)
    along += data[at + channel] * back[channel]
    whole += back[channel] * back[channel]
  }
  if (whole < 3 * 40 * 40) return 0
  const light = along / whole
  if (light < DARKEST_SHADOW || light > 1) return 0
  const most = 5 + 2 * spread
  for (let channel = 0; channel < 3; channel++) {
    if (Math.abs(data[at + channel] - back[channel] * light) > most) return 0
  }
  return light
}

/** Side of the blocks the reach is set for, which is the side of a JPEG's own. */
const BLOCK_BITS = 3
/** A block this different from the background, in quarters of a level, makes a JPEG ripple around it. */
const RIPPLING = 160
/** Most the reach grows for ripples, in levels. */
const MOST_RIPPLE = 12

/** How far from the background a pixel may be and still be background, block by block. */
export interface Reach {
  /** In quarters of a level, as distances are. */
  blocks: Uint8Array
  /** Blocks from one row of blocks to the next. */
  stride: number
}

export function evenReach(width: number, height: number, reach: number): Reach {
  const stride = (width >> BLOCK_BITS) + 1
  const blocks = new Uint8Array(stride * ((height >> BLOCK_BITS) + 1))
  return { blocks: blocks.fill(Math.min(255, Math.round(reach * 4))), stride }
}

function reachOf({ blocks, stride }: Reach, index: number, width: number): number {
  const column = index % width
  const row = (index - column) / width
  return blocks[(row >> BLOCK_BITS) * stride + (column >> BLOCK_BITS)]
}

/**
 * A JPEG ripples for a block or two around anything that stands out, so there more counts as
 * background: three times what the background next to the subject strays by, beyond the picture's
 * `plain` reach. A picture that was never a JPEG has no ripples and keeps its reach.
 */
export function rippledReach(
  { width, height }: RGBAImage,
  distances: Uint8Array,
  region: Uint8Array,
  reach: number
): Reach | null {
  const even = evenReach(width, height, reach)
  const { stride } = even
  const rows = even.blocks.length / stride
  const strongest = new Uint8Array(even.blocks.length)
  const each = (visit: (block: number, index: number) => void) => {
    for (let row = 0, index = 0; row < height; row++) {
      const first = (row >> BLOCK_BITS) * stride
      for (let column = 0; column < width; column++, index++) {
        visit(first + (column >> BLOCK_BITS), index)
      }
    }
  }
  each((block, index) => {
    if (distances[index] > strongest[block]) strongest[block] = distances[index]
  })
  const ripples = new Uint8Array(strongest.length)
  for (let block = 0; block < strongest.length; block++) {
    if (strongest[block] < RIPPLING) continue
    const column = block % stride
    const row = (block - column) / stride
    for (let y = Math.max(0, row - 1); y <= Math.min(rows - 1, row + 1); y++) {
      for (let x = Math.max(0, column - 1); x <= Math.min(stride - 1, column + 1); x++) {
        ripples[y * stride + x] = 1
      }
    }
  }
  const strays = [
    { sum: 0, count: 0 },
    { sum: 0, count: 0 }
  ]
  each((block, index) => {
    if (region[index] !== BACKGROUND) return
    const part = strays[ripples[block]]
    part.sum += distances[index] * distances[index]
    part.count++
  })
  const [far, close] = strays.map(({ sum, count }) => (count ? Math.sqrt(sum / count) / 4 : 0))
  const ripple = close - far
  if (ripple < 0.4) return null
  const raised = Math.min(255, Math.round((reach + Math.min(MOST_RIPPLE, 6 * ripple)) * 4))
  for (let block = 0; block < ripples.length; block++) {
    if (ripples[block]) even.blocks[block] = raised
  }
  return even
}

/**
 * Fills in from the picture's edges through pixels near the background's colour, then shadows.
 * `softness` is how much of the usual step a shadow may take from pixel to pixel; 0 leaves shadows,
 * and with them any part of the subject that is shaded like one.
 */
export function floodFromEdges(
  image: RGBAImage,
  backdrop: Backdrop,
  distances: Uint8Array,
  reach: Reach,
  softness: number
): Flood {
  const { data, width, height } = image
  const total = width * height
  const region = new Uint8Array(total)
  const queue = new Int32Array(total)
  let end = 0
  const reachPlain = (index: number) => {
    if (region[index] !== SUBJECT || distances[index] > reachOf(reach, index, width)) return
    region[index] = BACKGROUND
    queue[end++] = index
  }
  eachEdge(width, height, reachPlain)
  for (let start = 0; start < end; start++) eachBeside(queue[start], width, total, reachPlain)

  // Shadows: smoothly darker from pixel to pixel, so the step at an object's outline stops them.
  const plain = end
  const step = (SHADOW_STEP + 2 * backdrop.spread) * softness
  let dark = 0
  const green = (index: number) => data[index * 4 + 1]
  let from = 0
  const reachShadow = (index: number) => {
    if (region[index] !== SUBJECT || Math.abs(green(index) - green(from)) > step) return
    const light = shadeOf(image, backdrop, index)
    if (light === 0) return
    region[index] = SHADOW
    queue[end++] = index
    if (light < DARK_SHADOW) dark++
  }
  const shadowsGo = softness > 0
  for (let start = shadowsGo ? 0 : end; start < end; start++) {
    from = queue[start]
    eachBeside(from, width, total, reachShadow)
  }
  const subject = total - end
  // What went is a part of the subject after all: all of it stays, and a person decides.
  if (evenShade(image, region) > total * MOST_EVEN) {
    for (let at = plain; at < end; at++) region[queue[at]] = SUBJECT
    return { region, count: plain, shaded: true }
  }
  const shaded =
    dark > total * 0.0005 ||
    end - plain > Math.max(subject * 1.5, total * 0.12) ||
    steepRim(image, distances, region) > Math.max(4, Math.sqrt(total) * MOST_STEEP)
  return { region, count: end, shaded }
}

/**
 * Pixels where a shadow starts with a step, as an outline does. A shadow fades in from nothing, so
 * where it meets the background its brightness hardly changes over the few pixels an outline takes.
 */
function steepRim({ width, height }: RGBAImage, distances: Uint8Array, region: Uint8Array): number {
  const total = width * height
  const inward = Math.max(3, Math.round(Math.min(width, height) * OUTLINE))
  const directions = [
    { step: 1, fits: (column: number) => column >= 1 && column + inward < width },
    { step: -1, fits: (column: number) => column + 1 < width && column >= inward },
    { step: width, fits: () => true },
    { step: -width, fits: () => true }
  ]
  const isSteep = (index: number, step: number): boolean => {
    const end = index + step * inward
    if (region[index - step] !== BACKGROUND || end < 0 || end >= total) return false
    if (distances[end] - distances[index] < OUTLINE_RISE) return false
    for (let at = index + step; at !== end + step; at += step) {
      if (region[at] !== SHADOW) return false
    }
    return true
  }
  let steep = 0
  for (let index = 0; index < total; index++) {
    if (region[index] !== SHADOW) continue
    const column = index % width
    for (const { step, fits } of directions) if (fits(column) && isSteep(index, step)) steep++
  }
  return steep
}

/**
 * Pixels of the shadow whose brightness stays the same for a while. A shadow fades all the way; a
 * part of the subject that is just off the background's colour does not.
 */
function evenShade({ data, width, height }: RGBAImage, region: Uint8Array): number {
  const side = Math.max(8, Math.round(Math.min(width, height) / 125))
  const columns = Math.floor(width / side)
  const rows = Math.floor(height / side)
  // Mean brightness of the blocks that are all shadow; 0 for the others.
  const light = new Float32Array(columns * rows)
  for (let block = 0; block < light.length; block++) {
    const left = (block % columns) * side
    const top = Math.floor(block / columns) * side
    let sum = 0
    let whole = true
    for (let y = top; whole && y < top + side; y++) {
      for (let x = left; x < left + side; x++) {
        const index = y * width + x
        if (region[index] !== SHADOW) {
          whole = false
          break
        }
        sum += data[index * 4 + 1]
      }
    }
    if (whole) light[block] = sum / (side * side)
  }
  let even = 0
  for (let block = 0; block < light.length; block++) {
    if (light[block] === 0) continue
    const column = block % columns
    const beside = [
      column > 0 ? light[block - 1] : 0,
      column < columns - 1 ? light[block + 1] : 0,
      light[block - columns] ?? 0,
      light[block + columns] ?? 0
    ].filter((other) => other > 0)
    if (beside.length >= 2 && beside.every((other) => Math.abs(other - light[block]) < 1)) even++
  }
  return even * side * side
}

function eachEdge(width: number, height: number, visit: (index: number) => void) {
  for (let column = 0; column < width; column++) {
    visit(column)
    visit((height - 1) * width + column)
  }
  for (let row = 0; row < height; row++) {
    visit(row * width)
    visit(row * width + width - 1)
  }
}

function eachBeside(index: number, width: number, total: number, visit: (index: number) => void) {
  const column = index % width
  if (column > 0) visit(index - 1)
  if (column < width - 1) visit(index + 1)
  if (index >= width) visit(index - width)
  if (index + width < total) visit(index + width)
}

/** Pixels a hair may be wide, as a share of the picture's shorter side, for background to pass it. */
const HAIR = 0.003

/**
 * Sorts out what the flood left behind. Specks of grain go with the background, and so do small
 * gaps between hairs. Larger patches of the background's colour inside the subject are counted,
 * and go when `clear` says so. Returns how many of those there are.
 */
export function findPockets(
  { width, height }: RGBAImage,
  distances: Uint8Array,
  region: Uint8Array,
  reach: Reach,
  clear: boolean
): number {
  const total = width * height
  const seen = new Uint8Array(total)
  const queue = new Int32Array(total)
  const plain = (index: number) =>
    region[index] === SUBJECT && distances[index] <= reachOf(reach, index, width)
  const smallestPatch = Math.max(40, total * 0.001)
  const largestSpeck = Math.max(6, total * 0.000004)
  const hair = Math.max(2, Math.ceil(Math.min(width, height) * HAIR))
  const collect = (first: number, belongs: (index: number) => boolean): number => {
    let end = 0
    const take = (index: number) => {
      if (seen[index] || !belongs(index)) return
      seen[index] = 1
      queue[end++] = index
    }
    take(first)
    for (let start = 0; start < end; start++) eachBeside(queue[start], width, total, take)
    return end
  }
  const empty = (size: number) => {
    for (let at = 0; at < size; at++) region[queue[at]] = BACKGROUND
  }

  /** Whether background lies within a hair's width of any of the first `size` pixels queued. */
  const besideBackground = (size: number): boolean => {
    for (let at = 0; at < size; at++) {
      const index = queue[at]
      const column = index % width
      for (let step = 2; step <= hair + 1; step++) {
        if (column >= step && region[index - step] !== SUBJECT) return true
        if (column + step < width && region[index + step] !== SUBJECT) return true
        if (index >= step * width && region[index - step * width] !== SUBJECT) return true
        if (index + step * width < total && region[index + step * width] !== SUBJECT) return true
      }
    }
    return false
  }

  let patches = 0
  const gaps: number[] = []
  for (let index = 0; index < total; index++) {
    if (seen[index] || !plain(index)) continue
    const size = collect(index, plain)
    if (size < smallestPatch) {
      gaps.push(index)
      continue
    }
    patches++
    if (clear) empty(size)
  }
  // A gap may open onto the background only through another gap, so this looks more than once.
  let left = gaps
  for (let round = 0; round < 8 && left.length > 0; round++) {
    const closed: number[] = []
    for (const gap of left) {
      const size = recollect(gap)
      if (besideBackground(size)) empty(size)
      else closed.push(gap)
    }
    if (closed.length === left.length) break
    left = closed
  }

  function recollect(first: number): number {
    let end = 0
    const visited = new Set<number>([first])
    queue[end++] = first
    const reach = (index: number) => {
      if (visited.has(index) || !plain(index)) return
      visited.add(index)
      queue[end++] = index
    }
    for (let start = 0; start < end; start++) eachBeside(queue[start], width, total, reach)
    return end
  }

  seen.fill(0)
  for (let index = 0; index < total; index++) {
    if (seen[index] || region[index] !== SUBJECT) continue
    const size = collect(index, (at) => region[at] === SUBJECT)
    if (size > largestSpeck) continue
    let farthest = 0
    for (let at = 0; at < size; at++) farthest = Math.max(farthest, distances[queue[at]])
    if (farthest <= reachOf(reach, index, width) * 3) empty(size)
  }
  return patches
}
