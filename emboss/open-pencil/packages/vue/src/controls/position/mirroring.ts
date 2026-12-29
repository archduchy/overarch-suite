import { computed } from 'vue'

import { pointsOfSelection } from '@open-pencil/core/vector'
import type { HandleMirroring } from '@open-pencil/scene-graph'

import { MIXED } from '#vue/controls/node-props/helpers'
import { useEditor } from '#vue/editor/context'

/**
 * The handle mirroring of the points selected in vector edit mode, and of those whose handles are:
 * pressing or dragging a handle selects it instead of its point, and Figma keeps the control.
 */
export function useHandleMirroring() {
  const editor = useEditor()
  /** Undefined when no point or handle is selected, which hides the control. */
  const mirroring = computed((): HandleMirroring | typeof MIXED | undefined => {
    // Selecting points only repaints, and the edit state itself is not reactive.
    void editor.state.renderVersion
    const es = editor.state.nodeEditState
    if (!es) return undefined
    const points = pointsOfSelection(es.selectedVertexIndices, es.selectedHandles, es.segments)
    if (points.size === 0) return undefined
    const modes = new Set(
      [...points].map((index) => es.vertices.at(index)?.handleMirroring ?? 'NONE')
    )
    return modes.size === 1 ? [...modes][0] : MIXED
  })

  return {
    mirroring,
    setMirroring: (mode: HandleMirroring) => editor.nodeEditSetMirroring(mode)
  }
}
