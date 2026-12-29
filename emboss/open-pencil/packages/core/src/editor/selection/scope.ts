import type { SceneGraph } from '@open-pencil/scene-graph'
import { generatedFrameOwner } from '@open-pencil/scene-graph/generated'

import type { EditorState } from '#core/editor/types'
import { canvasRootId } from '#core/editor/views'

/**
 * The containers whose layers Select all takes: those the selected layers lie in, or with none
 * selected the entered container, or else what the canvas shows.
 */
export function selectAllScope(
  graph: SceneGraph,
  state: Pick<
    EditorState,
    'selectedIds' | 'enteredContainerId' | 'focusedSlideId' | 'currentPageId'
  >
): string[] {
  const parents = new Set<string>()
  for (const id of state.selectedIds) {
    const node = graph.getNode(id)
    const layer = node && (generatedFrameOwner(graph, node) ?? node)
    if (layer?.parentId) parents.add(layer.parentId)
  }
  if (parents.size > 0) return [...parents]
  const entered = state.enteredContainerId ? graph.getNode(state.enteredContainerId) : undefined
  return [entered?.id ?? canvasRootId(graph, state)]
}
