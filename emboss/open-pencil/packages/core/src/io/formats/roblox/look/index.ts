import type { Fill, SceneNode, Stroke } from '@open-pencil/scene-graph'
import { nodeCornerRadii } from '@open-pencil/scene-graph/corners'
import { clipsChildren } from '@open-pencil/scene-graph/node-defaults'
import type { RobloxLookValue, RobloxObjectMark } from '@open-pencil/scene-graph/plugin-data'
import type { Color } from '@open-pencil/scene-graph/primitives'
import { textLengthPixels } from '@open-pencil/scene-graph/text'

import {
  blends,
  flatColor,
  plainPaintedStroke,
  shownPaints
} from '#core/io/formats/roblox/convert/paint'
import { lineRatio, robloxFont } from '#core/io/formats/roblox/fonts'

import { gradientValue, lookGradient } from './gradient'

/** The parts of a look, each of which goes back onto its object by itself. */
export type LookPart =
  | 'visible'
  | 'rotation'
  | 'clip'
  | 'opacity'
  | 'fill'
  | 'gradient'
  | 'corner'
  | 'stroke'
  | 'strokeGradient'
  | 'effects'
  | 'picture'
  | 'text'
  | 'textSize'
  | 'lineHeight'
  | 'textColor'
  | 'font'
  | 'align'
  | 'outline'

export interface LayerLook {
  look: Partial<Record<LookPart, RobloxLookValue>>
  /** Why a part cannot be a look of the object, by the part. */
  lost: Partial<Record<LookPart, string>>
}

const rounded = (value: number) => Number(value.toFixed(4))
const colorValue = ({ r, g, b, a }: Color, opacity = 1) => [r, g, b, a * opacity].map(rounded)

const JOINS = { MITER: 'Miter', BEVEL: 'Bevel', ROUND: 'Round' } as const
const POSITIONS = { INSIDE: 'Inner', CENTER: 'Center', OUTSIDE: 'Outer' } as const

/** The sign a design's text breaks a line with where Roblox breaks it, which is no part of it. */
export const SOFT_BREAK = '\u2028'

export const withoutSoftBreaks = (text: string) => text.replaceAll(SOFT_BREAK, '')

/** The colour a layer's fills make, under `part`, or its gradient. */
function fillLook(node: SceneNode, { look, lost }: LayerLook, part: 'fill' | 'textColor'): void {
  const paints = shownPaints(node.fills)
  // Only a CanvasGroup fades as one; the letters of a text fade by their colour.
  const opacity = part === 'textColor' ? node.opacity : 1
  look[part] = null
  look.gradient = null
  if (paints.length === 0) return
  const flat = paints.some(blends) ? null : flatColor(paints)
  if (flat) {
    look[part] = colorValue(flat, opacity)
    return
  }
  const gradient =
    paints.length === 1 && !blends(paints[0])
      ? lookGradient({ ...paints[0], opacity: paints[0].opacity * opacity }, node)
      : null
  if (gradient) look.gradient = gradientValue(gradient)
  else lost[part] = 'its fill is a picture, a pattern, or several paints Roblox has none like'
}

/** The colour or gradient of a stroke, under the names `stroke` and `strokeGradient`. */
function strokePaint(
  stroke: Fill,
  size: { width: number; height: number },
  { look, lost }: LayerLook
): number[] | null {
  if (stroke.type === 'SOLID') return colorValue(stroke.color, stroke.opacity)
  const gradient = lookGradient(stroke, size)
  if (!gradient) {
    lost.stroke = 'its outline has a paint Roblox has none like'
    return null
  }
  look.strokeGradient = gradientValue(gradient)
  return [1, 1, 1, 1]
}

function strokeLook(node: SceneNode, unit: number, result: LayerLook): void {
  const { look, lost } = result
  look.stroke = null
  look.strokeGradient = null
  const stroke = plainPaintedStroke(node)
  if (stroke === 'none') return
  if (!stroke) {
    lost.stroke = 'its outline is dashed, uneven, or made of several'
    return
  }
  const paint = strokePaint(stroke, node, result)
  if (paint)
    look.stroke = [...paint, rounded(stroke.weight / unit), joinOf(stroke), POSITIONS[stroke.align]]
}

const joinOf = (stroke: Stroke) => JOINS[stroke.join ?? 'MITER']

/** How far apart lines stand, as a share of the height Roblox gives a line. */
export function spacingOf(node: SceneNode, ratio: number): number {
  const { lineHeight, fontSize } = node
  return lineHeight ? textLengthPixels(lineHeight, fontSize) / (fontSize * ratio) : 1
}

function textLook(node: SceneNode, unit: number, result: LayerLook): void {
  const { look, lost } = result
  const font = robloxFont(node.fontFamily, node.fontWeight, node.italic)
  look.text = withoutSoftBreaks(node.text)
  look.textSize = rounded((node.fontSize * lineRatio(font.family)) / unit)
  look.font = [font.family, font.weight, font.italic]
  look.align = [
    node.textAlignHorizontal === 'JUSTIFIED' ? 'LEFT' : node.textAlignHorizontal,
    node.textAlignVertical
  ]
  look.lineHeight = rounded(spacingOf(node, lineRatio(font.family)))
  fillLook(node, result, 'textColor')
  if (node.styleRuns.length > 0) lost.text = 'its letters have more than one style'
  if (
    node.letterSpacing.value !== 0 ||
    node.textCase !== 'ORIGINAL' ||
    node.textDecoration !== 'NONE'
  )
    lost.font = 'Roblox has no such letter spacing, case, or underline for a whole text'
  look.outline = null
  const stroke = plainPaintedStroke(node)
  if (stroke === 'none') return
  if (stroke && stroke.type === 'SOLID' && stroke.align === 'OUTSIDE')
    look.outline = [
      ...colorValue(stroke.color, stroke.opacity),
      rounded(stroke.weight / unit),
      joinOf(stroke)
    ]
  else lost.outline = 'the outline of its letters is not a plain one outside them'
}

/** How a layer looks in the terms of the Roblox object it stands for, lengths in Roblox pixels. */
export function lookOf(
  node: SceneNode,
  { part, className }: Pick<RobloxObjectMark, 'part' | 'className'>,
  unit: number
): LayerLook {
  const result: LayerLook = { look: {}, lost: {} }
  const { look, lost } = result
  look.visible = node.visible
  if (part === 'picture') {
    look.picture = shownPaints(node.fills).map(({ imageHash, type }) => imageHash ?? type)
    return result
  }
  if (part === 'text') {
    look.rotation = rounded(node.rotation)
    textLook(node, unit, result)
  } else {
    look.rotation = rounded(node.rotation)
    look.clip = clipsChildren(node)
    look.opacity = rounded(node.opacity)
    if (node.opacity < 1 && className !== 'CanvasGroup')
      lost.opacity = 'only a CanvasGroup fades with all it holds'
    look.corner = nodeCornerRadii(node).map((radius) => rounded(radius / unit))
    fillLook(node, result, 'fill')
    strokeLook(node, unit, result)
  }
  const effects = node.effects.filter((effect) => effect.visible)
  look.effects = effects.map(({ type }) => type)
  if (effects.length > 0) lost.effects = 'its shadows, blurs, or other effects are not written'
  if (node.blendMode !== 'NORMAL' && node.blendMode !== 'PASS_THROUGH')
    lost.effects = 'Roblox has no blend modes'
  if (node.flipX || node.flipY || node.skew !== 0)
    lost.rotation = 'it is mirrored or slanted, which Roblox has no such place for'
  return result
}

const SAME = 0.002

/** Whether two values of a look are the same but for rounding. */
export function sameLook(a: RobloxLookValue | undefined, b: RobloxLookValue | undefined): boolean {
  if (typeof a === 'number' && typeof b === 'number') return Math.abs(a - b) <= SAME
  if (Array.isArray(a) && Array.isArray(b))
    return a.length === b.length && a.every((value, index) => sameLook(value, b[index]))
  return a === b
}
