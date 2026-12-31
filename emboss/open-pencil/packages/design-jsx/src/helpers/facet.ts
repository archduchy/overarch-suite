import * as v from 'valibot'

import { facets } from '@open-pencil/scene-graph/drawing'
import type { Color } from '@open-pencil/scene-graph/primitives'

import { parseScriptInput } from '../schema'
import { toColor, type PaintColor } from './paints'
import { colorSchema } from './schema'

const MOST_POINTS = 1000

/** One piece of a `<Vector>`'s `paths`, with its own flat colour. */
export interface FacetPath {
  windingRule: 'NONZERO'
  data: string
  fill: Color
}

export interface FacetOptions {
  /** The pieces as indices of their corners, in order; the triangles between the points by default. */
  faces?: (readonly number[])[]
}

const facetSchema = v.pipe(
  v.object({
    points: v.pipe(
      v.array(v.tuple([v.pipe(v.number(), v.finite()), v.pipe(v.number(), v.finite())])),
      v.minLength(3),
      v.maxLength(MOST_POINTS)
    ),
    colors: v.array(colorSchema),
    faces: v.optional(
      v.pipe(
        v.array(v.pipe(v.array(v.pipe(v.number(), v.integer(), v.minValue(0))), v.minLength(3))),
        v.minLength(1),
        v.maxLength(2 * MOST_POINTS)
      )
    )
  }),
  v.check(
    ({ points, colors, faces }) => colors.length === (faces ?? points).length,
    'Expected a colour for each point, or for each face when faces are given'
  ),
  v.check(
    ({ points, faces = [] }) => faces.every((face) => face.every((at) => at < points.length)),
    'Expected faces to name points by their index'
  )
)

/**
 * Flat-coloured pieces with straight sides and no gaps between them, for a `<Vector>`'s `paths`,
 * such as `<Vector paths={facet([[0, 0], [80, 0], [40, 70]], ['#fff', '#8bf', '#36c'])} />`.
 */
export function facet(
  points: (readonly [number, number])[],
  colors: PaintColor[],
  options: FacetOptions = {}
): FacetPath[] {
  const parsed = parseScriptInput(
    "facet() expects points and colours, such as facet([[0, 0], [80, 0], [40, 70]], ['#fff', '#8bf', '#36c'])",
    facetSchema,
    { points, colors, faces: options.faces }
  )
  const places = parsed.points.map(([x, y]) => ({ x, y }))
  return facets(places, parsed.colors.map(toColor), parsed.faces).map(({ outline, color }) => ({
    windingRule: 'NONZERO',
    data: `M${outline.map(({ x, y }) => `${x} ${y}`).join('L')}Z`,
    fill: color
  }))
}
