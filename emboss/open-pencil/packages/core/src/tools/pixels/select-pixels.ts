import { defineTool } from '#core/tools/schema'

import { selectPixelsInputSchema } from './schema'

export const selectPixels = defineTool({
  name: 'select_pixels',
  description:
    'Select pixels of a picture layer, so that paint and edit_pixels change only those. ' +
    '`rectangle`, `ellipse`, `polygon`, `wand` (the colour at `at`) and `color_range` join the ' +
    'selection as `combine` says; `grow`, `shrink`, `feather`, and `invert` change it; `all`, ' +
    '`none`, and `get`. Answers with the bounds and the number of selected pixels. The ' +
    'selection is not saved in the file.',
  // Nothing in the document changes, so no step of it is recorded.
  execution: { kind: 'async', mutation: 'view' },
  input: selectPixelsInputSchema,
  execute: async (figma, args) => (await import('./run/select')).runSelectPixels(figma, args)
})
