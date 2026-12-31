import * as v from 'valibot'

import { graphOf } from '#core/figma-api/graph'
import { tracePicture } from '#core/ink/trace'
import { pictureTarget, pixelsOf } from '#core/tools/pixels/run/target'
import { defineTool, nodeIdInputSchema, toolNumber } from '#core/tools/schema'

import { changeableLayer } from './schema'

export const tracePictureTool = defineTool({
  name: 'trace_picture',
  description:
    'Trace a picture into clean vector shapes of few colours with few points, in a group over it: a scanned drawing, a logo, flat art. One layer for each colour, thin lines on top; each reaches under the next, so no gaps show. Black line art: colors 2, background false. Photos come out as posters. The picture is hidden, not deleted.',
  execution: { kind: 'async', mutation: 'document' },
  input: v.strictObject({
    id: v.pipe(nodeIdInputSchema, v.description('A layer with a picture')),
    colors: v.optional(
      toolNumber(
        v.pipe(
          v.number(),
          v.integer(),
          v.minValue(1),
          v.maxValue(48),
          v.description('The most colours; colours that look alike count as one')
        )
      ),
      8
    ),
    tolerance: v.optional(
      toolNumber(
        v.pipe(
          v.number(),
          v.minValue(0.2),
          v.maxValue(20),
          v.description(
            'How far outlines may stray in pixels of the picture; more gives fewer points'
          )
        )
      ),
      0.7
    ),
    smallest: v.optional(
      toolNumber(
        v.pipe(
          v.number(),
          v.minValue(1),
          v.maxValue(100_000),
          v.description('Specks of fewer pixels are left out')
        )
      ),
      16
    ),
    background: v.optional(
      v.pipe(v.boolean(), v.description("Draw the colour round the picture's edge too")),
      true
    ),
    split: v.optional(
      v.pipe(v.boolean(), v.description('A layer for each shape instead of each colour')),
      false
    ),
    keep_picture: v.optional(
      v.pipe(v.boolean(), v.description('Leave the picture showing under the shapes')),
      false
    )
  }),
  execute: async (figma, { id, keep_picture, ...options }) => {
    const graph = graphOf(figma)
    const target = pictureTarget(figma, id)
    changeableLayer(figma, id)
    const grid = await graph.waitOutsideEdit(pixelsOf(target))
    const { group, layers, points } = tracePicture(
      graph,
      target.node,
      target.picture,
      grid,
      options
    )
    if (!keep_picture) graph.updateNode(id, { visible: false })
    return {
      id: group.id,
      name: group.name,
      points,
      results: layers.map((layer) => ({ id: layer.id, name: layer.name, type: layer.type }))
    }
  }
})
