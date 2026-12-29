import type { ShapedText } from '@open-pencil/fig/node-change'
import type { Fill, SceneNode } from '@open-pencil/scene-graph'
import { colorToHexRaw } from '@open-pencil/scene-graph/color'
import type { Color, Rect, Vector } from '@open-pencil/scene-graph/primitives'
import { hasTextList, styleRunPieces, textLengthPixels } from '@open-pencil/scene-graph/text'
import { containsRTLText } from '@open-pencil/scene-graph/text/direction'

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
import {
  ascentRatio,
  fontAsset,
  lineRatio,
  robloxFont,
  robloxTextWidth
} from '#core/io/formats/roblox/fonts'
import type { RobloxFont } from '#core/io/formats/roblox/fonts'
import type { RobloxNoteKind, RobloxTextFacts } from '#core/io/formats/roblox/types'
import { shownTextSlicer } from '#core/text/case'

import { blends, flatColor, plainStroke, shownPaints } from './paint'

/** The tallest Roblox draws a line of text. */
const TALLEST_LINE = 100
/** Letter spacing past this share of the letters' size shows; Roblox has none. */
const UNSEEN_SPACING = 0.055
/** Lines this much closer than Roblox can set them are set in slightly smaller letters. */
const TIGHTEST_LINES = 0.87
/** How much wider than its measured text a label is, so a rounded size never wraps it. */
const SPARE_WIDTH = 1.08
/** How much wider than the design's own line the text may turn out before it is made smaller. */
const WIDER_LINE = 1.04
const SMALLEST_SHRINK = 0.75
const MOST_LINE_HEIGHT = 3
const UNEVEN = 0.5

/** A label in its text layer's own axes. */
export interface TextLabel {
  box: Rect
  anchor: Vector
  properties: RobloxProperties
  modifiers: RobloxItem[]
  facts: RobloxTextFacts
}

export interface NativeText {
  labels: TextLabel[]
  fonts: RobloxFont[]
}

interface Piece {
  start: number
  end: number
  font: RobloxFont
  paint: Color
  underline: boolean
  strikethrough: boolean
}

interface Line {
  start: number
  end: number
  x: number
  baseline: number
  width: number
}

const EMOJI = /\p{Emoji_Presentation}|\p{Regional_Indicator}|\uFE0F/u

function spacingShows(node: SceneNode): boolean {
  const spacing = Math.abs(textLengthPixels(node.letterSpacing, node.fontSize))
  return spacing > node.fontSize * UNSEEN_SPACING
}

/** Whether the text has a look of its own that a Roblox label cannot take on. */
function hasUnsupportedLook(node: SceneNode, shown: string): boolean {
  return (
    node.textAlignHorizontal === 'JUSTIFIED' ||
    node.textCase === 'SMALL_CAPS' ||
    node.textCase === 'SMALL_CAPS_FORCED' ||
    node.leadingTrim === 'CAP_HEIGHT' ||
    spacingShows(node) ||
    hasTextList(node) ||
    containsRTLText(shown) ||
    EMOJI.test(shown)
  )
}

function textColor(fills: readonly Fill[]): Color | null {
  const paints = shownPaints(fills)
  if (paints.length === 0 || paints.some(blends)) return null
  return flatColor(paints)
}

/** The text's stretches of one style, or null when one has a look a label cannot hold. */
function stylePieces(node: SceneNode, length: number): Piece[] | null {
  const pieces: Piece[] = []
  for (const { start, end, style } of styleRunPieces(node.styleRuns, length)) {
    const own = { ...node, ...style }
    const paint = textColor(own.fills)
    const plain =
      paint &&
      Math.abs(own.fontSize - node.fontSize) < UNEVEN / 10 &&
      !spacingShows(own) &&
      own.textCase !== 'SMALL_CAPS' &&
      own.textCase !== 'SMALL_CAPS_FORCED' &&
      (own.textDecoration === 'NONE' || own.textDecorationStyle === 'SOLID')
    if (!plain) return null
    pieces.push({
      start,
      end,
      font: robloxFont(own.fontFamily, own.fontWeight, own.italic),
      paint,
      underline: own.textDecoration === 'UNDERLINE',
      strikethrough: own.textDecoration === 'STRIKETHROUGH'
    })
  }
  // One label has one family; weight, slant, and colour can change inside it.
  return pieces.every(({ font }) => font.family === pieces[0].font.family) ? pieces : null
}

function linesOf(shaped: ShapedText, shown: string): Line[] {
  return shaped.baselines.map((line) => {
    const { length } = shown.slice(line.firstCharacter, line.endCharacter).trimEnd()
    return {
      start: line.firstCharacter,
      end: line.firstCharacter + length,
      x: line.position.x,
      baseline: line.position.y,
      width: line.width
    }
  })
}

const pitchOf = (lines: readonly Line[]) =>
  lines.length > 1 ? (lines[lines.length - 1].baseline - lines[0].baseline) / (lines.length - 1) : 0

/** The lines in stretches that are evenly set, which one label can hold. */
function evenGroups(lines: readonly Line[], aligned: boolean, lineHeight: number): Line[][] {
  const steps = lines.slice(1).map((line, index) => line.baseline - lines[index].baseline)
  const pitch = steps.reduce((least, step) => Math.min(least, step), Infinity)
  const possible = pitch >= lineHeight * TIGHTEST_LINES && pitch <= lineHeight * MOST_LINE_HEIGHT
  const groups: Line[][] = []
  for (const [index, line] of lines.entries()) {
    const group = groups.at(-1)
    const even =
      possible &&
      index > 0 &&
      steps[index - 1] - pitch < UNEVEN &&
      (!aligned || Math.abs(line.x - lines[index - 1].x) < UNEVEN)
    if (group && even) group.push(line)
    else groups.push([line])
  }
  return groups.filter((group) => group.some((line) => line.end > line.start))
}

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

const X_ALIGNMENTS = {
  LEFT: { anchor: 0, token: ROBLOX_ENUMS.TextXAlignment.Left },
  CENTER: { anchor: 0.5, token: ROBLOX_ENUMS.TextXAlignment.Center },
  RIGHT: { anchor: 1, token: ROBLOX_ENUMS.TextXAlignment.Right }
} as const

interface TextStyle {
  node: SceneNode
  pieces: Piece[]
  /** The stretch whose style the label itself has: the longest, upright if any is. */
  base: Piece
  slice: (start: number, end: number) => string
  opacity: number
}

function lineWidth({ pieces, slice }: TextStyle, line: Line): number {
  let width = 0
  for (const piece of pieces) {
    const start = Math.max(line.start, piece.start)
    const end = Math.min(line.end, piece.end)
    if (end > start) width += robloxTextWidth(piece.font, slice(start, end))
  }
  return width
}

function labelText({ pieces, base, slice }: TextStyle, lines: readonly Line[], rich: boolean) {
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
function textModifiers(
  { node, opacity }: TextStyle,
  box: Rect,
  textSize: number
): RobloxItem[] | null {
  const modifiers: RobloxItem[] = []
  const stroke = plainStroke(node)
  if (!stroke) return null
  if (stroke !== 'none') {
    if (stroke.align !== 'OUTSIDE') return null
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

function labelOf(style: TextStyle, lines: readonly Line[]): TextLabel | RobloxNoteKind {
  const { node, base, opacity, pieces } = style
  const { family } = base.font
  const ratio = lineRatio(family)
  const pitch = pitchOf(lines)
  const widths = lines.map((line) => lineWidth(style, line))
  const widest = widths.reduce((most, width) => Math.max(most, width), 0)
  let size = node.fontSize
  if (pitch > 0) size = Math.min(size, pitch / ratio)
  for (const [index, line] of lines.entries()) {
    const room = Math.max(line.width * WIDER_LINE, node.width)
    const needed = widths[index] * size
    if (needed > room) size *= Math.max(SMALLEST_SHRINK, room / needed)
  }
  const lineHeight = size * ratio
  if (lineHeight > TALLEST_LINE) return 'large-text-as-picture'

  const step = Math.max(pitch, lineHeight)
  const height = lines.length * step
  const meanBaseline = lines.reduce((sum, line) => sum + line.baseline, 0) / lines.length
  // Letters stand in their line by the exported font, so its baseline is put on the design's.
  const middle = meanBaseline + lineHeight / 2 - ascentRatio(family) * size
  const align =
    X_ALIGNMENTS[node.textAlignHorizontal === 'JUSTIFIED' ? 'LEFT' : node.textAlignHorizontal]
  const left = align.anchor === 0 ? lines[0].x : 0
  const width = Math.max(node.width - left, widest * size * SPARE_WIDTH)
  const box = {
    x: left + (node.width - left - width) * align.anchor,
    y: middle - height / 2,
    width,
    height
  }
  const modifiers = textModifiers(style, box, lineHeight)
  if (!modifiers) return 'text-as-picture'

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
  return {
    box,
    anchor: { x: align.anchor, y: 0.5 },
    properties: {
      BackgroundTransparency: float(1),
      FontFace: {
        type: 'Font',
        value: { asset: fontAsset(family), weight: base.font.weight, italic: base.font.italic }
      },
      LineHeight: float(lines.length > 1 ? step / lineHeight : 1),
      RichText: bool(rich),
      Text: string(labelText(style, lines, rich)),
      TextColor3: color(base.paint),
      TextScaled: bool(true),
      TextSize: float(lineHeight),
      TextTransparency: float(1 - base.paint.a * opacity),
      TextWrapped: bool(true),
      TextXAlignment: token(align.token),
      TextYAlignment: token(ROBLOX_ENUMS.TextYAlignment.Center)
    },
    modifiers,
    facts: { text: labelText(style, lines, false), size, font: family, lines: lines.length }
  }
}

/** The stretch most of the text is in; upright where any is, as rich text can only slant. */
function baseOf(pieces: readonly Piece[]): Piece {
  const upright = pieces.filter((piece) => !piece.font.italic)
  const candidates = upright.length > 0 ? upright : pieces
  return candidates.reduce((best, piece) =>
    piece.end - piece.start > best.end - best.start ? piece : best
  )
}

/** Whether the layout cuts the text short, which leaves out words a label would show. */
function isCutShort(
  node: SceneNode,
  shaped: ShapedText,
  shape: (node: SceneNode) => ShapedText | null
): boolean {
  if (node.textTruncation !== 'ENDING') return false
  const whole = shape({ ...node, textTruncation: 'DISABLED', maxLines: null })
  return !whole || whole.baselines.length > shaped.baselines.length
}

/**
 * A text layer as Roblox labels in the layer's own axes, or why it has to be a picture. Lines
 * break where the design breaks them, whatever the exported font's widths are.
 */
export function nativeText(
  node: SceneNode,
  shape: (node: SceneNode) => ShapedText | null,
  opacity: number
): NativeText | RobloxNoteKind {
  const shaped = shape(node)
  if (!shaped || blends(node)) return 'text-as-picture'
  const slice = shownTextSlicer(node)
  const shown = slice(0, node.text.length)
  if (hasUnsupportedLook(node, shown) || isCutShort(node, shaped, shape)) return 'text-as-picture'
  const pieces = stylePieces(node, node.text.length)
  if (!pieces || pieces.length === 0) return 'text-as-picture'

  const base = baseOf(pieces)
  const style: TextStyle = { node, pieces, base, slice, opacity }
  const lines = linesOf(shaped, shown)
  const groups = evenGroups(
    lines,
    node.textAlignHorizontal === 'LEFT',
    node.fontSize * lineRatio(base.font.family)
  )
  const labels: TextLabel[] = []
  for (const group of groups) {
    const label = labelOf(style, group)
    if (typeof label === 'string') return label
    labels.push(label)
  }
  return { labels, fonts: pieces.map(({ font }) => font) }
}
