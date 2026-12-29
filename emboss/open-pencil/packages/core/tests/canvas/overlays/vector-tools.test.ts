import { afterAll, afterEach, describe, expect, test } from 'bun:test'

import { expectRgbaPixels } from '#core-tests/canvas/helpers'

import { createEditor, type Editor } from '@open-pencil/core'
import { SkiaRenderer } from '@open-pencil/core/canvas'
import { getCanvasKit } from '@open-pencil/core/canvaskit'
import { parseSVGPath } from '@open-pencil/scene-graph/parse-path'
import { expectDefined } from '@open-pencil/test-support/assert'

import { renderFromEditorState } from '#core/canvas/renderer/pipeline'

const SIZE = 120
const ck = await getCanvasKit()
const renderer = new SkiaRenderer(ck, expectDefined(ck.MakeSurface(SIZE, SIZE), 'surface'))
afterAll(() => renderer.destroy())

let editor: Editor
afterEach(() => editor.dispose())

/** A red 80 × 80 square at (20, 20) on a black page, open for editing at 100%. */
function open() {
  editor = createEditor()
  const { id } = editor.graph.createNode('VECTOR', editor.state.currentPageId, {
    x: 20,
    y: 20,
    width: 80,
    height: 80,
    fills: [{ type: 'SOLID', color: { r: 1, g: 0, b: 0, a: 1 }, opacity: 1, visible: true }],
    vectorNetwork: parseSVGPath('M0 0 L80 0 L80 80 L0 80 Z', 'NONZERO')
  })
  Object.assign(editor.state, { panX: 0, panY: 0, zoom: 1, pageColor: { r: 0, g: 0, b: 0, a: 1 } })
  editor.enterNodeEditMode(id)
}

/** The red and blue of the canvas at each point. */
function drawnAt(...points: [number, number][]) {
  renderFromEditorState(renderer, editor.state, editor.graph, null, SIZE, SIZE, false)
  renderer.surface.flush()
  const image = renderer.surface.makeImageSnapshot()
  try {
    const pixels = expectRgbaPixels(
      image.readPixels(0, 0, {
        width: SIZE,
        height: SIZE,
        colorType: ck.ColorType.RGBA_8888,
        alphaType: ck.AlphaType.Unpremul,
        colorSpace: ck.ColorSpace.SRGB
      })
    )
    return points.map(([x, y]) => {
      const at = (y * SIZE + x) * 4
      return { red: pixels[at], blue: pixels[at + 2] }
    })
  } finally {
    image.delete()
  }
}

describe('vector edit tools on the canvas', () => {
  test('an area the paint bucket emptied paints nothing beside one still filled', () => {
    open()
    editor.nodeEditCutAcross({ x: 60, y: 0 }, { x: 60, y: 120 })
    editor.nodeEditPaintAt(40, 60)
    const [emptied, filled] = drawnAt([40, 60], [80, 60])
    expect(emptied.red).toBe(0)
    expect(filled.red).toBe(255)
  })

  test('a drag of the Cut tool shows its line', () => {
    open()
    editor.nodeEditShowTool({ kind: 'cut-line', from: { x: 0, y: 60 }, to: { x: 120, y: 60 } })
    const [onLine, offLine] = drawnAt([8, 60], [8, 50])
    expect(onLine.blue).toBeGreaterThan(100)
    expect(offLine.blue).toBe(0)
  })

  test('a lasso tints the area it has gone around', () => {
    open()
    editor.nodeEditShowTool({
      kind: 'lasso',
      points: [
        { x: 2, y: 2 },
        { x: 2, y: 118 },
        { x: 16, y: 118 },
        { x: 16, y: 2 }
      ]
    })
    const [inside, outside] = drawnAt([9, 60], [110, 110])
    expect(inside.blue).toBeGreaterThan(0)
    expect(outside.blue).toBe(0)
  })

  test('the shape builder hatches its areas while it is the tool', () => {
    editor = createEditor()
    Object.assign(editor.state, {
      panX: 0,
      panY: 0,
      zoom: 1,
      pageColor: { r: 0, g: 0, b: 0, a: 1 }
    })
    editor.setTool('SHAPE_BUILDER')
    editor.state.shapeBuilder = [parseSVGPath('M20 20 L100 20 L100 100 L20 100 Z', 'NONZERO')]
    const row = Array.from({ length: 40 }, (_, i): [number, number] => [40 + i, 60])
    expect(drawnAt(...row).some(({ blue }) => blue > 100)).toBe(true)
    expect(drawnAt([10, 60])[0].blue).toBe(0)
    editor.setTool('SELECT')
    expect(drawnAt(...row).some(({ blue }) => blue > 0)).toBe(false)
  })

  test('the paint bucket hatches the area under the pointer', () => {
    open()
    const row = Array.from({ length: 40 }, (_, i): [number, number] => [40 + i, 60])
    const plain = drawnAt(...row)
    editor.nodeEditToolHover('PAINT_BUCKET', 60, 60)
    expect(drawnAt(...row)).not.toEqual(plain)
  })

  test('the Variable width tool shows a point under the pointer with a handle on each side', () => {
    open()
    const layer = editor.graph.getNode([...editor.state.selectedIds][0])
    editor.graph.updateNode(expectDefined(layer).id, {
      strokes: [
        {
          type: 'SOLID',
          color: { r: 0, g: 0, b: 0, a: 1 },
          opacity: 1,
          visible: true,
          weight: 24,
          align: 'CENTER'
        }
      ]
    })
    editor.setTool('VARIABLE_WIDTH')
    const handles: [number, number][] = [
      [60, 8],
      [60, 32]
    ]
    const before = drawnAt(...handles)
    editor.nodeEditWidthHover(60, 20)
    expect(drawnAt(...handles)).not.toEqual(before)
    editor.nodeEditWidthHover(60, 60)
    expect(drawnAt(...handles)).toEqual(before)
    editor.nodeEditPressWidth(60, 20)
    editor.commitNodeEditChanges()
    expect(drawnAt(...handles)).not.toEqual(before)
  })
})
