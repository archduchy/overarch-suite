import * as v from 'valibot'

import type { GUID } from '@open-pencil/kiwi/fig'
import type { VariableDataEntry } from '@open-pencil/kiwi/fig/codec'

import { dataSchema } from './schema'

type Alias = NonNullable<NonNullable<VariableDataEntry['value']>['alias']>

/**
 * Walk the aliases and mode keys of an expression OpenPencil does not evaluate, always in the same
 * order, without reading the function. `alias` gets each alias with its position and may return a
 * replacement; `mode` does the same for each mode key. Changes `entry` in place.
 */
export function mapUnsupportedExpressionReferences(
  entry: VariableDataEntry,
  alias: (reference: Alias, index: number) => Alias | undefined,
  mode: (guid: GUID, index: number) => GUID = (guid) => guid
): void {
  let index = 0
  let modeIndex = 0
  const visit = (data: VariableDataEntry): void => {
    const value = data.value
    if (!value) return
    if (value.alias) value.alias = alias(value.alias, index++) ?? value.alias
    const nested = [
      ...(value.expressionValue?.expressionArguments ?? []),
      ...(value.colorArrayValue?.colors ?? []),
      value.fontStyleValue?.asString,
      value.fontStyleValue?.asFloat,
      value.fontStyleValue?.asVariations
    ]
    for (const item of value.mapValue?.values ?? []) {
      if (item.guidKey) item.guidKey = mode(item.guidKey, modeIndex++)
      nested.push(item.value)
    }
    for (const child of nested) if (child) visit(child)
  }
  visit(entry)
}

/** Check a kept expression, which may have come back through the clipboard, before writing it. */
export function unsupportedExpressionData(raw: unknown): VariableDataEntry {
  const parsed = v.parse(dataSchema, structuredClone(raw))
  if (parsed.dataType !== 'EXPRESSION' || !parsed.value?.expressionValue)
    throw new Error('Invalid unsupported variable expression')
  return parsed
}
