import type { SceneGraph, SceneNode } from '@open-pencil/scene-graph'
import { layerPath } from '@open-pencil/scene-graph/behaviours'

import { resolvePlayState } from '#core/editor/play/states'

import { applyLiveVariables, type LiveVariables } from './live-variables'

/** An instance shown as another variant of its set while a prototype plays. */
export interface ShownVariant {
  componentId: string
  /** When it had come on, which its After delay counts from. */
  since: number
}

/** The instances a screen shows as other variants, by layer path below the screen. */
export type ShownVariants = ReadonlyMap<string, ShownVariant>

/** How many screens with changed instances are kept, so hovering to and fro builds none anew. */
const KEPT = 12

/** The set a layer's component is a variant in. */
function setOf(graph: SceneGraph, componentId: string | null): string | null {
  const component = componentId ? graph.getNode(componentId) : undefined
  return component?.type === 'COMPONENT' ? component.parentId : null
}

/**
 * The instance a Change to action on `source` changes to the variant `targetId`: the nearest one
 * around it, itself included, of a component of the same set.
 */
export function changingInstance(
  graph: SceneGraph,
  rootId: string,
  source: SceneNode,
  targetId: string
): { path: string; instance: SceneNode } | null {
  const set = setOf(graph, targetId)
  if (set === null) return null
  let node: SceneNode | undefined = source
  while (node) {
    if (node.type === 'INSTANCE' && setOf(graph, node.componentId) === set)
      return { path: layerPath(graph, rootId, node.id), instance: node }
    if (node.id === rootId) return null
    node = node.parentId ? graph.getNode(node.parentId) : undefined
  }
  return null
}

/**
 * The graphs a playing prototype draws its screens from: the document's own, or a private one for
 * a screen whose instances changed variant or while its actions have set variables (`live`), built
 * anew when the document has.
 */
export function createVariantGraphs(
  source: SceneGraph,
  version: () => number,
  live: () => LiveVariables
) {
  const built = new Map<string, { graph: SceneGraph; version: number }>()

  return (rootId: string, variants: ShownVariants): SceneGraph => {
    const variables = live()
    const isSet = variables.key !== ''
    if ((variants.size === 0 && !isSet) || !source.getNode(rootId)) return source
    const shown = [...variants].map(([path, { componentId }]) => [path, componentId] as const)
    const key = JSON.stringify([rootId, shown, variables.key])
    const now = version()
    const kept = built.get(key)
    built.delete(key)
    const states = new Map(shown.map(([path, component]) => [path, { component }]))
    const apply = isSet
      ? (graph: SceneGraph) => applyLiveVariables(graph, rootId, variables)
      : undefined
    const entry =
      kept?.version === now
        ? kept
        : { graph: resolvePlayState(source, rootId, states, apply), version: now }
    built.set(key, entry)
    const [oldest] = built.keys()
    if (built.size > KEPT) built.delete(oldest)
    return entry.graph
  }
}
