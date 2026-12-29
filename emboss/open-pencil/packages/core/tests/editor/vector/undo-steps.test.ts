import { expect, test } from 'bun:test'

import { createEditor } from '@open-pencil/core'
import type { VectorNetwork } from '@open-pencil/scene-graph'

const zero = { x: 0, y: 0 }

const SQUARE: VectorNetwork = {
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

/** A square at a fractional place, opened for editing with its first corner bent once. */
function bentSquare(rotation = 0) {
  const editor = createEditor()
  const path = editor.graph.createNode('VECTOR', editor.state.currentPageId, {
    x: 13.3,
    y: 7.1,
    width: 100,
    height: 100,
    rotation,
    vectorNetwork: SQUARE
  })
  editor.enterNodeEditMode(path.id)
  editor.nodeEditPushHistory()
  editor.nodeEditBendHandle(0, 37.7, -23.9, false, 0, 'tangentStart')
  editor.commitNodeEditChanges()
  return { editor, path }
}

test.each([0, 17, 90])('a bent corner is undone by one undo, turned %p degrees', (rotation) => {
  const { editor, path } = bentSquare(rotation)
  const network = () => {
    const layer = editor.graph.getNode(path.id)
    return layer?.type === 'VECTOR' ? layer.vectorNetwork : null
  }
  expect(network()).not.toEqual(SQUARE)
  editor.undo.undo()
  expect(network()).toEqual(SQUARE)
  expect(editor.state.nodeEditState?.nodeId).toBe(path.id)
  editor.dispose()
})
