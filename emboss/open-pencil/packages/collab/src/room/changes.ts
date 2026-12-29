import type { LayerFields } from '#collab/followed'
import type { YNodes } from '#collab/shared-tree/fields'
// Which layers, and which of their fields, a transaction of the room changed.
import { isEmptyObject } from 'es-toolkit'
import type * as Y from 'yjs'

import type { SceneGraph } from '@open-pencil/scene-graph'

export interface RoomChanges {
  /** The layers there are changes for. */
  readonly changed: Set<string>
  /** The layers set anew in whole, or removed. */
  readonly whole: ReadonlySet<string>
  /** The fields changed of each layer that was there already. */
  readonly fields: ReadonlyMap<string, ReadonlySet<string>>
  /** The layers no longer in the room. */
  readonly gone: readonly string[]
}

export function readRoomChanges(
  ynodes: YNodes,
  events: readonly Y.YEvent<Y.Map<unknown>>[]
): RoomChanges {
  const changed = new Set<string>()
  const whole = new Set<string>()
  const fields = new Map<string, Set<string>>()
  for (const { target, path, changes } of events) {
    if (target === ynodes) {
      for (const [id, { action }] of changes.keys) {
        whole.add(id)
        if (action !== 'delete') changed.add(id)
      }
      continue
    }
    // The path from the nodes map starts with the layer's id, for its fields or its parents map.
    const [id, field] = path
    if (typeof id !== 'string') continue
    changed.add(id)
    const known = fields.get(id) ?? new Set()
    fields.set(id, known)
    if (typeof field === 'string') known.add(field)
    else for (const key of changes.keys.keys()) known.add(key)
  }
  return { changed, whole, fields, gone: [...whole].filter((id) => !ynodes.has(id)) }
}

/** Fields that decide which values the variables of a layer, and of those in it, have there. */
const MODE_FIELDS = ['parents', 'variableModes'] as const

/** The layers whose variables can have other values since these fields changed. */
export function subtreesOf(graph: SceneGraph, fields: RoomChanges['fields']): Set<string> {
  const found = new Set<string>()
  const pending: string[] = []
  for (const [id, names] of fields)
    if (MODE_FIELDS.some((field) => names.has(field))) pending.push(id)
  for (let id = pending.pop(); id !== undefined; id = pending.pop()) {
    if (found.has(id)) continue
    found.add(id)
    for (const childId of graph.getNode(id)?.childIds ?? []) pending.push(childId)
  }
  return found
}

/** The fields the room gave values of layers that have variables. */
export function fieldsByLayer(
  graph: SceneGraph,
  ynodes: YNodes,
  { changed, whole, fields }: Pick<RoomChanges, 'changed' | 'whole' | 'fields'>
): LayerFields {
  const found = new Map<string, ReadonlySet<string>>()
  for (const id of changed) {
    const node = graph.getNode(id)
    if (!node || (isEmptyObject(node.boundVariables) && node.styleRuns.length === 0)) continue
    // The room leaves out what is as in any new layer, which a layer that came whole has all the same.
    const names = whole.has(id)
      ? new Set([...Object.keys(node), ...(ynodes.get(id)?.keys() ?? [])])
      : fields.get(id)
    if (names) found.set(id, names)
  }
  return found
}
