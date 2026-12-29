import { getNodeLocalMatrix } from '../coordinate'
import type { SceneGraph } from '../graph'
import { imageFillMatrix } from '../images'
import { recapturedAspectRatio } from '../layout/aspect-ratio'
import { axisSizing, axisSizingUpdates } from '../layout/relative'
import MatrixMath, { type Mat3 } from '../matrix'
import type { Rect, Size } from '../primitives'
import { resizedGeometryChanges } from '../resize'
import type { Fill, SceneNode } from '../types'

/** Layers a crop gives a new shape: a plain box or ellipse. Any other keeps the one it has. */
const RESHAPED_TYPES: ReadonlySet<SceneNode['type']> = new Set([
  'RECTANGLE',
  'ROUNDED_RECTANGLE',
  'ELLIPSE',
  'FRAME'
])

/**
 * Whether cropping gives the layer the crop's shape. A layer with layers inside, a drawn shape, a
 * size a variable or a limit sets, and a layer inside an instance keep their size, so the crop
 * keeps their shape instead.
 */
export function cropReshapesLayer(graph: SceneGraph, node: SceneNode): boolean {
  const { minWidth, maxWidth, minHeight, maxHeight, boundVariables } = node
  return (
    RESHAPED_TYPES.has(node.type) &&
    node.childIds.length === 0 &&
    [minWidth, maxWidth, minHeight, maxHeight].every((limit) => limit === null) &&
    !('width' in boundVariables) &&
    !('height' in boundVariables) &&
    !(node.parentId && graph.closest(node.parentId, (layer) => layer.type === 'INSTANCE'))
  )
}

/** Where `fill` draws a picture of `picture` pixels on the layer. A tiled one starts as Fill does. */
export function pictureMatrix(fill: Fill, node: Size, picture: Size): Mat3 {
  const placed: Fill = fill.imageScaleMode === 'TILE' ? { ...fill, imageScaleMode: 'FILL' } : fill
  return imageFillMatrix(placed, node, picture.width, picture.height)
}

/** The box around the whole picture, in the layer's own coordinates. */
export function pictureBounds(matrix: Mat3, picture: Size): Rect {
  const { width, height } = picture
  const [x0, y0, x1, y1, x2, y2, x3, y3] = MatrixMath.mapPoints(matrix, [
    0,
    0,
    width,
    0,
    width,
    height,
    0,
    height
  ])
  const [x, y] = [Math.min(x0, x1, x2, x3), Math.min(y0, y1, y2, y3)]
  return {
    x,
    y,
    width: Math.max(x0, x1, x2, x3) - x,
    height: Math.max(y0, y1, y2, y3) - y
  }
}

/** Below this difference between its two scales, a picture does not look stretched. */
const LEAST_STRETCH = 0.01

/** How large `matrix` draws a picture's own pixels, along its width and its height. */
function pictureScales([m00, m01, , m10, m11]: Mat3): [across: number, down: number] {
  return [Math.hypot(m00, m10), Math.hypot(m01, m11)]
}

/**
 * Whether `matrix` draws the picture out of its proportions, as a cropped one is after its layer
 * was made wider or taller: a crop is a share of the layer, so the picture stretches with it.
 */
export function isPictureStretched(matrix: Mat3): boolean {
  const [across, down] = pictureScales(matrix)
  return Math.abs(across - down) > LEAST_STRETCH * Math.max(across, down)
}

/**
 * `matrix` with the picture back in its proportions, around the same point in the middle of the
 * layer. The shorter scale grows to the longer, so the picture still covers what it covered.
 */
export function unstretchedMatrix(matrix: Mat3, node: Size): Mat3 {
  const [across, down] = pictureScales(matrix)
  const inverse = MatrixMath.invert(matrix)
  if (!inverse || !(across > 0) || !(down > 0)) return matrix
  const largest = Math.max(across, down)
  const middle = MatrixMath.mapPoint(inverse, { x: node.width / 2, y: node.height / 2 })
  return MatrixMath.multiply(
    matrix,
    MatrixMath.translated(middle.x, middle.y),
    MatrixMath.scaled(largest / across, largest / down),
    MatrixMath.translated(-middle.x, -middle.y)
  )
}

/**
 * The fill that shows only what `matrix` puts inside `crop`, a box in the layer's own
 * coordinates. Null when the picture is drawn so flat that no crop of it can be told.
 */
export function croppedFill(fill: Fill, matrix: Mat3, picture: Size, crop: Rect): Fill | null {
  const inverse = MatrixMath.invert(matrix)
  if (!inverse || !(crop.width > 0) || !(crop.height > 0)) return null
  const transform = MatrixMath.multiply(
    MatrixMath.scaled(1 / picture.width, 1 / picture.height),
    inverse,
    MatrixMath.translated(crop.x, crop.y),
    MatrixMath.scaled(crop.width, crop.height)
  )
  return {
    ...fill,
    imageScaleMode: 'CROP',
    imageTransform: MatrixMath.toAffine(transform)
  }
}

/** The place that keeps the point `crop` starts at where it is, however the layer is turned. */
function croppedPosition(node: SceneNode, crop: Rect): Pick<SceneNode, 'x' | 'y'> {
  const corner = MatrixMath.mapPoint(getNodeLocalMatrix(node), crop)
  const offset = MatrixMath.mapPoint(
    getNodeLocalMatrix({ ...node, width: crop.width, height: crop.height }, { x: 0, y: 0 }),
    { x: 0, y: 0 }
  )
  return { x: corner.x - offset.x, y: corner.y - offset.y }
}

/**
 * The changes that crop fill `index` of `node` to `crop`, a box in the layer's own coordinates.
 * The picture itself stays whole, so a later crop can show more of it again. What stays visible
 * stays where it is on the canvas when the layer takes the crop's shape; auto layout places the
 * layer as it does any other, at a fixed size. `matrix` says where the picture is drawn, when that
 * is not where the fill draws it now.
 */
export function cropChanges(
  graph: SceneGraph,
  node: SceneNode,
  index: number,
  picture: Size,
  crop: Rect,
  matrix?: Mat3
): Partial<SceneNode> | null {
  const fill = node.fills.at(index)
  if (!fill) return null
  const cropped = croppedFill(fill, matrix ?? pictureMatrix(fill, node, picture), picture, crop)
  if (!cropped) return null
  const fills = node.fills.with(index, cropped)
  if (!cropReshapesLayer(graph, node)) return { fills }
  const { width, height } = crop
  return {
    ...(['HORIZONTAL', 'VERTICAL'] as const).reduce<Partial<SceneNode>>(
      (changes, axis) =>
        axisSizing(graph, node, axis) === 'FIXED'
          ? changes
          : { ...changes, ...axisSizingUpdates(graph, node, axis, 'FIXED') },
      {}
    ),
    ...resizedGeometryChanges(node, node, width, height),
    ...recapturedAspectRatio(node, width, height),
    ...croppedPosition(node, crop),
    width,
    height,
    fills
  }
}
