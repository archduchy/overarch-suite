import { describe, expect, spyOn, test } from 'bun:test'

import { solid } from '#core-tests/canvas/clip/scenes'
import { recordsOf } from '#core-tests/helpers/fig/patch'
import {
  digestsOf,
  layerNamed,
  maskedLayer,
  maskedPictures,
  picturesOf
} from '#core-tests/helpers/recipes'

import { SkiaRenderer } from '@open-pencil/core/canvas'
import { getCanvasKit } from '@open-pencil/core/canvaskit'
import { renderNodesToPixels } from '@open-pencil/core/io/formats/raster'
import { shownPictures } from '@open-pencil/fig/node-change'
import { decodePNG } from '@open-pencil/pixels'
import { SceneGraph } from '@open-pencil/scene-graph'
import {
  isClippedPicture,
  isClippedToBelow,
  recipeState,
  withClipToBelow
} from '@open-pencil/scene-graph/pictures'
import { expectDefined } from '@open-pencil/test-support/assert'

import { exportFigFile } from '#core/io/formats/fig/export'
import { parseFigFile } from '#core/io/formats/fig/read'

const ck = await getCanvasKit()
const renderer = new SkiaRenderer(ck, expectDefined(ck.MakeSurface(1, 1)))
const pageOf = (graph: SceneGraph) => graph.getPages()[0].id

/** A photo with a mask of its own, clipped to a round layer in a frame. */
function clippedPhoto() {
  const graph = new SceneGraph()
  const frame = graph.createNode('FRAME', pageOf(graph), {
    name: 'Frame',
    width: 60,
    height: 60,
    fills: []
  })
  graph.createNode('ELLIPSE', frame.id, {
    name: 'Base',
    x: 10,
    width: 40,
    height: 40,
    fills: [solid(0.2, 0.6, 0.4)]
  })
  const photo = maskedLayer(graph, frame.id, maskedPictures(1))
  graph.updateNode(photo.id, { pluginData: withClipToBelow(photo, true) })
  return graph
}

function look(graph: SceneGraph): Uint8Array {
  const frame = layerNamed(graph, 'Frame').id
  const pixels = renderNodesToPixels(ck, renderer, graph, pageOf(graph), [frame], { scale: 1 })
  return Uint8Array.from(expectDefined(pixels).data)
}

/** How many pixels of `a` and `b` differ by more than `by` in any channel, once they are drawn. */
const differing = (a: Uint8Array, b: Uint8Array, by: number) => {
  let count = 0
  for (let at = 0; at < a.length; at += 4) {
    const seen = (from: Uint8Array, c: number) =>
      c === 3 ? from[at + 3] : (from[at + c] * from[at + 3]) / 255
    if ([0, 1, 2, 3].some((c) => Math.abs(seen(a, c) - seen(b, c)) > by)) count++
  }
  return count
}

const onlyShown = (file: Uint8Array) => {
  const names = [...shownPictures([...recordsOf(file).values()])]
  expect(names).toHaveLength(1)
  return names[0]
}

describe('a clipped picture in a saved file', () => {
  test('comes back whole, with its mask, and looks the same here', async () => {
    const graph = clippedPhoto()
    const read = await parseFigFile(new Uint8Array(await exportFigFile(graph)))
    const photo = layerNamed(read, 'Photo')
    expect(isClippedToBelow(photo)).toBe(true)
    expect(photo.fills[0].imageHash).toBe(layerNamed(graph, 'Photo').fills[0].imageHash)
    expect(recipeState(photo, read.images)).toBe('fits')
    expect(picturesOf(read, photo)).toEqual(digestsOf(maskedPictures(1)))
    expect(differing(look(read), look(graph), 0)).toBe(0)
  })

  test('is drawn clipped for programs that have no clipped layers', async () => {
    const graph = clippedPhoto()
    const file = new Uint8Array(await exportFigFile(graph))
    const name = onlyShown(file)
    const read = await parseFigFile(file)
    const bytes = expectDefined(read.images.get(name), 'picture')
    expect(isClippedPicture(bytes)).toBe(true)
    // What such a program has: the picture the file shows, and a flag it doesn't know.
    const photo = layerNamed(read, 'Photo')
    read.updateNode(photo.id, {
      pluginData: [],
      fills: [{ ...photo.fills[0], imageHash: name }]
    })
    const whole = clippedPhoto()
    whole.updateNode(layerNamed(whole, 'Photo').id, { pluginData: [] })
    // Only along the outline of the base, 126 pixels long, can the two be a little apart.
    expect(differing(look(read), look(graph), 2)).toBeLessThan(126)
    expect(differing(look(whole), look(graph), 2)).toBeGreaterThan(300)
    const drawn = await decodePNG(bytes)
    expect(drawn.colorAt(30, 20)).toEqual(
      (await decodePNG(maskedPictures(1).shown)).colorAt(30, 20)
    )
  })

  test('is drawn again after the layer below moved', async () => {
    const graph = clippedPhoto()
    const before = onlyShown(new Uint8Array(await exportFigFile(graph)))
    expect(onlyShown(new Uint8Array(await exportFigFile(graph)))).toBe(before)
    graph.updateNode(layerNamed(graph, 'Base').id, { x: 30 })
    const file = new Uint8Array(await exportFigFile(graph))
    expect(onlyShown(file)).not.toBe(before)
    const read = await parseFigFile(file)
    const grid = await decodePNG(expectDefined(read.images.get(onlyShown(file))))
    expect(grid.colorAt(2, 2)[3]).toBe(0)
  })

  test('is written whole, and the document saved, when it cannot be drawn', async () => {
    const graph = clippedPhoto()
    const warned = spyOn(console, 'warn').mockImplementation(() => undefined)
    const drawing = spyOn(renderer, 'withoutTextEdit').mockImplementation(() => {
      throw new Error('The graphics card is gone')
    })
    try {
      const file = new Uint8Array(await exportFigFile(graph, { ck, renderer }))
      expect(onlyShown(file)).toBe(expectDefined(layerNamed(graph, 'Photo').fills[0].imageHash))
      expect(warned.mock.calls.flat().map(String).join(' ')).toContain('The graphics card is gone')
      expect(layerNamed(await parseFigFile(file), 'Photo').width).toBe(40)
    } finally {
      drawing.mockRestore()
      warned.mockRestore()
    }
  })
})
