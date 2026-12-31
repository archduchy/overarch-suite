import { afterEach, describe, expect, spyOn, test } from 'bun:test'
import { crc32 } from 'node:zlib'

import { loadInterRegular } from '#core-tests/helpers/flatten'
import { layerNamed, seededPicture, setRecipe, store } from '#core-tests/helpers/recipes'
import { ck, imageFill } from '#core-tests/pixels/helpers'
import { unzipSync } from 'fflate'

import { decodePNG, encodePNG, TileGrid } from '@open-pencil/pixels'
import { SceneGraph, type Effect, type Fill, type SceneNode } from '@open-pencil/scene-graph'
import { blurReach } from '@open-pencil/scene-graph/blur'
import { recordInstanceOverride } from '@open-pencil/scene-graph/instances'
import { isClippedToBelow, withClipToBelow } from '@open-pencil/scene-graph/pictures'
import { createSharedStyle } from '@open-pencil/scene-graph/shared-styles'
import { expectDefined } from '@open-pencil/test-support/assert'

import {
  cleanCopyReport,
  exportFigFile,
  parseFigFile,
  type CleanCopyReport
} from '#core/io/formats/fig'
import { headlessRenderNodes } from '#core/io/formats/raster/headless'
import { releaseFigArchive } from '#core/kiwi/fig/session/archive/access'

const SIZE = 40

const opened: SceneGraph[] = []
afterEach(() => {
  for (const graph of opened.splice(0)) releaseFigArchive(graph)
})

const pageOf = (graph: SceneGraph) => graph.getPages()[0].id

const solid = (r: number, g: number, b: number, opacity = 1): Fill => ({
  type: 'SOLID',
  color: { r, g, b, a: 1 },
  opacity,
  visible: true
})

const effect = (type: Effect['type'], radius: number, more: Partial<Effect> = {}): Effect => ({
  type,
  radius,
  visible: true,
  color: { r: 0, g: 0, b: 0, a: 1 },
  offset: { x: 0, y: 0 },
  spread: 0,
  ...more
})

/** A photo without two pixels alike: how red one is tells its column, how green its row. */
function photoOf(blue: number, width = SIZE, height = SIZE): Uint8Array {
  const pixels = new Uint8ClampedArray(width * height * 4)
  for (let at = 0, i = 0; at < pixels.length; at += 4, i++)
    pixels.set([10 + (i % width), 10 + Math.floor(i / width), blue, 255], at)
  return new Uint8Array(encodePNG(TileGrid.fromRgba(pixels, width, height)))
}

/** A chunk of a PNG that holds whole numbers. */
function pngChunk(type: string, numbers: readonly number[]): Buffer {
  const body = Buffer.alloc(4 + numbers.length * 4)
  body.write(type, 'latin1')
  for (const [index, number] of numbers.entries()) body.writeUInt32BE(number, 4 + index * 4)
  const [length, check] = [Buffer.alloc(4), Buffer.alloc(4)]
  length.writeUInt32BE(numbers.length * 4)
  check.writeUInt32BE(crc32(body))
  return Buffer.concat([length, body, check])
}

const placeOf = (r: number, g: number) => `${r - 10},${g - 10}`

type Layer = Partial<SceneNode>

/** A document on yellow ground, whose layers are added bottom to top. */
function scene() {
  const graph = new SceneGraph()
  const add = (name: string, layer: Layer = {}, parentId = pageOf(graph)) =>
    graph.createNode(layer.type ?? 'RECTANGLE', parentId, {
      name,
      width: SIZE,
      height: SIZE,
      ...layer
    })
  const clip = (name: string, layer: Layer = {}, parentId = pageOf(graph)) => {
    const node = add(name, layer, parentId)
    graph.updateNode(node.id, { pluginData: withClipToBelow(node, true) })
    return node
  }
  const photo = (blue: number, more: Partial<Fill> = {}, width = SIZE, height = SIZE) =>
    imageFill(store(graph, photoOf(blue, width, height)), more)
  add('Ground', { fills: [solid(1, 1, 0)] })
  return { graph, add, clip, photo }
}

async function cleaned(graph: SceneGraph, options: Parameters<typeof exportFigFile>[1] = {}) {
  const told: CleanCopyReport[] = []
  const file = await exportFigFile(graph, { ck, ...options, onCleaned: (left) => told.push(left) })
  const copy = await parseFigFile(new Uint8Array(file).buffer)
  opened.push(copy)
  return { file, copy, left: expectDefined(told.at(-1), 'report') }
}

async function draw(graph: SceneGraph, scale = 1) {
  const page = pageOf(graph)
  const ids = expectDefined(graph.getNode(page)).childIds
  const png = await headlessRenderNodes(graph, page, [...ids], { scale, format: 'PNG' })
  return (await decodePNG(expectDefined(png, 'picture'))).toRgba()
}

/** How many pixels two pictures of the same size differ in. */
function differing(a: Uint8ClampedArray, b: Uint8ClampedArray): number {
  expect(a.length).toBe(b.length)
  let count = 0
  for (let at = 0; at < a.length; at += 4)
    if ([0, 1, 2, 3].some((channel) => a[at + channel] !== b[at + channel])) count++
  return count
}

/** Which pixels of the photo with this much blue can be read in a file, as `column,row`. */
async function readable(file: Uint8Array, blue: number): Promise<Set<string>> {
  const found = new Set<string>()
  for (const [name, bytes] of Object.entries(unzipSync(file))) {
    if (!name.startsWith('images/') || bytes.length === 0) continue
    // oxlint-disable-next-line no-await-in-loop -- a handful of small pictures
    const pixels = (await decodePNG(bytes)).toRgba()
    for (let at = 0; at < pixels.length; at += 4)
      if (pixels[at + 2] === blue) found.add(placeOf(pixels[at], pixels[at + 1]))
  }
  return found
}

function box(left: number, top: number, width: number, height: number): Set<string> {
  const places = new Set<string>()
  for (let y = top; y < top + height; y++)
    for (let x = left; x < left + width; x++) places.add(`${x},${y}`)
  return places
}

/** The box a blur or a part of a pixel spreads `places` over at most, inside the photo. */
const grown = (left: number, top: number, width: number, height: number, by: number) => {
  const x = Math.max(0, left - by)
  const y = Math.max(0, top - by)
  return box(x, y, Math.min(SIZE, left + width + by) - x, Math.min(SIZE, top + height + by) - y)
}

const SCALES = [1, 2, 3, 4]

async function expectSameLook(before: SceneGraph, after: SceneGraph, scales = SCALES) {
  for (const scale of scales) {
    // oxlint-disable-next-line no-await-in-loop -- one renderer draws one picture after another
    const difference = differing(await draw(before, scale), await draw(after, scale))
    expect({ scale, difference }).toEqual({ scale, difference: 0 })
  }
}

const base: Layer = { x: 10, y: 10, width: 15, height: 20, fills: [solid(0, 0, 1)] }
const blur = blurReach(4)

describe('a photo clipped to the layer below, in a clean copy', () => {
  test('is counted before the copy is made, and after it when a part is gone', async () => {
    const { graph, add, clip, photo } = scene()
    add('Free', { fills: [photo(100)] })
    expect(cleanCopyReport(graph).parts).toBe(0)
    add('Base', base)
    const node = clip('Photo', { fills: [photo(200)] })
    expect(cleanCopyReport(graph)).toMatchObject({ parts: 1, whole: [] })
    expect((await cleaned(graph)).left).toMatchObject({ parts: 1, whole: [] })
    // One that the layer below lets through whole.
    graph.updateNode(node.id, { x: 12, y: 12, width: 4, height: 4 })
    expect(cleanCopyReport(graph).parts).toBe(1)
    expect((await cleaned(graph)).left.parts).toBe(0)
  })

  const bases: Array<[string, Layer, Set<string>]> = [
    ['solid', {}, box(10, 10, 15, 20)],
    ['half see-through', { opacity: 0.5 }, box(10, 10, 15, 20)],
    ['with a half see-through fill', { fills: [solid(0, 0, 1, 0.5)] }, box(10, 10, 15, 20)],
    ['multiplied with what is behind', { blendMode: 'MULTIPLY' }, box(10, 10, 15, 20)],
    ['blurred', { effects: [effect('LAYER_BLUR', 4)] }, grown(10, 10, 15, 20, blur)],
    [
      'with a soft shadow',
      { effects: [effect('DROP_SHADOW', 4, { offset: { x: 3, y: 2 } })] },
      grown(10, 10, 15, 20, blur + 3)
    ],
    ['round', { type: 'ELLIPSE' }, box(10, 10, 15, 20)],
    ['turned', { rotation: 30 }, box(0, 0, SIZE, SIZE)]
  ]
  for (const [name, layer, most] of bases)
    test(`looks the same and has nothing outside of a base that is ${name}`, async () => {
      const { graph, add, clip, photo } = scene()
      add('Base', { ...base, ...layer })
      clip('Photo', { fills: [photo(200)] })
      const { file, copy, left } = await cleaned(graph)
      await expectSameLook(graph, copy)
      const found = await readable(file, 200)
      expect(found.size).toBeGreaterThan(200)
      expect(found.size).toBeLessThan(SIZE * SIZE)
      expect([...found].filter((place) => !most.has(place))).toEqual([])
      expect(left.whole).toEqual([])
      expect(isClippedToBelow(layerNamed(copy, 'Photo'))).toBe(true)
    })

  test('looks the same with other layers over it, however they are mixed', async () => {
    const { graph, add, clip, photo } = scene()
    add('Base', { ...base, opacity: 0.7, blendMode: 'SCREEN' })
    clip('Photo', { fills: [photo(200)], blendMode: 'MULTIPLY' })
    clip('Tint', { fills: [solid(1, 0, 0, 0.5)], blendMode: 'OVERLAY' })
    clip('Second', { x: 5, fills: [photo(100)], opacity: 0.6 })
    add('Above', { x: 20, y: 20, width: 10, height: 10, fills: [solid(0, 1, 1)] })
    const { file, copy, left } = await cleaned(graph)
    await expectSameLook(graph, copy)
    expect(await readable(file, 200)).toEqual(box(10, 10, 15, 20))
    expect(await readable(file, 100)).toEqual(box(5, 10, 15, 20))
    expect(left.whole).toEqual([])
    expect(isClippedToBelow(layerNamed(copy, 'Tint'))).toBe(true)
  })

  test('has only what shows of each of several fills and of one that repeats', async () => {
    const { graph, add, clip, photo } = scene()
    add('Base', { x: 0, y: 0, width: 10, height: 10, fills: [solid(0, 0, 1)] })
    clip('Two', { fills: [photo(200), photo(100, { opacity: 0.5 })] })
    add('Other', { x: 24, y: 24, width: 12, height: 12, fills: [solid(0, 0, 1)] })
    clip('Tiles', { fills: [photo(150, { imageScaleMode: 'TILE' }, 20, 20)] })
    const { file, copy, left } = await cleaned(graph)
    await expectSameLook(graph, copy)
    expect(await readable(file, 200)).toEqual(box(0, 0, 10, 10))
    expect(await readable(file, 100)).toEqual(box(0, 0, 10, 10))
    expect(await readable(file, 150)).toEqual(box(4, 4, 12, 12))
    expect(left.whole).toEqual([])
  })

  test('has only what shows of a photo that was drawn larger, smaller or off the pixels', async () => {
    const { graph, add, clip, photo } = scene()
    add('Base', base)
    clip('Smaller', { fills: [photo(200, {}, 160, 160)] })
    add('Next', { ...base, x: 27, width: 9 })
    clip('Larger', { fills: [photo(100, {}, 16, 16)] })
    add('Last', { ...base, x: 1, width: 5 })
    clip('Off', { x: 0.4, y: 0.7, fills: [photo(150)] })
    const { file, copy, left } = await cleaned(graph)
    await expectSameLook(graph, copy)
    const smaller = await readable(file, 200)
    expect(smaller.size).toBeGreaterThanOrEqual(60 * 80)
    expect(smaller.size).toBeLessThan(90 * 110)
    expect((await readable(file, 100)).size).toBeLessThan(9 * 13)
    expect((await readable(file, 150)).size).toBeLessThan(12 * 27)
    expect(left.whole).toEqual([])
  })

  test('has the tiles that show in letters which leave their box', async () => {
    await loadInterRegular()
    const { graph, add, clip, photo } = scene()
    add('Base', { x: 4, y: 2, width: 34, height: 30, fills: [solid(0, 0, 1)] })
    clip('Letters', {
      type: 'TEXT',
      text: 'W',
      fontFamily: 'Inter',
      fontWeight: 400,
      fontSize: 34,
      textAutoResize: 'NONE',
      width: 8,
      height: 8,
      fills: [photo(200, { imageScaleMode: 'TILE' })]
    })
    const { file, copy, left } = await cleaned(graph)
    await expectSameLook(graph, copy)
    const found = await readable(file, 200)
    expect(found.has('20,20')).toBe(true)
    expect([...found].filter((place) => !box(4, 2, 34, 30).has(place))).toEqual([])
    expect(left.whole).toEqual([])
  })

  test('keeps the color profile of a photo, and the colors that only it has', async () => {
    const { graph, add, clip, photo } = scene()
    add('Base', base)
    // Wide reds and greens, as in the photos of most phones: a gamma of 2.2 and Display P3.
    const chunks = [
      pngChunk('gAMA', [45455]),
      pngChunk('cHRM', [31270, 32900, 68000, 32000, 26500, 69000, 15000, 6000])
    ]
    const plain = photoOf(200)
    const wide = Buffer.concat([plain.subarray(0, 33), ...chunks, plain.subarray(33)])
    clip('Photo', { fills: [{ ...photo(100), imageHash: store(graph, new Uint8Array(wide)) }] })
    const { file, copy, left } = await cleaned(graph)
    await expectSameLook(graph, copy)
    expect(await readable(file, 200)).toEqual(box(10, 10, 15, 20))
    expect(left.whole).toEqual([])
  })

  test('names nothing it was cut out of, clipped or not', async () => {
    const { graph, add, clip } = scene()
    add('Base', base)
    const [shown, from, made] = [200, 100, 50].map((blue) => store(graph, photoOf(blue)))
    const recipe = { version: 1 as const, shown, source: made, cut: { from, made } }
    for (const layer of [
      clip('Clipped', { fills: [solid(0, 0, 0)] }),
      add('Free', { x: 60, fills: [solid(0, 0, 0)] })
    ])
      setRecipe(graph, layer.id, { ...recipe, images: [shown, from, made] })
    const { file, copy } = await cleaned(graph)
    await expectSameLook(graph, copy)
    expect((await readable(file, 200)).size).toBe(SIZE * SIZE)
    for (const blue of [100, 50]) expect((await readable(file, blue)).size).toBe(0)
    const written = JSON.stringify([...copy.getAllNodes()].map(({ pluginData }) => pluginData))
    for (const text of ['cut', from, made]) expect(written).not.toContain(text)
    expect(isClippedToBelow(layerNamed(copy, 'Clipped'))).toBe(true)
  })

  test('loses its hidden parts too when the file has no room for a clipped picture', async () => {
    const { graph, add, clip, photo } = scene()
    add('Base', base)
    clip('Photo', { fills: [photo(200)] })
    const { file, copy, left } = await cleaned(graph, { drawClipped: null })
    await expectSameLook(graph, copy)
    expect(await readable(file, 200)).toEqual(box(10, 10, 15, 20))
    expect(left.whole).toEqual([])
  })

  test('shows in an instance with a photo of its own only what is seen there', async () => {
    const { graph, add, clip, photo } = scene()
    const card = add('Card', { type: 'COMPONENT', fills: [] })
    add('Base', base, card.id)
    clip('Photo', { fills: [photo(200)] }, card.id)
    const own = expectDefined(graph.createInstance(card.id, pageOf(graph), { name: 'Own', x: 50 }))
    const copyId = expectDefined(
      own.childIds.find((id) => graph.getNode(id)?.name === 'Photo'),
      'copy'
    )
    graph.updateNode(copyId, { fills: [photo(100)] })
    recordInstanceOverride(graph, copyId, ['fills'])
    const { file, copy, left } = await cleaned(graph)
    await expectSameLook(graph, copy)
    for (const blue of [200, 100]) expect(await readable(file, blue)).toEqual(box(10, 10, 15, 20))
    expect(left.whole).toEqual([])
  })

  test('has all a photo shows in several places, and the whole one if it is whole in one', async () => {
    const { graph, add, clip, photo } = scene()
    add('Base', { ...base, width: 5 })
    clip('Photo', { fills: [photo(200)] })
    add('Next', { ...base, x: 30, width: 5 })
    clip('Again', { fills: [photo(200)] })
    const twice = await cleaned(graph)
    await expectSameLook(graph, twice.copy)
    expect(await readable(twice.file, 200)).toEqual(
      new Set([...box(10, 10, 5, 20), ...box(30, 10, 5, 20)])
    )
    add('Free', { x: 60, fills: [photo(200)] })
    const free = await cleaned(graph)
    await expectSameLook(graph, free.copy)
    expect((await readable(free.file, 200)).size).toBe(SIZE * SIZE)
    expect(free.left.whole).toEqual([])
  })
})

describe('a photo under a mask, in a clean copy', () => {
  const masks: Array<[string, Layer, Set<string>]> = [
    ['a shape', { maskType: 'VECTOR' }, box(10, 10, 15, 20)],
    ['how opaque a layer is', { maskType: 'ALPHA', opacity: 0.5 }, box(10, 10, 15, 20)],
    ['how light it is', { maskType: 'LUMINANCE', fills: [solid(1, 1, 1)] }, box(10, 10, 15, 20)],
    ['a soft shape', { effects: [effect('LAYER_BLUR', 4)] }, grown(10, 10, 15, 20, blur)]
  ]
  for (const [name, layer, most] of masks)
    test(`has nothing outside of a mask by ${name}`, async () => {
      const { graph, add, photo } = scene()
      const group = add('Group', { type: 'GROUP' })
      add('Mask', { ...base, isMask: true, ...layer }, group.id)
      const inner = add('Inner', { type: 'GROUP' }, group.id)
      add('Photo', { fills: [photo(200)] }, inner.id)
      const { file, copy, left } = await cleaned(graph)
      await expectSameLook(graph, copy)
      const found = await readable(file, 200)
      expect(found.size).toBeGreaterThanOrEqual(15 * 20)
      expect(found.size).toBeLessThan(SIZE * SIZE)
      expect([...found].filter((place) => !most.has(place))).toEqual([])
      expect(left.whole).toEqual([])
    })

  test('has what any of several masks and the layer below it let through', async () => {
    const { graph, add, clip, photo } = scene()
    const group = add('Group', { type: 'GROUP' })
    add('Mask', { ...base, isMask: true }, group.id)
    add('Second', { ...base, x: 30, width: 5, isMask: true }, group.id)
    add('Base', { y: 15, height: 5, fills: [solid(0, 0, 1)] }, group.id)
    clip('Photo', { fills: [photo(200)] }, group.id)
    const { file, copy, left } = await cleaned(graph)
    await expectSameLook(graph, copy)
    expect(await readable(file, 200)).toEqual(
      new Set([...box(10, 15, 15, 5), ...box(30, 15, 5, 5)])
    )
    expect(left.whole).toEqual([])
  })
})

describe('a photo whose hidden parts stay in a clean copy', () => {
  const cases: Array<[string, (made: ReturnType<typeof scene>) => void]> = [
    ['glass over it', ({ clip }) => clip('Glass', { effects: [effect('GLASS', 4)] })],
    [
      'a place in an outline as well',
      ({ clip, photo }) =>
        clip('Outline', {
          strokes: [{ ...photo(200), weight: 4, align: 'INSIDE' }]
        })
    ]
  ]
  for (const [name, more] of cases)
    test(`is named, with ${name}`, async () => {
      const made = scene()
      const { graph, add, clip, photo } = made
      add('Base', base)
      clip('Photo', { fills: [photo(200)] })
      more(made)
      expect(cleanCopyReport(graph).whole).toContain('Photo')
      const { file, copy, left } = await cleaned(graph)
      await expectSameLook(graph, copy)
      expect((await readable(file, 200)).size).toBe(SIZE * SIZE)
      expect(left.whole).toContain('Photo')
    })

  const mayMove: Array<[string, (made: ReturnType<typeof scene>, photo: SceneNode) => void]> = [
    [
      'it moves',
      ({ graph }, photo) =>
        graph.updateNode(photo.id, {
          motionPresets: [{ kind: 'rotation', settings: {}, offset: 0 }]
        })
    ],
    [
      'a style has it as well',
      ({ graph }, { fills }) => createSharedStyle(graph, 'FILL', { name: 'Style', fills })
    ]
  ]
  for (const [name, more] of mayMove)
    test(`is named when ${name}`, async () => {
      const made = scene()
      const { graph, add, clip, photo } = made
      add('Base', base)
      more(made, clip('Photo', { fills: [photo(200)] }))
      expect(cleanCopyReport(graph).whole).toEqual(['Photo'])
      const { file, left } = await cleaned(graph)
      expect((await readable(file, 200)).size).toBe(SIZE * SIZE)
      expect(left.whole).toEqual(['Photo'])
    })

  test('is named when a variable can hide its mask', async () => {
    const { graph, add, photo } = scene()
    const group = add('Group', { type: 'GROUP' })
    const mask = add('Mask', { ...base, isMask: true }, group.id)
    add('Photo', { fills: [photo(200)] }, group.id)
    const collection = graph.createCollection('Switches')
    const variable = graph.createVariable('On', 'BOOLEAN', collection.id, true)
    graph.bindVariable(mask.id, 'visible', variable.id)
    expect(cleanCopyReport(graph).whole).toEqual(['Photo'])
    const { file, left } = await cleaned(graph)
    expect((await readable(file, 200)).size).toBe(SIZE * SIZE)
    expect(left.whole).toEqual(['Photo'])
  })

  test('is not named when a pattern repeats all of it', async () => {
    const { graph, add, clip, photo } = scene()
    add('Base', base)
    const source = clip('Photo', { fills: [photo(200)] })
    add('Pattern', {
      x: 60,
      width: 80,
      fills: [{ ...solid(0, 0, 0), type: 'PATTERN', sourceNodeId: source.id }]
    })
    const { file, copy, left } = await cleaned(graph)
    await expectSameLook(graph, copy)
    expect((await readable(file, 200)).size).toBe(SIZE * SIZE)
    expect(left.whole).toEqual([])
  })

  test('is named when nothing can be drawn', async () => {
    const { graph, add, clip, photo } = scene()
    add('Base', base)
    clip('Photo', { fills: [photo(200)] })
    const surface = spyOn(ck, 'MakeSurface').mockReturnValue(null)
    try {
      expect(cleanCopyReport(graph).whole).toEqual([])
      const { file, left } = await cleaned(graph)
      expect((await readable(file, 200)).size).toBe(SIZE * SIZE)
      expect(left.whole).toEqual(['Photo'])
    } finally {
      surface.mockRestore()
    }
  })

  test('is named when it can not be read', async () => {
    const { graph, add, clip } = scene()
    add('Base', base)
    const broken = seededPicture(1).slice(0, 9)
    clip('Photo', { fills: [imageFill(store(graph, broken))] })
    const { left } = await cleaned(graph)
    expect(left.whole).toEqual(['Photo'])
  })
})
