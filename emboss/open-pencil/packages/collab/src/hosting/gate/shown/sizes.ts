import { isEqual } from 'es-toolkit/predicate'

import { appendAll } from '@open-pencil/std/arrays'

import { byPlacement } from '../edited'
import {
  add,
  addBytes,
  builtBytes,
  lacking,
  larger,
  NOTHING,
  TOO_MUCH,
  type Amount
} from './amount'
import { shownInstead, type Facts } from './facts'
import { createIndex } from './index-of'
import {
  addNested,
  addPlaces,
  addReferences,
  mostReferences,
  type Places,
  type References
} from './references'
import { decidesOf, ENDLESS, isInside, viewOf, type Contents, type Layers } from './view'
import { OUTLINES } from './weight'

/** What a nested copy lacks, which counts only where it is in a slot its instance fills itself. */
interface Loose {
  readonly owner: string
  readonly slots: readonly string[]
  readonly isFilled: boolean
  readonly amount: Amount
}

interface Size {
  /** What is shown in a layer, with what an instance of it has itself. */
  readonly contents: Contents
  /** The part of it that is there. */
  readonly held: Amount
  /** What it should hold itself and does not. */
  readonly missing: Amount
  readonly loose: readonly Loose[]
}

/** What the editor makes, or has to, that the document does not hold. */
export interface Unbuilt {
  readonly layers: number
  /** What it takes, beside what the document's own layers do. */
  readonly bytes: number
}

/** How much more or less is missing for one layer than there was. */
export interface UnbuiltChange {
  readonly id: string
  readonly bytes: number
  /** Whether the layer is no longer there. */
  readonly isGone: boolean
  /**
   * What it is for: layers and values that are missing, or the characters of a text that the
   * host's app writes, which count for as long as they are there.
   */
  readonly kind: 'missing' | 'text'
}

const NO_LOOSE: readonly Loose[] = []
const ALL_BUILT: Unbuilt = { layers: 0, bytes: 0 }

/** The components a layer shows, or may. */
function* shownBy({ shows, changed }: Facts): Iterable<string> {
  if (shows !== null) yield shows
  yield* shownInstead(changed)
}

/** Sizes of layers, of which a change drops only those it may have changed. */
export function createSizes() {
  const facts = new Map<string, Facts>()
  const sizes = new Map<string, Size>()
  /** The layers that were ever placed under each one, and the instances that show it. */
  const placed = createIndex()
  const users = createIndex()
  /** The nested instances among an instance's copies. */
  const nested = createIndex()
  /** The texts that name an outline nobody has sent. */
  const waiting = createIndex()
  /** The layers with a text that a variable gives, by variable. */
  const bound = createIndex()
  /** Layers to look at again, and what is missing in each of the others. */
  const changed = new Set<string>()
  const missing = new Map<string, Unbuilt>()
  /** What the host's app writes of the characters each text has. */
  const written = new Map<string, number>()
  let total = ALL_BUILT
  /** Layers for which either changed since it was last told, and what was told then. */
  const untold = new Set<string>()
  const told = { missing: new Map<string, number>(), text: new Map<string, number>() }

  /** Where a layer is: the newest of its parents that is there. */
  function parentOf(id: string): string | undefined {
    let newest: [string, number] | undefined
    for (const entry of facts.get(id)?.parents ?? []) {
      if (entry[0] === id || !facts.has(entry[0])) continue
      if (!newest || byPlacement(entry, newest) < 0) newest = entry
    }
    return newest?.[0]
  }

  function* childrenOf(id: string): Iterable<string> {
    for (const child of placed.of(id)) if (parentOf(child) === id) yield child
  }

  /** Layers being looked at, each for the one before, and whether to be put in another's place. */
  const path = new Map<string, boolean>()
  /** Those that turned out to be needed for the last of them. */
  const wanted = new Set<string>()

  /**
   * What is in a layer. One that is being looked at already is in itself: that is refused
   * elsewhere and counts for nothing here, unless something was put in a place to get there.
   */
  function contentsOf(id: string): Contents | undefined {
    const found = sizes.get(id)
    if (found || !path.has(id)) return found?.contents
    const steps = Array.from(path)
    const since = steps.findIndex(([step]) => step === id)
    return steps.slice(since + 1).some(([, isSwapped]) => isSwapped) ? ENDLESS : undefined
  }

  const layers: Layers = {
    facts: (id) => facts.get(id),
    contents: contentsOf,
    swapped(component) {
      const found = sizes.get(component)
      if (found) return found.contents
      if (path.has(component)) return ENDLESS
      wanted.add(component)
      return undefined
    },
    parentOf,
    defines(id, property) {
      const main = layers.mainOf(id)
      const set = main === null ? undefined : parentOf(main)
      return [main, set].some((one) => one != null && facts.get(one)?.defines.includes(property))
    },
    mainOf(id) {
      const passed = new Set<string>()
      let at: string | null = id
      while (at !== null && !passed.has(at)) {
        const found = facts.get(at)
        if (!found) return null
        if (!found.isInstance) return at
        passed.add(at)
        at = found.shows
      }
      return null
    }
  }

  /** The instance a layer is one of the copies in, and which so answers for what it lacks. */
  const copyIn = ({ owner }: Facts, id: string): string | null =>
    owner !== null && facts.get(owner)?.isInstance && isInside(layers, id, owner) ? owner : null

  /** Adds up what is in a layer, from the sizes of all that decides it. */
  function measure(id: string, own: Facts): Size {
    let held: Amount = own.root > 0 ? { layers: 0, bytes: own.root } : NOTHING
    let shown = held
    let references: Map<string, Places> | null = null
    const loose: Loose[] = []
    for (const child of childrenOf(id)) {
      const [size, its] = [sizes.get(child), facts.get(child)]
      if (!size && contentsOf(child) === ENDLESS) shown = TOO_MUCH
      if (!size || !its) continue
      const itself = { layers: 1, bytes: its.weight - its.root }
      held = add(add(held, itself), size.held)
      shown = add(add(shown, itself), size.contents.amount)
      appendAll(loose, size.loose)
      if (!size.contents.references && its.references.length === 0) continue
      references ??= new Map()
      if (its.isInstance)
        addNested(references, size.contents.references, decidesOf(layers, child, its))
      else addReferences(references, size.contents.references)
      for (const key of its.references) {
        const amount = its.isInstance
          ? size.contents.amount
          : { layers: 0, bytes: its.fields.get('text') ?? 0 }
        addPlaces(references, key, { count: 1, amount })
      }
    }
    if (own.isInstance) return measureInstance(id, own, { held, shown, references, loose })
    const inSlots =
      own.slots.length === 0
        ? loose
        : loose.map((one) => ({ ...one, slots: [...one.slots, ...own.slots] }))
    return {
      contents: { amount: shown, references },
      held,
      missing: NOTHING,
      loose: inSlots.length > 0 ? inSlots : NO_LOOSE
    }
  }

  function measureInstance(
    id: string,
    own: Facts,
    found: { held: Amount; shown: Amount; references: References | null; loose: Loose[] }
  ): Size {
    const { held, shown } = found
    const view = viewOf(layers, id, own)
    const lacks = lacking(view.amount, held)
    let mine = NOTHING
    const loose: Loose[] = []
    for (const one of found.loose) {
      const isFilled = one.isFilled || one.slots.some((slot) => own.assigns.includes(slot))
      if (one.owner !== id) loose.push({ ...one, isFilled })
      else if (isFilled) mine = add(mine, one.amount)
    }
    const owner = copyIn(own, id)
    if (owner === null) mine = add(mine, lacks)
    else if (lacks !== NOTHING) loose.push({ owner, slots: [], isFilled: false, amount: lacks })
    return {
      contents: {
        amount: larger(shown, view.amount),
        references: mostReferences(found.references, view.references)
      },
      held,
      missing: mine,
      loose: loose.length > 0 ? loose : NO_LOOSE
    }
  }

  /** Finds the size of a layer; without calling itself, as layers may be many levels deep. */
  function size(start: string) {
    const open = [start]
    /** Components to look at because something puts them in the place of another. */
    const swapped = new Set<string>()
    for (let id = open.at(-1); id !== undefined; id = open.at(-1)) {
      const own = facts.get(id)
      if (!own || sizes.has(id)) {
        open.pop()
        continue
      }
      if (path.has(id)) {
        wanted.clear()
        const measured = measure(id, own)
        if (wanted.size > 0) {
          appendAll(open, wanted)
          for (const component of wanted) swapped.add(component)
        } else {
          sizes.set(id, measured)
          path.delete(id)
          open.pop()
        }
        continue
      }
      path.set(id, swapped.delete(id))
      const need = (other: string) => {
        if (!sizes.has(other) && !path.has(other)) open.push(other)
      }
      for (const child of childrenOf(id)) need(child)
      const main = own.shows === null ? null : layers.mainOf(own.shows)
      if (main !== null) need(main)
    }
  }

  /**
   * Drops the sizes a layer had a part in. One without a size had no part in any other's, but for
   * an instance that others show, which leads on to what it shows itself.
   */
  function drop(start: string) {
    const open = [start]
    const passed = new Set<string>()
    for (let id = open.pop(); id !== undefined; id = open.pop()) {
      const own = facts.get(id)
      if (own?.isInstance) changed.add(id)
      if (!sizes.delete(id) && id !== start) {
        if (!own?.isInstance || passed.has(id)) continue
        passed.add(id)
      }
      if (own) appendAll(open, own.parents.keys())
      appendAll(open, users.of(id))
    }
  }

  /** Whether a layer is in an instance, where what is in it may be that one's copies. */
  function isInInstance(id: string): boolean {
    const passed = new Set<string>()
    for (let at = parentOf(id); at !== undefined && !passed.has(at); at = parentOf(at)) {
      if (facts.get(at)?.isInstance) return true
      passed.add(at)
    }
    return false
  }

  /** Drops what is in a layer that goes elsewhere. */
  function dropInside(start: string) {
    const passed = new Set([start])
    for (const id of passed) {
      for (const child of placed.of(id)) {
        if (passed.has(child)) continue
        passed.add(child)
        if (facts.get(child)?.isInstance) drop(child)
      }
    }
  }

  function put(id: string, before: Facts | undefined, next: Facts | undefined) {
    if (before) {
      for (const parent of before.parents.keys()) placed.remove(parent, id)
      for (const other of shownBy(before)) users.remove(other, id)
      for (const outline of before.unknown) waiting.remove(outline, id)
      for (const variable of before.binds) bound.remove(variable, id)
      if (before.owner !== null && before.isInstance) nested.remove(before.owner, id)
    }
    if (next) facts.set(id, next)
    else facts.delete(id)
    if (!next) return
    for (const parent of next.parents.keys()) placed.add(parent, id)
    for (const other of shownBy(next)) users.add(other, id)
    for (const outline of next.unknown) waiting.add(outline, id)
    for (const variable of next.binds) bound.add(variable, id)
    if (next.owner !== null && next.isInstance) nested.add(next.owner, id)
  }

  function unbuiltFor(id: string): Unbuilt {
    const own = facts.get(id)
    if (!own) return ALL_BUILT
    if (own.isInstance) size(id)
    const lacks = (own.isInstance && sizes.get(id)?.missing) || NOTHING
    // The document holds an outline once, and the editor has it again for every letter.
    const all = addBytes(lacks, own.fields.get(OUTLINES) ?? 0)
    return all === NOTHING ? ALL_BUILT : { layers: all.layers, bytes: builtBytes(all) }
  }

  function count(): Unbuilt {
    for (const id of changed) {
      const [before, now] = [missing.get(id) ?? ALL_BUILT, unbuiltFor(id)]
      const [wrote, writes] = [written.get(id) ?? 0, facts.get(id)?.written ?? 0]
      if (before.bytes === now.bytes && before.layers === now.layers && wrote === writes) continue
      total = {
        layers: total.layers + now.layers - before.layers,
        bytes: total.bytes + now.bytes - before.bytes + writes - wrote
      }
      if (now.bytes > 0) missing.set(id, now)
      else missing.delete(id)
      if (writes > 0) written.set(id, writes)
      else written.delete(id)
      untold.add(id)
    }
    changed.clear()
    return total
  }

  return {
    get: (id: string) => facts.get(id),
    waitingFor: (outline: string) => waiting.of(outline),
    boundTo: (variable: string) => bound.of(variable),
    set(id: string, next: Facts | undefined) {
      const before = facts.get(id)
      if (isEqual(before, next)) return
      const isMeasured = sizes.size > 0
      if (!isMeasured) {
        put(id, before, next)
        changed.add(id)
        return
      }
      const from = parentOf(id)
      const wasInInstance = isInInstance(id)
      drop(id)
      put(id, before, next)
      changed.add(id)
      drop(id)
      // What was placed under it before is in another place when it comes or goes.
      if (!before || !next) for (const child of placed.of(id)) drop(child)
      // Its instances, and those of the components in it if it is a set, answer for other ones.
      if (!isEqual(before?.defines, next?.defines)) for (const child of placed.of(id)) drop(child)
      const moves = !before || !next || parentOf(id) !== from
      if (moves && (wasInInstance || isInInstance(id))) dropInside(id)
      if (before?.isInstance !== next?.isInstance) for (const copy of nested.of(id)) drop(copy)
    },
    /** All that is missing now. */
    count,
    /** What changed of it since this was last asked. */
    news(): UnbuiltChange[] {
      count()
      const news: UnbuiltChange[] = []
      for (const id of untold) {
        const isGone = !facts.has(id)
        const amounts = { missing: missing.get(id)?.bytes ?? 0, text: written.get(id) ?? 0 }
        for (const kind of ['missing', 'text'] as const) {
          const [before, now] = [told[kind].get(id) ?? 0, amounts[kind]]
          if (now > 0) told[kind].set(id, now)
          else told[kind].delete(id)
          if (now !== before) news.push({ id, bytes: now - before, isGone, kind })
        }
      }
      untold.clear()
      return news
    }
  }
}
