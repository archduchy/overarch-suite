import type { Mask } from './mask'

/**
 * The edge of a selection as closed lines between pixels, for the moving dashes. The selected
 * side is always on the right of the way, so all dashes run the same way round, and holes run
 * the other way.
 */
export interface Outline {
  /** x and y of each corner, one after the other. A line's last corner joins its first. */
  points: Int32Array<ArrayBuffer>
  /** Where each line begins, counted in corners, and at the end how many there are in all. */
  starts: Int32Array<ArrayBuffer>
}

/** Counts as selected from here on. */
const HALF = 128
const PICKED = 1
/** The upper side of this pixel has been walked along. */
const WALKED = 2

/** The ways to go: right, down, left, up. */
const STEP_X = [1, 0, -1, 0]
const STEP_Y = [0, 1, 0, -1]

/** A list of numbers that grows without copying on every step. */
class Numbers {
  private list = new Int32Array(1024)
  length = 0

  push(value: number): void {
    if (this.length === this.list.length) {
      const bigger = new Int32Array(this.length * 2)
      bigger.set(this.list)
      this.list = bigger
    }
    this.list[this.length++] = value
  }

  take(): Int32Array<ArrayBuffer> {
    return this.list.slice(0, this.length)
  }
}

export function outlineOf(mask: Mask): Outline {
  const points = new Numbers()
  const starts = new Numbers()
  const box = mask.bounds()
  if (box) {
    // A ring of one empty pixel around it, so nobody has to ask where the picture ends.
    const width = box.x1 - box.x0 + 2
    const height = box.y1 - box.y0 + 2
    const field = new Uint8Array(width * height)
    const row = new Uint8Array(width)
    for (let y = 0; y < height; y++) {
      mask.readRow(box.y0 - 1 + y, box.x0 - 1, row)
      for (let x = 0; x < width; x++) if (row[x] >= HALF) field[y * width + x] = PICKED
    }
    for (let i = width; i < field.length; i++) {
      if (field[i] !== PICKED || field[i - width] !== 0) continue
      starts.push(points.length / 2)
      walk(field, width, i, box.x0 - 1, box.y0 - 1, points)
    }
  }
  starts.push(points.length / 2)
  return { points: points.take(), starts: starts.take() }
}

/**
 * The pixel at a corner that lies between two ways, the second a quarter turn before the first:
 * below and right of the corner for down and right, and so on.
 */
function ahead(x: number, y: number, width: number, second: number, first: number): number {
  const right = first === 0 || second === 0
  const down = first === 1 || second === 1
  return (down ? y : y - 1) * width + (right ? x : x - 1)
}

/** Follows one edge from the upper left corner of a pixel until it is back there. */
function walk(
  field: Uint8Array,
  width: number,
  start: number,
  left: number,
  top: number,
  points: Numbers
): void {
  let x = start % width
  let y = Math.floor(start / width)
  const from = { x, y }
  let way = 0
  let last = -1
  do {
    if (way !== last) points.push(x + left)
    if (way !== last) points.push(y + top)
    last = way
    if (way === 0) field[y * width + x] |= WALKED
    x += STEP_X[way]
    y += STEP_Y[way]
    // The two pixels past the corner: turn right around the last selected one, left before one
    // that is in the way. Two that only touch at a corner get lines of their own.
    const aheadRight = field[ahead(x, y, width, (way + 1) & 3, way)] !== 0
    const aheadLeft = field[ahead(x, y, width, way, (way + 3) & 3)] !== 0
    if (!aheadRight) way = (way + 1) & 3
    else if (aheadLeft) way = (way + 3) & 3
  } while (x !== from.x || y !== from.y || way !== 0)
}
