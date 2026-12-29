import type { Ref } from 'vue'

import { editsHandlesOnly, VECTOR_EDIT_TOOLS, type Editor } from '@open-pencil/core'

import {
  finishBend,
  handleBendHandleMove,
  resolveBendTargetHandle
} from '#vue/canvas/vector-input/bend'
import type { DragState } from '#vue/shared/input/types'
import {
  finishBendSegment,
  finishNodeEditMarquee,
  hitTestEditHandle,
  hitTestEditRegion,
  isEndpoint,
  finishPartClick,
  NODE_HIT_THRESHOLD,
  reshapesPath
} from '#vue/shared/input/vector'

export function updateNodeEditHover(editor: Editor, cx: number, cy: number): boolean {
  const state = editor.getNodeEditState()
  if (!state) return false
  // Tools of the path's own show where they act themselves.
  const ownTool = VECTOR_EDIT_TOOLS.has(editor.state.activeTool)
  const hit = ownTool ? null : hitTestEditHandle(editor, cx, cy)
  const previous = state.hoveredHandleInfo
  if (hit) {
    if (
      !previous ||
      previous.segmentIndex !== hit.segmentIndex ||
      previous.tangentField !== hit.tangentField
    ) {
      state.hoveredHandleInfo = { segmentIndex: hit.segmentIndex, tangentField: hit.tangentField }
      editor.requestRepaint()
    }
  } else if (previous) {
    state.hoveredHandleInfo = null
    editor.requestRepaint()
  }
  // The region under the pointer is hatched, as in Figma, unless a handle is under it or regions
  // take no press because only handles may change.
  const es = editor.getNodeEditState()
  const takesNoRegion = hit || ownTool || editsHandlesOnly(editor.state)
  const region = takesNoRegion ? null : hitTestEditRegion(editor, cx, cy)
  if (es && (es.hoveredRegion ?? null) !== region) {
    es.hoveredRegion = region
    editor.requestRepaint()
  }
  return true
}

export { handleBendHandleMove, resolveBendTargetHandle }

export function handleNodeEditPointerUp(drag: Ref<DragState | null>, editor: Editor): boolean {
  const current = drag.value
  if (!current) return false
  if (current.type === 'bend-handle') {
    finishBend(current, editor)
    editor.setSnapGuides([])
    // A click curves a corner or takes a curve's handles away; a drag that never started the
    // bend leaves them, as in Figma.
    if (current.lockedMode === null && !current.moved) {
      editor.nodeEditBendClick(current.vertexIndex)
    }
    editor.commitNodeEditChanges()
    drag.value = null
    return true
  }
  if (current.type === 'bend-segment') {
    finishBendSegment(current, editor)
    editor.commitNodeEditChanges()
    drag.value = null
    return true
  }
  if (current.type === 'edit-node') {
    editor.setSnapGuides([])
    finishPartClick(current, editor)
    const state = editor.getNodeEditState()
    if (state && current.origPositions.size === 1) {
      const [draggedIndex] = current.origPositions.keys()
      if (isEndpoint(draggedIndex, state.segments)) {
        const vertex = state.vertices[draggedIndex]
        const threshold = NODE_HIT_THRESHOLD / editor.state.zoom
        for (let index = 0; index < state.vertices.length; index++) {
          if (index === draggedIndex || !isEndpoint(index, state.segments)) continue
          const target = state.vertices[index]
          if (Math.hypot(vertex.x - target.x, vertex.y - target.y) < threshold) {
            editor.nodeEditConnectEndpoints(draggedIndex, index)
            break
          }
        }
      }
    }
    editor.commitNodeEditChanges()
    drag.value = null
    return true
  }
  if (current.type === 'edit-marquee') {
    finishNodeEditMarquee(editor)
    drag.value = null
    return true
  }
  if (current.type === 'edit-handle') {
    editor.setSnapGuides([])
    editor.commitNodeEditChanges()
    drag.value = null
    return true
  }
  return false
}

/** Abandons a drag on a path being edited: puts dragged points back, or drops the marquee. */
export function cancelNodeEditDrag(current: DragState | null, editor: Editor) {
  if (reshapesPath(current)) editor.cancelGesture()
  if (current?.type === 'edit-marquee') editor.setMarquee(null)
}
