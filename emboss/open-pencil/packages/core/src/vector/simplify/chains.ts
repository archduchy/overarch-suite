import type { VectorNetwork } from '@open-pencil/scene-graph'

/** A stretch of path between two ends or branches: its segments, in walking order. */
export interface Chain {
  segments: { index: number; forward: boolean }[]
  /** The vertices it passes, one more than its segments; a loop's first is also its last. */
  vertices: number[]
}

/** Splits a network where it ends or branches, and each loop on its own at its first vertex. */
export function networkChains(network: VectorNetwork): Chain[] {
  const at = new Map<number, number[]>()
  for (const [index, { start, end }] of network.segments.entries()) {
    for (const vertex of [start, end]) {
      const joined = at.get(vertex) ?? []
      joined.push(index)
      at.set(vertex, joined)
    }
  }
  const taken = new Set<number>()
  const isStop = (vertex: number) => at.get(vertex)?.length !== 2

  const walk = (from: number, first: number): Chain => {
    const chain: Chain = { segments: [], vertices: [from] }
    let vertex = from
    let next: number | undefined = first
    while (next !== undefined) {
      taken.add(next)
      const segment = network.segments[next]
      const forward: boolean = segment.start === vertex
      chain.segments.push({ index: next, forward })
      vertex = forward ? segment.end : segment.start
      chain.vertices.push(vertex)
      if (isStop(vertex)) break
      next = at.get(vertex)?.find((index) => !taken.has(index))
    }
    return chain
  }

  const chains: Chain[] = []
  const walkFrom = (vertex: number) => {
    for (const index of at.get(vertex) ?? []) {
      if (!taken.has(index)) chains.push(walk(vertex, index))
    }
  }
  for (const vertex of at.keys()) if (isStop(vertex)) walkFrom(vertex)
  for (const vertex of at.keys()) walkFrom(vertex)
  return chains
}

/**
 * A region's loop after each chain's segments became others: `made[c]` are the new segments of
 * chain `c`, first to last. Chains are kept whole, so a loop runs over all of one or none.
 */
export function remapLoop(
  loop: readonly number[],
  chains: readonly Chain[],
  made: readonly (readonly number[])[]
): number[] {
  const place = new Map<number, { chain: number; position: number }>()
  for (const [chain, { segments }] of chains.entries()) {
    for (const [position, { index }] of segments.entries()) place.set(index, { chain, position })
  }
  const steps = loop.flatMap((index) => place.get(index) ?? [])
  if (steps.length === 0) return []
  const turn = steps.findIndex(
    ({ chain }, index) => chain !== steps[(index + steps.length - 1) % steps.length].chain
  )
  const ordered = turn > 0 ? [...steps.slice(turn), ...steps.slice(0, turn)] : steps
  const result: number[] = []
  let previous = -1
  for (const [index, { chain, position }] of ordered.entries()) {
    if (chain === previous) continue
    previous = chain
    const following = ordered.at(index + 1)
    const length = chains[chain].segments.length
    const forward =
      turn === -1
        ? following === undefined || following.position === (position + 1) % length
        : position === 0
    for (const segment of forward ? made[chain] : made[chain].toReversed()) result.push(segment)
  }
  return result
}
