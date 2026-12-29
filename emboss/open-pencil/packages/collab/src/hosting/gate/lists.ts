import type * as Y from 'yjs'

import { pass, sameId, spend, WALKED, type Effort } from './effort'

/** A run of characters of a text that follow on each other. */
interface Run {
  readonly client: number
  readonly clock: number
  end: number
  readonly origin: Y.ID | null
  readonly rightOrigin: Y.ID | null
  left: Run | null
  right: Run | null
}

const runOf = ({ id, length, origin, rightOrigin }: Y.Item): Run => ({
  client: id.client,
  clock: id.clock,
  end: id.clock + length,
  origin,
  rightOrigin,
  left: null,
  right: null
})

/** Whether an item goes in between two that are beside each other, or at an end. */
function goesBetween({ origin, rightOrigin }: Y.Item, start: Y.Item | null, at: Y.Item | null) {
  if (!origin) return sameId(start?.id ?? null, rightOrigin)
  if (!at) return false
  const isAtEnd = origin.clock === at.id.clock + at.length - 1
  if (!isAtEnd)
    return rightOrigin?.client === origin.client && rightOrigin.clock === origin.clock + 1
  return sameId(at.right?.id ?? null, rightOrigin)
}

/**
 * Counts what finding their places in a text takes Yjs for the items of an edit, by its own rules
 * and without changing the text. `start` is the text's first item, and `find` tells the one of the
 * document an ID is inside.
 */
export function countPlaces(
  items: readonly Y.Item[],
  start: Y.Item | null,
  find: (id: Y.ID) => Y.Item | null,
  effort: Effort
): void {
  if (items.length === 1) {
    const [item] = items
    // Someone typing, which needs no look at the rest of the text.
    if (goesBetween(item, start, item.origin && find(item.origin))) return
  }
  let first: Run | null = null
  const runs = new Map<number, Run[]>()
  const note = (run: Run) => {
    const known = runs.get(run.client)
    if (known) known.push(run)
    else runs.set(run.client, [run])
  }
  let last: Run | null = null
  for (let item = start; item; item = item.right) {
    pass(effort)
    spend(effort, WALKED)
    const run = runOf(item)
    run.left = last
    if (last) last.right = run
    else first = run
    last = run
    note(run)
  }
  for (const known of runs.values()) known.sort((one, other) => one.clock - other.clock)

  const indexOf = (known: readonly Run[], clock: number): number => {
    let low = 0
    let high = known.length - 1
    while (low < high) {
      const middle = (low + high + 1) >>> 1
      if (known[middle].clock <= clock) low = middle
      else high = middle - 1
    }
    return low
  }
  const runAt = ({ client, clock }: Y.ID): Run | null => {
    const known = runs.get(client)
    const run = known?.[indexOf(known, clock)]
    return run && run.clock <= clock && clock < run.end ? run : null
  }
  /** Parts the run an ID is inside, so that something can go in before `clock`. */
  const partBefore = (client: number, clock: number) => {
    const known = runs.get(client)
    if (!known) return
    const index = indexOf(known, clock)
    const run = known.at(index)
    if (!run || clock <= run.clock || clock >= run.end) return
    const rest: Run = {
      ...run,
      clock,
      origin: { client, clock: clock - 1 },
      left: run,
      right: run.right
    }
    if (rest.right) rest.right.left = rest
    run.right = rest
    run.end = clock
    known.splice(index + 1, 0, rest)
  }

  for (const item of items) {
    const { origin, rightOrigin } = item
    if (origin) partBefore(origin.client, origin.clock + 1)
    if (rightOrigin) partBefore(rightOrigin.client, rightOrigin.clock)
    const run = runOf(item)
    const right = rightOrigin && runAt(rightOrigin)
    let left = origin && runAt(origin)
    const next = left ? left.right : first
    if (next !== right) left = findPlace(run, { left, right, first }, runAt, effort)
    run.left = left
    run.right = left ? left.right : first
    if (left) left.right = run
    else first = run
    if (run.right) run.right.left = run
    note(run)
  }
}

/** Finds what a new run goes in behind, or null for the start of the text. */
function findPlace(
  run: Run,
  { left, right, first }: { left: Run | null; right: Run | null; first: Run | null },
  runAt: (id: Y.ID) => Run | null,
  effort: Effort
): Run | null {
  let behind = left
  const passed = new Set<Run>()
  const conflicting = new Set<Run>()
  for (let other = left ? left.right : first; other && other !== right; other = other.right) {
    spend(effort, 1)
    passed.add(other)
    conflicting.add(other)
    if (sameId(run.origin, other.origin)) {
      if (other.client < run.client) {
        behind = other
        conflicting.clear()
      } else if (sameId(run.rightOrigin, other.rightOrigin)) break
      continue
    }
    const source = other.origin && runAt(other.origin)
    if (!source || !passed.has(source)) break
    if (conflicting.has(source)) continue
    behind = other
    conflicting.clear()
  }
  return behind
}
