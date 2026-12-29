import { describe, expect, test } from 'bun:test'

import { createEditor } from '@open-pencil/core'

function positions(editor: ReturnType<typeof createEditor>) {
  return [...editor.state.selectedIds].map((id) => {
    const node = editor.graph.getNode(id)
    return node ? { x: node.x, y: node.y } : null
  })
}

describe('duplicate repeats the last offset', () => {
  test('places the next copy as far again from the moved copy, one undo step each', () => {
    const editor = createEditor()
    const page = editor.graph.getPages()[0].id
    const rect = editor.graph.createNode('RECTANGLE', page, { x: 10, y: 10 })

    editor.select([rect.id])
    editor.duplicateSelected()
    expect(positions(editor)).toEqual([{ x: 10, y: 10 }])

    const [copy] = editor.state.selectedIds
    editor.updateNodeWithUndo(copy, { x: 50, y: 30 }, 'Move')
    editor.duplicateSelected()
    expect(positions(editor)).toEqual([{ x: 90, y: 50 }])
    editor.duplicateSelected()
    expect(positions(editor)).toEqual([{ x: 130, y: 70 }])

    editor.undoAction()
    expect(positions(editor)).toEqual([{ x: 90, y: 50 }])
  })
})
