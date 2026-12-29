import { afterEach, describe, expect, test } from 'bun:test'

import { ref } from 'vue'

import { createEditor, type Editor } from '@open-pencil/core'
import { nearestPointOnNetwork } from '@open-pencil/core/vector'
import type { HandleMirroring } from '@open-pencil/scene-graph'
import type { Vector } from '@open-pencil/scene-graph/primitives'

import { cancelNodeEditDrag, handleNodeEditPointerUp } from '#vue/canvas/vector-input/input'
import type { DragState } from '#vue/shared/input/types'
import { handleNodeEditDown } from '#vue/shared/input/vector'
import { handleBendSegmentMove } from '#vue/shared/input/vector/bend-segment'

let editor: Editor

afterEach(() => editor.dispose())

const zero = { x: 0, y: 0 }

/** An open path (0,0) → (90,0) → (90,90) in edit mode. */
function setup(middle: { out?: Vector; into?: Vector; mirroring?: HandleMirroring } = {}) {
  editor = createEditor()
  const path = editor.graph.createNode('VECTOR', editor.state.currentPageId, {
    width: 90,
    height: 90,
    vectorNetwork: {
      vertices: [zero, { x: 90, y: 0, handleMirroring: middle.mirroring }, { x: 90, y: 90 }],
      segments: [
        { start: 0, end: 1, tangentStart: zero, tangentEnd: middle.into ?? zero },
        { start: 1, end: 2, tangentStart: middle.out ?? zero, tangentEnd: zero }
      ],
      regions: []
    }
  })
  editor.enterNodeEditMode(path.id)
  return path.id
}

function press(x: number, y: number) {
  const started: { drag: DragState | null } = { drag: null }
  handleNodeEditDown({ ctrlKey: true } as MouseEvent, x, y, editor, (d) => {
    started.drag = d
  })
  if (started.drag?.type !== 'bend-segment') throw new Error('expected a segment bend')
  return started.drag
}

function path() {
  const es = editor.getNodeEditState()
  if (!es) throw new Error('expected an open path')
  return es
}

/** How far the path is from a canvas point. */
function distanceTo(x: number, y: number) {
  const { vertices, segments } = path()
  return nearestPointOnNetwork(x, y, { vertices, segments, regions: [] }, Infinity)?.distance
}

describe('Ctrl-dragging a segment', () => {
  test.each([20, 45, 70])('curves it through the cursor from %p, adding no point', (from) => {
    setup()
    const drag = press(from, 0)
    handleBendSegmentMove(drag, from + 4, -30, editor)
    handleNodeEditPointerUp(ref(drag), editor)
    expect(distanceTo(from + 4, -30)).toBeLessThan(0.1)
    expect(path().vertices.map(({ x, y }) => [Math.round(x), Math.round(y)])).toEqual([
      [0, 0],
      [90, 0],
      [90, 90]
    ])
    expect(path().segments).toHaveLength(2)
    expect(path().segments[1]).toMatchObject({ tangentStart: zero, tangentEnd: zero })
  })

  test('is one undo step', () => {
    const id = setup()
    const before = editor.graph.getNode(id)?.vectorNetwork
    const drag = press(45, 0)
    for (const y of [-10, -20, -31.7]) handleBendSegmentMove(drag, 46.3, y, editor)
    handleNodeEditPointerUp(ref(drag), editor)
    expect(editor.graph.getNode(id)?.vectorNetwork).not.toEqual(before)
    editor.undo.undo()
    expect(editor.graph.getNode(id)?.vectorNetwork).toEqual(before)
    expect(editor.state.nodeEditState?.nodeId).toBe(id)
  })

  test('keeps the other handle of a smooth end in line', () => {
    setup({ into: { x: -20, y: 0 }, out: { x: 20, y: 0 }, mirroring: 'ANGLE_AND_LENGTH' })
    const drag = press(45, 0)
    handleBendSegmentMove(drag, 45, -30, editor)
    const [first, second] = path().segments
    expect(first.tangentEnd.y).toBeLessThan(-10)
    expect(second.tangentStart.x).toBeCloseTo(-first.tangentEnd.x)
    expect(second.tangentStart.y).toBeCloseTo(-first.tangentEnd.y)
  })

  test('a click selects the segment and leaves it straight', () => {
    const id = setup()
    const before = editor.graph.getNode(id)?.vectorNetwork
    const steps = editor.undo.peekUndo()?.id
    const drag = press(45, 0)
    handleBendSegmentMove(drag, 46, 0, editor)
    handleNodeEditPointerUp(ref(drag), editor)
    expect([...path().selectedSegmentIndices]).toEqual([0])
    expect(editor.graph.getNode(id)?.vectorNetwork).toEqual(before)
    expect(editor.undo.peekUndo()?.id).toBe(steps)
  })

  test('abandoning the drag puts the segment back', () => {
    setup()
    const drag = press(45, 0)
    handleBendSegmentMove(drag, 45, -30, editor)
    cancelNodeEditDrag(drag, editor)
    expect(path().segments[0]).toMatchObject({ tangentStart: zero, tangentEnd: zero })
  })
})
