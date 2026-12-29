import type {
  SceneGraph,
  Variable,
  VariableCollection,
  VariableCollectionMode
} from '@open-pencil/scene-graph'
import {
  lookupCollection,
  lookupMode,
  lookupVariable,
  type NamedLookup
} from '@open-pencil/scene-graph/variables'

import { ToolRefusedError } from '#core/tools/schema'

/** The one match; a name that fits none or several is refused, for several with each one's ID. */
function onlyMatch<T>(
  found: NamedLookup<T>,
  refusal: { missing: () => string; several: string; idOf: (match: T) => string }
): T {
  if (found.kind === 'found') return found.value
  if (found.kind === 'missing') throw new ToolRefusedError(refusal.missing())
  const ids = found.matches.map(refusal.idOf).join(', ')
  throw new ToolRefusedError(`${refusal.several}; name one by ID: ${ids}`)
}

/** The collection with this ID or, failing that, the only one with this exact name. */
export function collectionNamed(graph: SceneGraph, ref: string): VariableCollection {
  return onlyMatch(lookupCollection(graph, ref), {
    missing: () => `Collection "${ref}" not found`,
    several: `Several collections are named "${ref}"`,
    idOf: ({ id }) => id
  })
}

/** As `collectionNamed`, for a tool that changes the collection: a deleted one is gone. */
export function liveCollectionNamed(graph: SceneGraph, ref: string): VariableCollection {
  const collection = collectionNamed(graph, ref)
  if (collection.deleted) throw new ToolRefusedError(`Collection "${collection.name}" was deleted`)
  return collection
}

/** The mode of `collection` with this ID or, failing that, the only one with this exact name. */
export function modeNamed(collection: VariableCollection, ref: string): VariableCollectionMode {
  return onlyMatch(lookupMode(collection, ref), {
    missing: () => {
      const names = collection.modes.map(({ name }) => `"${name}"`).join(', ')
      return `Collection "${collection.name}" has no mode "${ref}"; its modes: ${names}`
    },
    several: `Collection "${collection.name}" has several modes named "${ref}"`,
    idOf: ({ modeId }) => modeId
  })
}

/**
 * The variable with this ID or, failing that, the only one with this exact name, which its
 * collection may lead, as in "Theme/bg". One that was deleted, and is kept only for what still
 * reads it, answers to its ID alone.
 */
export function variableNamed(graph: SceneGraph, ref: string): Variable {
  return onlyMatch(lookupVariable(graph, ref), {
    missing: () => `Variable "${ref}" not found; list_variables gives the names and IDs`,
    several: `Several variables are named "${ref}"`,
    idOf: ({ id }) => id
  })
}

/** As `variableNamed`, for a tool that changes or newly uses the variable: a deleted one is gone. */
export function liveVariableNamed(graph: SceneGraph, ref: string): Variable {
  const variable = variableNamed(graph, ref)
  if (variable.deleted) throw new ToolRefusedError(`Variable "${variable.name}" was deleted`)
  return variable
}
