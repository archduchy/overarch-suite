/** Where a walk down the layer tree places each layer on the page, and which land off screen. */
import type { SceneNode } from '@open-pencil/scene-graph'
import { getNodeLocalMatrix, isTransformed } from '@open-pencil/scene-graph/coordinate'
import type { VisualBounds } from '@open-pencil/scene-graph/geometry'
import Matrix, { type Mat3 } from '@open-pencil/scene-graph/matrix'

import { projectedNode, type RotationPreview } from '#core/geometry'

import type { SkiaRenderer } from './skia'
import { mapLayerBounds } from './visual-bounds'

/**
 * The frame a node's children are placed in, composed on the way down: null while every ancestor
 * is an unrotated, unflipped translation, which `absX`/`absY` carry more cheaply; from the first
 * transformed layer on, its world matrix, so no node below it walks to the root to find its own.
 */
export function childFrame(
  frame: Mat3 | null,
  node: SceneNode,
  parentAbsX: number,
  parentAbsY: number,
  preview?: RotationPreview | null
): Mat3 | null {
  const projected = projectedNode(node, preview)
  if (frame) return Matrix.multiply(frame, getNodeLocalMatrix(projected))
  if (!isTransformed(projected)) return null
  return Matrix.multiply(Matrix.translated(parentAbsX, parentAbsY), getNodeLocalMatrix(projected))
}

/** The node's world matrix from its frame, or from its absolute position when it has none. */
export function worldMatrixIn(
  frame: Mat3 | null,
  node: SceneNode,
  parentAbsX: number,
  parentAbsY: number,
  preview?: RotationPreview | null
): Mat3 {
  return (
    childFrame(frame, node, parentAbsX, parentAbsY, preview) ??
    Matrix.translated(parentAbsX + node.x, parentAbsY + node.y)
  )
}

/**
 * Whether `own`, bounds in the node's own axes, lies outside the viewport grown by `margin` page
 * units once the node is placed at `absX`, `absY` or in `frame`.
 */
export function landsOffScreen(
  r: Pick<SkiaRenderer, 'worldViewport'>,
  node: SceneNode,
  own: VisualBounds,
  absX: number,
  absY: number,
  frame: Mat3 | null,
  preview?: RotationPreview | null,
  margin = 0
): boolean {
  const bounds =
    frame || isTransformed(projectedNode(node, preview))
      ? mapLayerBounds(worldMatrixIn(frame, node, absX - node.x, absY - node.y, preview), own)
      : {
          minX: absX + own.minX,
          minY: absY + own.minY,
          maxX: absX + own.maxX,
          maxY: absY + own.maxY
        }
  const vp = r.worldViewport
  return (
    bounds.minX > vp.x + vp.w + margin ||
    bounds.minY > vp.y + vp.h + margin ||
    bounds.maxX < vp.x - margin ||
    bounds.maxY < vp.y - margin
  )
}
