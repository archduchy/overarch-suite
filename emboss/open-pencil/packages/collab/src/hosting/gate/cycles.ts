import type { LayerView } from './edited'
import { createKnowledge, newestPlace, type PlacingOptions } from './placing'

/**
 * A place on the way out of a component: a layer, and for an instance whether it was reached from
 * a layer inside it, which then is inside the component the instance shows as well.
 */
interface Stop {
  readonly id: string
  readonly inside: boolean
}

interface Step extends Stop {
  /** Whether it leads from a component to an instance or back, not just to the layer around it. */
  readonly crosses: boolean
}

const stopKey = ({ id, inside }: Stop) => `${inside ? '>' : '='}${id}`
const idIn = (key: string) => key.slice(1)

/** Everything that holds a layer directly: what is around it, and what shows it as well. */
function* stepsFrom(view: LayerView, { id, inside }: Stop, parents: readonly string[]) {
  const type = view.field(id, 'type')
  const step = (to: string, isInside: boolean, crosses: boolean): Step => ({
    id: to,
    inside: isInside && view.field(to, 'type') === 'INSTANCE',
    crosses
  })
  for (const parent of parents) yield step(parent, true, false)
  if (type === 'INSTANCE' && inside) {
    const main = view.main(id)
    if (main !== null) yield step(main, true, true)
  }
  if (type === 'COMPONENT' || (type === 'INSTANCE' && !inside))
    for (const instance of view.instancesOf(id)) yield step(instance, false, true)
}

const newest = (view: LayerView, id: string) => view.parents(id).slice(0, 1)

interface Visit {
  readonly key: string
  readonly steps: Iterator<Step>
  readonly index: number
  /** The first place on the way here that the ways out of it come back to. */
  first: number
}

/**
 * The places that lead back to themselves past a component, in groups of those that lead to each
 * other (Tarjan's algorithm). Frames that hold each other do so without a component, which is no
 * such group.
 */
function loopsFrom(
  view: LayerView,
  starts: readonly Stop[],
  parentsOf: (id: string) => readonly string[],
  isOpen: (id: string) => boolean = () => true
): ReadonlyMap<string, number> {
  const indexes = new Map<string, number>()
  const groups = new Map<string, number>()
  const crossings: [from: string, to: string][] = []
  const waiting: string[] = []
  const path: Visit[] = []
  function visit(stop: Stop) {
    const key = stopKey(stop)
    const index = indexes.size
    indexes.set(key, index)
    waiting.push(key)
    path.push({ key, steps: stepsFrom(view, stop, parentsOf(stop.id)), index, first: index })
  }
  function follow(at: Visit, step: Step) {
    if (!isOpen(step.id)) return
    const key = stopKey(step)
    if (step.crosses) crossings.push([at.key, key])
    const index = indexes.get(key)
    if (index === undefined) visit(step)
    else if (!groups.has(key)) at.first = Math.min(at.first, index)
  }
  function leave(at: Visit) {
    path.pop()
    const from = path.at(-1)
    if (from) from.first = Math.min(from.first, at.first)
    if (at.first !== at.index) return
    for (const key of waiting.splice(waiting.lastIndexOf(at.key))) groups.set(key, at.index)
  }
  for (const start of starts) {
    if (isOpen(start.id) && !indexes.has(stopKey(start))) visit(start)
    for (let at = path.at(-1); at; at = path.at(-1)) {
      const next = at.steps.next()
      if (next.done) leave(at)
      else follow(at, next.value)
    }
  }
  const looping = new Set<number | undefined>()
  for (const [from, to] of crossings)
    if (groups.get(from) === groups.get(to)) looping.add(groups.get(from))
  return new Map([...groups].filter(([, group]) => looping.has(group)))
}

/** One way out of a layer that an edit adds: what now holds it. */
interface Added {
  readonly from: string
  readonly to: Stop
}

function addedSteps({ edited, after }: PlacingOptions, places: ReadonlyMap<string, string>) {
  const added: Added[] = []
  const isInstance = (id: string) => after.field(id, 'type') === 'INSTANCE'
  for (const [from, id] of places) added.push({ from, to: { id, inside: isInstance(id) } })
  for (const [id, { isNew, fields }] of edited) {
    if (!after.has(id)) continue
    if (!isNew && !fields.has('type') && !fields.has('componentId')) continue
    if (isInstance(id)) {
      const main = after.main(id)
      if (main === null) continue
      added.push({ from: main, to: { id, inside: false } })
      added.push({ from: id, to: { id: main, inside: false } })
    } else if (after.field(id, 'type') === 'COMPONENT') {
      for (const instance of after.instancesOf(id))
        added.push({ from: id, to: { id: instance, inside: false } })
    }
  }
  return added
}

/**
 * Whether an edit by itself makes a component contain an instance of itself, at any depth. One
 * that does so only together with what someone else changed meanwhile is taken: neither of them
 * could know. So is one in a component that contained itself before.
 */
export function makesCycle(options: PlacingOptions, places: ReadonlyMap<string, string>): boolean {
  const { held, edited, before, after } = options
  const added = addedSteps(options, places)
  if (added.length === 0) return false
  /** Whether the layers around a layer, each in the next, lead round in a loop. */
  const endless = new Map<string, boolean>()
  function isEndless(id: string): boolean {
    const passed = new Set<string>()
    let at: string | undefined = id
    while (at !== undefined && !endless.has(at) && !passed.has(at)) {
      passed.add(at)
      at = after.parents(at).at(0)
    }
    const isLoop = at !== undefined && (endless.get(at) ?? true)
    for (const layer of passed) endless.set(layer, isLoop)
    return isLoop
  }
  /** The parents a layer may be under: more than its newest where those lead round in a loop. */
  function parentsOf(id: string): readonly string[] {
    const possible = isEndless(id) ? after.parents(id) : newest(after, id)
    const place = newestPlace(id, edited.get(id), after)
    return place === undefined || possible.includes(place) ? possible : [...possible, place]
  }
  const starts = added.map(({ to }) => to)
  const loops = loopsFrom(after, starts, parentsOf)
  if (loops.size === 0) return false

  // It is told again from what the guest could know of, without what was in itself already.
  const looping = [...loops.keys()].map((key): Stop => ({ id: idIn(key), inside: false }))
  const loopsBefore = loopsFrom(
    before,
    looping.filter(({ id }) => before.field(id, 'type') === 'COMPONENT'),
    (id) => newest(before, id)
  )
  const knows = createKnowledge(options)
  const isOpen = (id: string) =>
    knows.field(id, 'type') &&
    (after.field(id, 'type') !== 'INSTANCE' || knows.field(id, 'componentId')) &&
    !(after.field(id, 'type') === 'COMPONENT' && loopsBefore.has(stopKey({ id, inside: false })))
  const knownParents = (id: string) => parentsOf(id).filter((parent) => knows.parent(id, parent))
  const known = loopsFrom(after, starts, knownParents, isOpen)
  return added.some(({ from, to }) => {
    const group = known.get(stopKey(to))
    if (group === undefined || held.past.loops.holds([from, to.id])) return false
    return [false, true].some((inside) => known.get(stopKey({ id: from, inside })) === group)
  })
}

/** Keeps the components in themselves that an edit takes apart, as an undo has them again. */
export function rememberCycles({ held, edited, before }: PlacingOptions) {
  const starts: Stop[] = []
  for (const [id, { isGone, isNew, fields, parents }] of edited) {
    if (!before.has(id)) continue
    const isChanged = isGone || isNew || parents.size > 0
    if (!isChanged && !fields.has('type') && !fields.has('componentId')) continue
    starts.push({ id, inside: false })
    if (before.field(id, 'type') === 'INSTANCE') starts.push({ id, inside: true })
  }
  const loops = new Map<number, Set<string>>()
  for (const [key, group] of loopsFrom(before, starts, (id) => newest(before, id))) {
    const ids = loops.get(group) ?? new Set<string>()
    loops.set(group, ids.add(idIn(key)))
  }
  for (const ids of loops.values()) held.past.loops.add([...ids])
}
