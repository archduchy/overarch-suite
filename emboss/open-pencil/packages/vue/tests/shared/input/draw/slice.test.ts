import { expect, test } from 'bun:test'

import { createEditor, type Editor } from '@open-pencil/core'

import { handleDrawMove, startShapeDraw } from '#vue/shared/input/draw'
import type { DragState } from '#vue/shared/input/types'

function drawSlice(editor: Editor, from: [number, number], to: [number, number]) {
  const state: { drag: DragState | null } = { drag: null }
  editor.setTool('SLICE')
  startShapeDraw(from[0], from[1], editor, (drag) => {
    state.drag = drag
  })
  const drag = state.drag
  if (drag?.type !== 'draw') throw new Error('Expected drawing interaction')
  handleDrawMove(drag, to[0], to[1], false)
  drag.commit()
  return editor.graph.getNode(drag.nodeId)
}

test('the Slice tool draws numbered slices without paint, each one undo step', () => {
  const editor = createEditor()
  try {
    const first = drawSlice(editor, [10, 20], [110, 70])
    expect(first).toMatchObject({
      type: 'SLICE',
      name: 'Slice 1',
      x: 10,
      y: 20,
      width: 100,
      height: 50,
      fills: [],
      strokes: []
    })
    expect(drawSlice(editor, [200, 0], [240, 40])?.name).toBe('Slice 2')
    editor.undo.undo()
    expect(editor.graph.getChildren(editor.state.currentPageId).map(({ name }) => name)).toEqual([
      'Slice 1'
    ])
  } finally {
    editor.dispose()
  }
})

test('a slice drawn in auto layout takes no place in the flow', () => {
  const editor = createEditor()
  try {
    const row = editor.graph.createNode('FRAME', editor.state.currentPageId, {
      width: 200,
      height: 100,
      layoutMode: 'HORIZONTAL'
    })
    const box = editor.graph.createNode('RECTANGLE', row.id, { width: 50, height: 50 })
    const slice = drawSlice(editor, [100, 10], [180, 60])
    expect(slice).toMatchObject({ parentId: row.id, layoutPositioning: 'ABSOLUTE', x: 100, y: 10 })
    expect(editor.graph.getNode(box.id)?.x).toBe(0)
  } finally {
    editor.dispose()
  }
})
