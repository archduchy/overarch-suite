import { describe, expect, test } from 'bun:test'

import { createEditor, insertionPlace } from '@open-pencil/core'
import type { NodeType, SceneNode } from '@open-pencil/scene-graph'
import { expectDefined } from '@open-pencil/test-support/assert'

const SIZE = { width: 20, height: 20 }

function setup() {
  const editor = createEditor({ getViewportSize: () => ({ width: 800, height: 600 }) })
  const { graph, state } = editor
  const pageId = state.currentPageId
  const add = (type: NodeType, parentId: string, props: Partial<SceneNode> = {}) =>
    graph.createNode(type, parentId, { width: 100, height: 100, ...props })
  /** The place for a layer with `ids` selected, the middle of the view at 50, 50. */
  const place = (ids: string[], componentIds?: string[]) => {
    editor.select(ids)
    return insertionPlace(editor, SIZE, { x: 50, y: 50 }, componentIds)
  }
  return { editor, graph, state, pageId, add, place }
}

describe('where inserted layers go', () => {
  test('nothing selected puts them on the page at the middle of the view', () => {
    const { pageId, place } = setup()
    expect(place([])).toEqual({ parentId: pageId, index: undefined, x: 40, y: 40 })
  })

  test('the selected frame takes them, in its middle when it is scrolled away', () => {
    const { pageId, add, place } = setup()
    const seen = add('FRAME', pageId)
    const away = add('FRAME', pageId, { x: 900, width: 60 })
    expect(place([seen.id])).toEqual({ parentId: seen.id, index: undefined, x: 40, y: 40 })
    expect(place([away.id])).toEqual({ parentId: away.id, index: undefined, x: 20, y: 40 })
  })

  test('a selected layer gets them directly above it in its parent', () => {
    const { pageId, add, place } = setup()
    const row = add('FRAME', pageId, { layoutMode: 'HORIZONTAL' })
    const first = add('RECTANGLE', row.id)
    const last = add('RECTANGLE', row.id)
    expect(place([first.id])).toMatchObject({ parentId: row.id, index: 1 })
    expect(place([last.id])).toMatchObject({ parentId: row.id, index: undefined })
  })

  test('a frame selected inside the container being edited takes them, not the container', () => {
    const { state, pageId, add, place } = setup()
    const card = add('FRAME', pageId)
    const row = add('FRAME', card.id)
    state.enteredContainerId = card.id
    expect(place([row.id])).toMatchObject({ parentId: row.id })
    expect(place([])).toMatchObject({ parentId: card.id })
  })

  test('a locked or hidden frame, or one inside such a frame, leaves them beside it', () => {
    for (const closed of [{ locked: true }, { visible: false }]) {
      const { pageId, add, place } = setup()
      const outer = add('FRAME', pageId)
      const frame = add('FRAME', outer.id, closed)
      const inner = add('FRAME', frame.id)
      add('RECTANGLE', outer.id)
      expect(place([frame.id])).toMatchObject({ parentId: outer.id, index: 1 })
      expect(place([inner.id])).toMatchObject({ parentId: outer.id, index: 1 })
    }
  })

  test('an instance and its layers leave them beside the instance', () => {
    const { graph, pageId, add, place } = setup()
    const component = add('COMPONENT', pageId)
    add('FRAME', component.id)
    const instance = expectDefined(graph.createInstance(component.id, pageId))
    add('RECTANGLE', pageId)
    const layer = expectDefined(graph.getChildren(instance.id).at(0))
    expect(place([instance.id])).toMatchObject({ parentId: pageId, index: 2 })
    expect(place([layer.id])).toMatchObject({ parentId: pageId, index: 2 })
  })

  test('component sets and boolean groups take none, and a component never itself', () => {
    const { pageId, add, place } = setup()
    const set = add('COMPONENT_SET', pageId)
    const variant = add('COMPONENT', set.id)
    const union = add('BOOLEAN_OPERATION', pageId)
    const operand = add('RECTANGLE', union.id)
    expect(place([set.id])).toMatchObject({ parentId: pageId, index: 1 })
    expect(place([operand.id])).toMatchObject({ parentId: pageId })
    expect(place([variant.id])).toMatchObject({ parentId: variant.id })
    expect(place([variant.id], [variant.id])).toMatchObject({ parentId: pageId, index: 1 })
  })
})
