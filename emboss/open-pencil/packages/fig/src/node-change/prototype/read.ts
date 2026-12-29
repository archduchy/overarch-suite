import * as v from 'valibot'

import type { NodeChange } from '@open-pencil/kiwi/fig/codec'
import { guidToString } from '@open-pencil/kiwi/fig/guid'
import type { SceneNode } from '@open-pencil/scene-graph'
import {
  OVERLAY_POSITIONS,
  POINTER_TRIGGERS,
  MAX_ACTION_DEPTH,
  PROTOTYPE_TRANSITION_STYLES,
  SCROLL_DIRECTIONS,
  type OverlaySettings,
  type PrototypeAction,
  type PrototypeBlock,
  type PrototypeConditional,
  type PrototypeFlowStart,
  type PrototypeInteraction,
  type PrototypeTransition,
  type PrototypeTrigger
} from '@open-pencil/scene-graph/prototype'

import { float32Decimal } from '../basics'
import { easingFromAction, variableOf } from '../slides/motion'
import {
  actionSchema,
  blocksSchema,
  interactionSchema,
  nameOf,
  NAVIGATION_RECORDS,
  oneOf,
  SCROLL_BEHAVIOR_RECORDS,
  type ActionRecord,
  type EventRecord,
  type InteractionRecord
} from './schema'
import { setModeOf, setVariableOf, valueOf } from './variables'

/** The fields a layer's record keeps its prototype in, as the model has them. */
export type PrototypeProps = Pick<
  SceneNode,
  'interactions' | 'flowStart' | 'scrollDirection' | 'scrollBehavior' | 'overlaySettings'
>

/** Names older files use for triggers that Figma has renamed. */
const FORMER_TRIGGERS: Readonly<Record<string, string>> = {
  MOUSE_IN: 'MOUSE_ENTER',
  MOUSE_OUT: 'MOUSE_LEAVE'
}

/** The trigger a record's event names; undefined for a record Figma left without one. */
function triggerOf(event: EventRecord): PrototypeTrigger | undefined {
  const { interactionType: kind } = event
  if (!kind || kind === 'NONE') return undefined
  const delay = event.transitionTimeout ? float32Decimal(event.transitionTimeout) : 0
  if (kind === 'ON_KEY_DOWN') {
    return { type: 'ON_KEY_DOWN', keyCodes: [...(event.keyTrigger?.keyCodes ?? [])] }
  }
  if (kind === 'AFTER_TIMEOUT') return { type: 'AFTER_TIMEOUT', delay }
  const type = oneOf(POINTER_TRIGGERS, FORMER_TRIGGERS[kind] ?? kind)
  if (!type) return { type: 'OTHER', kind }
  return delay > 0 ? { type, delay } : { type }
}

function transitionOf(record: ActionRecord): PrototypeTransition {
  const durationVariableId = variableOf(record.transitionDurationVar)
  const easingVariableId = variableOf(record.easingVar)
  return {
    style: oneOf(PROTOTYPE_TRANSITION_STYLES, record.transitionType) ?? 'NONE',
    duration: float32Decimal(record.transitionDuration ?? 0.3),
    easing: easingFromAction(record.easingType, record.easingFunction),
    ...(durationVariableId && { durationVariableId }),
    ...(easingVariableId && { easingVariableId }),
    ...(record.transitionShouldSmartAnimate && { matchLayers: true })
  }
}

function offsetOf(offset: ActionRecord['extraScrollOffset']) {
  if (!offset || (offset.x === 0 && offset.y === 0)) return undefined
  return { x: float32Decimal(offset.x), y: float32Decimal(offset.y) }
}

/** An action as the file wrote it, for one the model has no form for. */
function keptAction(record: ActionRecord): PrototypeAction {
  const kind = record.connectionType ?? 'INTERNAL_NODE'
  return { type: 'OTHER', kind, data: structuredClone(record) }
}

function linkOf(record: ActionRecord): PrototypeAction {
  const navigation = nameOf(NAVIGATION_RECORDS, record.navigationType ?? 'NAVIGATE')
  if (!navigation) return keptAction(record)
  const overlayOffset = offsetOf(record.overlayRelativePosition)
  const scrollOffset = offsetOf(record.extraScrollOffset)
  return {
    type: 'NODE',
    targetId: record.transitionNodeID ? guidToString(record.transitionNodeID) : null,
    navigation,
    transition: transitionOf(record),
    ...(record.transitionPreserveScroll && { preserveScroll: true }),
    ...(overlayOffset && { overlayOffset }),
    ...(scrollOffset && { scrollOffset })
  }
}

/** One block of a conditional, or undefined when a part of it cannot be read. */
function blockOf(
  block: v.InferOutput<typeof blocksSchema>[number],
  depth: number
): PrototypeBlock | undefined {
  const condition = valueOf(block.condition)
  const actions = v.safeParse(v.array(actionSchema), block.actions)
  if (condition === undefined || !actions.success) return undefined
  return { condition, actions: actions.output.map((action) => actionOf(action, depth + 1)) }
}

/** An if and its else; undefined when a part of it cannot be read, or it is nested too deep. */
function conditionalOf(record: ActionRecord, depth: number): PrototypeConditional | undefined {
  // Conditions held apart from their blocks are not modeled.
  if (depth >= MAX_ACTION_DEPTH || (Array.isArray(record.conditions) && record.conditions.length))
    return undefined
  const parsed = v.safeParse(blocksSchema, record.conditionalActions ?? [])
  if (!parsed.success) return undefined
  const blocks = parsed.output.flatMap((block) => blockOf(block, depth) ?? [])
  return blocks.length === parsed.output.length ? { type: 'CONDITIONAL', blocks } : undefined
}

/**
 * What one action of a record does, `depth` conditionals down. A link's target is the GUID of the
 * layer it goes to.
 */
export function actionOf(record: ActionRecord, depth = 0): PrototypeAction {
  switch (record.connectionType ?? (record.transitionNodeID ? 'INTERNAL_NODE' : 'NONE')) {
    case 'NONE':
      return { type: 'NONE' }
    case 'INTERNAL_NODE':
      return linkOf(record)
    case 'URL':
      return {
        type: 'URL',
        url: record.connectionURL ?? '',
        ...(record.openUrlInNewTab && { newTab: true })
      }
    case 'BACK':
      return { type: 'BACK' }
    case 'CLOSE':
      return { type: 'CLOSE' }
    case 'SET_VARIABLE':
      return setVariableOf(record) ?? keptAction(record)
    case 'SET_VARIABLE_MODE':
      return setModeOf(record) ?? keptAction(record)
    case 'CONDITIONAL':
      return conditionalOf(record, depth) ?? keptAction(record)
    default:
      return keptAction(record)
  }
}

/** A saved interaction and what it reads as, which is nothing for a deleted or empty one. */
export interface SavedInteraction {
  saved: unknown
  record?: InteractionRecord
  interaction?: PrototypeInteraction
}

/**
 * A record's `prototypeInteractions`, in order. Figma leaves entries without a trigger behind,
 * and marks the ones an instance removed from its component as deleted; neither is one the layer
 * has, but both are written back.
 */
export function savedInteractions(value: unknown): SavedInteraction[] {
  if (!Array.isArray(value)) return []
  return value.map((saved: unknown, index) => {
    const parsed = v.safeParse(interactionSchema, saved)
    if (!parsed.success) return { saved }
    const record = parsed.output
    const trigger = triggerOf(record.event)
    if (record.isDeleted || !trigger) return { saved, record }
    const interaction: PrototypeInteraction = {
      id: record.id ? guidToString(record.id) : String(index),
      trigger,
      actions: record.actions.map((action) => actionOf(action))
    }
    return { saved, record, interaction }
  })
}

function flowStartOf(value: unknown): PrototypeFlowStart | null {
  const parsed = v.safeParse(
    v.object({
      name: v.string(),
      description: v.optional(v.string(), ''),
      position: v.optional(v.string())
    }),
    value
  )
  if (!parsed.success) return null
  const { name, description, position } = parsed.output
  return { name, description, ...(position && { position }) }
}

const appearanceSchema = v.object({
  backgroundType: v.literal('SOLID_COLOR'),
  backgroundColor: v.object({ r: v.number(), g: v.number(), b: v.number(), a: v.number() })
})

function overlayOf(nc: NodeChange): OverlaySettings | null {
  const position = oneOf(OVERLAY_POSITIONS, nc.overlayPositionType)
  const closeOnClickOutside = nc.overlayBackgroundInteraction === 'CLOSE_ON_CLICK_OUTSIDE'
  const appearance = v.safeParse(appearanceSchema, nc.overlayBackgroundAppearance)
  if (!position && !closeOnClickOutside && !appearance.success) return null
  return {
    position: position ?? 'CENTER',
    closeOnClickOutside,
    background: appearance.success ? appearance.output.backgroundColor : null
  }
}

/** What a layer's record says of its prototype. Links name layers by GUID until they are linked. */
export function extractPrototype(nc: NodeChange): PrototypeProps {
  return {
    // What moves a deck on to its next slide is the slide's transition, not a link of its own.
    interactions:
      nc.type === 'SLIDE'
        ? []
        : savedInteractions(nc.prototypeInteractions).flatMap(
            ({ interaction }) => interaction ?? []
          ),
    flowStart: flowStartOf(nc.prototypeStartingPoint),
    scrollDirection: oneOf(SCROLL_DIRECTIONS, nc.scrollDirection) ?? 'NONE',
    scrollBehavior: nameOf(SCROLL_BEHAVIOR_RECORDS, nc.scrollBehavior) ?? 'SCROLLS',
    overlaySettings: overlayOf(nc)
  }
}
