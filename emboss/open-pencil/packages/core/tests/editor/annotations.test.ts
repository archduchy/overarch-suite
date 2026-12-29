import { describe, expect, test } from 'bun:test'

import { createEditor } from '@open-pencil/core'

function setup() {
  const editor = createEditor()
  const pageId = editor.state.currentPageId
  const frame = editor.graph.createNode('FRAME', pageId, { width: 100, height: 100 })
  return { editor, pageId, frame, notes: () => editor.graph.getNode(frame.id)?.annotations }
}

const note = { text: 'Sticky', properties: ['width' as const], categoryId: null }

describe('annotation actions', () => {
  test('adding, editing and removing a note are one undo step each', () => {
    const { editor, frame, notes } = setup()
    expect(editor.addAnnotation(frame.id, { ...note, text: ' Sticky ' })).toBe(0)
    expect(notes()).toEqual([note])
    expect(editor.updateAnnotation(frame.id, 0, { text: 'Fixed' })).toBe(true)
    expect(editor.updateAnnotation(frame.id, 0, { text: 'Fixed' })).toBe(false)
    expect(editor.removeAnnotation(frame.id, 0)).toBe(true)
    expect(notes()).toEqual([])
    editor.undoAction()
    expect(notes()?.[0].text).toBe('Fixed')
    editor.undoAction()
    expect(notes()).toEqual([note])
    editor.undoAction()
    expect(notes()).toEqual([])
    editor.redoAction()
    expect(notes()).toEqual([note])
  })

  test('the first categorised note keeps the document’s categories, in the same step', () => {
    const { editor, frame } = setup()
    const root = () => editor.graph.getNode(editor.graph.rootId)
    const [development] = editor.annotationCategories()
    editor.addAnnotation(frame.id, { ...note, categoryId: development.id })
    expect(root()?.annotationCategories).toHaveLength(4)
    editor.undoAction()
    expect(root()?.annotationCategories).toEqual([])
  })

  test('an empty note is not added, and one emptied is removed', () => {
    const { editor, frame, notes } = setup()
    expect(
      editor.addAnnotation(frame.id, { text: ' ', properties: [], categoryId: null })
    ).toBeNull()
    editor.addAnnotation(frame.id, note)
    editor.updateAnnotation(frame.id, 0, { text: '', properties: [] })
    expect(notes()).toEqual([])
  })

  test('new text drops Figma’s formatted copy of the old, other edits keep it', () => {
    const { editor, frame, notes } = setup()
    editor.graph.updateNode(frame.id, { annotations: [{ ...note, figRichText: 'rich' }] })
    editor.updateAnnotation(frame.id, 0, { properties: ['height'] })
    expect(notes()?.[0].figRichText).toBe('rich')
    editor.updateAnnotation(frame.id, 0, { text: 'New' })
    expect(notes()?.[0].figRichText).toBeUndefined()
  })

  test('refuses locked layers and read-only documents', () => {
    const { editor, frame, notes } = setup()
    editor.graph.updateNode(frame.id, { locked: true })
    expect(editor.addAnnotation(frame.id, note)).toBeNull()
    editor.graph.updateNode(frame.id, { locked: false })
    editor.state.hostRestrictions.readOnly = true
    expect(() => editor.addAnnotation(frame.id, note)).toThrow('read-only')
    expect(notes()).toEqual([])
  })
})

describe('measurement actions', () => {
  test('saves a distance on the page, edits and removes it, each undoable', () => {
    const { editor, pageId, frame } = setup()
    const other = editor.graph.createNode('RECTANGLE', pageId, { x: 200 })
    const page = () => editor.graph.getNode(pageId)?.measurements ?? []
    const start = { nodeId: frame.id, side: 'RIGHT' as const }
    expect(editor.addMeasurement(start, { nodeId: other.id, side: 'TOP' })).toBeNull()
    expect(editor.addMeasurement(start, start)).toBeNull()
    const id = editor.addMeasurement(start, { nodeId: other.id, side: 'LEFT' })
    if (!id) throw new Error('not added')
    expect(page()).toHaveLength(1)
    expect(editor.updateMeasurement(id, { freeText: '100%' })).toBe(true)
    expect(editor.getMeasurement(id)?.freeText).toBe('100%')
    expect(editor.removeMeasurement(id)).toBe(true)
    expect(page()).toEqual([])
    editor.undoAction()
    editor.undoAction()
    expect(editor.getMeasurement(id)?.freeText).toBe('')
    editor.undoAction()
    expect(page()).toEqual([])
  })
})
