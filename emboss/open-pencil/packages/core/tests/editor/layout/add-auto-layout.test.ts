import { afterEach, describe, expect, test } from 'bun:test'

import { createEditor, type Editor } from '@open-pencil/core'
import type { SceneNode } from '@open-pencil/scene-graph'

type Box = [x: number, y: number, width: number, height: number]

let editor: Editor

afterEach(() => editor.dispose())

function box(node: SceneNode): Box {
  return [node.x, node.y, node.width, node.height]
}

/** The gap, then the padding from the top clockwise. */
function spacing(node: SceneNode) {
  return [
    node.itemSpacing,
    node.paddingTop,
    node.paddingRight,
    node.paddingBottom,
    node.paddingLeft
  ]
}

function sizing(node: SceneNode) {
  return [node.primaryAxisSizing, node.counterAxisSizing]
}

function layers(parentId: string, boxes: Box[]) {
  return boxes.map(([x, y, width, height]) =>
    editor.graph.createNode('RECTANGLE', parentId, { x, y, width, height })
  )
}

/** A freeform frame of `size` at 300, 200 with a rectangle for each box. */
function framed(size: [number, number], boxes: Box[], props: Partial<SceneNode> = {}) {
  editor = createEditor()
  const frame = editor.graph.createNode('FRAME', editor.state.currentPageId, {
    x: 300,
    y: 200,
    width: size[0],
    height: size[1],
    ...props
  })
  return { frame, children: layers(frame.id, boxes) }
}

describe('adding auto layout to a frame', () => {
  test('a row keeps its direction, gap, padding, and every place and size, in one undo step', () => {
    const boxes: Box[] = [
      [120, 20, 60, 60],
      [20, 20, 60, 60]
    ]
    const { frame, children } = framed([200, 100], boxes)
    const before = [...frame.childIds]
    editor.addAutoLayout(frame.id)
    for (let cycle = 0; cycle < 2; cycle++) {
      expect(frame.layoutMode).toBe('HORIZONTAL')
      expect(spacing(frame)).toEqual([40, 20, 20, 20, 20])
      expect(sizing(frame)).toEqual(['HUG', 'HUG'])
      expect(box(frame)).toEqual([300, 200, 200, 100])
      expect(children.map(box)).toEqual(boxes)
      // The flow runs left to right, whatever the layer order was.
      expect(frame.childIds).toEqual(before.toReversed())
      editor.undoAction()
      expect(frame.layoutMode).toBe('NONE')
      expect(frame.childIds).toEqual(before)
      expect(children.map(box)).toEqual(boxes)
      expect(editor.undo.canUndo).toBe(false)
      editor.redoAction()
    }
  })

  test('a column keeps uneven padding', () => {
    const boxes: Box[] = [
      [10, 30, 80, 20],
      [10, 62, 50, 20]
    ]
    const { frame, children } = framed([120, 100], boxes)
    editor.addAutoLayout(frame.id)
    expect(frame.layoutMode).toBe('VERTICAL')
    expect(spacing(frame)).toEqual([12, 30, 30, 18, 10])
    expect(box(frame)).toEqual([300, 200, 120, 100])
    expect(children.map(box)).toEqual(boxes)
  })

  test('uneven gaps become their average, with the first and last layer and the frame kept', () => {
    const { frame, children } = framed(
      [200, 60],
      [
        [10, 10, 40, 40],
        [60, 10, 40, 40],
        [130, 10, 40, 40]
      ]
    )
    editor.addAutoLayout(frame.id)
    expect(spacing(frame)).toEqual([20, 10, 30, 10, 10])
    expect(children.map((child) => child.x)).toEqual([10, 70, 130])
    expect(box(frame)).toEqual([300, 200, 200, 60])
  })

  test('an average that is not whole leaves the frame its size', () => {
    const { frame } = framed(
      [153, 60],
      [
        [10, 10, 40, 40],
        [55, 10, 40, 40],
        [103, 10, 40, 40]
      ]
    )
    editor.addAutoLayout(frame.id)
    expect(frame.itemSpacing).toBe(6)
    expect(sizing(frame)).toEqual(['FIXED', 'HUG'])
    expect(box(frame)).toEqual([300, 200, 153, 60])
  })

  test('layers centred on one another stay centred', () => {
    const boxes: Box[] = [
      [10, 10, 40, 40],
      [58, 20, 80, 20]
    ]
    const { frame, children } = framed([148, 60], boxes)
    editor.addAutoLayout(frame.id)
    expect(frame.counterAxisAlign).toBe('CENTER')
    expect(children.map(box)).toEqual(boxes)
    expect(box(frame)).toEqual([300, 200, 148, 60])
  })

  test('layers overlapping in turn keep overlapping', () => {
    const boxes: Box[] = [
      [10, 10, 40, 40],
      [40, 10, 40, 40],
      [70, 10, 40, 40]
    ]
    const { frame, children } = framed([120, 60], boxes)
    editor.addAutoLayout(frame.id)
    expect([frame.layoutMode, frame.itemSpacing]).toEqual(['HORIZONTAL', -10])
    expect(children.map(box)).toEqual(boxes)
    expect(box(frame)).toEqual([300, 200, 120, 60])
  })

  test('layers on top of one another get no gap, and the frame grows to fit them', () => {
    const { frame } = framed(
      [100, 100],
      [
        [0, 0, 100, 100],
        [20, 40, 60, 20]
      ]
    )
    editor.addAutoLayout(frame.id)
    expect(spacing(frame)).toEqual([0, 0, 0, 0, 0])
    expect(sizing(frame)[0]).toBe('HUG')
  })

  test('layers placed in steps keep the frame’s size', () => {
    const { frame } = framed(
      [300, 100],
      [
        [10, 10, 100, 20],
        [160, 40, 100, 20]
      ]
    )
    editor.addAutoLayout(frame.id)
    expect(frame.layoutMode).toBe('HORIZONTAL')
    expect(sizing(frame)).toEqual(['HUG', 'FIXED'])
    expect(box(frame)).toEqual([300, 200, 300, 100])
  })

  test('one layer keeps its place', () => {
    const { frame, children } = framed([480, 360], [[220, 150, 140, 90]])
    editor.addAutoLayout(frame.id)
    expect(spacing(frame)).toEqual([0, 150, 120, 120, 220])
    expect(box(frame)).toEqual([300, 200, 480, 360])
    expect(children.map(box)).toEqual([[220, 150, 140, 90]])
  })

  test('an empty frame, or one whose layers are hidden, keeps its size', () => {
    const { frame } = framed([200, 100], [])
    editor.addAutoLayout(frame.id)
    expect(spacing(frame)).toEqual([0, 0, 0, 0, 0])
    expect(box(frame)).toEqual([300, 200, 200, 100])
    editor.undoAction()
    const [hidden] = layers(frame.id, [[30, 30, 40, 40]])
    editor.graph.updateNode(hidden.id, { visible: false })
    editor.addAutoLayout(frame.id)
    expect(box(frame)).toEqual([300, 200, 200, 100])
  })

  test('layers reaching past the frame leave it its size', () => {
    const { frame, children } = framed(
      [200, 60],
      [
        [10, 10, 120, 40],
        [140, 10, 120, 40]
      ]
    )
    editor.addAutoLayout(frame.id)
    expect(spacing(frame)).toEqual([10, 10, 0, 10, 10])
    expect(box(frame)).toEqual([300, 200, 200, 60])
    expect(children.map((child) => child.x)).toEqual([10, 140])
  })

  test('a stroke that takes room in layout counts towards the padding', () => {
    const boxes: Box[] = [
      [20, 20, 60, 60],
      [120, 20, 60, 60]
    ]
    const { frame, children } = framed([200, 100], boxes, {
      strokesIncludedInLayout: true,
      strokes: [
        {
          type: 'SOLID',
          color: { r: 0, g: 0, b: 0, a: 1 },
          opacity: 1,
          visible: true,
          weight: 4,
          align: 'INSIDE'
        }
      ]
    })
    editor.addAutoLayout(frame.id)
    expect(spacing(frame)).toEqual([40, 16, 16, 16, 16])
    expect(children.map(box)).toEqual(boxes)
    expect(box(frame)).toEqual([300, 200, 200, 100])
  })

  test('a right-to-left row stays where it is', () => {
    const boxes: Box[] = [
      [20, 20, 60, 60],
      [120, 20, 60, 60]
    ]
    const { frame, children } = framed([200, 100], boxes, { layoutDirection: 'RTL' })
    editor.addAutoLayout(frame.id)
    expect(children.map(box)).toEqual(boxes)
    expect(frame.childIds).toEqual([children[1].id, children[0].id])
  })

  test('a chosen direction keeps the order and gap of layers placed the other way', () => {
    const { frame, children } = framed(
      [100, 260],
      [
        [20, 20, 60, 60],
        [20, 100, 60, 60],
        [20, 180, 60, 60]
      ]
    )
    editor.setLayoutMode(frame.id, 'HORIZONTAL')
    expect(spacing(frame)).toEqual([20, 20, 20, 20, 20])
    expect(children.map((child) => child.x)).toEqual([20, 100, 180])
    expect(box(frame)).toEqual([300, 200, 260, 260])
  })
})

describe('wrapping loose layers in auto layout', () => {
  function wrapped(boxes: Box[]) {
    editor = createEditor()
    const children = layers(editor.state.currentPageId, boxes)
    editor.select(children.map((child) => child.id))
    const frame = editor.graph.getNode(editor.wrapInAutoLayout() ?? '')
    if (!frame) throw new Error('Expected a frame')
    return { frame, children }
  }

  test('a row keeps its gap and places, hugged by a frame without padding', () => {
    const { frame, children } = wrapped([
      [100, 100, 60, 60],
      [200, 100, 60, 60]
    ])
    expect(frame.layoutMode).toBe('HORIZONTAL')
    expect(spacing(frame)).toEqual([40, 0, 0, 0, 0])
    expect(sizing(frame)).toEqual(['HUG', 'HUG'])
    expect(box(frame)).toEqual([100, 100, 160, 60])
    expect(children.map((child) => child.x)).toEqual([0, 100])
  })

  test('a grid gets the gap its columns have', () => {
    const { frame } = wrapped([
      [0, 0, 60, 60],
      [100, 0, 60, 60],
      [0, 100, 60, 60],
      [100, 100, 60, 60]
    ])
    expect(spacing(frame)).toEqual([40, 0, 0, 0, 0])
  })

  test('one layer is hugged', () => {
    const { frame } = wrapped([[100, 100, 60, 40]])
    expect(spacing(frame)).toEqual([0, 0, 0, 0, 0])
    expect(box(frame)).toEqual([100, 100, 60, 40])
  })

  test('a hidden layer comes along without shaping the frame', () => {
    editor = createEditor()
    const [first, second, hidden] = layers(editor.state.currentPageId, [
      [100, 100, 60, 60],
      [200, 100, 60, 60],
      [0, 400, 60, 60]
    ])
    editor.graph.updateNode(hidden.id, { visible: false })
    editor.select([hidden.id, first.id, second.id])
    const frame = editor.graph.getNode(editor.wrapInAutoLayout() ?? '')
    if (!frame) throw new Error('Expected a frame')
    expect(box(frame)).toEqual([100, 100, 160, 60])
    expect(frame.childIds).toEqual([first.id, second.id, hidden.id])
  })
})
