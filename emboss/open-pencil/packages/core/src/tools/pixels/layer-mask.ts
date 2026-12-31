import { defineTool } from '#core/tools/schema'

import { layerMaskInputSchema } from './schema'

export const layerMask = defineTool({
  name: 'layer_mask',
  description:
    'Hide parts of a picture layer without erasing them: `add` a mask from the selection, `set` ' +
    'its density, feather, or whether it is on, `invert`, `remove`, or `apply` it for good. ' +
    '`cut_out` makes one with fine edges, such as hair, from a closed line inside the object and ' +
    'one outside it, which you give as points you worked out from the picture. `clip` shows any ' +
    'layer only where the layer below it is; `unclip` ends that. `info` changes nothing.',
  execution: { kind: 'async', mutation: 'document' },
  input: layerMaskInputSchema,
  execute: async (figma, args) => (await import('./run/mask')).runLayerMask(figma, args)
})
