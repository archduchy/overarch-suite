import { omit } from 'es-toolkit/object'
import { isEmptyObject } from 'es-toolkit/predicate'
import * as v from 'valibot'

import {
  VARIABLE_TYPES,
  type ColorProfile,
  type SceneGraph,
  type TokenExpression,
  type Variable,
  type VariableType,
  type VariableValue
} from '@open-pencil/scene-graph'
import { parseColor } from '@open-pencil/scene-graph/color'
import { parseCSSEasing, parseCSSTime } from '@open-pencil/scene-graph/css'
import {
  formulaTypeOf,
  parseFormulaValue,
  parseVariableFormula,
  VariableFormulaError
} from '@open-pencil/scene-graph/variables'

import { tokenCSSValue } from '#core/editor/variables/css'
import type { FigmaVariableValue } from '#core/figma-api'
import { graphOf } from '#core/figma-api/graph'
import { figmaEasing, isFigmaEasingType } from '#core/figma-api/variables/easing'
import { assertLocal, writeVariableValue } from '#core/figma-api/variables/variable'
import { collectionInputSchema, defineTool } from '#core/tools/schema'

import { collectionNamed, liveCollectionNamed, liveVariableNamed, modeNamed } from './lookup'

export const VALUE_FORMATS =
  'hex for COLOR, a number for FLOAT, true or false for BOOLEAN, 250ms or 0.25s for TIMING, and for EASING a preset (EASE_IN, EASE_OUT, EASE_IN_AND_OUT, LINEAR, EASE_IN_BACK, EASE_OUT_BACK, EASE_IN_AND_OUT_BACK, GENTLE, QUICK, BOUNCY, SLOW, HOLD) or a CSS cubic-bezier()'

/** A tool's text as the value `setValueForMode` takes for this type, or why it is not one. */
export function parseVariableValue(
  type: VariableType,
  value: string,
  profile: ColorProfile
): { value: FigmaVariableValue } | { error: string } {
  if (type === 'COLOR') return { value: parseColor(value, profile) }
  if (type === 'BOOLEAN') return { value: value === 'true' }
  if (type === 'STRING') return { value }
  if (type === 'FLOAT') {
    const number = Number(value)
    return Number.isFinite(number) ? { value: number } : { error: `"${value}" is not a number` }
  }
  if (type === 'TIMING') {
    const seconds = parseCSSTime(value)
    return seconds === null
      ? { error: `"${value}" is not a time such as 250ms or 0.25s` }
      : { value: seconds }
  }
  const name = value.trim().toUpperCase()
  if (isFigmaEasingType(name)) return { value: { type: name } }
  const easing = parseCSSEasing(value)
  return easing
    ? { value: figmaEasing(easing) }
    : { error: `"${value}" is not an easing preset or a CSS cubic-bezier()` }
}

/** The value a formula gives a variable that is about to be made, or why it gives none. */
function newVariableFormula(
  graph: SceneGraph,
  source: string,
  name: string,
  type: VariableType,
  collectionId: string
): { value: VariableValue } | { error: string } {
  const given = formulaTypeOf(type)
  if (!given) return { error: `A formula cannot give ${type}` }
  try {
    return { value: parseFormulaValue(graph, source, { type: given, name, collectionId }) }
  } catch (error) {
    if (error instanceof VariableFormulaError) return { error: error.message }
    throw error
  }
}

export const createVariable = defineTool({
  name: 'create_variable',

  description: 'Create a new variable in a collection.',
  execution: { kind: 'sync', mutation: 'document' },
  input: v.strictObject({
    name: v.pipe(v.string(), v.description('Variable name')),
    type: v.pipe(v.picklist(VARIABLE_TYPES), v.description('Variable type')),
    collection_id: collectionInputSchema,
    value: v.optional(v.pipe(v.string(), v.description(`Initial value: ${VALUE_FORMATS}`))),
    formula: v.optional(
      v.pipe(
        v.string(),
        v.description('Instead of value: a formula for every mode, as set_variable takes it')
      )
    )
  }),
  execute: (figma, args) => {
    // The value is checked first, so a value the variable cannot hold creates nothing.
    const parsed =
      args.value === undefined
        ? undefined
        : parseVariableValue(args.type, args.value, graphOf(figma).documentColorSpace)
    if (parsed && 'error' in parsed) return parsed
    if (args.value !== undefined && args.formula !== undefined)
      return { error: 'Give value or formula, not both' }
    const collection = liveCollectionNamed(graphOf(figma), args.collection_id)
    const formula =
      args.formula === undefined
        ? undefined
        : newVariableFormula(graphOf(figma), args.formula, args.name, args.type, collection.id)
    if (formula && 'error' in formula) return formula
    const variable = figma.variables.createVariable(args.name, collection.id, args.type)
    const record = graphOf(figma).variables.get(variable.id)
    for (const modeId of Object.keys(variable.valuesByMode)) {
      if (parsed) variable.setValueForMode(modeId, parsed.value)
      if (formula && record) writeVariableValue(graphOf(figma), record, modeId, formula.value)
    }
    return graphOf(figma).variables.get(variable.id)
  }
})

const FORMULA_FORMAT =
  'a formula over numbers, colors and other variables, each in braces, such as {space/base} * 2 + 4. Colors shade by percent: darken({piece}, 40), lighten(), saturate() (negative for duller), fade(), mix({a}, {b}, 30); whatever is bound follows when {piece} changes. The canvas evaluates it and .fig files keep it'
const CSS_FORMAT =
  'CSS for this mode, such as calc(var(--space-base) * 2 + 4px) or clamp(1rem, 4vw, 1.5rem). Arithmetic over numbers, lengths and tokens becomes the formula it computes; anything else, such as % or vw, is written to CSS export while the canvas keeps drawing the value. An empty string clears it'

/** Write a formula's or CSS's result into one mode, or say why it cannot be written. */
function writeModeSource(
  graph: SceneGraph,
  variable: Variable,
  mode: string,
  source: { formula: string } | { css: string }
): { value: unknown; css?: string } | { error: string } {
  const { id } = variable
  if ('formula' in source) {
    try {
      const { value, resolved } = parseVariableFormula(graph, id, mode, source.formula)
      writeVariableValue(graph, variable, mode, value)
      return { value: resolved }
    } catch (error) {
      if (error instanceof VariableFormulaError) return { error: error.message }
      throw error
    }
  }
  const result = tokenCSSValue(graph, id, mode, source.css)
  if (!result) return { error: `Variable "${id}" not found` }
  // CSS that becomes a formula replaces the mode's expression, which export would read first.
  setModeExpression(
    graph,
    variable,
    mode,
    result.kind === 'formula' ? undefined : result.expression
  )
  if (result.kind === 'formula') {
    writeVariableValue(graph, variable, mode, result.value)
    return { value: graph.resolveVariable(id, mode) }
  }
  return { value: variable.valuesByMode[mode], css: result.expression?.css }
}

function setModeExpression(
  graph: SceneGraph,
  variable: Variable,
  mode: string,
  expression: TokenExpression | undefined
) {
  if (!expression && !variable.expressions?.[mode]) return
  graph.willChangeVariable(variable.id)
  const others = omit(variable.expressions ?? {}, [mode])
  const expressions = expression ? { ...others, [mode]: expression } : others
  if (isEmptyObject(expressions)) delete variable.expressions
  else variable.expressions = expressions
}

export const setVariable = defineTool({
  name: 'set_variable',

  description:
    'Set the value of a variable for a specific mode. Give exactly one of value, formula, or css.',
  execution: { kind: 'sync', mutation: 'properties' },
  input: v.strictObject({
    id: v.pipe(v.string(), v.description('Variable ID or name')),
    mode: v.pipe(v.string(), v.description('Mode ID or name, such as "Dark"')),
    value: v.optional(v.pipe(v.string(), v.description(`Value: ${VALUE_FORMATS}`))),
    formula: v.optional(v.pipe(v.string(), v.description(`Formula: ${FORMULA_FORMAT}`))),
    css: v.optional(v.pipe(v.string(), v.description(`CSS: ${CSS_FORMAT}`)))
  }),
  execute: (figma, args) => {
    const given = [args.value, args.formula, args.css].filter((part) => part !== undefined)
    if (given.length !== 1) return { error: 'Give exactly one of value, formula, or css' }
    const graph = graphOf(figma)
    const record = liveVariableNamed(graph, args.id)
    const { id } = record
    const mode = modeNamed(collectionNamed(graph, record.collectionId), args.mode).modeId
    const variable = figma.variables.getVariableById(id)
    if (!variable) return { error: `Variable "${id}" not found` }
    if (args.formula !== undefined || args.css !== undefined) {
      // As the value's write does, through the plugin API's refusal.
      assertLocal('setValueForMode', 'variable', variable.remote)
      const source =
        args.formula !== undefined ? { formula: args.formula } : { css: args.css ?? '' }
      const written = writeModeSource(graph, record, mode, source)
      return 'error' in written ? written : { id, mode, ...written }
    }
    const parsed = parseVariableValue(
      variable.resolvedType,
      args.value ?? '',
      graph.documentColorSpace
    )
    if ('error' in parsed) return parsed
    variable.setValueForMode(mode, parsed.value)
    return { id, mode, value: parsed.value }
  }
})

export const deleteVariable = defineTool({
  name: 'delete_variable',

  description: 'Delete a variable.',
  execution: { kind: 'sync', mutation: 'document' },
  input: v.strictObject({
    id: v.pipe(v.string(), v.description('Variable ID or name'))
  }),
  execute: (figma, args) => {
    const { id } = liveVariableNamed(graphOf(figma), args.id)
    figma.variables.getVariableById(id)?.remove()
    return { deleted: id }
  }
})
