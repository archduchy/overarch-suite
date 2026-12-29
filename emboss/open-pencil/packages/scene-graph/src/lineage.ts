import type { SceneGraph } from './graph'
import type { SceneNode } from './types'

type NodeReader = Pick<SceneGraph, 'getNode'>

/** Layers passed before the first look for a loop; nearly every layer sits less deep than this. */
const FIRST_LOOK = 16

/**
 * `node` and the layers above it, nearest first, each once. Bad data can hold layers that name each
 * other as parent, which a walk of its own would never leave: here the walk ends at the first layer
 * it meets again, as if that loop hung from nothing.
 */
export function lineage(graph: NodeReader, node: SceneNode | undefined): SceneNode[] {
  const chain: SceneNode[] = []
  // Comparing with one remembered layer, set anew at doubling distances, finds any loop without a
  // set to fill on every walk. Ids are compared: a reader may hand out a new copy each time.
  let passed: string | undefined
  let look = FIRST_LOOK
  let current = node
  while (current) {
    if (current.id === passed) return untilRepeat(chain)
    chain.push(current)
    if (chain.length === look) {
      passed = current.id
      look *= 2
    }
    current = current.parentId ? graph.getNode(current.parentId) : undefined
  }
  return chain
}

function untilRepeat(chain: SceneNode[]): SceneNode[] {
  const seen = new Set<string>()
  for (const { id } of chain) {
    if (seen.has(id)) break
    seen.add(id)
  }
  return chain.slice(0, seen.size)
}
