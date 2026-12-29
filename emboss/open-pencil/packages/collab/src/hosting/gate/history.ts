import type * as Y from 'yjs'

import { pass, sameId, spend, WALKED, type Effort } from './effort'

/** What an edit makes of a key: its own value there, none any more, or the one that was there. */
export type Outcome = 'set' | 'cleared' | 'kept'

export interface Ending {
  readonly outcome: Outcome
  /** The edit's item whose value the key holds, where it is `set`. */
  readonly item: Y.Item | null
}

/** A run of items under one key that follow on each other. */
interface Run {
  readonly client: number
  readonly clock: number
  end: number
  readonly origin: Y.ID | null
  readonly own: boolean
  right: Run | null
}

const isIn = (run: Run, id: Y.ID) =>
  run.client === id.client && run.clock <= id.clock && id.clock < run.end

const runOf = (item: Y.Item, own: boolean): Run => ({
  client: item.id.client,
  clock: item.id.clock,
  end: item.id.clock + item.length,
  origin: item.origin,
  own,
  right: null
})

/** Whether each item was set over the one before it, starting from the one the document holds. */
function isPlainSequence(items: readonly Y.Item[], current: Y.Item | null): boolean {
  let before = current
  return items.every((item) => {
    const follows = sameId(item.origin, before?.lastId ?? null)
    before = item
    return follows
  })
}

/**
 * What a key holds once an edit's items are in its history. Yjs keeps the last item of the history
 * of a key and orders those set at the same time by its own rules, which this follows without
 * changing the document.
 */
export function endingOf(
  items: readonly Y.Item[],
  latest: Y.Item | null,
  isGone: (item: Y.Item) => boolean,
  effort: Effort
): Ending {
  const cleared: Ending = { outcome: 'cleared', item: null }
  const result = (item: Y.Item | undefined): Ending =>
    item && !isGone(item) ? { outcome: 'set', item } : cleared
  if (isPlainSequence(items, latest)) return result(items.at(-1))

  let first: Run | null = null
  // What came before everything the items follow on has no say in where they go.
  let sought = heldOrigins(items)
  let length = 0
  for (let item = latest; item && sought.length > 0; item = item.left) {
    pass(effort)
    spend(effort, sought.length * WALKED)
    length++
    const run = runOf(item, false)
    run.right = first
    first = run
    if (sought.some((id) => id && isIn(run, id)))
      sought = sought.filter((id) => !id || !isIn(run, id))
  }
  const ofRun = new Map<Run, Y.Item>()
  let before: Run | null = null
  for (const item of items) {
    const run = runOf(item, true)
    // Most items follow on the one before them, which saves looking for it.
    const near: Run | null = before && item.origin && isIn(before, item.origin) ? before : first
    // One set as if there were nothing yet has Yjs look for the start of the history.
    if (!item.origin) spend(effort, length * WALKED)
    length++
    const left = placeRun(run, first, near, effort)
    before = run
    if (left) {
      run.right = left.right
      left.right = run
    } else {
      run.right = first
      first = run
    }
    ofRun.set(run, item)
  }
  let last = first
  while (last?.right) last = last.right
  return last?.own ? result(ofRun.get(last)) : { outcome: 'kept', item: null }
}

/**
 * What of a key's history the document holds a key's new items follow on, each once: null stands
 * for its start, which is not found in there.
 */
function heldOrigins(items: readonly Y.Item[]): (Y.ID | null)[] {
  const { client, clock } = items[0].id
  const found = new Map<string, Y.ID | null>()
  for (const { origin } of items) {
    if (origin?.client === client && origin.clock >= clock) continue
    found.set(origin ? `${origin.client}:${origin.clock}` : '', origin)
  }
  return [...found.values()]
}

/** Ends a run at `id`, so that something can go in behind it. */
function splitBehind(run: Run, id: Y.ID): Run {
  if (id.clock === run.end - 1) return run
  run.right = { ...run, clock: id.clock + 1, origin: id }
  run.end = id.clock + 1
  return run
}

/** Looks from the last run on, as most follow on the one before them. */
function findIn(runs: readonly Run[], id: Y.ID, effort: Effort): Run | undefined {
  for (let at = runs.length - 1; at >= 0; at--) {
    spend(effort, WALKED)
    if (isIn(runs[at], id)) return runs[at]
  }
  return undefined
}

/** Finds what a new run goes in behind, or null for the start of the history. */
function placeRun(run: Run, first: Run | null, near: Run | null, effort: Effort): Run | null {
  const { origin } = run
  let left: Run | null = null
  if (origin) {
    left = near
    while (left && !isIn(left, origin)) {
      spend(effort, WALKED)
      left = left.right
    }
    if (left) left = splitBehind(left, origin)
  }
  const passed: Run[] = []
  const conflicting = new Set<Run>()
  for (let other = left ? left.right : first; other; other = other.right) {
    spend(effort, 1)
    passed.push(other)
    conflicting.add(other)
    if (sameId(origin, other.origin)) {
      if (other.client >= run.client) break
      left = other
      conflicting.clear()
      continue
    }
    const from = other.origin
    const source = from && findIn(passed, from, effort)
    if (!source) break
    if (conflicting.has(source)) continue
    left = other
    conflicting.clear()
  }
  return left
}
