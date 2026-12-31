import { describe, expect, test } from 'bun:test'

import { SceneGraph, type Fill } from '@open-pencil/scene-graph'
import {
  earlierPictures,
  layersWithEarlierPictures,
  listedImages,
  originalPlace,
  pictureChanges,
  recipeChanges,
  recipeOf,
  withoutOriginal,
  type LayerRecipe
} from '@open-pencil/scene-graph/pictures'
import { layerMediaHashes } from '@open-pencil/scene-graph/transfer'

const MASK = { image: 'mask', on: true, density: 1, feather: 0, linked: true }

const fillOf = (imageHash: string): Fill => ({
  type: 'IMAGE',
  color: { r: 0, g: 0, b: 0, a: 1 },
  opacity: 1,
  visible: true,
  imageHash,
  imageScaleMode: 'FILL'
})

function layer(source: string, original?: string, cut?: LayerRecipe['cut']) {
  const graph = new SceneGraph()
  const [page] = graph.getPages()
  const node = graph.createNode('RECTANGLE', page.id, { fills: [fillOf('photo')] })
  const parts = {
    shown: 'result',
    source,
    mask: MASK,
    ...(original && { original }),
    ...(cut && { cut })
  }
  const recipe = { version: 1 as const, ...parts, images: listedImages(parts) }
  return { graph, node: { ...node, ...recipeChanges(node, 0, fillOf('result'), recipe) } }
}

describe('the original of a picture', () => {
  test('goes from a layer that only kept it to go back to', () => {
    const { node } = layer('photo')
    const edited = { ...node, pluginData: [], fills: [fillOf('photo')] }
    const cut = { ...edited, ...pictureChanges(edited, 0, fillOf('cut'), 'photo') }
    expect(originalPlace(cut)).toBe('beside')
    const forgot = { ...cut, ...withoutOriginal(cut) }
    expect(layerMediaHashes(forgot)).toEqual(['cut'])
    expect(originalPlace(forgot)).toBe('none')
    expect(withoutOriginal(forgot)).toBeNull()
    expect(withoutOriginal(forgot, true)).toBeNull()
  })

  test('goes from beside a painted picture, whose mask still works', () => {
    const { node } = layer('painted', 'photo')
    expect(originalPlace(node)).toBe('beside')
    const forgot = { ...node, ...withoutOriginal(node) }
    expect(recipeOf(forgot)).toMatchObject({ shown: 'result', source: 'painted', mask: MASK })
    expect(JSON.stringify(forgot)).not.toContain('photo')
    expect(originalPlace(forgot)).toBe('in-use')
  })

  test('goes together with what the next cut-out would start from, which may show it', () => {
    const { node } = layer('freed', 'photo', { from: 'photo', made: 'freed' })
    expect(originalPlace(node)).toBe('beside')
    const forgot = { ...node, ...withoutOriginal(node) }
    expect(recipeOf(forgot)).toMatchObject({ source: 'freed', mask: MASK })
    expect(JSON.stringify(forgot)).not.toContain('photo')
  })

  test('stays while a mask works on it, and goes together with the mask', () => {
    const { node } = layer('photo', 'photo')
    expect(originalPlace(node)).toBe('in-use')
    expect(withoutOriginal(node)).toBeNull()
    const flat = { ...node, ...withoutOriginal(node, true) }
    expect(layerMediaHashes(flat)).toEqual(['result'])
    expect(JSON.stringify(flat.pluginData)).not.toContain('photo')
  })
})

test('layers that carry earlier pictures are told apart from the others', () => {
  const { graph, node } = layer('painted', 'photo')
  expect(layersWithEarlierPictures(graph)).toEqual([])
  graph.updateNode(node.id, { fills: node.fills, pluginData: node.pluginData })
  expect(layersWithEarlierPictures(graph).map(({ id }) => id)).toEqual([node.id])
  expect(earlierPictures(node).toSorted()).toEqual(['mask', 'painted', 'photo'])
})
