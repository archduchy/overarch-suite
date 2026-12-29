import * as v from 'valibot'

import type { VariableCollection } from '@open-pencil/scene-graph'

import type { FigmaAPI } from '#core/figma-api'
import { graphOf } from '#core/figma-api/graph'
import {
  collectionInputSchema,
  defineTool,
  nodeIdInputSchema,
  nodeNotFound
} from '#core/tools/schema'

import { collectionNamed, modeNamed } from './lookup'

function modeName(collection: VariableCollection, modeId: string): string | null {
  return collection.modes.find((mode) => mode.modeId === modeId)?.name ?? null
}

export const setVariableMode = defineTool({
  name: 'set_variable_mode',
  description:
    'Show layers in a mode of a variable collection, such as a frame in the Dark mode of a "Theme" ' +
    'collection, as the Appearance panel does. Children inherit the mode unless they set their own. ' +
    'Pass mode null to clear it, so the layers inherit their parent’s mode again.',
  execution: { kind: 'sync', mutation: 'properties' },
  input: v.strictObject({
    ids: v.pipe(v.array(nodeIdInputSchema), v.minLength(1), v.description('Layer or page IDs')),
    collection: collectionInputSchema,
    mode: v.pipe(
      v.nullable(v.string()),
      v.description('Mode ID or name, such as "Dark"; null inherits the parent’s mode')
    )
  }),
  execute: (figma, args) => {
    const collection = collectionNamed(graphOf(figma), args.collection)
    const modeId = args.mode === null ? null : modeNamed(collection, args.mode).modeId
    const nodes = args.ids.map((id) => figma.getNodeById(id))
    const missing = args.ids.filter((_, index) => !nodes[index])
    if (missing.length > 0) return { error: `Nodes not found: ${missing.join(', ')}` }
    for (const node of nodes) {
      if (!node) continue
      if (modeId === null) node.clearExplicitVariableModeForCollection(collection.id)
      else node.setExplicitVariableModeForCollection(collection.id, modeId)
    }
    return {
      ids: args.ids,
      collection_id: collection.id,
      mode_id: modeId,
      mode: modeId === null ? null : modeName(collection, modeId)
    }
  }
})

function layerModes(figma: FigmaAPI, id: string) {
  const graph = graphOf(figma)
  const node = graph.getNode(id)
  if (!node) return null
  return graph.getLiveCollections().map((collection) => {
    const own = node.variableModes[collection.id]
    const modeId = graph.getNodeVariableModeId(id, collection.id)
    return {
      collection_id: collection.id,
      collection: collection.name,
      mode_id: modeId,
      mode: modeName(collection, modeId),
      inherited: !own,
      modes: collection.modes.map((mode) => ({ id: mode.modeId, name: mode.name }))
    }
  })
}

export const getVariableModes = defineTool({
  name: 'get_variable_modes',
  description:
    'Get the mode a layer shows for each variable collection, such as its theme: its own, or ' +
    'inherited from its parent or the page when inherited is true.',
  execution: { kind: 'sync', mutation: 'none' },
  input: v.strictObject({ id: nodeIdInputSchema }),
  execute: (figma, { id }) => {
    const modes = layerModes(figma, id)
    if (!modes) return nodeNotFound(id)
    return { id, modes }
  }
})
