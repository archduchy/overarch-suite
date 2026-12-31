import { compact } from 'es-toolkit'

import type { SceneGraph, SceneNode } from '@open-pencil/scene-graph'
import type { Mat3 } from '@open-pencil/scene-graph/matrix'
import { createPatternSourceLookup, patternSourceIds } from '@open-pencil/scene-graph/paints'
import { layerMediaHashes } from '@open-pencil/scene-graph/transfer'
import { appendAll } from '@open-pencil/std/arrays'

import type { SkiaRenderer } from '#core/canvas/renderer/skia'

/** Paints kept from other programs, of which this can't tell what they draw. */
const UNKNOWN_PAINT = /"type":"CUSTOM"/

const numbers = new WeakMap<Uint8Array, number>()
let last = 0

/** A number for these very bytes; stored files are replaced and never written into. */
function numberOf(bytes: Uint8Array | undefined): number {
  if (!bytes) return 0
  let number = numbers.get(bytes)
  if (number === undefined) {
    number = ++last
    numbers.set(bytes, number)
  }
  return number
}

/** `base`, all that is in it, and what their patterns repeat, each once. */
function layersDrawnFor(graph: SceneGraph, base: SceneNode): Set<SceneNode> {
  const layers = new Set<SceneNode>()
  const findSource = createPatternSourceLookup(graph)
  const pending = [base]
  for (let layer = pending.pop(); layer; layer = pending.pop()) {
    if (layers.has(layer)) continue
    layers.add(layer)
    appendAll(pending, compact(layer.childIds.map((id) => graph.getNode(id))))
    appendAll(pending, compact(patternSourceIds(layer).map(findSource)))
  }
  return layers
}

/**
 * All that decides how `base` covers a picture that `toPicture` maps their parent onto, to compare
 * without drawing it: a big photo takes seconds to draw, and the document is saved often. Layers
 * hold the values of their variables themselves. Null for a base that this can't tell of.
 */
export function lookOf(
  r: SkiaRenderer,
  graph: SceneGraph,
  base: SceneNode,
  toPicture: Mat3
): string | null {
  r.syncFontGeneration()
  const layers = [...layersDrawnFor(graph, base)]
  const files = layers
    .flatMap(layerMediaHashes)
    .map((name) => [name, numberOf(graph.images.get(name))])
  const look = JSON.stringify([
    toPicture,
    r.fontGeneration,
    graph.documentColorSpace,
    files,
    layers
  ])
  return UNKNOWN_PAINT.test(look) ? null : look
}
