import { expect, test } from 'bun:test'

import { pixelsOf } from '#core-tests/canvas/clip/scenes'
import { clippedScene } from '#core-tests/helpers/clipped'

import { SceneGraph } from '@open-pencil/scene-graph'
import { expectDefined } from '@open-pencil/test-support/assert'

import { getCanvasKit } from '#core/canvaskit'
import { renderNodesToPPTX, type PPTXExportStats } from '#core/io'

import { SLIDE_WIDTH_IN, placements, slideXML, unzipPPTX } from './helpers'

const inches = (px: number) => (px * SLIDE_WIDTH_IN) / 200

async function exported(graph: SceneGraph, nodeIds: string[]) {
  let stats: PPTXExportStats | undefined
  const data = await renderNodesToPPTX(graph, graph.getPages()[0].id, nodeIds, {
    fallbackScale: 1,
    onStats: (counted) => {
      stats = counted
    }
  })
  if (!data) throw new Error('Nothing was exported')
  const files = unzipPPTX(data)
  const ck = await getCanvasKit()
  const pictures = Object.entries(files)
    .filter(([name]) => name.startsWith('ppt/media/') && name.endsWith('.png'))
    .map(([, bytes]) => pixelsOf(ck, bytes))
  return { files, xml: slideXML(files, 1).replaceAll(/>\s+</g, '><'), pictures, stats }
}

/** What the picture shows at a point, as RGBA. */
const at = ({ pixels, width }: ReturnType<typeof pixelsOf>, x: number, y: number) => [
  ...pixels.subarray((y * width + x) * 4, (y * width + x) * 4 + 4)
]

test('a layer and those clipped to it are one picture where the layer is', async () => {
  const graph = new SceneGraph()
  const { frame } = clippedScene(graph)
  const { xml, pictures, stats } = await exported(graph, [frame.id])
  expect(pictures.length).toBe(1)
  expect([pictures[0].width, pictures[0].height]).toEqual([80, 60])
  expect(at(pictures[0], 10, 30)).toEqual([0, 0, 255, 255])
  expect(at(pictures[0], 70, 30)).toEqual([255, 0, 0, 255])
  // The clipped layer reaches out of the slide but shows nothing there, so the rest stays shapes.
  expect(stats?.fallbackReasons).toEqual({ 'clipped layers': 1 })
  expect(xml).toContain('00FF00')
  expect(xml).not.toContain('FF0000')
  const [picture, beside] = placements(xml).filter(({ width }) => width > 0)
  expect(picture.width).toBeCloseTo(inches(80), 3)
  expect(picture.height).toBeCloseTo(inches(60), 3)
  expect(picture.centerX).toBeCloseTo(inches(80), 3)
  expect(picture.centerY).toBeCloseTo(inches(60), 3)
  expect(beside.centerX).toBeCloseTo(inches(170), 3)
})

test('the opacity of a layer with others clipped to it counts once', async () => {
  const graph = new SceneGraph()
  const { frame } = clippedScene(graph, { opacity: 0.5 })
  const { xml, pictures } = await exported(graph, [frame.id])
  expect(at(pictures[0], 70, 30)[3]).toBeWithin(127, 129)
  expect(xml).not.toContain('alphaModFix')
})

test('a turned layer keeps its picture where it stands', async () => {
  const graph = new SceneGraph()
  const { frame } = clippedScene(graph, { rotation: 90 })
  const { xml, pictures } = await exported(graph, [frame.id])
  expect([pictures[0].width, pictures[0].height]).toEqual([60, 80])
  const picture = expectDefined(placements(xml).find(({ width }) => width > 0))
  expect(picture.rot).toBe(0)
  expect(picture.width).toBeCloseTo(inches(60), 3)
  expect(picture.centerX).toBeCloseTo(inches(80), 3)
  expect(picture.centerY).toBeCloseTo(inches(60), 3)
})

test('two chosen layers, one clipped to the other, are one slide', async () => {
  const graph = new SceneGraph()
  const { below, clipped } = clippedScene(graph)
  const { files, pictures } = await exported(graph, [below.id, clipped.id])
  expect(files['ppt/slides/slide2.xml']).toBeUndefined()
  expect([pictures[0].width, pictures[0].height]).toEqual([80, 60])
})

test('a hidden layer hides what is clipped to it', async () => {
  const graph = new SceneGraph()
  const { frame } = clippedScene(graph, { visible: false })
  const { xml, pictures } = await exported(graph, [frame.id])
  expect(pictures).toEqual([])
  expect(xml).not.toContain('FF0000')
})
