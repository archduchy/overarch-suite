import { omit } from 'es-toolkit/object'

import type { Editor } from '@open-pencil/core'
import {
  insertRunsWithStyle,
  rangeStyleSpans,
  styleRunsWithPatch,
  type StyleSpan
} from '@open-pencil/core/text'
import type {
  CharacterStyleOverride,
  SceneGraph,
  SceneNode,
  StyleRun,
  TextParagraphStyle
} from '@open-pencil/scene-graph'
import {
  paragraphCount,
  paragraphIndexAt,
  paragraphStyleAt,
  paragraphStylesAfterEdit,
  trimParagraphStyles
} from '@open-pencil/scene-graph/text'

/** Characters copied out of a text, with the style and paragraph of each. */
export interface StyledText {
  text: string
  /** The whole style of each stretch, counted from the copy's first character. */
  spans: StyleSpan[]
  paragraphs: TextParagraphStyle[]
  /** Whether the copy is one or more paragraphs from end to end. */
  whole: boolean
  /** The document its styles, variables, and images belong to. */
  graph: SceneGraph
}

/** The clipboard gives line breaks as the system writes them; a text breaks lines with `\n`. */
export function clipboardLines(text: string): string {
  return text.replaceAll(/\r\n?/g, '\n')
}

export function copyStyledText(
  store: Editor,
  node: SceneNode,
  start: number,
  end: number
): StyledText {
  const first = paragraphIndexAt(node.text, start)
  const last = paragraphIndexAt(node.text, end)
  return {
    text: node.text.slice(start, end),
    spans: structuredClone(rangeStyleSpans(node, start, end)),
    paragraphs: Array.from({ length: last - first + 1 }, (_, index) => ({
      ...paragraphStyleAt(node.textParagraphs, first + index)
    })),
    whole:
      (start === 0 || node.text[start - 1] === '\n') &&
      (end === node.text.length || node.text[end] === '\n'),
    graph: store.graph
  }
}

/**
 * A copied style as another document can hold it: with the values its styles and variables gave
 * it, but no reference to them, and without fills that draw a picture the document does not have.
 */
function portableStyle(style: StyleSpan['style']): CharacterStyleOverride {
  const plain = {
    ...style,
    textStyleId: null,
    fillStyleId: null,
    boundVariables: {}
  }
  const drawsPicture = style.fills?.some(
    (fill) => fill.type !== 'SOLID' && !fill.type.startsWith('GRADIENT')
  )
  return drawsPicture ? omit(plain, ['fills']) : plain
}

/** The runs after `copied` replaces `[start, end)` of `node`, whose text becomes `text`. */
export function runsAfterStyledPaste(
  store: Editor,
  node: SceneNode,
  copied: StyledText,
  text: string,
  start: number,
  remaining: StyleRun[]
): StyleRun[] {
  let styleRuns = insertRunsWithStyle(remaining, start, copied.text.length, {})
  for (const span of copied.spans) {
    const style = copied.graph === store.graph ? span.style : portableStyle(span.style)
    const from = start + span.start
    styleRuns = styleRunsWithPatch({ ...node, text, styleRuns }, from, from + span.length, style)
  }
  return styleRuns
}

/**
 * The paragraph styles after `copied` replaces `[start, end)` of `node`: pasted paragraphs keep
 * their lists and spacing, except one joined to what stands before it, or words pasted into a
 * paragraph that has words of its own.
 */
export function paragraphsAfterStyledPaste(
  node: SceneNode,
  copied: StyledText,
  text: string,
  start: number,
  end: number
): TextParagraphStyle[] {
  const styles = paragraphStylesAfterEdit(node.textParagraphs, node.text, start, end, copied.text)
  const atStart = start === 0 || node.text[start - 1] === '\n'
  const pastedEnd = start + copied.text.length
  const fillsParagraph = atStart && (pastedEnd === text.length || text[pastedEnd] === '\n')
  const joinsFirst = copied.paragraphs.length > 1 ? !atStart : !(fillsParagraph && copied.whole)
  const first = paragraphIndexAt(text, start)
  const count = paragraphCount(text)
  const all = Array.from({ length: count }, (_, index) => {
    const pasted = index - first
    const own = pasted > 0 || (pasted === 0 && !joinsFirst) ? copied.paragraphs.at(pasted) : null
    return pasted >= 0 && pasted < copied.paragraphs.length && own
      ? { ...own }
      : paragraphStyleAt(styles, index)
  })
  return trimParagraphStyles(all, count)
}
