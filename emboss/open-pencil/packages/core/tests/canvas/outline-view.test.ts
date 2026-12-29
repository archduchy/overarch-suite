import { afterAll, describe, expect, test } from 'bun:test'

import { squareCommandsBlob } from '#core-tests/helpers/saved-glyphs'

import { SkiaRenderer } from '@open-pencil/core/canvas'
import { getCanvasKit } from '@open-pencil/core/canvaskit'
import { SceneGraph, type Fill } from '@open-pencil/scene-graph'
import { expectDefined } from '@open-pencil/test-support/assert'

import type { RenderOverlays } from '#core/canvas/renderer/skia'

import { expectRgbaPixels } from './helpers'

const SIZE = 200

const ck = await getCanvasKit()
const renderer = new SkiaRenderer(ck, expectDefined(ck.MakeSurface(SIZE, SIZE), 'surface'))
afterAll(() => renderer.destroy())

const RED: Fill = { type: 'SOLID', color: { r: 1, g: 0, b: 0, a: 1 }, opacity: 1, visible: true }

function document() {
  const graph = new SceneGraph()
  const page = graph.getPages()[0]
  graph.createNode('RECTANGLE', page.id, { x: 10, y: 10, width: 20, height: 20, fills: [RED] })
  graph.createNode('RECTANGLE', page.id, {
    x: 40,
    y: 10,
    width: 10,
    height: 10,
    fills: [RED],
    visible: false
  })
  return { graph, page }
}

type Draw = Pick<RenderOverlays, 'outlineView' | 'pixelPreview'>

/** The page drawn on screen at `zoom`, as RGBA at a surface pixel. */
function draw(source: ReturnType<typeof document>, overlays: Draw, zoom: number) {
  renderer.pageId = source.page.id
  renderer.pageColor = { r: 1, g: 1, b: 1, a: 1 }
  renderer.panX = 0
  renderer.panY = 0
  renderer.zoom = zoom
  renderer.dpr = 1
  renderer.viewportWidth = SIZE
  renderer.viewportHeight = SIZE
  renderer.showRulers = false
  renderer.render(source.graph, new Set(), overlays, -1, 'scene')
  const snapshot = renderer.surface.makeImageSnapshot()
  const pixels = expectRgbaPixels(
    snapshot.readPixels(0, 0, {
      width: SIZE,
      height: SIZE,
      colorType: ck.ColorType.RGBA_8888,
      alphaType: ck.AlphaType.Unpremul,
      colorSpace: ck.ColorSpace.SRGB
    })
  )
  snapshot.delete()
  return (x: number, y: number) => Array.from(pixels.subarray((y * SIZE + x) * 4).subarray(0, 3))
}

const WHITE = [255, 255, 255]
const FILL = [255, 0, 0]
const OUTLINE = { showHidden: false, showBounds: false }

describe('outline view', () => {
  test('draws a layer as an edge with no fill', () => {
    const at = draw(document(), { outlineView: OUTLINE }, 4)
    // The rectangle covers 40–120 on screen.
    expect(at(80, 80)).toEqual(WHITE)
    expect(at(40, 80)[0]).toBeLessThan(200)
  })

  test('keeps the edge one pixel wide at any zoom', () => {
    for (const zoom of [1, 4]) {
      const at = draw(document(), { outlineView: OUTLINE }, zoom)
      const row = 20 * zoom
      expect(at(10 * zoom + 3, row)).toEqual(WHITE)
      expect(at(10 * zoom - 3, row)).toEqual(WHITE)
    }
  })

  test('shows hidden layers only when asked', () => {
    const source = document()
    expect(draw(source, { outlineView: OUTLINE }, 4)(160, 60)).toEqual(WHITE)
    const shown = draw(source, { outlineView: { ...OUTLINE, showHidden: true } }, 4)
    expect(shown(160, 60)[0]).toBeLessThan(200)
  })

  test('draws text on a path along its path', () => {
    const graph = new SceneGraph()
    const page = graph.getPages()[0]
    graph.createNode('TEXT', page.id, {
      width: 200,
      height: 200,
      text: 'x',
      textPathData: {
        network: { vertices: [], segments: [], regions: [] },
        normalizedSize: { x: 200, y: 200 },
        tValue: 0,
        forward: true
      },
      derivedTextGlyphs: [
        { commandsBlob: squareCommandsBlob(), x: 50, y: 50, fontSize: 20, rotation: -Math.PI / 2 }
      ]
    })
    const at = draw({ graph, page }, { outlineView: OUTLINE }, 1)
    // Turned a quarter, the glyph's square stands at 50–70 both ways.
    const edges = [48, 49, 50, 51].map((x) => at(x, 60)[0])
    expect(edges.some((level) => level < 200)).toBe(true)
    expect(at(60, 60)).toEqual(WHITE)
    // No line where the text laid out flat, or its box, would be.
    const flat = Array.from({ length: 30 }, (_, y) => at(3, y)[0])
    expect(flat.slice(2).every((level) => level === 255)).toBe(true)
  })

  test('leaves exports as they are', () => {
    const source = document()
    draw(source, { outlineView: OUTLINE }, 4)
    const canvas = renderer.surface.getCanvas()
    canvas.clear(ck.TRANSPARENT)
    renderer.renderSceneToCanvas(canvas, source.graph, source.page.id)
    renderer.surface.flush()
    const snapshot = renderer.surface.makeImageSnapshot()
    const pixel = expectRgbaPixels(
      snapshot.readPixels(20, 20, {
        width: 1,
        height: 1,
        colorType: ck.ColorType.RGBA_8888,
        alphaType: ck.AlphaType.Unpremul,
        colorSpace: ck.ColorSpace.SRGB
      })
    )
    snapshot.delete()
    expect(Array.from(pixel.subarray(0, 3))).toEqual(FILL)
  })
})

describe('pixel preview', () => {
  /** A rectangle starting halfway into a canvas pixel. */
  function halfPixel() {
    const graph = new SceneGraph()
    const page = graph.getPages()[0]
    graph.createNode('RECTANGLE', page.id, {
      x: 10.5,
      y: 10,
      width: 10,
      height: 10,
      fills: [RED]
    })
    return { graph, page }
  }

  test('1x shows whole canvas pixels, enlarged', () => {
    // Screen 80–88 is canvas pixel 10, half covered by the rectangle.
    const plain = draw(halfPixel(), {}, 8)
    expect(plain(81, 120)).toEqual(WHITE)
    expect(plain(87, 120)).toEqual(FILL)

    const preview = draw(halfPixel(), { pixelPreview: 1 }, 8)
    const [red, green] = preview(81, 120)
    expect(red).toBe(255)
    expect(green).toBeGreaterThan(80)
    expect(green).toBeLessThan(180)
    expect(preview(87, 120)).toEqual(preview(81, 120))
  })

  test('2x resolves the half pixel', () => {
    const preview = draw(halfPixel(), { pixelPreview: 2 }, 8)
    expect(preview(81, 120)).toEqual(WHITE)
    expect(preview(87, 120)).toEqual(FILL)
  })
})
