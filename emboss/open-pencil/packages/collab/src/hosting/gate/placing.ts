import { byPlacement, itemOf, type EditedLayer, type KindField, type LayerView } from './edited'
import { heldParents, type HeldLayers } from './held'
import type { Person } from './knowledge'

export interface PlacingOptions {
  readonly held: HeldLayers
  readonly person: Person
  readonly edited: ReadonlyMap<string, EditedLayer>
  readonly before: LayerView
  readonly after: LayerView
}

export const top = (view: LayerView, id: string) => view.parents(id).at(0)

type Placement = [parent: string, counter: number]

/** The newest place an edit puts a layer in; where it was in between is no matter. */
export function newestPlace(
  id: string,
  layer: EditedLayer | undefined,
  after: LayerView
): string | undefined {
  const placements = [...(layer?.parents ?? [])].filter(
    (entry): entry is Placement => entry[1] !== null && entry[0] !== id && after.has(entry[0])
  )
  return placements.sort(byPlacement).at(0)?.[0]
}

/** Whether a guest could know of a layer's field, or of a parent of it, as an edit leaves them. */
export function createKnowledge({ held, person, edited }: PlacingOptions) {
  return {
    field(id: string, field: KindField): boolean {
      const change = edited.get(id)
      return !!change?.isNew || !!change?.fields.has(field) || person.knows(itemOf(held, id, field))
    },
    parent(id: string, parent: string): boolean {
      const change = edited.get(id)
      return (
        !!change?.isNew ||
        !!change?.parents.has(parent) ||
        person.knows(itemOf(held, id, 'parents', parent))
      )
    }
  }
}

/** The layers an edit puts in another place, and that place. */
export function readPlaces(options: PlacingOptions): ReadonlyMap<string, string> {
  const { held, person, edited, before, after } = options
  const places = new Map<string, string>()
  /** A layer whose place is gone is back in the one it had before. */
  function putBack(id: string) {
    const [was, now] = [top(before, id), top(after, id)]
    if (was === undefined || now === undefined || was === now || edited.get(id)?.isNew) return
    const knows = (parent: string) => person.knows(itemOf(held, id, 'parents', parent))
    if (knows(was) && knows(now)) places.set(id, now)
  }
  let isAnyGone = false
  for (const [id, layer] of edited) {
    if (layer.isGone) isAnyGone = true
    if (!after.has(id)) continue
    const parent = newestPlace(id, layer, after)
    if (parent !== undefined) places.set(id, parent)
    else if (layer.parents.size > 0) putBack(id)
  }
  if (isAnyGone) for (const id of held.moved) if (after.has(id)) putBack(id)
  return places
}

/**
 * The first loop that following `next` from some layers leads into and that `isFine` does not
 * excuse. Each layer is passed once.
 */
function findLoop(
  starts: Iterable<string>,
  next: (id: string) => string | undefined,
  isFine: (loop: readonly string[]) => boolean
): readonly string[] | null {
  const done = new Set<string>()
  for (const start of starts) {
    const path = new Set<string>()
    let at: string | undefined = start
    while (at !== undefined && !done.has(at) && !path.has(at)) {
      path.add(at)
      at = next(at)
    }
    if (at !== undefined && path.has(at)) {
      const way = [...path]
      const loop = way.slice(way.indexOf(at))
      if (!isFine(loop)) return loop
    }
    for (const id of path) done.add(id)
  }
  return null
}

/**
 * Whether an edit by itself puts a layer in itself, at any depth. People who each move one layer
 * into the other's could not know: the tree settles that by itself.
 */
export function makesLoop(options: PlacingOptions, places: ReadonlyMap<string, string>): boolean {
  const { held, edited, after } = options
  const { loops } = held.past
  for (const [id, { parents }] of edited) {
    if (typeof parents.get(id) !== 'number') continue
    if (!heldParents(held.get(id)).has(id) && !loops.holds([id])) return true
  }
  const knows = createKnowledge(options)
  const around = (id: string) => {
    const parent = places.get(id) ?? top(after, id)
    return parent !== undefined && knows.parent(id, parent) ? parent : undefined
  }
  const isFine = (loop: readonly string[]) =>
    !loop.some((id) => places.has(id)) || loops.holds(loop)
  return findLoop(places.keys(), around, isFine) !== null
}

const shownBy = (view: LayerView, id: string) => {
  const shown = view.field(id, 'type') === 'INSTANCE' ? view.field(id, 'componentId') : null
  return typeof shown === 'string' ? shown : undefined
}
const changesShown = ({ isNew, fields }: EditedLayer) =>
  isNew || fields.has('type') || fields.has('componentId')

/** Whether an edit by itself has instances show each other in a ring, with no component in it. */
export function makesRing(options: PlacingOptions): boolean {
  const { held, edited, after } = options
  const knows = createKnowledge(options)
  const changed = new Set<string>()
  for (const [id, layer] of edited) if (changesShown(layer) && after.has(id)) changed.add(id)
  const next = (id: string) =>
    knows.field(id, 'type') && knows.field(id, 'componentId') ? shownBy(after, id) : undefined
  const isFine = (loop: readonly string[]) =>
    !loop.some((id) => changed.has(id)) || held.past.loops.holds(loop)
  return findLoop(changed, next, isFine) !== null
}

/** Keeps the loops and rings the document has where an edit changes it, which may come back. */
export function rememberLoops({ held, edited, before }: PlacingOptions) {
  const { loops } = held.past
  const keep = (loop: readonly string[]) => {
    loops.add(loop)
    return true
  }
  const placed: string[] = []
  const shown: string[] = []
  for (const [id, layer] of edited) {
    if (!before.has(id)) continue
    if (heldParents(held.get(id)).has(id)) loops.add([id])
    if (layer.isGone || layer.isNew || layer.parents.size > 0) placed.push(id)
    if (layer.isGone || changesShown(layer)) shown.push(id)
  }
  findLoop(placed, (id) => top(before, id), keep)
  findLoop(shown, (id) => shownBy(before, id), keep)
}
