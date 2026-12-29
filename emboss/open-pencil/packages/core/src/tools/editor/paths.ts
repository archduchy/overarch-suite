import * as v from 'valibot'

import { layoutPosition, nodeIdInputSchema } from '#core/tools/schema'

import { defineEditorTool } from './define'
import { layerOf, layersOf, needed } from './layers'
import { layerIdsSchema } from './schema'

export const adjustPath = defineEditorTool({
  name: 'adjust_path',
  description:
    'Change whole paths: outline_stroke turns strokes into filled shapes, offset grows the ' +
    'outline by an amount or shrinks it by a negative one, and simplify drops points. The new ' +
    'layers replace the old ones, so use the IDs it returns.',
  input: v.strictObject({
    ids: layerIdsSchema,
    action: v.picklist(['outline_stroke', 'offset', 'simplify']),
    amount: v.optional(layoutPosition('Pixels for offset; for simplify a strength from 1 to 100')),
    join: v.optional(
      v.pipe(v.picklist(['MITER', 'BEVEL', 'ROUND']), v.description('Corners of an offset'))
    )
  }),
  run(editor, { ids, action, amount, join }) {
    const nodes = layersOf(editor, ids)
    if (!editor.renderer)
      throw new Error(
        'The document has to be shown in the window first; activate_document does that'
      )
    if (action === 'outline_stroke') {
      const made = editor.outlineLayerStrokes(nodes)
      if (!made?.length) throw new Error('None of these layers has a stroke to outline')
      return { results: made.map((id) => ({ id, name: layerOf(editor, id).name })) }
    }
    const by = needed(amount, 'amount', action)
    if (by === 0) throw new Error('amount must not be 0')
    if (action === 'simplify' && (by < 0 || by > 100))
      throw new Error('simplify takes an amount from 1 to 100')
    const adjusting = editor.startPathAdjustment(nodes, action)
    if (!adjusting) {
      throw new Error(
        action === 'simplify'
          ? 'None of these layers is a path; only vectors can be simplified'
          : 'None of these layers has a path to offset'
      )
    }
    // Changing a path selects it, so an empty selection afterwards means none of them changed.
    editor.clearSelection()
    adjusting.update({ amount: by, join })
    if (editor.state.selectedIds.size === 0)
      throw new Error('Nothing would be left of these paths; use a smaller amount')
    const results = [...editor.state.selectedIds].map((id) => ({
      id,
      name: layerOf(editor, id).name
    }))
    return { results }
  }
})

export const placeTextOnPath = defineEditorTool({
  name: 'place_text_on_path',
  description:
    'Put a text layer on a path, which it then follows and replaces, as the Text on path ' +
    'command does. The path is a vector, or a shape such as an ellipse.',
  input: v.strictObject({
    text: v.pipe(nodeIdInputSchema, v.description('Text layer ID')),
    path: v.pipe(nodeIdInputSchema, v.description('Vector or shape layer ID'))
  }),
  prepare: async (editor, { text, path }) => {
    const nodes = layersOf(editor, [text, path])
    if (layerOf(editor, text).type !== 'TEXT') {
      const swapped = layerOf(editor, path).type === 'TEXT'
      throw new Error(
        `text "${text}" is not a text layer` +
          (swapped ? `, but path "${path}" is; pass them the other way round` : '')
      )
    }
    if (!editor.canPlaceTextOnPath(nodes))
      throw new Error('This needs one text layer and one path that is a single line')
    if (!(await editor.loadPathTextFont(nodes)))
      throw new Error('The font of this text has no outlines here; set another font first')
  },
  run(editor, { text, path }) {
    const id = editor.putTextOnPath(layersOf(editor, [text, path]))
    if (!id) throw new Error('The text could not be put on this path')
    return { id, name: layerOf(editor, id).name }
  }
})
