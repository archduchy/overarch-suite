import type { Vector } from '../primitives'
import type { VectorNetwork, VectorSegment } from '../types'

/** A place a drawn path goes through; it turns sharply there when it is a corner. */
export interface PathPoint extends Vector {
  corner?: boolean
}

const STILL: Vector = { x: 0, y: 0 }

/** The longest a handle gets beside its chord, where a path turns back on itself. */
const LONGEST_HANDLE = 0.9

const sub = (a: Vector, b: Vector): Vector => ({ x: a.x - b.x, y: a.y - b.y })

function unit({ x, y }: Vector): Vector {
  const length = Math.hypot(x, y)
  return length > 0 ? { x: x / length, y: y / length } : STILL
}

/** The way a path heads at `at`: that of the circle through it and the points around it. */
function heading(before: Vector, at: Vector, after: Vector): Vector {
  const into = sub(at, before)
  const out = sub(after, at)
  const [first, second] = [Math.hypot(into.x, into.y), Math.hypot(out.x, out.y)]
  const [a, b] = [unit(into), unit(out)]
  const through = unit({ x: a.x * second + b.x * first, y: a.y * second + b.y * first })
  // Straight back along itself: any way across is as good.
  return through === STILL ? { x: -a.y, y: a.x } : through
}

/** `direction` mirrored across the chord, as an arc arrives at the angle it left at. */
function mirrored(direction: Vector, chord: Vector): Vector {
  const along = direction.x * chord.x + direction.y * chord.y
  return { x: 2 * along * chord.x - direction.x, y: 2 * along * chord.y - direction.y }
}

/** How long the handle of an arc is that leaves its chord in `direction`. */
function handleLength(direction: Vector, chord: Vector, length: number): number {
  const cosine = direction.x * chord.x + direction.y * chord.y
  return Math.min(length * LONGEST_HANDLE, (2 * length) / (3 * Math.max(1 + cosine, 1e-6)))
}

function curveBetween(
  from: Vector,
  to: Vector,
  leaving: Vector | null,
  arriving: Vector | null
): Pick<VectorSegment, 'tangentStart' | 'tangentEnd'> {
  const across = sub(to, from)
  const length = Math.hypot(across.x, across.y)
  const chord = unit(across)
  // An end that no point beyond it guides curves as the other end does.
  const leave = leaving ?? (arriving && mirrored(arriving, chord))
  const arrive = arriving ?? (leaving && mirrored(leaving, chord))
  if (!leave || !arrive || length === 0) return { tangentStart: STILL, tangentEnd: STILL }
  const [start, end] = [handleLength(leave, chord, length), handleLength(arrive, chord, length)]
  return {
    tangentStart: { x: leave.x * start, y: leave.y * start },
    tangentEnd: { x: -arrive.x * end, y: -arrive.y * end }
  }
}

const samePlace = (a: Vector, b: Vector) => a.x === b.x && a.y === b.y

/**
 * A path through every one of `points`, as few curves as there are stretches between them. Points
 * on a circle give that circle; two points, and stretches between corners, give straight lines.
 */
export function smoothPath(points: readonly PathPoint[], closed = false): VectorNetwork {
  const places = points.filter(
    (point, index) => index === 0 || !samePlace(point, points[index - 1])
  )
  if (closed && places.length > 2 && samePlace(places[0], places[places.length - 1])) places.pop()
  const count = places.length
  const loops = closed && count > 2
  const headings = places.map((point, index) => {
    if (point.corner || (!loops && (index === 0 || index === count - 1))) return null
    return heading(places[(index + count - 1) % count], point, places[(index + 1) % count])
  })
  const segments = Array.from({ length: loops ? count : count - 1 }, (_, start): VectorSegment => {
    const end = (start + 1) % count
    return {
      start,
      end,
      ...curveBetween(places[start], places[end], headings[start], headings[end])
    }
  })
  return {
    vertices: places.map(({ x, y }) => ({ x, y })),
    segments,
    regions: loops ? [{ windingRule: 'NONZERO', loops: [segments.map((_, index) => index)] }] : []
  }
}
