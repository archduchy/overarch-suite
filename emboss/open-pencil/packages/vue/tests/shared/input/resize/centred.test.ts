import { afterEach, describe, expect, test } from 'bun:test'

import { createEditor, type Editor } from '@open-pencil/core'
import type { SceneNode } from '@open-pencil/scene-graph'
import { getWorldMatrix } from '@open-pencil/scene-graph/coordinate'
import Matrix from '@open-pencil/scene-graph/matrix'
import type { Rect } from '@open-pencil/scene-graph/primitives'

import { applyResize, commitResizePreview } from '#vue/shared/input/resize/apply'
import {
  applySelectionResize,
  commitSelectionResize,
  tryStartSelectionResize
} from '#vue/shared/input/resize/selection'
import { createResizeDrag } from '#vue/shared/input/resize/start'

let editor: Editor

afterEach(() => editor.dispose())

function setup(box: Partial<SceneNode>, snapping = { objects: false, pixelGrid: false }) {
  editor = createEditor()
  editor.state.snappingPreferences = { geometry: true, ...snapping }
  const node = editor.graph.createNode('RECTANGLE', editor.state.currentPageId, box)
  editor.select([node.id])
  return node
}

function rect({ x, y, width, height }: Rect): Rect {
  return { x, y, width, height }
}

/** Drags a layer's handle by `dx`, `dy` with Alt held, and lets go. */
function pull(
  node: SceneNode,
  handle: Parameters<typeof createResizeDrag>[1],
  dx: number,
  dy: number,
  keys: { shift?: boolean; ctrl?: boolean } = {}
) {
  const drag = createResizeDrag(node, handle, 0, 0, editor)
  applyResize(drag, dx, dy, keys.shift ?? false, editor, keys.ctrl ?? false, true)
  commitResizePreview(drag, editor)
}

const BOX = { x: 100, y: 100, width: 100, height: 60 }

describe('resizing with Alt', () => {
  test.each([
    ['se', 10, 5, { x: 90, y: 95, width: 120, height: 70 }],
    ['nw', 10, 5, { x: 110, y: 105, width: 80, height: 50 }],
    ['e', 10, 5, { x: 90, y: 100, width: 120, height: 60 }],
    ['n', 10, -5, { x: 100, y: 95, width: 100, height: 70 }]
  ] as const)('moves the side opposite %s as far the other way', (handle, dx, dy, expected) => {
    const node = setup(BOX)
    pull(node, handle, dx, dy)
    expect(rect(node)).toEqual(expected)
  })

  test('is one undo step', () => {
    const node = setup(BOX)
    editor.undo.clear()
    pull(node, 'se', 10, 5)
    editor.undoAction()
    expect(rect(node)).toEqual(BOX)
    expect(editor.undo.canUndo).toBe(false)
  })

  test('keeps the proportions with Shift too', () => {
    const node = setup(BOX)
    pull(node, 'se', 50, 0, { shift: true })
    expect(rect(node)).toEqual({ x: 50, y: 70, width: 200, height: 120 })
  })

  test('counts from the pointer at once when Alt is pressed or let go midway', () => {
    const node = setup(BOX)
    const drag = createResizeDrag(node, 'se', 0, 0, editor)
    applyResize(drag, 10, 5, false, editor)
    expect(rect(node)).toEqual({ x: 100, y: 100, width: 110, height: 65 })
    applyResize(drag, 10, 5, false, editor, false, true)
    expect(rect(node)).toEqual({ x: 90, y: 95, width: 120, height: 70 })
    applyResize(drag, 10, 5, false, editor)
    expect(rect(node)).toEqual({ x: 100, y: 100, width: 110, height: 65 })
  })

  test('mirrors a layer dragged past its middle, which stays in place', () => {
    const node = setup(BOX)
    pull(node, 'e', -80, 0)
    expect(node.width).toBeCloseTo(60)
    const [x, y] = Matrix.mapPoints(getWorldMatrix(node, editor.graph), [30, 30])
    expect(x).toBeCloseTo(150)
    expect(y).toBeCloseTo(130)
  })

  test('keeps the middle of a turned layer in place', () => {
    const node = setup({ ...BOX, rotation: 30 })
    const middle = () =>
      Matrix.mapPoints(getWorldMatrix(node, editor.graph), [node.width / 2, node.height / 2])
    const before = middle()
    pull(node, 'e', 10, 0)
    expect(node.width).toBeCloseTo(100 + 20 * Math.cos(Math.PI / 6))
    expect(node.height).toBe(60)
    const after = middle()
    expect(after[0]).toBeCloseTo(before[0])
    expect(after[1]).toBeCloseTo(before[1])
  })

  test('keeps whole edges whole, and with Ctrl lands where the pointer is', () => {
    const snapping = { objects: false, pixelGrid: true }
    const node = setup(BOX, snapping)
    pull(node, 'se', 10.4, 5.3)
    expect(rect(node)).toEqual({ x: 90, y: 95, width: 120, height: 70 })
    editor.undoAction()
    pull(node, 'e', 10.4, 0, { ctrl: true })
    expect(node.x).toBeCloseTo(89.6)
    expect(node.width).toBeCloseTo(120.8)
  })

  test('snaps the handle’s edge to another layer and mirrors that, not with Ctrl', () => {
    const node = setup(BOX, { objects: true, pixelGrid: true })
    editor.graph.createNode('RECTANGLE', editor.state.currentPageId, {
      x: 213,
      y: 400,
      width: 50,
      height: 50
    })
    pull(node, 'e', 12, 0)
    expect(rect(node)).toEqual({ x: 87, y: 100, width: 126, height: 60 })
    editor.undoAction()
    pull(node, 'e', 12, 0, { ctrl: true })
    expect(rect(node)).toEqual({ x: 88, y: 100, width: 124, height: 60 })
  })

  test('grows a layer inside auto layout by both sides, in its place in the row', () => {
    editor = createEditor()
    editor.state.snappingPreferences = { geometry: true, objects: false, pixelGrid: true }
    const { graph } = editor
    const row = graph.createNode('FRAME', editor.state.currentPageId, {
      width: 300,
      height: 100,
      layoutMode: 'HORIZONTAL',
      primaryAxisSizing: 'FIXED',
      counterAxisSizing: 'FIXED',
      itemSpacing: 10
    })
    const [first, second] = [0, 60].map((x) =>
      graph.createNode('RECTANGLE', row.id, { x, width: 50, height: 50 })
    )
    editor.runLayoutForNode(row.id)
    editor.undo.clear()
    pull(first, 'e', 10, 0)
    expect([first.x, first.width, second.x]).toEqual([0, 70, 80])
    editor.undoAction()
    expect([first.x, first.width, second.x]).toEqual([0, 50, 60])
  })

  test('keeps the middle of several layers in place, in one undo step', () => {
    editor = createEditor()
    editor.state.snappingPreferences = { geometry: true, objects: false, pixelGrid: true }
    const page = editor.state.currentPageId
    const layers = [0, 100].map((at) =>
      editor.graph.createNode('RECTANGLE', page, { x: at, y: at, width: 50, height: 50 })
    )
    editor.select(layers.map(({ id }) => id))
    editor.undo.clear()
    const drag = tryStartSelectionResize(150, 150, editor)
    if (!drag) throw new Error('expected a selection resize')
    applySelectionResize(drag, 225, 225, false, editor, false, true)
    commitSelectionResize(drag, editor)
    expect(layers.map(rect)).toEqual([
      { x: -75, y: -75, width: 100, height: 100 },
      { x: 125, y: 125, width: 100, height: 100 }
    ])
    editor.undoAction()
    expect(layers.map(rect)).toEqual([
      { x: 0, y: 0, width: 50, height: 50 },
      { x: 100, y: 100, width: 50, height: 50 }
    ])
    expect(editor.undo.canUndo).toBe(false)
  })
})
