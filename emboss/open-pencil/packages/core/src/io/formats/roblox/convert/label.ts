import type { SceneNode } from '@open-pencil/scene-graph'
import { colorToHexRaw } from '@open-pencil/scene-graph/color'
import type { Color, Rect, Vector } from '@open-pencil/scene-graph/primitives'

import { ROBLOX_ENUMS } from '#core/io/formats/roblox/file/enums'
import {
  bool,
  color,
  float,
  item,
  share,
  text as string,
  token,
  type RobloxItem,
  type RobloxProperties
} from '#core/io/formats/roblox/file/values'
import { fontAsset, type RobloxFont } from '#core/io/formats/roblox/fonts'
import { withoutSoftBreaks } from '#core/io/formats/roblox/look'
import type { RobloxTextFacts } from '#core/io/formats/roblox/types'

import { blends, plainStroke } from './paint'

/** A label in its text layer's own axes. */
export interface TextLabel {
  box: Rect
  anchor: Vector
  properties: RobloxProperties
  modifiers: RobloxItem[]
  facts: RobloxTextFacts
}

export interface Piece {
  start: number
  end: number
  font: RobloxFont
  paint: Color
  underline: boolean
  strikethrough: boolean
}

/** A stretch of the text by its first character and the one after its last. */
export interface TextSpan {
  start: number
  end: number
}

export interface Line extends TextSpan {
  x: number
  baseline: number
  width: number
}

/** How much wider than its measured text a label is, so a rounded size never wraps it. */
export const SPARE_WIDTH = 1.08

/** How far apart lines stand on average; 0 for one line. */
export const pitchOf = (lines: readonly Line[]) =>
  lines.length > 1 ? (lines[lines.length - 1].baseline - lines[0].baseline) / (lines.length - 1) : 0

const TAG_ENTITIES: Readonly<Record<string, string>> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&apos;'
}

const rounded = (value: number) => Number(value.toFixed(3))

/** A stretch in Roblox's rich text, with the tags for what differs from the label's own style. */
function richText(value: string, piece: Piece, base: Piece): string {
  let result = value.replace(/[&<>"']/g, (character) => TAG_ENTITIES[character])
  const attributes = [
    colorToHexRaw(piece.paint) !== colorToHexRaw(base.paint) &&
      `color="#${colorToHexRaw(piece.paint)}"`,
    piece.paint.a !== base.paint.a && `transparency="${rounded(1 - piece.paint.a)}"`,
    piece.font.weight !== base.font.weight && `weight="${piece.font.weight}"`
  ].filter((attribute) => attribute !== false)
  if (attributes.length > 0) result = `<font ${attributes.join(' ')}>${result}</font>`
  if (piece.font.italic && !base.font.italic) result = `<i>${result}</i>`
  if (piece.underline) result = `<u>${result}</u>`
  if (piece.strikethrough) result = `<s>${result}</s>`
  return result
}

export const X_ALIGNMENTS = {
  LEFT: { anchor: 0, token: ROBLOX_ENUMS.TextXAlignment.Left },
  CENTER: { anchor: 0.5, token: ROBLOX_ENUMS.TextXAlignment.Center },
  RIGHT: { anchor: 1, token: ROBLOX_ENUMS.TextXAlignment.Right }
} as const

export interface TextStyle {
  node: SceneNode
  pieces: Piece[]
  /** The stretch whose style the label itself has: the longest, upright if any is. */
  base: Piece
  slice: (start: number, end: number) => string
  opacity: number
}

function labelText({ pieces, base, slice }: TextStyle, lines: readonly TextSpan[], rich: boolean) {
  return lines
    .map((line) =>
      pieces
        .map((piece) => {
          const start = Math.max(line.start, piece.start)
          const end = Math.min(line.end, piece.end)
          if (end <= start) return ''
          const value = slice(start, end)
          return rich ? richText(value, piece, base) : value
        })
        .join('')
    )
    .join('\n')
}

/** The stroke and shadow of a text, or null when Roblox has none like them. */
export function textModifiers(
  { node, opacity }: TextStyle,
  box: Rect,
  textSize: number
): RobloxItem[] | null {
  const modifiers: RobloxItem[] = []
  const stroke = plainStroke(node)
  if (!stroke) return null
  if (stroke !== 'none') {
    // A gradient would run over the label's box, which is not the layer's.
    if (stroke.align !== 'OUTSIDE' || stroke.type !== 'SOLID') return null
    modifiers.push(
      item('UIStroke', {
        ApplyStrokeMode: token(ROBLOX_ENUMS.ApplyStrokeMode.Contextual),
        Color: color(stroke.color),
        LineJoinMode: token(ROBLOX_ENUMS.LineJoinMode[stroke.join === 'ROUND' ? 'Round' : 'Miter']),
        StrokeSizingMode: token(ROBLOX_ENUMS.StrokeSizingMode.ScaledSize),
        Thickness: float(stroke.weight / textSize),
        Transparency: float(1 - stroke.color.a * stroke.opacity * opacity)
      })
    )
  }
  const effects = node.effects.filter((effect) => effect.visible)
  if (effects.length === 0) return modifiers
  const [shadow] = effects
  if (effects.length > 1 || shadow.type !== 'DROP_SHADOW' || shadow.spread || blends(shadow))
    return null
  modifiers.push(
    item('UIShadow', {
      BlurRadius: share(shadow.radius / Math.min(box.width, box.height)),
      Color: color(shadow.color),
      Mode: token(ROBLOX_ENUMS.ApplyShadowMode.Text),
      Offset: {
        type: 'UDim2',
        value: {
          x: { scale: shadow.offset.x / box.width, offset: 0 },
          y: { scale: shadow.offset.y / box.height, offset: 0 }
        }
      },
      Transparency: float(1 - shadow.color.a * opacity),
      ZIndex: { type: 'int', value: -1 }
    })
  )
  return modifiers
}

/** The words of `lines` without their styling. */
export const plainText = (style: TextStyle, lines: readonly TextSpan[]) =>
  withoutSoftBreaks(labelText(style, lines, false))

/** The text of `lines` with its font and colour, which a label's own properties can hold. */
export function lettersOf(style: TextStyle, lines: readonly TextSpan[]): RobloxProperties {
  const { base, opacity, pieces } = style
  const inLabel = pieces.filter((piece) =>
    lines.some((line) => Math.max(line.start, piece.start) < Math.min(line.end, piece.end))
  )
  const rich = inLabel.some(
    (piece) =>
      piece.underline ||
      piece.strikethrough ||
      piece.font.weight !== base.font.weight ||
      piece.font.italic !== base.font.italic ||
      piece.paint.a !== base.paint.a ||
      colorToHexRaw(piece.paint) !== colorToHexRaw(base.paint)
  )
  const { family, weight, italic } = base.font
  return {
    BackgroundTransparency: float(1),
    FontFace: { type: 'Font', value: { asset: fontAsset(family), weight, italic } },
    RichText: bool(rich),
    Text: string(withoutSoftBreaks(labelText(style, lines, rich))),
    TextColor3: color(base.paint),
    TextTransparency: float(1 - base.paint.a * opacity),
    TextWrapped: bool(true)
  }
}
