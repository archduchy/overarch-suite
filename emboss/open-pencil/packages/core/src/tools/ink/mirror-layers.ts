import * as v from 'valibot'

import { graphOf } from '#core/figma-api/graph'
import { placeFromContainer } from '#core/ink/layers'
import { emptyMirror, mirrorLayers, type Mirrored } from '#core/ink/mirror'
import {
  defineTool,
  layoutLength,
  layoutPosition,
  positionInputs,
  ToolRefusedError
} from '#core/tools/schema'

import { changeableLayer, drawingInputs, drawingParent } from './schema'

export const mirrorLayersTool = defineTool({
  name: 'mirror_layers',
  description:
    'Draw one half and let the other follow, for faces, masks, crests, and vehicles. Mirrors the layers `ids`, or opens an empty drawing over `area`. Draw on in `half` with it as parent_id (coordinates from its top left corner): every change shows on both sides.',
  execution: { kind: 'sync', mutation: 'document' },
  input: v.strictObject({
    name: drawingInputs.name,
    ids: v.optional(
      v.pipe(
        v.array(v.string()),
        v.minLength(1),
        v.maxLength(200),
        v.description('The layers of one half, all in one parent')
      )
    ),
    area: v.optional(
      v.pipe(
        v.strictObject({
          ...positionInputs,
          width: layoutLength('Width of both halves', 2),
          height: layoutLength('Height', 2)
        }),
        v.description('Instead of ids: where the whole drawing goes')
      )
    ),
    parent_id: drawingInputs.parent_id,
    way: v.optional(v.picklist(['LEFT_RIGHT', 'TOP_BOTTOM']), 'LEFT_RIGHT'),
    line: v.optional(
      layoutPosition(
        'Where the mirror stands: x, or y for TOP_BOTTOM; by default at the right or lower edge of the layers'
      )
    )
  }),
  execute: (figma, { name, ids, area, parent_id, way, line }) => {
    const graph = graphOf(figma)
    if (ids) {
      const nodes = ids.map((id) => changeableLayer(figma, id))
      const holder = nodes[0].parentId
      const at =
        line !== undefined && holder && placeFromContainer(graph, holder, { x: line, y: line })
      const own = way === 'LEFT_RIGHT' ? 'x' : 'y'
      return answerOf(
        mirrorLayers(graph, nodes, way, at ? at[own] : undefined, name ?? nodes[0].name)
      )
    }
    if (!area)
      throw new ToolRefusedError('Give the layers of one half as ids, or an area to draw in')
    const parentId = drawingParent(figma, parent_id, 'mirror_layers')
    const place = { ...area, ...placeFromContainer(graph, parentId, area) }
    return answerOf(emptyMirror(graph, parentId, place, way, name ?? 'Mirrored'))
  }
})

function answerOf({ group: { id, name, type }, half, other }: Mirrored) {
  return { results: [{ id, name, type }], half: half.id, mirrored: other.id }
}
