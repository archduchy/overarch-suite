import { describe, expect, test } from 'bun:test'

import { recordsOf } from '#core-tests/helpers/fig/patch'
import {
  digestsOf,
  layerNamed,
  MASK_SETTINGS,
  maskedLayer,
  maskedPictures,
  maskRecipe,
  picturesOf,
  seededPicture,
  setRecipe,
  store
} from '#core-tests/helpers/recipes'
import { imageFill } from '#core-tests/pixels/helpers'

import type { FigLeftOutValue } from '@open-pencil/fig'
import { shownPictures } from '@open-pencil/fig/node-change'
import { decodePNG, encodePNG, TileGrid } from '@open-pencil/pixels'
import { SceneGraph, type SceneNode } from '@open-pencil/scene-graph'
import { computeImageHash, LAZY_IMAGE_PREFIX } from '@open-pencil/scene-graph/images'
import { recordInstanceOverride } from '@open-pencil/scene-graph/instances'
import {
  asClippedPicture,
  isClippedPicture,
  isClippedToBelow,
  PICTURE_MARKS,
  pictureOriginalOf,
  recipeOf,
  recipeState,
  storedRecipeOf,
  withClipToBelow
} from '@open-pencil/scene-graph/pictures'
import { layerMediaHashes } from '@open-pencil/scene-graph/transfer'
import { appendAll } from '@open-pencil/std/arrays'
import { expectDefined } from '@open-pencil/test-support/assert'

import { resetInstanceOverrides } from '#core/figma-api/overrides'
import { exportFigFile } from '#core/io/formats/fig/export'
import type { DrawClippedPicture } from '#core/io/formats/fig/export/clipped'
import { FIG_PICTURES_WITHOUT_ROOM } from '#core/io/formats/fig/export/images'
import { parseFigFile } from '#core/io/formats/fig/read'

const pageOf = (graph: SceneGraph) => graph.getPages()[0].id
const marksOf = ({ pluginData }: SceneNode) =>
  pluginData.filter(({ key }) => PICTURE_MARKS.some((field) => field.key === key))
const reopened = async (file: Uint8Array) => parseFigFile(new Uint8Array(file))

/** Stands in for the canvas: halves the alpha of the picture, whatever the layer below is. */
const drawHalf: DrawClippedPicture = async (graph, nodeId, index) => {
  const name = graph.getNode(nodeId)?.fills[index].imageHash
  const grid = await decodePNG(expectDefined(graph.images.get(name ?? ''), 'picture'))
  const rgba = Uint8Array.from(grid.toRgba(), (value, at) => (at % 4 === 3 ? value >> 1 : value))
  return new Uint8Array(encodePNG(TileGrid.fromRgba(rgba, grid.width, grid.height)))
}

describe('a recipe in a file', () => {
  test('keeps every picture byte for byte, its settings, and nothing else', async () => {
    const graph = new SceneGraph()
    const pictures = maskedPictures(1)
    const node = maskedLayer(graph, pageOf(graph), pictures)

    const first = await reopened(await exportFigFile(graph))
    const second = await reopened(await exportFigFile(first))
    for (const read of [first, second]) {
      const layer = layerNamed(read, 'Photo')
      expect(recipeState(layer, read.images)).toBe('fits')
      expect(recipeOf(layer)).toEqual(recipeOf(node))
      expect(recipeOf(layer)?.mask).toMatchObject(MASK_SETTINGS)
      expect(picturesOf(read, layer)).toEqual(digestsOf(pictures))
      expect(marksOf(layer)).toEqual(marksOf(node))
      expect(read.images.size).toBe(4)
    }
  })

  test('has lasting names for the passing ones of pictures painted here', async () => {
    const graph = new SceneGraph()
    const pictures = maskedPictures(1)
    const node = maskedLayer(graph, pageOf(graph), pictures)
    // The names pictures have while they are painted: any text, not the SHA-1 of their bytes.
    const passing = new Map(
      [...graph.images].map(([name], at) => [name, `${LAZY_IMAGE_PREFIX}${`${at}`.repeat(32)}`])
    )
    for (const [name, other] of passing) {
      graph.images.set(other, expectDefined(graph.images.get(name), 'bytes'))
      graph.images.delete(name)
    }
    const renamed = JSON.stringify({ fills: node.fills, pluginData: node.pluginData }).replace(
      /[\da-f]{40}/g,
      (name) => passing.get(name) ?? name
    )
    graph.updateNode(node.id, JSON.parse(renamed))

    const read = await reopened(await exportFigFile(graph))
    const layer = layerNamed(read, 'Photo')
    expect(JSON.stringify(layer.pluginData)).not.toContain(LAZY_IMAGE_PREFIX)
    expect(picturesOf(read, layer)).toEqual(digestsOf(pictures))
    for (const [name, bytes] of read.images) expect(computeImageHash(bytes)).toBe(name)
  })

  test('is written anew in a file it was opened from', async () => {
    const graph = new SceneGraph()
    const other = graph.createNode('RECTANGLE', pageOf(graph), { name: 'Other' })
    maskedLayer(graph, pageOf(graph), maskedPictures(1))
    const read = await reopened(await exportFigFile(graph))
    const pictures = maskedPictures(20)
    setRecipe(read, layerNamed(read, 'Photo').id, maskRecipe(read, pictures))
    read.updateNode(layerNamed(read, other.name).id, { x: 90 })

    const again = await reopened(await exportFigFile(read))
    const layer = layerNamed(again, 'Photo')
    expect(recipeState(layer, again.images)).toBe('fits')
    expect(picturesOf(again, layer)).toEqual(digestsOf(pictures))
  })

  test('of a newer version keeps its pictures and what this one does not know', async () => {
    const graph = new SceneGraph()
    const node = maskedLayer(graph, pageOf(graph), maskedPictures(1))
    const warp = store(graph, seededPicture(9))
    const stored = expectDefined(storedRecipeOf(node), 'recipe')
    const newer = {
      ...stored,
      version: 2,
      images: [...stored.images, warp],
      warp: { by: warp, turns: [1, 2, { deep: 'yes' }] }
    }
    graph.updateNode(node.id, {
      pluginData: node.pluginData.map((entry) =>
        entry.key === 'picture' ? { ...entry, value: JSON.stringify(newer) } : entry
      )
    })
    const read = await reopened(await exportFigFile(await reopened(await exportFigFile(graph))))
    const layer = layerNamed(read, 'Photo')
    expect(storedRecipeOf(layer)).toEqual(newer)
    expect(recipeState(layer, read.images)).toBe('newer')
    expect(new Uint8Array(expectDefined(read.images.get(warp), 'warp'))).toEqual(seededPicture(9))
    expect(read.images.size).toBe(5)
  })
})

describe('a file without room for every picture', () => {
  /** What a file holds at most, beside its three other parts. */
  const ROOM = 65_535 - 3

  function fullDocument(places: number) {
    const graph = new SceneGraph()
    maskedLayer(graph, pageOf(graph), maskedPictures(1))
    const names = Array.from({ length: ROOM - places }, (_, at) => {
      const bytes = new Uint8Array(12).fill(1)
      new DataView(bytes.buffer).setUint32(8, at)
      return store(graph, bytes)
    })
    for (let at = 0; at < names.length; at += 100)
      graph.createNode('RECTANGLE', pageOf(graph), {
        fills: names.slice(at, at + 100).map((name) => imageFill(name))
      })
    return graph
  }

  test('goes without the whole recipe rather than a part of it', async () => {
    const told: FigLeftOutValue[] = []
    const file = await exportFigFile(fullDocument(3), {
      onLeftOut: (values) => appendAll(told, values)
    })
    expect(told.map(({ field }) => field)).toEqual([FIG_PICTURES_WITHOUT_ROOM])
    const read = await reopened(file)
    const photo = layerNamed(read, 'Photo')
    const { shown, original } = digestsOf(maskedPictures(1))
    expect(recipeState(photo, read.images)).toBe('none')
    expect(photo.fills[0].imageHash).toBe(shown)
    expect(read.images.has(shown)).toBe(true)
    for (const name of layerMediaHashes(photo)) expect([shown, original]).toContain(name)
  }, 60_000)
})

describe('copies in instances', () => {
  async function card() {
    const graph = new SceneGraph()
    const component = graph.createNode('COMPONENT', pageOf(graph), { name: 'Card' })
    maskedLayer(graph, component.id, maskedPictures(1))
    for (const name of ['Same', 'Own', 'Plain']) {
      graph.createInstance(component.id, pageOf(graph), { name })
    }
    const child = (of: SceneGraph, name: string) =>
      expectDefined(of.getNode(layerNamed(of, name).childIds[0]), 'copy')
    setRecipe(graph, child(graph, 'Own').id, maskRecipe(graph, maskedPictures(30)))
    const plain = store(graph, seededPicture(50))
    graph.updateNode(child(graph, 'Plain').id, { fills: [imageFill(plain)], pluginData: [] })
    for (const name of ['Own', 'Plain'])
      recordInstanceOverride(graph, child(graph, name).id, ['fills'])
    return { graph, child, plain }
  }

  test('have the recipe of their component, or their own', async () => {
    const { graph, child, plain } = await card()
    const first = await reopened(await exportFigFile(graph))
    const second = await reopened(await exportFigFile(first))
    for (const read of [first, second]) {
      expect(picturesOf(read, child(read, 'Same'))).toEqual(digestsOf(maskedPictures(1)))
      expect(recipeState(child(read, 'Same'), read.images)).toBe('fits')
      expect(picturesOf(read, child(read, 'Own'))).toEqual(digestsOf(maskedPictures(30)))
      expect(recipeState(child(read, 'Own'), read.images)).toBe('fits')
      const other = child(read, 'Plain')
      expect(other.fills[0].imageHash).toBe(plain)
      expect(recipeState(other, read.images)).toBe('none')
      expect(layerMediaHashes(other)).toEqual([plain])
    }
  })
})

test('a copy in an instance that is reset has the recipe of its component again', async () => {
  const graph = new SceneGraph()
  const component = graph.createNode('COMPONENT', pageOf(graph), { name: 'Card' })
  maskedLayer(graph, component.id, maskedPictures(1))
  const { id } = expectDefined(graph.createInstance(component.id, pageOf(graph)), 'instance')
  const [copyId] = expectDefined(graph.getNode(id), 'instance').childIds
  setRecipe(graph, copyId, maskRecipe(graph, maskedPictures(30)))
  recordInstanceOverride(graph, copyId, ['fills'])
  const read = await reopened(await exportFigFile(graph))
  const photos = (of: SceneGraph) => [...of.getAllNodes()].filter(({ name }) => name === 'Photo')
  expect(photos(read).map((photo) => picturesOf(read, photo))).toContainEqual(
    digestsOf(maskedPictures(30))
  )

  const instance = expectDefined(
    [...read.getAllNodes()].find(({ type }) => type === 'INSTANCE'),
    'instance'
  )
  resetInstanceOverrides(read, instance)
  const again = await reopened(await exportFigFile(read))
  expect(photos(again)).toHaveLength(2)
  for (const photo of photos(again)) {
    expect(picturesOf(again, photo)).toEqual(digestsOf(maskedPictures(1)))
    expect(recipeState(photo, again.images)).toBe('fits')
  }
})

describe('a picture clipped to the layer below', () => {
  function clippedDocument() {
    const graph = new SceneGraph()
    const page = pageOf(graph)
    const base = graph.createNode('ELLIPSE', page, { name: 'Base', width: 40, height: 40 })
    const photo = maskedLayer(graph, page, maskedPictures(1))
    const plain = graph.createNode('RECTANGLE', page, {
      name: 'Plain',
      width: 40,
      height: 40,
      fills: [imageFill(store(graph, seededPicture(60)))]
    })
    for (const { id, pluginData } of [photo, plain])
      graph.updateNode(id, { pluginData: withClipToBelow({ pluginData }, true) })
    return { graph, base }
  }
  const layers = (graph: SceneGraph) => ['Photo', 'Plain'].map((name) => layerNamed(graph, name))

  /** The pictures a reader that knows nothing of recipes shows. */
  const shownElsewhere = (file: Uint8Array): string[] => [
    ...shownPictures([...recordsOf(file).values()])
  ]

  test('is clipped in the file and whole once it is open again', async () => {
    const { graph } = clippedDocument()
    const drawClipped = drawHalf
    const wholes = layers(graph).map((node) => node.fills[0].imageHash)
    let read = graph
    for (let round = 0; round < 3; round++) {
      const file = await exportFigFile(read, { drawClipped })
      const shown = shownElsewhere(file)
      expect(shown).toHaveLength(2)
      for (const name of wholes) expect(shown).not.toContain(name)
      read = await reopened(file)
      expect(layers(read).map((node) => node.fills[0].imageHash)).toEqual(wholes)
      expect(layers(read).every(isClippedToBelow)).toBe(true)
      const [photo, plain] = layers(read)
      expect(picturesOf(read, photo)).toEqual(digestsOf(maskedPictures(1)))
      expect(recipeState(photo, read.images)).toBe('fits')
      expect(recipeState(plain, read.images)).toBe('none')
      expect(pictureOriginalOf(plain, plain.fills[0])).toBeNull()
      // Four of the photo, the plain one, and the two clipped ones: no more with every round.
      expect(read.images.size).toBe(7)
      for (const name of shown) {
        const bytes = expectDefined(read.images.get(name), 'clipped picture')
        expect(isClippedPicture(bytes)).toBe(true)
      }
      read.updateNode(layerNamed(read, 'Base').id, { x: round + 1 })
    }
  })

  test('is written whole again once it is not clipped any more', async () => {
    const read = await reopened(
      await exportFigFile(clippedDocument().graph, { drawClipped: drawHalf })
    )
    for (const { id, pluginData } of layers(read))
      read.updateNode(id, { pluginData: withClipToBelow({ pluginData }, false) })
    const file = await exportFigFile(read, { drawClipped: drawHalf })
    expect(shownElsewhere(file)).toEqual(
      layers(read).map((node) => expectDefined(node.fills[0].imageHash, 'picture'))
    )
    expect((await reopened(file)).images.size).toBe(5)
  })

  test('is clipped too while its picture has only a passing name', async () => {
    const { graph } = clippedDocument()
    const plain = layerNamed(graph, 'Plain')
    const whole = expectDefined(plain.fills[0].imageHash, 'picture')
    const passing = LAZY_IMAGE_PREFIX + 'a'.repeat(32)
    graph.images.set(passing, expectDefined(graph.images.get(whole), 'bytes'))
    graph.images.delete(whole)
    graph.updateNode(plain.id, { fills: [imageFill(passing)] })
    const file = await exportFigFile(graph, { drawClipped: drawHalf })
    expect(shownElsewhere(file)).toHaveLength(2)
    expect(shownElsewhere(file)).not.toContain(whole)
    const read = await reopened(file)
    expect(layerNamed(read, 'Plain').fills[0].imageHash).toBe(whole)
  })

  test('is written whole where it cannot be drawn', async () => {
    const { graph } = clippedDocument()
    const file = await exportFigFile(graph, { drawClipped: () => Promise.resolve(null) })
    const read = await reopened(file)
    expect(layers(read).map(({ fills }) => fills[0].imageHash)).toEqual(
      layers(graph).map(({ fills }) => fills[0].imageHash)
    )
    expect(read.images.size).toBe(5)
  })

  test('has the same pixels, and is known by its bytes', async () => {
    const png = seededPicture(3)
    const marked = asClippedPicture(png)
    expect(isClippedPicture(marked)).toBe(true)
    expect(isClippedPicture(png)).toBe(false)
    expect((await decodePNG(marked)).toRgba()).toEqual((await decodePNG(png)).toRgba())
  })
})
