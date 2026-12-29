import { WIDTH_PROFILE, enumProp } from '#design-jsx/enums'
import * as v from 'valibot'

import type { SceneGraph, SceneNode } from '@open-pencil/scene-graph'
import {
  canVaryWidth,
  MAX_SIDE_WIDTH,
  MAX_WIDTH_POINTS,
  pathWidthPoints,
  profileWidthPoints,
  widthNetwork,
  widthPointChanges,
  type PathWidth
} from '@open-pencil/scene-graph/stroke-widths'

import { parseScriptInput } from '../schema'

const sideSchema = v.pipe(v.number(), v.minValue(0), v.maxValue(MAX_SIDE_WIDTH))
const place = {
  position: v.pipe(v.number(), v.minValue(0), v.maxValue(1)),
  path: v.optional(v.pipe(v.number(), v.integer(), v.minValue(0)))
}

/** Widths are in parts of the stroke's: 1 is all of it, half on each side. */
const widthStopSchema = v.union([
  v.strictObject({
    ...place,
    width: v.pipe(v.number(), v.minValue(0), v.maxValue(2 * MAX_SIDE_WIDTH))
  }),
  v.strictObject({ ...place, left: sideSchema, right: sideSchema })
])

/** A place along a stroke and how wide it is there, in all or on each side of the path. */
export type StrokeWidthStop = v.InferOutput<typeof widthStopSchema>

const widthPropsSchema = v.object({
  strokeWidthProfile: v.optional(
    v.union([
      enumProp(WIDTH_PROFILE),
      v.pipe(v.array(widthStopSchema), v.maxLength(MAX_WIDTH_POINTS))
    ])
  )
})

function pathWidth({ position, path, ...sides }: StrokeWidthStop): PathWidth {
  const [ascent, descent] =
    'width' in sides ? [sides.width / 2, sides.width / 2] : [sides.left, sides.right]
  return { position, path, ascent, descent }
}

/**
 * Gives a layer the widths `strokeWidthProfile` says its stroke has, once its path is in place. A
 * layer whose stroke keeps one width, as a frame's or a rounded shape's does, is left as it is.
 */
export function placeStrokeWidths(
  graph: SceneGraph,
  node: SceneNode,
  props: Record<string, unknown>
): void {
  if (props.strokeWidthProfile === undefined) return
  const { strokeWidthProfile: widths } = parseScriptInput(
    `Invalid <${node.type}> props`,
    widthPropsSchema,
    { strokeWidthProfile: props.strokeWidthProfile }
  )
  const network = widthNetwork(node)
  if (widths === undefined || !network || !canVaryWidth(network)) return
  const points =
    typeof widths === 'string'
      ? profileWidthPoints(network, widths)
      : pathWidthPoints(network, widths.map(pathWidth))
  graph.updateNode(node.id, widthPointChanges(node, points))
}
