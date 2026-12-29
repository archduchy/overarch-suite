import { colorDistance2, surfaceAt, type Backdrop } from './backdrop'
import { BACKGROUND } from './flood'
import type { RGBAImage } from './types'

/** Least a block's mean colour may stray from the background's to stand for something else. */
const LEAST_OFF = 1.6
/** Share of a block's pixels that must have gone as background for the block to count. */
const MOSTLY = 0.75
/** Blocks from a patch's rim to where the background beside it is itself again. */
const PAST_RIM = 2

interface Blocks {
  columns: number
  rows: number
  /** How far each block's mean colour is from the background's; -1 where too little is background. */
  off: Float32Array
}

function meanColours(image: RGBAImage, { surfaces }: Backdrop, region: Uint8Array): Blocks {
  const { data, width, height } = image
  const side = Math.max(8, Math.round(Math.min(width, height) / 125))
  const columns = Math.floor(width / side)
  const rows = Math.floor(height / side)
  const off = new Float32Array(columns * rows).fill(-1)
  for (let block = 0; block < off.length; block++) {
    const left = (block % columns) * side
    const top = Math.floor(block / columns) * side
    const sums = [0, 0, 0]
    let count = 0
    for (let y = top; y < top + side; y++) {
      for (let index = y * width + left; index < y * width + left + side; index++) {
        if (region[index] !== BACKGROUND) continue
        sums[0] += data[index * 4]
        sums[1] += data[index * 4 + 1]
        sums[2] += data[index * 4 + 2]
        count++
      }
    }
    // The grain leaves a few pixels out.
    if (count < side * side * MOSTLY) continue
    const x = ((left + side / 2) * 2) / width - 1
    const y = ((top + side / 2) * 2) / height - 1
    const [red, green, blue] = sums.map(
      (sum, channel) => sum / count - surfaceAt(surfaces[channel], x, y)
    )
    off[block] = Math.sqrt(colorDistance2(red, green, blue))
  }
  return { columns, rows, off }
}

/** How far the blocks along the picture's border stray, which is what the background itself does. */
function borderStray({ columns, rows, off }: Blocks): number {
  const strays: number[] = []
  for (let block = 0; block < off.length; block++) {
    const column = block % columns
    const row = (block - column) / columns
    const border = column === 0 || row === 0 || column === columns - 1 || row === rows - 1
    if (border && off[block] >= 0) strays.push(off[block])
  }
  strays.sort((a, b) => a - b)
  return strays[Math.floor(strays.length * 0.9)] ?? 0
}

const SIDES = [
  [-1, 0],
  [1, 0],
  [0, -1],
  [0, 1]
] as const

/** The blocks around `first` that stray at least as far as `least`, from one to the next. */
function patchFrom({ columns, rows, off }: Blocks, first: number, least: number, seen: Uint8Array) {
  const patch = [first]
  seen[first] = 1
  for (const block of patch) {
    const column = block % columns
    const row = (block - column) / columns
    for (const [right, below] of SIDES) {
      const [x, y] = [column + right, row + below]
      const beside = y * columns + x
      if (x < 0 || y < 0 || x >= columns || y >= rows || seen[beside] || off[beside] < least)
        continue
      seen[beside] = 1
      patch.push(beside)
    }
  }
  return patch
}

/**
 * Whether a patch ends in steps, not gradually: just inside most of its rim it is as far from the
 * background as anywhere, and just outside hardly at all.
 */
function endsInSteps({ columns, rows, off }: Blocks, patch: readonly number[], least: number) {
  const mean = patch.reduce((sum, block) => sum + off[block], 0) / patch.length
  const at = (column: number, row: number) =>
    column < 0 || row < 0 || column >= columns || row >= rows ? -1 : off[row * columns + column]
  let rims = 0
  let steps = 0
  for (const block of patch) {
    const column = block % columns
    const row = (block - column) / columns
    for (const [right, below] of SIDES) {
      const beside = at(column + right, row + below)
      if (beside < 0 || beside >= least) continue
      const outside = at(column + right * PAST_RIM, row + below * PAST_RIM)
      if (outside < 0) continue
      rims++
      if (at(column - right, row - below) > mean * 0.6 && outside < mean * 0.35) steps++
    }
  }
  return rims > 0 && steps >= rims / 2
}

/** Blocks with more of the patch on every side, which leaves out a JPEG's ripples along an edge. */
function innerBlocks({ columns, off }: Blocks, patch: readonly number[], least: number): number {
  return patch.filter((block) =>
    [block - 1, block + 1, block - columns, block + columns].every((beside) => off[beside] >= least)
  ).length
}

/**
 * Share of the picture that went as background, though it is all of one other colour nearly the
 * same: a white sole on a white table. Grain hides that from pixel to pixel, so this looks at the
 * mean colour of small blocks. A shadow or uneven light strays as far, but gradually; a part of
 * the subject ends at a step.
 */
export function nearColourShare(image: RGBAImage, backdrop: Backdrop, region: Uint8Array): number {
  const blocks = meanColours(image, backdrop, region)
  const { off } = blocks
  const least = Math.max(LEAST_OFF, 2 * borderStray(blocks))
  const seen = new Uint8Array(off.length)
  let count = 0
  for (let first = 0; first < off.length; first++) {
    if (seen[first] || off[first] < least) continue
    const patch = patchFrom(blocks, first, least, seen)
    if (endsInSteps(blocks, patch, least)) count += innerBlocks(blocks, patch, least)
  }
  return count / off.length
}
