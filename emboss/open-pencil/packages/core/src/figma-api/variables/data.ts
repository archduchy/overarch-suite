import type {
  ExpressionFunction,
  VariableData,
  VariableDataType,
  VariableResolvedDataType
} from '@figma/plugin-typings/plugin-api-standalone'
import { invert } from 'es-toolkit/object'
import { isEqual, isPlainObject } from 'es-toolkit/predicate'
import * as v from 'valibot'

import type {
  SceneGraph,
  VariableFormulaNode,
  VariableFormulaOperator,
  VariableLiteral,
  VariableType,
  VariableValue
} from '@open-pencil/scene-graph'
import {
  formulaTypeOf,
  inferFormulaType,
  isEasing,
  MAX_FORMULA_DEPTH,
  variableFormulaSchema,
  VariableFormulaError,
  variableValueReferences
} from '@open-pencil/scene-graph/variables'

import {
  figmaComposedColor,
  figmaLiteral,
  isAlias,
  storedLiteral,
  variableAlias,
  type FigmaVariableValue
} from './values'

/**
 * The plugin API's name for each formula operator. Its typings leave out the ones from
 * STRINGIFY on: Figma's files name the first three, and the shades, which Figma lacks, are named
 * alike so an expression that has one reads back whole.
 */
const FUNCTIONS = {
  add: 'ADDITION',
  subtract: 'SUBTRACTION',
  multiply: 'MULTIPLICATION',
  divide: 'DIVISION',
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
  if: 'TERNARY',
  mix: 'MIX',
  darken: 'DARKEN',
  lighten: 'LIGHTEN',
  saturate: 'SATURATE',
  fade: 'FADE'
} as const satisfies Record<VariableFormulaOperator, string>

const OPERATORS: Partial<Record<string, VariableFormulaOperator>> = invert(FUNCTIONS)

const dataSchema = v.looseObject({ value: v.optional(v.unknown()) })
const expressionSchema = v.looseObject({
  expressionFunction: v.string(),
  expressionArguments: v.array(dataSchema)
})

function entry(
  type: VariableDataType,
  resolvedType: VariableType | undefined,
  value: FigmaVariableValue | object
): VariableData {
  // Figma's typings have no resolved type for easings and timings.
  const resolved = resolvedType && { resolvedType }
  return { type, ...resolved, value: value as VariableData['value'] }
}

/** The type of a literal; a time is a number, which only its variable tells apart. */
function literalType(value: VariableLiteral): VariableType {
  if (isEasing(value)) return 'EASING'
  if (typeof value === 'object') return 'COLOR'
  const types = { number: 'FLOAT', string: 'STRING', boolean: 'BOOLEAN' } as const
  return types[typeof value as keyof typeof types]
}

function nodeData(graph: SceneGraph, node: VariableFormulaNode): VariableData {
  if (typeof node !== 'object' || !('operator' in node)) return figmaVariableData(graph, node)
  return expressionData(
    FUNCTIONS[node.operator],
    node.operands.map((operand) => nodeData(graph, operand))
  )
}

function expressionData(
  name: string,
  args: VariableData[],
  type?: VariableResolvedDataType
): VariableData {
  return entry('EXPRESSION', type, {
    expressionFunction: name as ExpressionFunction,
    expressionArguments: args
  })
}

/**
 * A prototype action's value or condition as Figma's plugin API reads it. An expression Emboss
 * keeps without knowing it reads as its function alone.
 */
export function figmaVariableData(
  graph: SceneGraph,
  value: VariableValue,
  type?: VariableType
): VariableData {
  if (typeof value === 'object' && 'aliasId' in value)
    return entry(
      'VARIABLE_ALIAS',
      graph.variables.get(value.aliasId)?.type,
      variableAlias(value.aliasId)
    )
  if (typeof value !== 'object' || !('expression' in value)) {
    const own = type === 'TIMING' && typeof value === 'number' ? type : literalType(value)
    return entry(own, own, figmaLiteral(value))
  }
  switch (value.expression) {
    case 'COMPOSE_COLOR':
      return entry('COLOR', 'COLOR', figmaComposedColor(value))
    case 'UNSUPPORTED':
      return expressionData(value.function, [], formulaTypeOf(type))
    default:
      return { ...nodeData(graph, value.value), resolvedType: value.type }
  }
}

/** What a value set by a script is for: what holds it, by name, and the type it takes. */
interface DataTarget {
  name: string
  type: VariableType
}

function isExpression(value: unknown): boolean {
  return isPlainObject(value) && 'expressionFunction' in value
}

function checkVariables(graph: SceneGraph, value: VariableValue): void {
  for (const id of variableValueReferences(value))
    if (!graph.variables.has(id)) throw new VariableFormulaError(`Variable ${id} does not exist`)
}

function storedNode(data: v.InferOutput<typeof dataSchema>, depth: number): VariableFormulaNode {
  if (depth > MAX_FORMULA_DEPTH) throw new VariableFormulaError('The expression is nested too deep')
  const { value } = data
  if (isAlias(value)) return { aliasId: value.id }
  if (!isExpression(value)) {
    const literal = (['FLOAT', 'BOOLEAN', 'STRING', 'COLOR'] as const)
      .map((type) => storedLiteral(type, value))
      .find((stored) => stored !== undefined)
    if (literal === undefined || isEasing(literal))
      throw new VariableFormulaError('Expressions use numbers, text, true or false, and colors')
    if (typeof literal === 'object' && 'expression' in literal)
      throw new VariableFormulaError('Expressions do not use composed colors')
    return literal
  }
  const parsed = v.safeParse(expressionSchema, value)
  if (!parsed.success)
    throw new VariableFormulaError('An expression needs its function and arguments')
  const { expressionFunction: name, expressionArguments: args } = parsed.output
  const operator = OPERATORS[name]
  if (!operator) throw new VariableFormulaError(`Emboss cannot set the expression ${name} yet`)
  return { operator, operands: args.map((argument) => storedNode(argument, depth + 1)) }
}

/**
 * The value an action stores for the API's `VariableData`; `current` is what is in its place, which
 * stays as it is when it is set back as it read. Throws a `VariableFormulaError` for a value that
 * is not one or is of another type than its target's.
 */
export function storedVariableData(
  graph: SceneGraph,
  input: unknown,
  { name, type }: DataTarget,
  current: VariableValue | null
): VariableValue {
  if (current !== null && isEqual(figmaVariableData(graph, current, type), input)) return current
  const mismatch = () => new VariableFormulaError(`The value given does not fit ${name} (${type})`)
  const data = v.safeParse(dataSchema, input)
  if (!data.success) throw mismatch()
  const { value } = data.output
  if (!isAlias(value) && !isExpression(value)) {
    const literal = storedLiteral(type, value)
    if (literal === undefined) throw mismatch()
    checkVariables(graph, literal)
    return literal
  }
  const node = storedNode(data.output, 0)
  if (typeof node === 'object' && 'aliasId' in node) {
    checkVariables(graph, node)
    if (graph.variables.get(node.aliasId)?.type !== type) throw mismatch()
    return node
  }
  const formula = v.safeParse(variableFormulaSchema, { expression: 'FORMULA', type, value: node })
  if (!formula.success) throw mismatch()
  checkVariables(graph, formula.output)
  const typeOf = (id: string) => formulaTypeOf(graph.variables.get(id)?.type)
  if (inferFormulaType(node, typeOf) !== type) throw mismatch()
  return formula.output
}
