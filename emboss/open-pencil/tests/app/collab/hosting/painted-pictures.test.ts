import 'fake-indexeddb/auto'
import { afterEach, expect, test } from 'bun:test'

import { exportFigFile, parseFigFile } from '@open-pencil/core/io/formats/fig'
import { copyFills } from '@open-pencil/scene-graph/copy'
import { computeImageHash } from '@open-pencil/scene-graph/images'
import { expectDefined } from '@open-pencil/test-support/assert'

import {
  createPaintedBoards,
  nextShown,
  shownName,
  shownPixels,
  SIDE
} from '#tests/helpers/collab/painted-board'
import { endWaits, until } from '#tests/helpers/collab/until'

const { paintedBoard, close } = createPaintedBoards()

afterEach(async () => {
  endWaits()
  await close()
})

test('a guest gets a painted picture under the name of its bytes, and can save it', async () => {
  const { store, visitor, id } = await paintedBoard()
  await until(() => visitor.graph.images.size > 0)
  const name = shownName(visitor.graph, id)
  expect(name).toMatch(/^[\da-f]{40}$/)
  expect(computeImageHash(expectDefined(visitor.graph.images.get(name), 'picture'))).toBe(name)
  expect(await shownPixels(visitor.graph, id)).toEqual(await shownPixels(store.graph, id))
  for (const node of visitor.graph.getAllNodes()) expect(JSON.stringify(node)).not.toContain('px-')

  const saved = await parseFigFile(new Uint8Array(await exportFigFile(visitor.graph)))
  const photo = expectDefined(
    [...saved.getAllNodes()].find((node) => node.name === 'Photo'),
    'saved layer'
  )
  expect(await shownPixels(saved, photo.id)).toEqual(await shownPixels(store.graph, id))
})

test('undo and redo of strokes by the host reach the guest', async () => {
  const { store, visitor, id } = await paintedBoard()
  const both = await nextShown(visitor.graph, id, '')
  const twoStrokes = await shownPixels(store.graph, id)

  store.undoAction()
  const one = await nextShown(visitor.graph, id, both)
  const oneStroke = await shownPixels(store.graph, id)
  expect(oneStroke).not.toEqual(twoStrokes)
  expect(one).toMatch(/^[\da-f]{40}$/)
  expect(await shownPixels(visitor.graph, id)).toEqual(oneStroke)

  store.undoAction()
  await nextShown(visitor.graph, id, one)
  expect(await shownPixels(visitor.graph, id)).toEqual(new Uint8Array(SIDE * SIDE * 4))

  store.redoAction()
  store.redoAction()
  await until(() => shownName(visitor.graph, id) === both)
  expect(await shownPixels(visitor.graph, id)).toEqual(twoStrokes)
  expect(await shownPixels(store.graph, id)).toEqual(twoStrokes)
})

test('what a guest makes of a painted picture shows on the host too', async () => {
  const { store, visitor, id } = await paintedBoard()
  await until(() => visitor.graph.images.size > 0)
  const photo = expectDefined(visitor.graph.getNode(id), 'layer')
  const copy = visitor.graph.createNode('RECTANGLE', visitor.graph.getPages()[0].id, {
    name: 'Copy',
    width: SIDE,
    height: SIDE,
    fills: copyFills(photo.fills)
  })
  visitor.graph.updateNode(id, { fills: photo.fills.map((fill) => ({ ...fill, opacity: 0.5 })) })
  await until(
    () =>
      store.graph.getNode(copy.id) !== undefined &&
      store.graph.getNode(id)?.fills[0]?.opacity === 0.5
  )
  const painted = await shownPixels(visitor.graph, id)
  expect(await shownPixels(store.graph, copy.id)).toEqual(painted)
  expect(await shownPixels(store.graph, id)).toEqual(painted)
})
