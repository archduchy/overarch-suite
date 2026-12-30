import { useEventListener } from '@vueuse/core'
import type { Ref } from 'vue'

import type { Editor } from '@open-pencil/core'
import type { SceneNode } from '@open-pencil/scene-graph'
import { computeAbsoluteBounds } from '@open-pencil/scene-graph/geometry'

/** How far to the side of the selection the menu opens. */
const GAP = 8

type View = { panX: number; panY: number; zoom: number }
type Box = { left: number; top: number; width: number; height: number }

/**
 * Where the canvas menu opens for the keyboard: beside the selection's top right corner, kept
 * inside the canvas when the selection runs past it.
 */
export function menuPointBeside(
  bounds: { x: number; y: number; width: number },
  view: View,
  canvas: Box
) {
  const clamp = (value: number, size: number) => Math.min(Math.max(value, 0), Math.max(size - 1, 0))
  const x = (bounds.x + bounds.width) * view.zoom + view.panX + GAP
  const y = bounds.y * view.zoom + view.panY
  return {
    clientX: canvas.left + clamp(x, canvas.width),
    clientY: canvas.top + clamp(y, canvas.height)
  }
}

export function isMenuKey(event: KeyboardEvent) {
  if (event.ctrlKey || event.metaKey || event.altKey) return false
  return event.key === 'ContextMenu' || (event.key === 'F10' && event.shiftKey)
}

/**
 * Shift+F10 and the menu key open the canvas menu for the selected layers, whether or not the
 * canvas was ever clicked. A panel with the focus keeps its own menu.
 */
export function useKeyboardCanvasMenu(
  canvasRef: Ref<HTMLCanvasElement | null>,
  editor: Editor,
  view: () => View,
  isActive: () => boolean
) {
  const fromKeys = new WeakSet<Event>()
  useEventListener('keydown', (event: KeyboardEvent) => {
    const canvas = canvasRef.value
    if (!canvas || !isActive() || !isMenuKey(event) || event.defaultPrevented) return
    if (event.target !== document.body && event.target !== canvas) return
    const nodes: SceneNode[] = editor.getSelectedNodes()
    if (nodes.length === 0 || editor.state.editingTextId) return
    event.preventDefault()
    const bounds = computeAbsoluteBounds(nodes, (id) => editor.graph.getAbsolutePosition(id))
    const point = menuPointBeside(bounds, view(), canvas.getBoundingClientRect())
    canvas.focus()
    const open = new MouseEvent('contextmenu', {
      ...point,
      button: 2,
      bubbles: true,
      cancelable: true
    })
    fromKeys.add(open)
    canvas.dispatchEvent(open)
  })
  /** Whether the menu was asked for by key, so what is selected stays selected. */
  return { openedByKey: (event: Event) => fromKeys.has(event) }
}
