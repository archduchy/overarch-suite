import { pick } from 'es-toolkit/object'

import type { FigNodeChangeExportRuntime } from '@open-pencil/fig/node-change'
import { SceneGraph, type SceneNode } from '@open-pencil/scene-graph'
import { appendAll } from '@open-pencil/std/arrays'
import { isRecord } from '@open-pencil/std/records'

import { replaceMissingParts, storableSources } from '#core/io/formats/fig/export/storable'

import { repairLayers } from './layers'
import { repairTree } from './tree'
import { repairShapes } from './values'

/** Collects layers with what they hold and show, and the layers they are in without the rest. */
class PartOf {
  readonly kept = new Set<SceneNode>()
  private readonly whole = new Set<SceneNode>()

  constructor(private readonly graph: SceneGraph) {}

  add(id: unknown): void {
    const waiting = [id]
    // What is added while the loop runs is reached by it too.
    for (const next of waiting) {
      const node = this.node(next)
      if (!node || this.whole.has(node)) continue
      this.whole.add(node)
      this.kept.add(node)
      waiting.push(node.componentId)
      appendAll(waiting, this.aroundOf(node))
      const childIds: unknown = node.childIds
      if (Array.isArray(childIds)) for (const childId of childIds) waiting.push(childId)
    }
  }

  private node(id: unknown): SceneNode | undefined {
    return typeof id === 'string' ? this.graph.nodes.get(id) : undefined
  }

  /** Keeps what `node` is in, and gives what that needs whole. */
  private aroundOf(node: SceneNode): unknown[] {
    const needed: unknown[] = []
    let child = node
    for (;;) {
      const parent = this.node(child.parentId)
      if (!parent) return needed
      // A set defines what its variants say of themselves.
      if (parent.type === 'COMPONENT_SET') needed.push(parent.id)
      if (this.kept.has(parent)) return needed
      this.kept.add(parent)
      // The layers of an instance follow those of its component.
      needed.push(parent.componentId)
      child = parent
    }
  }
}

/** The copied layers in a document of their own, with what writing them reads. */
export interface CopiedPart {
  readonly graph: SceneGraph
  readonly layers: SceneNode[]
}

/** `graph` with `nodes` for its layers, which can be changed without changing it. */
function withLayers(graph: SceneGraph, nodes: Map<string, SceneNode>): SceneGraph {
  const part = new SceneGraph()
  const collections: unknown = graph.variableCollections
  Object.assign(part, {
    ...pick(graph, [
      'rootId',
      'images',
      'variables',
      'figKiwiVersion',
      'figSchemaDeflated',
      'documentColorSpace',
      'documentKind',
      'enabledLibraries'
    ]),
    nodes,
    variableCollections:
      collections instanceof Map
        ? new Map([...collections].map(([id, item]) => [id, isRecord(item) ? { ...item } : item]))
        : collections
  })
  for (const node of nodes.values()) {
    if (node.type === 'CONNECTOR') part.connectorIds.add(node.id)
    if (node.type !== 'INSTANCE' || !node.componentId) continue
    const instances = part.instanceIndex.get(node.componentId) ?? new Set()
    part.instanceIndex.set(node.componentId, instances.add(node.id))
  }
  return part
}

/**
 * `layers` of `graph` with only what writing them reads: the components they show, the layers all
 * of these are in, and every style and shader definition. Nothing wrong with another layer is in
 * it, and `graph` stays as it is whatever the copy goes through.
 */
export function copiedPart(graph: SceneGraph, layers: readonly SceneNode[]): CopiedPart {
  const found = new PartOf(graph)
  for (const layer of layers) found.add(layer.id)
  for (const node of graph.nodes.values())
    if (node.sharedStyleType !== null || node.type === 'CODE_COMPONENT') found.add(node.id)
  const root = graph.nodes.get(graph.rootId)
  if (root) found.kept.add(root)

  const nodes = new Map<string, SceneNode>()
  for (const [id, node] of graph.nodes) {
    if (!found.kept.has(node)) continue
    const isKept = (childId: string) => {
      const child = graph.nodes.get(childId)
      return !child || found.kept.has(child)
    }
    const childIds: unknown = node.childIds
    nodes.set(id, {
      ...node,
      childIds: Array.isArray(childIds) ? node.childIds.filter(isKept) : node.childIds
    })
  }
  const part = withLayers(graph, nodes)
  return { graph: part, layers: layers.map((layer) => nodes.get(layer.id) ?? layer) }
}

/** A copy to paste elsewhere takes nothing from the document. */
const ignoreLeftOut = () => undefined

/** Changes a copied part so that it can be written, with every value that can be. */
export async function repairPart(
  { graph }: CopiedPart,
  runtime: FigNodeChangeExportRuntime
): Promise<void> {
  replaceMissingParts(graph)
  for (const [id, { to }] of storableSources(graph)) {
    const node = graph.getNode(id)
    if (node) node.source = to
  }
  if (graph.getPages().length === 0) graph.addPage('Page 1')
  repairTree(graph)
  repairShapes(graph, ignoreLeftOut)
  await repairLayers(graph, runtime, ignoreLeftOut)
}
