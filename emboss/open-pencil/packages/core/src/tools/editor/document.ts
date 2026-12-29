import * as v from 'valibot'

import { defineEditorTool } from './define'
import { layerOf } from './layers'

export const setThumbnail = defineEditorTool({
  name: 'set_thumbnail',
  description:
    'Choose the frame that stands for the document in the list of files, or null to go back to ' +
    'its first page.',
  input: v.strictObject({ id: v.pipe(v.nullable(v.string()), v.description('Frame ID or null')) }),
  run(editor, { id }) {
    if (id !== null) layerOf(editor, id)
    editor.setDocumentThumbnailNode(id)
    const now = editor.getDocumentThumbnail()
    if (now !== id)
      throw new Error('Only a frame, component, or section on a page can be the thumbnail')
    return { id: now }
  }
})

export const setColorProfile = defineEditorTool({
  name: 'set_color_profile',
  description:
    'Change the document’s color profile. convert rewrites every color and picture so it looks ' +
    'the same; assign keeps the numbers, so colors look different.',
  input: v.strictObject({
    profile: v.picklist(['srgb', 'display-p3']),
    mode: v.optional(v.picklist(['convert', 'assign']), 'convert')
  }),
  prepare: async (editor, { profile, mode }) => {
    if (mode === 'assign' || editor.graph.documentColorSpace === profile) return null
    const convert = await editor.prepareColorConversion(profile)
    if (!convert) throw new Error('The document changed while its pictures were read; try again')
    return convert
  },
  run(editor, { profile }, _scope, convert) {
    if (convert) convert()
    else editor.assignDocumentColorSpace(profile)
    return { profile: editor.graph.documentColorSpace }
  }
})
