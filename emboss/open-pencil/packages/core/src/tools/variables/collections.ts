import * as v from 'valibot'

import { graphOf } from '#core/figma-api/graph'
import { collectionInputSchema, defineTool } from '#core/tools/schema'

import { collectionNamed, liveCollectionNamed } from './lookup'

export const listCollections = defineTool({
  name: 'list_collections',
  description: 'List all variable collections.',
  execution: { kind: 'sync', mutation: 'none' },
  input: v.strictObject({}),
  execute: (figma) => {
    const collections = graphOf(figma).getLiveCollections()
    return { count: collections.length, collections }
  }
})

export const getCollection = defineTool({
  name: 'get_collection',
  description: 'Get a variable collection by ID or name.',
  execution: { kind: 'sync', mutation: 'none' },
  exposure: { webmcp: false },
  input: v.strictObject({
    id: collectionInputSchema
  }),
  execute: (figma, { id }) => collectionNamed(graphOf(figma), id)
})

export const createCollection = defineTool({
  name: 'create_collection',

  description: 'Create a new variable collection.',
  execution: { kind: 'sync', mutation: 'document' },
  input: v.strictObject({
    name: v.pipe(v.string(), v.description('Collection name'))
  }),
  execute: (figma, { name }) => {
    return graphOf(figma).variableCollections.get(figma.variables.createVariableCollection(name).id)
  }
})

export const deleteCollection = defineTool({
  name: 'delete_collection',

  description: 'Delete a variable collection and all its variables.',
  execution: { kind: 'sync', mutation: 'document' },
  input: v.strictObject({
    id: collectionInputSchema
  }),
  execute: (figma, args) => {
    const { id } = liveCollectionNamed(graphOf(figma), args.id)
    figma.variables.getVariableCollectionById(id)?.remove()
    return { deleted: id }
  }
})
