import { sumBy } from 'es-toolkit/math'
import * as v from 'valibot'

import { finiteNumberSchema, vectorSchema } from '../primitives/schema'
import { easingSchema, variableValueSchema } from '../variables'
import { everyAction, MAX_ACTION_DEPTH } from './actions'
import {
  DEVICE_ROTATIONS,
  POINTER_TRIGGERS,
  PROTOTYPE_DEVICE_TYPES,
  PROTOTYPE_NAVIGATIONS,
  PROTOTYPE_TRANSITION_STYLES,
  type PrototypeAction,
  type PrototypeInteraction
} from './types'

/** The longest side a device's screen can have, past which nothing could be drawn of it. */
export const MAX_DEVICE_SIDE = 10_000

const deviceSideSchema = v.pipe(finiteNumberSchema, v.minValue(1), v.maxValue(MAX_DEVICE_SIDE))

/** A device as a page may hold it: nothing in it can stop a prototype from being drawn. */
export const prototypeDeviceSchema = v.strictObject({
  type: v.picklist(PROTOTYPE_DEVICE_TYPES),
  size: v.optional(v.strictObject({ width: deviceSideSchema, height: deviceSideSchema })),
  presetIdentifier: v.optional(v.pipe(v.string(), v.regex(/^[\w .()+-]{1,128}$/))),
  rotation: v.picklist(DEVICE_ROTATIONS)
})

const channelSchema = v.pipe(finiteNumberSchema, v.minValue(0), v.maxValue(1))

/** The color around a page's playing prototypes, as a page may hold it. */
export const prototypeBackgroundSchema = v.strictObject({
  r: channelSchema,
  g: channelSchema,
  b: channelSchema,
  a: channelSchema
})

/** More actions than a layer has use for, those inside conditionals counted. */
export const MAX_ACTIONS = 1000

const idSchema = v.nullable(v.string())
/** A name from a file for what this model does not know. */
const kindSchema = v.pipe(v.string(), v.maxLength(64))

const transitionSchema = v.looseObject({
  style: v.picklist(PROTOTYPE_TRANSITION_STYLES),
  duration: finiteNumberSchema,
  easing: easingSchema,
  durationVariableId: v.optional(v.string()),
  easingVariableId: v.optional(v.string()),
  matchLayers: v.optional(v.boolean())
})

/** Every action but a conditional, each field it is read by checked. */
const plainActionSchema = v.variant('type', [
  v.looseObject({ type: v.picklist(['NONE', 'BACK', 'CLOSE']) }),
  v.looseObject({
    type: v.literal('NODE'),
    targetId: idSchema,
    navigation: v.picklist(PROTOTYPE_NAVIGATIONS),
    transition: transitionSchema,
    preserveScroll: v.optional(v.boolean()),
    overlayOffset: v.optional(vectorSchema),
    scrollOffset: v.optional(vectorSchema)
  }),
  v.looseObject({
    type: v.literal('URL'),
    url: v.string(),
    newTab: v.optional(v.boolean())
  }),
  v.looseObject({
    type: v.literal('SET_VARIABLE'),
    variableId: idSchema,
    value: v.nullable(variableValueSchema)
  }),
  v.looseObject({
    type: v.literal('SET_VARIABLE_MODE'),
    collectionId: idSchema,
    modeId: idSchema
  }),
  v.looseObject({
    type: v.literal('OTHER'),
    kind: kindSchema,
    data: v.record(v.string(), v.unknown())
  })
])

type ActionSchema = v.GenericSchema<unknown, PrototypeAction>

/** The schema of an action that may hold conditionals `depth` deep, and no deeper. */
function actionSchemaOf(depth: number): ActionSchema {
  const actions: v.GenericSchema<unknown, PrototypeAction[]> = v.array(
    depth > 1 ? actionSchemaOf(depth - 1) : plainActionSchema
  )
  const conditionalSchema = v.looseObject({
    type: v.literal('CONDITIONAL'),
    blocks: v.array(v.looseObject({ condition: v.nullable(variableValueSchema), actions }))
  })
  return v.lazy((input) =>
    typeof input === 'object' && input !== null && 'type' in input && input.type === 'CONDITIONAL'
      ? conditionalSchema
      : plainActionSchema
  )
}

const triggerSchema = v.variant('type', [
  v.looseObject({ type: v.picklist(POINTER_TRIGGERS), delay: v.optional(finiteNumberSchema) }),
  v.looseObject({ type: v.literal('ON_KEY_DOWN'), keyCodes: v.array(finiteNumberSchema) }),
  v.looseObject({ type: v.literal('AFTER_TIMEOUT'), delay: finiteNumberSchema }),
  v.looseObject({ type: v.literal('OTHER'), kind: kindSchema })
])

/** How many actions an interaction holds, and blocks for them. */
const interactionSize = ({ actions }: Pick<PrototypeInteraction, 'actions'>): number =>
  sumBy([...everyAction(actions)], (action) =>
    action.type === 'CONDITIONAL' ? 1 + action.blocks.length : 1
  )

/**
 * An interaction as data from someone else may hold it: every action one the model knows, at every
 * depth a conditional may be, and no more of them than can be played.
 */
export const prototypeInteractionSchema: v.GenericSchema<unknown, PrototypeInteraction> = v.pipe(
  v.looseObject({
    id: v.string(),
    trigger: triggerSchema,
    actions: v.array(actionSchemaOf(MAX_ACTION_DEPTH))
  }),
  v.check((interaction) => interactionSize(interaction) <= MAX_ACTIONS, 'Too many actions')
)
