import { generatedFrameOwner } from '@open-pencil/scene-graph/generated'
import { overrideTarget } from '@open-pencil/scene-graph/instances'

import type { EditorContext } from '#core/editor/types'
import { resolveEditorProfile } from '#core/editor/views'

import type { EditSteps } from './typing-steps'

export type DeleteNodes = (nodeIds: Iterable<string>) => void

/**
 * Whether leaving an edit of `nodeId` takes the layer away, as in Figma: it is a text layer left
 * with no text. A sticky note, a shape, or a connector keeps its empty label, a copy in an
 * instance keeps its layer with empty text as its override, and so does a layer whose text a
 * component property sets, which each instance may fill.
 */
export function leavesNoText(ctx: EditorContext, nodeId: string): boolean {
  const node = ctx.graph.getNode(nodeId)
  if (node?.type !== 'TEXT' || node.text !== '' || ctx.undo.isReplaying) return false
  if (resolveEditorProfile(ctx.state).layerEdits !== 'all') return false
  if (generatedFrameOwner(ctx.graph, node)) return false
  if (node.componentPropertyReferences.some(({ field }) => field === 'TEXT')) return false
  const target = overrideTarget(ctx.graph, node)
  return !target || target.path.length === 0
}

/**
 * Removes a text layer left empty. One made for this edit goes with the step that made it, as if
 * it had never been drawn; any other is deleted in the step of the edit that emptied it, so one
 * undo brings it back with its text.
 */
export function removeEmptyText(
  ctx: EditorContext,
  nodeId: string,
  steps: EditSteps,
  deleteNodes: DeleteNodes
) {
  if (steps.newest !== null && steps.madeText && ctx.undo.takeBack(steps.newest)) {
    ctx.setSelectedIds(new Set([...ctx.state.selectedIds].filter((id) => ctx.graph.getNode(id))))
    return
  }
  deleteNodes([nodeId])
  const deleted = ctx.undo.peekUndo()?.id
  if (steps.newest !== null && deleted !== undefined) {
    ctx.undo.joinSteps(new Set([steps.newest, deleted]))
  }
}
