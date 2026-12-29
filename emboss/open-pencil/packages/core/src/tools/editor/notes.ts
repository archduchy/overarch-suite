import { omitBy } from 'es-toolkit/object'
import { isUndefined } from 'es-toolkit/predicate'
import * as v from 'valibot'

import { ANNOTATION_PROPERTIES, MEASUREMENT_SIDES } from '@open-pencil/scene-graph/annotations'

import { categoryNamed } from '#core/tools/annotations'
import { layoutPosition } from '#core/tools/schema'

import { defineEditorTool } from './define'
import { layerOf } from './layers'

export const updateAnnotation = defineEditorTool({
  name: 'update_annotation',
  description: 'Change a developer note in place: its text, pinned properties, or category.',
  input: v.strictObject({
    node: v.pipe(v.string(), v.description('Layer ID')),
    index: v.pipe(v.number(), v.integer(), v.minValue(0), v.description('From list_annotations')),
    text: v.optional(v.string()),
    properties: v.optional(v.array(v.picklist(ANNOTATION_PROPERTIES))),
    category: v.optional(
      v.pipe(
        v.nullable(v.string()),
        v.description('A category name from list_annotations; null for none')
      )
    )
  }),
  run(editor, { node: id, index, text, properties, category }) {
    const node = layerOf(editor, id)
    if (!node.annotations.at(index))
      throw new Error(`${node.name} has no annotation ${index}; it has ${node.annotations.length}`)
    const categoryId = category ? categoryNamed(editor.graph, category).id : null
    const changes = {
      text,
      properties,
      categoryId: category === undefined ? undefined : categoryId
    }
    const changed = editor.updateAnnotation(id, index, omitBy(changes, isUndefined))
    if (!changed) throw new Error(`The note on ${node.name} stays as it is; is the layer locked?`)
    return { node: id, index, removed: layerOf(editor, id).annotations.length <= index }
  }
})

const endSchema = v.strictObject({
  layer: v.pipe(v.string(), v.description('Layer ID')),
  side: v.picklist(MEASUREMENT_SIDES)
})

export const editMeasurement = defineEditorTool({
  name: 'edit_measurement',
  description:
    'Add a measurement: a line for developers that shows the distance from one layer’s edge to ' +
    'another’s. Pass from and to, with both edges across (LEFT or RIGHT) or both down (TOP or ' +
    'BOTTOM). To change its text or where its line runs, or to remove it, pass its id from ' +
    'list_annotations instead.',
  input: v.strictObject({
    id: v.optional(
      v.pipe(v.string(), v.description('The measurement to change or remove; omit to add one'))
    ),
    from: v.optional(v.pipe(endSchema, v.description('Adding: the first layer and its edge'))),
    to: v.optional(v.pipe(endSchema, v.description('Adding: the second layer and its edge'))),
    text: v.optional(
      v.pipe(v.string(), v.description('Shown instead of the distance; "" shows the distance'))
    ),
    across: v.optional(
      v.pipe(
        v.number(),
        v.minValue(-1),
        v.maxValue(1),
        v.description('Where the line crosses the first layer: -1 one edge, 0 middle, 1 the other')
      )
    ),
    outside: v.optional(
      layoutPosition(
        'Instead of across: how many pixels outside the first layer the line runs, past its ' +
          'bottom or right edge, or past its top or left one when negative'
      )
    ),
    remove: v.optional(v.pipe(v.boolean(), v.description('Remove the measurement id names')))
  }),
  run(editor, { id: known, from, to, text, across, outside, remove }) {
    if (across !== undefined && outside !== undefined)
      throw new Error('Pass across or outside, not both')
    let offset: { type: 'INNER'; relative: number } | { type: 'OUTER'; fixed: number } | undefined
    if (across !== undefined) offset = { type: 'INNER', relative: across }
    else if (outside !== undefined) offset = { type: 'OUTER', fixed: outside }
    if (known === undefined) {
      if (remove) throw new Error('remove needs id; list_annotations gives the IDs')
      if (!from || !to) {
        throw new Error('Adding a measurement needs from and to; pass id to change a saved one')
      }
      const ends = [from, to].map((end) => ({
        nodeId: layerOf(editor, end.layer).id,
        side: end.side
      }))
      const id = editor.addMeasurement(ends[0], ends[1], offset)
      if (!id) {
        throw new Error(
          'A measurement joins two different edges of layers on one page, both across (LEFT or ' +
            'RIGHT) or both down (TOP or BOTTOM)'
        )
      }
      if (text) editor.updateMeasurement(id, { freeText: text })
      return { id }
    }
    if (!editor.getMeasurement(known))
      throw new Error(`No measurement ${known}; list_annotations gives the IDs`)
    if (from || to) throw new Error('A saved measurement keeps its ends; remove it and add another')
    if (remove) {
      editor.removeMeasurement(known)
      return { removed: known }
    }
    if (text === undefined && !offset)
      throw new Error('Pass what to change: text, across, outside, or remove')
    editor.updateMeasurement(known, omitBy({ freeText: text, offset }, isUndefined))
    return { id: known }
  }
})
