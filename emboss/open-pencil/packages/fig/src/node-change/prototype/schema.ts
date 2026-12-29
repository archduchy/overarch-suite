import * as v from 'valibot'

import type { PrototypeNavigation, ScrollBehavior } from '@open-pencil/scene-graph/prototype'

import { guidSchema, variableDataSchema } from '../slides/schema'

const vectorSchema = v.object({ x: v.number(), y: v.number() })

const eventSchema = v.looseObject({
  interactionType: v.optional(v.string()),
  transitionTimeout: v.optional(v.number()),
  keyTrigger: v.optional(v.looseObject({ keyCodes: v.optional(v.array(v.number())) }))
})

export const actionSchema = v.looseObject({
  connectionType: v.optional(v.string()),
  connectionURL: v.optional(v.string()),
  openUrlInNewTab: v.optional(v.boolean()),
  transitionNodeID: v.optional(guidSchema),
  navigationType: v.optional(v.string()),
  transitionType: v.optional(v.string()),
  transitionDuration: v.optional(v.number()),
  easingType: v.optional(v.string()),
  easingFunction: v.optional(v.array(v.number())),
  transitionDurationVar: v.optional(variableDataSchema),
  easingVar: v.optional(variableDataSchema),
  transitionShouldSmartAnimate: v.optional(v.boolean()),
  transitionPreserveScroll: v.optional(v.boolean()),
  overlayRelativePosition: v.optional(vectorSchema),
  extraScrollOffset: v.optional(vectorSchema),
  // Read by themselves (`variables.ts`), so one that is broken leaves the others readable.
  targetVariableID: v.optional(v.unknown()),
  targetVariableValue: v.optional(v.unknown()),
  targetVariable: v.optional(v.unknown()),
  targetVariableData: v.optional(v.unknown()),
  targetVariableSetID: v.optional(v.unknown()),
  targetVariableModeID: v.optional(v.unknown()),
  targetVariableSetKey: v.optional(v.unknown()),
  variableSetTargetExtensionId: v.optional(v.unknown()),
  conditions: v.optional(v.unknown()),
  conditionalActions: v.optional(v.unknown())
})

/** The blocks of an if and its else; what they hold is read block by block. */
export const blocksSchema = v.array(
  v.looseObject({
    actions: v.optional(v.array(v.unknown()), []),
    condition: v.optional(v.unknown())
  })
)

/** One of a record's `prototypeInteractions`, with the fields this model does not read kept. */
export const interactionSchema = v.looseObject({
  id: v.optional(guidSchema),
  isDeleted: v.optional(v.boolean()),
  event: v.optional(eventSchema, {}),
  actions: v.optional(v.array(actionSchema), [])
})

export type EventRecord = v.InferOutput<typeof eventSchema>
export type ActionRecord = v.InferOutput<typeof actionSchema>
export type InteractionRecord = v.InferOutput<typeof interactionSchema>

/** What Figma's files call each way of going to a layer. */
export const NAVIGATION_RECORDS = {
  NAVIGATE: 'NAVIGATE',
  OVERLAY: 'OVERLAY',
  SWAP: 'SWAP',
  SCROLL_TO: 'SCROLL_TO',
  CHANGE_TO: 'SWAP_STATE'
} as const satisfies Record<PrototypeNavigation, string>

export const SCROLL_BEHAVIOR_RECORDS = {
  SCROLLS: 'SCROLLS',
  FIXED: 'FIXED_WHEN_CHILD_OF_SCROLLING_FRAME',
  STICKY: 'STICKY_SCROLLS'
} as const satisfies Record<ScrollBehavior, string>

/** The model's name for what a file calls `record`, or undefined for one it does not have. */
export function nameOf<K extends string>(
  names: Readonly<Record<K, string>>,
  record: unknown
): K | undefined {
  for (const name in names) if (names[name] === record) return name
  return undefined
}

/** `value` when it is one of `options`. */
export function oneOf<T extends string>(options: readonly T[], value: unknown): T | undefined {
  return options.find((option) => option === value)
}
