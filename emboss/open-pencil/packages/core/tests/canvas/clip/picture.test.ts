import { afterAll, describe, expect, spyOn, test } from 'bun:test'

import { SkiaRenderer } from '@open-pencil/core/canvas'
import { getCanvasKit } from '@open-pencil/core/canvaskit'
import { TileGrid, decodePNG, encodePNG } from '@open-pencil/pixels'
import { type Effect, type Fill, SceneGraph, type SceneNode } from '@open-pencil/scene-graph'
import { reconcileVariableBindings } from '@open-pencil/scene-graph/variables'
import { expectDefined } from '@open-pencil/test-support/assert'
import { storeImageBytes } from '@open-pencil/test-support/scene'

import { drawClippedPicture } from '#core/canvas/clip/picture'

import { clip, drawn, HEIGHT, numbersFrom, picture, solid, WIDTH } from './scenes'

const ck = await getCanvasKit()
const renderer = new SkiaRenderer(ck, expectDefined(ck.MakeSurface(1, 1)))

const SHADOW: Effect = {
  type: 'DROP_SHADOW',
  color: { r: 0, g: 0, b: 0, a: 1 },
  offset: { x: 0, y: 0 },
  radius: 0,
  spread: 20,
  visible: true,
  blendMode: 'NORMAL'
}

/** The middle of the picture, twice as large. */
const CROP = { m00: 0.5, m01: 0, m02: 0.25, m10: 0, m11: 0.5, m12: 0.25 }

const inRange = (value: number, from: number, to: number) => value >= from && value < to

/** A photo clipped to a layer below it; `fields` go to one or the other. */
function photoOn(
  base: Partial<SceneNode>,
  photo: Partial<SceneNode> = {},
  { pixels = picture(numbersFrom(9)), width = WIDTH, height = HEIGHT, ...fill }: PhotoOptions = {}
) {
  const graph = new SceneGraph()
  const page = graph.getPages()[0].id
  const frame = graph.createNode('FRAME', page, {
    width: 200,
    height: 200,
    fills: [],
    clipsContent: true
  })
  const box = { width: WIDTH, height: HEIGHT }
  const below = graph.createNode('RECTANGLE', frame.id, {
    ...box,
    fills: [solid(0, 0, 0)],
    ...base
  })
  const file = encodePNG(TileGrid.fromRgba(pixels, width, height))
  const layer = graph.createNode('RECTANGLE', frame.id, {
    ...box,
    fills: [
      {
        type: 'IMAGE',
        color: { r: 0, g: 0, b: 0, a: 1 },
        opacity: 1,
        visible: true,
        imageHash: storeImageBytes(graph, file),
        imageScaleMode: 'FILL',
        ...fill
      }
    ],
    ...photo
  })
  return { graph, frame, base: below, photo: clip(graph, layer), pixels }
}

interface PhotoOptions extends Partial<Fill> {
  pixels?: Uint8Array
  width?: number
  height?: number
}

const made = (graph: SceneGraph, node: SceneNode) =>
  drawClippedPicture(ck, graph, node.id, 0, renderer)

const madePixels = async (graph: SceneGraph, node: SceneNode) =>
  (await decodePNG(expectDefined(await made(graph, node), 'picture'))).toRgba()

describe('the picture of a clipped layer for other programs', () => {
  test('has its own colors, and its alpha times that of the layer below', async () => {
    // The right half of the picture is over the base, which is half see-through.
    const { graph, photo, pixels } = photoOn({ x: 24, fills: [solid(0, 0, 0, 0.5)], opacity: 0.8 })
    const out = await madePixels(graph, photo)
    for (let at = 0; at < out.length; at += 4) {
      const x = (at / 4) % WIDTH
      const alpha = x < 24 ? 0 : pixels[at + 3] * 0.4
      expect(Math.abs(out[at + 3] - alpha)).toBeLessThanOrEqual(1)
      for (let channel = at; channel < at + 3; channel++) {
        expect(out[channel]).toBe(out[at + 3] > 0 ? pixels[channel] : 0)
      }
    }
  })

  test('is the same whole number of pixels, however the layer shows it', async () => {
    const pixels = picture(numbersFrom(3), true)
    const { graph, photo } = photoOn(
      {},
      { width: 20, height: 40 },
      { pixels, imageScaleMode: 'FIT' }
    )
    const grid = await decodePNG(expectDefined(await made(graph, photo)))
    expect([grid.width, grid.height]).toEqual([WIDTH, HEIGHT])
  })

  // Where the base covers a pixel wholly or not at all, both ways of clipping give the same.
  test.each([
    ['turned', { x: 30, y: 20, rotation: 30 }, {}],
    ['mirrored', { x: 10, flipX: true, rotation: -20 }, {}],
    ['leaning', { x: 12, y: 6, skew: 20 }, {}],
    ['cropped', { x: 8, y: 8 }, { imageScaleMode: 'CROP', imageTransform: CROP }],
    ['fitted into its box', { width: 40, height: 60 }, { imageScaleMode: 'FIT' }],
    ['with its picture turned', { width: 60, height: 60 }, { imageRotation: 90 }]
  ] as const)('looks as it does here with the layer %s', async (_name, layer, fill) => {
    const pixels = new Uint8Array(480 * 320 * 4)
    for (let at = 0; at < pixels.length; at += 4)
      pixels.set([((at / 4) % 480) >> 1, Math.floor(at / 1920) >> 1, 90, 255], at)
    const scene = () =>
      photoOn({ x: 5, y: 5, width: 50, height: 40, fills: [solid(1, 0, 0)], rotation: 12 }, layer, {
        pixels,
        width: 480,
        height: 320,
        ...fill
      })
    const here = scene()
    const there = scene()
    const png = expectDefined(await made(there.graph, there.photo))
    const imageHash = storeImageBytes(there.graph, png)
    clip(there.graph, there.photo, false)
    there.graph.updateNode(there.photo.id, {
      fills: there.photo.fills.map((paint) => ({ ...paint, imageHash }))
    })
    const [ours, theirs] = [here, there].map(({ graph, frame }) =>
      drawn(ck, renderer, graph, [frame.id])
    )
    let photoPixels = 0
    let edgePixels = 0
    for (let at = 0; at < ours.pixels.length; at += 4) {
      const [a, b] = [ours, theirs].map((from) => from.pixels.subarray(at, at + 4))
      if (a[3] === 255 && a[2] === 90) photoPixels++
      if (a.some((value, c) => Math.abs(value - b[c]) > 3)) edgePixels++
    }
    expect(photoPixels).toBeGreaterThan(300)
    // The outline of the base, 180 pixels long, and no more.
    expect(edgePixels).toBeLessThan(360)
  })

  test('takes the shape of the base and not its shadow', async () => {
    const { graph, photo } = photoOn({ x: 40, effects: [SHADOW], blendMode: 'MULTIPLY' })
    const out = await madePixels(graph, photo)
    for (let x = 0; x < 40; x++) expect(out[x * 4 + 3]).toBe(0)
    expect(out.some((value) => value > 0)).toBe(true)
  })

  test('takes the shape of a group and what is clipped in it', async () => {
    const { graph, photo, base } = photoOn({ visible: false })
    const group = graph.createNode('GROUP', expectDefined(base.parentId), { width: 48, height: 32 })
    const box = { width: 24, height: 32, fills: [solid(0, 0, 1)] }
    graph.createNode('RECTANGLE', group.id, box)
    const inner = graph.createNode('RECTANGLE', group.id, { ...box, x: 12 })
    clip(graph, inner)
    graph.insertChildAt(group.id, expectDefined(base.parentId), 1)
    const out = await madePixels(graph, photo)
    const covers = (from: number, to: number) =>
      out.some((value, at) => at % 4 === 3 && value > 0 && inRange((at >> 2) % WIDTH, from, to))
    expect([covers(0, 24), covers(24, 48)]).toEqual([true, false])
  })

  test('is all see-through on a hidden layer, which hides what is clipped to it', async () => {
    const { graph, photo } = photoOn({ visible: false })
    expect((await madePixels(graph, photo)).every((value) => value === 0)).toBe(true)
  })

  test('has no seams in a photo that is drawn in strips', async () => {
    const [width, height] = [3000, 1600]
    const pixels = new Uint8Array(width * height * 4).fill(255)
    const { graph, photo } = photoOn(
      { fills: [solid(0, 0, 0, 0.6)] },
      {},
      { pixels, width, height }
    )
    const out = await madePixels(graph, photo)
    // Without the picture's own edge, where the base ends too.
    for (let y = 1; y < height - 1; y++) expect(out[(y * width + 1500) * 4 + 3]).toBe(153)
  })

  test('is null where there is nothing to draw', async () => {
    const tiled = photoOn({}, {}, { imageScaleMode: 'TILE' })
    expect(await made(tiled.graph, tiled.photo)).toBeNull()

    const alone = photoOn({})
    alone.graph.deleteNode(alone.base.id)
    expect(await made(alone.graph, alone.photo)).toBeNull()

    const broken = photoOn({})
    broken.graph.images.set(
      expectDefined(broken.photo.fills[0].imageHash),
      new Uint8Array([1, 2, 3])
    )
    expect(await made(broken.graph, broken.photo)).toBeNull()

    const missing = photoOn({})
    missing.graph.images.clear()
    expect(await made(missing.graph, missing.photo)).toBeNull()
    expect(await drawClippedPicture(ck, missing.graph, 'nothing', 0, renderer)).toBeNull()
  })

  test('leaves the document as it is', async () => {
    const { graph, photo } = photoOn({ effects: [SHADOW] })
    const before = structuredClone([...graph.nodes])
    const images = [...graph.images]
    await made(graph, photo)
    expect([...graph.nodes]).toEqual(before)
    expect([...graph.images]).toEqual(images)
    expect(renderer.nodePictures.has(`${graph.getNode(photo.id)?.id}|clip-base`)).toBe(false)
  })

  test('is made again only when the picture or what the base covers changed', async () => {
    const { graph, photo, base } = photoOn({})
    const first = await made(graph, photo)
    graph.updateNode(base.id, { fills: [solid(1, 0, 0)] })
    expect(await made(graph, photo)).toBe(first)
    graph.updateNode(base.id, { x: 7 })
    const moved = await made(graph, photo)
    expect(moved).not.toBe(first)
    expect(await made(graph, photo)).toBe(moved)
    const other = encodePNG(TileGrid.fromRgba(picture(numbersFrom(77)), WIDTH, HEIGHT))
    const imageHash = storeImageBytes(graph, other)
    graph.updateNode(photo.id, { fills: [{ ...photo.fills[0], imageHash }] })
    expect(await made(graph, photo)).not.toBe(moved)
  })

  describe('is made without drawing the layer below again', () => {
    const draw = spyOn(renderer, 'withoutTextEdit')
    afterAll(() => draw.mockRestore())

    /** A photo on a layer with another in it, and how often a call draws them. */
    function scene() {
      const { graph, photo, base } = photoOn({ fills: [] })
      const inside = graph.createNode('RECTANGLE', base.id, { width: 20, height: 20 })
      const drawings = async () => {
        draw.mockClear()
        await made(graph, photo)
        return draw.mock.calls.length
      }
      const alphas = async () => (await madePixels(graph, photo)).filter((_, at) => at % 4 === 3)
      return { graph, photo, inside, drawings, alphas }
    }

    const imageOf = (graph: SceneGraph, photo: SceneNode, alpha: number): Fill => ({
      ...photo.fills[0],
      imageHash: storeImageBytes(
        graph,
        encodePNG(TileGrid.fromRgba(new Uint8Array(400).fill(alpha), 10, 10))
      )
    })

    test('as long as that stays the same', async () => {
      const { graph, photo, inside, drawings } = scene()
      expect(await drawings()).toBe(1)
      expect(await drawings()).toBe(0)
      graph.updateNode(inside.id, { x: 3, fills: [solid(0, 1, 0)] })
      expect(await drawings()).toBe(1)
      expect(await drawings()).toBe(0)
      graph.updateNode(photo.id, { rotation: 10 })
      expect(await drawings()).toBe(1)
      expect(await drawings()).toBe(0)
    })

    test('though that shows a picture, until it shows another', async () => {
      const { graph, photo, inside, drawings, alphas } = scene()
      const [half, full] = [128, 255].map((alpha) => imageOf(graph, photo, alpha))
      graph.updateNode(inside.id, { fills: [half] })
      const before = await alphas()
      expect(await drawings()).toBe(0)
      graph.updateNode(inside.id, { fills: [full] })
      expect(await drawings()).toBe(1)
      expect(await alphas()).not.toEqual(before)
      expect(await drawings()).toBe(0)
    })

    test('until the bytes of a picture in it are there', async () => {
      const { graph, photo, inside, drawings } = scene()
      const fill = imageOf(graph, photo, 255)
      const name = expectDefined(fill.imageHash)
      const bytes = expectDefined(graph.images.get(name))
      graph.images.delete(name)
      graph.updateNode(inside.id, { fills: [fill] })
      expect(await drawings()).toBe(1)
      graph.images.set(name, bytes)
      expect(await drawings()).toBe(1)
      expect(await drawings()).toBe(0)
    })

    test('though it has a pattern, until what that repeats changes', async () => {
      const { graph, inside, drawings } = scene()
      const page = graph.getPages()[0].id
      const source = graph.createNode('FRAME', page, { x: 500, width: 4, height: 4 })
      const dot = graph.createNode('RECTANGLE', source.id, { width: 2, height: 4 })
      graph.updateNode(inside.id, {
        fills: [{ ...solid(0, 0, 0), type: 'PATTERN', sourceNodeId: source.id }]
      })
      expect(await drawings()).toBe(1)
      expect(await drawings()).toBe(0)
      graph.updateNode(dot.id, { width: 3 })
      expect(await drawings()).toBe(1)
      expect(await drawings()).toBe(0)
    })

    test('though it follows a variable, until the value of that changes', async () => {
      const { graph, inside, drawings, alphas } = scene()
      const collection = graph.createCollection('Numbers')
      const variable = graph.createVariable('Wide', 'FLOAT', collection.id, 20)
      graph.updateNode(inside.id, { fills: [solid(0, 0, 0)] })
      graph.bindVariable(inside.id, 'width', variable.id)
      reconcileVariableBindings(graph)
      const before = await alphas()
      expect(await drawings()).toBe(0)
      variable.valuesByMode[collection.defaultModeId] = 10
      reconcileVariableBindings(graph)
      expect(await drawings()).toBe(1)
      expect(await alphas()).not.toEqual(before)
      expect(await drawings()).toBe(0)
    })

    test('except for a paint nothing is known of', async () => {
      const { graph, inside, drawings } = scene()
      graph.updateNode(inside.id, { fills: [{ ...solid(0, 0, 0), type: 'CUSTOM' }] })
      expect(await drawings()).toBe(1)
      expect(await drawings()).toBe(1)
    })
  })

  test('lets other work run between the strips, and shows one form of a base edited there', async () => {
    const [width, height] = [2048, 2048]
    const pixels = new Uint8Array(width * height * 4).fill(255)
    const options = { pixels, width, height }
    const { graph, photo, base } = photoOn({ width: 24 }, { height: WIDTH }, options)
    let strips = 0
    const withoutTextEdit = renderer.withoutTextEdit.bind(renderer)
    const draw = spyOn(renderer, 'withoutTextEdit').mockImplementation((run) => {
      // An edit made in the break after the second strip.
      if (++strips === 2) setTimeout(() => graph.updateNode(base.id, { x: 24 }), 0)
      return withoutTextEdit(run)
    })
    try {
      const out = await madePixels(graph, photo)
      expect(strips).toBeGreaterThan(4)
      for (let y = 0; y < Math.floor((height * HEIGHT) / WIDTH) - 2; y += 50) {
        expect([out[(y * width + 500) * 4 + 3], out[(y * width + 1500) * 4 + 3]]).toEqual([0, 255])
      }
    } finally {
      draw.mockRestore()
    }
  })

  test('is drawn with a renderer of its own where there is no other', async () => {
    const { graph, photo } = photoOn({ x: 10 })
    const own = await drawClippedPicture(ck, graph, photo.id, 0)
    const other = photoOn({ x: 10 })
    expect(own).toEqual(await made(other.graph, other.photo))
  })
})
