import * as v from 'valibot'

import { graphOf } from '#core/figma-api/graph'
import { putInside } from '#core/ink/inside'
import { defineTool, nodeIdInputSchema } from '#core/tools/schema'

import { changeableLayer } from './schema'

export const drawInside = defineTool({
  name: 'draw_inside',
  description:
    'Keep drawings inside a shape: moves layers into it so that only what lies on the shape shows, over its fill and under its line. Without `ids` it only opens the shape; then pass the `inside` id it answers as parent_id to other tools to draw there. Coordinates stay where they were on the page.',
  execution: { kind: 'sync', mutation: 'document' },
  input: v.strictObject({
    shape_id: v.pipe(
      nodeIdInputSchema,
      v.description('A shape, path, or text, or the group an earlier call made of it')
    ),
    ids: v.optional(
      v.pipe(v.array(v.string()), v.maxLength(200), v.description('Layers to put inside')),
      []
    )
  }),
  execute: (figma, { shape_id, ids }) => {
    const nodes = ids.map((id) => changeableLayer(figma, id))
    const { group, inside } = putInside(graphOf(figma), changeableLayer(figma, shape_id), nodes)
    return { id: group.id, name: group.name, type: group.type, inside: inside.id }
  }
})
