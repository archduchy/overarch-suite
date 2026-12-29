import type { SceneGraph, SceneNode } from '@open-pencil/scene-graph'
import { isInstanceLayerId } from '@open-pencil/scene-graph/instances'

const parentOf = (graph: SceneGraph, node: SceneNode): SceneNode | undefined =>
  node.parentId ? graph.nodes.get(node.parentId) : undefined

/**
 * The layers that hang from nothing: those whose parent is gone, and one of each ring of layers
 * that hold each other, the one with the lowest ID so that every save picks the same.
 */
function homelessLayers(graph: SceneGraph): SceneNode[] {
  const homeless: SceneNode[] = []
  const settled = new Set<SceneNode>()
  for (const node of graph.nodes.values()) {
    const path = new Set<SceneNode>()
    let current: SceneNode | undefined = node
    while (current && !settled.has(current) && !path.has(current)) {
      path.add(current)
      const parent: SceneNode | undefined =
        current.id === graph.rootId ? undefined : parentOf(graph, current)
      if (!parent && current.id !== graph.rootId) homeless.push(current)
      current = parent
    }
    if (current && path.has(current)) {
      const ring = [...path].slice([...path].indexOf(current))
      homeless.push(ring.reduce((first, next) => (comesBefore(next, first) ? next : first)))
    }
    for (const seen of path) settled.add(seen)
  }
  return homeless
}

const comesBefore = (left: SceneNode, right: SceneNode) =>
  left.id.localeCompare(right.id, 'en', { numeric: true }) < 0

/**
 * Whether some layer does not hang from the document through its parents, once: two people who each
 * move a layer into the other's leave a ring no page holds.
 */
export function hasTreeFaults(graph: SceneGraph): boolean {
  const found = new Set([graph.rootId])
  // What is added while the loop runs is reached by it too.
  for (const id of found)
    for (const childId of graph.nodes.get(id)?.childIds ?? []) {
      if (found.has(childId) || graph.nodes.get(childId)?.parentId !== id) return true
      found.add(childId)
    }
  return found.size !== graph.nodes.size
}

/** Hangs every layer from the document, on the first page where nothing else holds it. */
export function repairTree(graph: SceneGraph): void {
  const page = graph.getPages().at(0)
  for (const layer of homelessLayers(graph)) {
    const holder = layer.type === 'CANVAS' ? graph.getNode(graph.rootId) : page
    // The copies in an instance come back from its component.
    if (isInstanceLayerId(layer.id) || !holder) graph.nodes.delete(layer.id)
    else layer.parentId = holder.id
  }
  const children = new Map<string, Set<string>>()
  const place = (child: SceneNode | undefined, parentId: string) => {
    if (!child || child.id === graph.rootId || child.parentId !== parentId) return
    const siblings = children.get(parentId) ?? new Set()
    children.set(parentId, siblings.add(child.id))
  }
  for (const node of graph.nodes.values())
    for (const id of node.childIds) place(graph.nodes.get(id), node.id)
  // What no list names follows what its parent lists.
  for (const node of graph.nodes.values()) place(node, node.parentId ?? '')
  for (const node of graph.nodes.values()) node.childIds = [...(children.get(node.id) ?? [])]
}
