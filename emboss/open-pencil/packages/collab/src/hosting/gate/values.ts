import { isEqual } from 'es-toolkit/predicate'
import * as v from 'valibot'

import type { SharedStyleType } from '@open-pencil/scene-graph'
import { createDefaultNode } from '@open-pencil/scene-graph/node-defaults'
import { finiteNumberSchema, vectorSchema } from '@open-pencil/scene-graph/primitives'
import {
  prototypeBackgroundSchema,
  prototypeDeviceSchema,
  prototypeInteractionSchema
} from '@open-pencil/scene-graph/prototype'
import { MAX_WIDTH_POINTS } from '@open-pencil/scene-graph/stroke-widths'

import { recordSchema, sourceSchema } from './schema'
import * as shape from './shapes/schema'

/** Says what is wrong with a value, or null; `now` is what the document holds in its place. */
export type Check = (value: unknown, now: unknown) => string | null

const MAX_VALUE_DEPTH = 64
const MAX_KEY_LENGTH = 4096
/** Names that reach an object's inner workings instead of its fields. */
const UNSAFE_NAMES: ReadonlySet<string> = new Set(['__proto__', 'constructor', 'prototype'])

export const isSafeName = (name: string) =>
  name.length > 0 && name.length <= MAX_KEY_LENGTH && !UNSAFE_NAMES.has(name)

/**
 * How long the ID of a layer is at most. Every copy of the layer in an instance is named after it,
 * and those inside that one after all the layers above, so a long one would come back in each.
 */
const MAX_LAYER_ID_LENGTH = 128

/** Whether a new layer may go by `id`: one of its own, or the path of a copy in an instance. */
export const isLayerId = (id: string) =>
  isSafeName(id) && id.split(';').every((step) => step.length <= MAX_LAYER_ID_LENGTH)

/** Whether a value is plain data all the way down: what reading or copying it cannot turn into code. */
export function isPlainData(value: unknown, depth = 0): boolean {
  if (depth > MAX_VALUE_DEPTH) return false
  if (value === null || value === undefined) return true
  if (typeof value === 'number') return Number.isFinite(value)
  if (typeof value === 'string' || typeof value === 'boolean') return true
  if (typeof value !== 'object' || value instanceof Uint8Array) return value instanceof Uint8Array
  if (Array.isArray(value)) return value.every((item) => isPlainData(item, depth + 1))
  // Reading a shared value sets a key named `__proto__` as the object's prototype.
  if (Object.getPrototypeOf(value) !== Object.prototype) return false
  return Object.entries(value).every(
    ([key, item]) =>
      key.length <= MAX_KEY_LENGTH && !UNSAFE_NAMES.has(key) && isPlainData(item, depth + 1)
  )
}

const WRONG_KIND = 'It holds a value of the wrong kind'
const TOO_LARGE = 'It asks for more than can be drawn'

const shaped =
  (schema: v.GenericSchema): Check =>
  (value) =>
    v.is(schema, value) ? null : WRONG_KIND

const orNull =
  (check: Check): Check =>
  (value, now) =>
    value === null ? null : check(value, now)

/**
 * A list of items of one shape. A list is shared whole, so an odd item a file brought in, which
 * the document holds already, may stay in it.
 */
const listOf =
  (schema: v.GenericSchema): Check =>
  (value, now) => {
    if (!Array.isArray(value)) return WRONG_KIND
    const held: unknown[] = Array.isArray(now) ? now : []
    const fits = (item: unknown) => v.is(schema, item) || held.some((other) => isEqual(other, item))
    return value.every(fits) ? null : WRONG_KIND
  }

const number: Check = shaped(finiteNumberSchema)
const string: Check = shaped(v.string())
const boolean: Check = shaped(v.boolean())
const record: Check = shaped(recordSchema)
const records: Check = listOf(recordSchema)
const name: Check = shaped(shape.nameSchema)
const upTo =
  (most: number): Check =>
  (value) =>
    typeof value === 'number' && Number.isFinite(value) && Math.abs(value) <= most
      ? null
      : TOO_LARGE

const both =
  (first: Check, second: Check): Check =>
  (value, now) =>
    first(value, now) ?? second(value, now)

/** A list no longer than `most`, unless the document holds as long a one already. */
const countUpTo =
  (most: number): Check =>
  (value, now) =>
    !Array.isArray(value) || value.length <= Math.max(most, Array.isArray(now) ? now.length : 0)
      ? null
      : TOO_LARGE

const SHARED_STYLE_TYPES = ['FILL', 'TEXT', 'EFFECT', 'GRID'] satisfies SharedStyleType[]

/** Fields whose values are read or drawn without a look at their shape, and how each must look. */
const SHAPED_FIELDS: Readonly<Record<string, Check>> = {
  fills: listOf(shape.fillSchema),
  textDecorationFills: listOf(shape.fillSchema),
  strokes: listOf(shape.strokeSchema),
  effects: listOf(shape.effectSchema),
  layoutGrids: listOf(shape.layoutGridSchema),
  guides: listOf(shape.guideSchema),
  styleRuns: listOf(shape.styleRunSchema),
  textParagraphs: listOf(shape.paragraphSchema),
  fontVariations: listOf(shape.fontVariationSchema),
  fontFeatures: listOf(shape.fontFeatureSchema),
  dashPattern: listOf(finiteNumberSchema),
  variableWidthPoints: both(countUpTo(MAX_WIDTH_POINTS), listOf(shape.widthPointSchema)),
  gridTemplateColumns: listOf(shape.gridTrackSchema),
  gridTemplateRows: listOf(shape.gridTrackSchema),
  componentPropertyDefinitions: listOf(shape.propertyDefinitionSchema),
  componentPropertyReferences: listOf(shape.propertyReferenceSchema),
  componentPropertyAssignments: shaped(shape.stringsSchema),
  componentPropertyValues: shaped(shape.stringsSchema),
  variantPropSpecs: listOf(shape.variantSpecSchema),
  symbolLinks: listOf(shape.symbolLinkSchema),
  exportSettings: listOf(shape.exportSettingSchema),
  pluginData: listOf(shape.pluginDataSchema),
  pluginRelaunchData: listOf(shape.relaunchSchema),
  deletedFrom: listOf(v.string()),
  // What a conditional holds is checked as deep as one is played; one that is deeper is refused.
  interactions: listOf(prototypeInteractionSchema),
  flowStart: orNull(shaped(shape.flowStartSchema)),
  overlaySettings: orNull(shaped(shape.overlaySchema)),
  slide: orNull(shaped(shape.slideSchema)),
  animation: orNull(shaped(shape.animationSchema)),
  letterSpacing: shaped(shape.lengthSchema),
  lineHeight: orNull(shaped(shape.lengthSchema)),
  relativeWidth: orNull(shaped(shape.relativeSizeSchema)),
  relativeHeight: orNull(shaped(shape.relativeSizeSchema)),
  targetAspectRatio: orNull(shaped(vectorSchema)),
  derivedLayout: orNull(shaped(shape.partOfRectSchema)),
  vectorNetwork: orNull(shaped(shape.vectorNetworkSchema)),
  arcData: orNull(shaped(shape.arcSchema)),
  gridPosition: orNull(shaped(shape.gridPositionSchema)),
  connectorStart: orNull(shaped(shape.connectorEndSchema)),
  connectorEnd: orNull(shaped(shape.connectorEndSchema)),
  connectorControlPoints: listOf(shape.controlPointSchema),
  connectorCurveHandles: orNull(shaped(shape.curveHandlesSchema)),
  connectorLabelPosition: orNull(shaped(shape.labelPositionSchema)),
  derivedTextGlyphs: orNull(listOf(shape.glyphSchema)),
  textPathData: orNull(shaped(shape.textPathSchema)),
  textPathBox: orNull(shaped(shape.rectSchema)),
  pointCount: upTo(shape.MOST_DRAWN),
  prototypeDevice: orNull(shaped(prototypeDeviceSchema)),
  prototypeBackground: orNull(shaped(prototypeBackgroundSchema)),
  fillGeometry: listOf(shape.pathSchema),
  strokeGeometry: listOf(shape.pathSchema),
  annotations: listOf(shape.annotationSchema),
  annotationCategories: listOf(shape.annotationCategorySchema),
  measurements: listOf(shape.measurementSchema),
  boundVariables: shaped(shape.stringsSchema),
  variableModes: shaped(shape.stringsSchema),
  variableBindingScales: shaped(shape.numbersSchema),
  variableAssignmentScales: shaped(shape.numbersSchema),
  keyframeTracks: shaped(v.pipe(recordSchema, v.record(v.string(), shape.keyframeTrackSchema))),
  motionPresets: listOf(shape.motionPresetSchema),
  timeline: orNull(shaped(shape.timelineSchema)),
  librarySource: orNull(shaped(shape.librarySourceSchema)),
  sharedStyleType: orNull(shaped(v.picklist(SHARED_STYLE_TYPES))),
  source: shaped(sourceSchema),
  // Lengths are divided by it.
  componentScale: shaped(v.pipe(finiteNumberSchema, v.gtValue(0)))
}

const NULLABLE_STRINGS = [
  'fillStyleId',
  'strokeStyleId',
  'textStyleId',
  'effectStyleId',
  'gridStyleId',
  'styleOrderKey',
  'fontStyle',
  'textLanguage',
  'componentId',
  'componentKey',
  'sourceLibraryKey',
  'publishId',
  'overrideKey',
  'sharedSymbolVersion',
  'publishedVersion',
  'libraryLayerId',
  'status'
]
const NULLABLE_NUMBERS = [
  'textDecorationThickness',
  'textUnderlineOffset',
  'maxLines',
  'counterAxisSpacing',
  'minWidth',
  'maxWidth',
  'minHeight',
  'maxHeight',
  'derivedTextHeight'
]
/** Names a person or a font gives, which any text can be. */
const FREE_TEXT: ReadonlySet<string> = new Set([
  'id',
  'name',
  'text',
  'fontFamily',
  'symbolDescription'
])
/** What a layer holds that is never shared as a value of its own. */
const NOT_SHARED: ReadonlySet<string> = new Set([
  'parentId',
  'childIds',
  'textPicture',
  'instanceOverrides'
])

function checkByDefault(field: string, usual: unknown): Check {
  if (typeof usual === 'number') return number
  if (typeof usual === 'boolean') return boolean
  if (typeof usual === 'string') return FREE_TEXT.has(field) ? string : name
  if (Array.isArray(usual)) return records
  // One that is empty in a new layer holds a record, or nothing.
  return usual === null ? orNull(record) : record
}

/** How each field of a layer must look, from what a new layer holds in it. */
export const LAYER_FIELDS: ReadonlyMap<string, Check> = new Map<string, Check>([
  ...Object.entries(createDefaultNode(() => '', 'FRAME'))
    .filter(([field]) => !NOT_SHARED.has(field))
    .map(([field, usual]): [string, Check] => [field, checkByDefault(field, usual)]),
  ...NULLABLE_STRINGS.map((field): [string, Check] => [field, orNull(string)]),
  ...NULLABLE_NUMBERS.map((field): [string, Check] => [field, orNull(number)]),
  ['booleanOperation', name],
  ...Object.entries(SHAPED_FIELDS)
])
