import { pickBy } from 'es-toolkit/object'
import { isEqual } from 'es-toolkit/predicate'

import type { SceneGraph, SceneNode } from '@open-pencil/scene-graph'
import {
  instanceLayerSource,
  instanceOverrideFields,
  isInstanceLayerId,
  parseInstanceLayerId,
  recordInstanceOverride
} from '@open-pencil/scene-graph/instances'

/** What a copy shows whatever its size and place, so a difference is one somebody made. */
const CONTENT: ReadonlySet<string> = new Set<keyof SceneNode>([
  'text',
  'styleRuns',
  'fills',
  'strokes',
  'effects',
  'visible',
  'opacity',
  'boundVariables'
])

/** Has the instance around a copy record what the copy shows unlike the layer it copies. */
function recordDifferences(graph: SceneGraph, copy: SceneNode): void {
  const source = instanceLayerSource(graph, copy)
  if (source?.type !== copy.type) return
  // What a variable gives follows from where the copy sits.
  const bound = Object.keys(copy.boundVariables)
  const isBound = (field: string) => bound.some((key) => key.split('/')[0] === field)
  const differing = pickBy(
    copy,
    (value, field) => CONTENT.has(field) && !isBound(field) && !isEqual(value, source[field])
  )
  const fields = instanceOverrideFields(source, differing)
  if (fields.length > 0) recordInstanceOverride(graph, copy.id, fields)
}

/**
 * Makes the copies in what is no instance any more layers of their own, and has the instances
 * among them record what they show unlike their components: nothing else does once the instance
 * around them, which recorded it, is gone.
 */
export function adoptCopies(graph: SceneGraph): void {
  const owners = new Set(
    [...graph.nodes.keys()].flatMap((id) => parseInstanceLayerId(id)?.owner ?? [])
  )
  for (const id of owners) {
    const owner = graph.getNode(id)
    if (!owner || owner.type === 'INSTANCE') continue
    const { type } = owner
    const held = graph.flattenTree(id).map(({ node }) => node)
    // The graph makes copies layers of their own as it detaches the instance they are in.
    owner.type = 'INSTANCE'
    graph.detachInstance(id)
    owner.type = type
    for (const node of held) {
      const current = graph.getNode(node.id)
      if (current && isInstanceLayerId(current.id)) recordDifferences(graph, current)
    }
  }
}
