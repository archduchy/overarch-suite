import * as v from 'valibot'

import { SOLIDS } from '@open-pencil/scene-graph/drawing'
import type { Color, Vector } from '@open-pencil/scene-graph/primitives'

import { BLACK } from '#core/constants'
import { graphOf } from '#core/figma-api/graph'
import { drawBlocks, type Block } from '#core/ink/blocks'
import {
  defineTool,
  layoutLength,
  positionInputs,
  toolNumber,
  ToolRefusedError
} from '#core/tools/schema'

import { colorInput, degrees, drawingColor, drawingInputs, drawingParent, share } from './schema'

/** The largest place or size in a scene, in its own units. */
const FARTHEST = 10_000

const units = (description: string, least = -FARTHEST) =>
  toolNumber(
    v.pipe(v.number(), v.minValue(least), v.maxValue(FARTHEST), v.description(description))
  )

const size = (description: string) => v.optional(units(description, 0.001), 1)

const placeInScene = {
  x: units('To the right of the middle'),
  y: v.optional(units('Up from the ground'), 0),
  z: units('Away from the eye')
}

const inputSchema = v.strictObject({
  name: drawingInputs.name,
  parent_id: drawingInputs.parent_id,
  frame: v.pipe(
    v.strictObject({
      ...positionInputs,
      width: layoutLength('Width', 1),
      height: layoutLength('Height', 1)
    }),
    v.description('The part of the picture the scene fills')
  ),
  blocks: v.pipe(
    v.array(
      v.strictObject({
        name: v.optional(v.pipe(v.string(), v.maxLength(200))),
        shape: v.optional(v.picklist(SOLIDS), 'BOX'),
        ...placeInScene,
        width: size('Along x'),
        height: size('Up'),
        depth: size('Along z'),
        turn: v.optional(degrees('Turned on the spot, clockwise from above'), 0),
        color: v.optional(colorInput('Hex'))
      })
    ),
    v.maxLength(200),
    v.description('Solids placed by the middle of their underside, in units of your choice')
  ),
  points: v.optional(
    v.pipe(
      v.array(v.strictObject(placeInScene)),
      v.maxLength(2000),
      v.description('More places in the scene to answer as coordinates of the picture')
    ),
    []
  ),
  eye_height: v.optional(units('How high the eye is over the ground', 0), 1.6),
  distance: v.optional(units('From the eye to the middle of the scene', 0.01), 8),
  turn: v.optional(degrees('Turns the whole scene: 0 looks at its front, 30 at a corner'), 30),
  tilt: v.optional(
    toolNumber(
      v.pipe(
        v.number(),
        v.minValue(-60),
        v.maxValue(60),
        v.description('Looks down (or up): uprights run together too; 0 keeps them upright')
      )
    ),
    0
  ),
  lens: v.optional(
    toolNumber(
      v.pipe(
        v.number(),
        v.minValue(5),
        v.maxValue(120),
        v.description('Width of the view in degrees: 20 flat, 50 natural, 90 dramatic')
      )
    ),
    50
  ),
  horizon: v.optional(share('Where the horizon lies, down from the top of the frame'), 0.4),
  light: v.optional(degrees('Where the light comes from, clockwise from behind the scene'), -130),
  weight: v.optional(layoutLength('Of the lines', 0.1), 1.5),
  line_color: v.optional(colorInput('Hex; black by default')),
  ground: v.optional(
    v.pipe(units('Lines on the ground this far apart, with the horizon; 0 for none', 0)),
    1
  ),
  see_through: v.optional(v.pipe(v.boolean(), v.description('Show the edges behind, too')), false)
})

const BLOCK_COLOR: Color = { r: 0.78, g: 0.83, b: 0.88, a: 1 }

const rounded = ({ x, y }: Vector): Vector => ({
  x: Math.round(x * 100) / 100,
  y: Math.round(y * 100) / 100
})

/** A vanishing point this many frame widths away is as good as none. */
const FAR_AWAY = 50

export const perspectiveBlocks = defineTool({
  name: 'perspective_blocks',
  description:
    'Draw simple 3D blocks in one right perspective, as an under-drawing for objects, furniture, vehicles, and rooms: ink over the corners it answers with draw_ink, then hide or delete the group. Corners run round the underside from the front left, then round the top. Two vanishing points per block guide further lines.',
  execution: { kind: 'sync', mutation: 'document' },
  input: inputSchema,
  execute: (figma, args) => {
    const graph = graphOf(figma)
    const parentId = drawingParent(figma, args.parent_id, 'perspective_blocks')
    const { frame, eye_height: eyeHeight, distance, turn, tilt, lens, horizon } = args
    const settings = { frame, eyeHeight, distance, turn, tilt, lens, horizon }
    const blocks = args.blocks.map((block, index): Block => ({
      ...block,
      name: block.name ?? `Block ${index + 1}`,
      at: { x: block.x, y: block.y, z: block.z },
      color: block.color === undefined ? BLOCK_COLOR : drawingColor(figma, block.color)
    }))
    const from = (args.light * Math.PI) / 180
    const reach = Math.min(40 * args.ground, distance * 1.5)
    if (blocks.length === 0 && args.ground === 0)
      throw new ToolRefusedError('Nothing to draw: give blocks, or lines on the ground')
    const group = graph.createNode('GROUP', parentId, { name: args.name ?? 'Perspective' })
    const { view, placed } = drawBlocks(graph, group.id, settings, blocks, {
      light: { x: Math.sin(from) * 0.8, y: 1.1, z: Math.cos(from) * 0.8 },
      line: args.line_color === undefined ? BLACK : drawingColor(figma, args.line_color),
      weight: args.weight,
      seeThrough: args.see_through,
      ...(args.ground > 0 && { ground: { reach, step: args.ground } })
    })
    const near = (point: Vector | null) =>
      point && Math.abs(point.x - frame.x) < frame.width * FAR_AWAY ? rounded(point) : null
    return {
      results: [{ id: group.id, name: group.name, type: group.type }],
      horizon: Math.round(view.horizon * 100) / 100,
      blocks: placed.map(({ node, corners, vanishing }) => ({
        id: node.id,
        name: node.name,
        corners: corners.map(rounded),
        vanishing: vanishing.map(near)
      })),
      ...(args.points.length > 0 && {
        points: args.points.map((place) => near(view.point(place)))
      })
    }
  }
})
