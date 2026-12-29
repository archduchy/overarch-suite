import * as v from 'valibot'

import { layoutPosition } from '#core/tools/schema'

import { defineEditorTool } from './define'
import { layerOf } from './layers'

const guideSchema = v.strictObject({
  axis: v.pipe(v.picklist(['x', 'y']), v.description('x stands upright, y lies flat')),
  position: layoutPosition('From the left or top edge of the page or frame')
})

export const editGuides = defineEditorTool({
  name: 'edit_guides',
  description:
    'Add, move, or remove the ruler guides of a page or a frame. Without changes it reads them.',
  input: v.strictObject({
    on: v.optional(v.pipe(v.string(), v.description('Page or frame ID; the page if omitted'))),
    add: v.optional(v.array(guideSchema)),
    move: v.optional(
      v.array(v.strictObject({ id: v.string(), position: layoutPosition('Its new position') }))
    ),
    remove: v.optional(v.pipe(v.array(v.string()), v.description('Guide IDs')))
  }),
  run(editor, { on, add = [], move = [], remove = [] }, { pageId }) {
    const owner = on ?? pageId
    layerOf(editor, owner)
    for (const { axis, position } of add) {
      if (!editor.addGuide(owner, axis, position))
        throw new Error(`${layerOf(editor, owner).name} takes no guides; use a page or a frame`)
    }
    const known = (id: string) => {
      const guide = layerOf(editor, owner).guides.find((entry) => entry.id === id)
      if (!guide) throw new Error(`No guide ${id} on ${layerOf(editor, owner).name}`)
      return guide
    }
    for (const { id, position } of move) {
      if (known(id).position !== position && !editor.moveGuide(owner, id, position))
        throw new Error(`Guide ${id} cannot be moved`)
    }
    for (const id of remove) {
      known(id)
      if (!editor.removeGuide(owner, id)) throw new Error(`Guide ${id} cannot be removed`)
    }
    const guides = layerOf(editor, owner).guides.map(({ id, axis, position }) => ({
      id,
      axis,
      position
    }))
    return { on: owner, guides }
  }
})
