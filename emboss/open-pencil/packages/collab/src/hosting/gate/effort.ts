import * as Y from 'yjs'

import { refuse } from './refusal'

export type Struct = Y.Item | Y.GC | Y.Skip

/**
 * The most an edit may have Yjs do, beyond passing once what the document holds of the keys and
 * texts it changes: in steps of about a microsecond, each one value of a history passed again. It
 * is far past what people changing the same at the same time come to, and little enough that
 * nobody's app, which each does the same with the edit, stands still for more than a moment.
 */
export const MAX_STEPS = 1_000_000

/** What following one item of a list to the next takes of a step, which is mostly noting it. */
export const WALKED = 1 / 16
/** What moving one item of a client's list aside takes of a step, as items go in or out before it. */
const MOVED = 1 / 1000
/** What passing each item once may take, which no edit is refused for. */
const PASSED_ONCE = 1.5
/** The same for removing it, which it can be only once: enough for half the layers of a large board. */
const REMOVED_ONCE = 5

/** What taking one edit takes. */
export interface Effort {
  spent: number
  /** What an edit is not held to: passing or removing what the document held before. */
  free: number
}

/** Counts steps, and refuses an edit that takes too many. */
export function spend(effort: Effort, steps: number): void {
  effort.spent += steps
  if (effort.spent > MAX_STEPS + effort.free) refuse('It changes one thing too many times over')
}

/** Notes an item the document holds that the edit may have to pass. */
export function pass(effort: Effort): void {
  effort.free += PASSED_ONCE
}

/** Counts that `items` of a client's list move aside. */
export const move = (effort: Effort, items: number): void => spend(effort, items * MOVED)

export const sameId = (one: Y.ID | null, other: Y.ID | null) =>
  one === other ||
  (one !== null && other !== null && one.client === other.client && one.clock === other.clock)

/**
 * Counts what closing the gaps takes that `cleared` items leave: Yjs makes one of those that
 * follow each other, from the last of a client's list to the first, and each time what is behind
 * them moves up. `cleared` tells every item that goes, and whether what it is in goes too.
 */
export function countGaps(
  { clients }: Y.Doc['store'],
  cleared: (visit: (item: Y.Item, isInside: boolean) => void) => void,
  effort: Effort
): void {
  let most = 0
  let count = 0
  cleared((item) => {
    count++
    most = Math.max(most, clients.get(item.id.client)?.length ?? 0)
  })
  effort.free += count * REMOVED_ONCE
  // Hardly any edit comes near, which is then not looked at any closer.
  if (count * most * MOVED < MAX_STEPS / 20) return

  const marks = new Map<number, Uint8Array>()
  const [stays, goes, vanishes] = [0, 1, 2]
  cleared(({ id: { client, clock } }, isInside) => {
    const list = clients.get(client)
    if (!list) return
    let marked = marks.get(client)
    if (!marked) marks.set(client, (marked = new Uint8Array(list.length)))
    marked[Y.findIndexSS(list, clock)] = isInside ? vanishes : goes
  })
  for (const [client, marked] of marks) {
    const list = clients.get(client) ?? []
    /** Whether an item and the one before it become one. */
    const joins = (index: number): boolean => {
      const [left, right] = [list[index - 1], list[index]]
      const leftVanishes = left instanceof Y.GC || marked[index - 1] === vanishes
      const rightVanishes = right instanceof Y.GC || marked[index] === vanishes
      if (leftVanishes || rightVanishes) return leftVanishes && rightVanishes
      if (!(left instanceof Y.Item) || !(right instanceof Y.Item)) return false
      if (right.left !== left || !sameId(right.origin, left.lastId)) return false
      const isLeftGone = left.deleted || marked[index - 1] !== stays
      return isLeftGone && (right.deleted || marked[index] !== stays)
    }
    let behind = 0
    for (let index = list.length - 1; index >= 0; index--) {
      let isNew = marked[index] !== stays
      const last = index
      while (index > 0 && joins(index)) {
        index--
        isNew ||= marked[index] !== stays
      }
      if (index < last && isNew) move(effort, behind)
      behind++
    }
  }
}

/** Counts the same for the edit's own items, which Yjs puts in one by one before that. */
export function countOwnGaps(
  structs: readonly Struct[],
  isOver: (item: Y.Item) => boolean,
  effort: Effort
): void {
  const joins = (left: Struct, right: Struct): boolean => {
    if (!(left instanceof Y.Item)) return !(right instanceof Y.Item)
    if (!(right instanceof Y.Item) || !sameId(right.origin, left.lastId)) return false
    return sameId(right.rightOrigin, left.rightOrigin) && isOver(left) === isOver(right)
  }
  let behind = 0
  for (let index = structs.length - 1; index >= 0; index--) {
    const last = index
    while (index > 0 && joins(structs[index - 1], structs[index])) index--
    if (index < last) move(effort, behind)
    behind++
  }
}
