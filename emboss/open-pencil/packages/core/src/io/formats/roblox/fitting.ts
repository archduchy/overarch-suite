import type { SceneNode } from '@open-pencil/scene-graph'

import { adjustRunsForDelete, insertedStyleAt, insertRunsWithStyle } from '#core/text/style-runs'

import { lineRatio, robloxFont } from './fonts'
import { fittedTextSize } from './fonts/fit'
import { robloxLines, TALLEST_TEXT, type WrappedLine } from './fonts/wrap'
import { SOFT_BREAK } from './look'
import { LEAST_READABLE_TEXT, robloxSettings } from './settings'

/** Where each line that its width alone ends gives way to the next. */
const softEnds = (text: string, lines: readonly WrappedLine[]) =>
  lines.map(({ start }) => start).filter((start) => start > 0 && text[start - 1] !== '\n')

/** `text` with a soft break wherever a line ends by its width alone. */
export function withSoftBreaks(text: string, lines: readonly WrappedLine[]): string {
  let result = ''
  let from = 0
  for (const start of softEnds(text, lines)) {
    result += text.slice(from, start) + SOFT_BREAK
    from = start
  }
  return result + text.slice(from)
}

type Words = Pick<SceneNode, 'text' | 'styleRuns'>

/** A text and its styles without the breaks Roblox's lines gave it. */
function unbroken({ text, styleRuns }: Words): Words {
  let words: Words = { text, styleRuns }
  for (let at = text.lastIndexOf(SOFT_BREAK); at >= 0; at = words.text.lastIndexOf(SOFT_BREAK))
    words = {
      text: words.text.slice(0, at) + words.text.slice(at + SOFT_BREAK.length),
      styleRuns: adjustRunsForDelete(words.styleRuns, at, SOFT_BREAK.length)
    }
  return words
}

function broken({ text, styleRuns }: Words, lines: readonly WrappedLine[]): Words {
  let runs = styleRuns
  for (const at of softEnds(text, lines).toReversed()) {
    const style = insertedStyleAt(runs, text.length, at, 'BEFORE')
    runs = insertRunsWithStyle(runs, at, SOFT_BREAK.length, style)
  }
  return { text: withSoftBreaks(text, lines), styleRuns: runs }
}

/** The `TextSize` a text's letters are in Roblox. */
export function textSizeOf(node: SceneNode): number {
  return node.fontSize * lineRatio(robloxFont(node.fontFamily, node.fontWeight, node.italic).family)
}

/** `node`'s letters and lines at the `TextSize` given. */
function atSize(node: SceneNode, size: number): Pick<SceneNode, 'fontSize' | 'lineHeight'> {
  const share = size / textSizeOf(node)
  const { lineHeight, fontSize } = node
  return {
    fontSize: fontSize * share,
    lineHeight:
      lineHeight?.unit === 'PIXELS'
        ? { unit: 'PIXELS', value: lineHeight.value * share }
        : lineHeight
  }
}

/** The text as the design had it before `robloxText`: its lines, and its size before it shrank. */
export function plainText(node: SceneNode): Partial<SceneNode> {
  const { text, mostText } = robloxSettings(node)
  return {
    ...unbroken(node),
    ...(text === 'shrink' && mostText !== undefined && atSize(node, mostText))
  }
}

/** A text in its box as Roblox sets it there: its lines, and its size where it shrinks to fit. */
export function robloxText(node: SceneNode): Partial<SceneNode> {
  const { text: mode, leastText = LEAST_READABLE_TEXT, mostText } = robloxSettings(node)
  const font = robloxFont(node.fontFamily, node.fontWeight, node.italic)
  const ratio = lineRatio(font.family)
  const words = unbroken(node)
  const now = node.fontSize * ratio
  const { lineHeight } = node
  let spacing = 1
  if (lineHeight?.unit === 'PIXELS') spacing = lineHeight.value / now
  else if (lineHeight) spacing = lineHeight.value / 100 / ratio
  const size =
    mode === 'shrink'
      ? fittedTextSize(font, words.text, {
          width: node.width,
          height: node.height,
          spacing,
          least: leastText,
          most: mostText ?? now
        })
      : Math.min(TALLEST_TEXT, now)
  const letters = atSize(node, size)
  return {
    ...broken(words, robloxLines(font, words.text, node.width / letters.fontSize)),
    ...letters,
    textAutoResize: 'NONE'
  }
}
