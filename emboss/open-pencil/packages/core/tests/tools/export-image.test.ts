import { describe, expect, test } from 'bun:test'

import { getTool, refused, setupToolTest } from '#core-tests/helpers/tools'
import { toUint8Array } from 'js-base64'

import { TileGrid, decodePNG, encodePNG } from '@open-pencil/pixels'

type ExportImageResult = {
  width?: unknown
  height?: unknown
  scale?: unknown
  base64?: unknown
}

function exportImageResult(value: unknown): ExportImageResult {
  return typeof value === 'object' && value !== null ? value : {}
}

describe('export_image tool', () => {
  test('bounds model-facing image output by its longest edge without upscaling', async () => {
    const { figma } = setupToolTest()
    const frame = figma.createFrame()
    frame.resize(2560, 1600)
    const calls: Array<{ scale?: number; format?: string }> = []
    figma.exportImage = async (_ids, options) => {
      calls.push(options)
      return new Uint8Array([1, 2, 3])
    }

    const result = exportImageResult(
      await getTool('export_image').execute(figma, {
        ids: [frame.id],
        format: 'PNG',
        scale: 2,
        maxEdge: 1280
      })
    )

    expect(calls).toEqual([{ scale: 0.5, format: 'PNG' }])
    expect(result.width).toBe(1280)
    expect(result.height).toBe(800)
    expect(result.scale).toBe(0.5)
  })

  test('keeps the requested scale when the image already fits', async () => {
    const { figma } = setupToolTest()
    const frame = figma.createFrame()
    frame.resize(640, 400)
    const calls: Array<{ scale?: number; format?: string }> = []
    figma.exportImage = async (_ids, options) => {
      calls.push(options)
      return new Uint8Array([1])
    }

    await getTool('export_image').execute(figma, {
      ids: [frame.id],
      scale: 1,
      maxEdge: 1280
    })

    expect(calls[0]?.scale).toBe(1)
  })

  test('writes colour under see-through pixels when asked to, in sRGB', async () => {
    const { figma } = setupToolTest()
    const frame = figma.createFrame()
    frame.resize(4, 1)
    const calls: Array<{ colorSpace?: string }> = []
    const drawn = TileGrid.fromRgba(
      Uint8Array.of(200, 100, 50, 255, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0),
      4,
      1
    )
    figma.exportImage = async (_ids, options) => {
      calls.push(options)
      return encodePNG(drawn)
    }
    const image = async (args: Record<string, unknown>) => {
      const { base64 } = exportImageResult(
        await getTool('export_image').execute(figma, { ids: [frame.id], ...args })
      )
      return [...(await decodePNG(toUint8Array(String(base64)))).toRgba()]
    }

    expect(await image({})).toEqual([...drawn.toRgba()])
    expect(await image({ bleed_edges: true })).toEqual([
      200, 100, 50, 255, 200, 100, 50, 0, 200, 100, 50, 0, 200, 100, 50, 0
    ])
    expect(calls.map(({ colorSpace }) => colorSpace)).toEqual([undefined, 'srgb'])
    expect(
      await refused(() =>
        getTool('export_image').execute(figma, {
          ids: [frame.id],
          format: 'JPG',
          bleed_edges: true
        })
      )
    ).toMatchObject({ error: expect.stringContaining('"PNG"') })
  })

  test('draws the longest edge at an exact size, larger than the layer or smaller', async () => {
    const { figma } = setupToolTest()
    const icon = figma.createRectangle()
    icon.resize(48, 36)
    const scales: number[] = []
    figma.exportImage = async (_ids, { scale = 0 }) => {
      scales.push(scale)
      return new Uint8Array([1])
    }
    for (const size of [16, 1024]) {
      const result = await getTool('export_image').execute(figma, { ids: [icon.id], size })
      expect(result).toMatchObject({ width: size, height: size * 0.75 })
    }
    expect(scales.map((scale) => Math.ceil(scale * 48))).toEqual([16, 1024])
  })

  test('names an ID that is not in the document instead of reporting nothing visible', async () => {
    const { figma } = setupToolTest()
    const frame = figma.createFrame()
    figma.exportImage = async () => new Uint8Array([1])

    const result = await refused(() =>
      getTool('export_image').execute(figma, { ids: [frame.id, '0:404'] })
    )

    expect(result).toEqual({ error: 'Node "0:404" not found' })
  })

  test('reports hidden layers as nothing visible without rendering them', async () => {
    const { figma } = setupToolTest()
    const frame = figma.createFrame()
    frame.visible = false
    let rendered = false
    figma.exportImage = async () => {
      rendered = true
      return new Uint8Array([1])
    }

    const result = await refused(() => getTool('export_image').execute(figma, { ids: [frame.id] }))

    expect(result).toEqual({ error: 'No visible nodes to export' })
    expect(rendered).toBe(false)
  })

  test('tells an empty render apart from nothing visible', async () => {
    const { figma } = setupToolTest()
    const frame = figma.createFrame()
    frame.resize(40, 30)
    figma.exportImage = async () => null

    const result = await refused(() => getTool('export_image').execute(figma, { ids: [frame.id] }))

    expect(result).toEqual({ error: 'The renderer returned no image for these nodes' })
  })
})
