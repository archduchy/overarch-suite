import * as v from 'valibot'

import type { SceneNode } from '@open-pencil/scene-graph'

import { INSTANCE_CHANGE_KINDS } from '#core/editor/components/overrides/reset'
import type { Editor } from '#core/editor/create'

import { defineEditorTool } from './define'
import { layerOf, layersOf, named, needed } from './layers'
import { layerIdsSchema } from './schema'

function instancesOf(editor: Editor, ids: readonly string[]): SceneNode[] {
  return layersOf(editor, ids).map((node) => {
    if (node.type !== 'INSTANCE') throw new Error(`${node.name} (${node.id}) is not an instance`)
    return node
  })
}

function propertiesOf(editor: Editor, id: string) {
  return editor.getInstanceComponentPropertyDefinitions(id)
}

function valuesOf(editor: Editor, id: string) {
  return Object.fromEntries(
    propertiesOf(editor, id).map((definition) => [
      definition.name,
      editor.getInstanceComponentPropertyValue(id, definition)
    ])
  )
}

const valueSchema = v.union([v.string(), v.boolean()])

export const editInstance = defineEditorTool({
  name: 'edit_instance',
  description:
    'Work with component instances: set their properties by name, such as { "Size": "Large", ' +
    '"Show icon": false, "Label": "Buy" }; swap them for another component, keeping overrides; ' +
    'reset their changes, all or some kinds; push one instance’s changes to its main component; ' +
    'or detach them into frames. With only ids it reads their properties, values, and changes.',
  input: v.strictObject({
    ids: layerIdsSchema,
    properties: v.optional(
      v.pipe(
        v.record(v.string(), valueSchema),
        v.description('Values by property name; an instance swap takes a component ID')
      )
    ),
    swap_to: v.optional(v.pipe(v.string(), v.description('Component ID'))),
    action: v.optional(v.picklist(['reset', 'push', 'detach'])),
    kinds: v.optional(
      v.pipe(
        v.array(v.picklist(INSTANCE_CHANGE_KINDS)),
        v.minLength(1),
        v.description('For reset: only these kinds of change')
      )
    )
  }),
  prepare: async (editor, { ids, properties = {} }) => {
    // A variant saved but not loaded yet, as a library's can be, is read before the switch.
    const missing = instancesOf(editor, ids).flatMap(({ id }) =>
      Object.entries(properties).flatMap(([name, value]) => {
        const property = named(propertiesOf(editor, id), name, 'properties')
        return editor.variantsToLoad(id, property.id, String(value))
      })
    )
    if (missing.length > 0 && !(await editor.loadSavedVariants(missing)))
      throw new Error('The variant could not be loaded')
  },
  run(editor, { ids, properties, swap_to, action, kinds }) {
    const nodes = instancesOf(editor, ids)
    if (swap_to !== undefined) {
      const component = layerOf(editor, swap_to)
      if (component.type !== 'COMPONENT')
        throw new Error(`${component.name} is a ${component.type}; swap_to takes a component`)
      const others = nodes.filter((node) => node.componentId !== swap_to)
      const swapped = editor.swapInstances(
        others.map((node) => node.id),
        swap_to
      )
      if (swapped.length < others.length)
        throw new Error('An instance is locked, or this component cannot go where it is')
    }
    for (const [name, value] of Object.entries(properties ?? {}))
      for (const { id } of nodes) setProperty(editor, id, name, value)
    if (action === 'reset') {
      if (kinds)
        for (const kind of kinds) editor.resetInstanceLayerChange(layersOf(editor, ids), kind)
      else editor.resetInstanceLayers(nodes)
    } else if (action === 'push') {
      if (nodes.length > 1) throw new Error('Push the changes of one instance at a time')
      if (!editor.canPushInstanceLayers(nodes))
        throw new Error('There is nothing to push, or its main component cannot be edited here')
      editor.pushInstanceLayers(nodes)
    } else if (action === 'detach') {
      return { results: nodes.map((node) => detach(editor, node)) }
    }
    return {
      results: ids.map((id) => ({
        id,
        name: layerOf(editor, id).name,
        properties: valuesOf(editor, id),
        changes: editor.instanceLayerChangeKinds([layerOf(editor, id)])
      }))
    }
  }
})

function setProperty(editor: Editor, id: string, name: string, value: string | boolean) {
  const property = named(propertiesOf(editor, id), name, 'properties')
  const text = String(value)
  if (property.type === 'SLOT')
    throw new Error(`${name} is a slot; put layers into the slot frame of the instance instead`)
  if (property.type === 'BOOLEAN' && text !== 'true' && text !== 'false')
    throw new Error(`${name} takes true or false`)
  if (property.type === 'INSTANCE_SWAP' && layerOf(editor, text).type !== 'COMPONENT')
    throw new Error(`${name} takes the ID of a component`)
  if (editor.getInstanceComponentPropertyValue(id, property) === text) return
  editor.setInstanceComponentProperty(id, property.id, text)
  if (editor.getInstanceComponentPropertyValue(id, property) === text) return
  const options = property.variantOptions?.length
    ? `; its values: ${property.variantOptions.join(', ')}`
    : ''
  throw new Error(`${name} could not be set to "${text}"${options}`)
}

function detach(editor: Editor, node: SceneNode) {
  if (editor.graph.closest(node.id, (layer) => layer.locked))
    throw new Error(`${node.name} is locked`)
  editor.detachInstanceLayer(node)
  // The frame can take a new ID; detaching selects it.
  const [id] = editor.state.selectedIds
  return { id: needed(id, 'an instance', 'detach'), name: node.name, was: node.id }
}
