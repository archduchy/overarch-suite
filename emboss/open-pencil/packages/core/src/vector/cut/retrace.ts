import type { LoopStep } from '#core/vector/regions/polygon'

import { otherSide, type Chord, type CutCrossing } from './chords'
import type { Side } from './crossings'

/** What a loop passes, in order: the parts of its segments and the crossings it is cut at. */
export type LoopItem = { part: number } | { crossing: CutCrossing; onto: Side }

/** The segments added along a chord, one for the piece on each side of the line. */
export interface ChordEdges {
  chord: Chord
  edges: Record<Side, number>
}

interface Chain {
  parts: number[]
  /** Where the chain ends and on which side; the next piece of its loop starts across a chord. */
  end: { crossing: CutCrossing; side: Side }
}

const key = (crossing: CutCrossing, side: Side) => `${crossing.id}:${side}`

/** A loop's parts and cuts in the order the loop runs, given each segment's own. */
export function loopItems(
  steps: readonly LoopStep[],
  itemsOf: (segment: number) => LoopItem[]
): LoopItem[] {
  return steps.flatMap(({ index, forward }) => {
    const items = itemsOf(index)
    if (forward) return items
    return items
      .toReversed()
      .map((item) => ('part' in item ? item : { ...item, onto: otherSide(item.onto) }))
  })
}

/**
 * Joins a region's cut loops back into closed ones: each run of segments that arrives at the line
 * goes along its chord and on with the run that leaves the line at the chord's other end, so every
 * new loop stays on one side of it.
 */
export function retraceLoops(
  loops: readonly LoopItem[][],
  chords: readonly ChordEdges[]
): number[][] {
  const closed: number[][] = []
  const chains = new Map<string, Chain>()
  for (const items of loops) {
    const first = items.findIndex((item) => 'crossing' in item)
    if (first === -1) {
      closed.push(items.flatMap((item) => ('part' in item ? [item.part] : [])))
      continue
    }
    let start = ''
    let parts: number[] = []
    // Once round from the first cut, and back to it to end the last run.
    for (const item of [...items.slice(first), ...items.slice(0, first), items[first]]) {
      if ('part' in item) {
        parts.push(item.part)
        continue
      }
      const { crossing, onto } = item
      if (start) chains.set(start, { parts, end: { crossing, side: otherSide(onto) } })
      start = key(crossing, onto)
      parts = []
    }
  }

  const across = new Map<string, { edge: number; to: string }>()
  for (const {
    chord: [from, to],
    edges
  } of chords) {
    for (const side of ['left', 'right'] as const) {
      across.set(key(from, side), { edge: edges[side], to: key(to, side) })
      across.set(key(to, side), { edge: edges[side], to: key(from, side) })
    }
  }

  for (const start of chains.keys()) {
    const loop: number[] = []
    let at = start
    for (let chain = chains.get(at); chain; chain = chains.get(at)) {
      chains.delete(at)
      for (const part of chain.parts) loop.push(part)
      const over = across.get(key(chain.end.crossing, chain.end.side))
      if (!over) break
      loop.push(over.edge)
      at = over.to
    }
    if (loop.length > 0) closed.push(loop)
  }
  return closed
}
