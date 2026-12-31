import { expect, test } from 'bun:test'

import {
  digestsOf,
  maskedLayer,
  maskedPictures,
  maskRecipe,
  picturesOf,
  setRecipe
} from '#core-tests/helpers/recipes'

import { SceneGraph } from '@open-pencil/scene-graph'
import { LAZY_IMAGE_PREFIX } from '@open-pencil/scene-graph/images'
import { recipeState } from '@open-pencil/scene-graph/pictures'
import { expectDefined } from '@open-pencil/test-support/assert'

import {
  createLibraryRevision,
  discoverPublishableLibraryChanges,
  encodeStoredLibraryRevision,
  materializeLibraryAsset,
  readLibraryRevision,
  serializeLibraryRevision
} from '#core/library'

const DS = { libraryId: 'design-system', name: 'Design system' }

function libraryDocument() {
  const graph = new SceneGraph()
  const component = graph.createNode('COMPONENT', graph.getPages()[0].id, {
    name: 'Photo card',
    componentKey: 'photo'
  })
  const node = maskedLayer(graph, component.id, maskedPictures(1))
  // Painted since the last save, so no picture has its lasting name yet.
  let text = JSON.stringify({ fills: node.fills, pluginData: node.pluginData })
  for (const [at, [name, bytes]] of [...graph.images].entries()) {
    const passing = LAZY_IMAGE_PREFIX + `${at}`.repeat(32)
    graph.images.delete(name)
    graph.images.set(passing, bytes)
    text = text.replaceAll(name, passing)
  }
  graph.updateNode(node.id, JSON.parse(text))
  return { graph, node }
}

test('a published component brings the mask and all pictures of its layers', async () => {
  const { graph } = libraryDocument()
  const made = await createLibraryRevision({ ...DS, graph })
  expect(JSON.stringify(encodeStoredLibraryRevision(made))).not.toContain(LAZY_IMAGE_PREFIX)
  const revision = await readLibraryRevision(serializeLibraryRevision(made))
  const used = new SceneGraph()
  materializeLibraryAsset(used, revision, 'photo')
  const layer = expectDefined(
    [...used.getAllNodes()].find((node) => node.name === 'Photo'),
    'layer'
  )
  expect(recipeState(layer, used.images)).toBe('fits')
  expect(picturesOf(used, layer)).toEqual(digestsOf(maskedPictures(1)))
})

test('a changed mask is something to publish, though the picture looks the same', async () => {
  const { graph, node } = libraryDocument()
  const published = await createLibraryRevision({ ...DS, graph })
  const changes = async () => (await discoverPublishableLibraryChanges(published, graph)).changes
  expect(await changes()).toEqual([])
  const other = { ...maskedPictures(1), mask: maskedPictures(7).mask }
  setRecipe(graph, node.id, maskRecipe(graph, other))
  expect(await changes()).toHaveLength(1)
})
