import { describe, expect, it } from 'bun:test'

import { pixelsOf } from '#core-tests/canvas/clip/scenes'

import { createStreamingJSXParser, sceneNodeToJSX } from '@open-pencil/design-jsx'
import { isClippedToBelow } from '@open-pencil/scene-graph/pictures'
import { expectDefined } from '@open-pencil/test-support/assert'
import { makeSceneGraph } from '@open-pencil/test-support/scene'

import { getCanvasKit } from '#core/canvaskit'
import { renderJSX } from '#core/design-jsx'
import { recordJSXPreview } from '#core/design-jsx/preview/picture'
import { stageJSXPreview } from '#core/design-jsx/preview/stage'

const CARD = `<Frame name="Card" w={100} h={60} bg="#fff">
  <Rectangle name="Base" x={10} y={10} w={40} h={40} bg="#00f" />
  <Rectangle name="Top" clipToBelow x={30} y={0} w={60} h={60} bg="#f00" />
</Frame>`

const named = (graph: ReturnType<typeof makeSceneGraph>, name: string) =>
  expectDefined(
    [...graph.nodes.values()].find((node) => node.name === name),
    name
  )

describe('clipToBelow', () => {
  it('clips a layer to the one below it, and is written back', async () => {
    const graph = makeSceneGraph()
    const [card] = await renderJSX(graph, CARD)
    expect(isClippedToBelow(named(graph, 'Top'))).toBe(true)
    expect(isClippedToBelow(named(graph, 'Base'))).toBe(false)

    const written = sceneNodeToJSX(card.id, graph)
    expect(written.match(/clipToBelow/g)).toHaveLength(1)
    const again = makeSceneGraph()
    await renderJSX(again, written)
    expect(isClippedToBelow(named(again, 'Top'))).toBe(true)
  })

  it('an explicit false leaves the layer whole', async () => {
    const graph = makeSceneGraph()
    await renderJSX(graph, CARD.replace('clipToBelow', 'clipToBelow={false}'))
    expect(isClippedToBelow(named(graph, 'Top'))).toBe(false)
  })
})

/** The preview of `jsx` as RGBA, and a reader of one of its pixels. */
async function previewed(jsx: string) {
  const ck = await getCanvasKit()
  const graph = makeSceneGraph()
  const tree = expectDefined(createStreamingJSXParser().append(jsx).tree, 'tree')
  const staged = expectDefined(
    await stageJSXPreview(graph, tree, {}, graph.getPages()[0].id),
    'preview'
  )
  const picture = expectDefined(
    await recordJSXPreview(ck, staged, new AbortController().signal),
    'picture'
  )
  const surface = expectDefined(ck.MakeSurface(100, 60), 'surface')
  try {
    surface.getCanvas().drawPicture(picture)
    const image = surface.makeImageSnapshot()
    const png = expectDefined(image.encodeToBytes(), 'png')
    image.delete()
    const { pixels, width } = pixelsOf(ck, png)
    return (x: number, y: number) => [
      ...pixels.subarray((y * width + x) * 4, (y * width + x) * 4 + 4)
    ]
  } finally {
    picture.delete()
    surface.delete()
  }
}

const RED = [255, 0, 0, 255]

describe('the preview of a layer being written', () => {
  it('clips it to the one below, in a frame', async () => {
    const pixel = await previewed(CARD)
    expect(pixel(40, 30)).toEqual(RED)
    expect(pixel(20, 30)).toEqual([0, 0, 255, 255])
    expect(pixel(70, 30)).toEqual([255, 255, 255, 255])
  })

  it('clips it to the one below, on the page', async () => {
    const pixel = await previewed(CARD.replace(/^<Frame.*$/m, '<>').replace('</Frame>', '</>'))
    expect(pixel(40, 30)).toEqual(RED)
    expect(pixel(70, 30)).toEqual([0, 0, 0, 0])
  })
})
