import type { SceneNode, VariableWidthPoint, VectorNetwork } from '@open-pencil/scene-graph'
import { parseVectorPathData } from '@open-pencil/scene-graph/parse-path'
import {
  canVaryWidth,
  drawnWidthProfile,
  sampledWidthPoints,
  widthNetwork,
  widthStops
} from '@open-pencil/scene-graph/stroke-widths'
import { mergeVectorNetworks, vectorNetworkPaths } from '@open-pencil/scene-graph/vector-network'

import { WIDTH_PROFILE } from '../enums'
import type { StrokeWidthStop } from '../overrides/widths'
import type { JSXProp } from './value'

/** How far apart two places may lie, in pixels, and be the same place written and read back. */
const SAME_PLACE = 0.01

const rounded = (value: number) => Number(value.toFixed(4))

/** The path of a vector as `paths` gives it back, whose segments can come in another order. */
function writtenNetwork(network: VectorNetwork): VectorNetwork {
  const written = vectorNetworkPaths(network).flatMap(({ data, windingRule }) => {
    const parsed = parseVectorPathData(data, windingRule)
    return parsed.ok ? [parsed.network] : []
  })
  return mergeVectorNetworks(written)
}

function sameSegments(a: VectorNetwork, b: VectorNetwork): boolean {
  const ends = ({ vertices, segments }: VectorNetwork) =>
    segments.flatMap(({ start, end, tangentStart, tangentEnd }) => [
      vertices[start],
      vertices[end],
      tangentStart,
      tangentEnd
    ])
  const [own, other] = [ends(a), ends(b)]
  return (
    own.length === other.length &&
    own.every(({ x, y }, index) => Math.hypot(other[index].x - x, other[index].y - y) <= SAME_PLACE)
  )
}

function strokeWidthStops(
  network: VectorNetwork,
  points: readonly VariableWidthPoint[]
): StrokeWidthStop[] {
  const paths = widthStops(network, points)
  return paths.flatMap((stops, index) =>
    stops.map(({ position, ascent, descent }): StrokeWidthStop => {
      const at = {
        ...(paths.length > 1 ? { path: index } : {}),
        position: rounded(position)
      }
      const [left, right] = [rounded(ascent), rounded(descent)]
      return left === right ? { ...at, width: rounded(ascent + descent) } : { ...at, left, right }
    })
  )
}

/** `strokeWidthProfile`: the profile a layer's stroke has, or its widths when it is none. */
export function collectStrokeWidthProfile(node: SceneNode, props: JSXProp[]): void {
  const own = widthNetwork(node)
  if (node.variableWidthPoints.length === 0 || !own || !canVaryWidth(own)) return
  const written = node.type === 'VECTOR' ? writtenNetwork(own) : own
  const points = sameSegments(own, written)
    ? node.variableWidthPoints
    : sampledWidthPoints(own, written, node.variableWidthPoints)
  const { profile, flipped } = drawnWidthProfile(written, points)
  if (profile === 'UNIFORM') return
  const named = profile !== 'CUSTOM' && !flipped
  props.push([
    'strokeWidthProfile',
    named ? WIDTH_PROFILE.print(profile) : strokeWidthStops(written, points)
  ])
}
