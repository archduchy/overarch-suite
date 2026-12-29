import type { VectorNetwork, VectorSegment, VectorVertex } from '@open-pencil/scene-graph'
import { copyVectorRegion } from '@open-pencil/scene-graph/copy'
import { cubicPoint } from '@open-pencil/scene-graph/geometry'
import type { Vector } from '@open-pencil/scene-graph/primitives'

import { isLineSegment, segmentToAbsolute, type CubicPoints } from '#core/vector/curve-math'

import { networkChains, remapLoop, type Chain } from './chains'
import { fitCurves, unit } from './fit'

/** How sharply a path turns at a point before the point is a corner, which a fit keeps sharp. */
const CORNER = Math.cos((30 * Math.PI) / 180)

/** How many points a curve is measured at. */
const SAMPLES = 24

/** How near its chord a stretch lies to be a straight side rather than a shallow curve. */
const STRAIGHT = 0.01

const ZERO: Vector = { x: 0, y: 0 }
const sub = (a: Vector, b: Vector): Vector => ({ x: a.x - b.x, y: a.y - b.y })

/** A chain flattened: its points, and for each point the vertex it is, or null between two. */
interface FlatChain {
  points: Vector[]
  vertices: (number | null)[]
}

function flatten(network: VectorNetwork, chain: Chain): FlatChain {
  const first = network.vertices[chain.vertices[0]]
  const flat: FlatChain = {
    points: [{ x: first.x, y: first.y }],
    vertices: [chain.vertices[0]]
  }
  for (const [at, { index, forward }] of chain.segments.entries()) {
    const { p0, cp1, cp2, p3 } = segmentToAbsolute(network, index)
    // A straight side needs points of its own, or a fit over it could bulge unnoticed.
    const straight = isLineSegment(network.segments[index])
    for (let step = 1; step <= SAMPLES; step++) {
      const part = step / SAMPLES
      const t = forward ? part : 1 - part
      flat.points.push(
        straight
          ? { x: p0.x + (p3.x - p0.x) * t, y: p0.y + (p3.y - p0.y) * t }
          : cubicPoint(p0, cp1, cp2, p3, t)
      )
      flat.vertices.push(step === SAMPLES ? chain.vertices[at + 1] : null)
    }
  }
  return flat
}

function distanceToChord(point: Vector, a: Vector, b: Vector): number {
  const chord = sub(b, a)
  const length = Math.hypot(chord.x, chord.y)
  const off = sub(point, a)
  if (length === 0) return Math.hypot(off.x, off.y)
  const t = Math.min(Math.max((off.x * chord.x + off.y * chord.y) / (length * length), 0), 1)
  return Math.hypot(off.x - chord.x * t, off.y - chord.y * t)
}

/** The points Douglas–Peucker keeps between two kept ones, without recursion, by index. */
function significant(points: readonly Vector[], tolerance: number): Set<number> {
  const kept = new Set([0, points.length - 1])
  const stack: [number, number][] = [[0, points.length - 1]]
  for (let span = stack.pop(); span; span = stack.pop()) {
    const [first, last] = span
    let farthest = -1
    let distance = tolerance
    for (let index = first + 1; index < last; index++) {
      const off = distanceToChord(points[index], points[first], points[last])
      if (off > distance) {
        distance = off
        farthest = index
      }
    }
    if (farthest === -1) continue
    kept.add(farthest)
    stack.push([first, farthest], [farthest, last])
  }
  return kept
}

function turnsAt(before: Vector, at: Vector, after: Vector): boolean {
  const into = unit(sub(at, before))
  const out = unit(sub(after, at))
  return into.x * out.x + into.y * out.y < CORNER
}

/** The chain's corners by index, its ends included, leaving out turns smaller than `tolerance`. */
function corners(flat: FlatChain, tolerance: number): number[] {
  const { points, vertices } = flat
  const kept = significant(points, tolerance)
  return [...points.keys()].filter((index) => {
    if (index === 0 || index === points.length - 1) return true
    return (
      vertices[index] !== null &&
      kept.has(index) &&
      turnsAt(points[index - 1], points[index], points[index + 1])
    )
  })
}

/** A loop turned to start at a corner, if it has one, so the corner is not smoothed over. */
function fromCorner(network: VectorNetwork, chain: Chain): Chain {
  const flat = flatten(network, chain)
  const count = flat.points.length - 1
  const start = chain.vertices.findIndex((_, index) => {
    const at = (index * SAMPLES) % count
    return turnsAt(flat.points[(at + count - 1) % count], flat.points[at], flat.points[at + 1])
  })
  if (start <= 0 || start >= chain.segments.length) return chain
  const vertices = chain.vertices.slice(0, -1)
  return {
    segments: [...chain.segments.slice(start), ...chain.segments.slice(0, start)],
    vertices: [...vertices.slice(start), ...vertices.slice(0, start), vertices[start]]
  }
}

/** The direction a fit leaves a stretch's end in; a smooth loop's ends share one. */
function endDirections(points: readonly Vector[], smoothLoop: boolean): [Vector, Vector] {
  const last = points.length - 1
  if (smoothLoop) {
    const through = unit(sub(points[1], points[last - 1]))
    return [through, { x: -through.x, y: -through.y }]
  }
  return [unit(sub(points[1], points[0])), unit(sub(points[last - 1], points[last]))]
}

function fitChain(network: VectorNetwork, chain: Chain, tolerance: number): CubicPoints[] {
  const flat = flatten(network, chain)
  const loop = chain.vertices[0] === chain.vertices[chain.vertices.length - 1]
  const { points } = flat
  const stops = corners(flat, tolerance)
  const smoothLoop =
    loop && stops.length === 2 && !turnsAt(points[points.length - 2], points[0], points[1])
  const curves: CubicPoints[] = []
  for (let index = 1; index < stops.length; index++) {
    const stretch = points.slice(stops[index - 1], stops[index] + 1)
    const p0 = stretch[0]
    const p3 = stretch[stretch.length - 1]
    const line = { p0, cp1: p0, cp2: p3, p3 }
    const nearLine = (reach: number) =>
      !(loop && stops.length === 2) &&
      stretch.every((point) => distanceToChord(point, p0, p3) <= reach)
    if (nearLine(Math.min(tolerance, STRAIGHT))) {
      curves.push(line)
      continue
    }
    const [leave, arrive] = endDirections(stretch, smoothLoop)
    const fitted = fitCurves(stretch, leave, arrive, tolerance)
    // Small waves a single curve cannot follow are evened out into the line they run along.
    if (fitted.length > 1 && nearLine(tolerance)) curves.push(line)
    else for (const curve of fitted) curves.push(curve)
  }
  return curves
}

/**
 * `network` drawn with fewer points, straying at most about `tolerance` from the path it was, as
 * Figma's Simplify path does. Ends, branches, and corners larger than the tolerance stay, and
 * regions keep their fills. A stretch no fit draws with fewer points stays as it is.
 */
export function simplifyNetwork(network: VectorNetwork, tolerance: number): VectorNetwork {
  if (!(tolerance > 0)) return structuredClone(network)
  const vertices: VectorVertex[] = []
  const segments: VectorSegment[] = []
  const vertexIds = new Map<number, number>()
  const kept = (vertex: number): number => {
    const known = vertexIds.get(vertex)
    if (known !== undefined) return known
    vertices.push({ ...network.vertices[vertex] })
    vertexIds.set(vertex, vertices.length - 1)
    return vertices.length - 1
  }
  const chains = networkChains(network).map((chain) =>
    chain.vertices[0] === chain.vertices[chain.vertices.length - 1]
      ? fromCorner(network, chain)
      : chain
  )
  const made = chains.map((chain) => {
    const curves = fitChain(network, chain, tolerance)
    // A loop of one curve would fold onto itself when edited, and no fewer points is no gain.
    const loop = chain.vertices[0] === chain.vertices[chain.vertices.length - 1]
    if (curves.length >= chain.segments.length || (loop && curves.length < 2)) {
      return chain.segments.map(({ index, forward }) => {
        const segment = network.segments[index]
        const [start, end] = forward ? [segment.start, segment.end] : [segment.end, segment.start]
        segments.push({
          start: kept(start),
          end: kept(end),
          tangentStart: { ...(forward ? segment.tangentStart : segment.tangentEnd) },
          tangentEnd: { ...(forward ? segment.tangentEnd : segment.tangentStart) }
        })
        return segments.length - 1
      })
    }
    let from = kept(chain.vertices[0])
    return curves.map(({ p0, cp1, cp2, p3 }, index) => {
      const last = index === curves.length - 1
      const own = chain.vertices.find((vertex) => {
        const { x, y } = network.vertices[vertex]
        return x === p3.x && y === p3.y
      })
      let to: number
      if (last) to = kept(chain.vertices[chain.vertices.length - 1])
      else if (own !== undefined) to = kept(own)
      else to = vertices.push({ x: p3.x, y: p3.y, handleMirroring: 'ANGLE' }) - 1
      const straight = cp1 === p0 && cp2 === p3
      segments.push({
        start: from,
        end: to,
        tangentStart: straight ? { ...ZERO } : sub(cp1, p0),
        tangentEnd: straight ? { ...ZERO } : sub(cp2, p3)
      })
      from = to
      return segments.length - 1
    })
  })
  const regions = network.regions.map((region) => ({
    ...copyVectorRegion(region),
    loops: region.loops.map((loop) => remapLoop(loop, chains, made))
  }))
  return { vertices, segments, regions }
}
