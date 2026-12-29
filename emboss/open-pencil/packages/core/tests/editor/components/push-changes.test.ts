import { describe, expect, test } from 'bun:test'

import { createEditor } from '@open-pencil/core'
import type { SceneNode } from '@open-pencil/scene-graph'

function setup() {
  const editor = createEditor()
  const { graph } = editor
  const page = graph.getPages()[0].id
  const instanceOf = (component: SceneNode, parentId = page) => {
    const instance = graph.createInstance(component.id, parentId)
    if (!instance) throw new Error('instance not created')
    return instance
  }
  const child = (parent: SceneNode, name: string) => {
    const layer = graph.getChildren(parent.id).find((node) => node.name === name)
    if (!layer) throw new Error(`no layer ${name}`)
    return layer
  }
  return { editor, graph, page, instanceOf, child }
}

const solid = (r: number): SceneNode['fills'] => [
  { type: 'SOLID', color: { r, g: 0, b: 0, a: 1 }, opacity: 1, visible: true }
]

describe('push changes to main component', () => {
  test('moves overrides into the component, keeping what other instances change', () => {
    const { editor, graph, page, instanceOf, child } = setup()
    const button = graph.createNode('COMPONENT', page, { name: 'Button', width: 100, height: 40 })
    graph.createNode('RECTANGLE', button.id, { name: 'Box', fills: solid(0.1), opacity: 1 })
    graph.createNode('TEXT', button.id, { name: 'Label', text: 'Save' })
    const pushed = instanceOf(button)
    const following = instanceOf(button)
    const changed = instanceOf(button)
    editor.updateNodeWithUndo(child(changed, 'Label').id, { text: 'Keep' })

    editor.select([pushed.id])
    expect(editor.canPushInstanceChanges()).toBe(false)
    editor.updateNodeWithUndo(child(pushed, 'Label').id, { text: 'Send' })
    editor.updateNodeWithUndo(child(pushed, 'Box').id, { fills: solid(0.9) })
    editor.updateNodeWithUndo(pushed.id, { opacity: 0.5, cornerRadius: 8 })
    expect(editor.canPushInstanceChanges()).toBe(true)

    editor.pushInstanceChanges()
    expect(child(button, 'Label').text).toBe('Send')
    expect(child(button, 'Box').fills).toEqual(solid(0.9))
    expect(button.opacity).toBe(0.5)
    expect(button.cornerRadius).toBe(8)
    expect(child(following, 'Label').text).toBe('Send')
    expect(following.opacity).toBe(0.5)
    expect(child(changed, 'Label').text).toBe('Keep')
    expect(child(changed, 'Box').fills).toEqual(solid(0.9))
    expect(child(pushed, 'Label').text).toBe('Send')
    expect(pushed.instanceOverrides.self.size).toBe(0)
    expect(pushed.instanceOverrides.layers.size).toBe(0)
    expect(editor.canPushInstanceChanges()).toBe(false)
    expect(editor.canResetInstanceChanges()).toBe(false)
    expect([...editor.state.selectedIds]).toEqual([pushed.id])

    editor.undoAction()
    expect(child(button, 'Label').text).toBe('Save')
    expect(child(following, 'Label').text).toBe('Save')
    expect(child(pushed, 'Label').text).toBe('Send')
    expect(button.opacity).toBe(1)
    expect(editor.canPushInstanceChanges()).toBe(true)
    editor.redoAction()
    expect(child(button, 'Label').text).toBe('Send')
    expect(child(following, 'Label').text).toBe('Send')
    expect(editor.canPushInstanceChanges()).toBe(false)
  })

  test('changes only the variant the instance shows', () => {
    const { editor, graph, page, instanceOf, child } = setup()
    const set = graph.createNode('COMPONENT_SET', page, { name: 'Button' })
    const variants = ['Default', 'Hover'].map((state) => {
      const variant = graph.createNode('COMPONENT', set.id, {
        name: `State=${state}`,
        componentPropertyValues: { State: state }
      })
      graph.createNode('RECTANGLE', variant.id, { name: 'Box', opacity: 1 })
      return variant
    })
    const instance = instanceOf(variants[1])
    editor.updateNodeWithUndo(child(instance, 'Box').id, { opacity: 0.3 })
    editor.select([instance.id])
    editor.pushInstanceChanges()
    expect(child(variants[1], 'Box').opacity).toBe(0.3)
    expect(child(variants[0], 'Box').opacity).toBe(1)
  })

  test('pushes a changed layer and a swap inside a nested instance as the component’s overrides', () => {
    const { editor, graph, page, instanceOf, child } = setup()
    const icon = graph.createNode('COMPONENT', page, { name: 'Icon' })
    graph.createNode('RECTANGLE', icon.id, { name: 'Glyph', opacity: 1 })
    const star = graph.createNode('COMPONENT', page, { name: 'Star' })
    graph.createNode('RECTANGLE', star.id, { name: 'Point', opacity: 1 })
    const card = graph.createNode('COMPONENT', page, { name: 'Card' })
    const first = instanceOf(icon, card.id)
    const second = instanceOf(icon, card.id)
    graph.updateNode(first.id, { name: 'First' })
    graph.updateNode(second.id, { name: 'Second' })
    const pushed = instanceOf(card)
    const other = instanceOf(card)

    editor.updateNodeWithUndo(child(child(pushed, 'First'), 'Glyph').id, { opacity: 0.4 })
    editor.swapInstances([child(pushed, 'Second').id], star.id)
    editor.updateNodeWithUndo(child(graph.getChildren(pushed.id)[1], 'Point').id, { opacity: 0.6 })
    editor.select([pushed.id])
    editor.pushInstanceChanges()

    expect(child(first, 'Glyph').opacity).toBe(0.4)
    expect(first.instanceOverrides.layers.size).toBe(1)
    expect(second.componentId).toBe(star.id)
    expect(child(second, 'Point').opacity).toBe(0.6)
    expect(graph.getChildren(icon.id)[0].opacity).toBe(1)
    expect(graph.getChildren(star.id)[0].opacity).toBe(1)
    const [otherFirst, otherSecond] = graph.getChildren(other.id)
    expect(child(otherFirst, 'Glyph').opacity).toBe(0.4)
    expect(child(otherSecond, 'Point').opacity).toBe(0.6)
    expect(pushed.instanceOverrides.layers.size).toBe(0)
    const [, pushedSecond] = graph.getChildren(pushed.id)
    expect(child(pushedSecond, 'Point').opacity).toBe(0.6)

    editor.undoAction()
    expect(second.componentId).toBe(icon.id)
    expect(child(child(other, 'First'), 'Glyph').opacity).toBe(1)
    expect(child(graph.getChildren(pushed.id)[1], 'Point').opacity).toBe(0.6)
  })

  test('gives the component the instance’s size, placing its layers by their constraints', () => {
    const { editor, graph, page, instanceOf, child } = setup()
    const bar = graph.createNode('COMPONENT', page, { name: 'Bar', width: 100, height: 20 })
    graph.createNode('RECTANGLE', bar.id, {
      name: 'Fill',
      width: 100,
      height: 20,
      horizontalConstraint: 'STRETCH'
    })
    const instance = instanceOf(bar)
    const other = instanceOf(bar)
    editor.updateNodeWithUndo(instance.id, { width: 200 })
    editor.select([instance.id])
    editor.pushInstanceChanges()
    expect(bar.width).toBe(200)
    expect(child(bar, 'Fill').width).toBe(200)
    expect(other.width).toBe(200)
    expect(child(other, 'Fill').width).toBe(200)
  })

  test('is off for locked instances, several instances, names, and library components', () => {
    const { editor, graph, page, instanceOf, child } = setup()
    const button = graph.createNode('COMPONENT', page, { name: 'Button' })
    graph.createNode('RECTANGLE', button.id, { name: 'Box', opacity: 1 })
    const instance = instanceOf(button)
    const other = instanceOf(button)
    editor.updateNodeWithUndo(instance.id, { name: 'Renamed' })
    editor.select([instance.id])
    expect(editor.canPushInstanceChanges()).toBe(false)
    editor.updateNodeWithUndo(child(instance, 'Box').id, { opacity: 0.2 })
    expect(editor.canPushInstanceChanges()).toBe(true)
    editor.updateNodeWithUndo(instance.id, { locked: true })
    expect(editor.canPushInstanceChanges()).toBe(false)
    editor.updateNodeWithUndo(instance.id, { locked: false })
    editor.select([instance.id, other.id])
    expect(editor.canPushInstanceChanges()).toBe(false)
    editor.select([instance.id])
    graph.updateNode(button.id, {
      librarySource: {
        ...button.librarySource,
        readOnly: true,
        identity: { libraryId: 'lib', assetKey: 'button' }
      } as SceneNode['librarySource']
    })
    expect(editor.canPushInstanceChanges()).toBe(false)
  })
})
