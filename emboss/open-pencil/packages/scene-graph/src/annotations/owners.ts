import type { SceneGraph } from '../graph'
import { isInstanceLayerId } from '../instances/layer-ids'
import type { NodeType, SceneNode } from '../types'

/** The layers Figma's plugin API gives annotations. */
const ANNOTATED_TYPES: ReadonlySet<NodeType> = new Set<NodeType>([
  'FRAME',
  'COMPONENT',
  'COMPONENT_SET',
  'INSTANCE',
  'RECTANGLE',
  'ROUNDED_RECTANGLE',
  'ELLIPSE',
  'LINE',
  'POLYGON',
  'STAR',
  'VECTOR',
  'TEXT'
])

const ownersByGraph = new WeakMap<SceneGraph, Set<string>>()

function ownerSet(graph: SceneGraph): Set<string> {
  const existing = ownersByGraph.get(graph)
  if (existing) return existing
  const owners = new Set<string>()
  for (const node of graph.getAllNodes()) if (node.annotations.length > 0) owners.add(node.id)
  const track = (node: SceneNode | undefined, id: string) => {
    if (node && node.annotations.length > 0) owners.add(id)
    else owners.delete(id)
  }
  graph.onNodeEvents({
    created: (node) => track(node, node.id),
    updated: (id, changes) => {
      if ('annotations' in changes) track(graph.getNode(id), id)
    },
    deleted: (id) => owners.delete(id)
  })
  ownersByGraph.set(graph, owners)
  return owners
}

/** A layer with a record of its own, which a copy inside an instance does not have. */
function keepsOwnRecord(graph: SceneGraph, node: SceneNode): boolean {
  return (
    node.id !== graph.rootId &&
    node.type !== 'CANVAS' &&
    !node.internalOnly &&
    !isInstanceLayerId(node.id)
  )
}

/** Whether a note can be added to a layer: one of the types Figma annotates. */
export function canAnnotate(graph: SceneGraph, node: SceneNode): boolean {
  return ANNOTATED_TYPES.has(node.type) && keepsOwnRecord(graph, node)
}

/**
 * The layer a note aimed at `id` goes on: itself, or the nearest one around it that can have one,
 * as the instance around a copy inside it.
 */
export function annotationTarget(graph: SceneGraph, id: string): SceneNode | undefined {
  return graph.closest(id, (node) => canAnnotate(graph, node))
}

/** The layer a measurement aimed at `id` is on: itself, or the instance around it. */
export function measurementTarget(graph: SceneGraph, id: string): SceneNode | undefined {
  return graph.closest(id, (node) => keepsOwnRecord(graph, node))
}

/**
 * The layers on a page that carry annotations. The graph keeps the set current from its node
 * events, so drawing them does not walk the page's tree on every frame.
 */
export function annotatedLayersOnPage(graph: SceneGraph, pageId: string): SceneNode[] {
  const layers: SceneNode[] = []
  for (const id of ownerSet(graph)) {
    const node = graph.getNode(id)
    if (node && node.annotations.length > 0 && graph.pageOf(id) === pageId) layers.push(node)
  }
  return layers
}
