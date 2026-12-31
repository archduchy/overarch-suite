import { describe, expect, test } from 'bun:test'

import { SceneGraph, type Fill, type SceneNode } from '@open-pencil/scene-graph'
import { renameStillPaintImage } from '@open-pencil/scene-graph/paints'
import {
  isClippedToBelow,
  listedImages,
  pictureChanges,
  pictureOriginalHashes,
  pictureOriginalOf,
  putBackChanges,
  recipeChanges,
  recipeImages,
  recipeOf,
  recipeState,
  withClipToBelow,
  withRecipe,
  withoutRecipe,
  type LayerRecipe
} from '@open-pencil/scene-graph/pictures'
import { layerMediaHashes } from '@open-pencil/scene-graph/transfer'

const fillOf = (imageHash: string): Fill => ({
  type: 'IMAGE',
  color: { r: 0, g: 0, b: 0, a: 1 },
  opacity: 1,
  visible: true,
  imageHash,
  imageScaleMode: 'FILL'
})

const MASK = { image: 'mask', on: true, density: 1, feather: 0, linked: true } as const

function recipeWith(parts: Partial<Omit<LayerRecipe, 'version' | 'images'>> = {}): LayerRecipe {
  const recipe = { shown: 'result', source: 'painted', mask: MASK, original: 'photo', ...parts }
  return { version: 1, ...recipe, images: listedImages(recipe) }
}

function layer(hash = 'photo'): SceneNode {
  const graph = new SceneGraph()
  const [page] = graph.getPages()
  return graph.createNode('RECTANGLE', page.id, { fills: [fillOf(hash)] })
}

function masked(recipe = recipeWith()): SceneNode {
  const node = layer()
  return Object.assign(node, recipeChanges(node, 0, fillOf(recipe.shown), recipe))
}

/** What versions 1.4.0 to 1.7.0 carry of a layer they copy: they read nothing else. */
const carriedByOlder = (node: SceneNode) =>
  node.pluginData
    .filter(({ key }) => key === 'pictureOriginal')
    .map(({ value }) => JSON.parse(value))
    .filter(({ image }) => image === node.fills[0].imageHash)
    .map(({ original }) => original)

const HAS_ALL = { has: () => true }

describe('a recipe', () => {
  test('reads back as it was written, with every picture the layer needs', () => {
    const node = masked()
    expect(recipeOf(node)).toEqual(recipeWith())
    expect(recipeImages(node)).toEqual(['result', 'painted', 'photo', 'mask'])
    expect(new Set(layerMediaHashes(node))).toEqual(new Set(['result', 'painted', 'photo', 'mask']))
    expect(recipeState(node, HAS_ALL)).toBe('fits')
    expect(recipeState(layer(), HAS_ALL)).toBe('none')
  })

  test('brings along what the next cut-out starts from', () => {
    const recipe = recipeWith({ cut: { from: 'uncut', made: 'freed' } })
    const node = masked(recipe)
    expect(recipeOf(node)).toEqual(recipe)
    expect(recipeState(node, HAS_ALL)).toBe('fits')
    expect(layerMediaHashes(node)).toEqual(expect.arrayContaining(['uncut', 'freed']))
    expect(() => withRecipe(node, { ...recipe, images: recipeWith().images })).toThrow(RangeError)
  })

  test('must belong to the picture the layer shows', () => {
    expect(() => recipeChanges(layer(), 0, fillOf('other'), recipeWith())).toThrow(RangeError)
  })

  test('that names a picture it does not list, or is too much, is refused', () => {
    const node = layer('result')
    expect(() => withRecipe(node, { ...recipeWith(), images: ['result', 'painted'] })).toThrow(
      RangeError
    )
    const step = (id: string) => ({
      id,
      type: 'blur',
      settings: {},
      on: true,
      opacity: 1,
      blend: 'NORMAL'
    })
    const steps = Array.from({ length: 33 }, (_, i) => step(`step ${i}`))
    expect(() => withRecipe(node, { ...recipeWith(), steps })).toThrow(RangeError)
    const patterns = Array.from({ length: 61 }, (_, i) => `pattern ${i}`)
    expect(() => withRecipe(node, recipeWith({ look: { settings: {}, patterns } }))).toThrow(
      RangeError
    )
    const settings = 'long '.repeat(20_000)
    expect(() => withRecipe(node, recipeWith({ look: { settings, patterns: [] } }))).toThrow(
      RangeError
    )
    expect(() => withRecipe(node, recipeWith({ mask: { ...MASK, density: 2 } }))).toThrow(
      RangeError
    )
  })

  test('of any length but too long a one is passed over when a file holds it', () => {
    const node = masked()
    const entry = node.pluginData[node.pluginData.findIndex(({ key }) => key === 'picture')]
    const long = { ...JSON.parse(entry.value), note: 'x'.repeat(70_000) }
    node.pluginData = [{ ...entry, value: JSON.stringify(long) }]
    expect(recipeState(node, HAS_ALL)).toBe('none')
    node.pluginData = [{ ...entry, value: '{"version":1,"shown":"a","images":["b"]}' }]
    expect(recipeState(node, HAS_ALL)).toBe('none')
  })

  test('older versions carry all its pictures, whichever way they keep the entries', () => {
    const node = masked()
    expect(carriedByOlder(node)).toEqual(['photo', 'painted', 'mask', 'photo'])
    expect(pictureOriginalHashes(node)).toEqual(['photo', 'painted', 'mask', 'photo'])
    expect(pictureOriginalOf(node, node.fills[0])).toBe('photo')
    // Files keep one of several entries that are the same to the letter, which would be the first.
    expect(new Set(node.pluginData.map(({ value }) => value)).size).toBe(node.pluginData.length)
    // Without an original they go back to the untouched pixels, and only they do.
    const drawn = masked(recipeWith({ original: undefined }))
    expect(carriedByOlder(drawn)).toEqual(['painted', 'mask', 'painted'])
    expect(pictureOriginalOf(drawn, drawn.fills[0])).toBeNull()
  })

  test('changes with the picture it makes and leaves nothing of the one before', () => {
    const node = masked()
    const next = recipeWith({ shown: 'result 2', source: 'painted 2' })
    Object.assign(node, recipeChanges(node, 0, fillOf('result 2'), next))
    expect(carriedByOlder(node)).toEqual(['photo', 'painted 2', 'mask', 'photo'])
    expect(node.pluginData).toHaveLength(5)
    expect(JSON.stringify(node.pluginData)).not.toContain('"painted"')
  })

  test('goes, with its pictures, but the original stays to go back to', () => {
    const node = masked()
    Object.assign(node, withoutRecipe(node))
    expect(recipeState(node, HAS_ALL)).toBe('none')
    expect(layerMediaHashes(node)).toEqual(['result', 'photo'])
    expect(pictureOriginalOf(node, node.fills[0])).toBe('photo')
  })

  test('goes when another picture is put in place of what it made, and else stays', () => {
    const node = masked()
    const cropped = pictureChanges(node, 0, { ...node.fills[0], imageScaleMode: 'FIT' }, 'photo')
    expect(recipeState(cropped, HAS_ALL)).toBe('fits')
    const other = { ...node, ...pictureChanges(node, 0, fillOf('other'), null) }
    expect(other.pluginData).toEqual([])
    const back = { ...node, ...pictureChanges(node, 0, fillOf('photo'), null) }
    expect(layerMediaHashes(back)).toEqual(['photo'])
  })
})

describe('the state of a recipe', () => {
  test('tells what an older version changed, and puts it back', () => {
    const node = masked()
    node.fills = [{ ...fillOf('painted in 1.7.0'), imageScaleMode: 'FIT' }]
    expect(recipeState(node, HAS_ALL)).toBe('changed-elsewhere')
    expect(layerMediaHashes(node)).toContain('mask')
    expect(layerMediaHashes(node)).toContain('painted in 1.7.0')

    const changes = putBackChanges(node)
    const back = { ...node, ...changes }
    expect(recipeState(back, HAS_ALL)).toBe('fits')
    expect(back.fills).toEqual([{ ...fillOf('result'), imageScaleMode: 'FIT' }])
    expect(carriedByOlder(back)).toEqual(['photo', 'painted', 'mask', 'photo'])
    expect(putBackChanges(back)).toBeNull()

    const kept = { ...node, ...withoutRecipe(node) }
    expect(layerMediaHashes(kept)).toEqual(['painted in 1.7.0'])
  })

  test('puts the picture back into a layer that shows none any more', () => {
    const node = masked()
    node.fills = []
    expect(putBackChanges(node)?.fills.map((fill) => fill.imageHash)).toEqual(['result'])
  })

  test('is newer for another version, and for a part this one cannot do', () => {
    const node = masked()
    const entry = node.pluginData[node.pluginData.findIndex(({ key }) => key === 'picture')]
    const stored = JSON.parse(entry.value)
    for (const parts of [
      { version: 2 },
      { version: 2, source: undefined, layers: ['painted'] },
      { look: { settings: { glow: 3 }, patterns: [] } },
      { shadow: true }
    ]) {
      node.pluginData = [{ ...entry, value: JSON.stringify({ ...stored, ...parts }) }]
      expect(recipeState(node, HAS_ALL)).toBe('newer')
      expect(recipeOf(node)).toBeNull()
      expect(recipeImages(node)).toEqual(['result', 'painted', 'photo', 'mask'])
    }
  })

  test('is incomplete without one of its pictures', () => {
    const images = new Map([['result', 1]])
    expect(recipeState(masked(), images)).toBe('incomplete')
  })
})

describe('the names in a recipe', () => {
  test('all follow when a file names its pictures by their content', () => {
    const node = masked()
    const names = new Map([
      ['result', 'sha-result'],
      ['mask', 'sha-mask'],
      ['painted', 'sha-painted']
    ])
    const rename = (name: string) => names.get(name) ?? null
    node.fills = [fillOf('sha-result')]
    node.pluginData = node.pluginData.map((entry) => ({
      ...entry,
      value: renameStillPaintImage(entry.key, entry.value, rename) ?? entry.value
    }))
    expect(recipeState(node, HAS_ALL)).toBe('fits')
    expect(recipeOf(node)).toMatchObject({
      shown: 'sha-result',
      source: 'sha-painted',
      original: 'photo',
      mask: { image: 'sha-mask' },
      images: ['sha-result', 'sha-painted', 'photo', 'sha-mask']
    })
    expect(carriedByOlder(node)).toEqual(['photo', 'sha-painted', 'sha-mask', 'photo'])
  })

  test('follow in a recipe of a newer version, whose other parts stay as they are', () => {
    const newer = {
      version: 7,
      shown: 'a',
      images: ['a', 'b'],
      layers: [{ from: 'b', note: 'b side', depth: 3 }]
    }
    const renamed = renameStillPaintImage('picture', JSON.stringify(newer), (name) => `sha-${name}`)
    expect(JSON.parse(renamed ?? '')).toEqual({
      version: 7,
      shown: 'sha-a',
      images: ['sha-a', 'sha-b'],
      layers: [{ from: 'sha-b', note: 'b side', depth: 3 }]
    })
    expect(renameStillPaintImage('picture', JSON.stringify(newer), () => null)).toBeNull()
  })
})

test('a layer of any kind can be clipped to the one below', () => {
  const node = layer()
  expect(isClippedToBelow(node)).toBe(false)
  node.pluginData = withClipToBelow(node, true)
  expect(isClippedToBelow(node)).toBe(true)
  expect(withClipToBelow(node, true)).toHaveLength(1)
  expect(withClipToBelow(node, false)).toEqual([])
})
