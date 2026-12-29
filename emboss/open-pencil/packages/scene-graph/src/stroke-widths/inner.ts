import { cubicPoint } from '../cubic'
import type { Vector } from '../primitives'
import { apart, lineBetween, linePart, moved, reversedParts, type OutlinePart } from './contour'
import { cubicVelocity } from './cubic'

/** The lines a curve is searched as for where another crosses it. */
const CHORDS = 16

/** How far past a chord's ends a crossing still counts, for one that falls between two chords. */
const SLACK = 1e-7

/** A path turning back on itself more sharply than this has no inner side to cut to. */
const DOUBLED_BACK = 0.02

/** How far along a side the way it leaves its corner is read. */
const NEAR = 1e-3

/** How much longer than straight the way to where two stretches cross may be. */
const WINDING = 1.2

/** How many times further off two stretches may cross than straight ones of one width do. */
const FURTHER = 1.5

const distance = (a: Vector, b: Vector) => Math.hypot(b.x - a.x, b.y - a.y)

const at = ({ p0, p1, p2, p3 }: OutlinePart, t: number) => cubicPoint(p0, p1, p2, p3, t)

const mix = (a: Vector, b: Vector, t: number): Vector => ({
  x: a.x + (b.x - a.x) * t,
  y: a.y + (b.y - a.y) * t
})

const cross = (a: Vector, b: Vector) => a.x * b.y - a.y * b.x
const minus = (a: Vector, b: Vector): Vector => ({ x: a.x - b.x, y: a.y - b.y })

/** A part in two, cut at `t`. */
function splitPart(part: OutlinePart, t: number): [before: OutlinePart, after: OutlinePart] {
  const { p0, p1, p2, p3, straight } = part
  if (straight) {
    const middle = mix(p0, p3, t)
    return [linePart(p0, middle), linePart(middle, p3)]
  }
  const [a, b, c] = [mix(p0, p1, t), mix(p1, p2, t), mix(p2, p3, t)]
  const [d, e] = [mix(a, b, t), mix(b, c, t)]
  const middle = mix(d, e, t)
  return [
    { p0, p1: a, p2: d, p3: middle, straight },
    { p0: middle, p1: e, p2: c, p3, straight }
  ]
}

/** A straight stretch standing in for a part of an outline between two of its parameters. */
interface Chord {
  a: Vector
  b: Vector
  index: number
  from: number
  to: number
}

function partChords(part: OutlinePart, index: number): Chord[] {
  const count = part.straight ? 1 : CHORDS
  let a = part.p0
  return Array.from({ length: count }, (_, step) => {
    const to = (step + 1) / count
    const b = step === count - 1 ? part.p3 : at(part, to)
    const chord = { a, b, index, from: step / count, to }
    a = b
    return chord
  })
}

/** Where chord `a` crosses chord `b`, as how far along each it is, from 0 to 1. */
function chordCrossing(a: Chord, b: Chord): [along: number, across: number] | null {
  const run = minus(a.b, a.a)
  const other = minus(b.b, b.a)
  const turn = cross(run, other)
  if (turn === 0) return null
  const gap = minus(b.a, a.a)
  const along = cross(gap, other) / turn
  const across = cross(gap, run) / turn
  const within = (t: number) => t >= -SLACK && t <= 1 + SLACK
  return within(along) && within(across) ? [along, across] : null
}

const clamped = (t: number) => Math.min(Math.max(t, 0), 1)

/** The crossing of two parts near `s` on one and `t` on the other, by Newton's method. */
function exactCrossing(a: OutlinePart, b: OutlinePart, s: number, t: number): [number, number] {
  if (a.straight && b.straight) return [clamped(s), clamped(t)]
  let best: [number, number] = [clamped(s), clamped(t)]
  let nearest = Infinity
  for (let round = 0; round < 8; round++) {
    const [u, v] = [clamped(s), clamped(t)]
    const gap = minus(at(b, v), at(a, u))
    const off = Math.hypot(gap.x, gap.y)
    if (!(off < nearest)) break
    nearest = off
    best = [u, v]
    const run = cubicVelocity(a, u)
    const other = cubicVelocity(b, v)
    const turn = cross(run, other)
    if (turn === 0) break
    s = u + cross(gap, other) / turn
    t = v + cross(gap, run) / turn
  }
  return best
}

/** The first place along `parts` that lies on `rail`: which part of each, and where on it. */
function firstCrossing(parts: readonly OutlinePart[], rail: readonly OutlinePart[]) {
  const railChords = rail.flatMap(partChords)
  for (const [index, part] of parts.entries()) {
    for (const chord of partChords(part, index)) {
      let first: { along: number; across: number; on: Chord } | null = null
      for (const on of railChords) {
        const crossing = chordCrossing(chord, on)
        if (!crossing || (first && crossing[0] >= first.along)) continue
        // Both start at the corner, which is no crossing.
        if (index === 0 && on === railChords[0] && crossing[0] < 1e-6) continue
        first = { along: crossing[0], across: crossing[1], on }
      }
      if (!first) continue
      const { along, across, on } = first
      const [s, t] = exactCrossing(
        part,
        rail[on.index],
        chord.from + (chord.to - chord.from) * along,
        on.from + (on.to - on.from) * across
      )
      return { index, s, railIndex: on.index, t }
    }
  }
  return null
}

/**
 * `rail`, stepping out square from its end past all of `parts`, on the side `out` points to: past
 * the end of a short one the band is whole again.
 */
function steppedOut(rail: OutlinePart, parts: readonly OutlinePart[], out: Vector): OutlinePart[] {
  const { p0, p1, p2, p3 } = rail
  const before = [p2, p1, p0].find((point) => apart(p3, point))
  if (!before) return [rail]
  let reach = 1
  for (const part of parts) {
    for (const point of [part.p1, part.p2, part.p3]) reach = Math.max(reach, distance(point, p3))
  }
  const heading = minus(p3, before)
  const across = cross(heading, out) > 0 ? 1 : -1
  const scale = across / distance(p3, before)
  const square = { x: -heading.y * scale, y: heading.x * scale }
  return [rail, linePart(p3, moved(p3, square, 2 * reach))]
}

const walked = (parts: readonly OutlinePart[]) =>
  parts.flatMap(partChords).reduce((sum, { a, b }) => sum + distance(a, b), 0)

/** What one side of a stretch of path is drawn as, from the path to the path. */
export interface SideBand {
  parts: OutlinePart[]
  /** Whether the first part still is the line out from the path where the stretch starts. */
  opens: boolean
  /** Whether the last part still is the line back to the path where the stretch ends. */
  closes: boolean
}

/** How a stretch leaves a corner, on one of its sides. */
export interface SideStart {
  /** The way the path goes, away from the corner. */
  along: Vector
  /** The way across the path to the side. */
  out: Vector
  /** How far the side lies from the path at most. */
  wide: number
}

/** The band between a stretch of path from `from` to `to` and its side `edge`. */
export function sideBand(from: Vector, edge: OutlinePart[], to: Vector): SideBand {
  const out = lineBetween(from, edge[0].p0)
  const back = lineBetween(edge[edge.length - 1].p3, to)
  return { parts: [...out, ...edge, ...back], opens: out.length > 0, closes: back.length > 0 }
}

/**
 * What of a band its stroke's outline runs along: from the path where the corner before it
 * `turnsIn` to this side, and from the start of the side `edge` elsewhere, where a join or a cap
 * leads to it. The same where the band ends.
 */
export function bandParts(
  { parts, opens, closes }: SideBand,
  edge: readonly OutlinePart[],
  turnsIn: boolean,
  endsIn: boolean
): OutlinePart[] {
  const [first, last] = [edge[0], edge[edge.length - 1]]
  return [
    ...(!turnsIn && !opens ? lineBetween(first.p0, parts[0].p0) : []),
    ...parts.slice(!turnsIn && opens ? 1 : 0, !endsIn && closes ? -1 : undefined),
    ...(!endsIn && !closes ? lineBetween(parts[parts.length - 1].p3, last.p3) : [])
  ]
}

/**
 * Cuts the inner side of a stretch where it crosses the stretch on the other side of the corner it
 * starts at. In a sharp corner the end of a wide stroke reaches past that other stretch; where the
 * stroke is as wide there it lies under it, but beside a narrower one it would stick out.
 * `rail` is the other stretch, leading away from the corner.
 */
export function cutAtStart(
  band: SideBand,
  rail: OutlinePart,
  { along, out, wide }: SideStart
): SideBand {
  // The way the other stretch leads off, over about as far as the stroke is wide.
  const chord = distance(at(rail, 1 / CHORDS), rail.p0)
  const near = at(rail, Math.min(1, wide / Math.max(chord, 1e-9)) / CHORDS)
  const heading = minus(rail.straight ? rail.p3 : near, rail.p0)
  const length = Math.hypot(heading.x, heading.y)
  const forward = (heading.x * along.x + heading.y * along.y) / length
  // In a corner of a right angle or more the end lies on this side of the other stretch.
  const turn = Math.abs(cross(heading, along)) / length
  if (!(forward > 1e-6) || turn < DOUBLED_BACK) return band
  // A side that opens from no width may stay on this side of the other stretch all the way.
  const leaves = minus(at(band.parts[0], NEAR), rail.p0)
  if (cross(heading, leaves) * cross(heading, out) <= 0) return band
  const path = steppedOut(rail, band.parts, out)
  const crossing = firstCrossing(band.parts, path)
  if (!crossing) return band
  const { index, s, railIndex, t } = crossing
  const lead = [...path.slice(0, railIndex), splitPart(path[railIndex], t)[0]]
  // Stretches that wind away and meet again somewhere else are no longer this corner.
  const direct = distance(rail.p0, railIndex > 0 ? rail.p3 : lead[0].p3)
  const [kept, rest] = splitPart(band.parts[index], s)
  const passed = walked([...band.parts.slice(0, index), kept])
  if (walked([lead[0]]) > direct * WINDING || passed > (direct + 2 * wide) * WINDING) return band
  if (direct > (FURTHER * wide) / turn || walked(lead.slice(1)) > 2 * wide) return band
  const parts = [...lead, rest, ...band.parts.slice(index + 1)]
  return { parts, opens: false, closes: band.closes && index < band.parts.length - 1 }
}

/** As `cutAtStart`, at the corner the stretch ends at, seen from there. */
export function cutAtEnd(band: SideBand, rail: OutlinePart, end: SideStart): SideBand {
  const turned = { parts: reversedParts(band.parts), opens: band.closes, closes: band.opens }
  const cut = cutAtStart(turned, rail, end)
  return cut === turned
    ? band
    : { parts: reversedParts(cut.parts), opens: cut.closes, closes: cut.opens }
}
