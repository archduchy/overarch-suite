import { describe, expect, test } from 'bun:test'

import { createEditor, resolveEditorProfile } from '@open-pencil/core'

function setup() {
  const editor = createEditor()
  const pageId = editor.state.currentPageId
  const frame = editor.graph.createNode('FRAME', pageId, { width: 100, height: 100 })
  const width = () => editor.graph.getNode(frame.id)?.width
  return { editor, frame, width }
}

const note = { text: 'Sticky', properties: [], categoryId: null }

describe('inspecting', () => {
  test('keeps the selection and offers only tools that leave layers as they are', () => {
    const { editor, frame } = setup()
    editor.select([frame.id])
    editor.setTool('RECTANGLE')
    editor.toggleInspect()
    const profile = resolveEditorProfile(editor.state)
    expect(profile).toMatchObject({ inspecting: true, editChrome: true, layerEdits: 'none' })
    expect(editor.state.activeTool).toBe('SELECT')
    expect([...editor.state.selectedIds]).toEqual([frame.id])
    expect(new Set(Object.values(profile.toolKeys))).toEqual(
      new Set(['SELECT', 'HAND', 'COMMENT', 'ANNOTATE', 'MEASURE'])
    )
    editor.toggleInspect()
    expect(resolveEditorProfile(editor.state).inspecting).toBe(false)
  })

  test('refuses edits to layers but takes notes and measurements', () => {
    const { editor, frame, width } = setup()
    editor.toggleInspect()
    expect(() => editor.updateNodeWithUndo(frame.id, { width: 5 }, 'Resize')).toThrow('inspecting')
    expect(width()).toBe(100)
    expect(editor.addAnnotation(frame.id, note)).toBe(0)
    expect(
      editor.addMeasurement({ nodeId: frame.id, side: 'LEFT' }, { nodeId: frame.id, side: 'RIGHT' })
    ).not.toBeNull()
  })

  test('undoes notes made since, never a change to a layer', () => {
    const { editor, frame, width } = setup()
    editor.updateNodeWithUndo(frame.id, { width: 50 }, 'Resize')
    editor.toggleInspect()
    editor.addAnnotation(frame.id, note)
    editor.undoAction()
    expect(editor.graph.getNode(frame.id)?.annotations).toEqual([])
    expect(() => editor.undoAction()).toThrow('inspecting')
    expect(width()).toBe(50)
    editor.toggleInspect()
    editor.undoAction()
    expect(width()).toBe(100)
  })

  test('a preview is not left into inspecting', () => {
    const { editor } = setup()
    editor.startPlay()
    editor.toggleInspect()
    expect(editor.state.canvasView.id).toBe('play')
  })
})
