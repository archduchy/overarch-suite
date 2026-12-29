import * as v from 'valibot'

import type { NodeChange, VariableAliasValue } from '@open-pencil/kiwi/fig/codec'
import { MAX_ACTION_DEPTH } from '@open-pencil/scene-graph/prototype'
import { isRecord } from '@open-pencil/std/records'

import { dataSchema } from '../variable/schema'
import { mapUnsupportedExpressionReferences } from '../variable/unsupported'

const listOf = (value: unknown): unknown[] => (Array.isArray(value) ? value : [])

/** The variables a value or condition names, as the objects the record holds. */
function* namedIn(data: unknown): Iterable<VariableAliasValue> {
  if (!v.is(dataSchema, data)) return
  const aliases: VariableAliasValue[] = []
  mapUnsupportedExpressionReferences(data, (alias) => {
    aliases.push(alias)
    return undefined
  })
  yield* aliases
}

function* namedByAction(action: unknown, depth: number): Iterable<VariableAliasValue> {
  if (!isRecord(action)) return
  const { targetVariable, targetVariableSetID: collection, targetVariableValue: value } = action
  if (isRecord(targetVariable) && isRecord(targetVariable.id)) yield targetVariable.id
  if (isRecord(collection)) yield collection
  yield* namedIn(action.targetVariableData)
  if (isRecord(value)) yield* namedIn({ value })
  if (depth >= MAX_ACTION_DEPTH) return
  for (const block of listOf(action.conditionalActions)) {
    if (!isRecord(block)) continue
    yield* namedIn(block.condition)
    for (const nested of listOf(block.actions)) yield* namedByAction(nested, depth + 1)
  }
}

/**
 * The variables and collections a record's actions set, show a mode of, and compute with, as the
 * objects the record holds, so a load can resolve a library's key to its record in place.
 */
export function actionVariableReferences(record: NodeChange): VariableAliasValue[] {
  return listOf(record.prototypeInteractions)
    .flatMap((interaction) => (isRecord(interaction) ? listOf(interaction.actions) : []))
    .flatMap((action) => Array.from(namedByAction(action, 0)))
}
