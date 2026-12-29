import { omitBy } from 'es-toolkit/object'
import { isUndefined } from 'es-toolkit/predicate'
import * as v from 'valibot'

import type { ComponentPropertyDefinition, SceneNode } from '@open-pencil/scene-graph'

import type { Editor } from '#core/editor/create'
import { nodeIdInputSchema } from '#core/tools/schema'

import { defineEditorTool } from './define'
import { layerOf, named, needed } from './layers'
import { nameSchema } from './schema'

const FIELDS = { text: 'TEXT', visible: 'VISIBLE', instance: 'INSTANCE_SWAP' } as const

/** The component, or the set it is a variant of, which holds the properties of both. */
function ownerOf(editor: Editor, id: string): SceneNode {
  const node = layerOf(editor, id)
  if (node.type !== 'COMPONENT' && node.type !== 'COMPONENT_SET')
    throw new Error(`${node.name} (${id}) is not a component or component set`)
  const parent = node.parentId ? editor.graph.getNode(node.parentId) : undefined
  return parent?.type === 'COMPONENT_SET' ? parent : node
}

function listed(editor: Editor, owner: SceneNode) {
  return layerOf(editor, owner.id).componentPropertyDefinitions.map((property) => ({
    id: property.id,
    name: property.name,
    type: property.type,
    default: property.defaultValue,
    layers: editor
      .getComponentPropertyBindings(owner.id, property.id)
      .map(({ nodeId, name, field }) => ({ id: nodeId, name, field }))
  }))
}

const slotInputs = {
  description: v.optional(v.string()),
  preferred: v.optional(
    v.pipe(v.array(v.string()), v.description('Component IDs offered first for the slot'))
  ),
  min_children: v.optional(v.pipe(v.number(), v.integer(), v.minValue(0))),
  max_children: v.optional(v.pipe(v.number(), v.integer(), v.minValue(0))),
  only_preferred: v.optional(v.boolean()),
  shown_empty: v.optional(v.boolean()),
  stretch_content: v.optional(v.boolean())
}

type SlotInputs = v.InferOutput<v.StrictObjectSchema<typeof slotInputs, undefined>>

/** Only what the call sets, so the rest of the slot's settings stay as they are. */
function slotPatch(slot: SlotInputs) {
  const settings = {
    minChildren: slot.min_children,
    maxChildren: slot.max_children,
    allowPreferredValuesOnly: slot.only_preferred,
    displayEmptyByDefault: slot.shown_empty,
    stretchChildOnInsert: slot.stretch_content
  }
  const given = omitBy(settings, isUndefined)
  const { description, preferred: preferredValues } = slot
  return omitBy({ description, preferredValues, slotSettings: given }, isUndefined)
}

export const editComponentProperty = defineEditorTool({
  name: 'edit_component_property',
  description:
    'Work with the text, boolean, instance swap, and slot properties of a component or ' +
    'component set. create makes one, from a layer’s text, visibility, or nested component when ' +
    'layer and field are given; bind makes a layer follow an existing one, unbind frees it; ' +
    'rename, set_default, move, and delete change one; expose_instance and hide_instance show ' +
    'or hide a nested instance’s own properties on the outer instance; edit_slot changes a ' +
    'slot’s limits; list reads them. Variant properties are edit_variants’.',
  input: v.strictObject({
    component: v.pipe(nodeIdInputSchema, v.description('Component or component set ID')),
    action: v.picklist([
      'list',
      'create',
      'bind',
      'unbind',
      'rename',
      'set_default',
      'move',
      'delete',
      'expose_instance',
      'hide_instance',
      'edit_slot'
    ]),
    property: v.optional(v.pipe(v.string(), v.description('Property ID or name'))),
    name: v.optional(v.pipe(nameSchema, v.description('New name'))),
    type: v.optional(
      v.pipe(
        v.picklist(['TEXT', 'BOOLEAN', 'INSTANCE_SWAP']),
        v.description('For create without a layer')
      )
    ),
    default: v.optional(
      v.pipe(
        v.union([v.string(), v.boolean()]),
        v.description('Text, true or false, or a component ID')
      )
    ),
    layer: v.optional(v.pipe(v.string(), v.description('ID of a layer inside the component'))),
    field: v.optional(
      v.pipe(
        v.picklist(['text', 'visible', 'instance']),
        v.description('What of the layer the property sets')
      )
    ),
    index: v.optional(v.pipe(v.number(), v.integer(), v.minValue(0))),
    ...slotInputs
  }),
  run(editor, args) {
    const { action } = args
    const owner = ownerOf(editor, args.component)
    const property = () =>
      named(
        owner.componentPropertyDefinitions,
        needed(args.property, 'property', action),
        'properties'
      )
    const check = (changed: unknown) => {
      if (!changed)
        throw new Error(`${action} was refused: ${owner.name} does not take this change`)
    }
    switch (action) {
      case 'list':
        break
      case 'create':
        check(create(editor, owner, args))
        break
      case 'bind':
      case 'unbind': {
        const field = FIELDS[needed(args.field, 'field', action)]
        const layer = needed(args.layer, 'layer', action)
        check(editor.bindComponentProperty(layer, field, action === 'bind' ? property().id : null))
        break
      }
      case 'rename':
        check(
          editor.renameComponentProperty(owner.id, property().id, needed(args.name, 'name', action))
        )
        break
      case 'set_default': {
        const value = needed(args.default, 'default', action)
        check(setDefault(editor, owner, property(), String(value)))
        break
      }
      case 'move':
        check(
          editor.moveComponentProperty(owner.id, property().id, needed(args.index, 'index', action))
        )
        break
      case 'delete':
        remove(editor, owner, property())
        break
      case 'expose_instance':
      case 'hide_instance':
        check(
          editor.setInstanceExposed(
            needed(args.layer, 'layer', action),
            action === 'expose_instance'
          )
        )
        break
      case 'edit_slot': {
        const slot = property()
        if (slot.type !== 'SLOT') throw new Error(`${slot.name} is not a slot`)
        const renamed = args.name === undefined ? {} : { name: args.name }
        editor.updateSlot(owner.id, slot.id, { ...slotPatch(args), ...renamed })
        break
      }
    }
    return { id: owner.id, name: owner.name, properties: listed(editor, owner) }
  }
})

function setDefault(
  editor: Editor,
  owner: SceneNode,
  property: ComponentPropertyDefinition,
  value: string
): boolean {
  if (property.defaultValue === value) return true
  return editor.setComponentPropertyDefault(owner.id, property.id, value)
}

function remove(editor: Editor, owner: SceneNode, property: ComponentPropertyDefinition): void {
  if (property.type === 'VARIANT')
    throw new Error(`${property.name} is a variant property; delete it with edit_variants`)
  if (property.type === 'SLOT') editor.removeSlot(owner.id, property.id)
  else if (!editor.deleteComponentProperty(owner.id, property.id))
    throw new Error(`${property.name} cannot be deleted here`)
}

function create(
  editor: Editor,
  owner: SceneNode,
  args: {
    name?: string
    type?: 'TEXT' | 'BOOLEAN' | 'INSTANCE_SWAP'
    default?: string | boolean
    layer?: string
    field?: keyof typeof FIELDS
  }
): string | null {
  const name = needed(args.name, 'name', 'create')
  if (args.layer !== undefined) {
    const field = needed(args.field, 'field for the layer', 'create')
    return editor.exposeComponentProperty(args.layer, FIELDS[field], name)
  }
  const type = needed(args.type, 'type, or a layer and field', 'create')
  const usual = { TEXT: 'Text', BOOLEAN: 'true', INSTANCE_SWAP: undefined }[type]
  const value = needed(args.default?.toString() ?? usual, 'default', 'create')
  return editor.createComponentProperty(owner.id, name, type, value)
}
