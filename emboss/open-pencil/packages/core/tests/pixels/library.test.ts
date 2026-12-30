import { afterAll, expect, test } from 'bun:test'

import { decodePNG } from '@open-pencil/pixels'
import { computeImageHash } from '@open-pencil/scene-graph/images'
import { expectDefined } from '@open-pencil/test-support/assert'

import { createLibraryRevision, materializeLibraryAsset } from '#core/library'

import {
  closeEditors,
  drawStroke,
  openEditor,
  pictureDocument,
  rgbaOf,
  savedAndReopened
} from './helpers'

afterAll(closeEditors)

test('a picture painted in a library component reaches the file of a document that uses it', async () => {
  const { editor, pageId, node } = pictureDocument()
  const component = editor.graph.createNode('COMPONENT', pageId, {
    componentKey: 'photo',
    width: 300,
    height: 280
  })
  editor.graph.reparentNode(node.id, component.id)
  const session = await editor.pictures.open(node.id)
  drawStroke(editor, [
    [40, 40],
    [250, 200]
  ])
  const revision = await createLibraryRevision({
    libraryId: 'design-system',
    name: 'Design system',
    graph: editor.graph
  })

  const user = openEditor()
  const { componentId } = materializeLibraryAsset(user.graph, revision, 'photo')
  const page = user.graph.getPages()[0].id
  user.graph.createInstance(expectDefined(componentId, 'component'), page, { name: 'Card' })
  const { graph } = await savedAndReopened(user)
  const card = expectDefined(
    graph.getChildren(graph.getPages()[0].id).find(({ name }) => name === 'Card'),
    'saved instance'
  )
  const name = expectDefined(graph.getNode(card.childIds[0])?.fills[0]?.imageHash, 'picture')
  const bytes = expectDefined(graph.images.get(name), 'bytes of the picture')
  expect(name).toBe(computeImageHash(bytes))
  expect(rgbaOf(await decodePNG(bytes))).toEqual(rgbaOf(session.grid))
})
