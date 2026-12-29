import type { ComputedRef } from 'vue'

import type { Editor } from '@open-pencil/core'
import type { LayoutCounterAlign, SceneNode } from '@open-pencil/scene-graph'

/** Figma's auto layout settings, and the Auto gap between wrapped rows. Each is one undo step. */
export function createAdvancedLayoutActions({
  editor,
  node
}: {
  editor: Editor
  node: ComputedRef<SceneNode | null>
}) {
  function apply(changes: Partial<SceneNode>, label: string) {
    if (node.value) editor.updateNodeWithUndo(node.value.id, changes, label)
  }

  return {
    setStrokesIncluded(included: boolean) {
      apply({ strokesIncludedInLayout: included }, 'Change strokes in layout')
    },
    setFirstOnTop(firstOnTop: boolean) {
      apply({ itemReverseZIndex: firstOnTop }, 'Change canvas stacking')
    },
    /** Turning it off returns to top alignment, the one baseline sits in. */
    setBaselineAlign(enabled: boolean) {
      const counterAxisAlign: LayoutCounterAlign = enabled ? 'BASELINE' : 'MIN'
      apply({ counterAxisAlign }, 'Change text baseline alignment')
    },
    setRowsAuto(auto: boolean) {
      apply(
        { counterAxisAlignContent: auto ? 'SPACE_BETWEEN' : 'AUTO' },
        auto ? 'Set row gap to auto' : 'Set row gap to fixed'
      )
    }
  }
}
