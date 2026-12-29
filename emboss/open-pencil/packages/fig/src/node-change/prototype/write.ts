import { isEqual, omit } from 'es-toolkit'
import * as v from 'valibot'

import type { GUID } from '@open-pencil/kiwi/fig'
import { getCompiledSchema, isCodecReady } from '@open-pencil/kiwi/fig/codec'
import { guidToString } from '@open-pencil/kiwi/fig/guid'
import type { SceneNode } from '@open-pencil/scene-graph'
import { instanceLayerSource } from '@open-pencil/scene-graph/instances'
import {
  mapLinkTargets,
  mapPrototypeVariables,
  type PrototypeAction,
  type PrototypeConditional,
  type PrototypeInteraction,
  type PrototypeLink,
  type PrototypeTrigger
} from '@open-pencil/scene-graph/prototype'
import { isMemoryShortage } from '@open-pencil/std/errors'
import { isRecord } from '@open-pencil/std/records'

import {
  claimNewGuid,
  getOrCreateNodeGuid,
  parseGuidOrNull,
  type KiwiNodeChange,
  type SceneNodeToKiwiContext
} from '../export/context'
import { easingActionFields, variableRecord } from '../slides/motion'
import { actionOf, savedInteractions, type SavedInteraction } from './read'
import {
  actionSchema,
  blocksSchema,
  NAVIGATION_RECORDS,
  SCROLL_BEHAVIOR_RECORDS,
  type ActionRecord,
  type EventRecord
} from './schema'
import { setModeFields, setVariableFields, valueRecord } from './variables'

interface Writer {
  context: SceneNodeToKiwiContext
  counter: { value: number }
}

/** `fields` over a saved record, dropping the ones now undefined. */
function over(
  saved: Readonly<Record<string, unknown>> | undefined,
  fields: Readonly<Record<string, unknown>>
): Record<string, unknown> {
  const unset = Object.keys(fields).filter((key) => fields[key] === undefined)
  return omit({ ...saved, ...fields }, unset)
}

function eventRecord(trigger: PrototypeTrigger, saved: EventRecord | undefined) {
  switch (trigger.type) {
    case 'OTHER':
      return over(saved, { interactionType: trigger.kind })
    case 'ON_KEY_DOWN':
      return over(saved, {
        interactionType: trigger.type,
        keyTrigger: over(saved?.keyTrigger, {
          keyCodes: trigger.keyCodes,
          triggerDevice: saved?.keyTrigger?.triggerDevice ?? 'KEYBOARD'
        }),
        transitionTimeout: undefined
      })
    case 'AFTER_TIMEOUT':
      return over(saved, {
        interactionType: trigger.type,
        transitionTimeout: trigger.delay,
        keyTrigger: undefined
      })
    default:
      return over(saved, {
        interactionType: trigger.type,
        transitionTimeout:
          trigger.delay ?? (saved?.transitionTimeout === undefined ? undefined : 0),
        keyTrigger: undefined
      })
  }
}

function linkRecord(
  { context, counter }: Writer,
  link: PrototypeLink,
  saved: ActionRecord | undefined
) {
  const { transition } = link
  const target = link.targetId ? getOrCreateNodeGuid(context, link.targetId, counter) : undefined
  return over(saved, {
    connectionType: 'INTERNAL_NODE',
    // A layer that is gone is left out, which Figma reads as a link to nothing.
    transitionNodeID: target,
    navigationType: NAVIGATION_RECORDS[link.navigation],
    transitionType: transition.style === 'NONE' ? 'INSTANT_TRANSITION' : transition.style,
    transitionDuration: transition.duration,
    easingFunction: undefined,
    ...easingActionFields(transition.easing),
    transitionDurationVar: variableRecord(context, transition.durationVariableId),
    easingVar: variableRecord(context, transition.easingVariableId),
    transitionShouldSmartAnimate: transition.matchLayers,
    transitionPreserveScroll: link.preserveScroll,
    overlayRelativePosition: link.overlayOffset,
    extraScrollOffset: link.scrollOffset
  })
}

/** What a condition that no file can hold is written as, so its block stays an if. */
const NEVER = { dataType: 'BOOLEAN', resolvedDataType: 'BOOLEAN', value: { boolValue: false } }

function conditionalRecord(
  writer: Writer,
  { blocks }: PrototypeConditional,
  saved: ActionRecord | undefined
) {
  const parsed = v.safeParse(blocksSchema, saved?.conditionalActions)
  const held = parsed.success ? parsed.output : []
  return over(saved, {
    connectionType: 'CONDITIONAL',
    conditionalActions: blocks.map(({ condition, actions }, index) => {
      const block = held.at(index)
      return over(block, {
        condition:
          condition === null
            ? undefined
            : (valueRecord(writer.context, condition, 'BOOLEAN') ?? NEVER),
        actions: actions.map((action, place) => {
          const before = v.safeParse(actionSchema, block?.actions.at(place))
          return actionRecord(writer, action, before.success ? before.output : undefined)
        })
      })
    })
  })
}

function actionRecord(
  writer: Writer,
  action: PrototypeAction,
  saved: ActionRecord | undefined
): Record<string, unknown> {
  // Another kind of action keeps nothing of the one that was in its place.
  const base = saved && actionOf(saved).type === action.type ? saved : undefined
  switch (action.type) {
    case 'NODE':
      return linkRecord(writer, action, base)
    case 'URL':
      return over(base, {
        connectionType: 'URL',
        connectionURL: action.url,
        openUrlInNewTab: action.newTab
      })
    case 'SET_VARIABLE':
      return over(base, {
        connectionType: action.type,
        ...setVariableFields(writer.context, action)
      })
    case 'SET_VARIABLE_MODE':
      return over(base, { connectionType: action.type, ...setModeFields(writer.context, action) })
    case 'CONDITIONAL':
      return conditionalRecord(writer, action, base)
    case 'OTHER':
      return { ...action.data }
    default:
      return over(base, { connectionType: action.type })
  }
}

/** The interactions of the layer an instance's layer is a copy of, which it starts from. */
function inheritedInteractions(
  context: SceneNodeToKiwiContext,
  node: SceneNode
): PrototypeInteraction[] {
  const layer = context.graph.getNode(node.id) ?? node
  const source =
    instanceLayerSource(context.graph, layer) ??
    (layer.componentId ? context.graph.getNode(layer.componentId) : undefined)
  return source?.interactions ?? []
}

/** The interactions as a record of `node` that nobody edited would read. */
function asSaved({ context, counter }: Writer, node: SceneNode): PrototypeInteraction[] {
  const linked = mapLinkTargets(node.interactions, (id) => {
    const guid = getOrCreateNodeGuid(context, id, counter)
    return guid ? guidToString(guid) : id
  })
  const written = (guids: ReadonlyMap<string, GUID> | undefined) => (id: string) => {
    const guid = guids?.get(id)
    return guid ? guidToString(guid) : id
  }
  return mapPrototypeVariables(linked, {
    variable: written(context.varIdToGuid),
    collection: written(context.collectionIdToGuid),
    mode: written(context.modeIdToGuid)
  })
}

/** Whether a file can hold an interaction: a name it has no number for would fail the whole save. */
function isWritable(record: unknown): boolean {
  if (!isCodecReady()) return true
  try {
    getCompiledSchema().encodeNodeChange({ prototypeInteractions: [record] })
    return true
  } catch (error) {
    if (isMemoryShortage(error)) throw error
    return false
  }
}

/** A record without the actions no file can hold, or none when the rest cannot be held either. */
function writable(record: unknown): unknown[] {
  if (isWritable(record)) return [record]
  if (!isRecord(record) || !Array.isArray(record.actions)) return []
  const actions = record.actions.map((action: unknown) =>
    isWritable({ actions: [action] }) ? action : { connectionType: 'NONE' }
  )
  const rest = { ...record, actions }
  return isWritable(rest) ? [rest] : []
}

function interactionRecords(writer: Writer, node: SceneNode): unknown[] {
  const saved = savedInteractions(node.source.fig.rawNodeFields.prototypeInteractions)
  const kept = saved.flatMap(({ interaction }) => interaction ?? [])
  const current = asSaved(writer, node)
  if (saved.length > 0 && isEqual(kept, current)) return saved.map((entry) => entry.saved)
  const byId = new Map<string, SavedInteraction>()
  for (const entry of saved) {
    if (entry.interaction) byId.set(entry.interaction.id, entry)
  }
  const records: unknown[] = node.interactions.map((interaction, index) => {
    const entry = byId.get(interaction.id)
    if (entry && isEqual(entry.interaction, current[index])) return entry.saved
    const { record } = entry ?? {}
    return {
      ...record,
      id:
        parseGuidOrNull(interaction.id) ??
        claimNewGuid(1, writer.counter, writer.context.assignedGuidValues),
      event: eventRecord(interaction.trigger, record?.event),
      actions: interaction.actions.map((action, place) =>
        actionRecord(writer, action, record?.actions[place])
      ),
      isDeleted: false,
      stateManagementVersion: record?.stateManagementVersion ?? 1
    }
  })
  // What the file held besides interactions the layer has, such as ones already removed.
  for (const entry of saved) if (!entry.interaction) records.push(entry.saved)
  return withRemoved(writer, node, records)
}

/** Marks what a component's layer does and its copy does not as removed, as Figma's files do. */
function withRemoved({ context }: Writer, node: SceneNode, records: unknown[]): unknown[] {
  const listed = new Set(
    savedInteractions(records).flatMap(({ record }) => (record?.id ? guidToString(record.id) : []))
  )
  const removed = inheritedInteractions(context, node).flatMap(({ id }) => {
    const guid = listed.has(id) ? null : parseGuidOrNull(id)
    return guid ? [{ id: guid, event: {}, actions: [], isDeleted: true }] : []
  })
  return removed.length > 0 ? [...records, ...removed] : records
}

/** The interactions and scrolling of a layer, which an instance's claims write too. */
export function serializeInteractions(
  context: SceneNodeToKiwiContext,
  node: SceneNode,
  nc: KiwiNodeChange,
  counter: { value: number }
): void {
  if (node.type !== 'SLIDE') {
    const interactions = interactionRecords({ context, counter }, node).flatMap((record) => {
      const kept = writable(record)
      if (kept[0] !== record) context.noteLeftOut?.({ name: node.name, field: 'interactions' })
      return kept
    })
    if (interactions.length > 0) nc.prototypeInteractions = interactions
  }
  if (node.scrollDirection !== 'NONE') nc.scrollDirection = node.scrollDirection
}

/** Writes what a layer does in a prototype as Figma reads it. */
export function serializePrototype(
  context: SceneNodeToKiwiContext,
  node: SceneNode,
  nc: KiwiNodeChange,
  counter: { value: number }
): void {
  serializeInteractions(context, node, nc, counter)
  if (node.flowStart) nc.prototypeStartingPoint = { position: '!', ...node.flowStart }
  if (node.scrollBehavior !== 'SCROLLS')
    nc.scrollBehavior = SCROLL_BEHAVIOR_RECORDS[node.scrollBehavior]
  const overlay = node.overlaySettings
  if (!overlay) return
  nc.overlayPositionType = overlay.position
  if (overlay.closeOnClickOutside) nc.overlayBackgroundInteraction = 'CLOSE_ON_CLICK_OUTSIDE'
  if (overlay.background) {
    nc.overlayBackgroundAppearance = {
      backgroundType: 'SOLID_COLOR',
      backgroundColor: overlay.background
    }
  }
}
