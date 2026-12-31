import { ROBLOX_ENUMS } from '#core/io/formats/roblox/file/enums'
import { bool, float, int, item, token } from '#core/io/formats/roblox/file/values'
import { lineRatio } from '#core/io/formats/roblox/fonts'
import { robloxLines, TALLEST_TEXT } from '#core/io/formats/roblox/fonts/wrap'
import { LEAST_READABLE_TEXT, robloxSettings } from '#core/io/formats/roblox/settings'
import type { RobloxNoteKind } from '#core/io/formats/roblox/types'

import {
  lettersOf,
  pitchOf,
  plainText,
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
  const { family } = base.font
  const size = node.fontSize * lineRatio(family)
  if (size > TALLEST_TEXT) return 'large-text-as-picture'
  const box = { x: 0, y: 0, width: node.width, height: node.height }
  const modifiers = textModifiers(style, box, size)
  if (!modifiers) return 'text-as-picture'
  const { leastText = LEAST_READABLE_TEXT, mostText = size } = robloxSettings(node)
  if (mode === 'shrink') {
    const most = Math.round(mostText)
    modifiers.unshift(
      item('UITextSizeConstraint', {
        MaxTextSize: int(most),
        MinTextSize: int(Math.min(most, Math.round(leastText)))
      })
    )
  }
  const whole = [{ start: 0, end: node.text.length }]
  const words = plainText(style, whole)
  const align =
    X_ALIGNMENTS[node.textAlignHorizontal === 'JUSTIFIED' ? 'LEFT' : node.textAlignHorizontal]
  const pitch = pitchOf(lines)
  return {
    box,
    anchor: { x: align.anchor, y: 0.5 },
    properties: {
      ...lettersOf(style, whole),
      LineHeight: float(pitch > 0 ? pitch / size : 1),
      TextScaled: bool(mode === 'shrink'),
      TextSize: float(size),
      TextXAlignment: token(align.token),
      TextYAlignment: token(Y_ALIGNMENTS[node.textAlignVertical])
    },
    modifiers,
    facts: {
      text: words,
      size: node.fontSize,
      font: family,
      lines: robloxLines(base.font, words, node.width / node.fontSize).length
    }
  }
}
