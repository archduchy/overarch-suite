import { isPlainObject } from 'es-toolkit/predicate'
import * as Y from 'yjs'

import type { SourceMetadata } from '@open-pencil/scene-graph'

import { heldLayers, keptPropertyCopies, propertyIdsIn, recordId, type RecordKind } from './held'

/** What a file's record says of the layer itself, which its reader never keeps with the rest. */
const NOT_KEPT: ReadonlySet<string> = new Set([
  'guid',
  'type',
  'phase',
  'parentIndex',
  'symbolData',
  'symbolOverrides',
  'derivedSymbolData',
  'isSlotContent'
])

/** What the data a layer kept of its file may point at. */
export interface FileTargets {
  hasProperty(id: string): boolean
  /** What kind of layer was read from a record, or null where none is known. */
  fromRecord(id: string): RecordKind | null
  /** Whether a layer of the document holds the same already, which a copy of it has too. */
  isHeld(part: string, value: unknown): boolean
}

/** Tells equal plain values apart from others, whatever order their fields are in. */
const textOf = (value: unknown): string =>
  JSON.stringify(value, (_, item: unknown) => {
    if (item instanceof Uint8Array) return [...item]
    if (!isPlainObject(item)) return item
    return Object.fromEntries(Object.entries(item).sort(([one], [other]) => (one < other ? -1 : 1)))
  })

const PROPERTY_COPY = 'componentPropDefs'
const OVERRIDE = 'override'

/** The record of the layer an override is for: the last its path names. */
function overriddenRecord(override: unknown): string | null {
  if (!isPlainObject(override) || !isPlainObject(override.guidPath)) return null
  const { guids } = override.guidPath
  return Array.isArray(guids) ? recordId(guids.at(-1)) : null
}

function* danglingParts(
  source: unknown,
  targets: Omit<FileTargets, 'isHeld'>
): Iterable<[part: string, value: unknown]> {
  const fig = isPlainObject(source) && isPlainObject(source.fig) ? source.fig : {}
  const raw = isPlainObject(fig.rawNodeFields) ? fig.rawNodeFields : {}
  for (const key of Object.keys(raw)) if (NOT_KEPT.has(key)) yield [key, raw[key]]
  for (const copy of keptPropertyCopies(source)) {
    if (!isPlainObject(copy) || !copy.parentPropDefId) continue
    const property = recordId(copy.parentPropDefId)
    if (property === null || !targets.hasProperty(property)) yield [PROPERTY_COPY, copy]
  }
  for (const override of Array.isArray(fig.symbolOverrides) ? fig.symbolOverrides : []) {
    if (!isPlainObject(override) || !override.overriddenSymbolID) continue
    const record = overriddenRecord(override)
    if (record !== null && targets.fromRecord(record) === 'other') yield [OVERRIDE, override]
  }
}

const NOWHERE = { hasProperty: () => false, fromRecord: () => 'other' as const }
/** Whether what a layer kept of its file names anything that may be gone from the document. */
export const namesOthers = (source: unknown): boolean =>
  danglingParts(source, NOWHERE)[Symbol.iterator]().next().done !== true

/** The values of a layer that may hold kept file data: its own, and those of its overrides. */
export function* sourcesIn(layer: Y.Map<unknown>): Iterable<unknown> {
  yield layer.get('source')
  const overrides = layer.get('instanceOverrides')
  if (!(overrides instanceof Y.Map)) return
  for (const [key, entry] of overrides.entries())
    if (key.endsWith('source') && isPlainObject(entry)) yield entry.value
}

/**
 * What the data of a file may point at in a document, and in what an edit adds to it: the
 * properties `added` declares and the records its layers were read from. `knows` says whether who
 * makes the edit has heard of what a layer's type is.
 */
export function createFileTargets(
  ydoc: Y.Doc,
  added: () => Iterable<{ field: string; value: unknown; isInstance: boolean }>,
  knows: (type: Y.Item | undefined) => boolean = () => true
): FileTargets {
  let known: { properties: Set<string>; records: Map<string, boolean> } | null = null
  function readAdded() {
    if (known) return known
    known = { properties: new Set(), records: new Map() }
    for (const { field, value, isInstance } of added()) {
      if (field === 'componentPropertyDefinitions')
        for (const id of propertyIdsIn(field, value)) known.properties.add(id)
      if (field !== 'source' || !isPlainObject(value) || typeof value.id !== 'string') continue
      known.records.set(value.id, isInstance || !!known.records.get(value.id))
    }
    return known
  }
  const kinds = new Map<string, RecordKind | null>()
  function kindOf(id: string): RecordKind | null {
    const known = kinds.get(id)
    if (known !== undefined) return known
    const found = heldLayers(ydoc).fromRecord(id, knows)
    const isInstance = readAdded().records.get(id)
    const added = isInstance === undefined ? found : 'other'
    const kind = found === 'instance' || isInstance ? 'instance' : added
    kinds.set(id, kind)
    return kind
  }
  const targets = {
    hasProperty: (id: string) => heldLayers(ydoc).hasProperty(id) || readAdded().properties.has(id),
    fromRecord: kindOf
  }
  let held: Set<string> | null = null
  function readHeld() {
    if (held) return held
    held = new Set()
    for (const layer of ydoc.getMap('nodes').values()) {
      if (!(layer instanceof Y.Map)) continue
      for (const source of sourcesIn(layer as Y.Map<unknown>))
        for (const [part, value] of danglingParts(source, targets)) held.add(part + textOf(value))
    }
    return held
  }
  return { ...targets, isHeld: (part, value) => readHeld().has(part + textOf(value)) }
}

/**
 * What a layer kept of its file without the parts that point at nothing, which no file has: a
 * save would write them, and the file might not open. It is `source` itself where there are none.
 */
export function withoutDangling(
  source: SourceMetadata,
  now: unknown,
  targets: FileTargets
): SourceMetadata {
  const heldHere = new Set<string>()
  let isRead = false
  const isOut = (part: string, value: unknown) => {
    if (!isRead)
      for (const [held, item] of danglingParts(now, targets)) heldHere.add(held + textOf(item))
    isRead = true
    return !heldHere.has(part + textOf(value)) && !targets.isHeld(part, value)
  }
  const out = new Map<string, Set<unknown>>()
  for (const [part, value] of danglingParts(source, targets)) {
    if (!isOut(part, value)) continue
    out.set(part, (out.get(part) ?? new Set()).add(value))
  }
  if (out.size === 0) return source
  const { fig } = source
  const rawNodeFields = Object.fromEntries(
    Object.entries(fig.rawNodeFields).filter(([key]) => !NOT_KEPT.has(key) || !out.has(key))
  )
  const copies = out.get(PROPERTY_COPY)
  if (copies) {
    rawNodeFields[PROPERTY_COPY] = keptPropertyCopies(source).filter((copy) => !copies.has(copy))
  }
  const overrides = out.get(OVERRIDE)
  const symbolOverrides = overrides
    ? fig.symbolOverrides.filter((override) => !overrides.has(override))
    : fig.symbolOverrides
  return { ...source, fig: { ...fig, rawNodeFields, symbolOverrides } }
}
