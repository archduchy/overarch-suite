import type { Person } from './knowledge'
import { createRecent, fingerprint, shortName } from './recent'

/** What a layer was before guests changed it, for the ones who may change it back. */
export interface PastLayer {
  readonly types: Set<unknown>
  /** Whether the guest who changed it first had made it as well. */
  readonly isOwn: boolean
  /**
   * Who changed or removed it when it was of a type they had not heard of, and how many changes
   * of its type there were then: until someone else changes it again, they may put back any.
   */
  readonly unaware: Map<Person, number>
}

type Misfit = [mode: string, type: unknown, value: unknown]

/** How many older values are remembered of one layer, and of everything together. */
const MOST = {
  sources: { each: 16, all: 100_000 },
  shown: { each: 32, all: 100_000 },
  misfits: { each: 256, all: 100_000 },
  /** How many layers the loops hold together, one that is in several counting for each. */
  inLoops: 200_000
} as const

/** Layers that led round to themselves together, in groups that may share some. */
function createLoopGroups() {
  const groups = new Map<number, readonly string[]>()
  const groupsOf = new Map<string, Set<number>>()
  let made = 0
  let size = 0
  function holds(ids: readonly string[]): boolean {
    const [first = '', ...rest] = ids
    for (const group of groupsOf.get(first) ?? [])
      if (rest.every((id) => groupsOf.get(id)?.has(group))) return true
    return false
  }
  function forget(group: number, ids: readonly string[]) {
    groups.delete(group)
    size -= ids.length
    for (const id of ids) {
      const found = groupsOf.get(id)
      found?.delete(group)
      if (found?.size === 0) groupsOf.delete(id)
    }
  }
  return {
    /** Whether all of these were in one loop. */
    holds,
    add(ids: readonly string[]) {
      if (ids.length === 0 || holds(ids)) return
      const group = ++made
      groups.set(group, ids)
      size += ids.length
      for (const id of ids) {
        const found = groupsOf.get(id)
        if (found) found.add(group)
        else groupsOf.set(id, new Set([group]))
      }
      for (const [oldest, others] of groups) {
        if (size <= MOST.inLoops || oldest === group) return
        forget(oldest, others)
      }
    }
  }
}

/**
 * What a document held before guests changed it. An undo puts back what was there, and what the
 * document held already never gets a guest refused, however wrong it is. None of this counts for
 * the room a guest has on the board, so there is an end to all of it, and to how large each is.
 */
export function createPast() {
  const layers = new Map<string, PastLayer>()
  const sources = createRecent(MOST.sources)
  const shown = createRecent(MOST.shown)
  const misfits = createRecent(MOST.misfits)
  const shownName = (componentId: unknown) =>
    typeof componentId === 'string' ? `= ${shortName(componentId)}` : 'none'
  return {
    layers,
    layer(id: string, isOwn: () => boolean): PastLayer {
      let found = layers.get(id)
      if (!found) {
        found = { types: new Set(), isOwn: isOwn(), unaware: new Map() }
        layers.set(id, found)
      }
      return found
    },
    /** Layers that were in themselves, or instances that showed each other in a ring. */
    loops: createLoopGroups(),
    /** The pages guests took away, and who did. */
    pagesTakenBy: new Map<string, Person>(),
    /** Whether a layer kept `source` of its file, in its own field or in one of its overrides. */
    hadSource: (id: string, source: unknown): boolean =>
      sources.holdsAny(id) && sources.has(id, fingerprint(source)),
    addSource: (id: string, source: unknown) => sources.add(id, fingerprint(source)),
    /** Whether an instance showed a component; undefined stands for one that named nothing. */
    hasShown: (id: string, componentId: unknown): boolean => shown.has(id, shownName(componentId)),
    addShown: (id: string, componentId: unknown) => shown.add(id, shownName(componentId)),
    /** Whether a variable had a value in a mode that was of another type than the variable. */
    wasMisfit: (id: string, ...misfit: Misfit): boolean =>
      misfits.holdsAny(id) && misfits.has(id, fingerprint(misfit)),
    addMisfit: (id: string, ...misfit: Misfit) => misfits.add(id, fingerprint(misfit))
  }
}

export type Past = ReturnType<typeof createPast>
