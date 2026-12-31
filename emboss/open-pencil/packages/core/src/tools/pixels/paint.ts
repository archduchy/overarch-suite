import { defineTool } from '#core/tools/schema'

import { paintInputSchema } from './schema'

export const paint = defineTool({
  name: 'paint',
  description:
    'Paint on a picture layer, one undo step per call. `stroke` draws brush strokes (with ' +
    '`erase` they take pixels away; `pencil` draws hard pixels, exact 1 px lines at size 1; ' +
    '`bristles` is a brush with hairs, `tip` one made from a layer). `smudge` drags what is there. ' +
    '`bucket` fills the area of the colour at `at`. `gradient` draws a gradient from `from` to ' +
    '`to` over the picture or selection. To fill the selection with one colour use edit_pixels. ' +
    'Make a picture with edit_picture first.',
  execution: { kind: 'async', mutation: 'document' },
  input: paintInputSchema,
  execute: async (figma, args) => (await import('./run/paint')).runPaint(figma, args)
})
