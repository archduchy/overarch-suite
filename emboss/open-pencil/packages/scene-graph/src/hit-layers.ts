import { hitsConnectorLine } from './connectors/hit'
import type { SceneGraph } from './graph'
import {
  CONTAINER_TYPES,
  containsPoint,
  hitsLeaf,
  on,
  reachableChildren,
  SLIDE_HOLDER_TYPES,
  walkOf,
  type DrawnPoint,
  type HitWalk
} from './hit-test'
import type { SceneNode } from './types'

export interface LayersAtOptions {
  /** Canvas units a leaf layer's box grows by, as for a click. */
  pad?: number
  /** Where layers are drawn when that is not where they rest; see `SelectableHitOptions.drawn`. */
  drawn?: DrawnPoint
  /** The most layers to list. */
  limit?: number
}

function hitsLeafLayer(
  graph: SceneGraph,
  px: number,
  py: number,
  node: SceneNode,
  walk: HitWalk
): boolean {
  const at = on(walk, node, px, py)
  return node.type === 'CONNECTOR'
    ? hitsConnectorLine(graph, node, at.x, at.y, walk.pad)
    : hitsLeaf(graph, at.x, at.y, node, walk.transformCache, walk.pad)
}

/** Whether a container is under the point: by its box, or, for a group, by a layer in it. */
function holdsPoint(
  graph: SceneGraph,
  px: number,
  py: number,
  node: SceneNode,
  walk: HitWalk,
  insideHit: boolean
): boolean {
  if (SLIDE_HOLDER_TYPES.has(node.type)) return false
  if (insideHit || node.type === 'GROUP') return insideHit
  const at = on(walk, node, px, py)
  return containsPoint(at.x, at.y, node, graph, walk.transformCache)
}

function* layersIn(
  graph: SceneGraph,
  px: number,
  py: number,
  parentId: string,
  walk: HitWalk
): Generator<SceneNode> {
  for (const child of reachableChildren(graph, px, py, parentId, walk)) {
    if (!CONTAINER_TYPES.has(child.type)) {
      if (hitsLeafLayer(graph, px, py, child, walk)) yield child
      continue
    }
    let insideHit = false
    for (const layer of layersIn(graph, px, py, child.id, walk)) {
      insideHit = true
      yield layer
    }
    if (holdsPoint(graph, px, py, child, walk, insideHit)) yield child
  }
}

/**
 * Every layer shown under the point, the top one first and each container after the layers in it,
 * as the right-click menu lists them. Unlike a click it takes locked layers and empty frames too;
 * hidden layers, and parts clipped or masked away, are not under the point.
 */
export function layersAt(
  graph: SceneGraph,
  px: number,
  py: number,
  scopeId: string,
  { pad = 0, drawn, limit = Infinity }: LayersAtOptions = {}
): SceneNode[] {
  const found: SceneNode[] = []
  if (limit <= 0) return found
  for (const layer of layersIn(graph, px, py, scopeId, walkOf(true, pad, true, true, drawn))) {
    found.push(layer)
    if (found.length >= limit) break
  }
  return found
}
