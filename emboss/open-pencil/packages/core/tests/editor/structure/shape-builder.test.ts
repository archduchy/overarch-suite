import { afterEach, describe, expect, spyOn, test } from 'bun:test'

import { createEditorWithRenderer, disposeFlattenEditors } from '#core-tests/helpers/flatten'

import type { Fill, SceneNode } from '@open-pencil/scene-graph'
import { computeAccurateBounds } from '@open-pencil/scene-graph/geometry'
import Matrix from '@open-pencil/scene-graph/matrix'
import { expectDefined } from '@open-pencil/test-support/assert'

afterEach(disposeFlattenEditors)

function solid(r: number, g: number, b: number): Fill {
  return { type: 'SOLID', color: { r, g, b, a: 1 }, opacity: 1, visible: true }
}

const RED = solid(1, 0, 0)
const BLUE = solid(0, 0, 1)

type TestEditor = Awaited<ReturnType<typeof createEditorWithRenderer>>['editor']

/** Two 100 by 100 shapes that overlap in the 50 by 100 strip from x 50, both selected. */
async function overlapping(type: SceneNode['type'] = 'RECTANGLE', props: Partial<SceneNode> = {}) {
  const { editor, renderer } = await createEditorWithRenderer()
  const size = { y: 0, width: 100, height: 100, ...props }
  const page = editor.state.currentPageId
  const low = editor.graph.createNode(type, page, { name: 'Low', x: 0, fills: [RED], ...size })
  const high = editor.graph.createNode(type, page, { name: 'High', x: 50, fills: [BLUE], ...size })
  editor.select([low.id, high.id])
  return { editor, renderer, low, high }
}

function drag(editor: TestEditor, points: [number, number][], subtract = false): boolean {
  const [[x, y], ...rest] = points
  if (!editor.shapeBuilderBegin(x, y)) return false
  for (const [px, py] of rest) editor.shapeBuilderDrag(px, py)
  return editor.shapeBuilderEnd(subtract)
}

/** The page's layers, lowest first, each as its name and its box on the canvas. */
function layers(editor: TestEditor) {
  return editor.graph.getChildren(editor.state.currentPageId).map((node) => {
    const { x, y, width, height } = node
    const values = [x, y, width, height].map((value) => Math.round(value * 10) / 10)
    return [node.name, ...values]
  })
}

describe('Shape builder', () => {
  test('a drag across shapes joins them into one that looks like where it began', async () => {
    const { editor, low, high } = await overlapping()
    expect(
      drag(editor, [
        [10, 50],
        [140, 50]
      ])
    ).toBe(true)
    expect(layers(editor)).toEqual([['Low', 0, 0, 150, 100]])
    const [joined] = editor.getSelectedNodes()
    expect(joined.type).toBe('VECTOR')
    expect(joined.fills[0].color).toEqual(RED.color)
    expect(joined.vectorNetwork?.vertices).toHaveLength(4)
    editor.undoAction()
    expect(layers(editor)).toEqual([
      ['Low', 0, 0, 100, 100],
      ['High', 50, 0, 100, 100]
    ])
    expect([...editor.state.selectedIds].toSorted()).toEqual([low.id, high.id].toSorted())
    expect(editor.undo.canUndo).toBe(false)
  })

  test('a click takes one area out of the shapes as a shape of its own', async () => {
    const { editor } = await overlapping()
    expect(drag(editor, [[75, 50]])).toBe(true)
    expect(layers(editor)).toEqual([
      ['Low', 0, 0, 50, 100],
      ['High', 100, 0, 50, 100],
      ['High', 50, 0, 50, 100]
    ])
    expect(editor.state.selectedIds.size).toBe(3)
  })

  test('Alt takes the areas away, and what is left can be built with further', async () => {
    const { editor } = await overlapping()
    expect(drag(editor, [[75, 50]], true)).toBe(true)
    expect(layers(editor)).toEqual([
      ['Low', 0, 0, 50, 100],
      ['High', 100, 0, 50, 100]
    ])
    expect(drag(editor, [[125, 50]], true)).toBe(true)
    expect(layers(editor)).toEqual([['Low', 0, 0, 50, 100]])
  })

  test('curved shapes leave clean parts', async () => {
    const { editor } = await overlapping('ELLIPSE')
    expect(drag(editor, [[75, 50]], true)).toBe(true)
    for (const node of editor.getSelectedNodes()) {
      const network = expectDefined(node.vectorNetwork)
      expect(network.regions.flatMap(({ loops }) => loops)).toHaveLength(1)
      expect(network.vertices.length).toBeLessThanOrEqual(6)
      expect(computeAccurateBounds(network).height).toBeCloseTo(100, 1)
    }
    expect(editor.getSelectedNodes()).toHaveLength(2)
  })

  test('joining all of two circles leaves nothing of them behind', async () => {
    const { editor } = await overlapping('ELLIPSE')
    expect(
      drag(editor, [
        [10, 50],
        [140, 50]
      ])
    ).toBe(true)
    expect(layers(editor)).toEqual([['Low', 0, 0, 150, 100]])
    expect(editor.getSelectedNodes()[0].vectorNetwork?.regions[0].loops).toHaveLength(1)
  })

  test('works on turned shapes in a frame, and takes a hole out of a larger one', async () => {
    const { editor } = await createEditorWithRenderer()
    const page = editor.state.currentPageId
    const frame = editor.graph.createNode('FRAME', page, {
      x: 200,
      y: 100,
      width: 300,
      height: 300
    })
    const box = { x: 50, y: 50, width: 200, height: 100, rotation: 90 }
    const big = editor.graph.createNode('RECTANGLE', frame.id, box)
    const small = editor.graph.createNode('ELLIPSE', frame.id, {
      x: 140,
      y: 90,
      width: 20,
      height: 20
    })
    editor.select([big.id, small.id])
    expect(drag(editor, [[350, 200]], true)).toBe(true)
    const [left] = editor.graph.getChildren(frame.id)
    expect(editor.graph.getChildren(frame.id)).toHaveLength(1)
    expect(left.rotation).toBe(90)
    expect([left.x, left.y, left.width, left.height].map(Math.round)).toEqual([50, 50, 200, 100])
    const network = expectDefined(left.vectorNetwork)
    expect(network.regions.flatMap(({ loops }) => loops)).toHaveLength(2)
  })

  test('hatches the area under the pointer and every area a drag passes', async () => {
    const { editor } = await overlapping()
    editor.shapeBuilderHover(75, 50)
    expect(editor.state.shapeBuilder).toHaveLength(1)
    editor.shapeBuilderHover(300, 50)
    expect(editor.state.shapeBuilder).toBeNull()
    editor.shapeBuilderBegin(10, 50)
    // One fast move over the overlap still picks it.
    editor.shapeBuilderDrag(140, 50)
    expect(editor.state.shapeBuilder).toHaveLength(3)
    editor.shapeBuilderCancel()
    expect(editor.state.shapeBuilder).toBeNull()
    expect(editor.shapeBuilderEnd()).toBe(false)
    expect(editor.undo.canUndo).toBe(false)
  })

  test('leaves locked layers, open paths, and layers of other parents alone', async () => {
    const { editor, low, high } = await overlapping()
    editor.graph.updateNode(high.id, { locked: true })
    expect(editor.canBuildShapes([low, expectDefined(editor.graph.getNode(high.id))])).toBe(false)
    expect(editor.shapeBuilderBegin(140, 50)).toBe(false)
    // All of one shape is joined already.
    expect(drag(editor, [[75, 50]])).toBe(false)
    expect(editor.undo.canUndo).toBe(false)
  })

  for (const subtract of [false, true]) {
    test(`keeps every layer when ${subtract ? 'taking away' : 'joining'} fails`, async () => {
      const { editor, renderer } = await overlapping()
      const before = layers(editor)
      expect(editor.shapeBuilderBegin(75, 50)).toBe(true)
      const { MakeFromOp } = renderer.ck.Path
      renderer.ck.Path.MakeFromOp = () => null
      try {
        expect(editor.shapeBuilderEnd(subtract)).toBe(false)
      } finally {
        renderer.ck.Path.MakeFromOp = MakeFromOp
      }
      expect(layers(editor)).toEqual(before)
      expect(editor.undo.canUndo).toBe(false)
    })
  }

  test('keeps every layer when the joined shape cannot be placed', async () => {
    const { editor, low } = await overlapping()
    expect(editor.shapeBuilderBegin(10, 50)).toBe(true)
    editor.shapeBuilderDrag(140, 50)
    const invert = spyOn(Matrix, 'invert').mockReturnValue(null)
    try {
      expect(editor.shapeBuilderEnd()).toBe(false)
    } finally {
      invert.mockRestore()
    }
    expect(layers(editor)).toHaveLength(2)
    expect(editor.graph.getNode(low.id)).toBe(low)
  })
})
