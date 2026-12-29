import type { Editor } from '@open-pencil/core'
import type { TextRange } from '@open-pencil/core/text'

import { canvasToLocalPoint, getPointerCoords } from '#vue/shared/input/geometry'

/** The underlined word a pointer is over in the text being edited, on any of the lines it is on. */
export function misspelledRangeAt(
  store: Editor,
  canvas: HTMLCanvasElement | null,
  event: MouseEvent
): TextRange | null {
  const { textEditor } = store
  const { editingTextId } = store.state
  if (!textEditor || !editingTextId) return null
  const { cx, cy } = getPointerCoords(event, canvas, store)
  const { lx, ly } = canvasToLocalPoint(cx, cy, editingTextId, store)
  const underPointer = ([start, end]: TextRange) =>
    textEditor
      .getRangeRects(start, end, 'Max')
      .some(({ x, y, width, height }) => lx >= x && lx <= x + width && ly >= y && ly <= y + height)
  return textEditor.getMisspelledRanges().find(underPointer) ?? null
}
