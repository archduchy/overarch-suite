import type { Vector } from '@open-pencil/scene-graph/primitives'

import type { DrawnLines, LineCorner, LineSide, OpenLines } from './state'

/**
 * The two lines a thing is cut out with: one inside of it, one around it. Everything here gives
 * new lines and leaves the old ones as they are, so each change can be taken back.
 */

const NO_LINES: DrawnLines = { inner: [], outer: [] }
const NOTHING = { side: 'inner', lines: NO_LINES, open: [] } as const
const SIDES: readonly LineSide[] = ['inner', 'outer']
/** The least corners a closed line has. */
export const LEAST_CORNERS = 3

type Line = readonly Vector[]

/** Starts with no lines, or goes on with those put away, with the one that was not closed yet. */
export const openLines = ({
  side,
  lines,
  open
}: Pick<OpenLines, 'side' | 'lines' | 'open'> = NOTHING): OpenLines => ({
  side,
  lines,
  open,
  picked: null,
  past: [],
  preview: true
})

/** Whether anything is drawn, a line that is not closed yet included. */
export const hasDrawn = ({ lines, open }: Pick<OpenLines, 'lines' | 'open'>): boolean =>
  open.length > 0 || SIDES.some((side) => lines[side].length > 0)

function changed(work: OpenLines, lines: DrawnLines, picked: LineCorner | null = null): OpenLines {
  return { ...work, lines, picked, open: [], past: [...work.past, work.lines] }
}

function withLine({ lines }: OpenLines, { side, line }: LineCorner, now: Line | null): DrawnLines {
  const next = lines[side].flatMap((old, i) => {
    if (i !== line) return [old]
    return now ? [now] : []
  })
  return { ...lines, [side]: next }
}

/** Adds a closed line. After the first one inside, the one around it is what comes next. */
export function addLine(work: OpenLines, line: Line): OpenLines {
  const { side, lines } = work
  if (line.length < LEAST_CORNERS) return { ...work, open: [] }
  const next = changed(work, { ...lines, [side]: [...lines[side], line] })
  return { ...next, side: lines.outer.length === 0 ? 'outer' : side }
}

export const addCorner = (work: OpenLines, corner: Vector): OpenLines => ({
  ...work,
  open: [...work.open, corner],
  picked: null
})

export const closeLine = (work: OpenLines): OpenLines =>
  work.open.length > 0 ? addLine(work, work.open) : work

/** Moves a corner. Only the first move of a drag is one to take back. */
export function moveCorner(
  work: OpenLines,
  corner: LineCorner,
  to: Vector,
  { first = true }: { first?: boolean } = {}
): OpenLines {
  const line = work.lines[corner.side][corner.line]
  const lines = withLine(work, corner, line.with(corner.corner, to))
  return first ? changed(work, lines, corner) : { ...work, lines, picked: corner }
}

/** Moves the picked corner by so many pixels, for the arrow keys. */
export function nudgePicked(work: OpenLines, dx: number, dy: number): OpenLines {
  const { picked, lines } = work
  if (!picked) return work
  const { x, y } = lines[picked.side][picked.line][picked.corner]
  return moveCorner(work, picked, { x: x + dx, y: y + dy })
}

/** A new corner on a line, behind the one that `after` names. */
export function insertCorner(work: OpenLines, after: LineCorner, at: Vector): OpenLines {
  const line = work.lines[after.side][after.line]
  const corner = { ...after, corner: after.corner + 1 }
  return changed(work, withLine(work, after, line.toSpliced(corner.corner, 0, at)), corner)
}

/** Takes away the picked corner; a line with too few left goes with it. */
export function removePicked(work: OpenLines): OpenLines {
  const { picked, lines } = work
  if (!picked) return work
  const line = lines[picked.side][picked.line].toSpliced(picked.corner, 1)
  return changed(work, withLine(work, picked, line.length < LEAST_CORNERS ? null : line))
}

/** Takes back the last corner or change; null when there is none. */
export function takeBack(work: OpenLines): OpenLines | null {
  if (work.open.length > 0) return { ...work, open: work.open.slice(0, -1) }
  const lines = work.past.at(-1)
  return lines ? { ...work, lines, picked: null, past: work.past.slice(0, -1) } : null
}

export const startOver = (work: OpenLines): OpenLines =>
  hasDrawn(work) ? { ...changed(work, NO_LINES), side: 'inner' } : work

const apart = (a: Vector, b: Vector) => Math.hypot(a.x - b.x, a.y - b.y)

/** The corner `gapOf` gives the least for, within `reach`; of two alike the first one. */
function nearestOf(
  lines: DrawnLines,
  sides: readonly LineSide[],
  reach: number,
  gapOf: (corners: Line, corner: number) => number
): LineCorner | null {
  let best: LineCorner | null = null
  let nearest = reach
  for (const side of sides) {
    for (const [line, corners] of lines[side].entries()) {
      for (const corner of corners.keys()) {
        const gap = gapOf(corners, corner)
        if (best ? gap >= nearest : gap > nearest) continue
        nearest = gap
        best = { side, line, corner }
      }
    }
  }
  return best
}

/** The nearest corner within `reach`; of two as near, the one of the line being drawn. */
export function cornerAt({ side, lines }: OpenLines, at: Vector, reach: number): LineCorner | null {
  const sides = [side, ...SIDES.filter((other) => other !== side)]
  return nearestOf(lines, sides, reach, (corners, corner) => apart(corners[corner], at))
}

function distanceToSide(at: Vector, a: Vector, b: Vector): number {
  const [dx, dy] = [b.x - a.x, b.y - a.y]
  const length = dx * dx + dy * dy
  const share = length > 0 ? ((at.x - a.x) * dx + (at.y - a.y) * dy) / length : 0
  const t = Math.min(1, Math.max(0, share))
  return apart(at, { x: a.x + dx * t, y: a.y + dy * t })
}

/** The corner before the stretch of a line that runs past `at` within `reach`. */
export function stretchAt({ lines }: OpenLines, at: Vector, reach: number): LineCorner | null {
  return nearestOf(lines, SIDES, reach, (corners, corner) =>
    distanceToSide(at, corners[corner], corners[(corner + 1) % corners.length])
  )
}

/** The same line with fewer corners, none of them further than `gap` off. */
export function simplified(points: Line, gap: number): Vector[] {
  const kept = new Set([0, points.length - 1])
  const open: [number, number][] = [[0, points.length - 1]]
  for (let part = open.pop(); part; part = open.pop()) {
    const [from, to] = part
    let farthest = gap
    let split = -1
    for (let i = from + 1; i < to; i++) {
      const off = distanceToSide(points[i], points[from], points[to])
      if (off <= farthest) continue
      farthest = off
      split = i
    }
    if (split === -1) continue
    kept.add(split)
    open.push([from, split], [split, to])
  }
  return points.filter((_, i) => kept.has(i))
}

/** Whether `at` lies inside, where lines inside of others leave holes. */
function isInside(at: Vector, lines: readonly Line[]): boolean {
  let inside = false
  for (const line of lines) {
    for (let i = 0, last = line.length - 1; i < line.length; last = i++) {
      const [a, b] = [line[i], line[last]]
      if (a.y > at.y === b.y > at.y) continue
      if (at.x < ((b.x - a.x) * (at.y - a.y)) / (b.y - a.y) + a.x) inside = !inside
    }
  }
  return inside
}

const turn = (a: Vector, b: Vector, c: Vector) =>
  Math.sign((b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x))

const sidesOf = (line: Line): [Vector, Vector][] =>
  line.map((from, i) => [from, line[(i + 1) % line.length]])

function cross(one: Line, other: Line): boolean {
  const others = sidesOf(other)
  return sidesOf(one).some(([a, b]) =>
    others.some(([c, d]) => turn(a, b, c) * turn(a, b, d) < 0 && turn(c, d, a) * turn(c, d, b) < 0)
  )
}

/** What is still missing before the lines can cut anything out; null when nothing is. */
export function linesProblem({ inner, outer }: DrawnLines): 'inner' | 'outer' | 'order' | null {
  if (inner.length === 0) return 'inner'
  if (outer.length === 0) return 'outer'
  const within = inner.every((line) => line.every((corner) => isInside(corner, outer)))
  const apartFromOuter = inner.every((line) => !outer.some((other) => cross(line, other)))
  return within && apartFromOuter ? null : 'order'
}
