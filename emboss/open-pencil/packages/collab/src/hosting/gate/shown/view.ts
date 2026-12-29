import { instanceLayerId, instanceScope } from '@open-pencil/scene-graph/instances'

import { add, addBytes, larger, NOTHING, TOO_MUCH, type Amount } from './amount'
import type { Changed, Facts } from './facts'
import { addNested, addPlaces, propertyOf, type Places, type References } from './references'
import { isOnRoot, keptWith, weigh } from './weight'

/** What is in a layer, with what an instance of it has itself. */
export interface Contents {
  readonly amount: Amount
  readonly references: References | null
}

/** What views are made from: the layers of a document, and what is in each. */
export interface Layers {
  facts(id: string): Facts | undefined
  contents(id: string): Contents | undefined
  /**
   * The same for a component put in the place of another, which may not have been looked at before:
   * then this is nothing yet, and the view is made anew once it has.
   */
  swapped(component: string): Contents | undefined
  parentOf(id: string): string | undefined
  /** Whether an instance of a component answers for a property: the component or its set has it. */
  defines(component: string, property: string): boolean
  /** The component a layer stands for: itself, or the one an instance shows. */
  mainOf(id: string): string | null
}

/** Instances in instances go a few levels deep; one that goes further is too much to follow. */
const MOST_LEVELS = 50
/** A component has a few properties; more than this at once would only be there to take time. */
const MOST_PROPERTIES = 500

const NO_CONTENTS: Contents = { amount: NOTHING, references: null }
export const ENDLESS: Contents = { amount: TOO_MUCH, references: null }

/**
 * Finds what an instance shows, copies it lacks included: what is in its component, with what it
 * changes in there. Where it cannot be told what a change replaces, the change counts in full, so
 * the answer may be more than is shown and never much less.
 */
export function viewOf(layers: Layers, instance: string, facts: Facts): Contents {
  const main = facts.shows === null ? null : layers.mainOf(facts.shows)
  if (main === null) return NO_CONTENTS
  const { changed } = facts
  if (!changed) return layers.contents(main) ?? NO_CONTENTS
  const { owner, prefix } = instanceScope({ id: instance })

  /** Whether the instance has its own layer for a path, which then keeps what it overrides. */
  const isHeld = (path: readonly string[]) =>
    path.length === 0 || isInside(layers, instanceLayerId(owner, [...prefix, ...path]), instance)

  const contentsOf = (component: string): Contents | undefined => {
    const shown = layers.mainOf(component)
    return shown === null ? undefined : layers.swapped(shown)
  }
  /** The same where an instance shows it, whose places look no further for its own properties. */
  const shownAs = (component: string): Contents | undefined => {
    const contents = contentsOf(component)
    if (!contents?.references) return contents
    const references = new Map<string, Places>()
    addNested(references, contents.references, (property) => layers.defines(component, property))
    return { amount: contents.amount, references }
  }

  /** Whether a step could lead to a layer that a container lacks. */
  function mayShow(container: string, step: string): boolean {
    if (!layers.facts(step)) return true
    const component = layers.mainOf(container)
    return component !== null && component !== container && isInside(layers, step, component)
  }

  /** Adds what the values take that an instance gives fields of a layer, for those it had. */
  function withValues(
    amount: Amount,
    { values }: Changed,
    source: Facts | undefined,
    path: readonly string[]
  ): Amount {
    if (values.size === 0) return amount
    const isRoot = path.length === 0
    const held = isHeld(path)
    const takes = (field: string) =>
      !isRoot || isOnRoot(field) ? (source?.fields.get(field) ?? 0) : 0
    let bytes = 0
    for (const [field, value] of values) {
      if (isRoot && !isOnRoot(field)) continue
      bytes += value
      if (!held) continue
      bytes -= takes(field)
      // The letters of a text on a path are drawn anew for each copy.
      if (field === 'text' && source?.fields.has('textPathData')) continue
      for (const other of keptWith(field)) if (!values.has(other)) bytes -= takes(other)
    }
    return addBytes(amount, bytes)
  }

  /** All that a change could show at a place where nothing is known of what is there. */
  function addUnknown(amount: Amount, start: Changed, loose: Changed[]): Amount {
    let sum = amount
    const waiting = [start]
    for (let at = waiting.pop(); at; at = waiting.pop()) {
      const swapped = at.swap === null ? undefined : contentsOf(at.swap)
      if (swapped) sum = add(sum, swapped.amount)
      for (const value of at.values.values()) sum = addBytes(sum, value)
      if (at.assigned.size > 0) loose.push(at)
      for (const next of at.inside.values()) waiting.push(next)
    }
    return sum
  }

  /** What is shown in a component or, where `step` says so, in an instance within one. */
  function view(
    container: string,
    changes: Changed,
    path: readonly string[],
    steps: readonly string[]
  ): Contents {
    const start = layers.contents(container)
    if (!start) return NO_CONTENTS
    if (path.length > MOST_LEVELS) return ENDLESS
    let { amount } = start
    const references = new Map(start.references)
    const loose: Changed[] = []
    const places = new Map<string, readonly [step: string, next: Changed]>()
    for (const [step, next] of changes.inside) {
      const own = steps.length === 0 ? step : instanceLayerId(steps[0], [...steps.slice(1), step])
      const source = layers.facts(own) ? own : step
      if (layers.facts(source) && isInside(layers, source, container))
        places.set(source, [step, next])
      // What is somewhere else is not shown here, as after another component was put in.
      else if (mayShow(container, step) || isHeld([...path, step]))
        amount = addUnknown(amount, next, loose)
    }
    for (const [source, [step, next]] of places) {
      const facts = layers.facts(source)
      if (!facts) continue
      const at = [...path, step]
      if (next.values.has('text')) dropText(references, facts)
      if (!facts.isInstance) {
        amount = withValues(amount, next, facts, at)
        continue
      }
      const before = layers.contents(source) ?? NO_CONTENTS
      const others = componentsGiven(facts, next, changes)
      const own = steps.length === 0 || source === step ? [source] : [...steps, step]
      const after =
        others.size > 0
          ? viewSwapped(others, next, facts, { at, references })
          : viewNested(source, next, facts, { at, references, own })
      amount = add(amount, after)
      // What is in another place that changes is taken off with that one.
      if (isInsideAny(layers, source, container, places)) continue
      amount = add(amount, before.amount, -1)
      replaceNested(references, source, facts, {
        before,
        after: others.size === 0 ? after : null
      })
    }
    return withAssigned({ amount, references }, changes, loose)
  }

  /** The components a nested instance may be given in `changes` in place of its own. */
  function componentsGiven(facts: Facts, next: Changed, changes: Changed): ReadonlySet<string> {
    const assigned = facts.references.flatMap((key) => valuesOf(changes, key))
    const swap = next.swap === null ? [] : [next.swap]
    return new Set([...swap, ...assigned].flatMap((component) => layers.mainOf(component) ?? []))
  }

  interface Within {
    /** The steps to the nested instance. */
    readonly at: readonly string[]
    /** The places of what it is in, which those within it are added to. */
    readonly references: Map<string, Places>
  }

  /** What a nested instance shows that is given another component, or one of several. */
  function viewSwapped(
    others: ReadonlySet<string>,
    next: Changed,
    facts: Facts,
    { at, references }: Within
  ): Amount {
    let most: Amount | undefined
    for (const component of others) {
      // One that comes back to what is being looked at has no end.
      const isEndless = layers.swapped(component) === ENDLESS
      const seen = isEndless ? ENDLESS : view(component, next, at, [])
      const values = withValues(seen.amount, next, layers.facts(component), at)
      most = most ? larger(most, values) : values
      addNested(references, seen.references, decidedBy(layers, component, facts, next))
    }
    return most ?? NOTHING
  }

  /** What a nested instance shows that keeps its component. */
  function viewNested(
    source: string,
    next: Changed,
    facts: Facts,
    { at, references, own }: Within & { readonly own: readonly string[] }
  ): Amount {
    const seen = view(source, next, at, scopeOf(own))
    addNested(references, seen.references, decidedBy(layers, source, facts, next))
    return withValues(seen.amount, next, facts, at)
  }

  /** Takes off the places a nested instance had, itself one of those that decide what it shows. */
  function replaceNested(
    references: Map<string, Places>,
    source: string,
    facts: Facts,
    { before, after }: { before: Contents; after: Amount | null }
  ) {
    addNested(references, before.references, decidesOf(layers, source, facts), -1)
    for (const key of facts.references) {
      addPlaces(references, key, { count: 1, amount: before.amount }, -1)
      if (after) addPlaces(references, key, { count: 1, amount: after })
    }
  }

  /** Has the places in a view show what an instance assigns the properties they leave it to. */
  function withAssigned(
    { amount: start, references: found }: Contents,
    changes: Changed,
    loose: readonly Changed[]
  ): Contents {
    if (changes.assigned.size === 0 && loose.length === 0)
      return { amount: start, references: found }
    let amount = start
    const references = new Map(found)
    const order = inOrder(changes.assigned, references, shownAs)
    if (!order) return ENDLESS
    for (const { key, contents } of order) {
      const places = references.get(key)
      if (!places || places.count + places.nested === 0) continue
      const all = places.count + places.nested
      amount = add(add(amount, contents.amount, all), places.amount, -1)
      references.set(key, { ...places, amount: add(NOTHING, contents.amount, places.count) })
      addNested(references, contents.references, () => false, all)
    }
    // Which of the places these are for cannot be told, so they count for all.
    for (const { assigned } of loose) {
      for (const { key, contents } of inOrder(assigned, references, shownAs) ?? []) {
        const { count, nested } = references.get(key) ?? { count: 0, nested: 0 }
        amount = add(amount, contents.amount, count + nested)
      }
    }
    return { amount, references }
  }

  const shown = view(main, changed, [], [])
  return { ...shown, amount: withValues(shown.amount, changed, layers.facts(main), []) }
}

/** The steps by which copies in an instance go on from its own ID. */
function scopeOf(steps: readonly string[]): readonly string[] {
  if (steps.length > 1) return steps
  const { owner, prefix } = instanceScope({ id: steps[0] })
  return [owner, ...prefix]
}

/** Tells for which properties what is in an instance looks no further than to that one. */
export const decidesOf =
  (layers: Layers, instance: string, { assigns }: Facts) =>
  (property: string): boolean =>
    assigns.includes(property) || layers.defines(instance, property)

/** The same for an instance that is changed where it is shown. */
const decidedBy =
  (layers: Layers, shows: string, { assigns }: Facts, { assigned }: Changed) =>
  (property: string): boolean =>
    assigns.includes(property) || assigned.has(property) || layers.defines(shows, property)

/**
 * Takes the text off that a layer's places had, where an instance gives the layer another. Its
 * places stay: whether that text or the one a property is given counts depends on what is there.
 */
function dropText(references: Map<string, Places>, facts: Facts) {
  const amount = { layers: 0, bytes: facts.fields.get('text') ?? 0 }
  for (const key of facts.references)
    if (key.startsWith('text:')) addPlaces(references, key, { amount }, -1)
}

const valuesOf = ({ assigned }: Changed, key: string): readonly string[] =>
  key.startsWith('swap:') ? (assigned.get(propertyOf(key)) ?? []) : []

/** Whether a layer is somewhere in another. */
export function isInside(layers: Pick<Layers, 'parentOf'>, id: string, container: string): boolean {
  const passed = new Set<string>()
  for (let at = layers.parentOf(id); at !== undefined; at = layers.parentOf(at)) {
    if (at === container) return true
    if (passed.has(at)) return false
    passed.add(at)
  }
  return false
}

/** Whether a layer is in one of `others`, itself in a container. */
function isInsideAny(
  layers: Layers,
  id: string,
  container: string,
  others: ReadonlyMap<string, unknown>
): boolean {
  if (others.size < 2) return false
  for (let at = layers.parentOf(id); at !== undefined && at !== container; at = layers.parentOf(at))
    if (others.has(at)) return true
  return false
}

interface Assigned {
  readonly key: string
  readonly contents: Contents
}

/**
 * What the properties are given that places are left to, each before those that what it is given
 * leaves something to; null if that goes round in circles. The others show nothing.
 */
function inOrder(
  assigned: Changed['assigned'],
  places: References,
  shownAs: (component: string) => Contents | undefined
): Assigned[] | null {
  /** What takes the places a key stands for, or null where nothing does. */
  const givenFor = (key: string): Contents | null => {
    const values = assigned.get(propertyOf(key))
    if (!values) return null
    if (!key.startsWith('swap:'))
      return {
        amount: {
          layers: 0,
          bytes: values.reduce((most, value) => Math.max(most, weigh(value)), 0)
        },
        references: null
      }
    const all = values.flatMap((value) => shownAs(value) ?? [])
    if (all.length === 0) return null
    return {
      amount: all.reduce((most, { amount }) => larger(most, amount), NOTHING),
      references: all.findLast(({ references }) => references)?.references ?? null
    }
  }
  const order: Assigned[] = []
  const state = new Map<string, 'open' | 'done'>()
  const visit = (key: string): boolean => {
    const known = state.get(key)
    if (known) return known === 'done'
    if (state.size > MOST_PROPERTIES) return false
    const contents = givenFor(key)
    if (!contents) return true
    state.set(key, 'open')
    for (const next of contents.references?.keys() ?? []) if (!visit(next)) return false
    state.set(key, 'done')
    order.push({ key, contents })
    return true
  }
  for (const [key, { count, nested }] of places) if (count + nested > 0 && !visit(key)) return null
  return order.reverse()
}
