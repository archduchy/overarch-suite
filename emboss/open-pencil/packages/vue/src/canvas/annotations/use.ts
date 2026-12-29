import { useEventListener } from '@vueuse/core'
import { computed, onScopeDispose, shallowRef, type Ref } from 'vue'

import { resolveEditorProfile, type Editor } from '@open-pencil/core'
import type { PlacedAnnotation } from '@open-pencil/core/canvas'

export interface CanvasAnnotationOptions {
  /** Note or measurement under a point in canvas-element CSS pixels; `useCanvas()` returns one. */
  hitTest: (screenX: number, screenY: number) => PlacedAnnotation | null
  /** Called on a primary click on one, before it opens. */
  onActivate?: () => void
}

/**
 * Makes the notes and measurements drawn on the canvas clickable with the Move tool: hovering
 * highlights one and a click opens it. Listeners run in the capture phase, so the click never
 * starts a selection drag.
 */
export function useCanvasAnnotations(
  canvasRef: Ref<HTMLCanvasElement | null>,
  editor: Editor,
  options: CanvasAnnotationOptions
) {
  const hovered = shallowRef<PlacedAnnotation | null>(null)

  function annotationAt(event: MouseEvent): PlacedAnnotation | null {
    const canvas = canvasRef.value
    const { activeTool, editingTextId, nodeEditState } = editor.state
    if (!canvas || activeTool !== 'SELECT' || editingTextId || nodeEditState) return null
    if (!resolveEditorProfile(editor.state).editChrome) return null
    const rect = canvas.getBoundingClientRect()
    return options.hitTest(event.clientX - rect.left, event.clientY - rect.top)
  }

  function hover(placed: PlacedAnnotation | null): void {
    hovered.value = placed
    editor.setAnnotationHover(placed?.ref ?? null)
  }

  function onMouseMove(event: MouseEvent) {
    hover(event.buttons === 0 ? annotationAt(event) : null)
    const ref = hovered.value?.ref
    if (!ref) return
    editor.setHoveredNode(ref.kind === 'annotation' ? ref.nodeId : null)
    event.stopImmediatePropagation()
  }

  function onMouseDown(event: MouseEvent) {
    if (event.button !== 0) return
    const placed = annotationAt(event)
    if (!placed) return
    event.preventDefault()
    event.stopImmediatePropagation()
    options.onActivate?.()
    if (placed.ref.kind === 'annotation') editor.select([placed.ref.nodeId])
    editor.openAnnotation(placed.ref)
  }

  useEventListener(canvasRef, 'mousemove', onMouseMove, { capture: true })
  useEventListener(canvasRef, 'mousedown', onMouseDown, { capture: true })
  useEventListener(canvasRef, 'mouseleave', () => hover(null))
  // What was under the pointer moves away, and an open editor's place with it.
  const stopViewport = editor.onEditorEvent('viewport:changed', () => hover(null))
  onScopeDispose(stopViewport)

  return { cursor: computed(() => (hovered.value ? 'pointer' : null)) }
}
