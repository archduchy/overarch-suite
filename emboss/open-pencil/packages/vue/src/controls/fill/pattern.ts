import type { SceneGraph, SceneNode } from '@open-pencil/scene-graph'

/** The most layers the source list offers; the current page's come first. */
const MAX_PATTERN_SOURCES = 500

/**
 * The layers a pattern can tile: those on the current page, then components elsewhere. The layers
 * being filled and the ones holding them are left out, as a pattern cannot draw itself.
 */
export function patternSourceLayers(
  graph: SceneGraph,
  pageId: string,
  filledIds: Iterable<string>
): SceneNode[] {
  const excluded = new Set<string>()
  for (const id of filledIds) {
    let node = graph.getNode(id)
    while (node && !excluded.has(node.id)) {
      excluded.add(node.id)
      node = node.parentId ? graph.getNode(node.parentId) : undefined
    }
  }
  const sources = new Map<string, SceneNode>()
  const offer = (node: SceneNode) => {
    if (sources.size >= MAX_PATTERN_SOURCES || excluded.has(node.id) || node.internalOnly) return
    if (node.width > 0 && node.height > 0) sources.set(node.id, node)
  }
  const queue = [...graph.getChildren(pageId)]
  for (let index = 0; index < queue.length && sources.size < MAX_PATTERN_SOURCES; index++) {
    offer(queue[index])
    for (const child of graph.getChildren(queue[index].id)) queue.push(child)
  }
  for (const node of graph.getAllNodes()) {
    if (node.type === 'COMPONENT') offer(node)
  }
  return [...sources.values()]
}
