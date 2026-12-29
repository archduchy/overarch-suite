import type { VectorNetwork, VectorRegion } from '@open-pencil/scene-graph'

import { loopSteps } from '#core/vector/regions/polygon'

import { segmentCrossings, sideOf, type Crossing, type CutLine, type Side } from './crossings'

/** A crossing of the cut line, and where the path would come apart there. */
export interface CutCrossing extends Crossing {
  id: number
  segment: number
  /** How far along the drag it is, from 0 to 1. */
  position: number
  /** The end of the segment it falls on, when it is close enough to be that point. */
  end: 'start' | 'end' | null
  /** That end's vertex. */
  vertex: number | null
}

/** Two crossings of one region with the region's inside between them. */
export type Chord = readonly [CutCrossing, CutCrossing]

export function otherSide(side: Side): Side {
  return side === 'left' ? 'right' : 'left'
}

export function withinDrag({ position }: CutCrossing): boolean {
  return position >= 0 && position <= 1
}

/** Every crossing of the whole line, by segment, in order along each. */
export function crossingsBySegment(
  network: VectorNetwork,
  line: CutLine,
  snap: number
): CutCrossing[][] {
  let id = 0
  return network.segments.map((segment, index) => {
    const near = (vertex: number, point: Crossing['point']) =>
      Math.hypot(network.vertices[vertex].x - point.x, network.vertices[vertex].y - point.y) <= snap
    const endAt = (crossing: Crossing) => {
      if (crossing.t < 0.5 && near(segment.start, crossing.point)) return 'start'
      if (crossing.t >= 0.5 && near(segment.end, crossing.point)) return 'end'
      return null
    }
    return segmentCrossings(network, index, line).map((crossing): CutCrossing => {
      const end = endAt(crossing)
      return {
        ...crossing,
        id: id++,
        segment: index,
        position: line.position(crossing.point),
        end,
        vertex: end && segment[end]
      }
    })
  })
}

/** Pairs crossings along the line so that the region's inside lies between the two of each. */
function pairAlongLine(
  crossings: readonly { crossing: CutCrossing; onto: Side }[],
  windingRule: VectorRegion['windingRule']
): Chord[] {
  const chords: Chord[] = []
  const open: { crossing: CutCrossing; onto: Side }[] = []
  for (const next of crossings) {
    const last = open.at(-1)
    // By the even-odd rule every second crossing leaves; otherwise one the other way round does.
    if (last && (windingRule === 'EVENODD' || last.onto !== next.onto)) {
      open.pop()
      chords.push([last.crossing, next.crossing])
    } else open.push(next)
  }
  return chords
}

/** The chords a drag cuts a region along: those that lie whole within it. */
export function regionChords(
  network: VectorNetwork,
  region: VectorRegion,
  crossings: readonly CutCrossing[][]
): Chord[] {
  const passed = region.loops.flatMap((loop) =>
    loopSteps(loop, network.segments).flatMap(({ index, forward }) =>
      crossings[index].map((crossing) => ({
        crossing,
        onto: forward ? crossing.onto : otherSide(crossing.onto)
      }))
    )
  )
  passed.sort((a, b) => a.crossing.position - b.crossing.position)
  return pairAlongLine(passed, region.windingRule).filter(
    ([from, to]) =>
      withinDrag(from) &&
      withinDrag(to) &&
      // The line only touches a corner here, which leaves nothing to cut.
      (from.vertex === null || from.vertex !== to.vertex)
  )
}

/** The side of the line a vertex is on. */
export function vertexSide(network: VectorNetwork, vertex: number, line: CutLine): Side {
  return sideOf(line.distance(network.vertices[vertex]))
}
