import { afterAll, describe, expect, test } from 'bun:test'

import { SkiaRenderer } from '@open-pencil/core/canvas'
import { getCanvasKit } from '@open-pencil/core/canvaskit'
import { SceneGraph, type Fill } from '@open-pencil/scene-graph'
import { layersBeside, setViewHidden } from '@open-pencil/scene-graph/view-hidden'
import { expectDefined } from '@open-pencil/test-support/assert'

import { renderFromEditorState } from '#core/canvas/renderer/pipeline'
import { BLACK } from '#core/constants'
import { createDefaultEditorState } from '#core/editor'
import { exportFigFile } from '#core/io/formats/fig/export'
import { headlessRenderNodes, renderNodesToImage, renderThumbnail } from '#core/io/formats/raster'

const SIZE = 96
const ck = await getCanvasKit()
const renderer = new SkiaRenderer(ck, expectDefined(ck.MakeSurface(SIZE, SIZE), 'surface'))
afterAll(() => renderer.destroy())

function solid(r: number, g: number, b: number): Fill {
  return { type: 'SOLID', color: { r, g, b, a: 1 }, opacity: 1, visible: true }
}

function scene() {
  const graph = new SceneGraph()
  const page = expectDefined(graph.getPages()[0], 'page')
  const red = graph.createNode('RECTANGLE', page.id, {
    x: 8,
    y: 8,
    width: 24,
    height: 24,
    fills: [solid(1, 0, 0)]
  })
  const frame = graph.createNode('FRAME', page.id, {
    x: 48,
    y: 8,
    width: 40,
    height: 40,
    fills: [solid(0, 0, 1)]
  })
  const green = graph.createNode('RECTANGLE', frame.id, {
    x: 4,
    y: 4,
    width: 12,
    height: 12,
    fills: [solid(0, 1, 0)]
  })
  return { graph, page, red, frame, green }
}

type Scene = ReturnType<typeof scene>

const AT: [number, number][] = [
  [20, 20],
  [58, 18],
  [80, 40]
]
const RED = [255, 0, 0]
const GREEN = [0, 255, 0]
const BLUE = [0, 0, 255]
const PAGE = [0, 0, 0]

/** The editor canvas's pixels on the red rectangle, the green one, and the bare frame. */
function pixels({ graph, page }: Scene, outline = false, points = AT) {
  const state = createDefaultEditorState(page.id)
  state.pageColor = BLACK
  state.zoom = 1
  state.panX = 0
  state.panY = 0
  state.outlineView = outline
  renderFromEditorState(renderer, state, graph, null, SIZE, SIZE, false)
  renderer.surface.flush()
  const image = renderer.surface.makeImageSnapshot()
  try {
    return points.map(([x, y]) =>
      Array.from(
        expectDefined(
          image.readPixels(x, y, {
            width: 1,
            height: 1,
            colorType: ck.ColorType.RGBA_8888,
            alphaType: ck.AlphaType.Unpremul,
            colorSpace: ck.ColorSpace.SRGB
          }),
          'pixels'
        ).subarray(0, 3)
      )
    )
  } finally {
    image.delete()
  }
}

/** Hides every layer but `keep`. */
function showOnly({ graph, page }: Scene, ...keep: string[]) {
  setViewHidden(graph, page.id, layersBeside(graph, page.id, new Set(keep)))
}

describe('Hide the others on the canvas', () => {
  test('draws only what was selected, and everything again when turned off', () => {
    const s = scene()
    // Twice, so the canvas has the whole scene recorded before anything is hidden.
    expect(pixels(s)).toEqual([RED, GREEN, BLUE])
    expect(pixels(s)).toEqual([RED, GREEN, BLUE])

    showOnly(s, s.red.id)
    expect(pixels(s)).toEqual([RED, PAGE, PAGE])
    // A layer inside a frame keeps the frame it sits in, but not the frame's other layers.
    showOnly(s, s.green.id)
    expect(pixels(s)).toEqual([PAGE, GREEN, BLUE])

    setViewHidden(s.graph, s.page.id, null)
    expect(pixels(s)).toEqual([RED, GREEN, BLUE])
  })

  test('shows a layer added, or brought back by an undo, while it is on', () => {
    const s = scene()
    showOnly(s, s.red.id)
    expect(pixels(s)).toEqual([RED, PAGE, PAGE])
    s.graph.createNode('RECTANGLE', s.page.id, {
      x: 72,
      y: 32,
      width: 16,
      height: 16,
      fills: [solid(0, 1, 0)]
    })
    expect(pixels(s)).toEqual([RED, PAGE, GREEN])
  })

  test('leaves the outline view without the hidden layers', () => {
    const s = scene()
    // On the left edge of the red rectangle, and on that of the frame.
    const edges: [number, number][] = [
      [8, 20],
      [48, 30]
    ]
    const drawn = () => pixels(s, true, edges).map((pixel) => pixel.some((value) => value > 0))
    expect(drawn()).toEqual([true, true])
    showOnly(s, s.red.id)
    expect(drawn()).toEqual([true, false])
  })

  test('takes the layout grids of hidden layers off the canvas at once', () => {
    const s = scene()
    s.frame.source.fig.rawNodeFields = {
      layoutGrids: [
        { pattern: 'GRID', type: 'STRETCH', sectionSize: 1, color: { r: 1, g: 1, b: 1, a: 1 } }
      ]
    }
    const state = createDefaultEditorState(s.page.id)
    state.zoom = 1
    state.panX = 0
    state.panY = 0
    const grid = () => {
      renderFromEditorState(renderer, state, s.graph, null, SIZE, SIZE, false, 1, 'overlays')
      renderer.surface.flush()
      const image = renderer.surface.makeImageSnapshot()
      try {
        return image
          .readPixels(80, 40, {
            width: 1,
            height: 1,
            colorType: ck.ColorType.RGBA_8888,
            alphaType: ck.AlphaType.Unpremul,
            colorSpace: ck.ColorSpace.SRGB
          })
          ?.at(3)
      } finally {
        image.delete()
      }
    }
    expect(grid()).toBeGreaterThan(0)
    showOnly(s, s.red.id)
    expect(grid()).toBe(0)
    setViewHidden(s.graph, s.page.id, null)
    expect(grid()).toBeGreaterThan(0)
  })

  test('changes no byte of the saved file, an export, a thumbnail, or a copied picture', async () => {
    const s = scene()
    const written = async () => ({
      file: await exportFigFile(s.graph),
      page: await headlessRenderNodes(s.graph, s.page.id, [s.red.id, s.frame.id]),
      layer: await headlessRenderNodes(s.graph, s.page.id, [s.frame.id]),
      // What "Copy as PNG" renders, with the renderer of the canvas that is hiding.
      copied: await renderNodesToImage(ck, renderer, s.graph, s.page.id, [s.frame.id], {
        scale: 2,
        format: 'PNG'
      }),
      thumbnail: await renderThumbnail(ck, renderer, s.graph, s.page.id, 64, 64)
    })
    pixels(s)
    const before = await written()
    showOnly(s, s.red.id)
    expect(pixels(s)).toEqual([RED, PAGE, PAGE])
    const during = await written()
    for (const key of ['file', 'page', 'layer', 'copied', 'thumbnail'] as const) {
      expect(expectDefined(during[key], key)).toEqual(expectDefined(before[key], key))
    }
    expect(pixels(s)).toEqual([RED, PAGE, PAGE])
  })
})
