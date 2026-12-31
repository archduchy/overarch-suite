import type { Editor } from '@open-pencil/core'
import type { SceneGraph, SceneNode } from '@open-pencil/scene-graph'
import { findInstanceAncestor } from '@open-pencil/scene-graph/instances'
import { paintOrder } from '@open-pencil/scene-graph/layout'
import { clippedChildren, isVisibleMask } from '@open-pencil/scene-graph/masks'
import { isClippedToBelow, withClipToBelow } from '@open-pencil/scene-graph/pictures'

/** What the clip command does to a selection: which layers it clips, or lets go again. */
export interface ClipChange {
  ids: readonly string[]
  isClipped: boolean
}

/** Whether there is a layer right below that this one could be drawn inside of. */
function hasLayerBelow(graph: SceneGraph, node: SceneNode): boolean {
  const parent = node.parentId ? graph.getNode(node.parentId) : undefined
  if (!parent || node.type === 'SLICE' || isVisibleMask(node)) return false
  // A slice draws nothing, so what is above it is clipped to what is below it.
  const row = paintOrder(parent).filter((id) => graph.getNode(id)?.type !== 'SLICE')
  const below = graph.getNode(row[row.indexOf(node.id) - 1] ?? '')
  return below !== undefined && !isVisibleMask(below)
}

/** A layer inside an instance is clipped as its component's own layer is. */
const followsComponent = (graph: SceneGraph, { parentId }: SceneNode) =>
  parentId !== null && findInstanceAncestor(graph, parentId) !== undefined

/**
 * Clips every one of the layers that has a layer right below it; once they all are, it lets them
 * go. Null when there is nothing to do.
 */
export function clipChange(graph: SceneGraph, nodes: readonly SceneNode[]): ClipChange | null {
  const own = nodes.filter((node) => !followsComponent(graph, node))
  const open = own.filter((node) => !isClippedToBelow(node) && hasLayerBelow(graph, node))
  if (open.length > 0) return { ids: open.map(({ id }) => id), isClipped: true }
  const held = own.filter(isClippedToBelow)
  return held.length > 0 ? { ids: held.map(({ id }) => id), isClipped: false } : null
}

/** Clips the layers to the ones below them, or lets them go again, as one undo step. */
export function toggleClip(editor: Editor, nodes: readonly SceneNode[]): void {
  const change = clipChange(editor.graph, nodes)
  if (!change) return
  const label = change.isClipped ? 'Clip to layer below' : 'Stop clipping'
  editor.editTogether(label, () => {
    for (const id of change.ids) {
      const node = editor.graph.getNode(id)
      if (!node) continue
      const pluginData = withClipToBelow(node, change.isClipped)
      editor.updateNodeWithUndo(id, { pluginData }, label)
    }
  })
}

/** Whether a layer is drawn only inside the one below it right now. */
export function isClippedNow(graph: SceneGraph, id: string): boolean {
  const node = graph.getNode(id)
  const parent = node?.parentId ? graph.getNode(node.parentId) : undefined
  if (!node || !parent || !isClippedToBelow(node)) return false
  return clippedChildren(graph, paintOrder(parent))?.clipped.has(id) ?? false
}
