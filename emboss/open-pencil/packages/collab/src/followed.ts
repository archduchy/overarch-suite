// What this peer's app works out by itself: what follows from somebody else's edit, and what every
// app gets from a variable or a style alike. The room is not told, or not yet, so what it holds
// there can be older than what this peer shows.
import { isEqual } from 'es-toolkit'

import type { SceneGraph, SceneNode } from '@open-pencil/scene-graph'
import type { LayerFields } from '@open-pencil/scene-graph/variables'

export type { LayerFields }

/** Fields that hold a value of their own, which nothing else is worked out from but by an edit. */
const PLAIN_FIELDS: ReadonlySet<string> = new Set<keyof SceneNode>([
  'blendMode',
  'effects',
  'fills',
  'height',
  'locked',
  'name',
  'opacity',
  'pluginData',
  'rotation',
  'source',
  'strokes',
  'text',
  'visible',
  'width',
  'x',
  'y'
])

/** Whether a change to these fields can end what other values were worked out from. */
export const changesRules = (fields: Iterable<string>): boolean =>
  [...fields].some((field) => !PLAIN_FIELDS.has(field))

/**
 * Which of these fields a layer had from a variable that it is no longer bound to. A peer who ends
 * that says what they had there then, unless the room had it already.
 */
export function noLongerBound(
  { boundVariables }: SceneNode,
  followed: Iterable<string>
): ReadonlySet<string> {
  const bound = new Set(Object.keys(boundVariables).map((target) => target.split('/', 1)[0]))
  return new Set([...followed].filter((field) => !bound.has(field)))
}

/**
 * The bindings a peer gave a layer that has some already. Their values came along as that peer knew
 * the variables. A peer binding what is bound that way `before` tells no others apart.
 */
export function newlyBound(
  { boundVariables }: SceneNode,
  before: Readonly<Record<string, string>>,
  told: ReadonlySet<string>
): ReadonlySet<string> {
  const targets = Object.keys(boundVariables)
  if (!isEqual(boundVariables, before))
    return new Set(targets.filter((target) => boundVariables[target] !== before[target]))
  return new Set(targets.filter((target) => told.has(target.split('/', 1)[0])))
}

export function createFieldRecord() {
  const layers = new Map<string, Set<string>>()
  return {
    all: layers as LayerFields,
    of: (id: string): ReadonlySet<string> | undefined => layers.get(id),
    add(id: string, fields: Iterable<string>) {
      const known = layers.get(id) ?? new Set()
      layers.set(id, known)
      for (const field of fields) known.add(field)
    },
    /** Forgets these fields of a layer, or all of them, and returns those that it had. */
    drop(id: string, fields?: Iterable<string>): string[] {
      const known = layers.get(id)
      if (!known) return []
      const dropped = fields ? [...fields].filter((field) => known.delete(field)) : [...known]
      if (!fields || known.size === 0) layers.delete(id)
      return dropped
    },
    /** Returns all there is and forgets it. */
    take(): LayerFields {
      const taken = new Map(layers)
      layers.clear()
      return taken
    }
  }
}
export type FieldRecord = ReturnType<typeof createFieldRecord>

/** The layers in the subtrees of these that have such fields. */
export function layersWithin(
  graph: SceneGraph,
  roots: Iterable<string>,
  { all }: Pick<FieldRecord, 'all'>
): string[] {
  const found: string[] = []
  if (all.size === 0) return found
  const pending = [...roots]
  for (let id = pending.pop(); id !== undefined; id = pending.pop()) {
    if (all.has(id)) found.push(id)
    for (const childId of graph.getNode(id)?.childIds ?? []) pending.push(childId)
  }
  return found
}
