import { describe, expect, test } from 'bun:test'

import { createDefaultEditorState, createEditor } from '@open-pencil/core'
import { SceneGraph } from '@open-pencil/scene-graph'
import { expectDefined } from '@open-pencil/test-support/assert'

import { resolvePlayState } from '#core/editor/play/states'

/** A damaged document: two frames inside each other, on no page. */
function damaged() {
  const graph = new SceneGraph()
  const page = graph.getPages()[0]
  const first = graph.createNode('FRAME', page.id, { name: 'First', width: 80, height: 80 })
  const second = graph.createNode('FRAME', first.id, { name: 'Second', width: 40, height: 40 })
  graph.createNode('RECTANGLE', second.id, { name: 'Inside' })
  page.childIds = []
  first.parentId = second.id
  second.childIds = [...second.childIds, first.id]
  return { graph, page, layers: ['First', 'Inside', 'Second'] }
}

const namesOn = (graph: SceneGraph, pageId: string) =>
  graph
    .flattenTree(pageId)
    .map(({ node }) => node.name)
    .toSorted()

describe('a document whose layers sit inside one another', () => {
  test('opens with all of them on its page, to select and delete', () => {
    const { graph, page, layers } = damaged()
    const editor = createEditor({ graph })
    expect(namesOn(graph, page.id)).toEqual(layers)
    expect(editor.undo.canUndo).toBe(false)
    editor.selectAll()
    editor.deleteSelected()
    expect(namesOn(graph, page.id)).toEqual([])
    editor.undoAction()
    expect(namesOn(graph, page.id)).toEqual(layers)
    editor.dispose()
  })

  test('is mended when it replaces the open document too', () => {
    const { graph, page, layers } = damaged()
    const editor = createEditor()
    editor.replaceGraph(graph)
    expect(namesOn(editor.graph, page.id)).toEqual(layers)
    editor.dispose()
  })
})

describe('instances that show each other', () => {
  test.each([1, 2])('keep what they show in a prototype, a ring of %d', (length) => {
    const graph = new SceneGraph()
    const pageId = graph.getPages()[0].id
    const set = graph.createNode('COMPONENT_SET', pageId)
    const [on] = ['On', 'Off'].map((State) =>
      graph.createNode('COMPONENT', set.id, { componentPropertyValues: { State } })
    )
    graph.createNode('RECTANGLE', on.id, { name: 'Body' })
    const ring = Array.from({ length }, () =>
      expectDefined(graph.createInstance(on.id, pageId), 'instance')
    )
    ring.forEach(({ id }, index) =>
      graph.updateNode(id, { componentId: ring[(index + 1) % length].id })
    )
    const [shown] = ring
    const played = resolvePlayState(
      graph,
      shown.id,
      new Map([['', { variants: { State: 'Off' } }]])
    )
    expect(played.getChildren(shown.id).map(({ name }) => name)).toEqual(['Body'])
  })
})

describe('a document without pages', () => {
  test('takes a new page, and edits before that change nothing', async () => {
    const graph = new SceneGraph()
    const gone = graph.getPages()[0].id
    const editor = createEditor({ graph, state: createDefaultEditorState(gone) })
    graph.deleteNode(gone)
    editor.selectAll()
    editor.deleteSelected()
    editor.undoAction()
    const pageId = editor.addPage('New')
    await editor.switchPage(pageId)
    expect(graph.getPages().map(({ id }) => id)).toEqual([pageId])
    expect(editor.state.currentPageId).toBe(pageId)
    const shape = editor.createShape('RECTANGLE', 0, 0, 10, 10)
    expect(graph.getChildren(pageId).map(({ id }) => id)).toEqual([shape])
    editor.dispose()
  })
})
