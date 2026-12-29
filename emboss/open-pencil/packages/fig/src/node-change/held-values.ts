import { uniq } from 'es-toolkit/array'

import type { SceneGraph, SceneNode } from '@open-pencil/scene-graph'
import {
  OPEN_PENCIL_PLUGIN_DATA,
  readPluginData,
  withPluginData,
  type HeldValue
} from '@open-pencil/scene-graph/plugin-data'

/** How far a number may drift and still match, once both are the file's 32-bit floats. */
const NUMBER_TOLERANCE = 0.01

const SIZES = ['width', 'height']

const isStorable = (value: unknown): value is HeldValue['shown'] =>
  typeof value === 'string' || typeof value === 'boolean' || Number.isFinite(value)

function matches(value: unknown, given: HeldValue['given']): boolean {
  if (typeof value !== 'number' || typeof given !== 'number') return value === given
  return Math.abs(Math.fround(value) - Math.fround(given)) <= NUMBER_TOLERANCE
}

/** The fields of a layer that can hold a value of their own over a bound variable. */
function heldFields(node: SceneNode): string[] {
  const fields = Object.keys(node.boundVariables)
  // A size can give the other one of a layer that keeps its ratio.
  return SIZES.some((size) => fields.includes(size)) ? uniq([...fields, ...SIZES]) : fields
}

/**
 * Keeps, as plugin data, what `shown` shows where the record written from it, `written`, takes
 * what the layer's variables give: someone gave the layer that value without releasing the
 * variable, and it stays until the variable changes.
 */
export function serializeHeldValues(shown: SceneNode, written: SceneNode): void {
  const held: Record<string, HeldValue> = {}
  for (const field of heldFields(shown)) {
    const values = {
      shown: shown[field as keyof SceneNode],
      given: written[field as keyof SceneNode]
    }
    if (values.shown === values.given) continue
    if (isStorable(values.shown) && isStorable(values.given))
      held[field] = { shown: values.shown, given: values.given }
  }
  written.pluginData = withPluginData(
    written.pluginData,
    OPEN_PENCIL_PLUGIN_DATA.heldValues,
    Object.keys(held).length > 0 ? held : undefined
  )
}

/**
 * Gives layers back the values they showed over their variables' when saved. One counts while the
 * variable still gives what it gave then. A copy in an instance shows its variables' own values.
 */
export function applyHeldValues(graph: SceneGraph, materialized: readonly SceneNode[]): void {
  for (const node of materialized) {
    const held = readPluginData(node.pluginData, OPEN_PENCIL_PLUGIN_DATA.heldValues)
    if (!held) continue
    if (graph.closest(node.parentId ?? '', ({ type }) => type === 'INSTANCE')) continue
    const fields = new Set(heldFields(node))
    const shown = Object.entries(held).flatMap(([field, { shown: value, given }]) =>
      fields.has(field) && matches(node[field as keyof SceneNode], given) ? [[field, value]] : []
    )
    if (shown.length > 0) graph.updateNode(node.id, Object.fromEntries(shown))
  }
}
