import { readParentEntries } from '#collab/shared-tree/fields'
import { isPlainObject } from 'es-toolkit/predicate'
import * as Y from 'yjs'

import { createPeople, type Person, type Snapshot } from './knowledge'
import { createPast, type Past } from './past'
import { shortName } from './recent'

type LayerMap = Y.Map<unknown>

/** What the rules look up in the layers a document holds, kept up as it changes. */
export interface HeldLayers {
  get: (id: string) => LayerMap | undefined
  /** The instances that name a layer as the one they show. */
  instancesOf(id: string): ReadonlySet<string>
  /**
   * What the layers read from the file's record `id` are: whether one of them is an instance, or
   * null where none is held, or one is of a type the asker has not heard of.
   */
  fromRecord(id: string, knows: (type: Y.Item | undefined) => boolean): RecordKind | null
  /** The layers that were in more than one place, and are back in one when the other goes. */
  readonly moved: ReadonlySet<string>
  /**
   * Whether a layer may be left out of what is drawn, for good: a style or a page of what the
   * document needs, or one of a type a file hid already, which a copy or an undo has again.
   */
  mayHide(layer: { type: unknown; style: unknown }): boolean
  /** Whether a component property is held, or was not long ago. */
  hasProperty(id: string): boolean
  /** What guests turned layers from, or removed. */
  readonly past: Past
  /** The last type a layer had, one that is gone too. */
  lastType(id: string): unknown
  /** The client that gave a layer its type, not counting who made it again as it was. */
  typedBy(id: string): number | undefined
  /** The client that made a layer first, also when others made it again after it was gone. */
  madeBy(id: string): number | undefined
  /** How many changes of a type there have been, of any layer. */
  typeChanges(): number
  /**
   * The clients that changed a layer's type after the first `changes` changes of any, and undefined
   * for ones that are not remembered.
   */
  typedSince: (id: string, changes: number) => Iterable<number | undefined>
  /** The pages a document shows. */
  readonly pages: ReadonlySet<string>
  /** The pages that are gone or hidden, each with the moment it went. */
  readonly pagesGone: ReadonlyMap<string, number>
  /** The document as it is now, for what someone who is given it knows. */
  snapshot(): Snapshot
  /** Notes the client someone opens the board as; by `key` they are known as one person. */
  readonly welcome: (key: string | number, clientId: number) => Person
  /** Lets go of what is kept of someone who does not come back. */
  readonly forget: (key: string | number) => void
}

export type RecordKind = 'instance' | 'other'

const NONE: ReadonlySet<string> = new Set()
const WATCHED = [
  'type',
  'componentId',
  'componentPropertyDefinitions',
  'source',
  'internalOnly',
  'sharedStyleType'
]

/** A record's ID as a layer keeps it, or null for what is none. */
export function recordId(guid: unknown): string | null {
  if (!isPlainObject(guid)) return null
  const { sessionID, localID } = guid
  return typeof sessionID === 'number' && typeof localID === 'number'
    ? `${sessionID}:${localID}`
    : null
}

/** The IDs of the component properties a layer's field declares or names. */
export function* propertyIdsIn(field: string, value: unknown): Iterable<string> {
  if (field === 'componentPropertyDefinitions' && Array.isArray(value)) {
    for (const definition of value as unknown[])
      if (isPlainObject(definition) && typeof definition.id === 'string') yield definition.id
  }
  if (field !== 'source') return
  for (const copy of keptPropertyCopies(value)) {
    const id = isPlainObject(copy) ? recordId(copy.parentPropDefId) : null
    if (id !== null) yield id
  }
}

export function keptPropertyCopies(source: unknown): readonly unknown[] {
  const fig = isPlainObject(source) && isPlainObject(source.fig) ? source.fig : {}
  const raw = isPlainObject(fig.rawNodeFields) ? fig.rawNodeFields : {}
  return Array.isArray(raw.componentPropDefs) ? raw.componentPropDefs : []
}

/** Several IDs under one, where one ID is under one other at most. */
function createGroups() {
  const groups = new Map<string, Set<string>>()
  const groupOf = new Map<string, string>()
  return {
    of: (key: string): ReadonlySet<string> => groups.get(key) ?? NONE,
    put(id: string, key: string | null) {
      const before = groupOf.get(id)
      if (before === key || (before === undefined && key === null)) return
      if (before !== undefined) {
        const group = groups.get(before)
        group?.delete(id)
        if (group?.size === 0) groups.delete(before)
        groupOf.delete(id)
      }
      if (key === null) return
      groupOf.set(id, key)
      const group = groups.get(key)
      if (group) group.add(id)
      else groups.set(key, new Set([id]))
    }
  }
}

/** How many properties that no layer has any more are remembered. */
const MOST_PAST_PROPERTIES = 100_000

/** The component properties the layers of a document hold, and held of late. */
function createPropertyIndex() {
  const ofLayer = new Map<string, readonly string[]>()
  const held = new Map<string, number>()
  /** In the order they went, so that the oldest go first. */
  const past = new Set<string>()
  return {
    has(id: string): boolean {
      const name = shortName(id)
      return held.has(name) || past.has(name)
    },
    put(layerId: string, ids: readonly string[]) {
      const before = ofLayer.get(layerId)
      if (!before && ids.length === 0) return
      const names = ids.map(shortName)
      if (names.length > 0) ofLayer.set(layerId, names)
      else ofLayer.delete(layerId)
      for (const name of names) held.set(name, (held.get(name) ?? 0) + 1)
      for (const name of before ?? []) {
        const left = (held.get(name) ?? 0) - 1
        if (left > 0) held.set(name, left)
        else {
          held.delete(name)
          past.delete(name)
          past.add(name)
        }
      }
      for (const oldest of past) {
        if (past.size <= MOST_PAST_PROPERTIES) return
        past.delete(oldest)
      }
    }
  }
}

/** How many of the clients that changed the type of one layer are remembered. */
const MOST_CHANGES = 8

interface TypedLayer {
  type: unknown
  by: number
  /** Who gave it its first type. */
  readonly maker: number
  /** The clients that changed it since, each with the number of its last change, in their order. */
  readonly changes: Map<number, number>
  /** The number of the last change that is not among them. */
  forgotten: number
}

/** Which types each layer has had, and which clients changed them. */
function createTypeHistory() {
  const layers = new Map<string, TypedLayer>()
  let count = 0
  return {
    note(id: string, type: unknown, by: number) {
      const found = layers.get(id)
      if (found?.type === type) return
      count++
      if (!found) {
        layers.set(id, { type, by, maker: by, changes: new Map([[by, count]]), forgotten: 0 })
        return
      }
      const { changes } = found
      found.type = type
      found.by = by
      changes.delete(by)
      changes.set(by, count)
      for (const [client, at] of changes) {
        if (changes.size <= MOST_CHANGES) return
        changes.delete(client)
        found.forgotten = at
      }
    },
    last: (id: string) => layers.get(id)?.type,
    by: (id: string) => layers.get(id)?.by,
    maker: (id: string): number | undefined => layers.get(id)?.maker,
    count: () => count,
    *since(id: string, after: number): Iterable<number | undefined> {
      const found = layers.get(id)
      if (!found) return
      if (found.forgotten > after) yield undefined
      for (const [client, at] of found.changes) if (at > after) yield client
    }
  }
}

/** The pages that are shown, and those that no longer are, by when they went. */
function createPageHistory() {
  const shown = new Set<string>()
  const gone = new Map<string, number>()
  let moment = 0
  return {
    shown,
    gone,
    moment: () => moment,
    note(id: string, isShown: boolean) {
      if (isShown) {
        shown.add(id)
        gone.delete(id)
      } else if (shown.delete(id)) gone.set(id, ++moment)
    }
  }
}

function createHeldLayers(ydoc: Y.Doc): HeldLayers {
  const layers = ydoc.getMap('nodes')
  const instances = createGroups()
  const records = createGroups()
  const instanceRecords = createGroups()
  const types = createTypeHistory()
  const pages = createPageHistory()
  const properties = createPropertyIndex()
  const moved = new Set<string>()
  const hidden = new Set<unknown>()
  const get = (id: string) => {
    const layer = layers.get(id)
    return layer instanceof Y.Map ? (layer as LayerMap) : undefined
  }

  function read(id: string) {
    const layer = get(id)
    const typeItem = layer?._map.get('type')
    const type = layer?.get('type')
    const isInstance = type === 'INSTANCE'
    if (typeItem && type !== undefined) types.note(id, type, typeItem.id.client)
    pages.note(id, type === 'CANVAS' && layer?.get('internalOnly') !== true)
    if (heldParents(layer).size > 1) moved.add(id)
    else moved.delete(id)
    if (layer?.get('internalOnly') === true && typeof layer.get('sharedStyleType') !== 'string')
      hidden.add(type)
    const componentId = isInstance ? layer?.get('componentId') : null
    instances.put(id, typeof componentId === 'string' ? componentId : null)
    readRecord(id, layer, isInstance)
  }

  /** Notes the file's record a layer was read from, and the properties it names. */
  function readRecord(id: string, layer: LayerMap | undefined, isInstance: boolean) {
    const source = layer?.get('source')
    // A layer that no file had is written under its own ID.
    const ownId = layer ? id : null
    const sourceId = isPlainObject(source) ? source.id : null
    const record = typeof sourceId === 'string' ? sourceId : ownId
    records.put(id, record)
    instanceRecords.put(id, isInstance ? record : null)
    const named = ['componentPropertyDefinitions', 'source'].flatMap((field) =>
      Array.from(propertyIdsIn(field, layer?.get(field)))
    )
    properties.put(id, named)
  }

  for (const id of layers.keys()) read(id)
  layers.observeDeep((events) => {
    for (const event of events) {
      if (!(event instanceof Y.YMapEvent)) continue
      const keys = event.keysChanged as Set<string>
      if (event.path.length === 0) for (const id of keys) read(id)
      else if (event.path.length === 1 && WATCHED.some((field) => keys.has(field)))
        read(String(event.path[0]))
      else if (event.path.at(1) === 'parents') read(String(event.path[0]))
    }
  })

  const snapshot = (): Snapshot => ({
    seen: Y.decodeStateVector(Y.encodeStateVector(ydoc)),
    moment: pages.moment()
  })
  const people = createPeople(snapshot)

  return {
    get,
    instancesOf: instances.of,
    fromRecord(id, knows) {
      if (instanceRecords.of(id).size > 0) return 'instance'
      const found = records.of(id)
      if (found.size === 0) return null
      for (const layer of found) if (!knows(get(layer)?._map.get('type'))) return null
      return 'other'
    },
    moved,
    mayHide: ({ type, style }) =>
      type === 'CANVAS' || typeof style === 'string' || hidden.has(type),
    hasProperty: (id: string) => properties.has(id),
    past: createPast(),
    lastType: types.last,
    typedBy: types.by,
    madeBy: types.maker,
    typeChanges: types.count,
    typedSince: (id, changes) => types.since(id, changes),
    pages: pages.shown,
    pagesGone: pages.gone,
    snapshot,
    welcome: people.welcome,
    forget: (person: string | number) => people.forget(person)
  }
}

const held = new WeakMap<Y.Doc, HeldLayers>()

export function heldLayers(ydoc: Y.Doc): HeldLayers {
  const found = held.get(ydoc)
  if (found) return found
  const made = createHeldLayers(ydoc)
  held.set(ydoc, made)
  return made
}

/** Every parent a layer the document holds has been placed under, with its counter. */
export const heldParents = (layer: LayerMap | undefined): ReadonlyMap<string, number> =>
  (layer && readParentEntries(layer)) ?? new Map<string, number>()
