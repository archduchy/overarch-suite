import type { Fill, GradientStop, GradientTransform } from '@open-pencil/scene-graph'
import {
  ellipticalGradientTransform,
  gradientPoint,
  linearGradientTransform
} from '@open-pencil/scene-graph/gradient'
import type { RobloxLookValue } from '@open-pencil/scene-graph/plugin-data'
import type { Color, Vector } from '@open-pencil/scene-graph/primitives'

import { ROBLOX_ENUMS } from '#core/io/formats/roblox/file/enums'
import {
  float,
  token,
  type RobloxProperties,
  type SequenceStop
} from '#core/io/formats/roblox/file/values'

export const WHITE = { r: 1, g: 1, b: 1 }
/** The most stops a Roblox gradient is given; its sequences hold no more than twenty. */
const MOST_STOPS = 10
const NEAR = 0.001
const STOP_NUMBERS = 5

interface Size {
  width: number
  height: number
}

function mixed(a: GradientStop, b: GradientStop, at: number): Color {
  const share = b.position > a.position ? (at - a.position) / (b.position - a.position) : 0
  const between = (from: number, to: number) => from + (to - from) * share
  return {
    r: between(a.color.r, b.color.r),
    g: between(a.color.g, b.color.g),
    b: between(a.color.b, b.color.b),
    a: between(a.color.a, b.color.a)
  }
}

function colorAt(stops: readonly GradientStop[], at: number): Color {
  const after = stops.findIndex((stop) => stop.position >= at)
  if (after === -1) return stops[stops.length - 1].color
  if (after === 0) return stops[0].color
  return mixed(stops[after - 1], stops[after], at)
}

/**
 * The stops from `from` to `to` along the gradient as a Roblox sequence, which has to have one at
 * each end. Two at one place, a hard edge, stand a hair apart.
 */
export function sequenceStops(
  stops: readonly GradientStop[],
  from: number,
  to: number
): SequenceStop<Color>[] | null {
  const sorted = stops.toSorted((a, b) => a.position - b.position)
  const span = to - from
  if (Math.abs(span) < NEAR || sorted.length === 0) return null
  const inner = sorted
    .map((stop) => ({ at: (stop.position - from) / span, value: stop.color }))
    .filter(({ at }) => at > NEAR && at < 1 - NEAR)
  if (span < 0) inner.reverse()
  let last = 0
  const result = [{ at: 0, value: colorAt(sorted, from) }]
  for (const { at, value } of inner) {
    last = Math.max(at, last + NEAR)
    if (last < 1) result.push({ at: last, value })
  }
  result.push({ at: 1, value: colorAt(sorted, to) })
  return result.length <= MOST_STOPS ? result : null
}

/** Half the way a gradient turned by `degrees` runs in a box, from corner to corner. */
function reach({ width, height }: Size, direction: Vector): number {
  return (Math.abs(width * direction.x) + Math.abs(height * direction.y)) / 2
}

/** Half the way Roblox runs such a gradient by itself: from side to side through the middle. */
function ownReach({ width, height }: Size, { x, y }: Vector): number {
  return Math.min(width / 2 / Math.abs(x), height / 2 / Math.abs(y))
}

export function directionOf(degrees: number): Vector {
  const angle = (degrees * Math.PI) / 180
  return { x: Math.cos(angle), y: Math.sin(angle) }
}

/**
 * The transform of Roblox's linear gradient at `degrees`, moved by shares of the box. It ends
 * where its line meets the box's sides, times its scale.
 */
export function turnedGradient(
  size: Size,
  degrees: number,
  moved: Vector,
  scale: number
): GradientTransform {
  const direction = directionOf(degrees)
  const half = ownReach(size, direction) * scale
  const at = (sign: number): Vector => ({
    x: 0.5 + moved.x + (sign * direction.x * half) / size.width,
    y: 0.5 + moved.y + (sign * direction.y * half) / size.height
  })
  return linearGradientTransform(at(-1), at(1), size.width, size.height)
}

/** The transform of a gradient from the middle of a box to its sides, times its scale. */
export function middleGradient(moved: Vector, scale: number): GradientTransform {
  const center = { x: 0.5 + moved.x, y: 0.5 + moved.y }
  return ellipticalGradientTransform(
    center,
    { x: center.x + scale / 2, y: center.y },
    { x: center.x, y: center.y + scale / 2 }
  )
}

/** Half the way of a gradient in `direction` from side to side, and to the furthest corners. */
export const gradientReach = (size: Size, direction: Vector) => ({
  side: ownReach(size, direction),
  corner: reach(size, direction)
})

export interface LookGradient {
  shape: 'linear' | 'elliptical'
  rotation: number
  /** How many times further it runs than from side to side. */
  scale: number
  /** Each stop's place, colour, and opacity, five numbers in a row. */
  stops: number[]
}

const rounded = (value: number) => Number(value.toFixed(4))

function gradientLook(
  shape: LookGradient['shape'],
  { rotation, scale }: Pick<LookGradient, 'rotation' | 'scale'>,
  stops: ReturnType<typeof sequenceStops>,
  opacity: number
): LookGradient | null {
  if (!stops) return null
  return {
    shape,
    rotation: rounded(rotation),
    scale: rounded(scale),
    stops: stops.flatMap(({ at, value: { r, g, b, a } }) => [at, r, g, b, a * opacity].map(rounded))
  }
}

/** A gradient paint as Roblox can draw it in a box of this size; null where it cannot. */
export function lookGradient(paint: Fill, size: Size): LookGradient | null {
  const { gradientTransform: transform, gradientStops } = paint
  if (!transform || !gradientStops || size.width <= 0 || size.height <= 0) return null
  const point = (x: number, y: number): Vector => {
    const { x: across, y: down } = gradientPoint(transform, { x, y })
    return { x: across * size.width, y: down * size.height }
  }
  if (paint.type === 'GRADIENT_RADIAL') {
    const [center, right, bottom] = [point(0.5, 0.5), point(1, 0.5), point(0.5, 1)]
    const fills =
      Math.abs(center.x - size.width / 2) < size.width * NEAR &&
      Math.abs(center.y - size.height / 2) < size.height * NEAR &&
      Math.abs(right.x - size.width) < size.width * NEAR &&
      Math.abs(bottom.y - size.height) < size.height * NEAR
    return fills
      ? gradientLook(
          'elliptical',
          { rotation: 0, scale: 1 },
          sequenceStops(gradientStops, 0, 1),
          paint.opacity
        )
      : null
  }
  if (paint.type !== 'GRADIENT_LINEAR') return null
  const [start, end, origin, across] = [point(0, 0.5), point(1, 0.5), point(0, 0), point(0, 1)]
  const line = { x: end.x - start.x, y: end.y - start.y }
  const band = { x: across.x - origin.x, y: across.y - origin.y }
  const length = Math.hypot(line.x, line.y)
  const slant = Math.abs(line.x * band.x + line.y * band.y)
  if (length < NEAR || slant > NEAR * length * Math.hypot(band.x, band.y)) return null
  const direction = { x: line.x / length, y: line.y / length }
  // How far along the design's own line the middle of the box lies, and Roblox's two ends.
  const middle =
    (size.width / 2 - start.x) * direction.x + (size.height / 2 - start.y) * direction.y
  const own = ownReach(size, direction)
  const sideToSide = gradientStops.every(
    ({ position }) => Math.abs(position * length - middle) <= own + NEAR * length
  )
  const half = sideToSide ? own : reach(size, direction)
  return gradientLook(
    'linear',
    {
      rotation: (Math.atan2(direction.y, direction.x) * 180) / Math.PI,
      scale: half / own
    },
    sequenceStops(gradientStops, (middle - half) / length, (middle + half) / length),
    paint.opacity
  )
}

/** A gradient as the properties of a `UIGradient` that is new. */
export function gradientProperties(gradient: LookGradient): RobloxProperties {
  const stops = stopsIn(gradient)
  const { Linear, Elliptical } = ROBLOX_ENUMS.GradientType
  return {
    Color: {
      type: 'ColorSequence',
      value: stops.map(({ position, color: { r, g, b } }) => ({ at: position, value: { r, g, b } }))
    },
    Transparency: {
      type: 'NumberSequence',
      value: stops.map(({ position, color: { a } }) => ({ at: position, value: 1 - a }))
    },
    Rotation: float(gradient.rotation),
    ...(gradient.scale !== 1 && { Scale: float(gradient.scale) }),
    Type: token(gradient.shape === 'linear' ? Linear : Elliptical)
  }
}

export const gradientValue = (gradient: LookGradient | null): RobloxLookValue =>
  gradient && [gradient.shape, gradient.rotation, gradient.scale, gradient.stops]

/** A gradient as a layer's look keeps it, read back. */
export function gradientFrom(value: RobloxLookValue): LookGradient | null {
  if (!Array.isArray(value)) return null
  const [shape, rotation, scale, stops] = value
  if (typeof rotation !== 'number' || typeof scale !== 'number' || !Array.isArray(stops))
    return null
  return {
    shape: shape === 'elliptical' ? 'elliptical' : 'linear',
    rotation,
    scale,
    stops: stops.filter((each) => typeof each === 'number')
  }
}

/** The stops of a look's gradient, one by one. */
export function stopsIn({ stops }: Pick<LookGradient, 'stops'>): GradientStop[] {
  const result: GradientStop[] = []
  for (let at = 0; at + STOP_NUMBERS <= stops.length; at += STOP_NUMBERS) {
    const [position, r, g, b, a] = stops.slice(at, at + STOP_NUMBERS)
    const color: Color = { r, g, b, a }
    result.push({ position, color })
  }
  return result
}
