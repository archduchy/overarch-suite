import * as v from 'valibot'

import type { NodeChange, VariableDataEntry } from '@open-pencil/kiwi/fig/codec'
import { guidToString } from '@open-pencil/kiwi/fig/guid'
import type {
  VariableColorExpression,
  VariableFormulaNode,
  VariableUnsupportedExpression,
  VariableValue
} from '@open-pencil/scene-graph'
import {
  inferFormulaType,
  isEasing,
  MAX_FORMULA_DEPTH,
  variableColorExpressionSchema,
  variableFormulaSchema
} from '@open-pencil/scene-graph/variables'
import { isMemoryShortage } from '@open-pencil/std/errors'

import { easingFromKiwi } from '../easing'
import { formulaOperatorOfFigmaFunction, shadeOfChoice } from '../formula'
import { mapUnsupportedExpressionReferences } from '../unsupported'

/** The ID of the variable a reference names, or undefined when the document has none. */
export type VariableReferenceResolver = (
  reference: NodeChange['variableSetID']
) => string | undefined

/** An expression OpenPencil does not evaluate, which `keptExpression` keeps as the file wrote it. */
export class UnsupportedExpressionError extends Error {
  override name = 'UnsupportedExpressionError'
}

/**
 * What a record holds for a variable, or a condition, as the model has it. It throws an
 * `UnsupportedExpressionError` for an expression the model has no form for, and another error for
 * a value that is broken or names a variable that cannot be found.
 */
export function variableValueFromKiwi(
  entry: VariableDataEntry,
  resolve: VariableReferenceResolver,
  depth = 0
): VariableValue {
  if (depth > MAX_FORMULA_DEPTH) throw new Error('Variable expression is too deeply nested')
  const { value, dataType, resolvedDataType } = entry
  if (!value) throw new Error('Missing variable value')
  const type = dataType ?? resolvedDataType
  if (type === 'ALIAS') {
    const aliasId = resolve(value.alias)
    if (!aliasId) throw new Error('Unresolved variable alias')
    return { aliasId }
  }
  if (type === 'COLOR' && value.colorValue) return structuredClone(value.colorValue)
  if (type === 'BOOLEAN' && value.boolValue !== undefined) return value.boolValue
  if (type === 'STRING' && value.textValue !== undefined) return value.textValue
  if (type === 'FLOAT' && value.floatValue !== undefined) return value.floatValue
  if (type === 'EASING' && value.easingValue) return easingFromKiwi(value.easingValue)
  if (type === 'EXPRESSION') return expressionValue(entry, resolve, depth)
  throw new Error(`Unsupported variable value ${type}`)
}

/**
 * Whether opening a file could read what a record holds for a variable, keeping an expression the
 * model has no form for: anything else in it, and the file would not open.
 */
export function isReadableVariableData(data: VariableDataEntry): boolean {
  try {
    variableValueFromKiwi(data, (reference) => (reference ? 'any' : undefined))
    return true
  } catch (error) {
    if (isMemoryShortage(error)) throw error
    return error instanceof UnsupportedExpressionError
  }
}

function expressionValue(
  entry: VariableDataEntry,
  resolve: VariableReferenceResolver,
  depth: number
): VariableValue {
  const value = entry.value
  if (!value) throw new Error('Missing expression')
  if (value.expressionValue?.expressionFunction === 'COMPOSE_COLOR')
    return colorExpression(entry, resolve)
  const expression = value.expressionValue
  const operator = formulaOperatorOfFigmaFunction(expression?.expressionFunction)
  if (!operator) {
    if (!expression?.expressionFunction) throw new Error('Missing variable expression function')
    throw new UnsupportedExpressionError(
      `Unsupported variable expression ${expression.expressionFunction}`
    )
  }
  const operands = (expression?.expressionArguments ?? []).map((arg) => {
    // A formula needs every variable it uses; one the document lacks keeps the file's tree.
    if ((arg.dataType ?? arg.resolvedDataType) === 'ALIAS' && !resolve(arg.value?.alias))
      throw new UnsupportedExpressionError(`${operator} uses a variable this document lacks`)
    return formulaOperand(variableValueFromKiwi(arg, resolve, depth + 1))
  })
  const written = { operator, operands }
  const node = shadeOfChoice(written) ?? written
  // Figma writes the result type; a formula of references alone would otherwise leave it open.
  const type = v.safeParse(
    v.picklist(['FLOAT', 'BOOLEAN', 'STRING', 'COLOR']),
    entry.resolvedDataType
  )
  const formula = v.safeParse(variableFormulaSchema, {
    expression: 'FORMULA',
    type: type.success ? type.output : inferredType(node),
    value: node
  })
  // Operands Figma itself would not resolve are kept as written rather than refused.
  if (!formula.success) throw new UnsupportedExpressionError(`Invalid ${operator} expression`)
  return formula.output
}

function inferredType(node: VariableFormulaNode) {
  try {
    return inferFormulaType(node)
  } catch {
    return undefined
  }
}

/** An operand as a formula holds it; a color expression or an easing is not one it can. */
function formulaOperand(operand: VariableValue): VariableFormulaNode {
  if (isEasing(operand)) throw new UnsupportedExpressionError('Formulas do not use easings')
  if (typeof operand !== 'object' || !('expression' in operand)) return operand
  if (operand.expression === 'FORMULA') return operand.value
  throw new UnsupportedExpressionError(`Unsupported nested ${operand.expression} expression`)
}

function colorExpression(
  entry: VariableDataEntry,
  resolve: VariableReferenceResolver
): VariableColorExpression {
  const expression = entry.value?.expressionValue
  const args = expression?.expressionArguments
  if (expression?.expressionFunction !== 'COMPOSE_COLOR' || args?.length !== 2)
    throw new UnsupportedExpressionError(
      `Unsupported variable expression ${expression?.expressionFunction}`
    )
  // Only literal or alias operands are supported; other functions must not be flattened.
  if (args.some((arg) => arg.dataType === 'EXPRESSION'))
    throw new UnsupportedExpressionError('Unsupported nested color expression')
  const color = variableValueFromKiwi(args[0], resolve)
  const opacity = variableValueFromKiwi(args[1], resolve)
  return v.parse(variableColorExpressionSchema, { expression: 'COMPOSE_COLOR', color, opacity })
}

/** An expression OpenPencil does not evaluate, as the file wrote it, with what it names listed. */
export function keptExpression(
  entry: VariableDataEntry,
  resolve: VariableReferenceResolver
): VariableUnsupportedExpression {
  const data = structuredClone(entry)
  const references: (string | null)[] = []
  const modes: string[] = []
  mapUnsupportedExpressionReferences(
    data,
    (reference) => {
      references.push(resolve(reference) ?? null)
      return undefined
    },
    (guid) => {
      modes.push(guidToString(guid))
      return guid
    }
  )
  return {
    expression: 'UNSUPPORTED',
    function: data.value?.expressionValue?.expressionFunction ?? '',
    value: { ...data },
    references,
    modes
  }
}
