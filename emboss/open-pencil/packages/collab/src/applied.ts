import type { SceneGraph } from '@open-pencil/scene-graph'

import type { LayerFields } from './followed'
import type { Unsent } from './unsent'

/** What the room's changes did to the graph. */
export interface AppliedChanges {
  /** Whether they brought layers in an older room's shape. */
  isLegacy: boolean
  /** The layers they reached that this app worked values out for before, as in a layout. */
  derived: readonly string[]
  /** The fields they gave values of layers that are bound to variables. */
  told: LayerFields
  /** The layers they changed, and the parents that layers were moved or deleted from. */
  touched: ReadonlySet<string>
  /** The layers whose bindings they may give another value, with those bindings they brought. */
  rebound: LayerFields
}

export const NO_CHANGES: AppliedChanges = {
  isLegacy: false,
  derived: [],
  told: new Map(),
  touched: new Set(),
  rebound: new Map()
}

/** How a layer of the room is taken in. */
export interface ApplyOptions {
  /** Whether a layer of a page still in the file waits for it. */
  wait?: boolean
  /** What this peer changed that the room was not sent yet. */
  keep?: Unsent
  /** Of a layer there already, the only fields of the room to take. */
  only?: ReadonlySet<string>
  /** Fields to leave as they are. */
  except?: ReadonlySet<string>
}

/** These layers and the parents they have now. */
export function withParents(graph: SceneGraph, ids: Iterable<string>): Set<string> {
  const all = new Set(ids)
  for (const id of ids) {
    const parentId = graph.getNode(id)?.parentId
    if (parentId) all.add(parentId)
  }
  return all
}
