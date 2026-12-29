import { uniq } from 'es-toolkit'

import type { VectorNetwork, VectorRegion, VectorSegment } from '@open-pencil/scene-graph'
import { copyVectorRegion } from '@open-pencil/scene-graph/copy'
import { containsByWinding, loopPoints } from '@open-pencil/scene-graph/outline'
import type { Vector } from '@open-pencil/scene-graph/primitives'

import { interiorPoint, loopSteps, signedArea } from '#core/vector/regions/polygon'
import { divideSegments, type SegmentSplit } from '#core/vector/split'

import {
  crossingsBySegment,
  otherSide,
  regionChords,
  vertexSide,
  withinDrag,
  type Chord,
  type CutCrossing
} from './chords'
import { cutLine, type CutLine, type Side } from './crossings'
import type { CutResult } from './point'
import { loopItems, retraceLoops, type ChordEdges, type LoopItem } from './retrace'

/** The line's nudge, as a share of the path's size: far under what any file or screen keeps. */
const NUDGE = 1e-7
/** How near a point counts as on the line, as a share of the path's size. */
const SNAP = 1e-5
/** The flattening tolerance loops are measured with, as a share of the path's size. */
const FLATNESS = 1e-3

type SideVertices = Record<Side, number>

function pathSize(network: VectorNetwork, from: Vector, to: Vector): number {
  const xs = [...network.vertices.map(({ x }) => x), from.x, to.x]
  const ys = [...network.vertices.map(({ y }) => y), from.y, to.y]
  const spread = (values: number[]) =>
    values.reduce((most, value) => Math.max(most, value), -Infinity) -
    values.reduce((least, value) => Math.min(least, value), Infinity)
  return Math.max(spread(xs), spread(ys))
}

/** The crossings the drag cuts, and those it only marks with a point because the cut ends there. */
function chosenCrossings(
  network: VectorNetwork,
  crossings: readonly CutCrossing[][],
  chords: readonly Chord[][]
): { cut: Set<CutCrossing>; joined: Set<CutCrossing> } {
  const uses = network.segments.map(() => 0)
  for (const { loops } of network.regions) for (const loop of loops) for (const i of loop) uses[i]++
  const chordEnds = new Map<CutCrossing, number>()
  for (const chord of chords.flat()) {
    for (const crossing of chord) chordEnds.set(crossing, (chordEnds.get(crossing) ?? 0) + 1)
  }
  const cut = new Set<CutCrossing>()
  const joined = new Set<CutCrossing>()
  for (const crossing of crossings.flat()) {
    const regions = uses[crossing.segment]
    const ends = chordEnds.get(crossing) ?? 0
    if (regions === 0 ? withinDrag(crossing) : ends === regions) cut.add(crossing)
    // A region on the segment's other side is not cut here, so the path stays joined for it.
    else if (ends > 0) joined.add(crossing)
  }
  return { cut, joined }
}

/** Gives each chosen crossing its point on either side of the line, as new vertices where needed. */
function placeCuts(
  network: VectorNetwork,
  line: CutLine,
  crossings: readonly CutCrossing[][],
  chosen: { cut: Set<CutCrossing>; joined: Set<CutCrossing> }
) {
  const vertices = network.vertices.map((vertex) => ({ ...vertex }))
  const segments = network.segments.map((segment): VectorSegment => ({ ...segment }))
  const placed = new Map<CutCrossing, SideVertices>()
  const addVertex = ({ x, y }: Vector) => vertices.push({ x, y, handleMirroring: 'NONE' }) - 1

  const atVertex = new Map<number, CutCrossing[]>()
  for (const crossing of crossings.flat()) {
    if (crossing.vertex === null) {
      if (chosen.cut.has(crossing)) {
        placed.set(crossing, { left: addVertex(crossing.point), right: addVertex(crossing.point) })
      } else if (chosen.joined.has(crossing)) {
        const only = addVertex(crossing.point)
        placed.set(crossing, { left: only, right: only })
      }
      continue
    }
    atVertex.set(crossing.vertex, [...(atVertex.get(crossing.vertex) ?? []), crossing])
  }

  const degree = (vertex: number) =>
    network.segments.reduce(
      (count, { start, end }) => count + Number(start === vertex) + Number(end === vertex),
      0
    )
  for (const [vertex, meeting] of atVertex) {
    const cuts = meeting.some((crossing) => chosen.cut.has(crossing))
    const stays = meeting.some((crossing) => chosen.joined.has(crossing))
    if (!cuts && !stays) continue
    const own = vertexSide(network, vertex, line)
    // Every segment leaving over the line moves to the point's copy there; with none left behind,
    // the line only touches a corner.
    const splits = cuts && !stays && meeting.length < degree(vertex)
    if (!splits) {
      for (const crossing of meeting) placed.set(crossing, { left: vertex, right: vertex })
      continue
    }
    vertices[vertex].handleMirroring = 'NONE'
    const copy = vertices.push({ ...vertices[vertex] }) - 1
    const sides: SideVertices =
      own === 'left' ? { left: vertex, right: copy } : { left: copy, right: vertex }
    for (const crossing of meeting) {
      placed.set(crossing, sides)
      if (crossing.end) segments[crossing.segment][crossing.end] = copy
    }
  }
  return { vertices, segments, placed }
}

/** Groups loops so that each outermost one is a region of its own, with those inside it. */
function separateRegions(
  network: VectorNetwork,
  region: VectorRegion,
  loops: readonly number[][],
  tolerance: number
): VectorRegion[] {
  const outlines = loops
    .map((loop) => {
      const points = loopPoints(network, loop, tolerance)
      return { loop, points, area: Math.abs(signedArea(points)), inside: interiorPoint([points]) }
    })
    .sort((a, b) => b.area - a.area)
  const outer: { points: Vector[]; loops: number[][] }[] = []
  for (const { loop, points, inside } of outlines) {
    const around =
      inside && outer.find((other) => containsByWinding([other.points], region.windingRule, inside))
    if (around) around.loops.push(loop)
    else outer.push({ points, loops: [loop] })
  }
  return outer.map((group) => copyVectorRegion(region, group.loops))
}

/** Drops the segments `unwanted` names and the vertices nothing meets any more. */
function withoutLeftovers(
  { vertices, segments, regions }: VectorNetwork,
  unwanted: ReadonlySet<number>,
  points: readonly number[],
  original: number
): CutResult {
  const kept = segments.flatMap((_, index) => (unwanted.has(index) ? [] : [index]))
  const segmentAt = new Map(kept.map((index, next) => [index, next]))
  const met = new Set(kept.flatMap((index) => [segments[index].start, segments[index].end]))
  const hadSegments = new Set(segments.flatMap(({ start, end }) => [start, end]))
  const keptVertices = vertices.flatMap((_, index) =>
    met.has(index) || (index < original && !hadSegments.has(index)) ? [index] : []
  )
  const vertexAt = new Map(keptVertices.map((index, next) => [index, next]))
  const moved = (map: Map<number, number>, index: number) => map.get(index) ?? 0
  return {
    network: {
      vertices: keptVertices.map((index) => vertices[index]),
      segments: kept.map((index) => ({
        ...segments[index],
        start: moved(vertexAt, segments[index].start),
        end: moved(vertexAt, segments[index].end)
      })),
      regions: regions.map((region) =>
        copyVectorRegion(
          region,
          region.loops.map((loop) => loop.map((index) => moved(segmentAt, index)))
        )
      )
    },
    points: uniq(points)
      .filter((index) => vertexAt.has(index))
      .map((index) => moved(vertexAt, index))
  }
}

/**
 * Cuts a path along a drag, as Figma's Cut tool does: a filled area the drag crosses comes apart
 * into closed pieces along the line, each keeping the area's fill, and an open path is cut where
 * the drag crosses it. An area the drag enters without leaving stays whole. Null when it cuts
 * nothing.
 */
export function cutAcross(network: VectorNetwork, from: Vector, to: Vector): CutResult | null {
  if (from.x === to.x && from.y === to.y) return null
  const size = pathSize(network, from, to)
  const line = cutLine(from, to, size * NUDGE)
  const crossings = crossingsBySegment(network, line, size * SNAP)
  const chords = network.regions.map((region) => regionChords(network, region, crossings))
  const chosen = chosenCrossings(network, crossings, chords)
  if (chosen.cut.size + chosen.joined.size === 0) return null

  const { vertices, segments, placed } = placeCuts(network, line, crossings, chosen)
  const isSplit = (crossing: CutCrossing) => crossing.vertex === null && placed.has(crossing)
  const splits = new Map<number, SegmentSplit[]>()
  for (const crossing of crossings.flat()) {
    const sides = placed.get(crossing)
    if (!sides || !isSplit(crossing)) continue
    const own = splits.get(crossing.segment) ?? []
    own.push({
      t: crossing.t,
      before: sides[otherSide(crossing.onto)],
      after: sides[crossing.onto]
    })
    splits.set(crossing.segment, own)
  }
  const divided = divideSegments({ vertices, segments, regions: [] }, splits)
  const result: VectorNetwork = { vertices, segments: divided.segments, regions: [] }

  /** A segment's parts with the crossings the region is cut at between them. */
  const itemsOf = (segment: number, regionCuts: ReadonlySet<CutCrossing>): LoopItem[] => {
    const items: LoopItem[] = []
    const parts = divided.parts[segment]
    let part = 0
    const cutHere = (crossing: CutCrossing) => {
      if (regionCuts.has(crossing)) items.push({ crossing, onto: crossing.onto })
    }
    for (const crossing of crossings[segment]) if (crossing.end === 'start') cutHere(crossing)
    items.push({ part: parts[part] })
    for (const crossing of crossings[segment]) {
      if (!isSplit(crossing)) continue
      cutHere(crossing)
      part++
      items.push({ part: parts[part] })
    }
    for (const crossing of crossings[segment]) if (crossing.end === 'end') cutHere(crossing)
    return items
  }

  const slivers = new Set<number>()
  const usedByRegion = new Set<number>()
  let realCuts = 0
  for (const [index, region] of network.regions.entries()) {
    const own = chords[index]
    const regionCuts = new Set(own.flat())
    const edges = own.map((chord): ChordEdges => {
      const between = (side: Side) =>
        result.segments.push({
          start: (placed.get(chord[0]) ?? { left: 0, right: 0 })[side],
          end: (placed.get(chord[1]) ?? { left: 0, right: 0 })[side],
          tangentStart: { x: 0, y: 0 },
          tangentEnd: { x: 0, y: 0 }
        }) - 1
      return { chord, edges: { left: between('left'), right: between('right') } }
    })
    const items = region.loops.map((loop) =>
      loopItems(loopSteps(loop, network.segments), (segment) => itemsOf(segment, regionCuts))
    )
    const loops = retraceLoops(items, edges)
    if (own.length === 0) {
      result.regions.push(copyVectorRegion(region, loops))
      for (const loop of loops) for (const segment of loop) usedByRegion.add(segment)
      continue
    }
    // A line along an edge leaves nothing between the two.
    const flat = loops.filter(
      (loop) =>
        Math.abs(signedArea(loopPoints(result, loop, size * FLATNESS))) <= size * size * SNAP * 10
    )
    realCuts += own.length - flat.length
    for (const loop of flat) for (const segment of loop) slivers.add(segment)
    const whole = loops.filter((loop) => !flat.includes(loop))
    for (const loop of whole) for (const segment of loop) usedByRegion.add(segment)
    for (const own of separateRegions(result, region, whole, size * FLATNESS)) {
      result.regions.push(own)
    }
  }

  const looseCuts = [...chosen.cut].filter((crossing) => {
    const sides = placed.get(crossing)
    return !chords.some((own) => own.flat().includes(crossing)) && sides?.left !== sides?.right
  })
  if (realCuts <= 0 && looseCuts.length === 0) return null
  for (const segment of usedByRegion) slivers.delete(segment)
  return withoutLeftovers(
    result,
    slivers,
    [...placed.values()].flatMap(({ left, right }) => (left === right ? [] : [left, right])),
    network.vertices.length
  )
}
