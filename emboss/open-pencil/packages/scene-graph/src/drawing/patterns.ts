import type { Size, Vector } from '../primitives'
import type { VectorNetwork } from '../types'
import { mergeVectorNetworks } from '../vector-network'
import { smoothPath, type PathPoint } from './curve'
import { deformNetwork, type Deformation } from './deform'
import { seededRandom, smoothNoise } from './random'

/** How much of the area a pattern covers at a place, 0 to 1. */
export type Coverage = (at: Vector) => number

const radians = (degrees: number) => (degrees * Math.PI) / 180

const clamped = (share: number) => Math.min(1, Math.max(0, share))

/** Coverage that goes from `start` to `end` across a box, towards `degrees` clockwise from up. */
export function fadingCoverage(
  { width, height }: Size,
  degrees: number,
  start: number,
  end: number
): Coverage {
  const [x, y] = [Math.sin(radians(degrees)), -Math.cos(radians(degrees))]
  const reach = Math.abs(x) * width + Math.abs(y) * height
  return (at) => {
    const along = ((at.x - width / 2) * x + (at.y - height / 2) * y) / reach + 0.5
    return clamped(start + (end - start) * clamped(along))
  }
}

/** Closed paths as one shape, so thousands of marks draw as one. */
export function joinedShapes(parts: readonly VectorNetwork[]): VectorNetwork {
  const merged = mergeVectorNetworks(parts)
  const loops = merged.regions.flatMap((region) => region.loops)
  return { ...merged, regions: loops.length > 0 ? [{ windingRule: 'NONZERO', loops }] : [] }
}

const circle = ({ x, y }: Vector, radius: number): VectorNetwork =>
  smoothPath(
    [
      { x: x + radius, y },
      { x, y: y + radius },
      { x: x - radius, y },
      { x, y: y - radius }
    ],
    true
  )

/** Rows of a grid turned by `angle` that covers a box: each place's column, row and position. */
function turnedGrid({ width, height }: Size, size: number, angle: number) {
  const [cos, sin] = [Math.cos(radians(angle)), Math.sin(radians(angle))]
  const reach = Math.ceil(Math.hypot(width, height) / 2 / size) + 1
  const place = (column: number, row: number): Vector => ({
    x: width / 2 + (column * cos - row * sin) * size,
    y: height / 2 + (column * sin + row * cos) * size
  })
  return { reach, place }
}

/** How many marks of `size` a box holds. */
export const marksIn = ({ width, height }: Size, size: number): number =>
  Math.ceil((width * height) / (size * size))

export interface MarkStyle {
  /** From one mark to the next, in pixels. */
  size: number
  angle: number
  coverage: Coverage
  seed: number
}

/** Coverage under which a mark is too small to draw. */
const LEAST_COVERAGE = 0.004

/** Print dots on a turned grid, as large as the coverage at their middle asks. */
export function halftoneDots(box: Size, { size, angle, coverage }: MarkStyle): VectorNetwork {
  const { reach, place } = turnedGrid(box, size, angle)
  const dots: VectorNetwork[] = []
  for (let row = -reach; row <= reach; row++) {
    for (let column = -reach; column <= reach; column++) {
      const at = place(column, row)
      const covered = coverage(at)
      const radius = Math.min(size * Math.SQRT1_2, size * Math.sqrt(covered / Math.PI))
      const outside =
        at.x < -radius || at.y < -radius || at.x > box.width + radius || at.y > box.height + radius
      if (!outside && covered > LEAST_COVERAGE) dots.push(circle(at, radius))
    }
  }
  return joinedShapes(dots)
}

/** A closed band along `middle`, `half` wide to each side of it, pointed where that is 0. */
function band(middle: readonly Vector[], half: readonly number[]): VectorNetwork {
  const sides = middle.map((at, index) => {
    const before = middle[Math.max(0, index - 1)]
    const after = middle[Math.min(middle.length - 1, index + 1)]
    const length = Math.hypot(after.x - before.x, after.y - before.y) || 1
    const across = { x: -(after.y - before.y) / length, y: (after.x - before.x) / length }
    return { at, across, half: half[index] }
  })
  const last = sides.length - 1
  const along = (side: 1 | -1) =>
    sides.map(({ at, across, half: reach }, index): PathPoint => ({
      x: at.x + across.x * reach * side,
      y: at.y + across.y * reach * side,
      corner: index === 0 || index === last
    }))
  return smoothPath([...along(1), ...along(-1).toReversed()], true)
}

/** Places along a hatching line, in line distances. */
const HATCH_STEP = 2.5

/** Lines drawn by hand side by side, as heavy as the coverage where they pass. */
export function hatchLines(box: Size, { size, angle, coverage, seed }: MarkStyle): VectorNetwork {
  const { reach, place } = turnedGrid(box, size, angle)
  const lines: VectorNetwork[] = []
  for (let row = -reach; row <= reach; row++) {
    let run: { at: Vector; half: number }[] = []
    const finish = () => {
      if (run.length > 2) {
        const half = run.map((point, index) =>
          index === 0 || index === run.length - 1 ? 0 : point.half
        )
        lines.push(
          band(
            run.map(({ at }) => at),
            half
          )
        )
      }
      run = []
    }
    const start = smoothNoise(seed, row * 7.3) * HATCH_STEP * 0.8
    for (let column = -reach + start; column <= reach + HATCH_STEP; column += HATCH_STEP) {
      const drift = smoothNoise(seed + 1, column / 9, row * 1.7) * 0.2
      const at = place(column, row + drift)
      const covered = coverage(at)
      const near = -size * HATCH_STEP * 1.5
      const inside =
        at.x > near && at.y > near && at.x < box.width - near && at.y < box.height - near
      const press = 1 + 0.25 * smoothNoise(seed + 2, column / 4, row * 3.1)
      if (inside && covered > 0.02) run.push({ at, half: (covered * press * size) / 2 })
      else finish()
    }
    finish()
  }
  return joinedShapes(lines)
}

export interface SpeedStyle {
  /** From one line to the next, in pixels, where they are widest. */
  size: number
  /** How much of that a line fills, 0 to 1. */
  weight: number
  /** Where the lines point to, in shares of the box; without it they run side by side. */
  focus?: Vector
  /** The way lines side by side run, clockwise from up. */
  angle: number
  /** How much stays free: round the focus, or at the pointed ends. */
  clear: number
  seed: number
}

const wedge = (tip: Vector, a: Vector, b: Vector): VectorNetwork =>
  smoothPath(
    [tip, a, b].map((at) => ({ ...at, corner: true })),
    true
  )

function focusLines(box: Size, focus: Vector, style: SpeedStyle): VectorNetwork {
  const random = seededRandom(style.seed)
  const middle = { x: focus.x * box.width, y: focus.y * box.height }
  const reach =
    Math.hypot(
      Math.max(middle.x, box.width - middle.x),
      Math.max(middle.y, box.height - middle.y)
    ) * 1.05
  const count = Math.max(8, Math.round((2 * Math.PI * reach) / style.size))
  const free = (style.clear * Math.min(box.width, box.height)) / 2
  const at = (turn: number, distance: number, stretch = 1): Vector => ({
    x: middle.x + Math.cos(turn) * distance * stretch,
    y: middle.y + Math.sin(turn) * distance
  })
  // The free middle is as wide as the picture is, so lines reach in evenly from every side.
  const stretch = Math.min(1.8, Math.max(0.6, box.width / box.height))
  return joinedShapes(
    Array.from({ length: count }, (_, index) => {
      const turn = ((index + (random() - 0.5) * 0.9) / count) * 2 * Math.PI
      const half = (Math.PI / count) * style.weight * (0.35 + 1.3 * random())
      const inner = free * (1 + 0.9 * random() * random() + 0.1 * random())
      return wedge(
        at(turn, inner, stretch),
        at(turn - half, reach * 1.2),
        at(turn + half, reach * 1.2)
      )
    })
  )
}

/** Lines of motion: rays round a point, or streaks side by side. */
export function speedLines(box: Size, style: SpeedStyle): VectorNetwork {
  if (style.focus) return focusLines(box, style.focus, style)
  const random = seededRandom(style.seed)
  const { reach, place } = turnedGrid(box, style.size, style.angle - 90)
  const rows = Array.from({ length: reach * 2 + 1 }, (_, index) => index - reach)
  return joinedShapes(
    rows.map((row) => {
      const middle = row + (random() - 0.5) * 0.8
      const half = (style.weight / 2) * (0.25 + 1.5 * random() * random())
      const tip = reach - 2 * reach * style.clear * (0.4 + 1.2 * random())
      return wedge(place(tip, middle), place(-reach, middle - half), place(-reach, middle + half))
    })
  )
}

export type Side = 'TOP' | 'RIGHT' | 'BOTTOM' | 'LEFT'

export interface TornStyle {
  /** How far the tear strays, in pixels. */
  size: number
  /** The sides of the box that are torn; all of them without it. */
  sides?: readonly Side[]
  /** How far the tear is moved out, for the paper that shows under it. */
  out: number
  seed: number
}

function torn(box: Size, { size, sides, out, seed }: TornStyle): Deformation {
  const [middleX, middleY] = [box.width / 2, box.height / 2]
  const room = size * 2
  const near = (distance: number) => clamped(1 - Math.abs(distance) / room)
  const pull = (at: Vector): Record<Side, number> => ({
    TOP: near(at.y),
    RIGHT: near(box.width - at.x),
    BOTTOM: near(box.height - at.y),
    LEFT: near(at.x)
  })
  const stray = (turn: number, { x, y }: Vector) =>
    smoothNoise(seed + turn, x / (size * 5), y / (size * 5)) * 0.7 +
    smoothNoise(seed + turn + 2, x / (size * 1.4), y / (size * 1.4)) * 0.4 +
    smoothNoise(seed + turn + 4, x / (size * 0.5), y / (size * 0.5)) * 0.18
  return (at) => {
    let outward = { x: at.x - middleX, y: at.y - middleY }
    let share = 1
    if (sides) {
      const pulls = pull(at)
      const chosen = (side: Side) => (sides.includes(side) ? pulls[side] : 0)
      outward = { x: chosen('RIGHT') - chosen('LEFT'), y: chosen('BOTTOM') - chosen('TOP') }
      share = Math.max(chosen('TOP'), chosen('RIGHT'), chosen('BOTTOM'), chosen('LEFT'))
    }
    const length = Math.hypot(outward.x, outward.y) || 1
    // The rim under the tear strays by its own small amount, so it is not the same all along.
    const reach = out * (0.7 + 0.5 * smoothNoise(seed + 9, at.x / (size * 2), at.y / (size * 2)))
    return {
      x: at.x + share * (size * stray(0, at) + (reach * outward.x) / length),
      y: at.y + share * (size * stray(1, at) + (reach * outward.y) / length)
    }
  }
}

/** An outline with its edge torn like paper, `source` in a box that starts at 0, 0. */
export function tornNetwork(source: VectorNetwork, box: Size, style: TornStyle): VectorNetwork {
  const longest = Math.max(1, style.size * 0.45)
  const divided = deformNetwork(source, (at) => at, longest * 32).network
  return deformNetwork(divided, torn(box, style), longest).network
}
