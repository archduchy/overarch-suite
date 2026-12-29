import * as v from 'valibot'

import { layerTypeOptions } from '#core/editor/structure/layer-type'
import { nodeIdInputSchema } from '#core/tools/schema'

import { defineEditorTool } from './define'
import { layerOf, layersOf } from './layers'
import { layerIdsSchema, nameSchema } from './schema'

const LAYER_TYPES = ['FRAME', 'GROUP', 'SECTION'] as const

export const convertNodeType = defineEditorTool({
  name: 'convert_node_type',
  description:
    'Turn a frame, group, or section into another of the three in place. It keeps its ID, ' +
    'children, and position.',
  input: v.strictObject({ id: nodeIdInputSchema, type: v.picklist(LAYER_TYPES) }),
  run(editor, { id, type }) {
    const node = layerOf(editor, id)
    const options = layerTypeOptions(editor.graph, node)
    if (node.type !== type) {
      if (LAYER_TYPES.every((entry) => entry !== node.type))
        throw new Error(`${node.name} is a ${node.type}; only frames, groups, and sections convert`)
      if (!options[type]) {
        const possible = LAYER_TYPES.filter((entry) => options[entry] && entry !== node.type)
        throw new Error(
          `${node.name} cannot become a ${type} here; it can be: ${possible.join(', ') || 'nothing else'}`
        )
      }
      editor.convertLayerType(id, type)
      if (layerOf(editor, id).type !== type)
        throw new Error(`${node.name} could not become a ${type}`)
    }
    return { id, type }
  }
})

export const wrapNodes = defineEditorTool({
  name: 'wrap_nodes',
  description:
    'Put layers in a new container where they stand: a frame, an auto layout frame whose ' +
    'direction, gap, and padding follow how they are placed, a section, or a mask group in ' +
    'which the bottom layer masks the others. The layers keep their IDs, as the children of the ' +
    'new container. group_nodes makes a plain group.',
  input: v.strictObject({
    ids: layerIdsSchema,
    container: v.picklist(['frame', 'auto_layout', 'section', 'mask']),
    name: v.optional(nameSchema)
  }),
  run(editor, { ids, container, name }) {
    const nodes = layersOf(editor, ids)
    if (container === 'mask' && nodes.length < 2)
      throw new Error('A mask needs the masking layer and at least one layer to mask')
    if (container === 'section' && !editor.canWrapInSection(nodes))
      throw new Error('A section holds layers that sit together on a page or in a section')
    const wrap = {
      frame: () => editor.frameLayers(nodes),
      auto_layout: () => editor.wrapLayersInAutoLayout(nodes),
      section: () => editor.wrapLayersInSection(nodes),
      mask: () => editor.maskLayers(nodes)
    }[container]
    const made = [wrap() ?? []].flat()
    if (made.length === 0) throw new Error('These layers cannot be wrapped together')
    if (name !== undefined) for (const id of made) editor.renameNode(id, name.trim())
    return {
      results: made.map((id) => {
        const { type, childIds, name: called } = layerOf(editor, id)
        return { id, type, name: called, children: childIds }
      })
    }
  }
})
