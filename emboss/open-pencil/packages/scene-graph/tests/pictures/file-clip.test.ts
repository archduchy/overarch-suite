import { describe, expect, test } from 'bun:test'

import { SceneGraph, type Fill, type SceneNode } from '@open-pencil/scene-graph'
import {
  clippableFill,
  clippedInFile,
  listedImages,
  pictureChanges,
  recipeChanges,
  recipeOf,
  storedRecipeOf,
  unclippedFromFile,
  type LayerRecipe
} from '@open-pencil/scene-graph/pictures'

const fillOf = (imageHash: string, rest: Partial<Fill> = {}): Fill => ({
  type: 'IMAGE',
  color: { r: 0, g: 0, b: 0, a: 1 },
  opacity: 1,
  visible: true,
  imageHash,
  imageScaleMode: 'FILL',
  ...rest
})

function layer(...fills: Fill[]): SceneNode {
  const graph = new SceneGraph()
  return graph.createNode('RECTANGLE', graph.getPages()[0].id, { fills })
}

function masked(): SceneNode {
  const node = layer(fillOf('photo'))
  const mask = { image: 'mask', on: true, density: 1, feather: 4, linked: true }
  const parts = { shown: 'result', source: 'painted', original: 'photo', mask }
  const recipe: LayerRecipe = { version: 1, ...parts, images: listedImages(parts) }
  return Object.assign(node, recipeChanges(node, 0, fillOf('result'), recipe))
}

function edited(): SceneNode {
  const node = layer(fillOf('photo'))
  return Object.assign(node, pictureChanges(node, 0, fillOf('painted'), 'photo'))
}

const inFile = (node: SceneNode): SceneNode => {
  const written = clippedInFile(node, 0, 'clipped')
  if (!written) throw new Error('not written clipped')
  return { ...node, ...written }
}

describe('a clipped picture in a file', () => {
  for (const [kind, node] of [
    ['with a mask', masked()],
    ['painted on', edited()],
    ['untouched', layer(fillOf('photo', { imageScaleMode: 'FIT' }))]
  ] as const) {
    test(`shows elsewhere what the layer below lets through, and comes back whole: ${kind}`, () => {
      const written = inFile(node)
      const whole = node.fills[0].imageHash
      expect(written.fills).toEqual([{ ...node.fills[0], imageHash: 'clipped' }])
      expect(recipeOf(written)).toMatchObject({ shown: 'clipped', clip: { unclipped: whole } })
      // Older versions carry the whole picture along with the clipped one.
      expect(JSON.stringify(written.pluginData)).toContain(`\\"original\\":\\"${whole}\\"`)

      const read = unclippedFromFile(written)
      expect(read.fills).toEqual(node.fills)
      expect(new Set(read.pluginData.map(({ value }) => value))).toEqual(
        new Set(node.pluginData.map(({ value }) => value))
      )
      expect(JSON.stringify(read)).not.toContain('clipped')
    })
  }

  test('painted on by an older version keeps that, and the whole one to put back', () => {
    const written = inFile(masked())
    const read = unclippedFromFile({ ...written, fills: [fillOf('painted in 1.7.0')] })
    expect(read.fills).toEqual([fillOf('painted in 1.7.0')])
    expect(storedRecipeOf(read)).toEqual(storedRecipeOf(masked()))
  })

  test('is left whole where the recipe is not of the picture shown', () => {
    const node = { ...masked(), fills: [fillOf('other')] }
    expect(clippedInFile(node, 0, 'clipped')).toBeNull()
  })

  test('of a newer version comes back with the parts this one does not know', () => {
    const written = inFile(masked())
    const newer = { ...storedRecipeOf(written), version: 3, glow: { strength: 2 } }
    written.pluginData = written.pluginData.map((entry) =>
      entry.key === 'picture' ? { ...entry, value: JSON.stringify(newer) } : entry
    )
    const read = unclippedFromFile(written)
    expect(read.fills[0].imageHash).toBe('result')
    expect(storedRecipeOf(read)).toMatchObject({
      version: 3,
      shown: 'result',
      glow: { strength: 2 }
    })
    expect(storedRecipeOf(read)).not.toHaveProperty('clip')
  })

  test('is only one that is all a layer shows', () => {
    const solid: Fill = { ...fillOf(''), type: 'SOLID', imageHash: undefined }
    expect(clippableFill(layer(fillOf('photo')))).toBe(0)
    expect(clippableFill(layer({ ...solid, visible: false }, fillOf('photo')))).toBe(1)
    expect(clippableFill(layer(solid, fillOf('photo')))).toBe(-1)
    expect(clippableFill(layer(solid))).toBe(-1)
    expect(clippableFill(layer())).toBe(-1)
  })
})
