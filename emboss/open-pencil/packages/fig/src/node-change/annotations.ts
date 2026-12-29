import * as v from 'valibot'

import type { GUID } from '@open-pencil/kiwi/fig'
import { guidToString, isUnsetGuid } from '@open-pencil/kiwi/fig/guid'
import type { SceneGraph } from '@open-pencil/scene-graph'
import {
  ANNOTATION_COLORS,
  measurementAxis,
  MEASUREMENT_SIDES,
  type AnnotationCategory,
  type AnnotationProperty,
  type LayerAnnotation,
  type LayerMeasurement,
  type MeasurementSide
} from '@open-pencil/scene-graph/annotations'
import { instanceLayerId, parseInstanceLayerId } from '@open-pencil/scene-graph/instances'
import type { Color } from '@open-pencil/scene-graph/primitives'

/** Figma's `AnnotationPropertyType` for each property. */
const KIWI_PROPERTIES = {
  fills: 'FILL',
  strokes: 'STROKE',
  width: 'WIDTH',
  height: 'HEIGHT',
  minWidth: 'MIN_WIDTH',
  minHeight: 'MIN_HEIGHT',
  maxWidth: 'MAX_WIDTH',
  maxHeight: 'MAX_HEIGHT',
  strokeWeight: 'STROKE_WIDTH',
  cornerRadius: 'CORNER_RADIUS',
  effects: 'EFFECT',
  textStyleId: 'TEXT_STYLE',
  textAlignHorizontal: 'TEXT_ALIGN_HORIZONTAL',
  fontFamily: 'FONT_FAMILY',
  fontSize: 'FONT_SIZE',
  fontWeight: 'FONT_WEIGHT',
  lineHeight: 'LINE_HEIGHT',
  letterSpacing: 'LETTER_SPACING',
  itemSpacing: 'STACK_SPACING',
  padding: 'STACK_PADDING',
  layoutMode: 'STACK_MODE',
  alignItems: 'STACK_ALIGNMENT',
  opacity: 'OPACITY',
  mainComponent: 'COMPONENT',
  fontStyle: 'FONT_STYLE',
  gridRowGap: 'GRID_ROW_GAP',
  gridColumnGap: 'GRID_COLUMN_GAP',
  gridRowCount: 'GRID_ROW_COUNT',
  gridColumnCount: 'GRID_COLUMN_COUNT',
  gridRowAnchorIndex: 'GRID_ROW_ANCHOR_INDEX',
  gridColumnAnchorIndex: 'GRID_COLUMN_ANCHOR_INDEX',
  gridRowSpan: 'GRID_ROW_SPAN',
  gridColumnSpan: 'GRID_COLUMN_SPAN'
} as const satisfies Record<AnnotationProperty, string>

const PROPERTY_BY_KIWI = new Map<string, AnnotationProperty>(
  Object.entries(KIWI_PROPERTIES).map(([property, kiwi]) => [kiwi, property as AnnotationProperty])
)

const guidSchema = v.object({ sessionID: v.number(), localID: v.number() })
const guidIdSchema = v.pipe(
  guidSchema,
  v.transform((guid) => (isUnsetGuid(guid) ? null : guidToString(guid)))
)
const optionalTextSchema = v.fallback(v.optional(v.string()), undefined)

const annotationSchema = v.object({
  label: optionalTextSchema,
  labelV2: optionalTextSchema,
  properties: v.fallback(
    v.optional(v.array(v.object({ type: v.fallback(v.optional(v.string()), undefined) })), []),
    []
  ),
  categoryId: v.fallback(v.optional(guidIdSchema), undefined),
  offset: v.fallback(v.optional(v.object({ x: v.number(), y: v.number() })), undefined)
})

const measurementSchema = v.object({
  id: guidIdSchema,
  fromNode: guidIdSchema,
  toNode: v.fallback(v.optional(guidIdSchema), undefined),
  fromNodeSide: v.optional(v.picklist(MEASUREMENT_SIDES), 'TOP'),
  toSameSide: v.fallback(v.optional(v.boolean(), false), false),
  innerOffsetRelative: v.fallback(v.optional(v.number(), 0), 0),
  outerOffsetFixed: v.fallback(v.optional(v.number(), 0), 0),
  toNodeStablePath: v.fallback(
    v.optional(v.object({ guids: v.optional(v.array(guidSchema), []) })),
    undefined
  ),
  freeText: optionalTextSchema
})

const colorSchema = v.object({ r: v.number(), g: v.number(), b: v.number(), a: v.number() })

const categorySchema = v.object({
  id: guidIdSchema,
  preset: v.fallback(
    v.optional(
      v.picklist(['NONE', 'ACCESSIBILITY', 'BEHAVIOR', 'CONTENT', 'DEVELOPMENT', 'INTERACTION']),
      'NONE'
    ),
    'NONE'
  ),
  custom: v.fallback(
    v.optional(
      v.object({
        color: v.fallback(v.optional(v.picklist(ANNOTATION_COLORS), 'YELLOW'), 'YELLOW'),
        customColor: v.fallback(v.optional(colorSchema), undefined),
        label: optionalTextSchema
      })
    ),
    undefined
  )
})

/** The entries of a saved list that `schema` reads; one it does not is left out. */
function entries<S extends v.GenericSchema>(schema: S, value: unknown): v.InferOutput<S>[] {
  if (!Array.isArray(value)) return []
  return value.flatMap((entry) => {
    const parsed = v.safeParse(schema, entry)
    return parsed.success ? [parsed.output] : []
  })
}

/** An id in Figma's `session:local` form as its GUID. */
function guidOf(id: string): GUID | null {
  const match = /^(\d+):(\d+)$/.exec(id)
  return match ? { sessionID: Number(match[1]), localID: Number(match[2]) } : null
}

export function importAnnotations(value: unknown): LayerAnnotation[] {
  return entries(annotationSchema, value).map(
    ({ label, labelV2, properties, categoryId, offset }) => ({
      text: label ?? labelV2 ?? '',
      properties: properties.flatMap(({ type }) => {
        const property = type === undefined ? undefined : PROPERTY_BY_KIWI.get(type)
        return property ? [property] : []
      }),
      categoryId: categoryId ?? null,
      ...(labelV2 !== undefined && { figRichText: labelV2 }),
      ...(offset && { figOffset: offset })
    })
  )
}

export function exportAnnotations(annotations: readonly LayerAnnotation[]) {
  return annotations.map(({ text, properties, categoryId, figRichText, figOffset }) => {
    const category = categoryId === null ? null : guidOf(categoryId)
    return {
      label: text,
      properties: properties.map((property) => ({ type: KIWI_PROPERTIES[property] })),
      ...(figRichText !== undefined && { labelV2: figRichText }),
      ...(category && { categoryId: category }),
      ...(figOffset && { offset: figOffset })
    }
  })
}

export function importAnnotationCategories(value: unknown): AnnotationCategory[] {
  const items: unknown =
    value && typeof value === 'object' ? Reflect.get(value, 'items') : undefined
  return entries(categorySchema, items).flatMap(({ id, preset, custom }): AnnotationCategory[] => {
    if (id === null) return []
    if (preset !== 'NONE') return [{ id, preset }]
    if (!custom?.label) return []
    const { label, color, customColor } = custom
    return [{ id, preset: null, label, color, ...(customColor && { customColor }) }]
  })
}

interface KiwiCategory {
  id: GUID
  preset: string
  custom?: { label: string; color: string; customColor?: Color }
}

/** The version Figma saves its categories under. */
const CATEGORIES_VERSION = 3

export function exportAnnotationCategories(categories: readonly AnnotationCategory[]) {
  return {
    version: CATEGORIES_VERSION,
    items: categories.flatMap((category): KiwiCategory[] => {
      const id = guidOf(category.id)
      if (!id) return []
      if (category.preset !== null) return [{ id, preset: category.preset }]
      const { label, color, customColor } = category
      return [{ id, preset: 'NONE', custom: { label, color, ...(customColor && { customColor }) } }]
    })
  }
}

const OPPOSITE_SIDES: Readonly<Record<MeasurementSide, MeasurementSide>> = {
  TOP: 'BOTTOM',
  BOTTOM: 'TOP',
  LEFT: 'RIGHT',
  RIGHT: 'LEFT'
}

/**
 * A page's measurements. `layerOf` names the layer a record became; an end whose layer is not
 * there keeps the record's GUID, so saving writes it back.
 */
export function importMeasurements(
  value: unknown,
  graph: SceneGraph,
  layerOf: (sourceId: string) => string | undefined
): LayerMeasurement[] {
  return entries(measurementSchema, value).flatMap((saved): LayerMeasurement[] => {
    const { id, fromNode, fromNodeSide } = saved
    const path = (saved.toNodeStablePath?.guids ?? []).map((guid) => guidToString(guid))
    const target = saved.toNode ?? path.at(-1)
    if (id === null || fromNode === null || !target) return []
    const [owner, ...inside] = path
    const copy =
      owner && inside.length > 0 ? instanceLayerId(layerOf(owner) ?? owner, inside) : undefined
    return [
      {
        id,
        start: { nodeId: layerOf(fromNode) ?? fromNode, side: fromNodeSide },
        end: {
          nodeId: copy && graph.getNode(copy) ? copy : (layerOf(target) ?? target),
          side: saved.toSameSide ? fromNodeSide : OPPOSITE_SIDES[fromNodeSide]
        },
        offset:
          saved.outerOffsetFixed === 0
            ? { type: 'INNER', relative: saved.innerOffsetRelative }
            : { type: 'OUTER', fixed: saved.outerOffsetFixed },
        freeText: saved.freeText ?? '',
        ...(path.length > 0 && { figEndPath: path })
      }
    ]
  })
}

/** `measurements` as a page's record saves them, but for those on layers without a record. */
export function exportMeasurements(
  measurements: readonly LayerMeasurement[],
  guidOfLayer: (nodeId: string) => GUID | undefined
) {
  const layerGuid = (nodeId: string) => guidOfLayer(nodeId) ?? guidOf(nodeId)
  return measurements.flatMap(({ id, start, end, offset, freeText, figEndPath }) => {
    const guid = guidOf(id)
    const from = layerGuid(start.nodeId)
    // A copy inside an instance is saved by the path to it.
    const address = parseInstanceLayerId(end.nodeId)
    const path = figEndPath ?? (address ? [address.owner, ...address.path] : [end.nodeId])
    const guids = path.flatMap((segment) => layerGuid(segment) ?? [])
    const to = guids.at(-1)
    if (!guid || !from || !to || guids.length !== path.length) return []
    if (measurementAxis(start.side) !== measurementAxis(end.side)) return []
    return [
      {
        id: guid,
        fromNode: from,
        toNode: to,
        fromNodeSide: start.side,
        toSameSide: start.side === end.side,
        innerOffsetRelative: offset.type === 'INNER' ? offset.relative : 0,
        outerOffsetFixed: offset.type === 'OUTER' ? offset.fixed : 0,
        toNodeStablePath: { guids },
        ...(freeText && { freeText })
      }
    ]
  })
}

/** Reads each page's measurements once the layers they name are there. */
export function linkMeasurements(
  graph: SceneGraph,
  pages: readonly { sourceId: string; properties: object }[],
  layerOf: (sourceId: string) => string | undefined
): void {
  for (const { sourceId, properties } of pages) {
    const page = graph.getNode(layerOf(sourceId) ?? '')
    if (!page || page.source.editedFields.includes('measurements')) continue
    const measurements = importMeasurements(Reflect.get(properties, 'measurements'), graph, layerOf)
    if (measurements.length === 0) continue
    // Reading what the file holds is no edit of it.
    graph.preserveSourceMetadataDuring(() => graph.updateNode(page.id, { measurements }))
  }
}
