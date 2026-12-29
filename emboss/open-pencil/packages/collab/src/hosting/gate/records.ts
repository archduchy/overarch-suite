import { isEqual } from 'es-toolkit/predicate'
import * as v from 'valibot'
import * as Y from 'yjs'

import { VARIABLE_TYPES } from '@open-pencil/scene-graph'
import { variableValueSchema } from '@open-pencil/scene-graph/variables'

import type { Person } from './knowledge'
import type { Past } from './past'
import {
  isContainer,
  isMap,
  isSame,
  unless,
  UNSTORABLE,
  WRONG_PLACE,
  WRONG_VALUE,
  pathOf,
  type Rule
} from './rule'
import { recordSchema } from './schema'
import { pluginDataSchema, stringsSchema } from './shapes/schema'
import { fitsVariable, holdsNull, type FileValues } from './storable'
import { NewContainer, type Removal, type Write } from './update'
import { isPlainData, isSafeName } from './values'

type RecordFields = Readonly<Record<string, v.GenericSchema>>

/** What a variable and a collection both may carry of the library or plugin they came from. */
const RECORD_FIELDS: RecordFields = {
  key: v.optional(v.string()),
  version: v.optional(v.string()),
  pluginData: v.optional(v.array(pluginDataSchema)),
  deleted: v.optional(v.boolean())
}
const VARIABLE_FIELDS: RecordFields = {
  ...RECORD_FIELDS,
  name: v.string(),
  type: v.picklist(VARIABLE_TYPES),
  collectionId: v.string(),
  description: v.string(),
  hiddenFromPublishing: v.boolean(),
  scopes: v.optional(v.array(v.string())),
  codeSyntax: v.optional(stringsSchema),
  unit: v.optional(v.string()),
  expressions: v.optional(
    v.pipe(recordSchema, v.record(v.string(), v.looseObject({ css: v.string() })))
  )
}
const COLLECTION_FIELDS: RecordFields = {
  ...RECORD_FIELDS,
  name: v.string(),
  defaultModeId: v.string(),
  // A file has no form for a collection without one.
  modes: v.pipe(
    v.array(
      v.looseObject({
        modeId: v.string(),
        name: v.string(),
        libraryModeId: v.optional(v.string()),
        condition: v.optional(v.string()),
        sortPosition: v.optional(v.string())
      })
    ),
    v.minLength(1)
  ),
  variableIds: v.array(v.string()),
  modeAttribute: v.optional(v.string())
}

/** Whether a value has a shape, but for what the document already holds in a list of them. */
function fits(schema: v.GenericSchema, value: unknown, now: unknown): boolean {
  const isShaped = (one: unknown) => v.safeParse(schema, one).success
  if (isShaped(value) || isEqual(value, now)) return true
  if (!Array.isArray(value) || !Array.isArray(now) || value.length === 0) return false
  const held: unknown[] = now
  const isHeld = (item: unknown) => held.some((other) => isEqual(other, item))
  return value.every((item: unknown) => isShaped([item]) || isHeld(item))
}

/** Records of plain fields by id, with one field that may hold a map of its own. */
const recordRule = (
  fields: RecordFields,
  nested: { field: string; schema: v.GenericSchema } | null
): Rule => ({
  write(change, path) {
    const { key, value } = change
    const [id, field] = path
    if (!isSafeName(key)) return WRONG_VALUE
    if (id === undefined) return unless(isMap(value))
    if (field === undefined && key === nested?.field && isMap(value)) return null
    if (isContainer(value) || !isPlainData(value)) return WRONG_VALUE
    if (holdsNull(value) && !isSame(change)) return UNSTORABLE
    if (field !== undefined)
      return unless(field === nested?.field && (isSame(change) || v.is(nested.schema, value)))
    if (key === 'id') return unless(value === id)
    const schema = Object.hasOwn(fields, key) ? fields[key] : null
    return unless(!schema || fits(schema, value, change.now))
  },
  remove: ({ key }, path) =>
    unless(path.length !== 1 || (key !== 'id' && key !== 'name'), WRONG_PLACE)
})

export const variableRule = recordRule(VARIABLE_FIELDS, {
  field: 'valuesByMode',
  schema: variableValueSchema
})
export const collectionRule = recordRule(COLLECTION_FIELDS, null)

/** What an edit writes of each variable's type and values, by the variable's ID. */
function variableWrites(writes: readonly Write[]) {
  const typed = new Map<string, unknown>()
  const given = new Map<string, Map<string, Write>>()
  /** Variables whose values are all new in this edit. */
  const renewed = new Set<string>()
  for (const write of writes) {
    const { path } = write.place
    const [part, id = write.key] = path
    if (part !== 'variables') continue
    // One that Yjs will not keep changes nothing, and the values are held against the one it keeps.
    if (!write.lasts()) continue
    if (path.length > 2) {
      const values = given.get(id) ?? new Map<string, Write>()
      given.set(id, values.set(write.key, write))
    } else if (write.value instanceof NewContainer) renewed.add(id)
    else if (write.key === 'type' && !isSame(write)) typed.set(id, write.value)
  }
  return { typed, given, renewed }
}

const itemIn = (map: unknown, key: string) =>
  map instanceof Y.Map ? (map as Y.Map<unknown>)._map.get(key) : undefined

export interface VariableOptions {
  readonly ydoc: Y.Doc
  readonly file: FileValues
  readonly person: Person
  /** Tells the values of another type than their variable that the document held before. */
  readonly past: Pick<Past, 'wasMisfit' | 'addMisfit'>
}

/**
 * Whether every value an edit gives a variable, or a variable's new type, fits the other. Someone
 * who had not heard of the other when they changed one is taken at their word.
 */
export function fitTheirTypes(
  { ydoc, file, person, past }: VariableOptions,
  writes: readonly Write[]
): boolean {
  const variables = ydoc.getMap('variables')
  const { typed, given, renewed } = variableWrites(writes)
  for (const id of new Set([...typed.keys(), ...given.keys()])) {
    const held = variables.get(id)
    const record = held instanceof Y.Map && !renewed.has(id) ? held : null
    const type = typed.get(id) ?? record?.get('type')
    // One without a type is not read; a type that comes later is held against its values.
    if (type === undefined) continue
    if (!typed.has(id) && !person.knows(itemIn(record, 'type'))) continue
    const isFine = (mode: string, value: unknown) =>
      fitsVariable(value, type, file) || past.wasMisfit(id, mode, type, value)
    const values = given.get(id) ?? new Map<string, Write>()
    for (const [mode, write] of values) {
      if ((typed.has(id) || !isSame(write)) && !isFine(mode, write.value)) return false
    }
    const isKept = ([mode, value]: [string, unknown]) =>
      values.has(mode) || !person.knows(itemIn(before, mode)) || isFine(mode, value)
    const before: unknown = typed.has(id) ? record?.get('valuesByMode') : null
    if (before instanceof Y.Map && ![...before.entries()].every(isKept)) return false
  }
  return true
}

/** Keeps the values that do not fit in the variables an edit changes, as an undo has them again. */
export function rememberMisfits(
  { ydoc, file, past }: VariableOptions,
  changes: readonly Removal[]
) {
  const variables = ydoc.getMap('variables')
  const ids = new Set<string>()
  for (const change of changes) {
    const [part, id = change.key] = pathOf(change)
    if (part === 'variables') ids.add(id)
  }
  for (const id of ids) {
    const record = variables.get(id)
    const values: unknown = record instanceof Y.Map ? record.get('valuesByMode') : null
    if (!(record instanceof Y.Map) || !(values instanceof Y.Map)) continue
    const type: unknown = record.get('type')
    if (type === undefined) continue
    for (const [mode, value] of values)
      if (!fitsVariable(value, type, file)) past.addMisfit(id, mode, type, value)
  }
}
