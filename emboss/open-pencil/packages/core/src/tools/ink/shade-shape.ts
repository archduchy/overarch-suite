import * as v from 'valibot'

import { graphOf } from '#core/figma-api/graph'
import { drawingRenderer } from '#core/ink/renderer'
import { shadeShape, type ShadingColors } from '#core/ink/shading'
import { defineTool, layoutLength, nodeIdInputSchema } from '#core/tools/schema'

import { changeableLayer, colorInput, degrees, drawingColor, share } from './schema'

const hexSchema = v.optional(colorInput('Hex'))

export const shadeShapeTool = defineTool({
  name: 'shade_shape',
  description:
    'Shade a shape for a light, as a comic does: hard shadow, a second darker tone, light that bounces back into the shadow, and a rim on the lit edge. Each is a vector inside the shape, under its line, in shades of its own colour, and stays editable. Run it again to replace them. Give all shapes of a picture the same `from`.',
  execution: { kind: 'async', mutation: 'document' },
  input: v.strictObject({
    shape_id: v.pipe(
      nodeIdInputSchema,
      v.description('A shape, path, or text, or the group draw_inside made of it')
    ),
    from: v.optional(
      degrees('Where the light comes from, clockwise from straight above; -45 is the top left'),
      -45
    ),
    shadow: v.optional(share('How deep the shadow is, as a share of the smaller side'), 0.28),
    deep: v.optional(share('The same for the darker tone; 0 for none'), 0.12),
    bounce: v.optional(share('Width of the light in the shadow; 0 for none'), 0.035),
    rim: v.optional(share('Width of the light on the lit edge; 0 for none'), 0.035),
    colors: v.optional(
      v.strictObject({ shadow: hexSchema, deep: hexSchema, bounce: hexSchema, rim: hexSchema }),
      {}
    ),
    soft: v.optional(layoutLength('Blurs the edges; 0 keeps them hard'), 0)
  }),
  execute: async (figma, { shape_id, colors, ...shading }) => {
    const given: Partial<ShadingColors> = {}
    for (const part of ['shadow', 'deep', 'bounce', 'rim'] as const) {
      const color = colors[part]
      if (color !== undefined) given[part] = drawingColor(figma, color)
    }
    const shape = changeableLayer(figma, shape_id)
    const renderer = await drawingRenderer(figma, [shape])
    const { opened, parts } = shadeShape(graphOf(figma), renderer, shape, {
      ...shading,
      colors: given
    })
    return {
      id: opened.group.id,
      name: opened.group.name,
      inside: opened.inside.id,
      results: parts.map(({ id, name, type }) => ({ id, name, type }))
    }
  }
})
