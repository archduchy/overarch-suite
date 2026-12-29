import { computed } from 'vue'

import { arcOf } from '@open-pencil/core/geometry'
import type { ArcData, SceneNode } from '@open-pencil/scene-graph'

import { useNodePreview } from '#vue/controls/node-preview/use'
import { MIXED, type MixedValue } from '#vue/controls/node-props/helpers'
import { useEditor } from '#vue/editor/context'
import { useSceneComputed } from '#vue/internal/scene-computed'

export type ArcField = 'start' | 'sweep' | 'ratio'

const FULL_TURN = 2 * Math.PI

function oneDecimal(value: number): number {
  return Math.round(value * 10) / 10 || 0
}

/** A field's value as Figma shows it: the start in degrees, the sweep and ratio in percent. */
export function arcFieldValue(node: SceneNode, field: ArcField): number {
  const { startingAngle, endingAngle, innerRadius } = arcOf(node)
  if (field === 'start') return oneDecimal((startingAngle * 180) / Math.PI)
  if (field === 'sweep') return oneDecimal(((endingAngle - startingAngle) / FULL_TURN) * 100)
  return oneDecimal(innerRadius * 100)
}

/**
 * The fields typing a value sets. A new start turns the whole arc; the outline a `.fig` stored for
 * the old arc is dropped, as dragging the canvas handles does.
 */
export function arcFieldChanges(
  node: SceneNode,
  field: ArcField,
  value: number
): Partial<SceneNode> {
  const arc: ArcData = { ...arcOf(node) }
  const sweep = arc.endingAngle - arc.startingAngle
  if (field === 'start') {
    arc.startingAngle = ((((value % 360) + 360) % 360) * Math.PI) / 180
    arc.endingAngle = arc.startingAngle + sweep
  } else if (field === 'sweep') {
    arc.endingAngle = arc.startingAngle + (Math.min(Math.max(value, -100), 100) / 100) * FULL_TURN
  } else {
    arc.innerRadius = Math.min(Math.max(value, 0), 100) / 100
  }
  return { arcData: arc, fillGeometry: [], strokeGeometry: [] }
}

/** Start, Sweep and Ratio for a selection made of ellipses only. Locked ones are not changed. */
export function useArcControls() {
  const editor = useEditor()
  const preview = useNodePreview(editor)
  const ellipses = useSceneComputed(() => {
    const nodes = editor.getSelectedNodes()
    return nodes.every((node) => node.type === 'ELLIPSE') ? nodes : []
  })

  function shared(field: ArcField): MixedValue<number> {
    const values = ellipses.value.map((node) => arcFieldValue(node, field))
    return values.every((value) => value === values[0]) ? (values[0] ?? 0) : MIXED
  }

  function update(field: ArcField, value: number) {
    preview.update(
      ellipses.value.filter((node) => !node.locked).map((node) => node.id),
      (id) => {
        const node = editor.graph.getNode(id)
        return node ? arcFieldChanges(node, field, value) : {}
      },
      `Change arc ${field}`
    )
  }

  return {
    active: computed(() => ellipses.value.length > 0),
    start: computed(() => shared('start')),
    sweep: computed(() => shared('sweep')),
    ratio: computed(() => shared('ratio')),
    update,
    commit: preview.commit,
    cancel: preview.cancel
  }
}
