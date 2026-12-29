import { afterEach, describe, expect, test } from 'bun:test'

import {
  createDefaultEditorState,
  createEditor,
  FixedLayersError,
  MoveOnlyLayersError,
  ReadOnlyDocumentError,
  type Editor
} from '@open-pencil/core'
import { SceneGraph } from '@open-pencil/scene-graph'

let editor: Editor

afterEach(() => editor.dispose())

/** A row of `count` layers, 10 wide and 10 apart, in a hugging auto layout. */
function setup(count: number, selectedIds = new Set<string>()) {
  const graph = new SceneGraph()
  const state = { ...createDefaultEditorState(graph.getPages()[0].id), selectedIds }
  editor = createEditor({ graph, state })
  const frame = editor.graph.createNode('FRAME', editor.state.currentPageId, {
    layoutMode: 'HORIZONTAL',
    itemSpacing: 10,
    primaryAxisSizing: 'HUG',
    counterAxisSizing: 'HUG'
  })
  const ids = Array.from(
    { length: count },
    () => editor.graph.createNode('RECTANGLE', frame.id, { width: 10, height: 10 }).id
  )
  editor.runLayoutForNode(frame.id)
  editor.undo.clear()
  const shown = () => ({
    width: editor.graph.getNode(frame.id)?.width,
    x: ids.map((id) => editor.graph.getNode(id)?.x)
  })
  return { frame, ids, shown }
}

describe('editing several layers together', () => {
  test('lays out what holds them once, when it is done, as one undo step', () => {
    const { ids, shown } = setup(3)
    const before = shown()
    const during = editor.editTogether('Widen', () => {
      for (const id of ids) editor.updateNodeWithUndo(id, { width: 20 }, 'Widen')
      return shown()
    })
    expect(during).toEqual(before)
    expect(shown()).toEqual({ width: 80, x: [0, 30, 60] })
    expect(editor.undo.undoLabel).toBe('Widen')

    editor.undoAction()
    expect(shown()).toEqual(before)
    expect(editor.undo.canUndo).toBe(false)
    editor.redoAction()
    expect(shown()).toEqual({ width: 80, x: [0, 30, 60] })
  })

  test('one that fails puts everything back and leaves no step', () => {
    const { ids, shown } = setup(3)
    const before = shown()
    expect(() =>
      editor.editTogether('Widen', () => {
        editor.updateNodeWithUndo(ids[0], { width: 20 }, 'Widen')
        throw new Error('stop')
      })
    ).toThrow('stop')
    expect(shown()).toEqual(before)
    expect(editor.graph.getNode(ids[0])?.width).toBe(10)
    expect(editor.undo.canUndo).toBe(false)

    // The layout it put off does not wait for a later edit.
    editor.updateNodeWithUndo(ids[0], { width: 20 }, 'Widen')
    expect(shown()).toEqual({ width: 60, x: [0, 30, 50] })
  })

  test('one inside another waits for the outer one', () => {
    const { ids, shown } = setup(2)
    const before = shown()
    editor.editTogether('Widen', () => {
      editor.updateTogether(() => editor.updateNode(ids[0], { width: 20 }))
      expect(shown()).toEqual(before)
      editor.updateNodeWithUndo(ids[1], { width: 20 }, 'Widen')
    })
    expect(shown()).toEqual({ width: 50, x: [0, 30] })
  })

  test('without recording, shows the value and leaves no step', () => {
    const { ids, shown } = setup(2)
    editor.updateTogether(() => {
      for (const id of ids) editor.updateNode(id, { width: 20 })
    })
    expect(shown()).toEqual({ width: 50, x: [0, 30] })
    expect(editor.undo.canUndo).toBe(false)
  })

  test('makes only the edits the host allows where layers only move', () => {
    const limited = createEditor()
    editor = limited
    const page = limited.state.currentPageId
    const { id } = limited.graph.createNode('RECTANGLE', page, { width: 10, height: 10 })
    limited.setHostRestrictions({ layerEdits: 'move' })
    for (const together of [
      (edit: () => void) => limited.updateTogether(edit),
      (edit: () => void) => limited.editTogether('Edit', edit)
    ]) {
      expect(() => together(() => limited.updateNode(id, { width: 20 }))).toThrow(
        MoveOnlyLayersError
      )
      together(() => limited.updateNode(id, { x: 5 }))
    }
    expect(limited.graph.getNode(id)).toMatchObject({ x: 5, width: 10 })

    limited.setHostRestrictions({ layerEdits: 'none' })
    expect(() => limited.updateTogether(() => limited.updateNode(id, { x: 9 }))).toThrow(
      FixedLayersError
    )
    limited.setReadOnly(true)
    expect(() => limited.editTogether('Edit', () => limited.updateNode(id, { x: 9 }))).toThrow(
      ReadOnlyDocumentError
    )
    expect(limited.graph.getNode(id)?.x).toBe(5)
  })

  test('hiding refits the groups around the layers after all of them', () => {
    editor = createEditor()
    const page = editor.state.currentPageId
    const group = editor.graph.createNode('GROUP', page, { width: 90, height: 10 })
    const ids = [0, 40, 80].map(
      (x) => editor.graph.createNode('RECTANGLE', group.id, { x, width: 10, height: 10 }).id
    )
    editor.select(ids.slice(1))
    editor.toggleVisibility()
    expect(editor.graph.getNode(group.id)?.width).toBe(10)
    editor.undoAction()
    expect(editor.graph.getNode(group.id)?.width).toBe(90)
    expect(editor.undo.canUndo).toBe(false)
  })
})

/** A selection that counts how often it is listed. */
class CountedSelection extends Set<string> {
  listed = 0

  override [Symbol.iterator]() {
    this.listed++
    return super[Symbol.iterator]()
  }
}

describe('a batch of edits', () => {
  test('lists the selection as often for many layers as for few', () => {
    const listed = [20, 80].map((count) => {
      const selection = new CountedSelection()
      const { ids } = setup(count, selection)
      for (const id of ids) selection.add(id)
      selection.listed = 0
      editor.undo.runBatch('Name', () => {
        for (const id of ids) editor.updateNodeWithUndo(id, { name: 'Item' }, 'Name')
      })
      editor.dispose()
      return selection.listed
    })
    expect(listed[1]).toBe(listed[0])
  })
})
