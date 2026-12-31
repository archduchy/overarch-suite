import { afterEach, describe, expect, test } from 'bun:test'

import { solid } from '#core-tests/canvas/clip/scenes'
import {
  digestsOf,
  holdsBytes,
  layerNamed,
  maskedLayer,
  maskedPictures,
  maskRecipe,
  picturesOf,
  seededPicture,
  setRecipe,
  store
} from '#core-tests/helpers/recipes'
import { imageFill } from '#core-tests/pixels/helpers'
import { unzipSync } from 'fflate'

import { parseFigKiwiContainer } from '@open-pencil/kiwi/fig/parse'
import { decodePNG } from '@open-pencil/pixels'
import { SceneGraph, type SceneNode } from '@open-pencil/scene-graph'
import { computeImageHash } from '@open-pencil/scene-graph/images'
import { recordInstanceOverride } from '@open-pencil/scene-graph/instances'
import {
  forgetPictures,
  isClippedToBelow,
  pictureChanges,
  recipeState,
  withClipToBelow,
  withoutOriginal
} from '@open-pencil/scene-graph/pictures'
import { layerMediaHashes } from '@open-pencil/scene-graph/transfer'
import { expectDefined } from '@open-pencil/test-support/assert'

import {
  cleanCopyReport,
  exportFigFile,
  parseFigFile,
  type CleanCopyReport
} from '#core/io/formats/fig'
import { releaseFigArchive } from '#core/kiwi/fig/session/archive/access'
import { publishLibraryInDocument } from '#core/library'

const opened: SceneGraph[] = []
afterEach(() => {
  for (const graph of opened.splice(0)) releaseFigArchive(graph)
})

const pageOf = (graph: SceneGraph) => graph.getPages()[0].id

async function reopened(file: Uint8Array): Promise<SceneGraph> {
  const graph = await parseFigFile(new Uint8Array(file).buffer)
  opened.push(graph)
  return graph
}

async function cleaned(graph: SceneGraph, options: Parameters<typeof exportFigFile>[1] = {}) {
  const told: CleanCopyReport[] = []
  const file = await exportFigFile(graph, { ...options, onCleaned: (left) => told.push(left) })
  return { file, left: expectDefined(told.at(-1), 'report') }
}

/** The bytes of every picture in a file. */
const picturesIn = (file: Uint8Array) =>
  Object.entries(unzipSync(file)).flatMap(([name, data]) =>
    name.startsWith('images/') && data.length > 0 ? [data] : []
  )
/** What the layers of a file are written as. */
const recordBytes = (file: Uint8Array) =>
  expectDefined(parseFigKiwiContainer(unzipSync(file)['canvas.fig']), 'canvas').dataRaw

/** Every pixel of a picture, those that are see-through without a colour. */
async function visiblePixels(bytes: Uint8Array) {
  const pixels = Uint8ClampedArray.from((await decodePNG(bytes)).toRgba())
  for (let at = 0; at < pixels.length; at += 4) if (pixels[at + 3] === 0) pixels.fill(0, at, at + 3)
  return pixels
}

function picture(graph: SceneGraph, name: string, seed: number, layer: Partial<SceneNode> = {}) {
  const fills = [imageFill(store(graph, seededPicture(seed)))]
  return graph.createNode('RECTANGLE', pageOf(graph), { name, fills, ...layer })
}

const shownBytes = (graph: SceneGraph, name: string) =>
  expectDefined(
    graph.images.get(expectDefined(layerNamed(graph, name).fills[0].imageHash, 'name')),
    'bytes'
  )

describe('a clean copy', () => {
  test('holds the finished picture, and no byte of what it was made from', async () => {
    const graph = new SceneGraph()
    maskedLayer(graph, pageOf(graph), maskedPictures(1))
    // Opened from a file, whose records say what the layer was made from as well.
    const source = await reopened(await exportFigFile(graph))
    const before = structuredClone(layerNamed(source, 'Photo'))
    const { file, left } = await cleaned(source)

    expect(left).toEqual({
      masks: 1,
      earlier: 3,
      hidden: 0,
      parts: 0,
      unused: 0,
      library: false,
      unchecked: 0,
      whole: []
    })
    const pictures = picturesIn(file)
    expect(pictures).toHaveLength(1)
    const dataRaw = recordBytes(file)
    for (const name of Object.values(digestsOf(maskedPictures(1)))) {
      expect(holdsBytes(dataRaw, new TextEncoder().encode(name))).toBe(false)
      expect(holdsBytes(dataRaw, new Uint8Array(Buffer.from(name, 'hex')))).toBe(false)
    }

    const copy = await reopened(file)
    const photo = layerNamed(copy, 'Photo')
    expect(recipeState(photo, copy.images)).toBe('none')
    expect(layerMediaHashes(photo)).toHaveLength(1)
    expect(photo.pluginData.map(({ key }) => key)).not.toContain('pictureOriginal')

    // It looks the same, and where nothing shows there is no colour to read either.
    const shown = shownBytes(copy, 'Photo')
    const pixels = (await decodePNG(shown)).toRgba()
    expect(pixels).toEqual(await visiblePixels(maskedPictures(1).shown))
    expect(await visiblePixels(maskedPictures(1).shown)).not.toEqual(
      (await decodePNG(maskedPictures(1).shown)).toRgba()
    )

    // The open document is as it was, and saves all of it.
    const kept = layerNamed(source, 'Photo')
    expect(kept).toEqual(before)
    expect(picturesOf(source, kept)).toEqual(digestsOf(maskedPictures(1)))
    const again = await reopened(await exportFigFile(source))
    expect(picturesOf(again, layerNamed(again, 'Photo'))).toEqual(digestsOf(maskedPictures(1)))
  })

  test('has no picture that only hidden layers or no layers have', async () => {
    const graph = new SceneGraph()
    picture(graph, 'Shown', 1)
    picture(graph, 'Hidden', 2, { visible: false })
    const both = [seededPicture(3), seededPicture(4)].map((bytes) => imageFill(store(graph, bytes)))
    picture(graph, 'Half', 3, { fills: [both[0], { ...both[1], visible: false }] })
    const group = graph.createNode('FRAME', pageOf(graph), { name: 'Group', visible: false })
    graph.reparentNode(picture(graph, 'Inside', 5).id, group.id)
    const switched = graph.createNode('COMPONENT', pageOf(graph), { name: 'Card' })
    const optional = picture(graph, 'Optional', 6, {
      visible: false,
      componentPropertyReferences: [{ propertyId: '9:9', field: 'VISIBLE' }]
    })
    graph.reparentNode(optional.id, switched.id)
    store(graph, seededPicture(7))

    const { file, left } = await cleaned(graph)
    expect(left).toMatchObject({ masks: 0, earlier: 0, hidden: 3, unused: 1 })
    expect(cleanCopyReport(graph)).toMatchObject({ hidden: 3, unused: 1 })
    const names = picturesIn(file).map(computeImageHash)
    // Pictures that were not made here stay to the byte.
    expect(names.toSorted()).toEqual(
      [1, 3, 6].map((seed) => computeImageHash(seededPicture(seed))).toSorted()
    )
    const copy = await reopened(file)
    expect(layerNamed(copy, 'Hidden').fills).toEqual([])
    expect(layerNamed(copy, 'Half').fills).toHaveLength(1)
  })

  test('cleans the copies in instances as well, those with a picture of their own too', async () => {
    const graph = new SceneGraph()
    const card = graph.createNode('COMPONENT', pageOf(graph), { name: 'Card' })
    maskedLayer(graph, card.id, maskedPictures(1))
    graph.createInstance(card.id, pageOf(graph), { name: 'Same' })
    const own = graph.createInstance(card.id, pageOf(graph), { name: 'Own' })
    const [copyId] = expectDefined(own, 'instance').childIds
    setRecipe(graph, copyId, maskRecipe(graph, maskedPictures(30)))
    recordInstanceOverride(graph, copyId, ['fills'])

    const { file, left } = await cleaned(await reopened(await exportFigFile(graph)))
    expect(left).toMatchObject({ masks: 3, earlier: 6, hidden: 0, unused: 0 })
    expect(picturesIn(file)).toHaveLength(2)
    const records = recordBytes(file)
    for (const seed of [1, 30]) {
      const { original, source, mask } = digestsOf(maskedPictures(seed))
      for (const name of [original, source, mask])
        expect(holdsBytes(records, new Uint8Array(Buffer.from(name, 'hex')))).toBe(false)
    }
    const copy = await reopened(file)
    const photos = [...copy.getAllNodes()].filter(({ name }) => name === 'Photo')
    expect(photos).toHaveLength(3)
    expect(new Set(photos.map(({ fills }) => fills[0].imageHash)).size).toBe(2)
    for (const photo of photos) expect(recipeState(photo, copy.images)).toBe('none')
  })

  test('leaves behind the version published as a library', async () => {
    const graph = new SceneGraph()
    const card = graph.createNode('COMPONENT', pageOf(graph), {
      name: 'Card',
      componentKey: 'card'
    })
    const node = maskedLayer(graph, card.id, maskedPictures(1))
    await publishLibraryInDocument(graph, { libraryId: 'design-system', name: 'Design system' })
    graph.updateNode(node.id, {
      fills: [imageFill(store(graph, seededPicture(20)))],
      pluginData: []
    })

    const { file, left } = await cleaned(graph)
    expect(left).toMatchObject({ library: true, earlier: 0, unused: 4 })
    const names = picturesIn(file).map(computeImageHash)
    expect(names).toEqual([computeImageHash(seededPicture(20))])
  })

  test('has a clipped photo as it shows for other programs too, also in instances', async () => {
    const graph = new SceneGraph()
    const card = graph.createNode('COMPONENT', pageOf(graph), { name: 'Card' })
    const base = graph.createNode('RECTANGLE', card.id, { width: 20, height: 20 })
    graph.updateNode(base.id, { fills: [solid(0, 0, 0)], opacity: 0.5 })
    const layer = picture(graph, 'Clipped', 1, { width: 40, height: 40 })
    graph.reparentNode(layer.id, card.id)
    graph.updateNode(layer.id, { pluginData: withClipToBelow(layer, true) })
    graph.createInstance(card.id, pageOf(graph))
    const { file } = await cleaned(graph)

    // One holds its own colours, for the layer below to clip, and one is as see-through as that.
    const pictures = await Promise.all(picturesIn(file).map((bytes) => decodePNG(bytes)))
    const whole = await decodePNG(seededPicture(1))
    const alphas = pictures.map((grid) => grid.colorAt(5, 5)[3]).toSorted((a, b) => a - b)
    const own = whole.colorAt(5, 5)[3]
    expect(alphas).toEqual([Math.round((own * 128) / 255), own])
    for (const grid of pictures) expect(grid.colorAt(30, 30)).toEqual([0, 0, 0, 0])

    const copy = await reopened(file)
    const shows = [...copy.getAllNodes()].filter(({ name }) => name === 'Clipped')
    expect(shows).toHaveLength(2)
    for (const node of shows) {
      expect(isClippedToBelow(node)).toBe(true)
      expect(recipeState(node, copy.images)).toBe('none')
      const bytes = expectDefined(copy.images.get(node.fills[0].imageHash ?? ''), 'bytes')
      expect((await decodePNG(bytes)).colorAt(5, 5)).toEqual(whole.colorAt(5, 5))
    }
  })
})

describe('a forgotten original', () => {
  test('is in no file any more, though undo can bring it back', async () => {
    const graph = new SceneGraph()
    const original = store(graph, seededPicture(1))
    const node = picture(graph, 'Cut', 1)
    const cut = imageFill(store(graph, seededPicture(2)))
    graph.updateNode(node.id, pictureChanges(node, 0, cut, original))
    const source = await reopened(await exportFigFile(graph))
    const opens = layerNamed(source, 'Cut')
    expect(layerMediaHashes(opens)).toContain(original)
    const before = opens.pluginData

    const changes = expectDefined(withoutOriginal(opens), 'changes')
    source.updateNode(opens.id, changes)
    forgetPictures(source, [original])
    const names = async () => picturesIn(await exportFigFile(source)).map(computeImageHash)
    expect(await names()).toEqual([computeImageHash(seededPicture(2))])

    source.updateNode(opens.id, { pluginData: before })
    expect(await names()).toContain(original)
  })
})
