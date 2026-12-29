import { once } from 'es-toolkit/function'
import { isEqual } from 'es-toolkit/predicate'

import type { NoteLeftOut } from '@open-pencil/fig'
import {
  isReadableVariableData,
  storableSource,
  unsupportedExpressionData
} from '@open-pencil/fig/node-change'
import { getSchemaBytes } from '@open-pencil/kiwi/fig/codec'
import {
  compileSchema,
  decodeBinarySchema,
  encodeWritable,
  type RuntimeCodec
} from '@open-pencil/kiwi/schema-runtime'
import type { SceneGraph, SourceMetadata } from '@open-pencil/scene-graph'
import { createDefaultSourceMetadata } from '@open-pencil/scene-graph/node-defaults'
import { isMemoryShortage } from '@open-pencil/std/errors'
import { isRecord } from '@open-pencil/std/records'

import { exportSchema } from './schema'

/** Drops collections and modes that are none, and whether there were any. */
function dropMissingModes(graph: SceneGraph): boolean {
  let dropped = false
  for (const [id, collection] of graph.variableCollections) {
    const modes: unknown = isRecord(collection) ? collection.modes : null
    if (Array.isArray(modes) && modes.every(isRecord)) continue
    dropped = true
    if (Array.isArray(modes)) collection.modes = collection.modes.filter(isRecord)
    else if (isRecord(collection)) collection.modes = []
    else graph.variableCollections.delete(id)
  }
  return dropped
}

/** The document's maps, which a save lists. */
const MAPS = [
  'images',
  'variables',
  'variableCollections',
  'enabledLibraries'
] as const satisfies readonly (keyof SceneGraph)[]

/** Gives a document an empty map for each that is none, and whether one was. */
function replaceMissingMaps(graph: SceneGraph): boolean {
  const missing = MAPS.filter((field) => {
    const map: unknown = graph[field]
    return !(map instanceof Map)
  })
  Object.assign(graph, Object.fromEntries(missing.map((field) => [field, new Map()])))
  return missing.length > 0
}

/**
 * Gives layers whose metadata or list of children is none an empty one, as a document whose maps
 * are none, and drops collections and modes that are none.
 * This changes the document itself, which reads all of these when it loads another page.
 * `noteLeftOut` is told of the metadata that was no metadata, which is all that is lost.
 */
export function replaceMissingParts(graph: SceneGraph, noteLeftOut?: NoteLeftOut): boolean {
  let replaced = replaceMissingMaps(graph)
  for (const node of graph.nodes.values()) {
    if (!isRecord(node.source) || !isRecord(node.source.fig)) {
      noteLeftOut?.({ name: node.name, field: 'source' })
      node.source = createDefaultSourceMetadata()
      replaced = true
    }
    if (!Array.isArray(node.childIds)) {
      node.childIds = []
      replaced = true
    }
  }
  return dropMissingModes(graph) || replaced
}

/** What layers keep of their files that a save changes: as they have it, and as it can write it. */
export type StorableSources = ReadonlyMap<
  string,
  { readonly from: SourceMetadata; readonly to: SourceMetadata }
>

/**
 * What each layer keeps of its file without what no `.fig` can hold, such as a value a
 * collaborator's edit left, for the layers that keep any. The codec must be ready (`initCodec`).
 */
export function storableSources(graph: SceneGraph): StorableSources {
  const { compiled } = exportSchema(graph)
  return new Map(
    [...graph.nodes].flatMap(([id, node]) => {
      const to = storableSource(node.source, compiled)
      return to === node.source ? [] : [[id, { from: node.source, to }]]
    })
  )
}

/** The values of a layer's file `from` has that `to` lacks or changed, by their fields. */
function changedFields(from: SourceMetadata['fig'], to: SourceMetadata['fig']): string[] {
  const changed = (left: object, right: object): string[] => {
    const kept = new Map<string, unknown>(Object.entries(right))
    return Object.entries(left).flatMap(([field, value]) =>
      value === undefined || value === null || isEqual(kept.get(field), value) ? [] : [field]
    )
  }
  return changed(from, to).flatMap((field) =>
    field === 'rawNodeFields' && isRecord(from.rawNodeFields)
      ? changed(from.rawNodeFields, to.rawNodeFields)
      : [field]
  )
}

/** Tells `noteLeftOut` of what `sources` leaves out of the layers of `graph`. */
export function noteStorableSources(
  graph: SceneGraph,
  sources: StorableSources,
  noteLeftOut: NoteLeftOut
): void {
  for (const [id, { from, to }] of sources) {
    const name = graph.getNode(id)?.name ?? ''
    for (const field of changedFields(from.fig, to.fig)) noteLeftOut({ name, field })
  }
}

/** What a save of a document can hold, to check values from someone else before it takes them. */
export interface FigFileValues {
  /** What a layer kept of its file with only what a save can write; `source` itself if all. */
  storableSource(source: SourceMetadata): SourceMetadata
  /** Whether a save can write a kept expression, one the app does not evaluate. */
  isStorableExpression(value: Record<string, unknown>): boolean
}

/** The app's own schema, which a check may need before a file was opened or saved. */
const ownCodec = once(() => compileSchema(decodeBinarySchema(getSchemaBytes())))

/** Whether `codec` writes all of a kept expression, one the app does not evaluate. */
export function canWriteExpression(codec: RuntimeCodec, value: Record<string, unknown>): boolean {
  let whole = true
  try {
    const data = unsupportedExpressionData(value)
    if (!isReadableVariableData(data)) return false
    encodeWritable(codec, 'VariableData', data, () => (whole = false))
  } catch (error) {
    if (isMemoryShortage(error)) throw error
    return false
  }
  return whole
}

/** What a save of the document `graph` gives can hold, which may be another one by each check. */
export function figFileValues(graph: () => SceneGraph): FigFileValues {
  // Compiling a file's own schema takes longer than most checks.
  let latest: { of: Uint8Array | undefined; codec: RuntimeCodec } | null = null
  const codec = () => {
    const current = graph()
    const of = current.figSchemaDeflated ?? undefined
    if (!latest || latest.of !== of) {
      latest = { of, codec: of ? exportSchema(current).compiled : ownCodec() }
    }
    return latest.codec
  }
  return {
    storableSource: (source) => storableSource(source, codec()),
    isStorableExpression: (value) => canWriteExpression(codec(), value)
  }
}
