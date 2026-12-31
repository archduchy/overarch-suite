import { uniq } from 'es-toolkit/array'

import type { Fill, GradientStop, SceneNode, Stroke } from '@open-pencil/scene-graph'
import { BLACK } from '@open-pencil/scene-graph/constants'
import type { RobloxObjectMark } from '@open-pencil/scene-graph/plugin-data'
import type { Color } from '@open-pencil/scene-graph/primitives'

import { ROBLOX_ENUMS } from '#core/io/formats/roblox/file/enums'
import type { RobloxColor, SequenceStop } from '#core/io/formats/roblox/file/values'
import { middleGradient, turnedGradient, WHITE } from '#core/io/formats/roblox/look/gradient'

import type { LeftOut } from './notes'
import { childOf, isTextObject, numberOf, valueOf, type ReadObject } from './objects'

/** What Studio gives an object that saves no colour of its own. */
const PLAIN_BACKGROUND: RobloxColor = { r: 163 / 255, g: 162 / 255, b: 165 / 255 }
const PLAIN_BORDER: RobloxColor = { r: 27 / 255, g: 42 / 255, b: 53 / 255 }
const PLAIN_CORNER = { scale: 0, offset: 8 }

/** Roblox takes no smaller scale of a gradient. */
const LEAST_SCALE = 0.001

const {
  GradientTileMode,
  GradientType,
  ApplyStrokeMode,
  BorderStrokePosition,
  LineJoinMode,
  StrokeSizingMode
} = ROBLOX_ENUMS

interface Size {
  width: number
  height: number
}

/** The opacity a saved transparency leaves. */
export function opacityOf(object: ReadObject, name: string, plain = 0): number {
  return 1 - Math.min(1, Math.max(0, numberOf(object, name) ?? plain))
}

const solid = ({ r, g, b }: RobloxColor, opacity: number): Fill => ({
  type: 'SOLID',
  color: { r, g, b, a: 1 },
  opacity,
  visible: true
})

/** The first modifier of a class that is switched on; Roblox draws no other of its kind. */
export function activeModifier(object: ReadObject, className: string): ReadObject | undefined {
  return object.children.find(
    (child) => child.className === className && valueOf(child, 'Enabled', 'bool') !== false
  )
}

/** A sequence's value at `at`, straight between its stops. */
function valueAt<T>(
  stops: readonly SequenceStop<T>[],
  at: number,
  mix: (a: T, b: T, share: number) => T
): T | null {
  const after = stops.findIndex((stop) => stop.at >= at)
  if (stops.length === 0) return null
  if (after === -1) return stops[stops.length - 1].value
  if (after === 0) return stops[0].value
  const [from, to] = [stops[after - 1], stops[after]]
  return mix(from.value, to.value, (at - from.at) / (to.at - from.at || 1))
}

const between = (a: number, b: number, share: number) => a + (b - a) * share

/** A gradient's stops: wherever its colour or its transparency has one. */
function gradientStops(gradient: ReadObject, tint: RobloxColor): GradientStop[] {
  const colors = valueOf(gradient, 'Color', 'ColorSequence') ?? []
  const clears = valueOf(gradient, 'Transparency', 'NumberSequence') ?? []
  const places = uniq([0, 1, ...colors.map(({ at }) => at), ...clears.map(({ at }) => at)])
  return places
    .toSorted((a, b) => a - b)
    .map((position) => {
      const shown = valueAt(colors, position, (a, b, share) => ({
        r: between(a.r, b.r, share),
        g: between(a.g, b.g, share),
        b: between(a.b, b.b, share)
      }))
      const { r, g, b } = shown ?? WHITE
      const color: Color = {
        r: r * tint.r,
        g: g * tint.g,
        b: b * tint.b,
        a: 1 - (valueAt(clears, position, between) ?? 0)
      }
      return { position, color }
    })
}

/** A colour under the object's `UIGradient`, which multiplies it. */
export function paintUnder(
  gradient: ReadObject | undefined,
  tint: RobloxColor,
  opacity: number,
  size: Size,
  leftOut: LeftOut
): Fill {
  if (!gradient || size.width <= 0 || size.height <= 0) return solid(tint, opacity)
  const type = valueOf(gradient, 'Type', 'token') ?? GradientType.Linear
  if (type === GradientType.Conical) {
    leftOut.add('A gradient round a point is shown as its plain colour', gradient)
    return solid(tint, opacity)
  }
  if (type === GradientType.Radial && Math.abs(size.width - size.height) > 0.5)
    leftOut.add('A round gradient is shown stretched to its box', gradient)
  if ((valueOf(gradient, 'TileMode', 'token') ?? GradientTileMode.Clamp) !== GradientTileMode.Clamp)
    leftOut.add('A gradient that repeats is shown once', gradient)
  const scale = Math.max(LEAST_SCALE, numberOf(gradient, 'Scale') ?? 1)
  const moved = valueOf(gradient, 'Offset', 'Vector2') ?? { x: 0, y: 0 }
  const linear = type === GradientType.Linear
  return {
    type: linear ? 'GRADIENT_LINEAR' : 'GRADIENT_RADIAL',
    color: BLACK,
    opacity,
    visible: true,
    gradientStops: gradientStops(gradient, tint),
    gradientTransform: linear
      ? turnedGradient(size, numberOf(gradient, 'Rotation') ?? 0, moved, scale)
      : middleGradient(moved, scale)
  }
}

export function backgroundOf(object: ReadObject, size: Size, leftOut: LeftOut): Fill[] {
  const opacity = opacityOf(object, 'BackgroundTransparency')
  if (opacity <= 0) return []
  const tint = valueOf(object, 'BackgroundColor3', 'Color3') ?? PLAIN_BACKGROUND
  return [paintUnder(activeModifier(object, 'UIGradient'), tint, opacity, size, leftOut)]
}

const CORNERS = [
  ['TopLeftRadius', 'topLeftRadius'],
  ['TopRightRadius', 'topRightRadius'],
  ['BottomRightRadius', 'bottomRightRadius'],
  ['BottomLeftRadius', 'bottomLeftRadius']
] as const

type LayerLook = Partial<SceneNode>

/** The corners of an object's `UICorner`, and whether they are saved as shares of its side. */
export function cornersOf(
  object: ReadObject,
  size: Size,
  unit: number
): { look: LayerLook; saved: RobloxObjectMark['corner'] } {
  const corner = childOf(object, 'UICorner')
  if (!corner) return { look: {}, saved: 'offset' }
  const shorter = Math.min(size.width, size.height)
  const all = valueOf(corner, 'CornerRadius', 'UDim')
  const radii = CORNERS.map(([name]) => valueOf(corner, name, 'UDim') ?? all ?? PLAIN_CORNER)
  const [topLeft, topRight, bottomRight, bottomLeft] = radii.map(({ scale, offset }) =>
    Math.min(shorter / 2, Math.max(0, scale * shorter + offset * unit))
  )
  const same = [topRight, bottomRight, bottomLeft].every((radius) => radius === topLeft)
  return {
    look: {
      cornerRadius: same ? topLeft : 0,
      topLeftRadius: topLeft,
      topRightRadius: topRight,
      bottomRightRadius: bottomRight,
      bottomLeftRadius: bottomLeft,
      independentCorners: !same
    },
    saved: radii.some(({ scale }) => scale !== 0) ? 'scale' : 'offset'
  }
}

const ALIGNMENTS: Readonly<Record<number, Stroke['align']>> = {
  [BorderStrokePosition.Outer]: 'OUTSIDE',
  [BorderStrokePosition.Center]: 'CENTER',
  [BorderStrokePosition.Inner]: 'INSIDE'
}
const JOINS: Readonly<Record<number, NonNullable<Stroke['join']>>> = {
  [LineJoinMode.Round]: 'ROUND',
  [LineJoinMode.Bevel]: 'BEVEL',
  [LineJoinMode.Miter]: 'MITER'
}

/** Whether a `UIStroke` goes round the box, not round the letters. */
const isBorder = (stroke: ReadObject, object: ReadObject) =>
  !isTextObject(object) || valueOf(stroke, 'ApplyStrokeMode', 'token') === ApplyStrokeMode.Border

/** The `UIStroke` of an object's box or of its letters. */
export function strokeObject(object: ReadObject, round: 'box' | 'text'): ReadObject | undefined {
  return object.children.find(
    (child) =>
      child.className === 'UIStroke' &&
      valueOf(child, 'Enabled', 'bool') !== false &&
      isBorder(child, object) === (round === 'box')
  )
}

export interface ReadStroke {
  strokes: Stroke[]
  saved: RobloxObjectMark['stroke']
}

const isScaled = (stroke: ReadObject) =>
  valueOf(stroke, 'StrokeSizingMode', 'token') === StrokeSizingMode.ScaledSize

/** A `UIStroke` as a design's outline; `whole` is the length its scaled width is a share of. */
export function strokeFrom(
  stroke: ReadObject,
  { size, whole, unit, leftOut }: { size: Size; whole: number; unit: number; leftOut: LeftOut }
): ReadStroke {
  const thickness = numberOf(stroke, 'Thickness') ?? 1
  const scaled = isScaled(stroke)
  const paint = paintUnder(
    activeModifier(stroke, 'UIGradient'),
    valueOf(stroke, 'Color', 'Color3') ?? { r: 0, g: 0, b: 0 },
    opacityOf(stroke, 'Transparency'),
    size,
    leftOut
  )
  return {
    strokes: [
      {
        ...paint,
        weight: thickness * (scaled ? whole : unit),
        align: ALIGNMENTS[valueOf(stroke, 'BorderStrokePosition', 'token') ?? 0] ?? 'OUTSIDE',
        join: JOINS[valueOf(stroke, 'LineJoinMode', 'token') ?? 0] ?? 'ROUND'
      }
    ],
    saved: scaled ? 'scaled' : 'fixed'
  }
}

/** The outline of an object's box: its `UIStroke`, else the plain border it has by itself. */
export function outlineOf(
  object: ReadObject,
  size: Size,
  unit: number,
  leftOut: LeftOut
): ReadStroke {
  const stroke = strokeObject(object, 'box')
  if (stroke)
    return strokeFrom(stroke, { size, whole: Math.min(size.width, size.height), unit, leftOut })
  const border = numberOf(object, 'BorderSizePixel') ?? 1
  // A border is part of the background: a rounded or see-through one shows none.
  const shows =
    border > 0 && !childOf(object, 'UICorner') && opacityOf(object, 'BackgroundTransparency') > 0
  if (!shows) return { strokes: [], saved: 'fixed' }
  const paint = solid(
    valueOf(object, 'BorderColor3', 'Color3') ?? PLAIN_BORDER,
    opacityOf(object, 'BackgroundTransparency')
  )
  return {
    strokes: [{ ...paint, weight: border, align: 'OUTSIDE', join: 'MITER' }],
    saved: 'border'
  }
}
