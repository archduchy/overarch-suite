import type { Color } from '../primitives'
import type { GradientStop } from '../types'

const mix = (a: Color, b: Color, share: number): Color => ({
  r: a.r + (b.r - a.r) * share,
  g: a.g + (b.g - a.g) * share,
  b: a.b + (b.b - a.b) * share,
  a: a.a + (b.a - a.a) * share
})

/** The colour a gradient has at `position`, its stops in order. */
export function gradientColorAt(stops: readonly GradientStop[], position: number): Color {
  const after = stops.findIndex((stop) => stop.position >= position)
  if (after <= 0) return stops[after === 0 ? 0 : stops.length - 1].color
  const [a, b] = [stops[after - 1], stops[after]]
  const span = b.position - a.position
  return span > 0 ? mix(a.color, b.color, (position - a.position) / span) : b.color
}

/** Stops that hold each colour until the next one starts. */
function heldStops(bands: readonly GradientStop[]): GradientStop[] {
  return bands.flatMap(({ color, position }, index) => {
    const start = index === 0 ? 0 : position
    const end = index === bands.length - 1 ? 1 : bands[index + 1].position
    return [
      { color, position: start },
      { color: { ...color }, position: end }
    ]
  })
}

/**
 * A gradient in flat steps with hard edges: that many of even width from its first colour to its
 * last, or with `true` one per stop, each from its own place to the next one's.
 */
export function steppedStops(stops: readonly GradientStop[], steps: number | true): GradientStop[] {
  const ordered = stops.toSorted((a, b) => a.position - b.position)
  if (ordered.length === 0) return []
  if (steps === true) return heldStops(ordered)
  const [first, last] = [ordered[0].position, ordered[ordered.length - 1].position]
  return heldStops(
    Array.from({ length: steps }, (_, index) => ({
      color: gradientColorAt(
        ordered,
        first + (last - first) * (steps > 1 ? index / (steps - 1) : 0.5)
      ),
      position: index / steps
    }))
  )
}

/** How bright a colour looks, 0 to 1. */
export const brightnessOf = ({ r, g, b }: Pick<Color, 'r' | 'g' | 'b'>): number =>
  0.3 * r + 0.59 * g + 0.11 * b

/** Keeps a share that sums of colour weights leave just below a step in that step. */
const ROUNDING = 1e-9

/** A share from 0 to 1 moved to the middle of the one of `steps` equal parts it falls in. */
export function steppedShare(share: number, steps: number | undefined): number {
  if (steps === undefined) return share
  if (steps < 2) return 0.5
  return Math.min(steps - 1, Math.floor(share * steps + ROUNDING)) / (steps - 1)
}

/** Colours spread evenly from the darkest place to the brightest. */
export function evenStops(colors: readonly Color[]): GradientStop[] {
  return colors.map((color, index) => ({
    color,
    position: colors.length > 1 ? index / (colors.length - 1) : 0
  }))
}

/** How finely a gradient is read where its colours change by brightness. */
const GRADIENT_READS = 32

/** `stops` with every colour changed by `change`, read closely enough to follow the changes. */
export function mappedStops(
  stops: readonly GradientStop[],
  change: (color: Color) => Color,
  hard: boolean
): GradientStop[] {
  const ordered = stops.toSorted((a, b) => a.position - b.position)
  if (ordered.length === 0) return []
  const reads = hard ? GRADIENT_READS * 8 : GRADIENT_READS
  const read = Array.from({ length: reads + 1 }, (_, index) => {
    const position = index / reads
    return { position, color: change(gradientColorAt(ordered, position)) }
  })
  const same = (a: Color, b: Color) => a.r === b.r && a.g === b.g && a.b === b.b && a.a === b.a
  if (!hard) return read
  const bands = read.filter(
    ({ color }, index) => index === 0 || !same(color, read[index - 1].color)
  )
  return heldStops(bands)
}
