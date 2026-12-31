import type { PixelPoint } from '../mask/shapes'

/** A field of values from 0 to 255 with one row and column of nothing round the picture. */
export interface Field {
  width: number
  height: number
  values: Uint8Array
}

/** Where the field crosses the middle between two of its places. */
const HALF = 127.5

/** The sides of a cell between four places. */
const TOP = 0
const RIGHT = 1
const BOTTOM = 2
const LEFT = 3

/**
 * How the sides are joined for each way the corners lie, what is inside on the left hand.
 * Corners inside: 1 top left, 2 top right, 4 bottom right, 8 bottom left. Two that touch only
 * across are kept apart.
 */
const JOINS: readonly (readonly (readonly [from: number, to: number])[])[] = [
  [],
  [[LEFT, TOP]],
  [[TOP, RIGHT]],
  [[LEFT, RIGHT]],
  [[RIGHT, BOTTOM]],
  [
    [LEFT, TOP],
    [RIGHT, BOTTOM]
  ],
  [[TOP, BOTTOM]],
  [[LEFT, BOTTOM]],
  [[BOTTOM, LEFT]],
  [[BOTTOM, TOP]],
  [
    [TOP, RIGHT],
    [BOTTOM, LEFT]
  ],
  [[BOTTOM, RIGHT]],
  [[RIGHT, LEFT]],
  [[RIGHT, TOP]],
  [[TOP, LEFT]],
  []
]

/** The closed lines round everything in `field` over its middle, in pixels of the picture. */
export function contoursOf({ width, height, values }: Field): PixelPoint[][] {
  // Every crossing lies on an edge between two places: even keys go across, odd ones down.
  const next = new Map<number, number>()
  const edgeOf = (x: number, y: number, side: number): number => {
    if (side === TOP) return (y * width + x) * 2
    if (side === BOTTOM) return ((y + 1) * width + x) * 2
    if (side === LEFT) return (y * width + x) * 2 + 1
    return (y * width + x + 1) * 2 + 1
  }
  const inside = (at: number) => (values[at] > HALF ? 1 : 0)
  for (let y = 0; y < height - 1; y++)
    for (let x = 0; x < width - 1; x++) {
      const at = y * width + x
      const corners =
        inside(at) |
        (inside(at + 1) << 1) |
        (inside(at + width + 1) << 2) |
        (inside(at + width) << 3)
      for (const [from, to] of JOINS[corners]) next.set(edgeOf(x, y, from), edgeOf(x, y, to))
    }
  const placeOf = (edge: number): PixelPoint => {
    const at = Math.floor(edge / 2)
    const down = edge % 2
    const to = down === 1 ? at + width : at + 1
    const share = (HALF - values[at]) / (values[to] - values[at])
    // The field's first row and column lie outside the picture, and values at pixel middles.
    const [x, y] = [(at % width) - 0.5, Math.floor(at / width) - 0.5]
    return down === 1 ? { x, y: y + share } : { x: x + share, y }
  }
  const loops: PixelPoint[][] = []
  for (const start of next.keys()) {
    const loop: PixelPoint[] = []
    let edge: number | undefined = start
    while (edge !== undefined && next.has(edge)) {
      loop.push(placeOf(edge))
      const to: number | undefined = next.get(edge)
      next.delete(edge)
      edge = to
    }
    loops.push(loop)
  }
  return loops
}

/** The area a closed line goes round, below 0 for a hole. */
export function areaOf(loop: readonly PixelPoint[]): number {
  let sum = 0
  for (const [index, point] of loop.entries()) {
    const after = loop[(index + 1) % loop.length]
    sum += point.x * after.y - after.x * point.y
  }
  return -sum / 2
}
