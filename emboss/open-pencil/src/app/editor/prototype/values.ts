import {
  type SceneGraph,
  type Variable,
  type VariableLiteral,
  type VariableType,
  type VariableValue
} from '@open-pencil/scene-graph'
import { BLACK } from '@open-pencil/scene-graph/constants'
import {
  formatVariableFormula,
  formulaTypeOf,
  parseFormulaValue,
  resolveVariableValue,
  VariableFormulaError,
  variableFormulaReferences
} from '@open-pencil/scene-graph/variables'

import {
  FORMULA_LINE_WIDTH,
  formulaReferences,
  referencePillName,
  valueReferences,
  type AliasCandidate,
  type TokenFormulaActions
} from '@/app/editor/tokens/model'

/** What an action's value is for: a variable it sets, or a condition, which is true or false. */
export type ValueTarget = Pick<Variable, 'name' | 'type' | 'collectionId'>

/** What a value field needs to offer variables and to read and write formulas. */
export interface ActionValueFormula {
  /** The variables the whole value can follow. */
  candidates: AliasCandidate[]
  formula: TokenFormulaActions
}

/**
 * What a value comes to on a layer as the document is now, or undefined when that cannot be worked
 * out. A formula may still be right: what it divides by can be zero only until an action sets it.
 */
export function valueOnLayer(
  graph: SceneGraph,
  nodeId: string,
  value: VariableValue
): VariableLiteral | undefined {
  try {
    return resolveVariableValue(value, (id) => graph.resolveVariableForNode(nodeId, id))
  } catch (error) {
    if (error instanceof VariableFormulaError) return undefined
    throw error
  }
}

/**
 * How an action's value for `target` is read and written. Unlike a variable's own value it can use
 * the variable it sets, as in `{count} + 1`: the action works it out before it sets it.
 */
export function actionValueFormula(
  graph: SceneGraph,
  nodeId: string,
  target: ValueTarget
): ActionValueFormula {
  const { name, collectionId } = target
  const type = formulaTypeOf(target.type)
  return {
    candidates: valueReferences(graph, target.type),
    formula: {
      candidates: formulaReferences(graph, target.type),
      parse: (_, source) => {
        if (!type) throw new VariableFormulaError(`${name} cannot have a formula`)
        const value = parseFormulaValue(graph, source, { type, name, collectionId })
        return { value, resolved: valueOnLayer(graph, nodeId, value) }
      },
      format: (value) =>
        formatVariableFormula(graph, value, {
          width: FORMULA_LINE_WIDTH,
          display: (id) => referencePillName(graph.variables.get(id)?.name ?? id)
        }),
      reference: variableFormulaReferences(graph),
      current: (id) => graph.resolveVariableForNode(nodeId, id)
    }
  }
}

/** A value of each type to start from, for a variable that has none of its own. */
const PLAIN: Record<VariableType, VariableLiteral> = {
  FLOAT: 0,
  STRING: '',
  BOOLEAN: false,
  COLOR: BLACK,
  EASING: { easing: 'LINEAR' },
  TIMING: 0
}

/** What an action starts out setting a variable to: what it is on the layer now. */
export function startingValue(
  graph: SceneGraph,
  nodeId: string,
  { id, type }: Pick<Variable, 'id' | 'type'>
): VariableLiteral {
  return graph.resolveVariableForNode(nodeId, id) ?? PLAIN[type]
}
