import { once } from 'es-toolkit/function'
import { isEqual } from 'es-toolkit/predicate'

import type { FigUnreadVariable, NoteLeftOut } from '@open-pencil/fig'
import {
  claimNewGuid,
  collectionPluginDataNodeChange,
  isReadableVariableData,
  parseGuidOrNull,
  variableMetadataNodeChange,
  variableValueToKiwi
} from '@open-pencil/fig/node-change'
import type { GUID } from '@open-pencil/kiwi/fig'
import type { NodeChange, VariableDataEntry } from '@open-pencil/kiwi/fig/codec'
import { guidToString, stringToGuid } from '@open-pencil/kiwi/fig/guid'
import type {
  SceneGraph,
  SceneNode,
  Variable,
  VariableCollection,
  VariableCollectionMode,
  VariableValue
} from '@open-pencil/scene-graph'
import { fractionalPosition, orderKeyBetween } from '@open-pencil/scene-graph/order-keys'
import {
  defaultVariableValue,
  everyVariableIdOf,
  isUnsupportedVariableValue,
  modesDefaultFirst
} from '@open-pencil/scene-graph/variables'
import { isMemoryShortage } from '@open-pencil/std/errors'

import { exportSchema } from './schema'
import { canWriteExpression } from './storable'

/**
 * The GUID an ID is, or null for one that only reads as a GUID, as "1:07" does: another record may
 * be the one that has it.
 */
export function ownIdGuid(id: string): GUID | null {
  const guid = parseGuidOrNull(id)
  return guid && guidToString(guid) === id ? guid : null
}

/**
 * Identity allocation shared by the two writers. The document exporter and the clipboard
 * both emit variables, modes and shared styles ahead of the nodes that reference them; when
 * each allocated its own way the two drifted.
 */
export function assignVariableGuid(
  id: string,
  localIdCounter: { value: number },
  assignedGuidValues: Set<string>,
  nodeSourceGuidValues: Set<string>,
  keepsGuid: (id: string) => boolean = () => true
): GUID {
  const own = keepsGuid(id) ? ownIdGuid(id) : null
  if (own && !assignedGuidValues.has(id) && !nodeSourceGuidValues.has(id)) {
    assignedGuidValues.add(id)
    return own
  }
  return claimNewGuid(0, localIdCounter, assignedGuidValues)
}

export function assignVariableGuids(
  graph: SceneGraph,
  localIdCounter: { value: number },
  varIdToGuid: Map<string, GUID>,
  collectionIdToGuid: Map<string, GUID>,
  modeIdToGuid: Map<string, GUID>,
  assignedGuidValues: Set<string>,
  nodeSourceGuidValues: Set<string>,
  keepsGuid?: (id: string) => boolean
): void {
  for (const [colId, col] of graph.variableCollections) {
    const colGuid = assignVariableGuid(
      colId,
      localIdCounter,
      assignedGuidValues,
      nodeSourceGuidValues,
      keepsGuid
    )
    collectionIdToGuid.set(colId, colGuid)
    for (const mode of col.modes) {
      const modeGuid = assignVariableGuid(
        mode.modeId,
        localIdCounter,
        assignedGuidValues,
        nodeSourceGuidValues,
        keepsGuid
      )
      modeIdToGuid.set(mode.modeId, modeGuid)
    }
    for (const varId of everyVariableIdOf(graph, colId)) {
      if (varIdToGuid.has(varId)) continue
      const varGuid = assignVariableGuid(
        varId,
        localIdCounter,
        assignedGuidValues,
        nodeSourceGuidValues,
        keepsGuid
      )
      varIdToGuid.set(varId, varGuid)
    }
  }
}

/**
 * Where Figma lists each mode: where the file saved it, and a new mode after the rest. A
 * collection made in OpenPencil lists its modes in their order.
 */
function modeSortPositions(modes: readonly VariableCollectionMode[]) {
  if (modes.every((mode) => !mode.sortPosition))
    return modes.map((mode, index) => ({ mode, sortPosition: fractionalPosition(index) }))
  let last = modes.reduce<string | null>(
    (highest, mode) =>
      mode.sortPosition && (!highest || mode.sortPosition > highest) ? mode.sortPosition : highest,
    null
  )
  return modes.map((mode) => {
    if (mode.sortPosition) return { mode, sortPosition: mode.sortPosition }
    last = orderKeyBetween(last, null)
    return { mode, sortPosition: last }
  })
}

/**
 * Shared styles live on the internal canvas and need a GUID before any node cites them. A style
 * read from Figma keeps the GUID it came with, which its ID spells; the others take new ones.
 */
export function assignSharedStyleGuids(
  styles: readonly SceneNode[],
  localIdCounter: { value: number },
  nodeIdToGuid: Map<string, GUID>,
  assignedGuidValues: Set<string>
): void {
  for (const style of styles) {
    if (nodeIdToGuid.has(style.id)) continue
    // A style read from Figma keeps its GUID, compared in the form the ID parses to.
    const imported = style.source.id ? parseGuidOrNull(style.source.id) : null
    const value = imported ? guidToString(imported) : null
    if (imported && value && !assignedGuidValues.has(value)) {
      nodeIdToGuid.set(style.id, imported)
      assignedGuidValues.add(value)
      continue
    }
    nodeIdToGuid.set(style.id, claimNewGuid(1, localIdCounter, assignedGuidValues))
  }
}

/**
 * Order keys for one parent, in call order. Collections, variables, shared styles and the
 * canvas's own layers all append to the internal canvas, so they share one sequence rather
 * than each numbering from zero and handing siblings the same key.
 */
export function sequentialPositions(start = 0): () => string {
  let index = start
  return () => fractionalPosition(index++)
}

/** The modes a file gives a collection. It opens none without one, so an odd one gets a first. */
function savedModes(collection: VariableCollection): VariableCollectionMode[] {
  return collection.modes.length > 0
    ? modesDefaultFirst(collection)
    : [{ modeId: collection.id, name: 'Mode 1' }]
}

/** What a write of variables looks up for each value. */
interface ValueWrite {
  graph: SceneGraph
  ids: ReadonlyMap<string, GUID>
  modes: ReadonlyMap<string, GUID>
  /** Whether the file's schema has all of a kept expression, which would not open without it. */
  canWriteKept: (value: Record<string, unknown>) => boolean
  noteLeftOut?: NoteLeftOut
}

/** Whether a number a record would hold is one, and for a variable that holds numbers. */
const isSoundNumber = (number: number | undefined, type: Variable['type']) =>
  number === undefined || (Number.isFinite(number) && (type === 'FLOAT' || type === 'TIMING'))

/** A variable's value in one mode as a record holds it, or undefined for one no record can hold. */
function storedValue(
  { graph, ids, modes, canWriteKept }: ValueWrite,
  value: VariableValue,
  { type }: Variable,
  modeId: string
): VariableDataEntry | undefined {
  try {
    if (isUnsupportedVariableValue(value) && !canWriteKept(value.value)) return undefined
    const data = variableValueToKiwi(graph, value, type, ids, modes, modeId)
    if (!isSoundNumber(data.value?.floatValue, type)) return undefined
    return isReadableVariableData(data) ? data : undefined
  } catch (error) {
    if (isMemoryShortage(error)) throw error
    // A formula of another type, or one naming a variable that is gone, costs its own mode only.
    return undefined
  }
}

/** A variable's values by mode. A file with a variable that has none does not open. */
function storedValues(
  write: ValueWrite,
  variable: Variable,
  [first, ...rest]: readonly VariableCollectionMode[]
) {
  const { modes } = write
  const entry = (mode: string, value: VariableValue) => {
    const variableData = storedValue(write, value, variable, mode)
    if (!variableData && !variable.deleted)
      write.noteLeftOut?.({ name: variable.name, field: 'valuesByMode' })
    return variableData ? [{ modeID: modes.get(mode) ?? stringToGuid(mode), variableData }] : []
  }
  const values = Object.entries(variable.valuesByMode)
  const entries = values.flatMap(([mode, value]) => entry(mode, value))
  const known = [first, ...rest].some(({ modeId }) => {
    const id = modes.get(modeId) ?? stringToGuid(modeId)
    return entries.some(({ modeID }) => isEqual(modeID, id))
  })
  return known ? entries : [...entries, ...entry(first.modeId, defaultVariableValue(variable.type))]
}

/** One the file already left without a collection, or in one never read, stays as it was. */
function unreadToKeep(
  graph: SceneGraph,
  unread: readonly FigUnreadVariable[]
): readonly FigUnreadVariable[] {
  const ids = new Set(unread.flatMap(({ record: { guid } }) => (guid ? guidToString(guid) : [])))
  return unread.filter(
    ({ collectionId }) =>
      !collectionId || graph.variableCollections.has(collectionId) || ids.has(collectionId)
  )
}

/**
 * The document's collections and variables, deleted ones included, then the variable records it
 * never read, which go back as the file saved them unless their collection is gone. `noteLeftOut`
 * is told of each value no record can hold.
 */
export function appendVariableNodeChanges(
  graph: SceneGraph,
  changes: NodeChange[],
  parent: GUID,
  ids: Map<string, GUID>,
  modes: Map<string, GUID>,
  nextPosition: () => string = sequentialPositions(),
  unread: readonly FigUnreadVariable[] = [],
  collectionIds: ReadonlyMap<string, GUID> = ids,
  noteLeftOut?: NoteLeftOut
): void {
  const modeKey = (modeId: string) => guidToString(modes.get(modeId) ?? stringToGuid(modeId))
  // Compiled only for a document that has a kept expression, as few do.
  const codec = once(() => exportSchema(graph).compiled)
  const write: ValueWrite = {
    graph,
    ids,
    modes,
    canWriteKept: (value) => canWriteExpression(codec(), value),
    noteLeftOut
  }
  // A file with two records of one ID does not open, and a list may name a variable twice.
  const written = new Set<string>()
  const isFirst = (guid: GUID) => written.size < written.add(guidToString(guid)).size
  for (const collection of graph.variableCollections.values()) {
    const guid = collectionIds.get(collection.id) ?? stringToGuid(collection.id)
    if (!isFirst(guid)) continue
    const collectionModes = savedModes(collection)
    changes.push({
      guid,
      parentIndex: { guid: parent, position: nextPosition() },
      type: 'VARIABLE_SET',
      name: collection.name,
      phase: 'CREATED',
      strokeAlign: 'CENTER',
      strokeJoin: 'BEVEL',
      variableSetModes: modeSortPositions(collectionModes).map(({ mode, sortPosition }) => ({
        id: modes.get(mode.modeId) ?? stringToGuid(mode.modeId),
        name: mode.name,
        sortPosition
      })),
      pluginData: collectionPluginDataNodeChange(collection, modeKey),
      key: collection.key,
      version: collection.version,
      ...(collection.deleted ? { isSoftDeleted: true } : {})
    })
    const variables = everyVariableIdOf(graph, collection.id).flatMap(
      (id) => graph.variables.get(id) ?? []
    )
    for (const variable of variables) {
      const variableGuid = ids.get(variable.id) ?? stringToGuid(variable.id)
      if (!isFirst(variableGuid)) continue
      changes.push({
        guid: variableGuid,
        parentIndex: { guid: parent, position: nextPosition() },
        type: 'VARIABLE',
        name: variable.name,
        phase: 'CREATED',
        strokeAlign: 'CENTER',
        strokeJoin: 'BEVEL',
        // A collection with a library key is named by it, as Figma names a library's.
        variableSetID: collection.key
          ? { assetRef: { key: collection.key, version: collection.version } }
          : { guid },
        variableResolvedType: variable.type,
        variableDataValues: {
          entries: storedValues(write, variable, collectionModes)
        },
        ...variableMetadataNodeChange(variable, modeKey),
        key: variable.key,
        version: variable.version,
        ...(variable.deleted ? { isSoftDeleted: true } : {})
      })
    }
  }
  for (const { record, collectionId } of unreadToKeep(graph, unread)) {
    if (record.guid && !isFirst(record.guid)) continue
    const kept = structuredClone(record)
    // A record named its collection as its parent, which the internal canvas now is.
    if (!kept.variableSetID && collectionId)
      kept.variableSetID = {
        guid: collectionIds.get(collectionId) ?? stringToGuid(collectionId)
      }
    changes.push({ ...kept, parentIndex: { guid: parent, position: nextPosition() } })
  }
}
