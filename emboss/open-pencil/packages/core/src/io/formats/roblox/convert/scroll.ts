import type { SceneGraph, SceneNode } from '@open-pencil/scene-graph'
import type { Rect } from '@open-pencil/scene-graph/primitives'

import { ROBLOX_ENUMS } from '#core/io/formats/roblox/file/enums'
import { bool, int, shares, token } from '#core/io/formats/roblox/file/values'
import type { RobloxObject } from '#core/io/formats/roblox/types'
import { scrollRange } from '#core/prototype/scroll'

import { placementOf, type Clip } from './place'

/** Whether a frame scrolls, in a way Roblox's scrolling frames can: they clip upright boxes. */
export const scrollsUpright = (graph: SceneGraph, node: SceneNode) =>
  node.scrollDirection !== 'NONE' &&
  placementOf(graph, node)?.rotation === 0 &&
  node.width > 0 &&
  node.height > 0

/**
 * How what scrolls is clipped, wherever it is at the moment: Roblox does it for upright boxes, and
 * a turned one becomes a picture to be clipped as well.
 */
export const SCROLLED_CLIP: Clip = {
  bounds: { minX: 0, minY: 0, maxX: 0, maxY: 0 },
  radii: [0, 0, 0, 0],
  upright: true,
  toLocal: [1, 0, 0, 0, 1, 0, 0, 0, 1]
}

const DIRECTIONS = {
  HORIZONTAL: ROBLOX_ENUMS.ScrollingDirection.X,
  VERTICAL: ROBLOX_ENUMS.ScrollingDirection.Y,
  BOTH: ROBLOX_ENUMS.ScrollingDirection.XY
} as const

/** Makes `object`, a frame's box, scroll as the frame does; what it holds is placed in the canvas. */
export function scrollObject(graph: SceneGraph, node: SceneNode, object: RobloxObject): Rect {
  const { box } = object
  const range = scrollRange(graph, node)
  const canvas = { ...box, width: box.width + range.x, height: box.height + range.y }
  if (node.scrollDirection === 'NONE') return canvas
  object.className = 'ScrollingFrame'
  object.list = { items: [], content: canvas, canvas }
  Object.assign(object.properties, {
    CanvasSize: shares(canvas.width / box.width, canvas.height / box.height),
    ClipsDescendants: bool(true),
    // The design shows no bar.
    ScrollBarThickness: int(0),
    ScrollingDirection: token(DIRECTIONS[node.scrollDirection])
  })
  return canvas
}
