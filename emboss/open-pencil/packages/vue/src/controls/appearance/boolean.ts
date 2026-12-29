import { computed } from 'vue'

import type { SceneNode } from '@open-pencil/scene-graph'

import { MIXED, type MixedValue } from '#vue/controls/node-props/helpers'
import { useEditor } from '#vue/editor/context'
import { useSceneComputed } from '#vue/internal/scene-computed'

export type BooleanOperationType = NonNullable<SceneNode['booleanOperation']>

/** The name a boolean group gets from its operation, which follows the operation until renamed. */
const DEFAULT_NAMES: Record<BooleanOperationType, string> = {
  UNION: 'Union',
  SUBTRACT: 'Subtract',
  INTERSECT: 'Intersect',
  EXCLUDE: 'Exclude'
}

/** The operation of a selection made of boolean groups only, and changing it in one undo step. */
export function useBooleanOperationType() {
  const editor = useEditor()
  const groups = useSceneComputed(() => {
    const nodes = editor.getSelectedNodes()
    return nodes.every((node) => node.type === 'BOOLEAN_OPERATION') ? nodes : []
  })
  const operation = computed<MixedValue<BooleanOperationType>>(() => {
    const values = groups.value.map((node) => node.booleanOperation ?? 'UNION')
    return values.every((value) => value === values[0]) ? (values[0] ?? 'UNION') : MIXED
  })

  function setOperation(next: BooleanOperationType) {
    const targets = groups.value.filter(
      (node) => !node.locked && (node.booleanOperation ?? 'UNION') !== next
    )
    if (targets.length === 0) return
    editor.undo.runBatch('Change boolean operation', () => {
      for (const node of targets) {
        const renamed = node.name === DEFAULT_NAMES[node.booleanOperation ?? 'UNION']
        editor.updateNodeWithUndo(
          node.id,
          { booleanOperation: next, ...(renamed && { name: DEFAULT_NAMES[next] }) },
          'Change boolean operation'
        )
      }
    })
    editor.requestRender()
  }

  return { active: computed(() => groups.value.length > 0), operation, setOperation }
}
