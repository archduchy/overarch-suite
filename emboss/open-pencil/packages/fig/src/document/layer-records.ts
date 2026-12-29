import { maxBy } from 'es-toolkit'

import type { GUID } from '@open-pencil/kiwi/fig'
import type { NodeChange } from '@open-pencil/kiwi/fig/codec'
import { guidToString } from '@open-pencil/kiwi/fig/guid'
import {
  OPEN_PENCIL_PLUGIN_DATA,
  OPEN_PENCIL_PLUGIN_ID,
  savedPluginId
} from '@open-pencil/scene-graph/plugin-data'

import { createSourceIndex, parentIdOf, type SourceIndex } from '../instance-overrides/source-index'
import { symbolOverridesOf } from '../instance-overrides/types'
import { isComponentSetRecord } from '../node-change/convert'
import { MOTION_RECORD_TYPES } from '../node-change/motion/fields'
import { readNodeChangePluginData } from '../node-change/plugin-data'

/** Records that never stand in for a component, whatever names them as one. */
const NEVER_COMPONENTS = new Set([
  'DOCUMENT',
  'CANVAS',
  'INSTANCE',
  'VARIABLE',
  'VARIABLE_SET',
  ...MOTION_RECORD_TYPES
])

/** A record read otherwise than the file has it, as part of it would not show as it stands. */
export interface RecordRepair {
  sourceId: string
  reason:
    | 'page-outside-document'
    | 'component-outside-page'
    /** An instance with layers of its own, shown as the frame that holds them. */
    | 'instance-with-layers'
}

const isRoot = (record: NodeChange): boolean => !record.parentIndex?.guid

/** Figma always gives the document this GUID. */
const isDocumentGuid = (guid: NodeChange['guid']): boolean =>
  guid?.sessionID === 0 && guid.localID === 0

/**
 * The document's own record, whatever type it was saved as: the one the pages hang from, or with
 * no page `0:0`, before a record that only has its type.
 */
export function findDocumentRecord(records: readonly NodeChange[]): NodeChange | undefined {
  const pages = new Map<string, number>()
  for (const record of records) {
    const parent = record.type === 'CANVAS' ? parentIdOf(record) : undefined
    if (parent !== undefined) pages.set(parent, (pages.get(parent) ?? 0) + 1)
  }
  const pagesOf = ({ guid }: NodeChange): number => (guid && pages.get(guidToString(guid))) ?? 0
  const roots = records.filter((record) => isRoot(record) || isDocumentGuid(record.guid))
  const holders = roots.filter((record) => record.type !== 'CANVAS' && pagesOf(record) > 0)
  return (
    holders.find((record) => isDocumentGuid(record.guid)) ??
    holders.find((record) => record.type === 'DOCUMENT') ??
    maxBy(holders, pagesOf) ??
    roots.find((record) => isDocumentGuid(record.guid)) ??
    roots.find((record) => record.type === 'DOCUMENT') ??
    records.find((record) => record.type === 'DOCUMENT')
  )
}

/** Whether a record hangs from itself, through its parents. */
function isInLoop(record: NodeChange, sources: SourceIndex['sources']): boolean {
  const seen = new Set<NodeChange>()
  let current: NodeChange | undefined = record
  while (current && !seen.has(current)) {
    seen.add(current)
    current = sources.get(parentIdOf(current) ?? '')
  }
  return current !== undefined
}

/**
 * Hangs the document's pages from it and puts components on a page whose parents the file lacks,
 * so both can be read. Returns whether any record moved, which the index was built without.
 */
function settleHierarchy(
  records: readonly NodeChange[],
  { sources }: SourceIndex,
  repairs: RecordRepair[]
): boolean {
  const document = findDocumentRecord(records)
  if (!document?.guid) return false
  const documentId = guidToString(document.guid)
  let moved = false
  const move = (record: NodeChange, guid: GUID, reason: RecordRepair['reason']): void => {
    record.parentIndex = { guid, position: record.parentIndex?.position ?? '' }
    if (record.guid) repairs.push({ sourceId: guidToString(record.guid), reason })
    moved = true
  }
  if (!isRoot(document)) {
    document.parentIndex = undefined
    moved = true
  }
  const pages = records.filter((record) => record.type === 'CANVAS' && record !== document)
  for (const page of pages) {
    const parentId = parentIdOf(page)
    if (parentId === documentId) continue
    const parent = sources.get(parentId ?? '')
    if (!parent || isRoot(parent) || isInLoop(page, sources))
      move(page, document.guid, 'page-outside-document')
  }
  const holder = pages.find((page) => page.internalOnly) ?? pages.at(0)
  for (const record of records)
    if (record.type === 'SYMBOL' && holder?.guid && !sources.has(parentIdOf(record) ?? ''))
      move(record, holder.guid, 'component-outside-page')
  return moved
}

/**
 * One record for each GUID, for a file that repeats some: the first stands for them all, except
 * that a layer is kept before a style, which would leave the layer out of its page.
 */
function withoutRepeats(records: readonly NodeChange[]): NodeChange[] {
  const kept = new Map<string, NodeChange>()
  const unnamed: NodeChange[] = []
  for (const record of records) {
    if (!record.guid) {
      unnamed.push(record)
      continue
    }
    const id = guidToString(record.guid)
    const first = kept.get(id)
    if (!first || (first.styleType && !record.styleType)) kept.set(id, record)
  }
  return [...kept.values(), ...unnamed]
}

/** The records an index holds, each GUID once and in its place, and the index over them. */
export function indexActive(
  active: NodeChange[],
  repairs: RecordRepair[]
): { records: NodeChange[]; index: SourceIndex } {
  const found = createSourceIndex(active)
  const records = found.sources.size === active.length ? active : withoutRepeats(active)
  const index = records === active ? found : createSourceIndex(records)
  return {
    records,
    index: settleHierarchy(records, index, repairs) ? createSourceIndex(records) : index
  }
}

/** Records whose own type says what they are, whatever OpenPencil's mark on them says. */
const UNMARKED = new Set(['CANVAS', 'SYMBOL', 'INSTANCE'])

/**
 * Drops what does not belong to a record of its type: component fields on a layer that is no
 * instance, and on a page, component or instance the mark that makes a frame a component set.
 */
function dropStrayFields(record: NodeChange): void {
  const { nodeType } = OPEN_PENCIL_PLUGIN_DATA
  if (UNMARKED.has(record.type ?? '') && readNodeChangePluginData(record, nodeType))
    record.pluginData = record.pluginData?.filter(
      (entry) => entry.key !== nodeType.key || savedPluginId(entry) !== OPEN_PENCIL_PLUGIN_ID
    )
  if (record.type === 'INSTANCE') return
  if (record.symbolData) record.symbolData = undefined
  if (record.derivedSymbolData) record.derivedSymbolData = undefined
}

/**
 * Whether a variable or collection is one, and not a layer saved as one. Every layer is saved
 * with a size, which Figma gives no variable; one that has a collection is a variable still.
 */
function isResource(record: NodeChange, parent: NodeChange): boolean {
  if (!record.size) return true
  return parent.type === 'CANVAS' && !!(record.variableSetID ?? record.variableSetModes)
}

/** Gives a record decoded again the type and place its header settled on. */
export function settleRecord(record: NodeChange, header: NodeChange): void {
  record.type = header.type
  record.parentIndex = header.parentIndex
  dropStrayFields(record)
}

/**
 * Gives records saved with a type their place in the document rules out the type they stand for,
 * so they and the layers in them open: a document, page or variable among the layers is a frame,
 * whatever lies directly under the document is a page, and a layer with layers of its own that an
 * instance shows is a component. `record` is the whole record, `header` the one the index holds.
 */
export function createRecordTypes(
  records: readonly NodeChange[],
  { sources, children }: SourceIndex,
  repairs: RecordRepair[]
) {
  const document = findDocumentRecord(records)
  const shown = new Map<NodeChange, NodeChange[]>()

  const isMotion = (type: NodeChange['type']): boolean => MOTION_RECORD_TYPES.has(type ?? '')

  const isLayer = ({ type, internalOnly }: NodeChange): boolean => !isMotion(type) && !internalOnly

  const holdsLayers = ({ guid }: NodeChange): boolean => !!guid && children.has(guidToString(guid))

  /** The layers a file holds for an instance itself; Figma saves only what it changes in it. */
  const holdsOwnLayers = ({ guid }: NodeChange): boolean =>
    !!guid && !!children.get(guidToString(guid))?.some((child) => !isMotion(child.type))

  /**
   * An instance with layers of its own is a frame that was made one, and shows them, whatever it
   * names: a component it names is still there, but nothing else would show those layers.
   */
  const settleInstance = (record: NodeChange): NodeChange['type'] => {
    if (!record.guid || !holdsOwnLayers(record)) return 'INSTANCE'
    repairs.push({ sourceId: guidToString(record.guid), reason: 'instance-with-layers' })
    return 'FRAME'
  }

  const typeOf = (record: NodeChange, header: NodeChange): NodeChange['type'] => {
    const { type } = record
    if (header === document) return 'DOCUMENT'
    const parent = sources.get(parentIdOf(record) ?? '')
    // Only the document is one; any other record saved so holds nothing a page shows.
    if (!parent) return type === 'DOCUMENT' ? 'FRAME' : type
    const isVariable = type === 'VARIABLE' || type === 'VARIABLE_SET'
    if (parent === document) return isVariable && !holdsLayers(record) ? type : 'CANVAS'
    if (isVariable) return isResource(record, parent) ? type : 'FRAME'
    if (type === 'DOCUMENT' || type === 'CANVAS') return 'FRAME'
    if (isMotion(type) && record.size && isLayer(parent)) return 'FRAME'
    return type === 'INSTANCE' ? settleInstance(record) : type
  }

  const noteShown = (header: NodeChange, component: NodeChange['guid']): void => {
    if (!component) return
    const target = sources.get(guidToString(component))
    if (!target || target.type === 'SYMBOL') return
    const instances = shown.get(target)
    if (instances) instances.push(header)
    else shown.set(target, [header])
  }

  const isInside = (record: NodeChange, id: string): boolean => {
    const seen = new Set<string>()
    let current = parentIdOf(record)
    while (current !== undefined && !seen.has(current)) {
      if (current === id) return true
      seen.add(current)
      const parent = sources.get(current)
      current = parent && parentIdOf(parent)
    }
    return false
  }

  return {
    read(record: NodeChange, header: NodeChange): void {
      record.parentIndex = header.parentIndex
      const type = typeOf(record, header)
      if (type !== record.type) {
        record.type = type
        header.type = type
      }
      dropStrayFields(record)
      noteShown(header, record.symbolData?.symbolID)
      for (const override of symbolOverridesOf(record))
        if (override.overriddenSymbolID) noteShown(header, override.overriddenSymbolID)
    },
    /** Once every record is read. */
    finish(whole: (header: NodeChange) => NodeChange): void {
      for (const [target, instances] of shown) {
        const id = target.guid && guidToString(target.guid)
        const layers = id === undefined ? undefined : children.get(id)
        if (id === undefined || !layers || target.styleType) continue
        if (NEVER_COMPONENTS.has(target.type ?? '')) continue
        // A set shows no layers of its own, and a component holding its own instance never ends.
        if (layers.some((layer) => layer.type === 'SYMBOL')) continue
        if (instances.some((instance) => isInside(instance, id))) continue
        if (isComponentSetRecord(whole(target))) continue
        target.type = 'SYMBOL'
      }
    }
  }
}

/** Gives records held whole the types they stand for, and drops what those types leave over. */
export function settleRecords(
  records: readonly NodeChange[],
  index: SourceIndex,
  repairs: RecordRepair[]
): void {
  const types = createRecordTypes(records, index, repairs)
  for (const record of records) types.read(record, record)
  types.finish((record) => record)
  for (const record of records) dropStrayFields(record)
}
