import { describe, expect, test } from 'bun:test'

import { callEditorTool, callUndoable, expectRefused } from '#core-tests/helpers/editor-tools'

import { createEditor } from '@open-pencil/core'
import { expectDefined } from '@open-pencil/test-support/assert'

interface Listed {
  id: string
  name: string
  type?: string
  default?: string
}

/** A button component with a label, and one instance of it. */
function setUp() {
  const editor = createEditor()
  const { graph } = editor
  const page = editor.state.currentPageId
  const button = graph.createNode('COMPONENT', page, { name: 'Button', width: 100, height: 40 })
  const label = graph.createNode('TEXT', button.id, { name: 'Label', text: 'Buy' })
  const instance = expectDefined(graph.createInstance(button.id, page, { x: 200 }))
  const live = (id: string) => expectDefined(graph.getNode(id), id)
  const labelOf = (id: string) => live(live(id).childIds[0])
  return { editor, page, button: button.id, label: label.id, instance: instance.id, live, labelOf }
}

describe('edit_component_property and edit_instance', () => {
  test('a slot’s limits change one at a time, and the others stay', async () => {
    const { editor, button, live } = setUp()
    const frame = editor.graph.createNode('FRAME', button, { name: 'Content' })
    editor.convertToSlot(frame.id)
    const slot = () =>
      expectDefined(live(button).componentPropertyDefinitions.find(({ type }) => type === 'SLOT'))
    const edit = (args: Record<string, unknown>) =>
      callUndoable(editor, 'edit_component_property', {
        component: button,
        action: 'edit_slot',
        property: slot().name,
        ...args
      })
    await edit({ max_children: 3 })
    await edit({ min_children: 1, name: 'Body', description: 'What the card holds' })
    expect(slot()).toMatchObject({
      name: 'Body',
      description: 'What the card holds',
      slotSettings: { minChildren: 1, maxChildren: 3 }
    })
  })

  test('a text property made from a layer is set on the instance by name', async () => {
    const { editor, button, label, instance, labelOf } = setUp()
    const made = await callUndoable(editor, 'edit_component_property', {
      component: button,
      action: 'create',
      name: 'Label',
      layer: label,
      field: 'text'
    })
    expect(made.properties).toMatchObject([
      { name: 'Label', type: 'TEXT', default: 'Buy', layers: [{ id: label, field: 'TEXT' }] }
    ])
    await callUndoable(editor, 'edit_instance', { ids: [instance], properties: { Label: 'Sell' } })
    expect(labelOf(instance).text).toBe('Sell')
    await expectRefused(
      editor,
      'edit_instance',
      { ids: [instance], properties: { Labl: 'x' } },
      /there are: "Label"/
    )
    await expectRefused(editor, 'edit_instance', { ids: [button] }, /is not an instance/)

    await callUndoable(editor, 'edit_component_property', {
      component: button,
      action: 'rename',
      property: 'Label',
      name: 'Caption'
    })
    await callUndoable(editor, 'edit_component_property', {
      component: button,
      action: 'set_default',
      property: 'Caption',
      default: 'Order'
    })
    const extra = await callUndoable(editor, 'edit_component_property', {
      component: button,
      action: 'create',
      name: 'Shown',
      type: 'BOOLEAN'
    })
    expect((extra.properties as Listed[]).map(({ name }) => name)).toEqual(['Caption', 'Shown'])
    await callUndoable(editor, 'edit_component_property', {
      component: button,
      action: 'bind',
      property: 'Shown',
      layer: label,
      field: 'visible'
    })
    await callUndoable(editor, 'edit_component_property', {
      component: button,
      action: 'move',
      property: 'Shown',
      index: 0
    })
    await callUndoable(editor, 'edit_instance', { ids: [instance], properties: { Shown: false } })
    expect(labelOf(instance).visible).toBe(false)
    await expectRefused(
      editor,
      'edit_instance',
      { ids: [instance], properties: { Shown: 'maybe' } },
      /true or false/
    )
    await callUndoable(editor, 'edit_component_property', {
      component: button,
      action: 'unbind',
      layer: label,
      field: 'visible'
    })
    const left = await callUndoable(editor, 'edit_component_property', {
      component: button,
      action: 'delete',
      property: 'Shown'
    })
    expect((left.properties as Listed[]).map(({ name }) => name)).toEqual(['Caption'])
  })

  test('changes on an instance are read, reset, and pushed', async () => {
    const { editor, button, instance, labelOf, live, label } = setUp()
    const change = () => {
      editor.recordEdit({ label: 'Edit', selection: 'keep' }, () =>
        editor.updateNode(labelOf(instance).id, { text: 'Changed' })
      )
    }
    change()
    const [read] = (await callEditorTool(editor, 'edit_instance', { ids: [instance] })).results as {
      changes: string[]
    }[]
    expect(read.changes.length).toBeGreaterThan(0)
    await callUndoable(editor, 'edit_instance', { ids: [instance], action: 'reset' })
    expect(labelOf(instance).text).toBe('Buy')
    change()
    await callUndoable(editor, 'edit_instance', { ids: [instance], action: 'push' })
    expect(live(label).text).toBe('Changed')
    await expectRefused(
      editor,
      'edit_instance',
      { ids: [instance], action: 'push' },
      /nothing to push/
    )
    expect(live(button).type).toBe('COMPONENT')
  })

  test('an instance is swapped, then detached', async () => {
    const { editor, page, instance, live } = setUp()
    const chip = editor.graph.createNode('COMPONENT', page, { name: 'Chip', width: 30, height: 20 })
    await callUndoable(editor, 'edit_instance', { ids: [instance], swap_to: chip.id })
    expect(live(instance).componentId).toBe(chip.id)
    const { results } = await callUndoable(editor, 'edit_instance', {
      ids: [instance],
      action: 'detach'
    })
    const [{ id }] = results as Listed[]
    expect(live(id).type).toBe('FRAME')
  })
})

describe('edit_variants', () => {
  test('properties, values, and variants are added, renamed, and deleted', async () => {
    const editor = createEditor()
    const page = editor.state.currentPageId
    const parts = ['Small', 'Large'].map((size, index) =>
      editor.graph.createNode('COMPONENT', page, {
        name: `Button/${size}`,
        x: index * 120,
        width: 100,
        height: 40
      })
    )
    editor.select(parts.map(({ id }) => id))
    editor.createComponentSetFromComponents()
    const [set] = [...editor.state.selectedIds]
    const call = (args: Record<string, unknown>) =>
      callUndoable<{ id: string }>(editor, 'edit_variants', { set, ...args })
    interface State {
      properties: { name: string; values: string[] }[]
      variants: Listed[]
      id: string
    }
    const read = () => callEditorTool<State>(editor, 'edit_variants', { set, action: 'list' })
    const [{ name: first }] = (await read()).properties
    expect((await read()).variants).toHaveLength(2)

    await call({ action: 'rename_property', property: first, name: 'Size' })
    await call({ action: 'rename_value', property: 'Size', value: 'Large', name: 'Big' })
    await call({ action: 'add_property', name: 'State', value: 'Default' })
    expect((await read()).properties).toMatchObject([
      { name: 'Size', values: ['Small', 'Big'] },
      { name: 'State', values: ['Default'] }
    ])
    await call({ action: 'add_value', property: 'State', value: 'Hover' })
    await call({ action: 'order_values', property: 'State', order: ['Hover', 'Default'] })
    const { id } = await call({ action: 'add_variant' })
    expect((await read()).variants).toHaveLength(3)
    await call({ action: 'delete_variant', variant: id })
    await call({ action: 'order_properties', order: ['State', 'Size'] })
    await call({ action: 'delete_property', property: 'State' })
    expect((await read()).properties.map(({ name }) => name)).toEqual(['Size'])
    await expectRefused(
      editor,
      'edit_variants',
      { set, action: 'set_variant_value', variant: parts[0].id, property: 'Size', value: 'Big' },
      /already has this combination/
    )
  })

  test('a duplicated variant takes a value of its own, which can then be set', async () => {
    const editor = createEditor()
    const chip = editor.graph.createNode('COMPONENT', editor.state.currentPageId, {
      name: 'Chip',
      width: 80,
      height: 32
    })
    editor.addVariant(chip.id)
    const set = chip.parentId ?? ''
    interface Answer {
      id: string
      properties: { values: string[] }[]
      variants: Listed[]
    }
    const call = (args: Record<string, unknown>) =>
      callUndoable<Answer>(editor, 'edit_variants', { set, ...args })

    const made = await call({ action: 'duplicate_variant', variant: chip.id })
    expect(made.variants.map(({ name }) => name)).toEqual([
      'Property 1=Default',
      'Property 1=Variant2',
      'Property 1=Variant3'
    ])
    expect(made.variants.at(-1)?.id).toBe(made.id)
    expect(made.properties[0].values).toEqual(['Default', 'Variant2', 'Variant3'])
    expect(editor.getComponentSetVariantConflicts(set)).toEqual([])

    const named = await call({
      action: 'duplicate_variant',
      variant: chip.id,
      property: 'Property 1',
      value: 'Hover'
    })
    expect(named.variants.at(-1)).toMatchObject({ id: named.id, name: 'Property 1=Hover' })
    expect(named.properties[0].values).toEqual(['Default', 'Variant2', 'Variant3', 'Hover'])
    for (const value of ['Default', 'Variant2']) {
      await expectRefused(
        editor,
        'edit_variants',
        { set, action: 'duplicate_variant', variant: chip.id, property: 'Property 1', value },
        /already has this combination/
      )
    }
    await call({ action: 'delete_property', property: 'Property 1' })
    await expectRefused(
      editor,
      'edit_variants',
      { set, action: 'duplicate_variant', variant: chip.id },
      /add_property/
    )
  })
})
