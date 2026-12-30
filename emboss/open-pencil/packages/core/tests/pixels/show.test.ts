import { afterAll, describe, expect, test } from 'bun:test'

import type { Fill, SceneNode } from '@open-pencil/scene-graph'
import { expectDefined } from '@open-pencil/test-support/assert'

import { SkiaRenderer } from '#core/canvas'
import { renderFromEditorState } from '#core/canvas/renderer/pipeline'
import { BLACK } from '#core/constants'
import { createDefaultEditorState, type Editor } from '#core/editor'

import { expectRgbaPixels } from '../canvas/helpers'
import {
  ck,
  closeEditors,
  drawStroke,
  imageFill,
  openEditor,
  pictureDocument,
  RED,
  savedAndReopened
} from './helpers'

afterAll(closeEditors)

const SIZE = 400
const renderer = new SkiaRenderer(ck, expectDefined(ck.MakeSurface(SIZE, SIZE), 'surface'))
const other = new SkiaRenderer(ck, expectDefined(ck.MakeSurface(SIZE, SIZE), 'surface'))
afterAll(() => {
  renderer.destroy()
  other.destroy()
})

/**
 * One frame of the canvas, as its pixels. It draws with the version the editor gave its last
 * change, so a change nobody asked to be drawn is not.
 */
function frame({ graph, state: { canvasVersion } }: Editor, r = renderer, zoom = 1): Uint8Array {
  const state = createDefaultEditorState(graph.getPages()[0].id)
  Object.assign(state, { pageColor: BLACK, zoom, panX: 0, panY: 0, canvasVersion })
  renderFromEditorState(r, state, graph, null, SIZE, SIZE, false)
  r.surface.flush()
  const image = r.surface.makeImageSnapshot()
  try {
    return expectRgbaPixels(
      image.readPixels(0, 0, {
        width: SIZE,
        height: SIZE,
        colorType: ck.ColorType.RGBA_8888,
        alphaType: ck.AlphaType.Unpremul,
        colorSpace: ck.ColorSpace.SRGB
      })
    ).slice()
  } finally {
    image.delete()
  }
}

const at = (pixels: Uint8Array, x: number, y: number) => [
  ...pixels.subarray((y * SIZE + x) * 4, (y * SIZE + x) * 4 + 3)
]

/** How far the most different channel of two frames is apart. */
function furthest(a: Uint8Array, b: Uint8Array): number {
  let most = 0
  for (let i = 0; i < a.length; i++) most = Math.max(most, Math.abs(a[i] - b[i]))
  return most
}

/** How far two frames are apart on average. */
function apart(a: Uint8Array, b: Uint8Array): number {
  let sum = 0
  for (let i = 0; i < a.length; i++) sum += Math.abs(a[i] - b[i])
  return sum / a.length
}

/** The editor whose changes the shared renderer follows. */
function shownIn(editor: Editor): Editor {
  editor.setCanvasKit(ck, renderer)
  return editor
}

/** Ways to place a picture; `exact` where each of its pixels is one of the canvas. */
const PLACES: Record<string, { layer: Partial<SceneNode>; fill: Partial<Fill>; exact?: boolean }> =
  {
    'on all of its layer': { layer: {}, fill: {}, exact: true },
    'fitted inside a wide layer': {
      layer: { width: 380, height: 140 },
      fill: { imageScaleMode: 'FIT' }
    },
    'tiled at half size': {
      layer: { width: 380, height: 380 },
      fill: { imageScaleMode: 'TILE', scale: 0.5 } as Partial<Fill>
    },
    cropped: {
      layer: { width: 200, height: 200 },
      fill: {
        imageScaleMode: 'CROP',
        imageTransform: { m00: 0.5, m01: 0, m02: 0.25, m10: 0, m11: 0.5, m12: 0.2 }
      } as Partial<Fill>
    },
    'on a turned layer': {
      layer: { x: 60, y: 60, width: 250, height: 200, rotation: 30 },
      fill: {}
    },
    'on a mirrored layer': { layer: { x: 20, y: 20, flipX: true }, fill: {}, exact: true }
  }

describe('a painted picture on the canvas', () => {
  for (const [name, { layer, fill, exact }] of Object.entries(PLACES)) {
    test(`is painted where the pen is, ${name}`, async () => {
      const { editor, node } = pictureDocument(300, 280, layer, fill)
      shownIn(editor)
      const session = await editor.pictures.open(node.id)
      frame(editor)
      const point = { x: 130, y: 110 }
      const pixel = session.toPixel(point)
      const back = session.toCanvas(pixel)
      if (fill.imageScaleMode !== 'TILE') {
        expect(back.x).toBeCloseTo(point.x, 6)
        expect(back.y).toBeCloseTo(point.y, 6)
      }
      const stroke = session.beginStroke(RED)
      stroke.add([{ ...pixel, pressure: 1 }])
      // Shown while the pen is still down.
      const drawing = frame(editor)
      expect(at(drawing, 130, 110)).toEqual([255, 0, 0])
      stroke.end()
      expect(furthest(frame(editor), drawing)).toBe(0)
    })

    test(`looks like its saved file, ${name}`, async () => {
      const { editor, node } = pictureDocument(300, 280, layer, fill)
      shownIn(editor)
      await editor.pictures.open(node.id)
      drawStroke(editor, [
        [20, 20],
        [280, 260]
      ])
      const { graph } = await savedAndReopened(editor)
      const [shown, saved] = [frame(editor), frame(openEditor({ graph }), other)]
      // Shrunk or turned, the two are filtered from other smaller copies. A picture one pixel out
      // of place would differ by several times this much.
      if (exact) expect(furthest(shown, saved)).toBe(0)
      else expect(apart(shown, saved)).toBeLessThan(1.5)
    })
  }

  test('follows every point, undo, and redo', async () => {
    const { editor, node } = pictureDocument()
    shownIn(editor)
    const session = await editor.pictures.open(node.id)
    const before = frame(editor)
    const stroke = session.beginStroke(RED)
    for (const x of [50, 150, 250]) {
      stroke.add([{ x, y: 100, pressure: 1 }])
      expect(at(frame(editor), x, 100)).toEqual([255, 0, 0])
    }
    stroke.end()
    const painted = frame(editor)
    editor.undoAction()
    expect(furthest(frame(editor), before)).toBe(0)
    editor.redoAction()
    expect(furthest(frame(editor), painted)).toBe(0)
    await session.close()
    expect(furthest(frame(editor), painted)).toBe(0)
    editor.undoAction()
    expect(furthest(frame(editor), before)).toBe(0)
  })

  test('is shown smaller from an up to date copy', async () => {
    const { editor, node } = pictureDocument(1200, 1200, { width: 1200, height: 1200 })
    shownIn(editor)
    const session = await editor.pictures.open(node.id)
    frame(editor, renderer, 0.25)
    const stroke = session.beginStroke({ ...RED, size: 80 })
    for (const x of [100, 600, 1100]) {
      stroke.add([{ x, y: 600, pressure: 1 }])
      expect(at(frame(editor, renderer, 0.25), x / 4, 150)).toEqual([255, 0, 0])
    }
    stroke.cancel()
    expect(at(frame(editor, renderer, 0.25), 150, 150)).not.toEqual([255, 0, 0])
  })

  test('another layer with the same picture shows the last finished state', async () => {
    const { editor, node, pageId } = pictureDocument(200, 200)
    shownIn(editor)
    const session = await editor.pictures.open(node.id)
    drawStroke(editor, [[50, 50]])
    editor.graph.createNode('RECTANGLE', pageId, {
      x: 200,
      width: 200,
      height: 200,
      fills: [imageFill(expectDefined(node.fills[0].imageHash, 'picture'))]
    })
    const copy = editor.graph.getNode(node.id)
    expect(copy).toBeDefined()
    const twin = editor.graph.createNode('RECTANGLE', pageId, {
      y: 200,
      width: 200,
      height: 200,
      fills: expectDefined(copy, 'painted layer').fills
    })
    expect(at(frame(editor), 50, 250)).toEqual([255, 0, 0])
    const stroke = session.beginStroke(RED)
    stroke.add([{ x: 150, y: 150, pressure: 1 }])
    const drawing = frame(editor)
    expect(at(drawing, 150, 150)).toEqual([255, 0, 0])
    expect(at(drawing, 150, 350)).not.toEqual([255, 0, 0])
    expect(at(drawing, 50, 250)).toEqual([255, 0, 0])
    stroke.end()
    expect(at(frame(editor), 150, 350)).not.toEqual([255, 0, 0])
    expect(editor.graph.getNode(twin.id)).toBeDefined()
  })
})

test('a document nobody painted in keeps its plain image store and loads nothing', () => {
  const editor = shownIn(openEditor())
  const images = editor.graph.images
  frame(editor)
  expect(editor.graph.images).toBe(images)
  expect(renderer.images.painted === null || editor.pictures.session === null).toBe(true)
  expect(images.constructor).toBe(Map)
})
