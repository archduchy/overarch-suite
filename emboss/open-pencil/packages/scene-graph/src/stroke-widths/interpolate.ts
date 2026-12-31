import type { StrokeSides } from './points'

/** A width point measured along its run, its sides as the run travels. */
export interface WidthKnot extends StrokeSides {
  at: number
}

/** One side's width somewhere along a run, and how fast it changes there. */
export interface SideWidth {
  width: number
  slope: number
}

/** The widths of a run: anywhere along it, and where a width point bends them. */
export interface RunWidths {
  ascent: (at: number) => SideWidth
  descent: (at: number) => SideWidth
  /** Where along the run the widths have a point, in order. */
  knots: readonly number[]
}

/** Knots closer together than this part of the run are one. */
const SAME_PLACE = 1e-7

function distinctKnots(knots: readonly WidthKnot[], length: number): WidthKnot[] {
  const sorted = knots.toSorted((a, b) => a.at - b.at)
  return sorted.filter((knot, index) => {
    const next = sorted.at(index + 1)
    return !next || next.at - knot.at > length * SAME_PLACE
  })
}

/** Around a closed run the widths go on past its seam, unless points sit on both sides of it. */
function continued(knots: WidthKnot[], length: number): WidthKnot[] {
  const first = knots[0]
  const last = knots[knots.length - 1]
  if (last.at - first.at >= length * (1 - SAME_PLACE)) return knots
  const shift = (knot: WidthKnot, by: number) => ({ ...knot, at: knot.at + by })
  return [
    ...knots.slice(-2).map((knot) => shift(knot, -length)),
    ...knots,
    ...knots.slice(0, 2).map((knot) => shift(knot, length))
  ]
}

/**
 * How fast one side's width changes at each knot, measured from what Figma draws: level at a
 * widest or narrowest point, as steep on both sides of any other, and between the last two points
 * a parabola. No stretch leaves the widths of the two points around it.
 */
function knotSlopes(at: readonly number[], widths: readonly number[]): number[] {
  const rise = at.slice(1).map((end, index) => {
    const span = end - at[index]
    return span > 0 ? (widths[index + 1] - widths[index]) / span : 0
  })
  const slopes = at.map((_, index) => {
    if (index === 0 || index === at.length - 1) return 0
    const before = rise[index - 1]
    const after = rise[index]
    if (before * after <= 0) return 0
    const spanBefore = at[index] - at[index - 1]
    const spanAfter = at[index + 1] - at[index]
    const a = 2 * spanAfter + spanBefore
    const b = spanAfter + 2 * spanBefore
    return (a + b) / (a / before + b / after)
  })
  const endSlope = (chord: number, next: number) => {
    const slope = 2 * chord - next
    return slope * chord > 0 ? slope : 0
  }
  const last = at.length - 1
  if (last === 1) return [rise[0], rise[0]]
  slopes[0] = endSlope(rise[0], slopes[1])
  slopes[last] = endSlope(rise[last - 1], slopes[last - 1])
  return slopes
}

function sideWidths(
  at: readonly number[],
  widths: readonly number[]
): (distance: number) => SideWidth {
  const slopes = at.length > 1 ? knotSlopes(at, widths) : [0]
  const last = at.length - 1
  return (distance) => {
    if (distance <= at[0]) return { width: widths[0], slope: distance < at[0] ? 0 : slopes[0] }
    if (distance >= at[last]) {
      return { width: widths[last], slope: distance > at[last] ? 0 : slopes[last] }
    }
    let low = 0
    let high = last
    while (high - low > 1) {
      const middle = (low + high) >> 1
      if (at[middle] <= distance) low = middle
      else high = middle
    }
    const span = at[high] - at[low]
    const u = (distance - at[low]) / span
    const [w0, w1] = [widths[low], widths[high]]
    const [m0, m1] = [slopes[low] * span, slopes[high] * span]
    // The cubic with these widths and slopes at its ends.
    const a = 2 * (w0 - w1) + m0 + m1
    const b = 3 * (w1 - w0) - 2 * m0 - m1
    return {
      width: Math.max(0, ((a * u + b) * u + m0) * u + w0),
      slope: ((3 * a * u + 2 * b) * u + m0) / span
    }
  }
}

/** The widths along a run with these points; one without points is as wide everywhere. */
export function runWidths(
  points: readonly WidthKnot[],
  length: number,
  closed: boolean,
  plain: StrokeSides
): RunWidths {
  if (points.length === 0) {
    const constant = (width: number) => () => ({ width, slope: 0 })
    return { ascent: constant(plain.ascent), descent: constant(plain.descent), knots: [] }
  }
  const own = distinctKnots(points, length)
  const knots = closed ? continued(own, length) : own
  const at = knots.map((knot) => knot.at)
  return {
    ascent: sideWidths(
      at,
      knots.map((knot) => knot.ascent)
    ),
    descent: sideWidths(
      at,
      knots.map((knot) => knot.descent)
    ),
    knots: own.map((knot) => knot.at)
  }
}

/** The knots that draw all of them within `tolerance`, straight from one to the next. */
export function fewerKnots(knots: readonly WidthKnot[], tolerance: number): WidthKnot[] {
  const kept = new Set([0, knots.length - 1])
  const open: [number, number][] = [[0, knots.length - 1]]
  for (let stretch = open.pop(); stretch; stretch = open.pop()) {
    const [from, to] = stretch
    const [a, b] = [knots[from], knots[to]]
    let furthest = -1
    let most = tolerance
    for (let index = from + 1; index < to; index++) {
      const { at, ascent, descent } = knots[index]
      const part = b.at > a.at ? (at - a.at) / (b.at - a.at) : 0
      const off = Math.max(
        Math.abs(a.ascent + (b.ascent - a.ascent) * part - ascent),
        Math.abs(a.descent + (b.descent - a.descent) * part - descent)
      )
      if (off <= most) continue
      most = off
      furthest = index
    }
    if (furthest === -1) continue
    kept.add(furthest)
    open.push([from, furthest], [furthest, to])
  }
  return knots.filter((_, index) => kept.has(index))
}
