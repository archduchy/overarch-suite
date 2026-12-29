import { describe, expect, test } from 'bun:test'

import { createEditor } from '@open-pencil/core'

describe('use as mask on several layers', () => {
  test('groups them as a mask group, the bottom one masking, in one undo step', () => {
    const editor = createEditor()
    const page = editor.graph.getPages()[0].id
    const bottom = editor.graph.createNode('ELLIPSE', page)
    const above = editor.graph.createNode('RECTANGLE', page)
    const outside = editor.graph.createNode('RECTANGLE', page)

    editor.select([above.id, bottom.id])
    editor.useSelectionAsMask()

    const [groupId] = editor.state.selectedIds
    const group = editor.graph.getNode(groupId)
    expect(group?.name).toBe('Mask group')
    expect(group?.childIds).toEqual([bottom.id, above.id])
    expect(editor.graph.getNode(bottom.id)?.isMask).toBe(true)
    expect(editor.graph.getNode(outside.id)?.parentId).toBe(page)

    editor.undoAction()
    expect(editor.graph.getNode(bottom.id)?.isMask).toBe(false)
    expect(editor.graph.getNode(bottom.id)?.parentId).toBe(page)
  })
})
