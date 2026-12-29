import type { NoteLeftOut } from '@open-pencil/fig'
import type { SceneGraph, Variable, VariableCollection } from '@open-pencil/scene-graph'
import { isRecord, type UnknownRecord } from '@open-pencil/std/records'

import { shapedLike } from './shapes'

/** What every variable has, and what it may have. */
const VARIABLE = { name: '', type: '', collectionId: '', valuesByMode: {} }
const VARIABLE_EXTRAS = {
  description: '',
  scopes: [],
  codeSyntax: {},
  expressions: {},
  pluginData: [],
  key: '',
  version: ''
}
const COLLECTION = { name: '', modes: [], defaultModeId: '', variableIds: [] }
const COLLECTION_EXTRAS = { modeAttribute: '', pluginData: [], key: '', version: '' }

const isMode = (item: unknown) => isRecord(item) && typeof item.modeId === 'string'
const isText = (item: unknown) => typeof item === 'string'
const ITEMS: Readonly<Record<string, (item: unknown) => boolean>> = {
  modes: isMode,
  variableIds: isText,
  scopes: isText,
  pluginData: isRecord
}

/** What the fields of `value` that are not like `usual`, or like `extras` if set, are to be. */
function wrongFields(
  id: string,
  value: UnknownRecord,
  usual: UnknownRecord,
  extras: UnknownRecord
): UnknownRecord {
  const wrong = Object.entries({ id, ...usual, ...extras }).flatMap(([field, like]) => {
    const own = value[field]
    if (field === 'id') return own === id ? [] : [[field, id]]
    if (own === undefined && field in extras) return []
    if (field in extras && shapedLike(own, like) === like && own !== like)
      return [[field, undefined]]
    const shaped = shapedLike(own, like)
    const items = Array.isArray(shaped) && field in ITEMS ? shaped.filter(ITEMS[field]) : null
    if (items && items.length !== (shaped as unknown[]).length) return [[field, items]]
    return shaped === own ? [] : [[field, shaped]]
  })
  return Object.fromEntries(wrong)
}

/** Notes the values `fields` takes the place of in `record`, or the whole record with no `fields`. */
function noteWrong(
  record: unknown,
  fields: UnknownRecord | null,
  noteLeftOut: NoteLeftOut | undefined
): void {
  if (!noteLeftOut) return
  const held = isRecord(record) ? record : {}
  const name = typeof held.name === 'string' ? held.name : ''
  if (!fields) noteLeftOut({ name, field: 'variables' })
  for (const field of Object.keys(fields ?? {}))
    if (held[field] !== undefined) noteLeftOut({ name, field })
}

function repairedRecords<T extends Variable | VariableCollection>(
  records: ReadonlyMap<string, T>,
  usual: UnknownRecord,
  extras: UnknownRecord,
  noteLeftOut: NoteLeftOut | undefined
): Map<string, T> | null {
  let changed = false
  const repaired = new Map<string, T>()
  for (const [id, record] of records) {
    const fields = isRecord(record) ? wrongFields(id, record, usual, extras) : null
    if (!fields || Object.keys(fields).length > 0) changed = true
    if (fields) repaired.set(id, { ...record, ...fields })
    noteWrong(record, fields, noteLeftOut)
  }
  return changed ? repaired : null
}

/** The collections with the variables of theirs they do not list, or null when they list all. */
function completeCollections(
  collections: ReadonlyMap<string, VariableCollection>,
  variables: ReadonlyMap<string, Variable>
): Map<string, VariableCollection> | null {
  const listed = new Map(
    [...collections].map(([id, collection]) => [id, new Set(collection.variableIds)])
  )
  const completed = new Map<string, VariableCollection>()
  for (const [id, { collectionId, deleted }] of variables) {
    const collection = completed.get(collectionId) ?? collections.get(collectionId)
    if (deleted || !collection || listed.get(collectionId)?.has(id)) continue
    completed.set(collectionId, { ...collection, variableIds: [...collection.variableIds, id] })
  }
  return completed.size === 0 ? null : new Map([...collections, ...completed])
}

/**
 * The document's variables and collections as a file can hold them all, or null when it can hold
 * them as they are. Two people who each add a variable can leave a collection listing one of them.
 * `noteLeftOut` is told of each value that was of another kind.
 */
export function repairedVariables(
  graph: SceneGraph,
  noteLeftOut?: NoteLeftOut
): Pick<SceneGraph, 'variables' | 'variableCollections'> | null {
  const variables = repairedRecords(graph.variables, VARIABLE, VARIABLE_EXTRAS, noteLeftOut)
  const collections = repairedRecords(
    graph.variableCollections,
    COLLECTION,
    COLLECTION_EXTRAS,
    noteLeftOut
  )
  const variableCollections =
    completeCollections(collections ?? graph.variableCollections, variables ?? graph.variables) ??
    collections
  if (!variables && !variableCollections) return null
  return {
    variables: variables ?? graph.variables,
    variableCollections: variableCollections ?? graph.variableCollections
  }
}
