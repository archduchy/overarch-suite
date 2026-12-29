import { afterEach, expect, test } from 'bun:test'

import { createEditor, type Editor } from '@open-pencil/core'

import { handleDrawMove, startTextDraw } from '#vue/shared/input/draw'
import type { DragState } from '#vue/shared/input/types'

let editor: Editor

afterEach(() => editor.dispose())

/** Draws with the text tool, by a click or by a drag to `to`. */
function drawText(to?: [number, number]) {
  editor = createEditor()
  editor.setTool('TEXT')
  const started: { drag: DragState | null } = { drag: null }
  startTextDraw(50, 50, editor, (d) => {
    started.drag = d
  })
  if (started.drag?.type !== 'draw') throw new Error('Expected a drawing')
  if (to) handleDrawMove(started.drag, to[0], to[1], false)
  started.drag.commit()
  return started.drag.nodeId
}

test.each([
  ['a click', undefined],
  ['a drag', [150, 90] as [number, number]]
])('a text drawn by %s goes when left with nothing typed', (_, to) => {
  const id = drawText(to)
  expect(editor.state.editingTextId).toBe(id)
  editor.commitTextEdit()
  expect(editor.graph.getNode(id)).toBeUndefined()
  expect([...editor.state.selectedIds]).toEqual([])
  expect(editor.undo.canUndo).toBe(false)
})
