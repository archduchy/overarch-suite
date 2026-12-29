import type { SceneGraph } from './graph'
import { lineage } from './lineage'

/** The layers whose parents lead back to them, one list for each loop. */
function parentLoops(graph: SceneGraph): string[][] {
  const loops: string[][] = []
  const checked = new Set<string>([graph.rootId])
  for (const node of graph.getAllNodes()) {
    if (node.childIds.length === 0 || checked.has(node.id)) continue
    const path = new Set<string>()
    let current = graph.getNode(node.id)
    while (current && !checked.has(current.id) && !path.has(current.id)) {
      path.add(current.id)
      current = current.parentId ? graph.getNode(current.parentId) : undefined
    }
    if (current && path.has(current.id)) loops.push(lineage(graph, current).map(({ id }) => id))
    for (const id of path) checked.add(id)
  }
  return loops
}

/**
 * Hangs layers that name each other as parent, or one naming itself, from the first page again,
 * and returns those it moved. They hang from no page, so nobody could see, select, or delete them,
 * and a walk down through their children would never end. One layer of each loop moves, the one
 * with the lowest id, so everybody who opens the same document gets the same layers; the others
 * stay inside it. A document without pages keeps them under its root.
 */
export function openParentLoops(graph: SceneGraph): string[] {
  return parentLoops(graph).map((loop) => {
    const id = loop.reduce((lowest, each) => (each < lowest ? each : lowest))
    const home = graph.getPages().at(0)?.id ?? graph.rootId
    graph.insertChildAt(id, home, Infinity)
    return id
  })
}
