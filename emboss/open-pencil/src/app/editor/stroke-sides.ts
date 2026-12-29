import { computed, ref, type Ref } from 'vue'

import type { SceneNode } from '@open-pencil/scene-graph'
import { SIDE_STROKE_TYPES } from '@open-pencil/scene-graph/node-defaults'

/** Whether the panel shows a weight for each side of a stroke, and the button that opens them. */
export function useStrokeSides(
  nodes: Readonly<Ref<readonly SceneNode[]>>,
  selectSide: (side: 'ALL' | 'CUSTOM') => void
) {
  const expanded = ref(false)
  /** Figma strokes each side apart only on rectangles, frames, components, and instances. */
  const offered = computed(
    () => nodes.value.length > 0 && nodes.value.every((node) => SIDE_STROKE_TYPES.has(node.type))
  )
  /**
   * The sides stay open from one layer to the next, but not on a layer with one weight all round:
   * its own weights are not drawn, so typing one would change nothing.
   */
  const shown = computed(
    () =>
      offered.value && expanded.value && nodes.value.every((node) => node.independentStrokeWeights)
  )

  /** Opening the sides gives every layer its own weight per side; closing strokes all sides again. */
  function toggle() {
    const next = !shown.value
    expanded.value = next
    if (next && nodes.value.some((node) => !node.independentStrokeWeights)) selectSide('CUSTOM')
    else if (!next && nodes.value.some((node) => node.independentStrokeWeights)) selectSide('ALL')
  }

  return { offered, shown, toggle }
}
