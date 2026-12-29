import { describe, expect, test } from 'bun:test'

import { createEditor, resolvePasteTarget as publicResolvePasteTarget } from '@open-pencil/core'
import { SceneGraph } from '@open-pencil/scene-graph'

import { resolvePasteTarget } from '#core/editor/clipboard/paste/target'

function setup() {
  const graph = new SceneGraph()
  const pageId = graph.getPages()[0].id
  const editor = createEditor({ graph, skipInitialGraphSetup: true })
  return { graph, pageId, editor, state: editor.state }
}

describe('resolvePasteTarget', () => {
  test('returns current page when nothing is selected', () => {
    const { graph, pageId, state } = setup()
    state.selectedIds = new Set()
    expect(resolvePasteTarget({ graph, state })).toBe(pageId)
  })

  test('returns current page when multiple nodes are selected', () => {
    const { graph, pageId, state } = setup()
    const a = graph.createNode('RECTANGLE', pageId, { name: 'A', width: 50, height: 50 })
    const b = graph.createNode('RECTANGLE', pageId, { name: 'B', width: 50, height: 50 })
    state.selectedIds = new Set([a.id, b.id])
    expect(resolvePasteTarget({ graph, state })).toBe(pageId)
  })

  test('returns selected frame when a single frame is selected', () => {
    const { graph, pageId, state } = setup()
    const frame = graph.createNode('FRAME', pageId, { name: 'Container', width: 200, height: 200 })
    state.selectedIds = new Set([frame.id])
    expect(resolvePasteTarget({ graph, state })).toBe(frame.id)
  })

  test('returns selected group when a single group is selected', () => {
    const { graph, pageId, state } = setup()
    const group = graph.createNode('GROUP', pageId, { name: 'Group', width: 200, height: 200 })
    state.selectedIds = new Set([group.id])
    expect(resolvePasteTarget({ graph, state })).toBe(group.id)
  })

  test('returns selected component when a single component is selected', () => {
    const { graph, pageId, state } = setup()
    const comp = graph.createNode('COMPONENT', pageId, { name: 'Comp', width: 100, height: 100 })
    state.selectedIds = new Set([comp.id])
    expect(resolvePasteTarget({ graph, state })).toBe(comp.id)
  })

  test('returns selected section when a single section is selected', () => {
    const { graph, pageId, state } = setup()
    const section = graph.createNode('SECTION', pageId, {
      name: 'Section',
      width: 400,
      height: 300
    })
    state.selectedIds = new Set([section.id])
    expect(resolvePasteTarget({ graph, state })).toBe(section.id)
  })

  test('returns parent frame when a non-container child is selected', () => {
    const { graph, pageId, state } = setup()
    const frame = graph.createNode('FRAME', pageId, { name: 'Parent', width: 200, height: 200 })
    const rect = graph.createNode('RECTANGLE', frame.id, { name: 'Child', width: 50, height: 50 })
    state.selectedIds = new Set([rect.id])
    expect(resolvePasteTarget({ graph, state })).toBe(frame.id)
  })

  test('returns page when a top-level rectangle is selected', () => {
    const { graph, pageId, state } = setup()
    const rect = graph.createNode('RECTANGLE', pageId, { name: 'TopRect', width: 50, height: 50 })
    state.selectedIds = new Set([rect.id])
    expect(resolvePasteTarget({ graph, state })).toBe(pageId)
  })

  test('returns entered container when set', () => {
    const { graph, pageId, state } = setup()
    const frame = graph.createNode('FRAME', pageId, { name: 'Deep', width: 200, height: 200 })
    state.enteredContainerId = frame.id
    state.selectedIds = new Set()
    expect(resolvePasteTarget({ graph, state })).toBe(frame.id)
  })

  test('entered container takes priority over selection', () => {
    const { graph, pageId, state } = setup()
    const frameA = graph.createNode('FRAME', pageId, { name: 'A', width: 200, height: 200 })
    const frameB = graph.createNode('FRAME', pageId, { name: 'B', width: 200, height: 200 })
    state.enteredContainerId = frameA.id
    state.selectedIds = new Set([frameB.id])
    expect(resolvePasteTarget({ graph, state })).toBe(frameA.id)
  })

  test('a frame selected inside the entered container takes the paste', () => {
    const { graph, pageId, state } = setup()
    const card = graph.createNode('FRAME', pageId, { width: 200, height: 200 })
    const row = graph.createNode('FRAME', card.id, { width: 100, height: 40 })
    state.enteredContainerId = card.id
    state.selectedIds = new Set([row.id])
    expect(resolvePasteTarget({ graph, state })).toBe(row.id)
  })

  test('a locked or hidden frame leaves the paste to its parent', () => {
    const { graph, pageId, state } = setup()
    const locked = graph.createNode('FRAME', pageId, { width: 200, height: 200, locked: true })
    const inside = graph.createNode('FRAME', locked.id, { width: 100, height: 40 })
    const hidden = graph.createNode('FRAME', pageId, { width: 200, height: 200, visible: false })
    for (const { id } of [locked, inside, hidden]) {
      state.selectedIds = new Set([id])
      expect(resolvePasteTarget({ graph, state })).toBe(pageId)
    }
  })

  test('a paste beside a selected layer goes directly above it', async () => {
    const { graph, pageId, editor } = setup()
    const row = graph.createNode('FRAME', pageId, { layoutMode: 'HORIZONTAL' })
    const a = graph.createNode('RECTANGLE', row.id, { width: 40, height: 20 })
    const b = graph.createNode('RECTANGLE', row.id, { width: 40, height: 20 })
    editor.select([a.id])
    const id = await editor.pasteText('Hi', 0, 0)
    expect(row.childIds).toEqual([a.id, id ?? '', b.id])
    editor.undo.undo()
    expect(row.childIds).toEqual([a.id, b.id])
  })

  test('accepts the editor createEditor returns', () => {
    const { graph, pageId, editor } = setup()
    const frame = graph.createNode('FRAME', pageId, { name: 'Frame', width: 100, height: 100 })
    editor.select([frame.id])
    expect(publicResolvePasteTarget(editor)).toBe(frame.id)
  })
})
