import { beforeAll, describe, expect, test } from 'bun:test'

import { fromUint8Array } from 'js-base64'

import { getCanvasKit } from '@open-pencil/core/canvaskit'
import { FigmaAPI } from '@open-pencil/core/figma-api'
import {
  createCanvasKitRasterCodec,
  headlessRenderNodes
} from '@open-pencil/core/io/formats/raster'
import { ALL_TOOLS } from '@open-pencil/core/tools'
import { SceneGraph } from '@open-pencil/scene-graph'
import type { Color, Rect } from '@open-pencil/scene-graph/primitives'
import { expectDefined } from '@open-pencil/test-support/assert'

type VisualDiff = {
  error?: string
  mimeType?: string
  width?: number
  height?: number
  changedPixels?: number
  changedRatio?: number
  changedBounds?: Rect | null
  notCompared?: number
  layers?: { id: string; name: string; changedRatio: number }[]
}

let codec: ReturnType<typeof createCanvasKitRasterCodec>

beforeAll(async () => {
  codec = createCanvasKitRasterCodec(await getCanvasKit())
})

const WHITE: Color = { r: 1, g: 1, b: 1, a: 1 }
const BLUE: Color = { r: 0, g: 0, b: 1, a: 1 }

function setup() {
  const graph = new SceneGraph()
  const figma = new FigmaAPI(graph)
  figma.exportImage = (ids, options) =>
    headlessRenderNodes(graph, options.pageId ?? figma.currentPageId, ids, options)
  figma.rasterCodec = codec

  const card = figma.createFrame()
  card.resize(100, 60)
  card.fills = [{ type: 'SOLID', color: WHITE, opacity: 1, visible: true }]
  const swatch = figma.createRectangle()
  swatch.x = 60
  swatch.y = 20
  swatch.resize(20, 20)
  swatch.fills = [{ type: 'SOLID', color: BLUE, opacity: 1, visible: true }]
  card.appendChild(swatch)
  return { figma, card }
}

async function visualDiff(figma: FigmaAPI, args: Record<string, unknown>) {
  const tool = expectDefined(ALL_TOOLS.find((candidate) => candidate.name === 'diff_pixels'))
  return (await tool.execute(figma, args)) as VisualDiff
}

describe('diff_pixels', () => {
  test('reports no changed pixels for an identical copy', async () => {
    const { figma, card } = setup()
    const copy = card.clone()
    copy.x = 300

    const result = await visualDiff(figma, { from: card.id, to: copy.id })
    expect(result.error).toBeUndefined()
    expect(result.mimeType).toBe('image/png')
    expect(result.changedPixels).toBe(0)
    expect(result.changedBounds).toBeNull()
  })

  test('locates a fill change in source-node coordinates', async () => {
    const { figma, card } = setup()
    const copy = card.clone()
    copy.x = 300
    const copiedSwatch = expectDefined(copy.children[0], 'copied swatch')
    copiedSwatch.fills = [{ type: 'SOLID', color: { r: 1, g: 0, b: 0 }, opacity: 1, visible: true }]

    const result = await visualDiff(figma, { from: card.id, to: copy.id, scale: 2 })
    expect(result.width).toBe(200)
    expect(result.changedPixels).toBeGreaterThan(0)
    expect(result.changedRatio).toBeCloseTo((40 * 40) / (200 * 120), 2)
    expect(result.changedBounds).toEqual({ x: 60, y: 20, width: 20, height: 20 })
  })

  test('applies the same max-edge bound as export_image', async () => {
    const { figma, card } = setup()
    const copy = card.clone()

    const result = await visualDiff(figma, { from: card.id, to: copy.id, scale: 4, maxEdge: 64 })
    expect(result.width).toBe(64)
  })

  describe('with a picture', () => {
    /** The card's own drawing as a screenshot would hold it, `scale` times as large, at (`x`, `y`). */
    async function shot(figma: FigmaAPI, id: string, scale: number, x = 0, y = 0) {
      const bytes = expectDefined(await figma.exportImage?.([id], { scale, format: 'PNG' }))
      const drawn = expectDefined(codec.decode(bytes))
      const width = drawn.width + 2 * x
      const height = drawn.height + 2 * y
      const data = new Uint8Array(width * height * 4).fill(255)
      for (let row = 0; row < drawn.height; row++)
        data.set(
          drawn.data.subarray(row * drawn.width * 4, (row + 1) * drawn.width * 4),
          ((row + y) * width + x) * 4
        )
      return fromUint8Array(expectDefined(codec.encodePNG({ width, height, data })))
    }

    test('scales it to the node and finds nothing where they are the same', async () => {
      const { figma, card } = setup()
      const picture = await shot(figma, card.id, 3)
      const result = await visualDiff(figma, { from: card.id, picture })
      expect(result).toMatchObject({ width: 100, height: 60, changedPixels: 0, layers: [] })
    })

    test('compares the part of a larger picture the node is in, and names what differs', async () => {
      const { figma, card } = setup()
      const picture = await shot(figma, card.id, 2, 30, 50)
      const [swatch] = card.children
      const area = { x: 30, y: 50, width: 200, height: 120 }
      const same = await visualDiff(figma, { from: card.id, picture, picture_area: area })
      expect(same.changedPixels).toBe(0)
      swatch.y = 0
      const moved = await visualDiff(figma, { from: card.id, picture, picture_area: area })
      expect(moved.changedBounds).toEqual({ x: 60, y: 0, width: 20, height: 40 })
      expect(moved.layers).toEqual([{ id: swatch.id, name: swatch.name, changedRatio: 1 }])
    })

    test('leaves out what shows through the node', async () => {
      const { figma, card } = setup()
      const picture = await shot(figma, card.id, 1)
      card.fills = []
      const result = await visualDiff(figma, { from: card.id, picture })
      expect(result).toMatchObject({ changedPixels: 0, notCompared: 0.9333 })
    })

    test('refuses other proportions, no picture, and two things to compare with', async () => {
      const { figma, card } = setup()
      const picture = await shot(figma, card.id, 1, 40)
      const refused = (args: Record<string, unknown>) =>
        expect(visualDiff(figma, { from: card.id, ...args })).rejects
      await refused({ picture }).toThrow('picture_area')
      await refused({ picture: 'AAAA' }).toThrow('PNG')
      await refused({}).toThrow('to or picture')
      await refused({ to: card.id, picture }).toThrow('to or picture')
    })
  })
})
