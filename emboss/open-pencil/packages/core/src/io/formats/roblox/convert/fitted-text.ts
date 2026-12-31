import type { Rect } from '@open-pencil/scene-graph/primitives'

import { ROBLOX_ENUMS } from '#core/io/formats/roblox/file/enums'
import { bool, float, int, item, token } from '#core/io/formats/roblox/file/values'
import { lineRatio } from '#core/io/formats/roblox/fonts'
import { robloxLines, TALLEST_TEXT } from '#core/io/formats/roblox/fonts/wrap'
import { SOFT_BREAK, spacingOf } from '#core/io/formats/roblox/look'
import { robloxMark } from '#core/io/formats/roblox/read/layers'
import { LEAST_READABLE_TEXT, robloxSettings } from '#core/io/formats/roblox/settings'
import type { RobloxNoteKind } from '#core/io/formats/roblox/types'

import {
  lettersOf,
  pitchOf,
  plainText,
  SPARE_WIDTH,
  textModifiers,
  X_ALIGNMENTS,
  type Line,
  type TextLabel,
  type TextStyle
} from './label'

const Y_ALIGNMENTS = {
  TOP: ROBLOX_ENUMS.TextYAlignment.Top,
  CENTER: ROBLOX_ENUMS.TextYAlignment.Center,
  BOTTOM: ROBLOX_ENUMS.TextYAlignment.Bottom
} as const

interface WholeText {
  box: Rect
  /** How far apart its lines stand, as a share of the height Roblox gives a line. */
  spacing: number
  /** Whether Roblox makes it as large as the box lets it. */
  scaled: boolean
  /** How many lines Roblox breaks it into. */
  lines: number
}

const wholeOf = ({ node }: TextStyle) => [{ start: 0, end: node.text.length }]

/** A text as one label whose lines Roblox breaks. */
function wholeLabel(
  style: TextStyle,
  { box, spacing, scaled, lines }: WholeText
): TextLabel | RobloxNoteKind {
  const { node, base } = style
  const { family } = base.font
  const size = node.fontSize * lineRatio(family)
  if (size > TALLEST_TEXT) return 'large-text-as-picture'
  const modifiers = textModifiers(style, box, size)
  if (!modifiers) return 'text-as-picture'
  const align =
    X_ALIGNMENTS[node.textAlignHorizontal === 'JUSTIFIED' ? 'LEFT' : node.textAlignHorizontal]
  return {
    box,
    anchor: { x: align.anchor, y: 0.5 },
    properties: {
      ...lettersOf(style, wholeOf(style)),
      LineHeight: float(spacing),
      TextScaled: bool(scaled),
      TextSize: float(size),
      TextXAlignment: token(align.token),
      TextYAlignment: token(Y_ALIGNMENTS[node.textAlignVertical])
    },
    modifiers,
    facts: { text: plainText(style, wholeOf(style)), size: node.fontSize, font: family, lines }
  }
}

/**
 * A text as one label as large as its layer, in which Roblox breaks the lines itself, so a script
 * can put other words in it: they shrink to fit, or keep one size.
 */
export function fittingLabel(
  style: TextStyle,
  lines: readonly Line[],
  mode: 'shrink' | 'fixed'
): TextLabel | RobloxNoteKind {
  const { node, base } = style
  const { width, height } = node
  const size = node.fontSize * lineRatio(base.font.family)
  const pitch = pitchOf(lines)
  const words = plainText(style, wholeOf(style))
  const label = wholeLabel(style, {
    box: { x: 0, y: 0, width, height },
    spacing: pitch > 0 ? pitch / size : 1,
    scaled: mode === 'shrink',
    lines: robloxLines(base.font, words, width / node.fontSize).length
  })
  if (typeof label === 'string' || mode === 'fixed') return label
  const { leastText = LEAST_READABLE_TEXT, mostText = size } = robloxSettings(node)
  const most = Math.round(mostText)
  label.modifiers.unshift(
    item('UITextSizeConstraint', {
      MaxTextSize: int(most),
      MinTextSize: int(Math.min(most, Math.round(leastText)))
    })
  )
  return label
}

const DOWN = { TOP: 0, CENTER: 0.5, BOTTOM: 1 } as const

/**
 * A text that was read from a Roblox screen as one label round its lines, which Roblox breaks as
 * it did there, whatever font the design draws it in; null for any other text.
 */
export function labelRead(style: TextStyle): TextLabel | RobloxNoteKind | null {
  const { node, base } = style
  const read = robloxMark(node)?.text
  // Without the mark's word, only a text that shrinks or has soft breaks is known to wrap.
  const wraps = read?.wraps ?? (read?.fits || node.text.includes(SOFT_BREAK) || undefined)
  if (wraps === undefined) return null
  const words = plainText(style, wholeOf(style))
  const lines = robloxLines(base.font, words, wraps ? node.width / node.fontSize : Infinity)
  const widest = lines.reduce((most, line) => Math.max(most, line.width), 0) * node.fontSize
  const width = wraps ? node.width : Math.max(node.width, widest * SPARE_WIDTH)
  const ratio = lineRatio(base.font.family)
  const spacing = spacingOf(node, ratio)
  const height = lines.length * node.fontSize * ratio * spacing
  const align =
    X_ALIGNMENTS[node.textAlignHorizontal === 'JUSTIFIED' ? 'LEFT' : node.textAlignHorizontal]
  const box = {
    x: (node.width - width) * align.anchor,
    y: (node.height - height) * DOWN[node.textAlignVertical],
    width,
    height
  }
  return wholeLabel(style, { box, spacing, scaled: true, lines: lines.length })
}
