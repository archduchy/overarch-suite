import * as v from 'valibot'

import { BLACK } from '#core/constants'
import { graphOf } from '#core/figma-api/graph'
import { outlineTogether } from '#core/ink/group-outline'
import { drawingRenderer } from '#core/ink/renderer'
import { defineTool, layoutLength } from '#core/tools/schema'

import { changeableLayer, colorInput, drawingColor, layerIdsSchema } from './schema'

export const outlineGroup = defineTool({
  name: 'outline_group',
  description:
    'Draw one outline round everything a group (or several layers) shows together, as a vector layer behind it: a sticker edge or the heavy line round a character. Run it again on the same group after changing the art and it replaces the old outline.',
  execution: { kind: 'async', mutation: 'document' },
  input: v.strictObject({
    ids: v.pipe(layerIdsSchema, v.description('One group, or layers of one parent')),
    weight: v.optional(layoutLength('How far the outline reaches out', 0.1), 6),
    color: v.optional(colorInput('Hex; black by default')),
    gap: v.optional(layoutLength('Empty room between the art and the outline'), 0),
    corners: v.optional(v.picklist(['ROUND', 'MITER', 'BEVEL']), 'ROUND'),
    fill_holes: v.optional(
      v.pipe(v.boolean(), v.description('Fill openings in the art too, as a sticker does')),
      false
    )
  }),
  execute: async (figma, { ids, weight, color, gap, corners, fill_holes }) => {
    const graph = graphOf(figma)
    const nodes = ids.map((id) => changeableLayer(figma, id))
    const { node, skipped } = outlineTogether(graph, await drawingRenderer(figma, nodes), nodes, {
      name: `${nodes.length === 1 ? nodes[0].name : 'Group'} outline`,
      weight,
      gap,
      join: corners,
      fillHoles: fill_holes,
      color: color === undefined ? BLACK : drawingColor(figma, color)
    })
    const { id, name, type } = node
    return {
      results: [{ id, name, type }],
      ...(skipped.length > 0 && { without_outline: skipped })
    }
  }
})
