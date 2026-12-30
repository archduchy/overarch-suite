import { defineTool } from '#core/tools/schema'

import { MAX_LISTED_PIXELS } from './limits'
import { readPixelsInputSchema } from './schema'

export const readPixels = defineTool({
  name: 'read_pixels',
  description:
    'Read the pixels of an area of a picture layer as text, to check an edit without an image: ' +
    'the average colour and the share of see-through pixels, and for at most ' +
    `${MAX_LISTED_PIXELS} pixels every pixel as #RRGGBB or #RRGGBBAA, row by row. Without a ` +
    'size it reads to the picture’s edge. Changes nothing.',
  execution: { kind: 'async', mutation: 'none' },
  input: readPixelsInputSchema,
  execute: async (figma, args) => (await import('./run/read')).runReadPixels(figma, args)
})
