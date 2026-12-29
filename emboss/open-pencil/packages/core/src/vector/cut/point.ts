import type { VectorNetwork, VectorSegment } from '@open-pencil/scene-graph'
import { copyVectorRegion } from '@open-pencil/scene-graph/copy'

import { splitSegmentAt } from '#core/vector/bezier'

/** What a cut makes: the path, and the points where it now ends. */
export interface CutResult {
  network: VectorNetwork
  points: number[]
}

/**
 * Cuts a path at one of its points, as a click with Figma's Cut tool does: every segment meeting
 * there gets an end of its own in the same place, keeping its curve. A loop through the point no
 * longer closes, so it no longer fills. Null where fewer than two segment ends meet.
 */
export function cutAtVertex(network: VectorNetwork, vertexIndex: number): CutResult | null {
  const vertices = network.vertices.map((vertex) => ({ ...vertex }))
  const points: number[] = []
  const opened = new Set<number>()
  const endOf = (segmentIndex: number) => {
    opened.add(segmentIndex)
    if (points.length === 0) {
      points.push(vertexIndex)
      return vertexIndex
    }
    vertices.push({ ...network.vertices[vertexIndex], handleMirroring: 'NONE' })
    points.push(vertices.length - 1)
    return vertices.length - 1
  }
  const segments = network.segments.map((segment, index): VectorSegment => ({
    start: segment.start === vertexIndex ? endOf(index) : segment.start,
    end: segment.end === vertexIndex ? endOf(index) : segment.end,
    tangentStart: { ...segment.tangentStart },
    tangentEnd: { ...segment.tangentEnd }
  }))
  if (points.length < 2) return null
  vertices[vertexIndex].handleMirroring = 'NONE'
  const regions = network.regions.flatMap((region) => {
    const loops = region.loops.filter((loop) => !loop.some((index) => opened.has(index)))
    return loops.length > 0
      ? [
          copyVectorRegion(
            region,
            loops.map((loop) => [...loop])
          )
        ]
      : []
  })
  return { network: { vertices, segments, regions }, points }
}

/** Cuts a path at `t` along one of its segments, which becomes two that end there. */
export function cutSegmentAt(
  network: VectorNetwork,
  segmentIndex: number,
  t: number
): CutResult | null {
  const split = splitSegmentAt(network, segmentIndex, t)
  return cutAtVertex(split.network, split.newVertexIndex)
}
