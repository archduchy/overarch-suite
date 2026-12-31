import type { ShapedText } from '@open-pencil/fig/node-change'
import type { Fill, SceneNode } from '@open-pencil/scene-graph'
import type { Color } from '@open-pencil/scene-graph/primitives'
import { hasTextList, styleRunPieces, textLengthPixels } from '@open-pencil/scene-graph/text'
import { containsRTLText } from '@open-pencil/scene-graph/text/direction'

import { ROBLOX_ENUMS } from '#core/io/formats/roblox/file/enums'
import { bool, float, token } from '#core/io/formats/roblox/file/values'
import { ascentRatio, lineRatio, robloxFont, robloxTextWidth } from '#core/io/formats/roblox/fonts'
import type { RobloxFont } from '#core/io/formats/roblox/fonts'
import { TALLEST_TEXT } from '#core/io/formats/roblox/fonts/wrap'
import { robloxSettings } from '#core/io/formats/roblox/settings'
import type { RobloxNoteKind } from '#core/io/formats/roblox/types'
import { shownTextSlicer } from '#core/text/case'

import { fittingLabel, labelRead } from './fitted-text'
import {
  lettersOf,
  pitchOf,
  plainText,
  SPARE_WIDTH,
  textModifiers,
  X_ALIGNMENTS,
  type Line,
  type Piece,
  type TextLabel,
  type TextStyle
} from './label'
import { blends, flatColor, shownPaints } from './paint'

/** Letter spacing past this share of the letters' size shows; Roblox has none. */
const UNSEEN_SPACING = 0.055
/** Lines this much closer than Roblox can set them are set in slightly smaller letters. */
const TIGHTEST_LINES = 0.87
/** How much wider than the design's own line the text may turn out before it is made smaller. */
const WIDER_LINE = 1.04
const SMALLEST_SHRINK = 0.75
const MOST_LINE_HEIGHT = 3
const UNEVEN = 0.5

export interface NativeText {
  labels: TextLabel[]
  fonts: RobloxFont[]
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

function lineWidth({ pieces, slice }: TextStyle, line: Line): number {
  let width = 0
  for (const piece of pieces) {
    const start = Math.max(line.start, piece.start)
    const end = Math.min(line.end, piece.end)
    if (end > start) width += robloxTextWidth(piece.font, slice(start, end))
  }
  return width
}

function labelOf(style: TextStyle, lines: readonly Line[]): TextLabel | RobloxNoteKind {
  const { node, base } = style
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
  if (lineHeight > TALLEST_TEXT) return 'large-text-as-picture'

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

  return {
    box,
    anchor: { x: align.anchor, y: 0.5 },
    properties: {
      ...lettersOf(style, lines),
      LineHeight: float(lines.length > 1 ? step / lineHeight : 1),
      TextScaled: bool(true),
      TextSize: float(lineHeight),
      TextXAlignment: token(align.token),
      TextYAlignment: token(ROBLOX_ENUMS.TextYAlignment.Center)
    },
    modifiers,
    facts: { text: plainText(style, lines), size, font: family, lines: lines.length }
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
 * break where the design breaks them, whatever the exported font's widths are; those of a text from
 * a Roblox screen, and of one that is to fit its box, where Roblox does.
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
  const { text: wanted } = robloxSettings(node)
  const whole =
    wanted === 'shrink' || wanted === 'fixed'
      ? fittingLabel(style, lines, wanted)
      : wanted === undefined && labelRead(style)
  if (whole)
    return typeof whole === 'string'
      ? whole
      : { labels: [whole], fonts: pieces.map(({ font }) => font) }
  for (const group of groups) {
    const label = labelOf(style, group)
    if (typeof label === 'string') return label
    labels.push(label)
  }
  return { labels, fonts: pieces.map(({ font }) => font) }
}
