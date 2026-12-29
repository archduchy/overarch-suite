import { describe, expect, test } from 'bun:test'

import { createEditor } from '@open-pencil/core'

function setup() {
  const editor = createEditor()
  const { graph } = editor
  const page = graph.getPages()[0].id
  const component = graph.createNode('COMPONENT', page, { name: 'Button', opacity: 1 })
  graph.createNode('RECTANGLE', component.id, { name: 'Box', opacity: 1, cornerRadius: 0 })
  graph.createNode('TEXT', component.id, { name: 'Label', text: 'Save', fontSize: 12 })
  const instance = graph.createInstance(component.id, page)
  if (!instance) throw new Error('instance not created')
  const layers = () => graph.getChildren(instance.id)
  return { editor, graph, component, instance, layers }
}

describe('reset one property of an instance', () => {
  test('lists changed properties and resets one, keeping the others', () => {
    const { editor, instance, layers } = setup()
    editor.select([instance.id])
    expect(editor.getInstanceChangeKinds()).toEqual([])
    const [box, label] = layers()
    editor.updateNodeWithUndo(box.id, { opacity: 0.5, cornerRadius: 6 })
    editor.updateNodeWithUndo(label.id, { text: 'Send', fontSize: 20 })
    expect(editor.getInstanceChangeKinds()).toEqual([
      'text',
      'textStyle',
      'opacity',
      'cornerRadius'
    ])

    editor.resetInstanceChange('text')
    expect(layers()[1]).toMatchObject({ text: 'Save', fontSize: 20 })
    expect(layers()[0]).toMatchObject({ opacity: 0.5, cornerRadius: 6 })
    expect(editor.getInstanceChangeKinds()).toEqual(['textStyle', 'opacity', 'cornerRadius'])
    editor.undoAction()
    expect(layers()[1].text).toBe('Send')
  })

  test('resets a selected layer inside the instance and leaves its siblings', () => {
    const { editor, instance, layers } = setup()
    const [box, label] = layers()
    editor.updateNodeWithUndo(box.id, { opacity: 0.5 })
    editor.updateNodeWithUndo(label.id, { opacity: 0.4 })
    editor.select([box.id])
    expect(editor.getInstanceChangeKinds()).toEqual(['opacity'])
    editor.resetInstanceChange('opacity')
    expect(layers().map((layer) => layer.opacity)).toEqual([1, 0.4])

    editor.updateNodeWithUndo(instance.id, { locked: true })
    editor.select([label.id])
    expect(editor.getInstanceChangeKinds()).toEqual([])
  })

  test('puts back one binding and keeps the claim on another', () => {
    const { editor, graph, component, instance, layers } = setup()
    const collection = graph.createCollection('Sizes')
    const variable = (name: string, value: number) =>
      graph.createVariable(name, 'FLOAT', collection.id, value)
    const half = variable('half', 0.5)
    const six = variable('six', 6)
    const [box] = layers()
    editor.bindVariable(box.id, 'opacity', half.id)
    editor.bindVariable(box.id, 'cornerRadius', six.id)
    editor.select([instance.id])
    expect(editor.getInstanceChangeKinds()).toEqual(['opacity', 'cornerRadius'])
    editor.resetInstanceChange('opacity')
    expect(layers()[0].boundVariables).toEqual({ cornerRadius: six.id })
    editor.resetInstanceChange('cornerRadius')
    expect(layers()[0].boundVariables).toEqual({})
    expect(instance.instanceOverrides.layers.size).toBe(0)
    expect(component.childIds.length).toBe(2)
  })

  test('puts a swapped instance back', () => {
    const editor = createEditor()
    const { graph } = editor
    const page = graph.getPages()[0].id
    const [icon, star, card] = ['Icon', 'Star', 'Card'].map((name) =>
      graph.createNode('COMPONENT', page, { name })
    )
    graph.createInstance(icon.id, card.id)
    const instance = graph.createInstance(card.id, page)
    if (!instance) throw new Error('instance not created')
    const nested = () => graph.getChildren(instance.id)[0]
    editor.swapInstances([nested().id], star.id)
    editor.select([instance.id])
    expect(editor.getInstanceChangeKinds()).toContain('component')
    editor.resetInstanceChange('component')
    expect(nested().componentId).toBe(icon.id)
  })
})
