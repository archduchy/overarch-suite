import * as v from 'valibot'

import type { SceneNode } from '@open-pencil/scene-graph'

import type { Editor } from '#core/editor/create'
import { nodeIdInputSchema } from '#core/tools/schema'

import { defineEditorTool } from './define'
import { layerOf, named, needed } from './layers'
import { nameSchema } from './schema'

function setOf(editor: Editor, id: string): SceneNode {
  const node = layerOf(editor, id)
  const parent = node.parentId ? editor.graph.getNode(node.parentId) : undefined
  const set = parent?.type === 'COMPONENT_SET' ? parent : node
  if (set.type !== 'COMPONENT_SET')
    throw new Error(`${node.name} (${id}) is not a component set; combine_as_variants makes one`)
  return set
}

function variantProperties(editor: Editor, set: SceneNode) {
  return editor
    .getComponentSetPropertyDefs(set.id)
    .filter((definition) => definition.type === 'VARIANT')
}

export const editVariants = defineEditorTool({
  name: 'edit_variants',
  description:
    'Work with a component set’s variants: add, rename, order, or delete a variant property and ' +
    'its values; add, duplicate, or delete a variant; or set which value a variant stands for. ' +
    'A duplicate takes the property and value you pass, or else the first property’s next free ' +
    'value, such as Variant2. list reads the properties, values, and variants.',
  input: v.strictObject({
    set: v.pipe(nodeIdInputSchema, v.description('Component set ID, or one of its variants')),
    action: v.picklist([
      'list',
      'add_property',
      'rename_property',
      'delete_property',
      'order_properties',
      'add_value',
      'rename_value',
      'delete_value',
      'order_values',
      'add_variant',
      'duplicate_variant',
      'delete_variant',
      'set_variant_value'
    ]),
    property: v.optional(v.pipe(v.string(), v.description('Property name or ID'))),
    value: v.optional(v.pipe(nameSchema, v.description('The value it is about'))),
    name: v.optional(v.pipe(nameSchema, v.description('New name of a property or value'))),
    replacement: v.optional(
      v.pipe(nameSchema, v.description('For delete_value: the value its variants take instead'))
    ),
    variant: v.optional(v.pipe(v.string(), v.description('Variant component ID'))),
    order: v.optional(
      v.pipe(v.array(v.string()), v.description('All property names, or all values, in order'))
    )
  }),
  run(editor, args) {
    const { action } = args
    const set = setOf(editor, args.set)
    const property = () =>
      named(variantProperties(editor, set), needed(args.property, 'property', action), 'properties')
    const value = () => needed(args.value, 'value', action)
    const variant = () => {
      const node = layerOf(editor, needed(args.variant, 'variant', action))
      if (node.parentId !== set.id) throw new Error(`${node.name} is not a variant of ${set.name}`)
      return node.id
    }
    const check = (changed: unknown) => {
      if (!changed) throw new Error(`${action} was refused: ${set.name} does not take this change`)
    }
    const taken = 'Another variant already has this combination of values'
    const checkResult = (result: { kind: string }) => {
      if (result.kind === 'conflict') throw new Error(taken)
      check(result.kind === 'changed' || result.kind === 'unchanged')
    }
    // The editor's own Duplicate keeps the values, for the person to change in the panel, which
    // warns until they do. A call gives the copy its own, so no two variants stand for the same.
    const duplicate = () => {
      const source = variant()
      if (variantProperties(editor, set).length === 0)
        throw new Error(`${set.name} has no variant property to tell a copy by; add_property first`)
      const chosen = args.property !== undefined || args.value !== undefined
      const copy = chosen ? editor.duplicateVariant(source) : editor.addVariant(source)
      if (copy === undefined) throw new Error(`${set.name} does not take a copy of this variant`)
      if (chosen) {
        const result = editor.setVariantPropertyValue(copy, property().id, value())
        if (result.kind === 'unchanged') throw new Error(taken)
        checkResult(result)
      }
      return copy
    }
    let made: string | undefined
    switch (action) {
      case 'list':
        break
      case 'add_property':
        check(
          editor.addPropertyDefinition(
            set.id,
            needed(args.name, 'name', action),
            'VARIANT',
            args.value
          )
        )
        break
      case 'rename_property':
        check(
          editor.renamePropertyDefinition(set.id, property().id, needed(args.name, 'name', action))
        )
        break
      case 'delete_property':
        check(editor.removePropertyDefinition(set.id, property().id))
        break
      case 'order_properties': {
        const all = editor.getComponentSetPropertyDefs(set.id)
        const order = needed(args.order, 'order', action).map(
          (ref) => named(all, ref, 'properties').id
        )
        const rest = all.map(({ id }) => id).filter((id) => !order.includes(id))
        check(editor.reorderPropertyDefinitions(set.id, [...order, ...rest]))
        break
      }
      case 'add_value':
        check(editor.addVariantValue(set.id, property().id, value()))
        break
      case 'rename_value':
        check(
          editor.renameVariantValue(
            set.id,
            property().id,
            value(),
            needed(args.name, 'name', action)
          )
        )
        break
      case 'delete_value':
        checkResult(editor.removeVariantValue(set.id, property().id, value(), args.replacement))
        break
      case 'order_values':
        check(
          editor.reorderVariantValues(set.id, property().id, needed(args.order, 'order', action))
        )
        break
      case 'add_variant':
        made = editor.addVariant(args.variant === undefined ? set.id : variant())
        check(made)
        break
      case 'duplicate_variant':
        made = duplicate()
        break
      case 'delete_variant':
        check(editor.removeVariant(variant()))
        break
      case 'set_variant_value':
        checkResult(editor.setVariantPropertyValue(variant(), property().id, value()))
        break
    }
    const live = editor.graph.getNode(set.id)
    if (!live) return { deleted: set.id }
    return {
      id: made ?? set.id,
      set: set.id,
      properties: variantProperties(editor, live).map((definition) => ({
        id: definition.id,
        name: definition.name,
        values: editor.getVariantOptions(set.id, definition.id)
      })),
      variants: live.childIds.map((id) => ({ id, name: layerOf(editor, id).name }))
    }
  }
})
