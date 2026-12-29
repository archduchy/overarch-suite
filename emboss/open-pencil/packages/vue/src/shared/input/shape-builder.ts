import type { Editor } from '@open-pencil/core'

import type { DragState } from '#vue/shared/input/types'

/**
 * A press of the Shape builder: a drag across the selected shapes joins the areas it passes, or
 * with `subtract` takes them away, and a click does so to one. False off the shapes.
 */
export function startShapeBuilderDrag(
  cx: number,
  cy: number,
  subtract: boolean,
  editor: Editor,
  setDrag: (d: DragState) => void
): boolean {
  if (!editor.shapeBuilderBegin(cx, cy)) return false
  setDrag({
    type: 'vector-tool',
    update: (point) => editor.shapeBuilderDrag(point.cx, point.cy),
    commit: () => void editor.shapeBuilderEnd(subtract),
    cancel: () => editor.shapeBuilderCancel()
  })
  return true
}
