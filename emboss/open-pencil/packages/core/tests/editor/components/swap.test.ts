import { describe, expect, test } from 'bun:test'

import { createEditor } from '@open-pencil/core'

function setup() {
  const editor = createEditor()
  const page = editor.state.currentPageId
  const component = (name: string) => {
    const node = editor.graph.createNode('COMPONENT', page, { name, width: 40, height: 20 })
    editor.graph.createNode('RECTANGLE', node.id, { name: 'Box', width: 10, height: 10 })
    return node
  }
  const first = component('First')
  const second = component('Second')
  const instance = () => {
    const node = editor.graph.createInstance(first.id, page)
    if (!node) throw new Error('Expected an instance')
    return node.id
  }
  const componentOf = (id: string) => editor.graph.getNode(id)?.componentId
  return { editor, first, second, instance, componentOf }
}

describe('swapping instances', () => {
  test('swaps several as one undo step and keeps overrides', () => {
    const { editor, first, second, instance, componentOf } = setup()
    const a = instance()
    const b = instance()
    editor.updateNodeWithUndo(a, { opacity: 0.5 }, 'Change opacity')

    expect(editor.swapInstances([a, b], second.id)).toEqual([a, b])
    expect([componentOf(a), componentOf(b)]).toEqual([second.id, second.id])
    expect(editor.graph.getNode(a)?.opacity).toBe(0.5)

    editor.undoAction()
    expect([componentOf(a), componentOf(b)]).toEqual([first.id, first.id])
  })

  test('leaves locked instances as they are', () => {
    const { editor, first, second, instance, componentOf } = setup()
    const id = instance()
    editor.graph.updateNode(id, { locked: true })
    expect(editor.swapInstances([id], second.id)).toEqual([])
    expect(componentOf(id)).toBe(first.id)
  })
})
