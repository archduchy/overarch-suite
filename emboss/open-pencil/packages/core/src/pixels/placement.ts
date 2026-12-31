import {
  followedDrawing,
  type Fill,
  type SceneGraph,
  type SceneNode
} from '@open-pencil/scene-graph'
import { getWorldMatrix } from '@open-pencil/scene-graph/coordinate'
import { imageFillMatrix, imageSize } from '@open-pencil/scene-graph/images'
import MatrixMath, { type Mat3 } from '@open-pencil/scene-graph/matrix'
import { isAnimatedGIF } from '@open-pencil/scene-graph/media'
import { meshOfPaint } from '@open-pencil/scene-graph/mesh'
import { recipeState, showsRecipe } from '@open-pencil/scene-graph/pictures'
import type { Vector } from '@open-pencil/scene-graph/primitives'
import { shaderOfPaint } from '@open-pencil/scene-graph/shaders'

import { getNodeEditCapability } from '#core/editor/capabilities'

import { pictureStoreOf } from './images'

/** The longest side and the most pixels a picture may have to be painted on. */
export const MAX_PICTURE_SIDE = 16384
export const MAX_PICTURE_PIXELS = 100_000_000

/** The picture a layer shows, which painting works on. */
export interface PictureFill {
  /** Where it is among the layer's fills. */
  index: number
  fill: Fill
  hash: string
}

/**
 * The topmost visible picture among a layer's fills. A shader's or a mesh gradient's frame is an
 * image fill too, but painting on it would be lost with the next frame.
 */
export function pictureFillOf(node: SceneNode): PictureFill | null {
  for (let index = node.fills.length - 1; index >= 0; index--) {
    const fill = node.fills[index]
    if (fill.type !== 'IMAGE' || !fill.visible || !fill.imageHash) continue
    if (shaderOfPaint(node, fill) || meshOfPaint(node, fill)) continue
    return { index, fill, hash: fill.imageHash }
  }
  return null
}

/** Why a picture of this size cannot be painted on, or null when it can. */
export function sizeRefusal(width: number, height: number): string | null {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1) {
    return 'A picture is at least 1 pixel wide and high.'
  }
  if (width > MAX_PICTURE_SIDE || height > MAX_PICTURE_SIDE) {
    return `This picture is too large to edit: at most ${MAX_PICTURE_SIDE} pixels on a side.`
  }
  if (width * height > MAX_PICTURE_PIXELS) {
    return 'This picture is too large to edit: at most 100 million pixels.'
  }
  return null
}

/** Why nothing in this document can be painted on, or null. */
export function documentRefusal(graph: SceneGraph): string | null {
  return followedDrawing(graph) ? 'Pictures cannot be edited while the document is shared.' : null
}

function isLocked(graph: SceneGraph, node: SceneNode): boolean {
  let at: SceneNode | undefined = node
  while (at) {
    if (at.locked) return true
    at = at.parentId ? graph.getNode(at.parentId) : undefined
  }
  return false
}

/** Why a layer's picture cannot be made again after painting on what it is made from, or null. */
export function recipeRefusal(graph: SceneGraph, node: SceneNode): string | null {
  const state = recipeState(node, graph.images)
  if (state === 'newer') {
    return 'This picture was made with a newer version. Flatten it to edit it here.'
  }
  if (state === 'incomplete' && showsStoredRecipe(node)) {
    return 'A part of this picture is missing. Flatten it to edit what is left.'
  }
  return null
}

const showsStoredRecipe = (node: SceneNode): boolean =>
  node.fills.some((fill) => showsRecipe(node, fill))

/** Why the picture of `nodeId` cannot be painted on, or null when it can. */
export function pictureRefusal(graph: SceneGraph, nodeId: string): string | null {
  const shared = documentRefusal(graph)
  if (shared) return shared
  const node = graph.getNode(nodeId)
  if (!node) return 'This layer no longer exists.'
  const picture = pictureFillOf(node)
  if (!picture) return 'This layer shows no picture.'
  if (!getNodeEditCapability(graph, nodeId).editable) {
    return 'This layer belongs to a library. Edit it in the library.'
  }
  if (isLocked(graph, node)) return 'This layer is locked.'
  const unknown = recipeRefusal(graph, node)
  if (unknown) return unknown
  const state = pictureStoreOf(graph)?.get(picture.hash)
  if (state) return sizeRefusal(state.width, state.height)
  const bytes = graph.images.get(picture.hash)
  if (!bytes) return 'The picture is missing from this document.'
  if (picture.fill.animatedImageHash || isAnimatedGIF(bytes)) {
    return 'Moving pictures cannot be edited.'
  }
  const size = imageSize(bytes)
  return size ? sizeRefusal(size.width, size.height) : null
}

/** Maps the pixels of a `width` × `height` picture onto the page, as `fill` places them. */
export function pictureToCanvas(
  graph: SceneGraph,
  node: SceneNode,
  fill: Fill,
  width: number,
  height: number
): Mat3 {
  return MatrixMath.multiply(
    getWorldMatrix(node, graph),
    imageFillMatrix(fill, node, width, height)
  )
}

/** The pixel under `point` of the page; a tiled picture's is the one of the tile it is over. */
export function canvasToPixel(
  matrix: Mat3,
  fill: Fill,
  width: number,
  height: number,
  point: Vector
): Vector {
  const inverse = MatrixMath.invert(matrix)
  if (!inverse) return { x: -1, y: -1 }
  const [x, y] = MatrixMath.mapPoints(inverse, [point.x, point.y])
  if (fill.imageScaleMode !== 'TILE') return { x, y }
  return { x: x - Math.floor(x / width) * width, y: y - Math.floor(y / height) * height }
}

/** A layer's picture and its size in pixels, by which points are found on it. */
interface PlacedPicture {
  readonly nodeId: string
  /** The name its fill shows it by. */
  readonly name: string
  readonly width: number
  readonly height: number
}

function placed(graph: SceneGraph, { nodeId, name, width, height }: PlacedPicture) {
  const node = graph.getNode(nodeId)
  const fill =
    node?.fills.findLast(({ imageHash }) => imageHash === name) ??
    (node && pictureFillOf(node)?.fill)
  return node && fill ? { matrix: pictureToCanvas(graph, node, fill, width, height), fill } : null
}

/** Where a point of the page lands on the picture, in pixels; outside it for one beside it. */
export function pixelPoint(graph: SceneGraph, picture: PlacedPicture, point: Vector): Vector {
  const at = placed(graph, picture)
  if (!at) return { x: -1, y: -1 }
  return canvasToPixel(at.matrix, at.fill, picture.width, picture.height, point)
}

/** Where a pixel of the picture is on the page. */
export function canvasPoint(graph: SceneGraph, picture: PlacedPicture, point: Vector): Vector {
  const at = placed(graph, picture)
  if (!at) return { x: 0, y: 0 }
  const [x, y] = MatrixMath.mapPoints(at.matrix, [point.x, point.y])
  return { x, y }
}
