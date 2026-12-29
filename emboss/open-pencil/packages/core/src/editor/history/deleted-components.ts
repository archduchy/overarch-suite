import { isEqual, omit, pickBy } from 'es-toolkit'

import type { SceneGraph, SceneNode } from '@open-pencil/scene-graph'
import { keepUsedMainComponents } from '@open-pencil/scene-graph/instances'
import { createDefaultNode } from '@open-pencil/scene-graph/node-defaults'

import type { StoredLayer } from './document-change'

/**
 * Whether a layer belongs to a deleted main component the internal page keeps for its instances.
 * A page opened after the deletion builds one there, under the ids its layers had.
 */
export function isInKeptComponent(graph: SceneGraph, id: string): boolean {
  return !!graph.closest(id, (node) => {
    const parent = node.parentId ? graph.getNode(node.parentId) : undefined
    return node.deletedFrom.length > 0 && parent?.type === 'CANVAS' && parent.internalOnly
  })
}

/**
 * Deletes layers, except the main components among them that an instance elsewhere still uses,
 * which stay on the internal page as a deletion by hand leaves them.
 */
export function deleteUnusedLayers(graph: SceneGraph, ids: readonly string[]): void {
  const kept = keepUsedMainComponents(graph, ids)
  for (const id of ids) if (!kept.has(id)) graph.deleteNode(id)
}

/**
 * Gives a layer the internal page keeps the fields `stored` has, in place, so the instances and
 * layers that name it keep doing so. Its parent and the order of its layers come with the step's
 * child lists; layers in it the step does not bring back are deleted, as they were gone before it.
 */
export function restoreKeptLayer(
  graph: SceneGraph,
  live: SceneNode,
  stored: StoredLayer,
  restoredIds: ReadonlySet<string>
): void {
  deleteUnusedLayers(
    graph,
    live.childIds.filter((id) => !restoredIds.has(id))
  )
  const { parentId: _parentId, childIds: _childIds, ...fields } = structuredClone(stored)
  const target = omit(
    createDefaultNode(() => stored.id, stored.type, fields),
    ['parentId', 'childIds']
  )
  const changes = pickBy(target, (value, key) => !isEqual(value, live[key]))
  const absent = (Object.keys(live) as (keyof SceneNode)[]).filter(
    (key) => key !== 'parentId' && key !== 'childIds' && !Object.hasOwn(target, key)
  )
  graph.restoreNodeProperties(live.id, changes, absent)
}
