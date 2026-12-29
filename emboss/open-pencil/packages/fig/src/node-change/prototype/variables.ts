import * as v from 'valibot'

import type { VariableDataEntry } from '@open-pencil/kiwi/fig/codec'
import { guidToString } from '@open-pencil/kiwi/fig/guid'
import type { VariableType, VariableValue } from '@open-pencil/scene-graph'
import type { PrototypeSetMode, PrototypeSetVariable } from '@open-pencil/scene-graph/prototype'
import { variableValueReferences } from '@open-pencil/scene-graph/variables'
import { isMemoryShortage } from '@open-pencil/std/errors'

import { parseGuidOrNull, type SceneNodeToKiwiContext } from '../export/context'
import { variableAlias } from '../variable/bindings'
import { dataSchema, guidSchema, referenceSchema } from '../variable/schema'
import {
  keptExpression,
  UnsupportedExpressionError,
  variableValueFromKiwi,
  type VariableReferenceResolver
} from '../variable/value/read'
import { variableValueToKiwi } from '../variable/value/write'
import type { ActionRecord } from './schema'

/** Loading gives a library's reference the record it found, so one without a record names none. */
const resolved: VariableReferenceResolver = (reference) =>
  reference?.guid ? guidToString(reference.guid) : undefined

/** What `read` makes of a field, null when the record leaves it out, undefined when unreadable. */
function optional<T>(field: unknown, read: (field: unknown) => T | undefined) {
  return field === undefined || field === null ? null : read(field)
}

/** A value or condition as the model has it, or undefined for one that cannot be read. */
export function valueOf(data: unknown): VariableValue | null | undefined {
  return optional(data, (field) => {
    try {
      const entry = v.parse(dataSchema, field)
      try {
        return variableValueFromKiwi(entry, resolved)
      } catch (error) {
        if (error instanceof UnsupportedExpressionError) return keptExpression(entry, resolved)
        throw error
      }
    } catch {
      return undefined
    }
  })
}

const targetSchema = v.looseObject({
  id: v.optional(referenceSchema),
  nodeFieldAlias: v.optional(v.unknown())
})
/** The kind of each value older files hold without saying its kind. */
const VALUE_KINDS = [
  ['alias', 'ALIAS'],
  ['expressionValue', 'EXPRESSION'],
  ['boolValue', 'BOOLEAN'],
  ['floatValue', 'FLOAT'],
  ['textValue', 'STRING'],
  ['colorValue', 'COLOR']
] as const

/** What older files hold beside the variable, as newer ones do. */
function dataOf(record: ActionRecord): unknown {
  const { targetVariableData, targetVariableValue: value } = record
  if (targetVariableData !== undefined || typeof value !== 'object' || value === null)
    return targetVariableData
  const kind = VALUE_KINDS.find(([field]) => field in value)
  return kind ? { dataType: kind[1], value } : { value }
}

/** A Set variable action, or undefined for one that sets what the model does not know. */
export function setVariableOf(record: ActionRecord): PrototypeSetVariable | undefined {
  const target =
    record.targetVariable ??
    (record.targetVariableID ? { id: { guid: record.targetVariableID } } : undefined)
  const variableId = optional(target, (field) => {
    const parsed = v.safeParse(targetSchema, field)
    if (!parsed.success || parsed.output.nodeFieldAlias) return undefined
    return optional(parsed.output.id, () => resolved(parsed.output.id))
  })
  const value = valueOf(dataOf(record))
  if (variableId === undefined || value === undefined) return undefined
  return { type: 'SET_VARIABLE', variableId, value }
}

/** A Set variable mode action, or undefined for one of a collection that cannot be found. */
export function setModeOf(record: ActionRecord): PrototypeSetMode | undefined {
  // A collection extended from another, and one named by its key alone, are not modeled.
  if (record.variableSetTargetExtensionId) return undefined
  if (record.targetVariableSetKey && !record.targetVariableSetID) return undefined
  const collectionId = optional(record.targetVariableSetID, (field) => {
    const parsed = v.safeParse(referenceSchema, field)
    return parsed.success ? resolved(parsed.output) : undefined
  })
  const modeId = optional(record.targetVariableModeID, (field) => {
    const parsed = v.safeParse(guidSchema, field)
    return parsed.success ? guidToString(parsed.output) : undefined
  })
  if (collectionId === undefined || modeId === undefined) return undefined
  return { type: 'SET_VARIABLE_MODE', collectionId, modeId }
}

/** The type a value is written as: its own, or the one the variable it is for holds. */
function typeOfValue(
  { graph }: SceneNodeToKiwiContext,
  value: VariableValue,
  wanted: VariableType | undefined
): VariableType | undefined {
  if (typeof value === 'boolean') return 'BOOLEAN'
  if (typeof value === 'string') return 'STRING'
  if (typeof value === 'number') return wanted === 'TIMING' ? wanted : 'FLOAT'
  if ('easing' in value) return 'EASING'
  if ('aliasId' in value) return graph.variables.get(value.aliasId)?.type ?? wanted
  if ('expression' in value && value.expression === 'FORMULA') return value.type
  return 'COLOR'
}

/** A value as a record holds it, or undefined for one that names a variable no file can name. */
export function valueRecord(
  context: SceneNodeToKiwiContext,
  value: VariableValue | null,
  wanted?: VariableType
): VariableDataEntry | undefined {
  if (value === null) return undefined
  const { graph, varIdToGuid, modeIdToGuid } = context
  const isNamed = (id: string) => graph.variables.has(id) || parseGuidOrNull(id) !== null
  const type = typeOfValue(context, value, wanted)
  if (!type || !variableValueReferences(value).every(isNamed)) return undefined
  try {
    return variableValueToKiwi(graph, value, type, varIdToGuid, modeIdToGuid)
  } catch (error) {
    if (isMemoryShortage(error)) throw error
    // A formula with a variable the document no longer has gives nothing, here as while playing.
    return undefined
  }
}

/** The fields of a Set variable action. */
export function setVariableFields(
  context: SceneNodeToKiwiContext,
  { variableId, value }: PrototypeSetVariable
): Record<string, unknown> {
  const { graph, varIdToGuid } = context
  const isNamed =
    variableId !== null && (graph.variables.has(variableId) || parseGuidOrNull(variableId) !== null)
  return {
    targetVariable: isNamed ? { id: variableAlias(graph, variableId, varIdToGuid) } : undefined,
    targetVariableData: valueRecord(context, value, graph.variables.get(variableId ?? '')?.type),
    // Where older files hold the same.
    targetVariableID: undefined,
    targetVariableValue: undefined
  }
}

/** The fields of a Set variable mode action. A library's collection is named by its key. */
export function setModeFields(
  { graph, collectionIdToGuid, modeIdToGuid }: SceneNodeToKiwiContext,
  { collectionId, modeId }: PrototypeSetMode
): Record<string, unknown> {
  const { key, version } = graph.variableCollections.get(collectionId ?? '') ?? {}
  const guid = collectionIdToGuid?.get(collectionId ?? '') ?? parseGuidOrNull(collectionId ?? '')
  const byGuid = guid ? { guid } : undefined
  return {
    targetVariableSetID: key ? { assetRef: { key, ...(version && { version }) } } : byGuid,
    targetVariableSetKey: key,
    targetVariableModeID:
      modeIdToGuid?.get(modeId ?? '') ?? parseGuidOrNull(modeId ?? '') ?? undefined
  }
}
