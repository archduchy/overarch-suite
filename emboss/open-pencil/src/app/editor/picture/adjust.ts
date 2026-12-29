import type { Fill } from '@open-pencil/scene-graph'

import type { EditorStore } from '@/app/editor/active-store'

import type { ShownPicture } from './shown'

const LABEL = 'Adjust picture'

/** Counted across every opening of the sliders: steps with the same number would become one. */
let visit = 0

/**
 * Writes what the adjustment sliders say to the picture `shown` gives. A drag is one undo step,
 * and so are the keys pressed on one visit to a slider.
 */
export function createPictureAdjuster(store: EditorStore, shown: () => ShownPicture) {
  let dragging = false
  let preview: ReturnType<EditorStore['beginNodePreview']> | null = null

  function update(fill: Fill) {
    const { node, index } = shown()
    const changes = { fills: node.fills.with(index, fill) }
    if (dragging) {
      preview ??= store.beginNodePreview(LABEL)
      preview.update(node.id, changes)
      return
    }
    store.editTogether(
      LABEL,
      () => store.updateNodeWithUndo(node.id, changes, LABEL),
      `picture-adjust:${node.id}:${visit}`
    )
  }

  function reset() {
    const { node, index, fill } = shown()
    const fills = node.fills.with(index, { ...fill, filters: undefined })
    store.updateNodeWithUndo(node.id, { fills }, 'Reset adjustments')
  }

  return {
    update,
    reset,
    /** A slider was reached: the keys pressed from here on are a step of their own. */
    startVisit() {
      visit++
    },
    startDrag() {
      dragging = true
    },
    endDrag() {
      dragging = false
      preview?.commit()
      preview = null
    }
  }
}

/** Keeps an arrow key a slider used from also moving the layer, which the editor does on `window`. */
export function keepArrowKeys(event: Pick<KeyboardEvent, 'key' | 'stopPropagation'>): void {
  if (event.key.startsWith('Arrow')) event.stopPropagation()
}
