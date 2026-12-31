import { safeColor } from '#fig/node-change/paint'
import * as v from 'valibot'

import type { GUID } from '@open-pencil/kiwi/fig'
import type { VariableDataEntry } from '@open-pencil/kiwi/fig/codec'
import type { SceneGraph, VariableFormulaNode, VariableValue } from '@open-pencil/scene-graph'
import {
  foldFormula,
  formulaTypeOf,
  formulaValueType,
  inferFormulaType,
  isEasing,
  isUnsupportedVariableValue,
  variableColorExpressionSchema,
  variableFormulaSchema
} from '@open-pencil/scene-graph/variables'

import { variableAlias } from '../bindings'
import { easingToKiwi } from '../easing'
import { choiceOfShade, figmaFormulaFunction, isFigmaOperator } from '../formula'
import { mapUnsupportedExpressionReferences, unsupportedExpressionData } from '../unsupported'

/**
 * A variable's value, or a condition, as Figma's files hold it. `modeId` is the mode a variable
 * holds it in, for a color that Figma keeps as it looks there.
 */
export function variableValueToKiwi(
  graph: SceneGraph,
  value: VariableValue,
  type: string,
  ids?: ReadonlyMap<string, GUID>,
  modes?: ReadonlyMap<string, GUID>,
  modeId?: string
): VariableDataEntry {
  if (isUnsupportedVariableValue(value)) {
    const data = unsupportedExpressionData(value.value)
    mapUnsupportedExpressionReferences(
      data,
      (_, index) => {
        const id = value.references[index]
        return id && graph.variables.has(id) ? variableAlias(graph, id, ids) : undefined
      },
      (guid, index) => modes?.get(value.modes[index] ?? '') ?? guid
    )
    return data
  }
  if (typeof value === 'object' && 'expression' in value && value.expression === 'FORMULA') {
    const formula = v.parse(variableFormulaSchema, value)
    if (formula.type !== type) throw new Error('Formula type does not match variable type')
    return formulaToKiwi(graph, withoutShades(graph, formula.value, modeId), ids)
  }
  if (typeof value === 'object' && 'expression' in value) {
    const expression = v.parse(variableColorExpressionSchema, value)
    if (type !== 'COLOR') throw new Error('Color expression requires a color variable')
    return {
      dataType: 'EXPRESSION',
      resolvedDataType: 'COLOR',
      value: {
        expressionValue: {
          expressionFunction: expression.expression,
          expressionArguments: [
            variableValueToKiwi(graph, expression.color, 'COLOR', ids),
            variableValueToKiwi(graph, expression.opacity, 'FLOAT', ids)
          ]
        }
      }
    }
  }
  if (typeof value === 'object' && 'aliasId' in value)
    return {
      value: { alias: variableAlias(graph, value.aliasId, ids) },
      dataType: 'ALIAS',
      resolvedDataType: type
    }
  if (type === 'COLOR' && typeof value === 'object' && 'r' in value)
    return { value: { colorValue: safeColor(value) }, dataType: type, resolvedDataType: type }
  if (type === 'BOOLEAN')
    return { value: { boolValue: !!value }, dataType: type, resolvedDataType: type }
  if (type === 'STRING')
    return {
      value: { textValue: typeof value === 'string' ? value : JSON.stringify(value) },
      dataType: type,
      resolvedDataType: type
    }
  if (type === 'EASING' && isEasing(value))
    return { value: { easingValue: easingToKiwi(value) }, dataType: type, resolvedDataType: type }
  // A timing is a number of seconds, written as one, as Figma writes it.
  return {
    value: { floatValue: Number(value) },
    dataType: 'FLOAT',
    resolvedDataType: type === 'TIMING' ? type : 'FLOAT'
  }
}

/** The formula with each shade as a choice Figma's expressions can hold. */
function withoutShades(
  graph: SceneGraph,
  node: VariableFormulaNode,
  modeId?: string
): VariableFormulaNode {
  return foldFormula<VariableFormulaNode>(node, {
    literal: (value) => value,
    reference: (aliasId) => ({ aliasId }),
    operation: ({ operator }, operands) =>
      isFigmaOperator(operator)
        ? { operator, operands }
        : choiceOfShade({ operator, operands }, (id) => graph.resolveVariable(id, modeId))
  })
}

function formulaToKiwi(
  graph: SceneGraph,
  node: VariableFormulaNode,
  ids?: ReadonlyMap<string, GUID>
): VariableDataEntry {
  const typeOf = (id: string) => graph.variables.get(id)?.type
  const formulaTypeOfId = (id: string) => formulaTypeOf(typeOf(id))
  const known = <T>(type: T | undefined) => {
    if (!type) throw new Error('Formula references a missing variable')
    return type
  }
  return foldFormula<VariableDataEntry>(node, {
    literal: (value) => variableValueToKiwi(graph, value, formulaValueType(value), ids),
    reference: (id) => variableValueToKiwi(graph, { aliasId: id }, known(typeOf(id)), ids),
    operation: (operation, operands) => {
      const { operator } = operation
      if (!isFigmaOperator(operator)) throw new Error(`Figma has no function for ${operator}`)
      return {
        dataType: 'EXPRESSION',
        resolvedDataType: known(inferFormulaType(operation, formulaTypeOfId)),
        value: {
          expressionValue: {
            expressionFunction: figmaFormulaFunction(operator),
            expressionArguments: operands
          }
        }
      }
    }
  })
}
