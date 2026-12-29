import { describe, expect, test } from 'bun:test'

import { createEditor } from '@open-pencil/core'

import { captureClipboardSnapshot } from '#core/editor/clipboard/snapshot'

describe('paste over selection', () => {
  test('puts the copy at the selected layer, just above it, keeping it, in one undo step', async () => {
    const editor = createEditor()
    const { graph } = editor
    const page = graph.getPages()[0].id
    const source = graph.createNode('RECTANGLE', page, { name: 'Source', x: 0, y: 0 })
    const target = graph.createNode('RECTANGLE', page, { name: 'Target', x: 200, y: 80 })
    const top = graph.createNode('RECTANGLE', page, { name: 'Top' })
    const snapshot = captureClipboardSnapshot(graph, [source])

    editor.select([target.id])
    await editor.pasteSnapshot(snapshot, undefined, { overSelection: true })

    const [pasted] = editor.state.selectedIds
    expect(graph.getNode(pasted)).toMatchObject({ name: 'Source', x: 200, y: 80 })
    expect(graph.getNode(page)?.childIds).toEqual([source.id, target.id, pasted, top.id])

    editor.undoAction()
    expect(graph.getNode(page)?.childIds).toEqual([source.id, target.id, top.id])
  })
})
