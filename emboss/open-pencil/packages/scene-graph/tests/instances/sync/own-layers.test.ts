import { expect, test } from 'bun:test'

import { SceneGraph } from '@open-pencil/scene-graph'
import { migrateInstanceLayers } from '@open-pencil/scene-graph/instances'

/** A card whose instance holds a layer of its own in a nested frame, as documents could before. */
function oldDocument() {
  const graph = new SceneGraph()
  const page = graph.getPages()[0].id
  const card = graph.createNode('COMPONENT', page, { name: 'Card' })
  const body = graph.createNode('FRAME', card.id, { name: 'Body' })
  const title = graph.createNode('TEXT', body.id, { name: 'Title' })
  const instance = graph.createNode('INSTANCE', page, { name: 'Card', componentId: card.id })
  const copy = graph.createNode('FRAME', instance.id, { name: 'Body', componentId: body.id })
  graph.createNode('TEXT', copy.id, { name: 'Title', componentId: title.id })
  // The layer this one copied was deleted from the component before.
  const removed = graph.createNode('RECTANGLE', page)
  const own = graph.createNode('RECTANGLE', copy.id, { name: 'Badge', componentId: removed.id })
  graph.deleteNode(removed.id)
  migrateInstanceLayers(graph)
  const held = () =>
    graph.getChildren(graph.getChildren(instance.id)[0].id).map((node) => node.name)
  return { graph, card, body, title, own, held }
}

test('a layer an instance of an old document holds in a nested frame stays through edits', () => {
  const { graph, card, body, title, own, held } = oldDocument()
  expect(held()).toEqual(['Title', 'Badge'])

  graph.updateNode(body.id, { opacity: 0.5 })
  graph.syncInstances(card.id)
  expect(held()).toEqual(['Title', 'Badge'])

  // The copies still follow the component around it.
  graph.createNode('RECTANGLE', body.id, { name: 'Line' })
  graph.deleteNode(title.id)
  graph.syncInstances(card.id)
  expect(held()).toEqual(['Line', 'Badge'])
  expect(graph.getNode(own.id)?.name).toBe('Badge')
})
