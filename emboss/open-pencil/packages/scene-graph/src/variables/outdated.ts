// Which of a layer's bound values still are what a variable gave the layer before it changed. They
// can come from someone who had not seen the change, and look like values given by hand otherwise.
import type { SceneGraph } from '../graph'
import type { Color } from '../primitives'
import type { SceneNode, VariableValue } from '../types'
import { resolvesToNumber } from './bindings'
import { paintBindingTarget } from './fields'
import { layerBoundNumber } from './scale'
import { variableValueReferences } from './value'

/** Two numbers closer than this, or parts of a colour, are the same. */
const PRECISION = 1000
const COLOR_PRECISION = 255
/** How many values are remembered of one variable: a drag gives it one with every frame. */
const REMEMBERED = 2000

const numberKey = (value: number) => String(Math.round(value * PRECISION))
const colorKey = ({ r, g, b }: Color) =>
  [r, g, b].map((part) => Math.round(part * COLOR_PRECISION)).join(' ')

function keyOf(value: VariableValue | undefined): string | undefined {
  if (typeof value === 'number') return numberKey(value)
  return typeof value === 'object' && 'r' in value ? colorKey(value) : undefined
}

export type OutdatedValues = ReturnType<typeof createOutdatedValues>

/** Remembers what variables were, so that layers which still show it can be told. */
export function createOutdatedValues() {
  const earlier = new Map<string, Set<string>>()

  /** All a variable was or is in any mode, by itself or by what it refers to; null for a formula. */
  function valuesOf(graph: SceneGraph, variableId: string): ReadonlySet<string> | null {
    const values = new Set<string>()
    const seen = new Set<string>()
    const pending = [variableId]
    for (let id = pending.pop(); id !== undefined; id = pending.pop()) {
      if (seen.has(id)) continue
      seen.add(id)
      for (const key of earlier.get(id) ?? []) values.add(key)
      for (const value of Object.values(graph.variables.get(id)?.valuesByMode ?? {})) {
        if (typeof value === 'object' && 'expression' in value) return null
        const key = keyOf(value)
        if (key !== undefined) values.add(key)
        for (const reference of variableValueReferences(value)) pending.push(reference)
      }
    }
    return values
  }

  type ValuesOf = (variableId: string) => ReadonlySet<string> | null

  /** What a variable was where it gave a layer the value that the layer shows; null for others. */
  function shownKey(graph: SceneGraph, node: SceneNode, field: string): string | null {
    const paint = paintBindingTarget(field)
    if (paint) {
      const shown = node[paint.list].at(paint.index)
      return shown ? colorKey(shown.color) : null
    }
    const shown: unknown = Reflect.get(node, field)
    if (!resolvesToNumber(field) || typeof shown !== 'number') return null
    const each = layerBoundNumber(graph, node, field, 1, false)
    return each === 0 ? null : numberKey(shown / each)
  }

  return {
    /** Hears what a variable was before a change. */
    remember(id: string, valuesByMode: Readonly<Record<string, VariableValue>>) {
      const known = earlier.get(id) ?? new Set()
      earlier.set(id, known)
      for (const value of Object.values(valuesByMode)) {
        const key = keyOf(value)
        if (key === undefined) continue
        // Told again, it is the latest, and the last to be forgotten.
        known.delete(key)
        known.add(key)
      }
      for (const key of known) {
        if (known.size <= REMEMBERED) break
        known.delete(key)
      }
    },
    /**
     * The bindings of these layers to resolve anew: those `rebound`, those that show what their
     * variable was before, and those nobody can give a value to by hand without ending them.
     */
    among(graph: SceneGraph, layers: ReadonlyMap<string, ReadonlySet<string>>) {
      const known = new Map<string, ReadonlySet<string> | null>()
      const valuesKnown: ValuesOf = (id) => {
        const values = known.get(id) ?? valuesOf(graph, id)
        known.set(id, values)
        return values
      }
      const found = new Map<string, ReadonlySet<string>>()
      for (const [id, rebound] of layers) {
        const node = graph.nodes.get(id)
        if (!node) continue
        const isOutdated = (field: string, variableId: string) => {
          if (rebound.has(field)) return true
          const shown = shownKey(graph, node, field)
          return shown === null || (valuesKnown(variableId)?.has(shown) ?? true)
        }
        const bound = Object.entries(node.boundVariables)
        const fields = bound.filter(([field, variableId]) => isOutdated(field, variableId))
        if (fields.length > 0 || node.styleRuns.length > 0)
          found.set(id, new Set(fields.map(([field]) => field)))
      }
      return found
    }
  }
}
