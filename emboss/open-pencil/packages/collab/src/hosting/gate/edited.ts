import type * as Y from 'yjs'

import { heldParents, type HeldLayers } from './held'
import { pathOf } from './rule'
import { NewContainer, type Removal, type Write } from './update'

/** The fields of a layer that say what it is and what it shows. */
const KIND_FIELDS = ['type', 'componentId', 'sharedStyleType', 'internalOnly'] as const
export type KindField = (typeof KIND_FIELDS)[number]
const isKindField = (key: string): key is KindField =>
  KIND_FIELDS.some((candidate) => candidate === key)

/** What an edit makes of one layer, as far as the document keeps it. */
export interface EditedLayer {
  /** The edit makes the layer, or makes it anew in the place of the one that was there. */
  isNew: boolean
  isGone: boolean
  readonly fields: Map<KindField, Write | Removal>
  /** The parents it is placed under or, where the counter is null, taken from. */
  readonly parents: Map<string, number | null>
}

/** A layer and what is known of it, before or after an edit. */
export interface LayerView {
  has(id: string): boolean
  field(id: string, field: KindField): unknown
  /** Its parents that are there, the newest placement first. */
  parents(id: string): readonly string[]
  instancesOf(id: string): Iterable<string>
  /** The component an instance shows, past the instances its layer was copied from. */
  main(id: string): string | null
}

/** Finds what instances show; each layer is passed once, however many show it. */
function createMainFinder(field: LayerView['field']) {
  const mains = new Map<string, string | null>()
  return (id: string): string | null => {
    const passed = new Set<string>()
    let at: unknown = id
    let main: string | null = null
    while (typeof at === 'string' && !passed.has(at)) {
      const known = mains.get(at)
      const type = known === undefined ? field(at, 'type') : null
      if (known !== undefined || type === 'COMPONENT') {
        main = known ?? (type === 'COMPONENT' ? at : null)
        break
      }
      passed.add(at)
      at = type === 'INSTANCE' ? field(at, 'componentId') : null
    }
    for (const layer of passed) mains.set(layer, main)
    return main
  }
}

/** The newest placement of a layer first. */
export const byPlacement = ([one, a]: [string, number], [other, b]: [string, number]) =>
  b - a || (one < other ? 1 : -1)

export function readEditedLayers(writes: readonly Write[], removals: readonly Removal[]) {
  const edited = new Map<string, EditedLayer>()
  const layer = (id: string) => {
    let found = edited.get(id)
    if (!found) {
      found = { isNew: false, isGone: false, fields: new Map(), parents: new Map() }
      edited.set(id, found)
    }
    return found
  }
  for (const write of writes) {
    const { key, value } = write
    const [part, id, field] = pathOf(write)
    if (part !== 'nodes') continue
    if (id === undefined) {
      if (value instanceof NewContainer && write.lasts()) layer(key).isNew = true
    } else if (field === undefined) {
      if (isKindField(key) && write.lasts()) layer(id).fields.set(key, write)
    } else if (field === 'parents' && typeof value === 'number' && write.lasts()) {
      layer(id).parents.set(key, value)
    }
  }
  for (const removal of removals) {
    const [part, id, field] = pathOf(removal)
    if (part !== 'nodes') continue
    if (id === undefined) {
      layer(removal.key).isGone = true
      continue
    }
    // What was in a layer that is made anew is gone with it.
    if (layer(id).isNew) continue
    if (field === undefined && isKindField(removal.key)) {
      layer(id).fields.set(removal.key, removal)
    } else if (field === 'parents' && !layer(id).parents.has(removal.key)) {
      layer(id).parents.set(removal.key, null)
    }
  }
  return edited
}

export const valueOf = (change: Write | Removal | undefined) =>
  change && 'value' in change ? change.value : undefined

export function viewBefore(held: HeldLayers): LayerView {
  const parents = new Map<string, readonly string[]>()
  const has = (id: string) => held.get(id) !== undefined
  const field = (id: string, name: KindField) => held.get(id)?.get(name)
  return {
    has,
    field,
    main: createMainFinder(field),
    parents(id) {
      const found = parents.get(id)
      if (found) return found
      const ranked = [...heldParents(held.get(id))]
        .filter(([parent]) => parent !== id && has(parent))
        .sort(byPlacement)
        .map(([parent]) => parent)
      parents.set(id, ranked)
      return ranked
    },
    instancesOf: (id) => held.instancesOf(id)
  }
}

export function viewAfter(held: HeldLayers, edited: ReadonlyMap<string, EditedLayer>): LayerView {
  const parents = new Map<string, readonly string[]>()
  const placed = new Map<string, string[]>()
  const heldFor = (id: string) => (edited.get(id)?.isNew ? undefined : held.get(id))
  function has(id: string) {
    const change = edited.get(id)
    return change?.isNew || (held.get(id) !== undefined && !change?.isGone)
  }
  function field(id: string, name: KindField): unknown {
    const change = edited.get(id)?.fields.get(name)
    return change ? valueOf(change) : heldFor(id)?.get(name)
  }
  const shows = (id: string) => (field(id, 'type') === 'INSTANCE' ? field(id, 'componentId') : null)
  for (const [id, { fields, isNew }] of edited) {
    if (!isNew && !fields.has('type') && !fields.has('componentId')) continue
    const component = shows(id)
    if (typeof component !== 'string') continue
    const others = placed.get(component)
    if (others) others.push(id)
    else placed.set(component, [id])
  }
  return {
    has,
    field,
    main: createMainFinder(field),
    parents(id) {
      const found = parents.get(id)
      if (found) return found
      const entries = new Map(heldParents(heldFor(id)))
      for (const [parent, counter] of edited.get(id)?.parents ?? []) {
        if (counter === null) entries.delete(parent)
        else entries.set(parent, counter)
      }
      const ranked = [...entries]
        .filter(([parent]) => parent !== id && has(parent))
        .sort(byPlacement)
        .map(([parent]) => parent)
      parents.set(id, ranked)
      return ranked
    },
    *instancesOf(id) {
      for (const instance of held.instancesOf(id)) {
        const change = edited.get(instance)
        const isSame =
          !change?.isNew && !change?.fields.has('type') && !change?.fields.has('componentId')
        if (isSame && has(instance)) yield instance
      }
      for (const instance of placed.get(id) ?? []) if (has(instance)) yield instance
    }
  }
}

/** The item of the document that holds a field of a layer now. */
export const itemOf = (
  held: HeldLayers,
  id: string,
  ...[field, key]: [field: string, key?: string]
): Y.Item | undefined => {
  const item = held.get(id)?._map.get(field)
  if (key === undefined) return item
  const type = item?.content.getContent()[0] as Y.Map<unknown> | undefined
  return type?._map.get(key)
}
