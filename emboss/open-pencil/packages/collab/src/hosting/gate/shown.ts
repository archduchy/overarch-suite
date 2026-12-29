import { glyphOutlines } from '#collab/node/glyphs'
import { OVERRIDES_FIELD } from '#collab/node/overrides'
import { PARENTS_FIELD } from '#collab/shared-tree/fields'
import { isEqual } from 'es-toolkit/predicate'
import * as Y from 'yjs'

import { heldLayers, heldParents, type HeldLayers } from './held'
import { changeOf, readChanges, type Change, type Changes, type ShownEdit } from './shown/changes'
import { matters, overrideMatters, readFacts, TYPED_FIELD, type Facts } from './shown/facts'
import { createSizes, type Unbuilt, type UnbuiltChange } from './shown/sizes'
import {
  createTextVariables,
  entriesOf,
  MODES_FIELD,
  readVariable,
  type TextVariable
} from './shown/variables'
import { weighCharacters } from './shown/weight'

export type { Unbuilt, UnbuiltChange } from './shown/sizes'

/**
 * What a document shows that it does not hold: layers, and the bytes of what is in them. The editor
 * holds a layer for each one an instance shows, a copy of all the component's layer has, and makes
 * those that are missing. So a few components, each with two instances of the one before, double
 * what is shown with every step, and one large drawing in a component comes back for each of its
 * instances. A variable that gives many layers their text is one more such value: the host's app
 * writes it into each. Honest apps write what they make, and hardly anything is missing.
 */
export interface ShownLayers {
  /** What is missing now. */
  missing(): Unbuilt
  /** What was missing when it was first counted, before any guest changed that. */
  readonly missingAtFirst: Unbuilt
  /** The same for the document as an edit would leave it, or null for one that cannot matter. */
  missingAfter(edit: ShownEdit): Unbuilt | null
  /** For which layers more or less is missing than when this was last asked. */
  news(): readonly UnbuiltChange[]
}

function createShownLayers(ydoc: Y.Doc, held: HeldLayers): ShownLayers {
  const sizes = createSizes()
  const texts = createTextVariables()
  const layers = ydoc.getMap('nodes')
  const variables = ydoc.getMap('variables')
  const outlines = glyphOutlines(ydoc)
  const sizeOfOutline = (outline: string) => {
    const bytes: unknown = outlines.get(outline)
    return bytes instanceof Uint8Array ? bytes.length : undefined
  }

  const weightOfVariable = (id: string) => weighCharacters(texts.lengthOf(id))

  /** Whether the host's app wrote what a field holds since the board was opened. */
  const isHosts = (layer: Y.Map<unknown> | undefined, field: string) =>
    layer?._map.get(field)?.id.client === ydoc.clientID

  /** What a variable holds in each mode; rooms may keep it as one plain value. */
  const heldModes = (id: string) => {
    const variable = variables.get(id)
    return entriesOf(variable instanceof Y.Map ? variable.get(MODES_FIELD) : undefined)
  }
  const heldVariable = (id: string) => readVariable(Array.from(heldModes(id), ([, value]) => value))

  /** Has variables hold other values, and says which layers show a text one of them gives. */
  function setVariables(next: ReadonlyMap<string, TextVariable | undefined>): Set<string> {
    const others = Array.from(next).filter(([id, variable]) => !isEqual(texts.get(id), variable))
    const ids = others.map(([id]) => id)
    const found = new Set(texts.withUsers(ids))
    for (const [id, variable] of others) texts.set(id, variable)
    for (const id of texts.withUsers(ids)) found.add(id)
    return new Set(Array.from(found).flatMap((id) => Array.from(sizes.boundTo(id))))
  }

  /** What the variables an edit changes hold once it is applied. */
  function variablesAfter(changes: Changes): Map<string, TextVariable | undefined> {
    const after = new Map<string, TextVariable | undefined>()
    for (const [id, { isAnew, plain, modes }] of changes.variables) {
      const values = new Map(isAnew ? entriesOf(plain) : heldModes(id))
      for (const [mode, value] of modes) values.set(mode, value)
      after.set(id, readVariable(values.values()))
    }
    return after
  }

  function heldFacts(id: string): Facts | undefined {
    const layer = held.get(id)
    if (!layer) return undefined
    const overrides = layer.get(OVERRIDES_FIELD)
    const source = {
      get: (field: string) => layer.get(field),
      fields: () => layer.keys(),
      overrides: () => (overrides instanceof Y.Map ? overrides.entries() : []),
      isHosts: (field: string) => isHosts(layer, field),
      parents: heldParents(layer)
    }
    return readFacts(id, source, { sizeOfOutline, typed: 0, weightOfVariable })
  }

  /** What a layer says once an edit is applied. */
  function factsAfter(
    id: string,
    change: Change,
    brought: ReadonlyMap<string, number>
  ): Facts | undefined {
    if (change.made === 'gone') return undefined
    const layer = change.made === 'new' ? undefined : held.get(id)
    if (!layer && change.made !== 'new') return undefined
    const before = layer?.get(OVERRIDES_FIELD)
    const overrides = new Map<string, unknown>(
      before instanceof Y.Map && !change.overridesAnew ? before.entries() : []
    )
    for (const [key, value] of change.overrides) overrides.set(key, value)
    const parents = new Map(heldParents(layer))
    for (const [parent, counter] of change.parents) {
      if (typeof counter === 'number') parents.set(parent, counter)
      else parents.delete(parent)
    }
    const { fields } = change
    const names = new Set([...(layer?.keys() ?? []), ...fields.keys()])
    if (change.typed !== null) names.add(TYPED_FIELD)
    const source = {
      get: (field: string) => (fields.has(field) ? fields.get(field) : layer?.get(field)),
      fields: () => names,
      overrides: () => overrides,
      isHosts: (field: string) => !fields.has(field) && isHosts(layer, field),
      parents
    }
    return readFacts(id, source, {
      sizeOfOutline: (outline) => sizeOfOutline(outline) ?? brought.get(outline),
      typed: change.typed ?? 0,
      weightOfVariable
    })
  }

  for (const id of variables.keys()) {
    const variable = heldVariable(id)
    if (variable) texts.set(id, variable)
  }
  for (const id of layers.keys()) sizes.set(id, heldFacts(id))
  layers.observeDeep((events) => {
    const ids = new Set<string>()
    for (const event of events) {
      const [id, field] = event.path.map(String)
      if (event instanceof Y.YTextEvent) ids.add(id)
      if (!(event instanceof Y.YMapEvent)) continue
      const keys = Array.from(event.keysChanged as Set<string>)
      if (event.path.length === 0) for (const key of keys) ids.add(key)
      else if (event.path.length === 1 && keys.some(matters)) ids.add(id)
      else if (field === PARENTS_FIELD) ids.add(id)
      else if (field === OVERRIDES_FIELD && keys.some(overrideMatters)) ids.add(id)
    }
    for (const id of ids) sizes.set(id, heldFacts(id))
  })
  outlines.observe(({ keysChanged }) => {
    const ids = new Set<string>()
    for (const outline of keysChanged) for (const id of sizes.waitingFor(outline)) ids.add(id)
    for (const id of ids) sizes.set(id, heldFacts(id))
  })
  variables.observeDeep((events) => {
    const next = new Map<string, TextVariable | undefined>()
    for (const { path, keys } of events as Y.YEvent<Y.Map<unknown>>[])
      for (const id of path.length === 0 ? keys.keys() : [String(path[0])])
        if (!next.has(id)) next.set(id, heldVariable(id))
    for (const id of setVariables(next)) sizes.set(id, heldFacts(id))
  })
  const missingAtFirst = sizes.count()
  sizes.news()

  return {
    missing: sizes.count,
    missingAtFirst,
    missingAfter(edit) {
      const changes = readChanges(edit, sizes.waitingFor)
      const next = variablesAfter(changes)
      const variablesBefore = new Map(Array.from(next.keys(), (id) => [id, texts.get(id)] as const))
      for (const id of setVariables(next)) changeOf(changes.layers, id)
      if (changes.layers.size === 0) {
        setVariables(variablesBefore)
        return null
      }
      sizes.count()
      const before = Array.from(changes.layers.keys(), (id) => [id, sizes.get(id)] as const)
      for (const [id, change] of changes.layers)
        sizes.set(id, factsAfter(id, change, changes.outlines))
      const after = sizes.count()
      for (const [id, facts] of before) sizes.set(id, facts)
      setVariables(variablesBefore)
      return after
    },
    news: () => sizes.news()
  }
}

const shown = new WeakMap<Y.Doc, ShownLayers>()

export function shownLayers(ydoc: Y.Doc): ShownLayers {
  const found = shown.get(ydoc)
  if (found) return found
  const made = createShownLayers(ydoc, heldLayers(ydoc))
  shown.set(ydoc, made)
  return made
}
