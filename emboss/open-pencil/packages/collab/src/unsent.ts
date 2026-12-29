// Edits of this peer that wait a moment to be sent (`graph-events.ts`) while the room's come in.
// The room still holds the older value of what they changed, which is not to replace it here: sent
// later, it replaces the room's.
import { omit } from 'es-toolkit'
import * as Y from 'yjs'

import type { SceneNode } from '@open-pencil/scene-graph'

import { mergeOverrides, OVERRIDES_FIELD } from './node/overrides'

export interface Unsent {
  /** The fields of the layer that changed here. */
  readonly fields: ReadonlySet<string>
  /** What the entries in the layer's overrides that changed in the room were before. */
  readonly overrides: ReadonlyMap<string, unknown>
}

/** What the entries of a layer's overrides were that events changed. */
export function overridesBefore(
  events: readonly Y.YEvent<Y.Map<unknown>>[],
  nodeId: string
): ReadonlyMap<string, unknown> {
  const before = new Map<string, unknown>()
  for (const { path, changes, target } of events) {
    if (path[0] !== nodeId) continue
    if (path.length === 2 && path[1] === OVERRIDES_FIELD) {
      for (const [key, { oldValue }] of changes.keys) before.set(key, oldValue)
    } else if (path.length === 1 && changes.keys.has(OVERRIDES_FIELD)) {
      // A layer without overrides may have had no map for them, and gets one with its first.
      const overrides = target.get(OVERRIDES_FIELD)
      if (overrides instanceof Y.Map) for (const key of overrides.keys()) before.set(key, undefined)
    }
  }
  return before
}

/** Of a layer as the room holds it, what goes into `node` without replacing what is unsent. */
export function withoutUnsent(
  props: Partial<SceneNode>,
  { fields, overrides }: Unsent,
  node: SceneNode
): Partial<SceneNode> {
  const taken: Partial<SceneNode> = omit(props, Array.from(fields) as (keyof SceneNode)[])
  if (fields.has(OVERRIDES_FIELD) && props.instanceOverrides && overrides.size > 0)
    taken.instanceOverrides = mergeOverrides(
      node.instanceOverrides,
      props.instanceOverrides,
      overrides
    )
  return { ...taken, textPicture: null }
}
