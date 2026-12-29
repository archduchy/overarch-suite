import type {
  SceneNode,
  TextPathData,
  VectorNetwork,
  VectorSegment
} from '@open-pencil/scene-graph'
import type { Rect, Vector } from '@open-pencil/scene-graph/primitives'

import { nearestArcPoint, sampleTextPath, type SampledPath } from './sampling'

/** A path text can run along: its segments follow each other head to tail. */
export interface TextPathChain {
  network: VectorNetwork
  closed: boolean
}

function reversed(segment: VectorSegment): VectorSegment {
  return {
    ...segment,
    start: segment.end,
    end: segment.start,
    tangentStart: { ...segment.tangentEnd },
    tangentEnd: { ...segment.tangentStart }
  }
}

/** The segments at each vertex; null when one branches. */
function segmentsByVertex(segments: readonly VectorSegment[]): Map<number, number[]> | null {
  const at = new Map<number, number[]>()
  for (const [index, segment] of segments.entries()) {
    for (const vertex of [segment.start, segment.end]) {
      const joined = at.get(vertex) ?? []
      joined.push(index)
      if (joined.length > 2) return null
      at.set(vertex, joined)
    }
  }
  return at
}

/** The segments in the order a walk along the path meets them, each turned the way it goes. */
function walk(segments: readonly VectorSegment[]): VectorSegment[] | null {
  const at = segmentsByVertex(segments)
  if (!at) return null
  const end = [...at].find(([, joined]) => joined.length === 1)
  let vertex = end ? end[0] : segments[0].start
  const taken = new Set<number>()
  const chain: VectorSegment[] = []
  while (taken.size < segments.length) {
    const next = at.get(vertex)?.find((index) => !taken.has(index))
    // A second piece of path, apart from this one.
    if (next === undefined) return null
    taken.add(next)
    const segment = segments[next].start === vertex ? segments[next] : reversed(segments[next])
    chain.push(segment)
    vertex = segment.end
  }
  return chain
}

/** Twice the signed area a sampled loop holds: positive when it runs clockwise on screen. */
function signedArea({ xs, ys }: SampledPath): number {
  let area = 0
  for (let index = 0; index < xs.length; index++) {
    const next = (index + 1) % xs.length
    area += xs[index] * ys[next] - xs[next] * ys[index]
  }
  return area
}

const unitData = (network: VectorNetwork): TextPathData => ({
  network,
  normalizedSize: { x: 1, y: 1 },
  tValue: 0,
  forward: true,
  startSegment: 0
})
const UNIT_BOX: Rect = { x: 0, y: 0, width: 1, height: 1 }

/**
 * `network` as text runs along it: one unbranched line or loop, in walking order. A loop runs
 * clockwise, so the text stands outside it, and an open path runs left to right, or downward when
 * it is upright. Null when the network branches, has several pieces, or has no length.
 */
export function textPathChain(network: VectorNetwork): TextPathChain | null {
  if (network.segments.length === 0) return null
  const chain = walk(network.segments)
  if (!chain) return null
  const closed = chain[0].start === chain[chain.length - 1].end
  const ordered = (segments: VectorSegment[]): VectorNetwork => ({
    vertices: network.vertices,
    segments,
    regions: []
  })
  const sampled = sampleTextPath(unitData(ordered(chain)), UNIT_BOX)
  if (!sampled) return null
  const last = sampled.xs.length - 1
  const dx = sampled.xs[last] - sampled.xs[0]
  const dy = sampled.ys[last] - sampled.ys[0]
  const backward = closed ? signedArea(sampled) < 0 : dx < -1e-6 || (Math.abs(dx) <= 1e-6 && dy < 0)
  if (!backward) return { network: ordered(chain), closed }
  return { network: ordered(chain.toReversed().map(reversed)), closed }
}

/** Where on a path text starts: the segment, and how far along it from 0 to 1. */
export type TextPathStart = Required<Pick<TextPathData, 'startSegment' | 'tValue'>>

/** The start nearest `point`, in the network's own coordinates. */
export function textPathStartNear(network: VectorNetwork, point: Vector): TextPathStart {
  const path = sampleTextPath(unitData(network), UNIT_BOX)
  if (!path) return { startSegment: 0, tValue: 0 }
  return startAt(path, nearestArcPoint(path, point.x, point.y).s)
}

function startAt(path: SampledPath, distance: number): TextPathStart {
  const found = path.cum.findIndex((length, index) => index > 0 && length >= distance)
  const index = found === -1 ? path.cum.length - 1 : found
  const span = path.cum[index] - path.cum[index - 1]
  const part = span > 0 ? (distance - path.cum[index - 1]) / span : 0
  const from = path.curveIndex[index - 1] === path.curveIndex[index] ? path.ts[index - 1] : 0
  return {
    startSegment: path.curveIndex[index],
    tValue: Math.min(Math.max(from + (path.ts[index] - from) * part, 0), 1)
  }
}

/**
 * Where text with `align` starts when nobody pointed at a place: at the beginning, middle, or end
 * of an open path, and at the left, top, or right of a loop, so the text runs over its top.
 */
export function defaultTextPathStart(
  { network, closed }: TextPathChain,
  align: SceneNode['textAlignHorizontal']
): TextPathStart {
  const path = sampleTextPath(unitData(network), UNIT_BOX)
  if (!path) return { startSegment: 0, tValue: 0 }
  if (!closed) {
    if (align === 'CENTER') return startAt(path, path.length / 2)
    return startAt(path, align === 'RIGHT' ? path.length : 0)
  }
  const rank = (index: number): number => {
    if (align === 'CENTER') return path.ys[index]
    return align === 'RIGHT' ? -path.xs[index] : path.xs[index]
  }
  let best = 0
  for (let index = 1; index < path.xs.length; index++) {
    // Along a flat side, the corner nearer the top.
    const nearer = rank(index) - rank(best)
    if (nearer < -1e-3 || (Math.abs(nearer) <= 1e-3 && path.ys[index] < path.ys[best])) best = index
  }
  if (align === 'CENTER') return startAt(path, middleOfTop(path, path.ys[best]))
  return startAt(path, path.cum[best])
}

/** The middle of the stretch of a loop at height `top`, the top side of a rectangle say. */
function middleOfTop(path: SampledPath, top: number): number {
  let left = Infinity
  let right = -Infinity
  for (let index = 0; index < path.xs.length; index++) {
    if (path.ys[index] - top > 1e-3) continue
    left = Math.min(left, path.xs[index])
    right = Math.max(right, path.xs[index])
  }
  return nearestArcPoint(path, (left + right) / 2, top).s
}
