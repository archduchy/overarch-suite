import { defineTool } from '#core/tools/schema'

import { editPictureInputSchema } from './schema'

export const editPicture = defineTool({
  name: 'edit_picture',
  description:
    'Painting on pictures. `info` reads a picture layer: its size in pixels, the part its layer ' +
    'shows, the selection, and whether it can be edited. `new` adds a layer with an empty, ' +
    'see-through picture. `from_layers` draws layers into one new picture and hides them under ' +
    'it. Then use paint, select_pixels, edit_pixels, and read_pixels on the picture layer; ' +
    'their coordinates are pixels of the picture, from its top left corner.',
  execution: { kind: 'async', mutation: 'document' },
  input: editPictureInputSchema,
  execute: async (figma, args) => (await import('./run/picture')).runEditPicture(figma, args)
})
