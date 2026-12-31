import * as v from 'valibot'

import type { PaintBlend } from '@open-pencil/pixels'

import { nodeIdInputSchema, positionInputs, toolNumber } from '#core/tools/schema'

import {
  MAX_BRISTLES,
  MAX_BRUSH_SIZE,
  MAX_COORDINATE,
  MAX_POLYGON_POINTS,
  MAX_RADIUS,
  MAX_STROKES,
  MAX_STROKE_POINTS
} from './limits'

/** A number from `min` to `max`, which the description states. */
export function between(min: number, max: number, description: string) {
  return toolNumber(
    v.pipe(
      v.number(),
      v.minValue(min),
      v.maxValue(max),
      v.description(`${description} (${min} to ${max})`)
    )
  )
}

export const coordinate = (description: string) =>
  between(-MAX_COORDINATE, MAX_COORDINATE, description)

export const pointSchema = v.strictObject({ x: coordinate('x'), y: coordinate('y') })

const BLEND_MODES = [
  'NORMAL',
  'DARKEN',
  'MULTIPLY',
  'LINEAR_BURN',
  'COLOR_BURN',
  'LIGHTEN',
  'SCREEN',
  'LINEAR_DODGE',
  'COLOR_DODGE',
  'OVERLAY',
  'SOFT_LIGHT',
  'HARD_LIGHT',
  'DIFFERENCE',
  'EXCLUSION',
  'HUE',
  'SATURATION',
  'COLOR',
  'LUMINOSITY'
] as const satisfies readonly PaintBlend[]

export const blendSchema = v.picklist(BLEND_MODES)

export const colorSchema = v.pipe(v.string(), v.description('Such as #1E90FF; alpha allowed'))

export const useSelectionSchema = v.optional(
  v.pipe(
    v.boolean(),
    v.description('false ignores the selection; by default only selected pixels change')
  ),
  true
)

export const editPictureInputSchema = v.strictObject({
  action: v.picklist(['info', 'new', 'from_layers']),
  id: v.optional(v.pipe(nodeIdInputSchema, v.description('info: the picture layer'))),
  ids: v.optional(
    v.pipe(
      v.array(nodeIdInputSchema),
      v.minLength(1),
      v.maxLength(1000),
      v.description('from_layers: the layers, all on one page')
    )
  ),
  width: v.optional(between(1, 16_384, 'new: width in pixels, which the layer gets too')),
  height: v.optional(between(1, 16_384, 'new: height in pixels')),
  x: v.optional(positionInputs.x),
  y: v.optional(positionInputs.y),
  parent_id: v.optional(v.pipe(nodeIdInputSchema, v.description('new: the frame it goes in'))),
  scale: v.optional(between(0.1, 8, 'from_layers: pixels to one unit of the page'), 1),
  name: v.optional(v.string())
})

const strokeSchema = v.strictObject({
  points: v.pipe(
    v.array(v.pipe(v.array(toolNumber()), v.minLength(2), v.maxLength(5))),
    v.minLength(1),
    v.maxLength(MAX_STROKE_POINTS),
    v.description(
      'Points as [x, y] or [x, y, pressure 0 to 1], in picture pixels; with bristles also [x, y, pressure, speed 0 to 1, angle the brush is held at]'
    )
  )
})

const stopSchema = v.strictObject({
  at: between(0, 1, 'Place from start to end'),
  color: colorSchema,
  opacity: v.optional(between(0, 1, 'Opacity'), 1)
})

const bristlesSchema = v.strictObject({
  count: v.optional(
    v.pipe(between(1, MAX_BRISTLES, 'Hairs side by side; by default as many as fit'), v.integer())
  ),
  colors: v.optional(
    v.pipe(
      v.array(colorSchema),
      v.minLength(1),
      v.maxLength(8),
      v.description('Paint across the brush, left to right along the stroke; by default `color`')
    )
  ),
  dry: v.optional(between(0, 1, 'How soon the paint runs out and the hairs break up'), 0.4)
})

const tipSchema = v.strictObject({
  layer_id: v.pipe(
    nodeIdInputSchema,
    v.description(
      'Any layer: its shape is the tip; of a photo without see-through parts, what is dark'
    )
  ),
  scatter: v.optional(between(0, 10, 'How far marks land off the stroke, in brush sizes'), 0),
  turn: v.optional(between(0, 180, 'Turned by chance, up to these degrees'), 0),
  shrink: v.optional(between(0, 1, 'How much smaller some marks are'), 0),
  follow: v.optional(v.pipe(v.boolean(), v.description('Turn along the stroke')), false)
})

export const paintInputSchema = v.strictObject({
  id: v.pipe(nodeIdInputSchema, v.description('Picture layer')),
  action: v.picklist(['stroke', 'smudge', 'bucket', 'gradient']),
  color: v.optional(v.pipe(colorSchema, v.description('stroke and bucket: needed unless erasing'))),
  opacity: v.optional(between(0, 1, 'Most the call covers'), 1),
  blend: v.optional(blendSchema, 'NORMAL'),
  erase: v.optional(v.pipe(v.boolean(), v.description('stroke and bucket: erase')), false),
  lock_alpha: v.optional(
    v.pipe(v.boolean(), v.description('Keep every pixel as see-through as it is')),
    false
  ),
  strokes: v.optional(v.pipe(v.array(strokeSchema), v.minLength(1), v.maxLength(MAX_STROKES))),
  size: v.optional(between(1, MAX_BRUSH_SIZE, 'stroke, smudge: brush diameter in pixels'), 10),
  hardness: v.optional(between(0, 1, 'stroke: 1 is a sharp edge'), 1),
  flow: v.optional(between(0.01, 1, 'stroke: how much each dab adds'), 1),
  spacing: v.optional(between(0.01, 10, 'stroke: dab distance as a share of the size'), 0.1),
  pencil: v.optional(v.boolean(), false),
  pressure_size: v.optional(
    v.pipe(v.boolean(), v.description('stroke: pressure changes the size')),
    false
  ),
  pressure_opacity: v.optional(
    v.pipe(v.boolean(), v.description('stroke: pressure changes how much it covers')),
    false
  ),
  smooth: v.optional(
    v.pipe(v.boolean(), v.description('stroke: a smooth curve through the points')),
    false
  ),
  angle: v.optional(
    between(-360, 360, 'stroke: how the tip is held, clockwise; bristles turn along without it')
  ),
  roundness: v.optional(between(0.05, 1, 'stroke: height of the tip to its width'), 1),
  bristles: v.optional(
    v.pipe(bristlesSchema, v.description('stroke: a brush with hairs, broken where it runs dry'))
  ),
  tip: v.optional(
    v.pipe(tipSchema, v.description('stroke: your own tip; `spacing` 1 sets marks side by side'))
  ),
  strength: v.optional(between(0, 1, 'smudge: how far colour is dragged'), 0.7),
  seed: v.optional(
    v.pipe(between(0, 0x7fffffff, 'Another number, another chance'), v.integer()),
    1
  ),
  at: v.optional(v.pipe(pointSchema, v.description('bucket: the pixel to start from'))),
  tolerance: v.optional(between(0, 255, 'bucket: how different a colour may be'), 32),
  contiguous: v.optional(v.pipe(v.boolean(), v.description('bucket: only touching pixels')), true),
  shape: v.optional(
    v.pipe(
      v.picklist(['line', 'circle', 'angle', 'mirrored', 'diamond']),
      v.description('gradient shape')
    ),
    'line'
  ),
  from: v.optional(v.pipe(pointSchema, v.description('gradient start'))),
  to: v.optional(v.pipe(pointSchema, v.description('gradient end'))),
  stops: v.optional(
    v.pipe(v.array(stopSchema), v.minLength(1), v.maxLength(32), v.description('gradient colours'))
  ),
  use_selection: useSelectionSchema
})

export const selectPixelsInputSchema = v.strictObject({
  id: v.pipe(nodeIdInputSchema, v.description('Picture layer')),
  action: v.picklist([
    'rectangle',
    'ellipse',
    'polygon',
    'wand',
    'color_range',
    'quick',
    'grow',
    'shrink',
    'feather',
    'refine',
    'invert',
    'all',
    'none',
    'get'
  ]),
  combine: v.optional(v.picklist(['replace', 'add', 'subtract', 'intersect']), 'replace'),
  x: v.optional(coordinate('rectangle and ellipse: left')),
  y: v.optional(coordinate('rectangle and ellipse: top')),
  width: v.optional(between(0, 100_000, 'rectangle and ellipse')),
  height: v.optional(between(0, 100_000, 'rectangle and ellipse')),
  points: v.optional(
    v.pipe(
      v.array(v.pipe(v.array(toolNumber()), v.length(2))),
      v.minLength(1),
      v.maxLength(MAX_POLYGON_POINTS),
      v.description('polygon: corners as [x, y]; quick: the way of the brush')
    )
  ),
  at: v.optional(v.pipe(pointSchema, v.description('wand: the pixel'))),
  tolerance: v.optional(between(0, 255, 'wand and quick: how different a colour may be'), 32),
  contiguous: v.optional(v.pipe(v.boolean(), v.description('wand: only touching pixels')), true),
  colors: v.optional(
    v.pipe(v.array(colorSchema), v.minLength(1), v.maxLength(16), v.description('color_range'))
  ),
  fuzziness: v.optional(between(1, 255, 'color_range: how close a colour must be'), 40),
  amount: v.optional(between(1, MAX_RADIUS, 'grow, shrink, and feather: pixels')),
  size: v.optional(between(1, 500, 'quick: brush diameter in pixels'), 30),
  spread: v.optional(
    between(0, 300, 'quick: how far it may run beyond the brush, in whole pixels'),
    40
  ),
  smooth: v.optional(between(0, 100, 'refine: rounds off notches of this many pixels'), 0),
  shift: v.optional(between(-50, 50, 'refine: pixels the edge moves out, or in below 0'), 0),
  feather: v.optional(between(0, MAX_RADIUS, 'refine: pixels the edge is softened by'), 0),
  contrast: v.optional(between(0, 0.99, 'refine: how much steeper a soft edge gets'), 0)
})

export const editPixelsInputSchema = v.strictObject({
  id: v.pipe(nodeIdInputSchema, v.description('Picture layer')),
  action: v.picklist([
    'delete',
    'fill',
    'move',
    'scale',
    'rotate',
    'flip',
    'copy_to_new_layer',
    'remove_fringe',
    'remove_background_color',
    'trim'
  ]),
  color: v.optional(
    v.pipe(
      colorSchema,
      v.description('fill; remove_background_color: the background; trim: also cut off this color')
    )
  ),
  opacity: v.optional(between(0, 1, 'fill'), 1),
  dx: v.optional(coordinate('move: pixels to the right'), 0),
  dy: v.optional(coordinate('move: pixels down'), 0),
  factor_x: v.optional(between(0.01, 100, 'scale: width factor')),
  factor_y: v.optional(between(0.01, 100, 'scale: height factor; factor_x without it')),
  degrees: v.optional(between(-360, 360, 'rotate: counterclockwise')),
  direction: v.optional(v.picklist(['horizontal', 'vertical'])),
  copy: v.optional(
    v.pipe(v.boolean(), v.description('move, scale, rotate, flip: keep the pixels in place too')),
    false
  ),
  sampling: v.optional(
    v.pipe(
      v.picklist(['smooth', 'hard']),
      v.description('hard keeps pixel art sharp when scaling or rotating')
    ),
    'smooth'
  ),
  edge: v.optional(
    between(1, 30, 'remove_fringe: whole pixels in from the edge whose color is wrong'),
    2
  ),
  from: v.optional(
    v.pipe(
      v.picklist(['everywhere', 'soft_edges']),
      v.description(
        'remove_background_color: everywhere makes the color itself see-through; soft_edges ' +
          'only takes it out of pixels that are partly see-through already'
      )
    ),
    'everywhere'
  ),
  tolerance: v.optional(
    between(0, 254, 'trim: how visible, or how far from color, a pixel may be and still go'),
    0
  ),
  margin: v.optional(between(0, 4096, 'trim: whole pixels to leave round the rest'), 0),
  use_selection: useSelectionSchema
})

const linesSchema = (description: string) =>
  v.pipe(
    v.array(
      v.pipe(
        v.array(v.pipe(v.array(toolNumber()), v.length(2))),
        v.minLength(3),
        v.maxLength(MAX_POLYGON_POINTS)
      )
    ),
    v.minLength(1),
    v.maxLength(MAX_STROKES),
    v.description(description)
  )

export const layerMaskInputSchema = v.strictObject({
  id: v.pipe(nodeIdInputSchema, v.description('Picture layer; clip and unclip: any layer')),
  action: v.picklist([
    'info',
    'add',
    'set',
    'invert',
    'apply',
    'remove',
    'cut_out',
    'clip',
    'unclip'
  ]),
  start: v.optional(
    v.pipe(
      v.picklist(['selection', 'all', 'nothing']),
      v.description('add: what shows; the selected pixels, or all when nothing is selected')
    )
  ),
  replace_mask: v.optional(
    v.pipe(v.boolean(), v.description('add and cut_out: true to replace the mask there is')),
    false
  ),
  on: v.optional(v.pipe(v.boolean(), v.description('set: false shows the layer without it'))),
  density: v.optional(between(0, 1, 'set: 1 hides fully, 0 hides nothing')),
  feather: v.optional(between(0, MAX_RADIUS, 'set: how soft its edge is, in pixels')),
  inner: v.optional(
    linesSchema('cut_out: closed lines inside the object, near its edge, each as [x, y] points')
  ),
  outer: v.optional(
    linesSchema('cut_out: closed lines outside the object; hair and soft edges lie in between')
  ),
  inner_color: v.optional(
    v.pipe(colorSchema, v.description('cut_out: the object, if the lines find the wrong color'))
  ),
  outer_color: v.optional(v.pipe(colorSchema, v.description('cut_out: the background, likewise')))
})

export const readPixelsInputSchema = v.strictObject({
  id: v.pipe(nodeIdInputSchema, v.description('Picture layer')),
  part: v.optional(
    v.pipe(
      v.picklist(['shown', 'picture', 'mask']),
      v.description('What to read on a layer with a mask; picture is without the mask')
    ),
    'shown'
  ),
  x: v.optional(coordinate('left'), 0),
  y: v.optional(coordinate('top'), 0),
  width: v.optional(between(1, MAX_COORDINATE, 'pixels wide')),
  height: v.optional(between(1, MAX_COORDINATE, 'pixels high'))
})
