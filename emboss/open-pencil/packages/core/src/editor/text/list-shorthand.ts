import type { TextListType, TextParagraphStyle } from '@open-pencil/scene-graph'
import {
  paragraphIndexAt,
  paragraphStylesAfterEdit,
  paragraphStylesInRange,
  withListType
} from '@open-pencil/scene-graph/text'

import { recordEdit } from '#core/editor/history/edit'
import type { EditorContext } from '#core/editor/types'
import { specBlockOf } from '#core/specs'
import { adjustRunsForDelete } from '#core/text/style-runs'

/** What turning a line into a list needs: a change as a step after the typing before it. */
interface ListShorthandEditing {
  runTextEditStep: (change: () => void) => void
  textSelectionChanged: () => void
}

interface ListShorthand {
  listType: TextListType
  checked?: true
}

/** The list each shorthand starts, typed at the start of a line before a space, as in Figma. */
const LIST_SHORTHANDS: ReadonlyMap<string, ListShorthand> = new Map([
  ['-', { listType: 'UNORDERED' }],
  ['*', { listType: 'UNORDERED' }],
  ['1.', { listType: 'ORDERED' }],
  ['1)', { listType: 'ORDERED' }]
])

/**
 * The checklists only a board's shorthand starts, as FigJam reads `[ ] `. A checklist's box is
 * drawn, where FigJam types a ▢ character.
 */
const CHECKLIST_SHORTHANDS: ReadonlyMap<string, ListShorthand> = new Map([
  ['[]', { listType: 'CHECKLIST' }],
  ['[ ]', { listType: 'CHECKLIST' }],
  ['[x]', { listType: 'CHECKLIST', checked: true }]
])

/** Whether a line of the list type `from` turns into `to`: a plain line, or a bullet into a box. */
function turnsInto(from: TextListType, to: TextListType): boolean {
  return from === 'NONE' || (from === 'UNORDERED' && to === 'CHECKLIST')
}

/** Typed list shorthand such as `- `, which specs read as Markdown of their own. */
export function createListShorthandActions(ctx: EditorContext, editing: ListShorthandEditing) {
  function shorthandOf(typed: string): ListShorthand | undefined {
    if (!typed.endsWith(' ')) return undefined
    const mark = typed.slice(0, -1)
    const checklist =
      ctx.state.documentKind === 'board' ? CHECKLIST_SHORTHANDS.get(mark) : undefined
    return checklist ?? LIST_SHORTHANDS.get(mark)
  }

  /**
   * After a typed space: turns the caret's line into the list its shorthand starts, the shorthand
   * gone, as one undo step after the typing before it. False when nothing turned.
   */
  function applyListShorthand(): boolean {
    const id = ctx.state.editingTextId
    const node = id ? ctx.graph.getNode(id) : undefined
    const editor = ctx.getTextEditor()
    const caret = editor?.caretIndex
    if (!node || !editor || caret == null || editor.hasSelection()) return false
    // Text on a path is one line of glyphs along it, with no room for a list's markers.
    if (node.textPathData || specBlockOf(ctx.graph, node)) return false
    const { text } = node
    const lineStart = text.lastIndexOf('\n', caret - 1) + 1
    const shorthand = shorthandOf(text.slice(lineStart, caret))
    const paragraph = paragraphIndexAt(text, lineStart)
    const from = node.textParagraphs[paragraph]?.listType ?? 'NONE'
    if (!shorthand || !turnsInto(from, shorthand.listType)) return false
    const shown = text.slice(0, lineStart) + text.slice(caret)
    const kept = paragraphStylesAfterEdit(node.textParagraphs, text, lineStart, caret, '')
    const listed = (style: TextParagraphStyle): TextParagraphStyle => {
      const next = withListType(style, shorthand.listType)
      return shorthand.checked ? { ...next, checked: true } : next
    }
    editing.runTextEditStep(() =>
      recordEdit(ctx, { label: 'Turn into list' }, () => {
        ctx.graph.updateNode(node.id, {
          text: shown,
          styleRuns: adjustRunsForDelete(node.styleRuns, lineStart, caret - lineStart),
          textParagraphs: paragraphStylesInRange(kept, shown, lineStart, lineStart, listed)
        })
      })
    )
    ctx.getTextEditor()?.setCaret(lineStart)
    editing.textSelectionChanged()
    ctx.requestRender()
    return true
  }

  return { applyListShorthand }
}
