import { expect, test } from 'bun:test'

import { encodeNodeForYjs, syncEncodedNodeToYMap } from '#collab/node/codec'
import { fieldsByLayer, readRoomChanges } from '#collab/room/changes'
import * as Y from 'yjs'

import { SceneGraph } from '@open-pencil/scene-graph'
import { expectDefined } from '@open-pencil/test-support/assert'

function boundList() {
  const graph = new SceneGraph()
  const theme = graph.createCollection('Theme')
  const gap = graph.createVariable('Gap', 'FLOAT', theme.id, 19)
  const page = expectDefined(graph.getPages()[0], 'page')
  // A spacing of 0 is what any new frame has, so the room's record leaves it out.
  const list = graph.createNode('FRAME', page.id, { layoutMode: 'HORIZONTAL', itemSpacing: 0 })
  list.boundVariables = { itemSpacing: gap.id }
  return { graph, list }
}

test('a layer that comes whole was told the fields its record leaves out as well', () => {
  const { graph, list } = boundList()
  const ydoc = new Y.Doc()
  const ynodes = ydoc.getMap<Y.Map<unknown>>('nodes')
  const told: ReturnType<typeof fieldsByLayer>[] = []
  ynodes.observeDeep((events) => {
    const changes = readRoomChanges(ynodes, events as Y.YEvent<Y.Map<unknown>>[])
    told.push(fieldsByLayer(graph, ynodes, changes))
  })

  const record = new Y.Map<unknown>()
  ydoc.transact(() => {
    ynodes.set(list.id, record)
    syncEncodedNodeToYMap(list, record)
  })
  expect(record.has('itemSpacing')).toBe(false)
  expect(told[0]?.get(list.id)?.has('itemSpacing')).toBe(true)

  record.set('opacity', 0.5)
  expect([...expectDefined(told[1]?.get(list.id), 'fields told')]).toEqual(['opacity'])
  expect(encodeNodeForYjs(list).itemSpacing).toBeUndefined()
})
