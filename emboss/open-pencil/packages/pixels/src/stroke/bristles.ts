import type { Paint, RGBColor } from '../blend/paint'
import type { TileEdit } from '../edit'
import type { Mask } from '../mask/mask'
import type { TileGrid } from '../tiles'
import type { Brush, PenPoint } from './brush'
import { ShadedPile } from './shaded-pile'

/** The hairs of a brush, which each leave a line of their own. */
export interface Bristles {
  /** How many hairs lie side by side. */
  count: number
  /** The paint across the brush, from its left side to its right one along the stroke. */
  colors: readonly RGBColor[]
  /** How soon the paint runs out, 0 never to 1 early: hairs skip and leave the paper bare. */
  dry: number
  /** The turn the brush is held at, clockwise in degrees; without it the brush turns along. */
  held?: number
  /** Numbers from 0 to 1, the same ones for the same stroke. */
  random: () => number
}

/** A point of a stroke with hairs, which also knows how the hand moved there. */
export interface HandPoint extends PenPoint {
  /** From 0, slow, to 1, so quick that the hairs skip over the paper. */
  speed?: number
  /** The turn the brush is held at here, in place of the brush's own `held`. */
  held?: number
}

interface Place {
  x: number
  y: number
  pressure: number
  speed: number
  held: number | undefined
  /** The way the stroke goes here. */
  turn: number
  /** How far along the stroke, in pixels. */
  along: number
}

interface Hair {
  /** Its place across the brush, -1 to 1, and along it. */
  across: number
  ahead: number
  radius: number
  strength: number
  /** How soon this hair is empty, beside the others. */
  thirst: number
  /** Where on the stroke it touches down and lifts, in pixels from the ends. */
  start: number
  end: number
  shade: number
  noise: number
}

/** How many shades a stroke's colours are divided into. */
const SHADES = 12
const NOISE = 2048
/** How long a skip of a dry hair is, in brush sizes. */
const SKIP = 0.35
/** How much paint a hair seems to lack when the hand is at its quickest. */
const QUICK = 0.7

const between = (from: number, to: number, share: number) => from + (to - from) * share
const clamped = (value: number) => Math.min(1, Math.max(0, value))

/** The stroke at every pixel of its way. */
function placesOf(points: readonly HandPoint[], size: number): Place[] {
  const places: Place[] = []
  let along = 0
  for (const [index, to] of points.entries()) {
    const from = points[Math.max(0, index - 1)]
    const [dx, dy] = [to.x - from.x, to.y - from.y]
    const length = Math.hypot(dx, dy)
    if (length === 0) continue
    const steps = Math.ceil(length)
    for (let step = places.length === 0 ? 0 : 1; step <= steps; step++) {
      const share = step / steps
      places.push({
        x: from.x + dx * share,
        y: from.y + dy * share,
        pressure: between(from.pressure ?? 1, to.pressure ?? 1, share),
        speed: between(from.speed ?? 0, to.speed ?? 0, share),
        held:
          from.held === undefined || to.held === undefined
            ? undefined
            : between(from.held, to.held, share),
        turn: Math.atan2(dy, dx),
        along: along + length * share
      })
    }
    along += length
  }
  return turnedSmoothly(places, Math.max(2, Math.round(size / 4)))
}

/** A brush does not turn at once in a corner, but over `reach` pixels to each side of it. */
function turnedSmoothly(places: readonly Place[], reach: number): Place[] {
  const sums = [{ x: 0, y: 0 }]
  for (const { turn } of places) {
    const last = sums[sums.length - 1]
    sums.push({ x: last.x + Math.cos(turn), y: last.y + Math.sin(turn) })
  }
  return places.map((place, index) => {
    const from = sums[Math.max(0, index - reach)]
    const to = sums[Math.min(places.length, index + reach + 1)]
    const [x, y] = [to.x - from.x, to.y - from.y]
    return Math.hypot(x, y) < 1e-6 ? place : { ...place, turn: Math.atan2(y, x) }
  })
}

function hairsOf({ count, random }: Bristles, size: number): Hair[] {
  const between = size / count
  return Array.from({ length: count }, (_, index): Hair => {
    const across = count === 1 ? 0 : ((index + 0.5 + (random() - 0.5) * 0.9) / count) * 2 - 1
    // A colour change across the brush is ragged, since hairs carry paint to their neighbours.
    const shade = clamped((across + 1) / 2 + (random() - 0.5) * 0.22)
    return {
      across,
      ahead: (random() - 0.5) * 0.3 * Math.sqrt(Math.max(0, 1 - across * across)),
      radius: Math.max(0.6, between * (0.45 + 0.55 * random())),
      strength: 0.72 + 0.28 * random(),
      thirst: 0.55 + 0.9 * random(),
      start: random() * random() * size * 0.3,
      end: random() * size * 0.45,
      shade: Math.min(SHADES - 1, Math.floor(shade * SHADES)),
      noise: Math.floor(random() * NOISE)
    }
  })
}

/** The colour at a share of the way through `colors`. */
function colorAt(colors: readonly RGBColor[], share: number): RGBColor {
  const at = share * (colors.length - 1)
  const [from, to] = [colors[Math.floor(at)], colors[Math.ceil(at)]]
  const part = at - Math.floor(at)
  return [
    from[0] + (to[0] - from[0]) * part,
    from[1] + (to[1] - from[1]) * part,
    from[2] + (to[2] - from[2]) * part
  ]
}

/** The paints of a stroke's shades: its colours, or for one colour, a little lighter and darker. */
function paintsOf(brush: Paint, { colors, random }: Bristles): Paint[] {
  return Array.from({ length: SHADES }, (_, index) => {
    const [r, g, b] = colorAt(colors, index / (SHADES - 1))
    const lift = (random() - 0.5) * 0.16
    const lit = (channel: number) => channel + (lift > 0 ? 255 - channel : channel) * lift
    return { ...brush, color: [lit(r), lit(g), lit(b)] as const }
  })
}

/** One stroke of a brush with hairs. */
export function bristleStroke(
  grid: TileGrid,
  brush: Brush,
  bristles: Bristles,
  points: readonly HandPoint[],
  selection: Mask | null = null
): TileEdit {
  const { random, dry } = bristles
  const pile = new ShadedPile(grid.width, grid.height, selection)
  const places = placesOf(points, brush.size)
  const length = places.at(-1)?.along ?? 0
  const hairs = hairsOf(bristles, brush.size)
  const table = Float32Array.from({ length: NOISE + 1 }, random)
  const noiseAt = (at: number) => {
    const whole = Math.floor(at)
    const share = at - whole
    const eased = share * share * (3 - 2 * share)
    const index = ((whole % NOISE) + NOISE) % NOISE
    return table[index] + (table[index + 1] - table[index]) * eased
  }
  const skip = Math.max(4, brush.size * SKIP)
  for (const hair of hairs) {
    for (const place of places) {
      const { pressure, along, speed, held = bristles.held } = place
      if (along < hair.start || along > length - hair.end) continue
      // Outer hairs only touch the paper when the brush is pressed onto it.
      const touching = clamped((pressure * 1.25 - Math.abs(hair.across) + 0.1) * 5)
      if (touching === 0) continue
      const spent = dry * (0.25 + 1.15 * (along / length)) + speed * QUICK
      const used = spent * hair.thirst + dry * (1 - pressure) * 0.4
      const bare = (used - 0.35) * 1.5
      const cover = clamped((noiseAt(hair.noise + along / skip) - bare) * 4)
      if (cover === 0) continue
      const half = (brush.size / 2) * (brush.pressureSize ? 0.3 + 0.7 * pressure : 1)
      const turn = held === undefined ? place.turn + Math.PI / 2 : (held * Math.PI) / 180
      const [cos, sin] = [Math.cos(turn), Math.sin(turn)]
      const [across, ahead] = [hair.across * half, hair.ahead * half * (brush.roundness ?? 1)]
      const radius = hair.radius * (0.6 + 0.4 * touching)
      pile.stamp(
        {
          x: place.x + across * cos + ahead * sin,
          y: place.y + across * sin - ahead * cos,
          reach: radius + 0.5,
          flow: cover * touching * hair.strength * brush.flow * (1 - 0.3 * speed),
          most: 1,
          shade: hair.shade
        },
        (dx, dy) => clamped(radius + 0.5 - Math.hypot(dx, dy))
      )
    }
  }
  return pile.paint(grid, paintsOf(brush, bristles))
}
