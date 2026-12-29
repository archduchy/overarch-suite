import { afterEach, expect, test } from 'bun:test'

import { readMeshPaints } from '@open-pencil/scene-graph/mesh'
import { expectDefined } from '@open-pencil/test-support/assert'
import { pngHeader } from '@open-pencil/test-support/png'

import { endBoards, shared } from '#tests/helpers/collab/honest/board'
import { meshFields } from '#tests/helpers/collab/own-writes'

afterEach(endBoards)

test('a guest’s mesh gradient stays, once its still frame is drawn too', async () => {
  const board = await shared(
    (store) =>
      store.graph.createNode('RECTANGLE', store.state.currentPageId, { width: 100, height: 100 }).id
  )
  const { host, guest, made: id } = board
  // The app names a frame at random, as it stands for whatever is drawn there later.
  const image = 'ab'.repeat(20)
  const { graph } = guest
  guest.updateNodeWithUndo(id, meshFields(image), 'Mesh gradient')
  await board.settle()

  // As `drawNodeMeshFrames` does, a moment later.
  const frame = pngHeader(8, 8)
  graph.images.set(image, frame)
  const pluginData = expectDefined(graph.getNode(id), 'layer').pluginData
  graph.runOutsideEdits(() =>
    graph.updateNode(id, { pluginData: pluginData.map((entry) => ({ ...entry })) })
  )
  await board.sound()

  for (const { graph: held } of [host, guest]) {
    const layer = expectDefined(held.getNode(id), 'layer')
    expect(layer.fills.map((fill) => fill.imageHash)).toEqual([image])
    expect(readMeshPaints(layer).map((mesh) => mesh.image)).toEqual([image])
  }
  // Every app draws it from the mesh, so its bytes don't travel.
  expect(host.graph.images.get(image)).not.toEqual(frame)
})
