import { getNodeEditCapability, resolveEditorProfile } from '@open-pencil/core'
import type { SceneNode } from '@open-pencil/scene-graph'

import type { EditorStore } from '@/app/editor/active-store'

/**
 * How an edit asked for in words went: `done`, or why nothing changed. `already` means the layers
 * were like that before, `apart` that they sit in different places, and `unsuited` that the
 * picked layers cannot take the edit, as a slide cannot be moved.
 */
export type AskOutcome =
  | 'done'
  | 'already'
  | 'nothing-picked'
  | 'locked'
  | 'view-only'
  | 'apart'
  | 'unsuited'

/** Whether layers may be changed here at all; not in a view-only document or on a host's lock. */
export function layersMayChange(store: EditorStore): boolean {
  return resolveEditorProfile(store.state).layerEdits === 'all'
}

/** The selected layers, leaving out those inside another selected one, which go along with it. */
function outermostPicked(store: EditorStore): SceneNode[] {
  const { selectedIds } = store.state
  return store
    .getSelectedNodes()
    .filter(
      (node) =>
        !node.parentId ||
        !store.graph.closest(node.parentId, (around) => selectedIds.has(around.id))
    )
}

/** Whether this layer may change: not locked itself or by one around it, nor from a library. */
export function mayEdit(store: EditorStore, node: SceneNode): boolean {
  return (
    !store.graph.closest(node.id, (layer) => layer.locked) &&
    getNodeEditCapability(store.graph, node.id).editable
  )
}

/**
 * Runs `edit` on the picked layers that may change and that `suits` takes, or says why there are
 * none. Locked layers stay as they are when others are picked with them.
 */
export function editPicked(
  store: EditorStore,
  suits: (node: SceneNode) => boolean,
  edit: (nodes: SceneNode[]) => AskOutcome
): AskOutcome {
  if (!layersMayChange(store)) return 'view-only'
  const picked = outermostPicked(store)
  if (picked.length === 0) return 'nothing-picked'
  const free = picked.filter((node) => mayEdit(store, node))
  if (free.length === 0) return 'locked'
  const suited = free.filter(suits)
  return suited.length > 0 ? edit(suited) : 'unsuited'
}
