import { describe, expect, test } from 'bun:test'

import { createEditor } from '@open-pencil/core'

describe('reset all changes', () => {
  test('restores changed instance layers in one undo step, skipping locked instances', () => {
    const editor = createEditor()
    const { graph } = editor
    const page = graph.getPages()[0].id
    const component = graph.createNode('COMPONENT', page, { name: 'Button' })
    graph.createNode('RECTANGLE', component.id, { name: 'Box', opacity: 1 })
    const instance = graph.createInstance(component.id, page)
    if (!instance) throw new Error('instance not created')
    const [layer] = graph.getChildren(instance.id)

    editor.select([instance.id])
    expect(editor.canResetInstanceChanges()).toBe(false)
    editor.updateNodeWithUndo(layer.id, { opacity: 0.5 }, 'Set opacity')
    const opacity = () => graph.getChildren(instance.id)[0].opacity
    expect(editor.canResetInstanceChanges()).toBe(true)

    editor.updateNodeWithUndo(instance.id, { locked: true }, 'Lock')
    expect(editor.canResetInstanceChanges()).toBe(false)
    editor.updateNodeWithUndo(instance.id, { locked: false }, 'Unlock')

    editor.resetInstanceChanges()
    expect(opacity()).toBe(1)
    expect(editor.canResetInstanceChanges()).toBe(false)
    editor.undoAction()
    expect(opacity()).toBe(0.5)
  })
})
