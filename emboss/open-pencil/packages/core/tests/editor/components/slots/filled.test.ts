import { expect, test } from 'bun:test'

import { createEditor } from '@open-pencil/core'
import { instanceSlotFrames } from '@open-pencil/scene-graph/slots'

/** Lets component sync, scheduled on a microtask, reach the instances. */
const synced = () => Promise.resolve()

test('removing a slot takes what an instance held in it, and undo brings that back', async () => {
  const editor = createEditor()
  const { graph } = editor
  const page = editor.state.currentPageId
  const card = graph.createNode('COMPONENT', page, { name: 'Card' })
  const well = graph.createNode('FRAME', card.id, { name: 'Well' })
  const icon = graph.createNode('COMPONENT', page, { name: 'Icon' })
  const instance = graph.createInstance(card.id, page)
  if (!instance) throw new Error('No instance')
  const slot = editor.convertToSlot(well.id) ?? ''
  await synced()
  const frame = () => graph.getChildren(instance.id)[0]
  const held = () =>
    graph.getChildren(frame().id).map(({ type, componentId }) => [type, componentId])
  expect(instanceSlotFrames(graph, instance)).toHaveLength(1)
  editor.addInstanceToSlot(frame().id, icon.id)
  await synced()
  expect(held()).toEqual([['INSTANCE', icon.id]])

  editor.removeSlot(card.id, slot)
  await synced()
  expect(held()).toEqual([])

  editor.undo.undo()
  await synced()
  expect(held()).toEqual([['INSTANCE', icon.id]])
})
