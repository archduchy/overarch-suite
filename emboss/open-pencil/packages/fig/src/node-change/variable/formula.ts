import { invert, isEqual } from 'es-toolkit'

import type {
  VariableFormulaNode,
  VariableFormulaOperation,
  VariableFormulaOperator,
  VariableLiteral
} from '@open-pencil/scene-graph'
import { BLACK } from '@open-pencil/scene-graph/constants'
import type { Color } from '@open-pencil/scene-graph/primitives'
import {
  evaluateVariableFormula,
  isFormulaOperation,
  VariableFormulaError
} from '@open-pencil/scene-graph/variables'

/** The operators that shade colors, which Figma's expressions have no function for. */
const SHADE_OPERATORS = ['mix', 'darken', 'lighten', 'saturate', 'fade'] as const
type ShadeOperator = (typeof SHADE_OPERATORS)[number]
type FigmaOperator = Exclude<VariableFormulaOperator, ShadeOperator>

/** The `ExpressionFunction` Figma saves for each formula operator. */
const FIGMA_FORMULA_FUNCTIONS = {
  add: 'ADDITION',
  subtract: 'SUBTRACTION',
  multiply: 'MULTIPLY',
  divide: 'DIVIDE',
  negate: 'NEGATE',
  equal: 'EQUALS',
  notEqual: 'NOT_EQUAL',
  less: 'LESS_THAN',
  lessOrEqual: 'LESS_THAN_OR_EQUAL',
  greater: 'GREATER_THAN',
  greaterOrEqual: 'GREATER_THAN_OR_EQUAL',
  and: 'AND',
  or: 'OR',
  not: 'NOT',
  text: 'STRINGIFY',
  truthy: 'IS_TRUTHY',
  if: 'TERNARY'
} as const satisfies Record<FigmaOperator, string>

const FORMULA_OPERATORS_BY_FUNCTION: Partial<Record<string, FigmaOperator>> =
  invert(FIGMA_FORMULA_FUNCTIONS)

export function figmaFormulaFunction(operator: FigmaOperator): string {
  return FIGMA_FORMULA_FUNCTIONS[operator]
}

const shadeOperator = (name: unknown) => SHADE_OPERATORS.find((operator) => operator === name)

export function isFigmaOperator(operator: VariableFormulaOperator): operator is FigmaOperator {
  return shadeOperator(operator) === undefined
}

/** The color a shade gives now, or black for one that gives none, such as one in a loop. */
function colorGiven(
  node: VariableFormulaOperation,
  resolve: (id: string) => VariableLiteral | undefined
): Color {
  try {
    const given = evaluateVariableFormula(node, resolve)
    return typeof given === 'object' && 'r' in given ? given : BLACK
  } catch (error) {
    if (error instanceof VariableFormulaError) return BLACK
    throw error
  }
}

/**
 * A shade as Figma can hold it: the color it gives now, in the first branch of a choice whose
 * condition names the operator and always holds, with the operands in the branch never taken.
 * Figma draws the color and keeps the references; {@link shadeOfChoice} reads the shade back.
 */
export function choiceOfShade(
  node: VariableFormulaOperation,
  resolve: (id: string) => VariableLiteral | undefined
): VariableFormulaOperation {
  const { operator, operands } = node
  const [color, other, percent] =
    operands.length === 3 ? operands : [operands[0], BLACK, operands[1]]
  return {
    operator: 'if',
    operands: [
      { operator: 'equal', operands: [operator, operator] },
      colorGiven(node, resolve),
      { operator: 'if', operands: [{ operator: 'truthy', operands: [percent] }, color, other] }
    ]
  }
}

function operandsOf(node: VariableFormulaNode, operator: VariableFormulaOperator) {
  return isFormulaOperation(node) && node.operator === operator ? node.operands : undefined
}

/** The shade a choice written by {@link choiceOfShade} stands for, or undefined for any other. */
export function shadeOfChoice(
  node: VariableFormulaOperation
): VariableFormulaOperation | undefined {
  const choice = operandsOf(node, 'if')
  if (choice?.length !== 3) return undefined
  const named = operandsOf(choice[0], 'equal')
  const operator = named && isEqual(named[0], named[1]) ? shadeOperator(named[0]) : undefined
  const held = operandsOf(choice[2], 'if')
  if (!operator || held?.length !== 3) return undefined
  const percent = operandsOf(held[0], 'truthy')?.at(0)
  if (percent === undefined) return undefined
  return {
    operator,
    operands: operator === 'mix' ? [held[1], held[2], percent] : [held[1], percent]
  }
}

/** The formula operator a saved `ExpressionFunction` is, when it is one. */
export function formulaOperatorOfFigmaFunction(
  name: string | undefined
): VariableFormulaOperator | undefined {
  return name === undefined ? undefined : FORMULA_OPERATORS_BY_FUNCTION[name]
}
