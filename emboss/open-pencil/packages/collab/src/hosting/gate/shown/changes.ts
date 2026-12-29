import { OVERRIDES_FIELD } from '#collab/node/overrides'
import { PARENTS_FIELD } from '#collab/shared-tree/fields'

import { pathOf } from '../rule'
import type { Removal, Write } from '../update'
import { matters, overrideMatters } from './facts'
import { MODES_FIELD } from './variables'

/** What an edit makes of a layer, as far as it says what is shown. */
export interface Change {
  /** The edit makes the layer, or makes it anew, or removes it. */
  made: 'new' | 'gone' | null
  readonly fields: Map<string, unknown>
  /** Whether the overrides are new with the edit, without those from before. */
  overridesAnew: boolean
  readonly overrides: Map<string, unknown>
  readonly parents: Map<string, unknown>
  /** How many characters it types into the layer's text, or null where it leaves that alone. */
  typed: number | null
}

/** What an edit makes of what a variable holds by mode. */
export interface VariableChange {
  /** The edit makes the variable or all its values anew, or removes them. */
  isAnew: boolean
  /** What it then holds beside `modes`, as a plain object. */
  plain: unknown
  readonly modes: Map<string, unknown>
}

export interface Changes {
  readonly layers: Map<string, Change>
  readonly variables: ReadonlyMap<string, VariableChange>
  /** The outlines of letters it brings, with their bytes. */
  readonly outlines: ReadonlyMap<string, number>
}

/** The change of a layer among others, which says nothing yet for one that was not there. */
export function changeOf(layers: Map<string, Change>, id: string): Change {
  let found = layers.get(id)
  if (!found) {
    found = {
      made: null,
      fields: new Map(),
      overridesAnew: false,
      overrides: new Map(),
      parents: new Map(),
      typed: null
    }
    layers.set(id, found)
  }
  return found
}

export interface ShownEdit {
  readonly writes: readonly Write[]
  readonly removals: readonly Removal[]
  readonly texts: readonly {
    readonly path: readonly string[]
    readonly typed: number
  }[]
}

export function readChanges(
  { writes, removals, texts }: ShownEdit,
  waitingFor: (outline: string) => Iterable<string>
): Changes {
  const layers = new Map<string, Change>()
  const variables = new Map<string, VariableChange>()
  const outlines = new Map<string, number>()
  const of = (id: string) => changeOf(layers, id)
  function noteVariable(change: Removal, value: unknown) {
    const { key } = change
    const [, id = key, field] = pathOf(change)
    const found = variables.get(id) ?? { isAnew: false, plain: null, modes: new Map() }
    variables.set(id, found)
    if (field !== undefined) found.modes.set(key, value)
    else {
      found.isAnew = true
      if (key === MODES_FIELD) found.plain = value
    }
  }
  function note(change: Removal, value: unknown) {
    if (pathOf(change)[0] === 'variables') {
      noteVariable(change, value)
      return
    }
    const { key } = change
    const [, id, field] = pathOf(change)
    if (id === undefined) {
      if (value !== undefined) of(key).made = 'new'
      else of(key).made ??= 'gone'
    } else if (field === undefined) {
      if (key === OVERRIDES_FIELD) of(id).overridesAnew = true
      else if (key !== PARENTS_FIELD) of(id).fields.set(key, value)
    } else if (field === PARENTS_FIELD) of(id).parents.set(key, value)
    else if (field === OVERRIDES_FIELD) of(id).overrides.set(key, value)
  }
  /** Tells what cannot matter apart first, as `lasts` looks further. */
  function canMatter(change: Removal): boolean {
    const [part, id, field] = pathOf(change)
    if (part === 'variables') return id === undefined || (field ?? change.key) === MODES_FIELD
    if (part !== 'nodes') return false
    if (id === undefined) return true
    if (field === undefined) return matters(change.key)
    return field === PARENTS_FIELD || (field === OVERRIDES_FIELD && overrideMatters(change.key))
  }
  for (const write of writes) {
    if (canMatter(write)) {
      if (write.lasts()) note(write, write.value)
      continue
    }
    const { key, value } = write
    const [part, id] = pathOf(write)
    if (part !== 'glyphs' || id !== undefined || !(value instanceof Uint8Array)) continue
    outlines.set(key, value.length)
    for (const text of waitingFor(key)) of(text)
  }
  for (const removal of removals) if (canMatter(removal)) note(removal, undefined)
  for (const { path, typed } of texts)
    if (path[0] === 'nodes' && path.length > 1) of(path[1]).typed = typed
  return { layers, variables, outlines }
}
