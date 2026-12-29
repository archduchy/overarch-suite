import type { Vector } from '../primitives'
import { isWholeArc, KAPPA, polygonVertices } from '../shape-vertices'
import type { SceneNode, VectorNetwork, VectorSegment } from '../types'

/** The layer fields that say what a shape's outline is. */
export type ShapeOutlineFields = Pick<
  SceneNode,
  | 'width'
  | 'height'
  | 'pointCount'
  | 'starInnerRadius'
  | 'cornerRadius'
  | 'independentCorners'
  | 'topLeftRadius'
  | 'topRightRadius'
  | 'bottomRightRadius'
  | 'bottomLeftRadius'
  | 'independentStrokeWeights'
  | 'arcData'
>

const STILL: Vector = { x: 0, y: 0 }

const isRectangle = (type?: string) => type === 'RECTANGLE' || type === 'ROUNDED_RECTANGLE'

/** Whether a layer is a shape Figma gives a width profile: a rectangle, ellipse, polygon, or star. */
export function isWidthShape(type?: string): boolean {
  return isRectangle(type) || type === 'ELLIPSE' || type === 'POLYGON' || type === 'STAR'
}

/**
 * Whether a shape's stroke can change width: one with sharp corners and one weight on every side,
 * and a whole ellipse without a hole. Figma documents no widths on rounded corners, arcs, or sides
 * with weights of their own, so those are stroked evenly.
 */
export function hasPlainOutline(shape: Partial<ShapeOutlineFields> & { type?: string }): boolean {
  if (!isWidthShape(shape.type)) return false
  if (shape.type === 'ELLIPSE') {
    const arc = shape.arcData
    return !arc || (arc.innerRadius <= 0 && isWholeArc(arc))
  }
  if (!isRectangle(shape.type)) return !((shape.cornerRadius ?? 0) > 0)
  if (shape.independentStrokeWeights) return false
  const radii = shape.independentCorners
    ? [shape.topLeftRadius, shape.topRightRadius, shape.bottomRightRadius, shape.bottomLeftRadius]
    : [shape.cornerRadius]
  return !radii.some((radius) => (radius ?? 0) > 0)
}

/** One closed path through `vertices`, with a handle out of and into each when given. */
function loopNetwork(vertices: Vector[], handles?: readonly Vector[]): VectorNetwork {
  const segments = vertices.map((_, index): VectorSegment => {
    const end = (index + 1) % vertices.length
    const arriving = handles?.[end]
    return {
      start: index,
      end,
      tangentStart: handles?.[index] ?? STILL,
      tangentEnd: arriving ? { x: -arriving.x, y: -arriving.y } : STILL
    }
  })
  const loops = [[...segments.keys()]]
  return { vertices, segments, regions: [{ windingRule: 'NONZERO', loops }] }
}

/**
 * The outline of a polygon or star, whose mitered corners reach further past its box than the
 * stroke is wide, which a rectangle's never do.
 */
export function pointedNetwork(
  shape: Partial<ShapeOutlineFields> & { type?: string }
): VectorNetwork | null {
  const { type, width, height, pointCount, starInnerRadius } = shape
  if (type !== 'POLYGON' && type !== 'STAR') return null
  if (width === undefined || height === undefined) return null
  if (pointCount === undefined || starInnerRadius === undefined) return null
  return loopNetwork(polygonVertices({ type, width, height, pointCount, starInnerRadius }))
}

/**
 * A shape's outline as the path its width points lie on, running clockwise from where Figma starts
 * it: a rectangle's top left, an ellipse's right, a polygon's or star's top. Null for a shape whose
 * stroke keeps its width.
 */
export function shapeNetwork(
  shape: ShapeOutlineFields & Pick<SceneNode, 'type'>
): VectorNetwork | null {
  if (!hasPlainOutline(shape)) return null
  const { width: w, height: h } = shape
  if (isRectangle(shape.type)) {
    return loopNetwork([
      { x: 0, y: 0 },
      { x: w, y: 0 },
      { x: w, y: h },
      { x: 0, y: h }
    ])
  }
  if (shape.type !== 'ELLIPSE') return loopNetwork(polygonVertices(shape))
  const across = (w / 2) * KAPPA
  const down = (h / 2) * KAPPA
  return loopNetwork(
    [
      { x: w, y: h / 2 },
      { x: w / 2, y: h },
      { x: 0, y: h / 2 },
      { x: w / 2, y: 0 }
    ],
    [
      { x: 0, y: down },
      { x: -across, y: 0 },
      { x: 0, y: -down },
      { x: across, y: 0 }
    ]
  )
}
