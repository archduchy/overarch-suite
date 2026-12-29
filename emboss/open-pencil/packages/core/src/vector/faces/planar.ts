import type { VectorNetwork, VectorSegment, VectorVertex } from '@open-pencil/scene-graph'
import { copyVectorRegion } from '@open-pencil/scene-graph/copy'
import type { Vector } from '@open-pencil/scene-graph/primitives'

import { loopSteps } from '#core/vector/regions/polygon'
import { divideSegments, type SegmentSplit } from '#core/vector/split'

import { networkMeetings } from './intersections'

/** How close two points count as one, as a share of the path's size. */
const MERGE = 1e-5

/** A network whose segments only meet at its vertices, and where that divided the original. */
export interface PlanarNetwork {
  vertices: Vector[]
  segments: VectorSegment[]
  /** For each segment, the one of the original network it is part of. */
  source: number[]
  /** For each original segment, where it is divided. */
  splits: Map<number, SegmentSplit[]>
  /** Points added where segments crossed; the rest are the original network's. */
  firstAdded: number
}

export function networkSize({ vertices, segments }: Pick<VectorNetwork, 'vertices' | 'segments'>) {
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  const add = (x: number, y: number) => {
    minX = Math.min(minX, x)
    minY = Math.min(minY, y)
    maxX = Math.max(maxX, x)
    maxY = Math.max(maxY, y)
  }
  for (const { start, end, tangentStart, tangentEnd } of segments) {
    const from = vertices[start]
    const to = vertices[end]
    add(from.x, from.y)
    add(to.x, to.y)
    add(from.x + tangentStart.x, from.y + tangentStart.y)
    add(to.x + tangentEnd.x, to.y + tangentEnd.y)
  }
  return Math.max(maxX - minX, maxY - minY, 0)
}

/** Divides a network's segments everywhere they cross or touch one another. */
export function planarNetwork(network: VectorNetwork): PlanarNetwork {
  const size = networkSize(network)
  const merge = size * MERGE
  const near = (a: Vector, b: Vector) => Math.hypot(a.x - b.x, a.y - b.y) <= merge
  const vertices: Vector[] = network.vertices.map(({ x, y }) => ({ x, y }))
  const splits = new Map<number, SegmentSplit[]>()

  /** The end of a segment a point falls on. */
  const endAt = (segment: number, point: Vector) => {
    const { start, end } = network.segments[segment]
    if (near(vertices[start], point)) return start
    return near(vertices[end], point) ? end : null
  }
  const addSplit = (segment: number, t: number, vertex: number) => {
    const own = splits.get(segment) ?? []
    if (own.some(({ before }) => before === vertex)) return
    own.push({ t, before: vertex, after: vertex })
    splits.set(segment, own)
  }

  for (const { a, b, point } of size > 0 ? networkMeetings(network, size, merge) : []) {
    const onA = endAt(a.segment, point)
    const onB = endAt(b.segment, point)
    // Two points in one place that no segment joins stay two, as Figma keeps them.
    if (onA !== null && onB !== null) continue
    let vertex = onA ?? onB
    for (let i = network.vertices.length; vertex === null && i < vertices.length; i++) {
      if (near(vertices[i], point)) vertex = i
    }
    vertex ??= vertices.push(point) - 1
    if (onA === null) addSplit(a.segment, a.t, vertex)
    if (onB === null) addSplit(b.segment, b.t, vertex)
  }

  const { segments, parts } = divideSegments(
    { vertices, segments: network.segments, regions: [] },
    splits
  )
  return {
    vertices,
    segments,
    source: parts.flatMap((own, index) => own.map(() => index)),
    splits,
    firstAdded: network.vertices.length
  }
}

/** A network divided where some of its segments cross. */
export interface AppliedSplits {
  network: VectorNetwork
  /** The segment that a planar segment between two applied points became. */
  segmentFor: (planarSegment: number) => number
}

/** Divides the original network at the planar vertices in `kept`, and only there. */
export function applySplits(
  network: VectorNetwork,
  planar: PlanarNetwork,
  kept: ReadonlySet<number>
): AppliedSplits {
  const used = [...kept].filter((vertex) => vertex >= planar.firstAdded).sort((a, b) => a - b)
  const placed = new Map(used.map((vertex, index) => [vertex, network.vertices.length + index]))
  const splits = new Map<number, SegmentSplit[]>()
  for (const [segment, own] of planar.splits) {
    const chosen = own
      .filter(({ before }) => kept.has(before))
      .map(({ t, before }) => {
        const vertex = placed.get(before) ?? before
        return { t, before: vertex, after: vertex }
      })
    if (chosen.length > 0) splits.set(segment, chosen)
  }
  const vertices = [
    ...network.vertices.map((vertex) => ({ ...vertex })),
    ...used.map((vertex): VectorVertex => ({ ...planar.vertices[vertex], handleMirroring: 'NONE' }))
  ]
  const { segments, parts } = divideSegments({ ...network, vertices }, splits)
  const regions = network.regions.map((region) =>
    copyVectorRegion(
      region,
      region.loops.map((loop) =>
        loopSteps(loop, network.segments).flatMap(({ index, forward }) =>
          forward ? parts[index] : parts[index].toReversed()
        )
      )
    )
  )
  const segmentFor = (planarSegment: number) => {
    const source = planar.source[planarSegment]
    const before = segmentsBefore(planar, planarSegment)
    const passed = (planar.splits.get(source) ?? [])
      .toSorted((a, b) => a.t - b.t)
      .slice(0, before)
      .filter((split) => kept.has(split.before)).length
    return parts[source][passed]
  }
  return { network: { vertices, segments, regions }, segmentFor }
}

/** How many parts of the same original segment come before a planar segment. */
function segmentsBefore({ source }: PlanarNetwork, planarSegment: number): number {
  let before = 0
  while (source[planarSegment - before - 1] === source[planarSegment]) before++
  return before
}
