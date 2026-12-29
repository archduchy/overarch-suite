import * as v from 'valibot'

import { ANNOTATION_COLORS, MEASUREMENT_SIDES } from '@open-pencil/scene-graph/annotations'
import { colorSchema } from '@open-pencil/scene-graph/color'
import { MOTION_PRESET_KINDS } from '@open-pencil/scene-graph/motion'
import { fillSchema as anyFillSchema } from '@open-pencil/scene-graph/paints'
import { finiteNumberSchema, vectorSchema } from '@open-pencil/scene-graph/primitives'
import { MAX_SIDE_WIDTH } from '@open-pencil/scene-graph/stroke-widths'
import { easingSchema } from '@open-pencil/scene-graph/variables'

import { recordSchema } from '../schema'

/** One of a fixed set of names; a name that is not in it reads as the usual one. */
export const nameSchema = v.pipe(v.string(), v.regex(/^[A-Z][A-Z0-9_]{0,63}$/))

/** More corners, tracks, or lines than any design has, past which drawing them takes minutes. */
export const MOST_DRAWN = 10_000

const optionalStringSchema = v.optional(v.string())
const optionalNumberSchema = v.optional(finiteNumberSchema)
const optionalBooleanSchema = v.optional(v.boolean())
const optionalNameSchema = v.optional(nameSchema)
const optionalColorSchema = v.optional(colorSchema)
const optionalVectorSchema = v.optional(vectorSchema)
const nullishStringSchema = v.nullish(v.string())
const nullishNumberSchema = v.nullish(finiteNumberSchema)

const guidSchema = v.looseObject({ sessionID: finiteNumberSchema, localID: finiteNumberSchema })
export const rectSchema = v.object({
  x: finiteNumberSchema,
  y: finiteNumberSchema,
  width: finiteNumberSchema,
  height: finiteNumberSchema
})
/** What a layer's place and size were worked out to be, or some of it. */
export const partOfRectSchema = v.looseObject({
  x: optionalNumberSchema,
  y: optionalNumberSchema,
  width: optionalNumberSchema,
  height: optionalNumberSchema
})
/** A name for each of some things, by their IDs. */
export const stringsSchema = v.pipe(recordSchema, v.record(v.string(), v.string()))
export const numbersSchema = v.pipe(recordSchema, v.record(v.string(), optionalNumberSchema))
export const listed = (schema: v.GenericSchema) => v.optional(v.array(schema))

export const lengthSchema = v.looseObject({ value: finiteNumberSchema, unit: nameSchema })
/** Pictures and clips go by the digest of their bytes, which a file holds as bytes. */
const hashSchema = v.nullish(v.pipe(v.string(), v.regex(/^(?:[0-9a-f]{2})*$/i)))
const shaderFields = {
  customEffectId: nullishStringSchema,
  customEffectAssetRef: v.optional(
    v.looseObject({ key: v.string(), version: optionalStringSchema })
  ),
  componentPropAssignments: listed(recordSchema)
}

export const fillSchema = v.looseObject({
  ...anyFillSchema.entries,
  ...shaderFields,
  blendMode: optionalNameSchema,
  imageHash: hashSchema,
  videoHash: hashSchema,
  animatedImageHash: hashSchema,
  animationFrame: optionalNumberSchema,
  imageScaleMode: optionalNameSchema,
  imageRotation: optionalNumberSchema,
  filters: v.optional(numbersSchema),
  videoPlayback: v.optional(
    v.looseObject({
      autoplay: optionalBooleanSchema,
      loop: optionalBooleanSchema,
      muted: optionalBooleanSchema,
      showControls: optionalBooleanSchema,
      startTimeMs: optionalNumberSchema,
      endTimeMs: optionalNumberSchema,
      playbackRate: optionalNumberSchema
    })
  ),
  videoTimeline: v.optional(
    v.looseObject({
      startTimeMs: optionalNumberSchema,
      endTimeMs: optionalNumberSchema,
      timelineOffsetUs: optionalNumberSchema,
      playbackDurationUs: optionalNumberSchema,
      loopPhaseOffsetUs: optionalNumberSchema,
      volume: optionalNumberSchema,
      mute: optionalBooleanSchema,
      sourceVideoDurationMs: optionalNumberSchema
    })
  ),
  sourceNodeId: nullishStringSchema,
  scale: optionalNumberSchema,
  spacing: optionalNumberSchema,
  patternTileType: optionalNameSchema,
  verticalAlignment: optionalNameSchema,
  horizontalAlignment: optionalNameSchema,
  noiseType: optionalNameSchema,
  density: optionalNumberSchema
})
const optionalFillsSchema = listed(fillSchema)
export const strokeSchema = v.looseObject({
  ...fillSchema.entries,
  weight: finiteNumberSchema,
  align: optionalNameSchema,
  cap: optionalNameSchema,
  join: optionalNameSchema,
  dashPattern: listed(finiteNumberSchema)
})

export const effectSchema = v.looseObject({
  type: nameSchema,
  color: colorSchema,
  offset: vectorSchema,
  radius: finiteNumberSchema,
  spread: finiteNumberSchema,
  visible: v.boolean(),
  ...shaderFields,
  blendMode: optionalNameSchema,
  showShadowBehindNode: optionalBooleanSchema,
  glass: v.optional(
    v.looseObject({
      refraction: finiteNumberSchema,
      depth: finiteNumberSchema,
      lightAngle: finiteNumberSchema,
      lightIntensity: finiteNumberSchema,
      dispersion: finiteNumberSchema
    })
  ),
  progressive: v.optional(
    v.looseObject({
      startRadius: finiteNumberSchema,
      startOffset: vectorSchema,
      endOffset: vectorSchema
    })
  ),
  noise: v.optional(
    v.looseObject({
      noiseType: nameSchema,
      noiseSize: vectorSchema,
      density: finiteNumberSchema,
      secondaryColor: optionalColorSchema,
      opacity: optionalNumberSchema,
      seed: optionalNumberSchema
    })
  ),
  texture: v.optional(
    v.looseObject({ noiseSize: vectorSchema, clipToShape: v.boolean(), seed: optionalNumberSchema })
  ),
  shader: v.optional(v.looseObject({ image: v.string() }))
})

const drawnCountSchema = v.nullish(
  v.pipe(finiteNumberSchema, v.minValue(-MOST_DRAWN), v.maxValue(MOST_DRAWN))
)
export const layoutGridSchema = v.looseObject({
  visible: optionalBooleanSchema,
  color: optionalColorSchema,
  pattern: optionalNameSchema,
  axis: optionalNameSchema,
  type: optionalNameSchema,
  alignment: optionalNameSchema,
  count: drawnCountSchema,
  numSections: drawnCountSchema,
  sectionSize: nullishNumberSchema,
  gutterSize: nullishNumberSchema,
  offset: nullishNumberSchema
})
export const gridTrackSchema = v.looseObject({ sizing: nameSchema, value: finiteNumberSchema })
export const gridPositionSchema = v.looseObject({
  column: drawnCountSchema,
  row: drawnCountSchema,
  columnSpan: drawnCountSchema,
  rowSpan: drawnCountSchema
})
export const guideSchema = v.looseObject({
  id: v.string(),
  axis: v.picklist(['x', 'y']),
  position: finiteNumberSchema,
  figGuid: v.optional(guidSchema)
})
export const relativeSizeSchema = v.looseObject({
  percent: finiteNumberSchema,
  basis: nameSchema
})

export const fontVariationSchema = v.looseObject({ axis: v.string(), value: finiteNumberSchema })
export const fontFeatureSchema = v.looseObject({ tag: v.string(), enabled: v.boolean() })
export const styleRunSchema = v.looseObject({
  start: finiteNumberSchema,
  length: finiteNumberSchema,
  style: v.looseObject({
    fontWeight: optionalNumberSchema,
    italic: optionalBooleanSchema,
    fontStyle: nullishStringSchema,
    textDecoration: optionalNameSchema,
    textDecorationStyle: optionalNameSchema,
    textDecorationThickness: nullishNumberSchema,
    textDecorationFills: optionalFillsSchema,
    textDecorationSkipInk: optionalBooleanSchema,
    textUnderlineOffset: nullishNumberSchema,
    fontSize: optionalNumberSchema,
    fontFamily: optionalStringSchema,
    letterSpacing: v.optional(lengthSchema),
    lineHeight: v.nullish(lengthSchema),
    fills: optionalFillsSchema,
    fontVariations: listed(fontVariationSchema),
    opticalSizeFromFontSize: optionalBooleanSchema,
    fontFeatures: listed(fontFeatureSchema),
    textLanguage: nullishStringSchema,
    textCase: optionalNameSchema,
    hyperlink: v.nullish(v.looseObject({ type: nameSchema, value: v.string() })),
    textStyleId: nullishStringSchema,
    fillStyleId: nullishStringSchema,
    boundVariables: v.optional(stringsSchema)
  })
})
export const paragraphSchema = v.looseObject({
  listType: nameSchema,
  indentation: finiteNumberSchema,
  checked: optionalBooleanSchema,
  listSpacing: optionalNumberSchema,
  paragraphSpacing: optionalNumberSchema,
  paragraphIndent: optionalNumberSchema
})
export const glyphSchema = v.looseObject({
  firstCharacter: optionalNumberSchema,
  commandsBlob: v.optional(v.instance(Uint8Array)),
  x: optionalNumberSchema,
  y: optionalNumberSchema,
  fontSize: optionalNumberSchema,
  rotation: optionalNumberSchema,
  advance: optionalNumberSchema,
  scaleX: optionalNumberSchema,
  scaleY: optionalNumberSchema,
  emojiCodePoints: listed(finiteNumberSchema),
  emojiImageSet: optionalNameSchema
})

const indexSchema = v.pipe(v.number(), v.safeInteger(), v.minValue(0))
export const vectorNetworkSchema = v.pipe(
  v.looseObject({
    vertices: v.array(
      v.looseObject({
        x: finiteNumberSchema,
        y: finiteNumberSchema,
        strokeCap: optionalNameSchema,
        strokeJoin: optionalNameSchema,
        cornerRadius: optionalNumberSchema,
        handleMirroring: optionalNameSchema
      })
    ),
    segments: v.array(
      v.looseObject({
        start: indexSchema,
        end: indexSchema,
        tangentStart: vectorSchema,
        tangentEnd: vectorSchema
      })
    ),
    regions: v.array(
      v.looseObject({
        windingRule: optionalNameSchema,
        loops: v.array(v.array(indexSchema)),
        fills: optionalFillsSchema,
        fillStyleId: nullishStringSchema
      })
    )
  }),
  v.check(
    ({ vertices, segments, regions }) =>
      segments.every(({ start, end }) => start < vertices.length && end < vertices.length) &&
      regions.every(({ loops }) => loops.every((loop) => loop.every((at) => at < segments.length)))
  )
)
export const pathSchema = v.looseObject({
  windingRule: nameSchema,
  commandsBlob: v.instance(Uint8Array)
})
export const textPathSchema = v.looseObject({
  network: vectorNetworkSchema,
  normalizedSize: vectorSchema,
  tValue: finiteNumberSchema,
  forward: v.boolean(),
  startSegment: v.optional(indexSchema)
})
export const arcSchema = v.looseObject({
  startingAngle: finiteNumberSchema,
  endingAngle: finiteNumberSchema,
  innerRadius: finiteNumberSchema
})
const sideWidthSchema = v.pipe(finiteNumberSchema, v.minValue(0), v.maxValue(MAX_SIDE_WIDTH))
export const widthPointSchema = v.strictObject({
  position: v.pipe(finiteNumberSchema, v.minValue(0), v.maxValue(1)),
  ascent: sideWidthSchema,
  descent: sideWidthSchema,
  segmentId: indexSchema
})

export const connectorEndSchema = v.looseObject({
  nodeId: v.nullable(v.string()),
  magnet: nameSchema,
  position: vectorSchema
})
export const controlPointSchema = v.looseObject({ position: vectorSchema, direction: nameSchema })
export const curveHandlesSchema = v.strictTuple([vectorSchema, vectorSchema])
export const labelPositionSchema = v.looseObject({
  section: nameSchema,
  offset: finiteNumberSchema,
  offAxis: nameSchema
})

export const annotationSchema = v.looseObject({
  text: v.string(),
  properties: v.array(v.string()),
  categoryId: v.nullable(v.string()),
  figRichText: optionalStringSchema,
  figOffset: optionalVectorSchema
})
export const annotationCategorySchema = v.union([
  v.looseObject({ id: v.string(), preset: nameSchema }),
  v.looseObject({
    id: v.string(),
    preset: v.null(),
    label: v.string(),
    color: v.picklist(ANNOTATION_COLORS),
    customColor: optionalColorSchema
  })
])
const measuredEndSchema = v.looseObject({
  nodeId: v.string(),
  side: v.picklist(MEASUREMENT_SIDES)
})
export const measurementSchema = v.looseObject({
  id: v.string(),
  start: measuredEndSchema,
  end: measuredEndSchema,
  offset: v.variant('type', [
    v.looseObject({ type: v.literal('INNER'), relative: finiteNumberSchema }),
    v.looseObject({ type: v.literal('OUTER'), fixed: finiteNumberSchema })
  ]),
  freeText: v.string(),
  figEndPath: listed(v.string())
})

export const propertyDefinitionSchema = v.looseObject({
  id: v.string(),
  name: v.string(),
  type: v.picklist(['VARIANT', 'TEXT', 'BOOLEAN', 'INSTANCE_SWAP', 'SLOT']),
  defaultValue: v.string(),
  variantOptions: listed(v.string()),
  preferredValues: listed(v.string()),
  description: optionalStringSchema,
  slotSettings: v.optional(
    v.looseObject({
      minChildren: optionalNumberSchema,
      maxChildren: optionalNumberSchema,
      allowPreferredValuesOnly: v.boolean(),
      displayEmptyByDefault: v.boolean(),
      stretchChildOnInsert: v.boolean()
    })
  )
})
export const propertyReferenceSchema = v.looseObject({ propertyId: v.string(), field: nameSchema })
export const variantSpecSchema = v.looseObject({ propDefId: v.string(), value: v.string() })
export const librarySourceSchema = v.looseObject({
  identity: v.looseObject({
    libraryId: v.string(),
    assetKey: v.string(),
    revisionId: v.string()
  }),
  sourceNodeId: v.nullable(v.string()),
  readOnly: v.boolean(),
  contentHash: optionalStringSchema
})

export const symbolLinkSchema = v.looseObject({
  uri: v.string(),
  displayName: optionalStringSchema,
  displayText: optionalStringSchema
})
export const exportSettingSchema = v.looseObject({
  scale: finiteNumberSchema,
  format: v.string(),
  suffix: optionalStringSchema,
  size: v.optional(v.looseObject({ type: nameSchema, value: finiteNumberSchema })),
  contentsOnly: optionalBooleanSchema,
  useAbsoluteBounds: optionalBooleanSchema,
  colorProfile: optionalNameSchema,
  svgOutlineText: optionalBooleanSchema,
  svgIdAttribute: optionalBooleanSchema,
  svgSimplifyStroke: optionalBooleanSchema
})
export const pluginDataSchema = v.object({
  pluginId: v.string(),
  key: v.string(),
  value: v.string()
})
export const relaunchSchema = v.looseObject({
  pluginId: v.string(),
  command: v.string(),
  message: optionalStringSchema,
  isDeleted: optionalBooleanSchema
})

const timedFields = {
  duration: finiteNumberSchema,
  easing: easingSchema,
  durationVariableId: optionalStringSchema,
  easingVariableId: optionalStringSchema
}
/** Far more than anyone says about a slide. A file holds a long record for each line of it. */
const MAX_NOTES_LENGTH = 1_000_000
const MAX_NOTES_LINES = 50_000

export const slideSchema = v.looseObject({
  skipped: v.boolean(),
  notes: v.pipe(
    v.string(),
    v.maxLength(MAX_NOTES_LENGTH),
    v.check((notes) => notes.split('\n', MAX_NOTES_LINES + 1).length <= MAX_NOTES_LINES)
  ),
  transition: v.nullable(
    v.looseObject({
      ...timedFields,
      style: nameSchema,
      timing: v.looseObject({
        type: nameSchema,
        delay: optionalNumberSchema,
        delayVariableId: optionalStringSchema
      })
    })
  )
})
export const animationSchema = v.looseObject({
  ...timedFields,
  style: nameSchema,
  phase: nameSchema,
  trigger: nameSchema,
  order: finiteNumberSchema
})
export const flowStartSchema = v.looseObject({
  name: v.string(),
  description: v.string(),
  position: optionalStringSchema
})
export const overlaySchema = v.looseObject({
  position: nameSchema,
  closeOnClickOutside: v.boolean(),
  background: v.nullable(colorSchema)
})
export const keyframeTrackSchema = v.looseObject({
  operation: nameSchema,
  keyframes: v.array(
    v.looseObject({
      time: finiteNumberSchema,
      value: v.variant('type', [
        v.object({ type: v.literal('FLOAT'), value: finiteNumberSchema }),
        v.object({ type: v.literal('COLOR'), value: colorSchema }),
        v.object({ type: v.literal('VECTOR'), value: vectorSchema }),
        v.object({ type: v.literal('BOOLEAN'), value: v.boolean() }),
        v.object({ type: v.literal('PATH'), value: vectorNetworkSchema })
      ]),
      easing: easingSchema,
      easingVariableId: optionalStringSchema
    })
  )
})
export const motionPresetSchema = v.looseObject({
  id: optionalStringSchema,
  kind: v.picklist(MOTION_PRESET_KINDS),
  settings: v.pipe(
    recordSchema,
    v.record(v.string(), v.union([v.string(), finiteNumberSchema, v.boolean(), easingSchema]))
  ),
  offset: finiteNumberSchema
})
/** A file counts a timeline in microseconds, in 64 bits; no design plays for eleven days. */
const MOST_SECONDS = 1_000_000
export const timelineSchema = v.looseObject({
  duration: v.pipe(finiteNumberSchema, v.minValue(0), v.maxValue(MOST_SECONDS)),
  autoplay: v.boolean(),
  loop: v.boolean(),
  muted: v.boolean()
})
