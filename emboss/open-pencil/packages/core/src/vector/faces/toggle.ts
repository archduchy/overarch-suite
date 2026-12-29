import type { VectorNetwork, VectorRegion } from '@open-pencil/scene-graph'
import { copyVectorRegion } from '@open-pencil/scene-graph/copy'
import { containsByWinding, loopPoints } from '@open-pencil/scene-graph/outline'
import type { Vector } from '@open-pencil/scene-graph/primitives'

import { applySplits, networkSize, planarNetwork, type PlanarNetwork } from './planar'
import { faceAt, tracePlanarFaces, type Face } from './trace'

/** Flattening tolerance for reading which regions cover an area, as a share of the path's size. */
const FLATNESS = 1e-3

/** A path's enclosed areas, each one that the paint bucket fills or empties. */
export interface NetworkFaces {
  network: VectorNetwork
  planar: PlanarNetwork
  faces: Face[]
}

export function networkFaces(network: VectorNetwork): NetworkFaces {
  const planar = planarNetwork(network)
  return { network, planar, faces: tracePlanarFaces(planar) }
}

/** Whether a region paints anything: with fills of its own, or else with the layer's. */
function paints(region: VectorRegion, layerFilled: boolean): boolean {
  return region.fills ? region.fills.length > 0 : layerFilled
}

/** The enclosed area at a point as a path of its own, with whether something fills it now. */
export function faceOutlineAt(
  { network, planar, faces }: NetworkFaces,
  point: Vector,
  layerFilled: boolean
): { outline: VectorNetwork; filled: boolean } | null {
  const face = faceAt(faces, point)
  if (!face) return null
  const { vertices, segments } = planar
  return {
    outline: { vertices, segments, regions: [faceRegion(face, (segment) => segment)] },
    filled: regionsCovering(network, face).some((index) =>
      paints(network.regions[index], layerFilled)
    )
  }
}

function faceRegion({ loops }: Face, segmentFor: (segment: number) => number): VectorRegion {
  return {
    windingRule: loops.length > 1 ? 'EVENODD' : 'NONZERO',
    loops: loops.map((loop) => loop.map(segmentFor))
  }
}

function covers(network: VectorNetwork, region: VectorRegion, tolerance: number) {
  const contours = region.loops.map((loop) => loopPoints(network, loop, tolerance))
  return (face: Face) => containsByWinding(contours, region.windingRule, face.inside)
}

function regionsCovering(network: VectorNetwork, face: Face): number[] {
  const tolerance = networkSize(network) * FLATNESS
  return network.regions.flatMap((region, index) =>
    covers(network, region, tolerance)(face) ? [index] : []
  )
}

/**
 * Fills the enclosed area at a point, or empties it when it is filled, as a click with Figma's
 * Paint bucket does. Where segments cross on the area's outline they get a point there. A region
 * over more than this area comes apart into one region an area, each with its own fills. An
 * emptied area stays a region that paints nothing, so strokes keep their side of it. A filled one
 * takes the layer's fills: `layerFilled` says whether there are any, and when there are none, the
 * areas that showed nothing go on doing so once the layer gets some. Null outside every area.
 */
export function toggleFaceAt(
  { network, planar, faces }: NetworkFaces,
  point: Vector,
  layerFilled: boolean
): { network: VectorNetwork; filled: boolean } | null {
  const face = faceAt(faces, point)
  if (!face) return null
  const tolerance = networkSize(network) * FLATNESS
  const covering = new Map(
    regionsCovering(network, face).map((index) => [
      index,
      faces.filter(covers(network, network.regions[index], tolerance))
    ])
  )
  const outlined = new Set([face, ...[...covering.values()].flat()])
  const corners = new Set<number>()
  for (const { loops } of outlined) {
    for (const segment of loops.flat()) {
      corners.add(planar.segments[segment].start)
      corners.add(planar.segments[segment].end)
    }
  }
  const { network: divided, segmentFor } = applySplits(network, planar, corners)
  const filled = ![...covering.keys()].some((index) => paints(network.regions[index], layerFilled))

  const regions = divided.regions.flatMap((region, index) => {
    const own = covering.get(index)
    if (!own) return [region]
    return own.flatMap((other) => {
      if (other === face) return []
      const { windingRule, loops } = faceRegion(other, segmentFor)
      return [{ ...copyVectorRegion(region, loops), windingRule }]
    })
  })
  divided.regions = layerFilled
    ? regions
    : regions.map((region) => (region.fills ? region : { ...region, fills: [] }))
  const own = faceRegion(face, segmentFor)
  divided.regions.push(filled ? own : { ...own, fills: [] })
  return { network: divided, filled }
}
