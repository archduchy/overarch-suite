import { afterEach, describe, expect, test } from 'bun:test'

import { createEditor, type Editor } from '@open-pencil/core'

import type { DragState, DragVectorTool } from '#vue/shared/input/types'
import { startCutDrag, startLassoDrag, startWidthDrag } from '#vue/shared/input/vector/tools'

let editor: Editor
afterEach(() => editor.dispose())

const zero = { x: 0, y: 0 }

/** A filled 100 × 100 square at the origin, open for editing at 100%. */
function setup() {
  editor = createEditor()
  const { id } = editor.graph.createNode('VECTOR', editor.state.currentPageId, {
    width: 100,
    height: 100,
    vectorNetwork: {
      vertices: [
        { x: 0, y: 0 },
        { x: 100, y: 0 },
        { x: 100, y: 100 },
        { x: 0, y: 100 }
      ],
      segments: [0, 1, 2, 3].map((start) => ({
        start,
        end: (start + 1) % 4,
        tangentStart: zero,
        tangentEnd: zero
      })),
      regions: [{ windingRule: 'NONZERO', loops: [[0, 1, 2, 3]] }]
    }
  })
  editor.enterNodeEditMode(id)
  return () => editor.graph.getNode(id)?.vectorNetwork
}

const at = (x: number, y: number) => ({ cx: x, cy: y, sx: x, sy: y })

function started(start: (setDrag: (d: DragState) => void) => void): DragVectorTool {
  const drags: DragState[] = []
  start((d) => drags.push(d))
  const [drag] = drags
  if (drag?.type !== 'vector-tool') throw new Error('No vector tool drag')
  return drag
}

const overlay = () => editor.getNodeEditState()?.toolOverlay ?? null
const selected = () => [...(editor.getNodeEditState()?.selectedVertexIndices ?? [])]

describe('Cut', () => {
  test('a click, even with a small slip of the hand, cuts where it was pressed', () => {
    const network = setup()
    const drag = started((set) => startCutDrag(at(50, 0), editor, set))
    drag.update(at(51, 0))
    drag.commit()
    expect(network()?.vertices).toHaveLength(6)
  })

  test('a drag shows its line and cuts on release', () => {
    const network = setup()
    const drag = started((set) => startCutDrag(at(50, -20), editor, set))
    drag.update(at(50, 120))
    expect(overlay()).toEqual({
      kind: 'cut-line',
      from: { x: 50, y: -20 },
      to: { x: 50, y: 120 }
    })
    expect(network()?.regions).toHaveLength(1)
    drag.commit()
    expect(network()?.regions).toHaveLength(2)
    expect(overlay()).toBeNull()
  })

  test('an abandoned drag cuts nothing', () => {
    const network = setup()
    const drag = started((set) => startCutDrag(at(50, -20), editor, set))
    drag.update(at(50, 120))
    drag.cancel()
    expect(network()?.regions).toHaveLength(1)
    expect(overlay()).toBeNull()
  })
})

describe('Lasso', () => {
  function lasso(corners: [number, number][], add = false) {
    const [first, ...rest] = corners
    const drag = started((set) => startLassoDrag(at(...first), add, editor, set))
    for (const corner of rest) drag.update(at(...corner))
    drag.commit()
  }
  const around = (x: number, y: number): [number, number][] => [
    [x - 10, y - 10],
    [x + 10, y - 10],
    [x + 10, y + 10],
    [x - 10, y + 10]
  ]

  test('selects what it goes around, adds with Shift, and a click clears', () => {
    setup()
    lasso(around(0, 0))
    expect(selected()).toEqual([0])
    lasso(around(100, 100), true)
    expect(selected()).toEqual([0, 2])
    lasso([[50, 50]], true)
    expect(selected()).toEqual([0, 2])
    lasso([[50, 50]])
    expect(selected()).toEqual([])
    expect(editor.state.nodeEditState).toBeTruthy()
  })
})

describe('Variable width', () => {
  const NO_KEYS = { altKey: false, shiftKey: false, ctrlKey: false, metaKey: false }

  function press(x: number, y: number) {
    return started((set) => startWidthDrag(at(x, y), NO_KEYS, editor, set))
  }

  /** The square with a 40 px stroke, whose first point is added at the middle of its top side. */
  function stroked() {
    setup()
    const id = [...editor.state.selectedIds][0]
    editor.graph.updateNode(id, {
      strokes: [
        {
          type: 'SOLID',
          color: { r: 0, g: 0, b: 0, a: 1 },
          opacity: 1,
          visible: true,
          weight: 40,
          align: 'CENTER'
        }
      ]
    })
    press(50, 0).commit()
    const points = () => editor.graph.getNode(id)?.variableWidthPoints
    return { points, added: () => points()?.at(-1) }
  }

  test('a handle dragged widens both sides, or its own with Alt, once released', () => {
    const { added } = stroked()
    expect(added()).toMatchObject({ segmentId: 0, position: 0.5, ascent: 0.5, descent: 0.5 })
    const both = press(50, -20)
    both.update(at(50, -40), NO_KEYS)
    both.commit()
    expect(added()).toMatchObject({ ascent: 1, descent: 1 })
    const one = press(50, 40)
    one.update(at(50, 20), { ...NO_KEYS, altKey: true })
    one.commit()
    expect(added()).toMatchObject({ ascent: 1, descent: 0.5 })
  })

  test('a drag given up leaves the widths and the history as they were', () => {
    const { points } = stroked()
    const before = points()
    const label = editor.undo.undoLabel
    const drag = press(50, -20)
    drag.update(at(50, -40), NO_KEYS)
    drag.cancel()
    expect(editor.getNodeEditState()?.widthPoints).toEqual(before ?? [])
    editor.commitNodeEditChanges()
    expect(points()).toEqual(before)
    expect(editor.undo.undoLabel).toBe(label)
  })

  test('a press away from the path starts no drag', () => {
    stroked()
    const drags: DragState[] = []
    startWidthDrag(at(50, 50), NO_KEYS, editor, (drag) => drags.push(drag))
    expect(drags).toEqual([])
  })
})
