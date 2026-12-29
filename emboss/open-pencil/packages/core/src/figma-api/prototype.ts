import type {
  Action,
  ConditionalBlock,
  PageNode,
  Reaction,
  Transition,
  Trigger
} from '@figma/plugin-typings/plugin-api-standalone'
import { pick } from 'es-toolkit/object'
import { isEqual } from 'es-toolkit/predicate'
import * as v from 'valibot'

import { generateId, type Easing, type SceneGraph, type SceneNode } from '@open-pencil/scene-graph'
import {
  defaultPrototypeTransition,
  MAX_ACTION_DEPTH,
  pageFlows,
  POINTER_TRIGGERS,
  PROTOTYPE_NAVIGATIONS,
  SCROLL_DIRECTIONS,
  type PrototypeAction,
  type PrototypeConditional,
  type PrototypeInteraction,
  type PrototypeLink,
  type PrototypeSetMode,
  type PrototypeSetVariable,
  type PrototypeTransition,
  type PrototypeTrigger
} from '@open-pencil/scene-graph/prototype'
import {
  transitionDirection,
  transitionKind,
  transitionStyle,
  type MotionDirection
} from '@open-pencil/scene-graph/slides'
import {
  collectionHoldsMode,
  cubicBezierSchema,
  easingSpring,
  springSchema,
  VariableFormulaError
} from '@open-pencil/scene-graph/variables'

import {
  fieldAccessor,
  raw,
  updateNode,
  type NodeProxyInternals,
  type ProxyThis
} from '#core/figma-api/accessors/utils'
import { graphOf } from '#core/figma-api/graph'
import { atLeast, finiteNumberSchema } from '#core/figma-api/schema'
import { invalid, parseFigma, parseFigmaAt } from '#core/figma-api/validation'
import { figmaVariableData, storedVariableData } from '#core/figma-api/variables/data'
import { figmaEasing, storedEasing } from '#core/figma-api/variables/easing'

/** The layers Figma gives `overflowDirection`. */
const SCROLLING_TYPES: ReadonlySet<SceneNode['type']> = new Set([
  'FRAME',
  'COMPONENT',
  'COMPONENT_SET',
  'INSTANCE'
])

const seconds = atLeast(0)

/** Figma's plugin API names the way a transition moves by the side it moves to. */
const SIDES = { LEFT: 'LEFT', RIGHT: 'RIGHT', UP: 'TOP', DOWN: 'BOTTOM' } as const satisfies Record<
  MotionDirection,
  string
>
const DIRECTIONS = { LEFT: 'LEFT', RIGHT: 'RIGHT', TOP: 'UP', BOTTOM: 'DOWN' } as const

function pluginEasing(easing: Easing): Transition['easing'] {
  const spring = easingSpring(easing)
  const { type, easingFunctionCubicBezier } = figmaEasing(easing)
  // Figma's prototypes have no Hold, which a variable's easing may be.
  if (type === 'HOLD') return { type: 'LINEAR' }
  if (!spring) return { type, ...(easingFunctionCubicBezier ? { easingFunctionCubicBezier } : {}) }
  const { mass, stiffness, damping } = spring
  return { type, easingFunctionSpring: { mass, stiffness, damping, initialVelocity: 0 } }
}

function pluginTransition(transition: PrototypeTransition): Transition | null {
  const { style, duration, matchLayers = false } = transition
  if (style === 'NONE') return null
  const easing = pluginEasing(transition.easing)
  if (style === 'SCROLL_ANIMATE') return { type: style, easing, duration }
  const type = transitionKind(style)
  const direction = transitionDirection(style)
  if (type === 'NONE') return null
  if (type === 'SMART_ANIMATE' || type === 'DISSOLVE' || !direction)
    return { type: type === 'SMART_ANIMATE' ? type : 'DISSOLVE', easing, duration }
  return { type, direction: SIDES[direction], matchLayers, easing, duration }
}

function pluginSetVariable(
  graph: SceneGraph,
  { type, variableId, value }: PrototypeSetVariable
): Action {
  const variable = graph.variables.get(variableId ?? '')
  return {
    type,
    variableId: variable?.id ?? null,
    ...(value === null ? {} : { variableValue: figmaVariableData(graph, value, variable?.type) })
  }
}

function pluginConditional(
  graph: SceneGraph,
  { type, blocks }: PrototypeConditional
): Extract<Action, { type: 'CONDITIONAL' }> {
  return {
    type,
    conditionalBlocks: blocks.map(({ condition, actions }): ConditionalBlock => ({
      ...(condition === null ? {} : { condition: figmaVariableData(graph, condition, 'BOOLEAN') }),
      actions: pluginActions(graph, actions)
    }))
  }
}

/**
 * An action as the plugin API reads it. One the model keeps as the file had it, such as playing a
 * video, reads as its type alone, and stays as it is when it is set back in its place.
 */
function pluginAction(graph: SceneGraph, action: PrototypeAction): Action | null {
  switch (action.type) {
    case 'NONE':
      return null
    case 'BACK':
    case 'CLOSE':
      return { type: action.type }
    case 'URL':
      return { type: 'URL', url: action.url, openInNewTab: action.newTab ?? false }
    case 'SET_VARIABLE':
      return pluginSetVariable(graph, action)
    case 'SET_VARIABLE_MODE': {
      const { type, collectionId, modeId } = action
      return { type, variableCollectionId: collectionId, variableModeId: modeId }
    }
    case 'CONDITIONAL':
      return pluginConditional(graph, action)
    case 'OTHER':
      return { type: action.kind } as Action
    default: {
      const { targetId, navigation, transition, preserveScroll = false, overlayOffset } = action
      return {
        type: 'NODE',
        destinationId: targetId !== null && graph.getNode(targetId) ? targetId : null,
        navigation,
        transition: pluginTransition(transition),
        preserveScrollPosition: preserveScroll,
        resetScrollPosition: !preserveScroll,
        ...(overlayOffset ? { overlayRelativePosition: { ...overlayOffset } } : {})
      }
    }
  }
}

/** The actions as the plugin API lists them, which has none that does nothing. */
function pluginActions(graph: SceneGraph, actions: readonly PrototypeAction[]): Action[] {
  return actions.flatMap((action) => pluginAction(graph, action) ?? [])
}

function pluginTrigger(trigger: PrototypeTrigger): Trigger {
  switch (trigger.type) {
    case 'ON_CLICK':
    case 'ON_HOVER':
    case 'ON_PRESS':
      return { type: trigger.type }
    case 'DRAG':
      return { type: 'ON_DRAG' }
    case 'MOUSE_UP':
    case 'MOUSE_DOWN':
      return { type: trigger.type, delay: trigger.delay ?? 0 }
    case 'MOUSE_ENTER':
    case 'MOUSE_LEAVE':
      return { type: trigger.type, delay: trigger.delay ?? 0, deprecatedVersion: false }
    case 'AFTER_TIMEOUT':
      return { type: trigger.type, timeout: trigger.delay }
    case 'ON_KEY_DOWN':
      return { type: trigger.type, device: 'KEYBOARD', keyCodes: [...trigger.keyCodes] }
    default:
      return { type: trigger.kind } as Trigger
  }
}

function pluginReactions(graph: SceneGraph, node: SceneNode): readonly Reaction[] {
  return node.interactions.map((interaction) => {
    const actions = pluginActions(graph, interaction.actions)
    const action = actions.at(0)
    return { ...(action && { action }), actions, trigger: pluginTrigger(interaction.trigger) }
  })
}

const typedSchema = v.looseObject({ type: v.string() })
const reactionsSchema = v.array(
  v.looseObject({
    trigger: v.nullable(typedSchema),
    action: v.optional(typedSchema),
    actions: v.optional(v.array(typedSchema))
  })
)

const easingSchema = v.looseObject({
  type: v.string(),
  easingFunctionCubicBezier: v.optional(cubicBezierSchema),
  easingFunctionSpring: v.optional(v.looseObject(springSchema.entries))
})
const MOVING_TRANSITIONS = ['MOVE_IN', 'MOVE_OUT', 'PUSH', 'SLIDE_IN', 'SLIDE_OUT'] as const
const transitionSchema = v.looseObject({
  type: v.picklist(['DISSOLVE', 'SMART_ANIMATE', 'SCROLL_ANIMATE', ...MOVING_TRANSITIONS]),
  direction: v.optional(v.picklist(['LEFT', 'RIGHT', 'TOP', 'BOTTOM'])),
  matchLayers: v.optional(v.boolean()),
  easing: easingSchema,
  duration: seconds
})
const linkSchema = v.looseObject({
  type: v.literal('NODE'),
  destinationId: v.nullable(v.string()),
  navigation: v.picklist(PROTOTYPE_NAVIGATIONS),
  transition: v.nullable(transitionSchema),
  preserveScrollPosition: v.optional(v.boolean()),
  resetScrollPosition: v.optional(v.boolean()),
  overlayRelativePosition: v.optional(
    v.looseObject({ x: finiteNumberSchema, y: finiteNumberSchema })
  )
})
const urlSchema = v.looseObject({
  type: v.literal('URL'),
  url: v.string(),
  openInNewTab: v.optional(v.boolean())
})
const setVariableSchema = v.looseObject({
  type: v.literal('SET_VARIABLE'),
  variableId: v.nullable(v.string()),
  variableValue: v.optional(v.unknown())
})
const setModeSchema = v.looseObject({
  type: v.literal('SET_VARIABLE_MODE'),
  variableCollectionId: v.nullable(v.string()),
  variableModeId: v.nullable(v.string())
})
const conditionalSchema = v.looseObject({
  type: v.literal('CONDITIONAL'),
  conditionalBlocks: v.array(
    v.looseObject({ condition: v.optional(v.unknown()), actions: v.array(typedSchema) })
  )
})
const delaySchema = v.looseObject({ type: v.string(), delay: v.optional(seconds) })
const timeoutSchema = v.looseObject({ type: v.string(), timeout: seconds })
const keySchema = v.looseObject({ type: v.string(), keyCodes: v.array(finiteNumberSchema) })

function storedTransition(
  transition: v.InferOutput<typeof transitionSchema> | null,
  method: string
): PrototypeTransition {
  if (!transition) return defaultPrototypeTransition()
  const { type: kind, direction, duration, matchLayers } = transition
  const { type, easingFunctionCubicBezier, easingFunctionSpring: spring } = transition.easing
  const easing: Easing | undefined =
    type === 'CUSTOM_SPRING' && spring
      ? { easing: type, spring: pick(spring, ['mass', 'stiffness', 'damping']) }
      : storedEasing({ type, easingFunctionCubicBezier })
  if (!easing) throw invalid(method, `Unknown easing type "${type}"`, 'reactions')
  if (kind === 'SCROLL_ANIMATE') return { style: kind, duration, easing }
  if (MOVING_TRANSITIONS.some((moving) => moving === kind) && !direction)
    throw invalid(method, `Required value missing: direction of ${kind}`, 'reactions')
  return {
    style: transitionStyle(kind, DIRECTIONS[direction ?? 'LEFT']),
    duration,
    easing,
    ...(matchLayers ? { matchLayers } : {})
  }
}

type Typed = v.InferOutput<typeof typedSchema>

/** Where a value set by a script is, for saying what is wrong with it. */
interface Place {
  graph: SceneGraph
  method: string
  at: readonly (string | number)[]
}

/** What `read` gives, with a value that misfits worded as the plugin API's errors are. */
function readValue<T>({ method }: Place, read: () => T): T {
  try {
    return read()
  } catch (error) {
    if (error instanceof VariableFormulaError) throw new Error(`in ${method}: ${error.message}`)
    throw error
  }
}

function storedSetVariable(
  place: Place,
  value: Typed,
  current: PrototypeAction | undefined
): PrototypeSetVariable {
  const { graph, method, at } = place
  const parsed = parseFigmaAt(setVariableSchema, value, method, 'reactions', at)
  const { type, variableId, variableValue } = parsed
  const variable = variableId === null ? undefined : graph.variables.get(variableId)
  if (variableId !== null && !variable)
    throw new Error(`in ${method}: Variable ${variableId} does not exist`)
  if (variableValue === undefined) return { type, variableId, value: null }
  if (!variable)
    throw new Error(`in ${method}: A variableValue needs the variableId of the variable it is for`)
  const before = current?.type === type && current.variableId === variableId ? current.value : null
  return {
    type,
    variableId,
    value: readValue(place, () => storedVariableData(graph, variableValue, variable, before))
  }
}

function storedSetMode({ graph, method, at }: Place, value: Typed): PrototypeSetMode {
  const parsed = parseFigmaAt(setModeSchema, value, method, 'reactions', at)
  const { type, variableCollectionId: collectionId, variableModeId: modeId } = parsed
  if (collectionId !== null && !graph.variableCollections.has(collectionId))
    throw new Error(`in ${method}: Variable collection ${collectionId} does not exist`)
  if (
    modeId !== null &&
    (collectionId === null || !collectionHoldsMode(graph, collectionId, modeId))
  )
    throw new Error(`in ${method}: Mode ${modeId} is not one of the collection's`)
  return { type, collectionId, modeId }
}

function storedConditional(
  place: Place,
  value: Typed,
  current: PrototypeAction | undefined,
  depth: number
): PrototypeConditional {
  const { graph, method, at } = place
  if (depth >= MAX_ACTION_DEPTH)
    throw new Error(`in ${method}: Conditionals are nested more than ${MAX_ACTION_DEPTH} deep`)
  const parsed = parseFigmaAt(conditionalSchema, value, method, 'reactions', at)
  const before = current?.type === parsed.type ? current.blocks : []
  return {
    type: parsed.type,
    blocks: parsed.conditionalBlocks.map(({ condition, actions }, index) => {
      const block = before.at(index)
      const inner = { ...place, at: [...at, 'conditionalBlocks', index, 'actions'] }
      const target = { name: 'a condition', type: 'BOOLEAN' } as const
      return {
        condition:
          condition === undefined
            ? null
            : readValue(place, () =>
                storedVariableData(graph, condition, target, block?.condition ?? null)
              ),
        actions: storedActions(inner, actions, block?.actions, depth + 1)
      }
    })
  }
}

/** Actions as set by a script, each with the one now in its place among those the API lists. */
function storedActions(
  place: Place,
  values: readonly Typed[],
  current: readonly PrototypeAction[] = [],
  depth = 0
): PrototypeAction[] {
  const listed = current.filter(({ type }) => type !== 'NONE')
  return values.map((value, index) =>
    storedAction({ ...place, at: [...place.at, index] }, value, listed.at(index), depth)
  )
}

/**
 * An action as set by a script; `current` is what is in its place, which stays as it is when it is
 * set back as it read, with what the API cannot say.
 */
function storedAction(
  place: Place,
  value: Typed,
  current: PrototypeAction | undefined,
  depth: number
): PrototypeAction {
  const { graph, method, at } = place
  if (current && isEqual(pluginAction(graph, current), value)) return current
  if (value.type === 'SET_VARIABLE') return storedSetVariable(place, value, current)
  if (value.type === 'SET_VARIABLE_MODE') return storedSetMode(place, value)
  if (value.type === 'CONDITIONAL') return storedConditional(place, value, current, depth)
  if (value.type === 'BACK' || value.type === 'CLOSE') return { type: value.type }
  if (value.type === 'URL') {
    const { url, openInNewTab } = parseFigmaAt(urlSchema, value, method, 'reactions', at)
    return { type: 'URL', url, ...(openInNewTab ? { newTab: true } : {}) }
  }
  if (value.type !== 'NODE')
    throw new Error(`in ${method}: Emboss cannot set ${value.type} actions yet`)
  const link = parseFigmaAt(linkSchema, value, method, 'reactions', at)
  const { destinationId, navigation, overlayRelativePosition: offset } = link
  if (destinationId !== null && !graph.getNode(destinationId))
    throw new Error(`in ${method}: Destination node ${destinationId} does not exist`)
  const reset = link.resetScrollPosition ?? !(link.preserveScrollPosition ?? false)
  const stored: PrototypeLink = {
    type: 'NODE',
    targetId: destinationId,
    navigation,
    transition: storedTransition(link.transition, method)
  }
  if (!reset) stored.preserveScroll = true
  if (offset) stored.overlayOffset = { x: offset.x, y: offset.y }
  return stored
}

function storedTrigger(
  value: Typed,
  current: PrototypeTrigger | undefined,
  method: string,
  at: readonly (string | number)[]
): PrototypeTrigger {
  if (value.type === 'AFTER_TIMEOUT') {
    const { timeout } = parseFigmaAt(timeoutSchema, value, method, 'reactions', at)
    return { type: value.type, delay: timeout }
  }
  if (value.type === 'ON_KEY_DOWN' && (value.device ?? 'KEYBOARD') === 'KEYBOARD') {
    const { keyCodes } = parseFigmaAt(keySchema, value, method, 'reactions', at)
    return { type: value.type, keyCodes }
  }
  const type = value.type === 'ON_DRAG' ? 'DRAG' : value.type
  const pointer = POINTER_TRIGGERS.find((trigger) => trigger === type)
  if (pointer) {
    const { delay } = parseFigmaAt(delaySchema, value, method, 'reactions', at)
    return { type: pointer, ...(delay ? { delay } : {}) }
  }
  if (current?.type === 'OTHER' && current.kind === value.type) return current
  throw new Error(`in ${method}: Emboss cannot set ${value.type} triggers yet`)
}

function storedInteractions(
  graph: SceneGraph,
  node: SceneNode,
  value: unknown,
  method: string
): PrototypeInteraction[] {
  const reactions = parseFigma(reactionsSchema, value, method, 'reactions')
  return reactions.map(({ trigger, action, actions = action ? [action] : [] }, index) => {
    const current = node.interactions.at(index)
    if (!trigger) throw invalid(method, `Expected object, received null at [${index}].trigger`)
    return {
      id: current?.id ?? generateId(),
      trigger: storedTrigger(trigger, current?.trigger, method, [index, 'trigger']),
      actions: storedActions({ graph, method, at: [index, 'actions'] }, actions, current?.actions)
    }
  })
}

/**
 * Prototyping as Figma's plugin API has it: `reactions` on layers, `overflowDirection` on frames,
 * and the flows of a page. Installed on the proxies of the layers Figma gives each.
 */
export function installPrototypeAccessors(
  target: object,
  internals: NodeProxyInternals,
  type: SceneNode['type']
): void {
  if (type === 'CANVAS') {
    Object.defineProperty(target, 'flowStartingPoints', {
      get(this: ProxyThis): PageNode['flowStartingPoints'] {
        return pageFlows(graphOf(this), raw(this, internals).id).map(({ id, flowStart }) => ({
          nodeId: id,
          name: flowStart?.name ?? ''
        }))
      }
    })
    return
  }
  if (type === 'SECTION') return
  const set = (self: ProxyThis, value: unknown, method: string) => {
    const interactions = storedInteractions(graphOf(self), raw(self, internals), value, method)
    updateNode(self, internals, { interactions })
  }
  Object.defineProperties(target, {
    reactions: {
      get(this: ProxyThis): readonly Reaction[] {
        return pluginReactions(graphOf(this), raw(this, internals))
      },
      set(this: ProxyThis, value: unknown) {
        set(this, value, 'set_reactions')
      }
    },
    setReactionsAsync: {
      async value(this: ProxyThis, value: unknown): Promise<void> {
        set(this, value, 'setReactionsAsync')
      }
    }
  })
  if (SCROLLING_TYPES.has(type))
    Object.defineProperty(
      target,
      'overflowDirection',
      fieldAccessor(
        internals,
        'scrollDirection',
        v.picklist(SCROLL_DIRECTIONS),
        'overflowDirection'
      )
    )
}
