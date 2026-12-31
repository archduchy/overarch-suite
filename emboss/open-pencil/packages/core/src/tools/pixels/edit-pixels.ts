import { defineTool } from '#core/tools/schema'

import { editPixelsInputSchema } from './schema'

export const editPixels = defineTool({
  name: 'edit_pixels',
  description:
    'Change the selected pixels of a picture layer, or all without a selection, one undo step ' +
    'per call: `delete`, `fill` with `color`, `move` by `dx` and `dy`, `scale` by ' +
    '`factor_x` and `factor_y`, `rotate` by `degrees` (counterclockwise), `flip`, and ' +
    '`copy_to_new_layer`. Scaling, rotating, and flipping turn around the middle of the ' +
    'selected pixels. For cut-outs: `remove_background_color` makes `color` see-through; ' +
    '`remove_fringe` exchanges a wrong color along the edge; `trim` cuts off the empty rest and ' +
    'keeps the picture in place. The last two always take the whole picture.',
  execution: { kind: 'async', mutation: 'document' },
  input: editPixelsInputSchema,
  execute: async (figma, args) => (await import('./run/transform')).runEditPixels(figma, args)
})
