import * as v from 'valibot'

import {
  bending,
  enveloping,
  mostBend,
  pinching,
  waving,
  type Deformation
} from '@open-pencil/scene-graph/drawing'
import type { Rect } from '@open-pencil/scene-graph/primitives'

import { graphOf } from '#core/figma-api/graph'
import { drawingRenderer } from '#core/ink/renderer'
import { warpTogether } from '#core/ink/warp'
import { defineTool, layoutLength, toolNumber, ToolRefusedError } from '#core/tools/schema'

import { changeableLayer, degrees, layerIdsSchema, placeSchema, share } from './schema'

const axisSchema = v.optional(v.picklist(['HORIZONTAL', 'VERTICAL']), 'HORIZONTAL')

const edgeSchema = v.pipe(v.array(placeSchema), v.minLength(2), v.maxLength(100))

const warpSchema = v.variant('kind', [
  v.strictObject({
    kind: v.literal('BEND'),
    degrees: degrees(
      'How far it turns from end to end: 180 is half a ring, middle up; below 0 down'
    ),
    axis: axisSchema
  }),
  v.strictObject({
    kind: v.literal('PINCH'),
    amount: toolNumber(
      v.pipe(
        v.number(),
        v.minValue(-1),
        v.maxValue(0.9),
        v.description('Above 0 draws in, below 0 blows up')
      )
    ),
    at: v.optional(v.pipe(placeSchema, v.description('The middle, by default that of the layers'))),
    radius: v.optional(layoutLength('How far it reaches, by default to their corners', 1))
  }),
  v.strictObject({
    kind: v.literal('WAVE'),
    height: layoutLength('How far it goes up and down'),
    count: v.optional(
      toolNumber(v.pipe(v.number(), v.minValue(0.1), v.maxValue(50), v.description('Waves'))),
      1
    ),
    start: v.optional(share('Where in a wave it begins'), 0),
    axis: axisSchema
  }),
  v.pipe(
    v.strictObject({
      kind: v.literal('ENVELOPE'),
      top: v.pipe(edgeSchema, v.description('From left to right')),
      bottom: v.pipe(edgeSchema, v.description('From left to right')),
      left: v.optional(v.pipe(edgeSchema, v.description('From top to bottom'))),
      right: v.optional(v.pipe(edgeSchema, v.description('From top to bottom')))
    }),
    v.description('The box of the layers drawn into four edges, each a smooth line through points')
  )
])

type Warp = v.InferOutput<typeof warpSchema>

/** The most parts the longer side of the layers is divided into where a warp is smooth. */
const PARTS = 12

/** How a warp moves places of `box`, and the longest line that still follows it. */
function deformation(box: Rect, warp: Warp): { map: Deformation; longest: number } {
  const longest = Math.max(box.width, box.height, 1) / PARTS
  switch (warp.kind) {
    case 'BEND': {
      const most = mostBend(box, warp.axis)
      if (Math.abs(warp.degrees) > most)
        throw new ToolRefusedError(
          `These layers are too thick for that bend: they fold over beyond ${Math.floor(most)} degrees`
        )
      return { map: bending(box, warp.axis, warp.degrees), longest }
    }
    case 'WAVE': {
      const length = (warp.axis === 'HORIZONTAL' ? box.width : box.height) / warp.count
      const map = waving(box, warp.axis, { ...warp, phase: warp.start })
      return { map, longest: Math.max(1, Math.min(longest, length / 8)) }
    }
    case 'PINCH': {
      const at = warp.at ?? { x: box.x + box.width / 2, y: box.y + box.height / 2 }
      const { radius } = warp
      const reach = radius ?? Math.max(1, Math.hypot(box.width, box.height) / 2)
      return { map: pinching(at, reach, warp.amount), longest: Math.min(longest, reach / 6) }
    }
    case 'ENVELOPE':
      return { map: enveloping(box, warp), longest }
  }
}

export const warpLayers = defineTool({
  name: 'warp_layers',
  description:
    'Bend, pinch, or wave layers together, or draw them into an envelope of four edges: a banner, a flag, a label round a can, a word that bulges. Groups keep their layers. Shapes and text become vectors; duplicate them first to keep the originals. Coordinates are those of the frame or page round the first layer. Line weights stay.',
  execution: { kind: 'async', mutation: 'document' },
  input: v.strictObject({
    ids: v.pipe(layerIdsSchema, v.description('Groups or layers, bent as one')),
    warp: warpSchema
  }),
  execute: async (figma, { ids, warp }) => {
    const nodes = ids.map((id) => changeableLayer(figma, id))
    const renderer = await drawingRenderer(figma, nodes)
    const {
      nodes: bent,
      left,
      pictures
    } = warpTogether(graphOf(figma), renderer, nodes, (box) => deformation(box, warp))
    return {
      results: bent.map(({ id, name, type }) => ({ id, name, type })),
      ...(left.length > 0 && { not_bent: left }),
      ...(pictures.length > 0 && { picture_not_bent: pictures })
    }
  }
})
