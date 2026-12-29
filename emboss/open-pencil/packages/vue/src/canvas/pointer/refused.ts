import { useEventListener } from '@vueuse/core'
import type { Ref } from 'vue'

import { resolveEditorProfile, type Editor } from '@open-pencil/core'
import type { Vector } from '@open-pencil/scene-graph/primitives'

/** How far a press moves, in pixels of the screen, before it counts as dragging a layer. */
const DRAG_DISTANCE = 4

/**
 * Reports the gestures that would have edited a read-only document: dragging a layer, and
 * double-clicking a selected text to type into it. Selecting and looking around pass.
 */
export function useRefusedGestures(
  canvasRef: Ref<HTMLCanvasElement | null>,
  editor: Editor,
  /** Whether the press already moves something else, such as a marquee or the view. */
  isDragging: () => boolean
): void {
  let pressed: Vector | null = null
  /** The text selected before the press, which a double-click would open. */
  let text: string | null = null

  function selectedText(): string | null {
    const node = editor.getSelectedNode()
    return node?.type === 'TEXT' ? node.id : null
  }

  // On the way down to the canvas, before the press selects anything.
  useEventListener(canvasRef, 'mousedown', () => (text = selectedText()), { capture: true })
  useEventListener(canvasRef, 'mousedown', (event: MouseEvent) => {
    pressed = null
    const { activeTool, selectedIds } = editor.state
    if (event.button !== 0 || activeTool !== 'SELECT' || isDragging()) return
    if (resolveEditorProfile(editor.state).pointer === 'pan') return
    if (event.detail === 2 && text !== null && text === selectedText()) editor.reportRefusedEdit()
    else if (selectedIds.size > 0) pressed = { x: event.clientX, y: event.clientY }
  })
  useEventListener(canvasRef, 'mousemove', (event: MouseEvent) => {
    if (!pressed) return
    if ((event.buttons & 1) === 0) pressed = null
    else if (Math.hypot(event.clientX - pressed.x, event.clientY - pressed.y) >= DRAG_DISTANCE) {
      pressed = null
      editor.reportRefusedEdit()
    }
  })
}
