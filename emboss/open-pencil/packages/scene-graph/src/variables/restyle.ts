import { pick } from 'es-toolkit/object'
import { isEqual } from 'es-toolkit/predicate'

import type { SceneGraph } from '../graph'
import { instanceScaleFactors } from '../scaling/levels'
import { textStyleLengthsThrough } from '../scaling/node'
import type { CharacterStyleOverride, SceneNode, StyleRun } from '../types'
import { FACE_VALUE_FIELDS, rangeFace, type FaceValues } from './fonts'
import {
  effectiveBoundVariables,
  effectiveRunBoundVariables,
  type TextStyleLookup,
  type VariableBindings
} from './style-bindings'

/** Fields of a range of characters a bound number gives its value; a weight picks a face. */
export const NUMERIC_RUN_FIELDS = ['fontSize', 'letterSpacing', 'lineHeight'] as const

const STYLE_VALUE_FIELDS = [...NUMERIC_RUN_FIELDS, ...FACE_VALUE_FIELDS] as const

type StyleTextValues = Pick<CharacterStyleOverride, (typeof STYLE_VALUE_FIELDS)[number]>

/** The face fields a text style gives without a variable: all but those a binding decides. */
function unboundFaceFields(bound: VariableBindings): (keyof FaceValues)[] {
  const styleBound = Boolean(bound.fontStyle) || Boolean(bound.fontWeight)
  return [
    ...(bound.fontFamily ? [] : (['fontFamily'] as const)),
    ...(styleBound ? [] : (['fontWeight', 'italic', 'fontStyle'] as const))
  ]
}

function unboundStyleValues(
  styleValues: StyleTextValues,
  current: StyleTextValues,
  bound: VariableBindings
): StyleTextValues | undefined {
  let values: StyleTextValues | undefined
  for (const field of unboundFaceFields(bound)) {
    if (current[field] !== styleValues[field]) {
      values = { ...values, [field]: styleValues[field] }
    }
  }
  for (const field of NUMERIC_RUN_FIELDS) {
    if (!(field in bound) && !isEqual(current[field], styleValues[field])) {
      values = { ...values, [field]: styleValues[field] }
    }
  }
  return values
}

function restyledValues(
  graph: SceneGraph,
  node: SceneNode,
  styleId: string | null | undefined,
  current: StyleTextValues,
  bound: VariableBindings,
  restyled: ReadonlySet<string>
): StyleTextValues | undefined {
  if (!styleId || !restyled.has(styleId)) {
    return undefined
  }
  const style = graph.getSharedStyleNode(styleId, 'TEXT')
  if (!style) {
    return undefined
  }
  const styleValues = textStyleLengthsThrough(
    pick(style, STYLE_VALUE_FIELDS),
    instanceScaleFactors(graph, node)
  )
  return unboundStyleValues(styleValues, current, bound)
}

function restyledRuns(
  graph: SceneGraph,
  node: SceneNode,
  restyled: ReadonlySet<string>,
  styles: TextStyleLookup
): Pick<Partial<SceneNode>, 'styleRuns'> {
  const styleRuns = node.styleRuns.map((run): StyleRun => {
    const bound = effectiveRunBoundVariables(run, styles)
    const current = { ...run.style, ...rangeFace(node, run.style) }
    const values = restyledValues(graph, node, run.style.textStyleId, current, bound, restyled)
    return values ? { ...run, style: { ...run.style, ...values } } : run
  })
  const changed = styleRuns.some((run, index) => run !== node.styleRuns[index])
  return changed ? { styleRuns } : {}
}

/**
 * What a text and its ranges take from the text styles in `restyled`, whose own values changed, for
 * the fields no variable gives them.
 */
export function styleOwnValues(
  graph: SceneGraph,
  node: SceneNode,
  restyled: ReadonlySet<string>,
  styles: TextStyleLookup
): Partial<SceneNode> {
  if (restyled.size === 0) {
    return {}
  }
  const bound = effectiveBoundVariables(node, styles)
  return {
    ...restyledValues(graph, node, node.textStyleId, node, bound, restyled),
    ...restyledRuns(graph, node, restyled, styles)
  }
}
