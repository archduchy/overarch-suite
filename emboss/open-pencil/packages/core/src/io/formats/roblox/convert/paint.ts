import type { Fill, GradientStop, SceneNode, Stroke } from '@open-pencil/scene-graph'
import { compositeOver } from '@open-pencil/scene-graph/color'
import { nodeCornerRadii } from '@open-pencil/scene-graph/corners'
import { drawsStrokeSides } from '@open-pencil/scene-graph/geometry'
import { gradientPoint } from '@open-pencil/scene-graph/gradient'
import { paintShows } from '@open-pencil/scene-graph/paints'
import type { Color, Vector } from '@open-pencil/scene-graph/primitives'
import { showsVaryingStroke } from '@open-pencil/scene-graph/stroke-widths'

import { ROBLOX_ENUMS } from '#core/io/formats/roblox/file/enums'
import {
  bool,
  color,
  float,
  item,
  share,
  token,
  vector,
  type RobloxItem,
  type RobloxProperties,
  type SequenceStop
} from '#core/io/formats/roblox/file/values'

/** The most stops a Roblox gradient is given; its sequences hold no more than twenty. */
const MOST_STOPS = 10
const NEAR = 0.001
const WHITE = { r: 1, g: 1, b: 1 }

/** How a layer's fills look in Roblox: a background, and a gradient over it. */
export interface NativeFill {
  properties: RobloxProperties
  modifiers: RobloxItem[]
}

export const NO_FILL: NativeFill = {
  properties: { BackgroundTransparency: float(1) },
  modifiers: []
}

export function shownPaints<T extends Fill>(paints: readonly T[]): T[] {
  return paints.filter(paintShows)
}

export function blends(paint: Pick<Fill, 'blendMode'>): boolean {
  return (
    paint.blendMode !== undefined &&
    paint.blendMode !== 'NORMAL' &&
    paint.blendMode !== 'PASS_THROUGH'
  )
}

const alphaOf = (paint: Fill) => paint.opacity * paint.color.a

/** Solid fills over each other as the one colour they show; null when they make no single one. */
export function flatColor(paints: readonly Fill[]): Color | null {
  let result: Color | null = null
  for (const paint of paints) {
    if (paint.type !== 'SOLID') return null
    const next: Color = { ...paint.color, a: alphaOf(paint) }
    if (result && next.a < 1) {
      // Two see-through colours over each other are left to a picture.
      if (result.a < 1) return null
      result = compositeOver(next, result)
    } else result = next
  }
  return result
}

function solidFill(paint: Color, opacity: number): NativeFill {
  return {
    properties: {
      BackgroundColor3: color(paint),
      BackgroundTransparency: float(1 - paint.a * opacity)
    },
    modifiers: []
  }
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
function sequenceStops(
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

function gradientFill(
  stops: SequenceStop<Color>[],
  opacity: number,
  shape: RobloxProperties
): NativeFill {
  return {
    // The gradient multiplies the background's colour, so that is white.
    properties: { BackgroundColor3: color(WHITE), BackgroundTransparency: float(0) },
    modifiers: [
      item('UIGradient', {
        Color: { type: 'ColorSequence', value: stops },
        Transparency: {
          type: 'NumberSequence',
          value: stops.map(({ at, value }) => ({ at, value: 1 - value.a * opacity }))
        },
        ...shape
      })
    ]
  }
}

const near = (a: number, b: number) => Math.abs(a - b) < NEAR

/** A linear gradient that runs along the layer's sides; Roblox stretches any other differently. */
function linearFill(paint: Fill, opacity: number): NativeFill | null {
  if (!paint.gradientTransform || !paint.gradientStops) return null
  const point = (x: number, y: number) =>
    gradientPoint(paint.gradientTransform ?? IDENTITY, { x, y })
  const start = point(0, 0.5)
  const end = point(1, 0.5)
  // The bands run across the line, so along a side when the second axis is square to it.
  const across = point(0, 1)
  const origin = point(0, 0)
  const run = (axis: keyof Vector, other: keyof Vector, quarter: number) => {
    if (!near(start[other], end[other]) || !near(across[axis], origin[axis])) return null
    const length = end[axis] - start[axis]
    if (Math.abs(length) < NEAR) return null
    // Where the layer's two sides fall along the gradient.
    const near0 = (0 - start[axis]) / length
    const near1 = (1 - start[axis]) / length
    const forward = length > 0
    const stops = sequenceStops(
      paint.gradientStops ?? [],
      forward ? near0 : near1,
      forward ? near1 : near0
    )
    return (
      stops &&
      gradientFill(stops, opacity * paint.opacity, {
        Rotation: float(quarter + (forward ? 0 : 180)),
        Type: token(ROBLOX_ENUMS.GradientType.Linear)
      })
    )
  }
  return run('x', 'y', 0) ?? run('y', 'x', 90)
}

const IDENTITY = { m00: 1, m01: 0, m02: 0, m10: 0, m11: 1, m12: 0 }

/** A radial gradient from the layer's middle to its sides, which is Roblox's elliptical one. */
function radialFill(paint: Fill, opacity: number): NativeFill | null {
  const transform = paint.gradientTransform ?? IDENTITY
  const centered = Object.entries(IDENTITY).every(([key, value]) =>
    near(transform[key as keyof typeof IDENTITY], value)
  )
  const stops = centered ? sequenceStops(paint.gradientStops ?? [], 0, 1) : null
  return (
    stops &&
    gradientFill(stops, opacity * paint.opacity, {
      Type: token(ROBLOX_ENUMS.GradientType.Elliptical)
    })
  )
}

/** A layer's fills as Roblox can draw them, or null when they have to be a picture. */
export function nativeFill(node: Pick<SceneNode, 'fills'>, opacity: number): NativeFill | null {
  const paints = shownPaints(node.fills)
  if (paints.length === 0) return NO_FILL
  if (paints.some(blends)) return null
  const flat = flatColor(paints)
  if (flat) return solidFill(flat, opacity)
  if (paints.length > 1) return null
  if (paints[0].type === 'GRADIENT_LINEAR') return linearFill(paints[0], opacity)
  if (paints[0].type === 'GRADIENT_RADIAL') return radialFill(paints[0], opacity)
  return null
}

const CORNER_PROPERTIES = [
  'TopLeftRadius',
  'TopRightRadius',
  'BottomRightRadius',
  'BottomLeftRadius'
] as const

/** The roundest a Roblox corner gets, as a share of the shorter side. */
const ROUNDEST = 0.5

/** Whether a layer's corners are ones Roblox has: a lone one may be rounder than it can be there. */
export function hasNativeCorners(node: SceneNode): boolean {
  if (node.type === 'ELLIPSE') return true
  const roundest = Math.min(node.width, node.height) * (ROUNDEST + NEAR)
  return nodeCornerRadii(node).every((radius) => radius <= roundest)
}

/** A layer's rounded corners, as shares of its shorter side so they grow with it. */
export function nativeCorners(node: SceneNode): RobloxItem[] {
  const shorter = Math.min(node.width, node.height)
  if (shorter <= 0) return []
  if (node.type === 'ELLIPSE') return [item('UICorner', { CornerRadius: share(ROUNDEST) })]
  const radii = nodeCornerRadii(node).map((radius) => Math.min(ROUNDEST, radius / shorter))
  if (radii.every((radius) => radius < NEAR)) return []
  if (radii.every((radius) => near(radius, radii[0])))
    return [item('UICorner', { CornerRadius: share(radii[0]) })]
  return [
    item(
      'UICorner',
      Object.fromEntries(CORNER_PROPERTIES.map((name, index) => [name, share(radii[index])]))
    )
  ]
}

const STROKE_POSITIONS = {
  INSIDE: ROBLOX_ENUMS.BorderStrokePosition.Inner,
  CENTER: ROBLOX_ENUMS.BorderStrokePosition.Center,
  OUTSIDE: ROBLOX_ENUMS.BorderStrokePosition.Outer
} as const
const STROKE_JOINS = {
  MITER: ROBLOX_ENUMS.LineJoinMode.Miter,
  BEVEL: ROBLOX_ENUMS.LineJoinMode.Bevel,
  ROUND: ROBLOX_ENUMS.LineJoinMode.Round
} as const

/** The one plain stroke all of a layer's strokes make: none, one, or null for no plain one. */
export function plainStroke(node: SceneNode): Stroke | null | 'none' {
  const strokes = shownPaints(node.strokes).filter((stroke) => stroke.weight > 0)
  if (strokes.length === 0) return 'none'
  const [stroke] = strokes
  const plain =
    strokes.length === 1 &&
    stroke.type === 'SOLID' &&
    !blends(stroke) &&
    !(stroke.dashPattern?.some((dash) => dash > 0) ?? false) &&
    !drawsStrokeSides(node) &&
    !showsVaryingStroke(node)
  return plain ? stroke : null
}

/** A plain stroke as Roblox draws one round a box, its width growing with the box. */
export function nativeStroke(node: SceneNode, stroke: Stroke, opacity: number): RobloxItem {
  const shorter = Math.max(NEAR, Math.min(node.width, node.height))
  return item('UIStroke', {
    ApplyStrokeMode: token(ROBLOX_ENUMS.ApplyStrokeMode.Border),
    BorderStrokePosition: token(STROKE_POSITIONS[stroke.align]),
    Color: color(stroke.color),
    LineJoinMode: token(STROKE_JOINS[stroke.join ?? 'MITER']),
    StrokeSizingMode: token(ROBLOX_ENUMS.StrokeSizingMode.ScaledSize),
    Thickness: float(stroke.weight / shorter),
    Transparency: float(1 - alphaOf(stroke) * opacity)
  })
}

/** Shadows Roblox can cast from a box: plain ones without spread, whose meaning differs. */
export function nativeShadows(node: SceneNode, opacity: number): RobloxItem[] | null {
  const shadows = node.effects.filter((effect) => effect.visible)
  if (shadows.length === 0) return []
  const shorter = Math.max(NEAR, Math.min(node.width, node.height))
  const plain = shadows.every(
    (effect) =>
      (effect.type === 'DROP_SHADOW' || effect.type === 'INNER_SHADOW') &&
      !effect.spread &&
      !blends(effect)
  )
  if (!plain) return null
  // The canvas draws the list in order, the last on top; Roblox puts a higher order on top.
  return shadows.map((effect, index) =>
    item('UIShadow', {
      BlurRadius: share(effect.radius / shorter),
      Color: color(effect.color),
      Inset: bool(effect.type === 'INNER_SHADOW'),
      Offset: {
        type: 'UDim2',
        value: {
          x: { scale: effect.offset.x / node.width, offset: 0 },
          y: { scale: effect.offset.y / node.height, offset: 0 }
        }
      },
      ShowBehindParent: bool(effect.showShadowBehindNode !== false),
      Transparency: float(1 - effect.color.a * opacity),
      ZIndex: { type: 'int', value: index - shadows.length }
    })
  )
}

export const anchorPoint = ({ x, y }: Vector) => vector(x, y)
