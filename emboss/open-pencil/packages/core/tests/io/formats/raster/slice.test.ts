import { describe, expect, test } from 'bun:test'

import { SceneGraph, type Fill } from '@open-pencil/scene-graph'
import { hitTestDeep } from '@open-pencil/scene-graph/hit-test'
import { expectDefined } from '@open-pencil/test-support/assert'

import { getCanvasKit } from '#core/canvaskit'
import { FigmaAPI } from '#core/figma-api'
import { exportPDFDocument } from '#core/io/formats/pdf'
import { exportArea, headlessRenderNodes } from '#core/io/formats/raster'
import { renderNodesToSVG } from '#core/io/formats/svg'

const solid = (r: number, g: number, b: number): Fill => ({
  type: 'SOLID',
  color: { r, g, b, a: 1 },
  opacity: 1,
  visible: true
})

/**
 * A 100 px frame holding a red 40 px square and a 60×20 slice from its corner, with a blue
 * square of the page over the slice's right end.
 */
function sliced() {
  const graph = new SceneGraph()
  const page = graph.getPages()[0]
  const frame = graph.createNode('FRAME', page.id, { width: 100, height: 100 })
  const red = graph.createNode('RECTANGLE', frame.id, {
    width: 40,
    height: 40,
    fills: [solid(1, 0, 0)]
  })
  const slice = graph.createNode('SLICE', frame.id, { width: 60, height: 20 })
  const blue = graph.createNode('RECTANGLE', page.id, {
    x: 40,
    width: 20,
    height: 20,
    fills: [solid(0, 0, 1)]
  })
  return { graph, page, frame, red, slice, blue }
}

async function decode(png: Uint8Array | null) {
  const ck = await getCanvasKit()
  const image = expectDefined(ck.MakeImageFromEncoded(expectDefined(png, 'png')), 'image')
  const size = { width: image.width(), height: image.height() }
  const pixels = expectDefined(
    image.readPixels(0, 0, {
      alphaType: ck.AlphaType.Unpremul,
      colorType: ck.ColorType.RGBA_8888,
      colorSpace: ck.ColorSpace.SRGB,
      ...size
    }),
    'pixels'
  )
  image.delete()
  const at = (x: number, y: number) => {
    const start = (y * size.width + x) * 4
    return Array.from(pixels.subarray(start, start + 4))
  }
  return { ...size, at }
}

describe('exporting a slice', () => {
  test('cuts its region out of what its frame holds, at the export scale', async () => {
    const { graph, page, slice } = sliced()
    const image = await decode(await headlessRenderNodes(graph, page.id, [slice.id], { scale: 2 }))
    expect([image.width, image.height]).toEqual([120, 40])
    expect(image.at(20, 20)).toEqual([255, 0, 0, 255])
    expect(image.at(100, 20)[3]).toBe(0)
  })

  test('takes in what lies over the region without Contents only', async () => {
    const { graph, page, slice } = sliced()
    const image = await decode(
      await headlessRenderNodes(graph, page.id, [slice.id], { contentsOnly: false })
    )
    expect([image.width, image.height]).toEqual([60, 20])
    expect(image.at(10, 10)).toEqual([255, 0, 0, 255])
    expect(image.at(50, 10)).toEqual([0, 0, 255, 255])
  })

  test('on the page, exports whatever of the page lies in it', () => {
    const { graph, page, frame, blue } = sliced()
    graph.createNode('RECTANGLE', page.id, { x: 500, fills: [solid(0, 1, 0)] })
    const slice = graph.createNode('SLICE', page.id, { x: 30, width: 20, height: 20 })
    expect(exportArea(graph, [slice.id])).toEqual({
      nodeIds: [frame.id, blue.id],
      bounds: { minX: 30, minY: 0, maxX: 50, maxY: 20 }
    })
  })

  test('sizes an SVG and a PDF page to the region', async () => {
    const { graph, page, slice } = sliced()
    const svg = renderNodesToSVG(graph, page.id, [slice.id])
    expect(svg).toContain('width="60" height="20"')
    expect(svg?.match(/<rect/g)).toHaveLength(1)
    const pdf = await exportPDFDocument(graph, [{ pageId: page.id, nodeIds: [slice.id] }])
    expect(pdf?.pages).toEqual([{ label: undefined, width: 60, height: 20 }])
  })
})

test('another layer without Contents only takes in what overlaps it', () => {
  const { graph, red, frame } = sliced()
  expect(exportArea(graph, [red.id])?.nodeIds).toEqual([red.id])
  const area = exportArea(graph, [red.id], { contentsOnly: false })
  expect(area).toEqual({ nodeIds: [frame.id], bounds: { minX: 0, minY: 0, maxX: 40, maxY: 40 } })
})

test('a slice appears in no export of the layers around it', () => {
  const { graph, page, frame, slice } = sliced()
  graph.updateNode(slice.id, { x: 90, y: 90, fills: [solid(0, 1, 0)] })
  expect(renderNodesToSVG(graph, page.id, [frame.id])).not.toContain('#00FF00')
  graph.createNode('SLICE', page.id, { x: 900, y: 900 })
  expect(exportArea(graph, page.childIds)?.bounds.maxX).toBe(100)
})

test('a slice is hit anywhere in its box', () => {
  const { graph, page, slice } = sliced()
  graph.updateNode(slice.id, { x: 0, y: 60 })
  expect(hitTestDeep(graph, 30, 70, page.id)?.id).toBe(slice.id)
})

test('figma.createSlice makes one that exportAsync exports by its region', async () => {
  const { graph, page } = sliced()
  const figma = new FigmaAPI(graph)
  const slice = figma.createSlice()
  slice.resize(30, 10)
  expect(slice.type).toBe('SLICE')
  expect(graph.getNode(slice.id)?.parentId).toBe(page.id)
  expect(await slice.exportAsync({ format: 'SVG_STRING' })).toContain('width="30" height="10"')
})
