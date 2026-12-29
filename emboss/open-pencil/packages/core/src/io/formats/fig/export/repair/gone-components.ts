import { omit } from 'es-toolkit/object'
import { isEqual } from 'es-toolkit/predicate'

import type { SceneGraph, SceneNode } from '@open-pencil/scene-graph'
import {
  instanceLayerId,
  isInstanceLayerId,
  parseInstanceLayerId
} from '@open-pencil/scene-graph/instances'
import { internalCanvas } from '@open-pencil/scene-graph/shared-styles'

/** What makes a layer this one rather than what it shows. */
const IDENTITY = [
  'id',
  'parentId',
  'childIds',
  'componentId',
  'source',
  'instanceOverrides',
  'componentPropertyAssignments',
  'componentPropertyReferences'
] as const satisfies (keyof SceneNode)[]

/** The layers a nested copy shows, under the ids they had in its component; null when unknown. */
function componentLayers(graph: SceneGraph, copy: SceneNode): Map<string, SceneNode> | null {
  const address = parseInstanceLayerId(copy.id)
  if (!address || copy.componentScale !== 1) return null
  const layers = new Map<string, SceneNode>()
  for (const { node } of graph.flattenTree(copy.id)) {
    const id = parseInstanceLayerId(node.id)?.path.at(-1)
    // An instance in it may hold what only the instance around both records.
    if (!id || node.type === 'INSTANCE' || graph.getNode(id)) return null
    if (node.id !== instanceLayerId(address.owner, [...address.path, id])) return null
    layers.set(id, node)
  }
  return layers
}

const shows = (layers: Map<string, SceneNode> | null) =>
  layers && [...layers].map(([id, node]) => [id, omit(node, IDENTITY)])

/**
 * The components nested copies show and the document no longer has, which can be brought back
 * among those the file keeps for the instances of a deleted one, so that the instances around the
 * copies stay instances.
 */
export class GoneComponents {
  private readonly copies = new Map<string, Set<SceneNode>>()
  /** Of each component, a copy that showed something else than another one. */
  private readonly odd = new Map<string, SceneNode>()

  constructor(private readonly graph: SceneGraph) {
    this.add(graph.nodes.values())
  }

  /** Counts the instances among `nodes`, which may show another component than before. */
  add(nodes: Iterable<SceneNode>): void {
    for (const node of nodes) {
      if (node.type !== 'INSTANCE' || !node.componentId) continue
      const copies = this.copies.get(node.componentId) ?? new Set()
      this.copies.set(node.componentId, copies.add(node))
    }
  }

  /**
   * Brings back the component `copy` shows. Only what every copy of it shows alike can be that
   * component; whether it was brought back.
   */
  revive(copy: SceneNode): boolean {
    const { graph } = this
    const { componentId } = copy
    if (!componentId || isInstanceLayerId(componentId) || graph.getNode(componentId)) return false
    const layers = componentLayers(graph, copy)
    if (!layers || !this.isShownAlike(componentId, copy, shows(layers))) return false
    const make = (node: SceneNode, type: SceneNode['type'], parentId: string, id: string) =>
      graph.createNode(type, parentId, { ...structuredClone(omit(node, IDENTITY)), type }, id)
    const deletedFrom = graph.getPages().slice(0, 1)
    const main = make(copy, 'COMPONENT', internalCanvas(graph).id, componentId)
    Object.assign(main, { x: 0, y: 0, deletedFrom: deletedFrom.map((page) => page.id) })
    const idOf = new Map([[copy.id, componentId]])
    for (const [id, node] of layers) {
      make(node, node.type, idOf.get(node.parentId ?? '') ?? componentId, id)
      idOf.set(node.id, id)
    }
    return true
  }

  private isShownAlike(componentId: string, copy: SceneNode, shown: unknown): boolean {
    const { graph } = this
    const differs = (node: SceneNode) => !isEqual(shows(componentLayers(graph, node)), shown)
    const isCopy = (node: SceneNode) =>
      node.type === 'INSTANCE' &&
      node.componentId === componentId &&
      graph.getNode(node.id) === node
    // The one that differed before most often does from this copy too, which saves reading all.
    const odd = this.odd.get(componentId)
    if (odd && odd !== copy && isCopy(odd) && differs(odd)) return false
    const copies = this.copies.get(componentId) ?? new Set()
    for (const node of copies) {
      if (!isCopy(node)) copies.delete(node)
      else if (node !== copy && differs(node)) {
        this.odd.set(componentId, node)
        return false
      }
    }
    return true
  }
}
