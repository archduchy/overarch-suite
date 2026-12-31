import type { SceneGraph, SceneNode } from '@open-pencil/scene-graph'
import { getNodeLocalMatrix } from '@open-pencil/scene-graph/coordinate'
import {
  geometryBlobBounds,
  pointBounds,
  rectToVisualBounds,
  unionVisualBounds,
  type VisualBounds
} from '@open-pencil/scene-graph/geometry'
import type { Vector } from '@open-pencil/scene-graph/primitives'
import { shapeWithTextGeometry } from '@open-pencil/scene-graph/shape-with-text'
import { maxOf } from '@open-pencil/std/arrays'

import { measureTextInkAsDrawn } from '#core/canvas/text'
import { projectedNode } from '#core/geometry'
import type { MeasuredSubtrees } from '#core/geometry/render-bounds'
import { shownText } from '#core/text/case'
import { getTextOutlineSupport } from '#core/text/outlines'

import type { SkiaRenderer } from './skia'
import { mapLayerBounds, type SubtreeMeasure } from './visual-bounds'

/** Stands for a layer whose outline cannot be placed without building it: it is always drawn. */
const ANYWHERE: VisualBounds = { minX: -1e9, minY: -1e9, maxX: 1e9, maxY: 1e9 }

/** Texts the outline layout has no outlines for, but the canvas's own may (`textNodeToOutlinePath`). */
const MAY_BE_SHAPED = new Set(['missing-glyph', 'complex-script'])

function boxOf(node: SceneNode): VisualBounds {
  return { minX: 0, minY: 0, maxX: node.width, maxY: node.height }
}

/**
 * A text's box and glyphs. The glyphs are outlined from the layout its ink is measured in, so they
 * lie in that ink, give or take the shift of a mark, unless a change of case adds or drops
 * characters: those texts, and text on a path, are laid out apart.
 */
function textBounds(r: SkiaRenderer, node: SceneNode): VisualBounds {
  if (node.textPathData) return ANYWHERE
  const box = boxOf(node)
  // Without outlines the box is drawn in their place.
  const support = getTextOutlineSupport(node)
  if (!support.supported && !MAY_BE_SHAPED.has(support.reason)) return box
  if (shownText(node).length !== node.text.length) return ANYWHERE
  const ink = measureTextInkAsDrawn(r, node)
  if (ink === undefined) return ANYWHERE
  if (ink === null) return box
  const shift = maxOf([node.fontSize, ...node.styleRuns.map(({ style }) => style.fontSize ?? 0)])
  return {
    minX: Math.min(box.minX, ink.minX - shift),
    minY: Math.min(box.minY, ink.minY - shift),
    maxX: Math.max(box.maxX, ink.maxX + shift),
    maxY: Math.max(box.maxY, ink.maxY + shift)
  }
}

/** The points and handles of a vector's path, which holds its curves. */
function* networkPoints({ vectorNetwork: network }: SceneNode): Iterable<Vector> {
  if (!network) return
  yield* network.vertices
  for (const { start, end, tangentStart, tangentEnd } of network.segments) {
    const from = network.vertices.at(start)
    const to = network.vertices.at(end)
    if (from) yield { x: from.x + tangentStart.x, y: from.y + tangentStart.y }
    if (to) yield { x: to.x + tangentEnd.x, y: to.y + tangentEnd.y }
  }
}

function* shapeWithTextPoints(node: SceneNode): Iterable<Vector> {
  const { shapeWithTextType, width, height, cornerRadius } = node
  for (const command of shapeWithTextGeometry(shapeWithTextType, width, height, cornerRadius)
    .outline) {
    if (command.type !== 'Z') yield command
    if (command.type === 'C') {
      yield { x: command.x1, y: command.y1 }
      yield { x: command.x2, y: command.y2 }
    }
  }
}

/** Where outline view may draw a layer itself, its box included, in its own axes. */
function ownOutlineBounds(r: SkiaRenderer, node: SceneNode): VisualBounds {
  const box = boxOf(node)
  const withPoints = (points: Iterable<Vector>) =>
    unionVisualBounds(box, pointBounds(points)) ?? box
  switch (node.type) {
    case 'TEXT':
      return textBounds(r, node)
    case 'SHAPE_WITH_TEXT':
      return withPoints(shapeWithTextPoints(node))
    case 'VECTOR':
    case 'CONNECTOR':
    case 'ELLIPSE': {
      const saved = geometryBlobBounds(node.fillGeometry)
      const drawn = withPoints(networkPoints(node))
      return unionVisualBounds(drawn, saved && rectToVisualBounds(saved)) ?? drawn
    }
    default:
      return box
  }
}

/**
 * Where outline view may draw a layer and its descendants. Unlike the painted canvas it clips and
 * masks nothing and may show hidden layers, so every descendant counts wherever it lies.
 */
export function outlineSubtreeMeasure(r: SkiaRenderer): SubtreeMeasure {
  return function measure(graph: SceneGraph, node, { preview, measured }): VisualBounds {
    let bounds = ownOutlineBounds(r, node)
    for (const childId of node.childIds) {
      const child = graph.getNode(childId)
      if (!child) continue
      const own = measuredChild(child, measured, () => measure(graph, child, { preview, measured }))
      const placed = mapLayerBounds(getNodeLocalMatrix(projectedNode(child, preview)), own)
      bounds = unionVisualBounds(bounds, placed) ?? bounds
    }
    return bounds
  }
}

function measuredChild(
  child: SceneNode,
  measured: MeasuredSubtrees | undefined,
  measure: () => VisualBounds
): VisualBounds {
  const known = measured?.get(child)
  if (known) return known
  const own = measure()
  measured?.set(child, own)
  return own
}
