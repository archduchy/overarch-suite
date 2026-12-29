import { omitBy } from 'es-toolkit/object'
import { isUndefined } from 'es-toolkit/predicate'
import * as v from 'valibot'

import type { ColorProfile, SceneNode } from '@open-pencil/scene-graph'
import { EXPORT_FORMAT_IDS } from '@open-pencil/scene-graph/export-format'

import { exportInput, keepKnown, takesLayoutGrids } from '#core/figma-api/layer-properties'
import { gridSchema, layoutFactor, layoutLength } from '#core/tools/schema'
import { toLayoutGrids } from '#core/tools/styles'

import { defineEditorTool } from './define'
import { layerOf, layersOf } from './layers'
import { layerIdsSchema } from './schema'

const amountSchema = v.optional(v.pipe(v.number(), v.minValue(-1), v.maxValue(1)))

const exportSchema = v.strictObject({
  format: v.picklist(EXPORT_FORMAT_IDS),
  scale: v.optional(layoutFactor('Multiplier, such as 2'), 1),
  width: v.optional(layoutLength('Or a fixed width')),
  height: v.optional(layoutLength('Or a fixed height')),
  suffix: v.optional(v.string())
})

const inputs = {
  lock_aspect_ratio: v.optional(v.boolean()),
  layout_grids: v.optional(
    v.pipe(v.array(gridSchema), v.description('All layout guides of a frame; [] removes them'))
  ),
  export_settings: v.optional(
    v.pipe(v.array(exportSchema), v.description('All rows of its Export panel; [] removes them'))
  ),
  trim_text: v.optional(
    v.pipe(v.boolean(), v.description('Text box from cap height to baseline, without line gaps'))
  ),
  hanging_lists: v.optional(v.boolean()),
  miter_limit: v.optional(layoutFactor('Where sharp stroke corners are cut off')),
  wrap_spread: v.optional(
    v.pipe(v.boolean(), v.description('Wrapping auto layout: lines spread over the free space'))
  ),
  first_on_top: v.optional(
    v.pipe(v.boolean(), v.description('Auto layout: where children overlap, the first is on top'))
  ),
  strokes_take_space: v.optional(
    v.pipe(v.boolean(), v.description('Auto layout: strokes count in the layout'))
  ),
  image_rotation: v.optional(
    v.pipe(v.picklist([0, 90, 180, 270]), v.description('Turns the picture inside its layer'))
  ),
  image_filters: v.optional(
    v.pipe(
      v.strictObject({
        exposure: amountSchema,
        contrast: amountSchema,
        saturation: amountSchema,
        temperature: amountSchema,
        tint: amountSchema,
        highlights: amountSchema,
        shadows: amountSchema
      }),
      v.description('Picture adjustments from -1 to 1; {} resets them')
    )
  )
}

type Inputs = v.InferOutput<v.StrictObjectSchema<typeof inputs, undefined>>

function refuseUnless(node: SceneNode, given: unknown, fits: boolean, name: string, what: string) {
  if (given !== undefined && !fits) throw new Error(`${name} is for ${what}; ${node.name} is not`)
}

/** Refuses a property the layer has no use for, which would otherwise change nothing seen. */
function check(node: SceneNode, args: Inputs): void {
  const text = node.type === 'TEXT'
  const auto = node.layoutMode !== 'NONE'
  const picture = node.fills.some((fill) => fill.type === 'IMAGE')
  refuseUnless(node, args.layout_grids, takesLayoutGrids(node), 'layout_grids', 'frames')
  refuseUnless(node, args.trim_text, text, 'trim_text', 'text layers')
  refuseUnless(node, args.hanging_lists, text, 'hanging_lists', 'text layers')
  refuseUnless(node, args.wrap_spread, auto, 'wrap_spread', 'auto layout frames')
  refuseUnless(node, args.first_on_top, auto, 'first_on_top', 'auto layout frames')
  refuseUnless(node, args.strokes_take_space, auto, 'strokes_take_space', 'auto layout frames')
  refuseUnless(node, args.image_rotation, picture, 'image_rotation', 'layers with a picture')
  refuseUnless(node, args.image_filters, picture, 'image_filters', 'layers with a picture')
}

function exportSetting({
  format,
  scale,
  width,
  height,
  suffix
}: v.InferOutput<typeof exportSchema>) {
  const across = width === undefined ? undefined : { type: 'WIDTH' as const, value: width }
  const size = height === undefined ? across : { type: 'HEIGHT' as const, value: height }
  return { format, scale, ...omitBy({ suffix: suffix || undefined, size }, isUndefined) }
}

/** The value a switch stands for, or nothing when the call leaves it out. */
function chosen<T, F>(on: boolean | undefined, yes: T, no: F): T | F | undefined {
  if (on === undefined) return undefined
  return on ? yes : no
}

function changesFor(node: SceneNode, args: Inputs, profile: ColorProfile): Partial<SceneNode> {
  const { image_rotation: imageRotation, image_filters: imageFilters } = args
  const pictures = imageRotation !== undefined || imageFilters !== undefined
  const fills = node.fills.map((fill) => {
    if (fill.type !== 'IMAGE') return fill
    const changed = { ...fill }
    if (imageRotation !== undefined) changed.imageRotation = imageRotation
    if (imageFilters !== undefined) changed.filters = imageFilters
    return changed
  })
  let ratio: SceneNode['targetAspectRatio'] | undefined
  if (args.lock_aspect_ratio !== undefined)
    ratio = args.lock_aspect_ratio ? { x: node.width, y: node.height } : null
  const changes: Partial<SceneNode> = {
    targetAspectRatio: ratio,
    layoutGrids: args.layout_grids && toLayoutGrids(args.layout_grids, node.layoutGrids, profile),
    exportSettings:
      args.export_settings &&
      keepKnown(args.export_settings.map(exportSetting), node.exportSettings, exportInput),
    leadingTrim: chosen(args.trim_text, 'CAP_HEIGHT', 'NONE'),
    hangingList: args.hanging_lists,
    strokeMiterLimit: args.miter_limit,
    counterAxisAlignContent: chosen(args.wrap_spread, 'SPACE_BETWEEN', 'AUTO'),
    itemReverseZIndex: args.first_on_top,
    strokesIncludedInLayout: args.strokes_take_space,
    fills: pictures ? fills : undefined
  }
  return omitBy(changes, isUndefined)
}

export const setProperties = defineEditorTool({
  name: 'set_properties',
  description:
    'Set the properties of layers that the other tools leave out: the aspect ratio lock, ' +
    'layout guides, export settings, text trim and hanging list marks, stroke miter limit, the finer ' +
    'auto layout options, and a picture’s rotation and adjustments. get_node shows those that are ' +
    'set under the same names, to change and pass back.',
  input: v.strictObject({ ids: layerIdsSchema, ...inputs }),
  run(editor, { ids, ...args }) {
    if (Object.keys(args).length === 0) throw new Error('Pass at least one property to set')
    for (const node of layersOf(editor, ids)) {
      check(node, args)
      editor.updateNodeWithUndo(
        node.id,
        changesFor(node, args, editor.graph.documentColorSpace),
        'Set properties'
      )
    }
    return { results: ids.map((id) => ({ id, name: layerOf(editor, id).name })) }
  }
})
