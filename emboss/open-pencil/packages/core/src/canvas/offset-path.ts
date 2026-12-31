import type { Path } from '@open-pencil/canvaskit'
import type { SceneGraph, SceneNode, VectorNetwork } from '@open-pencil/scene-graph'
import { copyFills } from '@open-pencil/scene-graph/copy'
import { hasRegionFills, mergeVectorNetworks } from '@open-pencil/scene-graph/vector-network'

import { vectorNetworkToPath } from '#core/vector'
import { isOpenVectorNetwork } from '#core/vector/connectivity'

import { flattenSourcePath } from './boolean'
import { pathToNetwork } from './paths/network'
import { tidyNetwork } from './paths/tidy'
import type { SkiaRenderer } from './renderer/skia'
import { getStrokeJoinEntity } from './strokes/draw'

/** How an offset path turns its corners. */
export type OffsetJoin = 'MITER' | 'BEVEL' | 'ROUND'

const ORIGIN = { x: 0, y: 0 }

/** A corner sharper than about 11 degrees is cut off rather than drawn to its point. */
const MITER_LIMIT = 10

/**
 * The outline Offset path works from, in the layer's own axes: a vector's regions with their
 * paints and its open paths, its rounded corners drawn out, or the outline of any other shape.
 */
export function offsetSource(
  r: SkiaRenderer,
  graph: SceneGraph,
  node: SceneNode
): VectorNetwork | null {
  if (node.type !== 'VECTOR') {
    const path = flattenSourcePath(r, node, graph)
    if (!path) return null
    const network = pathToNetwork(r, path, ORIGIN)
    path.delete()
    return network.segments.length > 0 ? network : null
  }
  const { vectorNetwork } = node
  if (!vectorNetwork || vectorNetwork.segments.length === 0) return null
  const paths = vectorNetworkToPath(r.ck, vectorNetwork, node.cornerRadius)
  const networks = paths.map((path, index) => {
    const network = pathToNetwork(r, path, ORIGIN)
    path.delete()
    const region = vectorNetwork.regions.at(index)
    // Skia closes nothing that was open, so what a region gave keeps the region's paints.
    if (index < vectorNetwork.regions.length && region?.fills) return painted(network, region)
    return network
  })
  return mergeVectorNetworks(networks)
}

function painted(
  network: VectorNetwork,
  { fills, fillStyleId }: Pick<VectorNetwork['regions'][number], 'fills' | 'fillStyleId'>
): VectorNetwork {
  if (!fills) return network
  return {
    ...network,
    regions: network.regions.map((region) => ({
      ...region,
      fills: copyFills(fills),
      ...(fillStyleId ? { fillStyleId } : {})
    }))
  }
}

/** One path of every path's area, which are deleted. */
function united(r: SkiaRenderer, paths: Path[]): Path[] {
  const [first, ...rest] = paths
  let whole = first
  for (const path of rest) {
    const next = r.ck.Path.MakeFromOp(whole, path, r.ck.PathOp.Union)
    path.delete()
    if (!next) continue
    whole.delete()
    whole = next
  }
  return paths.length > 0 ? [whole] : []
}

/** `path`'s area grown by `amount`, or shrunk when it is negative; an open path's outline. */
export function offsetArea(
  r: SkiaRenderer,
  path: Path,
  amount: number,
  join: OffsetJoin,
  open: boolean
): Path | null {
  const band = path.makeStroked({
    width: Math.abs(amount) * 2,
    join: getStrokeJoinEntity(r, join),
    cap: join === 'ROUND' ? r.ck.StrokeCap.Round : r.ck.StrokeCap.Butt,
    miter_limit: MITER_LIMIT
  })
  if (!band) return null
  const { Union, Difference } = r.ck.PathOp
  // An open path has no area to add to: its outline is the band alone, with its overlaps united.
  const result = open
    ? r.ck.Path.MakeFromOp(band, band, Union)
    : r.ck.Path.MakeFromOp(path, band, amount > 0 ? Union : Difference)
  band.delete()
  return result
}

/**
 * `source` offset by `amount` as Figma's Offset path does: outward when it is positive, inward
 * when it is negative. Regions with paints of their own keep them and are offset apart; the rest
 * grow as one. An open path becomes the outline around it, and has no inside to offset into.
 * Null when nothing is left of it.
 */
export function offsetNetwork(
  r: SkiaRenderer,
  source: VectorNetwork,
  amount: number,
  join: OffsetJoin
): VectorNetwork | null {
  if (amount === 0) return structuredClone(source)
  const paths = vectorNetworkToPath(r.ck, source)
  const looped = source.regions.length === 0 && !isOpenVectorNetwork(source)
  const areaCount = looped ? 1 : source.regions.length
  const areas = paths.slice(0, areaCount)
  const open = paths.slice(areaCount)
  const apart = hasRegionFills(source)
  const results: VectorNetwork[] = []
  const add = (path: Path, isOpen: boolean, region?: VectorNetwork['regions'][number]) => {
    const offset = isOpen && amount < 0 ? path.copy() : offsetArea(r, path, amount, join, isOpen)
    path.delete()
    if (!offset) return
    const network = tidyNetwork(r, offset)
    offset.delete()
    if (network.segments.length > 0) results.push(region ? painted(network, region) : network)
  }
  for (const [index, path] of (apart ? areas : united(r, areas)).entries()) {
    add(path, false, apart ? source.regions.at(index) : undefined)
  }
  for (const path of open) add(path, true)
  return results.length > 0 ? mergeVectorNetworks(results) : null
}
