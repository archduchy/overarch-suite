import {
  VARIABLE_FORMULA_OPERATORS,
  type VariableFormula,
  type VariableFormulaNode,
  type VariableUnsupportedExpression,
  type VariableValue
} from '#scene-graph/types'
import * as v from 'valibot'

import { easingSchema, variableAliasSchema, variableColorExpressionSchema } from '../schema'
import { inferFormulaType } from './check'
import { formulaArity } from './signatures'
import { foldFormula, MAX_FORMULA_DEPTH, MAX_FORMULA_LENGTH } from './tree'

type NodeSchema = v.GenericSchema<unknown, VariableFormulaNode>

const finiteNumberSchema = v.pipe(v.number(), v.finite())
const booleanSchema = v.boolean()
const stringSchema = v.string()
const colorSchema = v.object({
  r: finiteNumberSchema,
  g: finiteNumberSchema,
  b: finiteNumberSchema,
  a: finiteNumberSchema
})

/**
 * A bounded recursive schema rejects excessively deep data before traversing it. Each node's
 * schema is picked by its shape rather than tried in turn, which would build an issue for
 * every literal kind an operation is not.
 */
function nodeSchema(depth: number, cache: Map<number, NodeSchema>): NodeSchema {
  const cached = cache.get(depth)
  if (cached) return cached
  const operation =
    depth > 0
      ? v.pipe(
          v.object({
            operator: v.picklist(VARIABLE_FORMULA_OPERATORS),
            operands: v.pipe(v.array(nodeSchema(depth - 1, cache)), v.minLength(1), v.maxLength(3))
          }),
          v.check(
            (node) => node.operands.length === formulaArity(node.operator),
            'Wrong number of operands'
          )
        )
      : undefined
  const schema: NodeSchema = v.lazy((input) => {
    if (typeof input === 'number') return finiteNumberSchema
    if (typeof input === 'boolean') return booleanSchema
    if (typeof input === 'string') return stringSchema
    if (typeof input === 'object' && input !== null && 'operator' in input && operation)
      return operation
    if (typeof input === 'object' && input !== null && 'aliasId' in input)
      return variableAliasSchema
    return colorSchema
  })
  cache.set(depth, schema)
  return schema
}

/** Operand types are checked where the data shows them; a reference fits any operand. */
function fitsType(formula: VariableFormula) {
  try {
    const type = inferFormulaType(formula.value)
    return type === undefined || type === formula.type
  } catch {
    return false
  }
}

export const variableFormulaSchema: v.GenericSchema<unknown, VariableFormula> = v.pipe(
  v.object({
    expression: v.literal('FORMULA'),
    type: v.picklist(['FLOAT', 'BOOLEAN', 'STRING', 'COLOR']),
    value: nodeSchema(MAX_FORMULA_DEPTH, new Map())
  }),
  v.check(fitsType, 'Formula operands do not fit their operators')
)

/** How many parts a formula has. */
const formulaSize = ({ value }: VariableFormula): number =>
  foldFormula<number>(value, {
    literal: () => 1,
    reference: () => 1,
    operation: (_, sizes) => sizes.reduce((sum, size) => sum + size, 1)
  })

const sizedFormulaSchema = v.pipe(
  variableFormulaSchema,
  // More than the longest text a person can write one as holds.
  v.check((formula) => formulaSize(formula) <= MAX_FORMULA_LENGTH, 'The formula is too large')
)
const unsupportedExpressionSchema: v.GenericSchema<unknown, VariableUnsupportedExpression> =
  v.object({
    expression: v.literal('UNSUPPORTED'),
    function: v.string(),
    value: v.record(v.string(), v.unknown()),
    references: v.array(v.nullable(v.string())),
    modes: v.array(v.string())
  })

/** What a variable holds, as data from someone else may spell it. */
export const variableValueSchema: v.GenericSchema<unknown, VariableValue> = v.lazy((input) => {
  if (typeof input === 'number') return finiteNumberSchema
  if (typeof input === 'boolean') return booleanSchema
  if (typeof input === 'string') return stringSchema
  if (typeof input !== 'object' || input === null) return colorSchema
  if ('aliasId' in input) return variableAliasSchema
  if ('easing' in input) return easingSchema
  if (!('expression' in input)) return colorSchema
  if (input.expression === 'FORMULA') return sizedFormulaSchema
  return input.expression === 'COMPOSE_COLOR'
    ? variableColorExpressionSchema
    : unsupportedExpressionSchema
})
