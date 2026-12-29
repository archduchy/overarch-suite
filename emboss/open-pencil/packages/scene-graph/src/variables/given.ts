// Which of a layer's values are what its variables give it, and nobody's own.
import { isEqual, omit } from 'es-toolkit'

import type { SceneGraph } from '../graph'
import type { Fill, SceneNode, Stroke } from '../types'
import { resolvedNumericBindings, resolvedValueBindings, resolvesToNumber } from './bindings'
import { paintBindingTarget, type PaintBindingList } from './fields'
import { showsColor } from './paints'

const VALUE_FIELDS: ReadonlySet<string> = new Set(['text', 'visible'])

/** A paint list without what variables give those of its paints that are bound. */
function paintsApart(node: SceneNode, list: PaintBindingList, paints: unknown): unknown {
  if (!Array.isArray(paints)) return paints
  return paints.map((paint: Partial<Fill | Stroke>, index) =>
    `${list}/${index}/color` in node.boundVariables ? omit(paint, ['color', 'opacity']) : paint
  )
}

/** Whether each bound paint of a list has its variable's colour. */
function showsBoundColors(graph: SceneGraph, node: SceneNode, list: PaintBindingList): boolean {
  return Object.entries(node.boundVariables).every(([field, variableId]) => {
    const target = paintBindingTarget(field)
    if (target?.list !== list) return true
    const color = graph.resolveColorVariableForNode(node.id, variableId)
    const paint = node[list].at(target.index)
    return !color || !paint || showsColor(paint, color)
  })
}

/**
 * The fields of a layer bound to `variables` that show just what those give it, however they came
 * to, such as by an undo. A list of paints counts where nothing else in it differs from the one
 * that is `known`.
 */
export function fieldsGivenBy(
  graph: SceneGraph,
  node: SceneNode,
  variables: ReadonlySet<string>,
  known: (list: PaintBindingList) => unknown
): Set<string> {
  const given = new Set<string>()
  const bound = Object.entries(node.boundVariables).filter(([, id]) => variables.has(id))
  if (bound.length === 0) return given
  const others = {
    ...resolvedNumericBindings(graph, node),
    ...resolvedValueBindings(graph, node)
  }
  const lists = new Set<PaintBindingList>()
  for (const [field] of bound) {
    const list = paintBindingTarget(field)?.list
    if (list) lists.add(list)
    else if ((resolvesToNumber(field) || VALUE_FIELDS.has(field)) && !(field in others))
      given.add(field)
  }
  for (const list of lists) {
    const isAlike = isEqual(
      paintsApart(node, list, node[list]),
      paintsApart(node, list, known(list))
    )
    if (isAlike && showsBoundColors(graph, node, list)) given.add(list)
  }
  return given
}
