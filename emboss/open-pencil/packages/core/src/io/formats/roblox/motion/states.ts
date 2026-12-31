import type { Easing, SceneGraph, SceneNode } from '@open-pencil/scene-graph'
import {
  booleanBinding,
  layerPath,
  readBehaviour,
  resolveTransition,
  type Behaviour,
  type InteractionState
} from '@open-pencil/scene-graph/behaviours'
import { variantOptions } from '@open-pencil/scene-graph/components'
import { placedLinks } from '@open-pencil/scene-graph/prototype'
import type { PrototypeInteraction } from '@open-pencil/scene-graph/prototype'
import { easingPreset } from '@open-pencil/scene-graph/variables'

import type { InstanceState } from '#core/editor/play/states'

/** The looks of a button besides the one at rest. */
export const BUTTON_STATES = ['hover', 'pressed', 'locked'] as const
export type ButtonState = (typeof BUTTON_STATES)[number]

/** A button of the screen and how each of its looks is shown. */
export interface ButtonLayer {
  node: SceneNode
  /** Its place under the screen. */
  path: string
  states: Partial<Record<ButtonState, InstanceState>>
  duration: number
  easing: Easing
}

/** What people call a look of a button, in small letters. */
const STATE_WORDS: Readonly<Record<ButtonState, readonly string[]>> = {
  hover: ['hover', 'hovered', 'over', 'highlighted', 'mouse over'],
  pressed: ['pressed', 'press', 'down', 'clicked', 'click', 'tapped'],
  locked: ['locked', 'lock', 'disabled', 'inactive', 'unavailable']
}

const BOUND_STATE: Readonly<Record<ButtonState, InteractionState>> = {
  hover: 'hover',
  pressed: 'pressed',
  locked: 'disabled'
}

/** As fast as buttons answer where the design says nothing about it. */
const USUAL = { duration: 0.12, easing: easingPreset('OUT_CUBIC') }

function boundStates(set: SceneNode, behaviour: Behaviour): ButtonLayer['states'] {
  const nameOf = (id: string | undefined) =>
    set.componentPropertyDefinitions.find((definition) => definition.id === id)?.name
  const states: ButtonLayer['states'] = {}
  const property = nameOf(behaviour.states?.propertyId)
  for (const state of BUTTON_STATES) {
    const value = behaviour.states?.[BOUND_STATE[state]]
    if (property && value) states[state] = { variants: { [property]: value } }
  }
  const disabled = booleanBinding(behaviour, 'disabled')
  const name = nameOf(disabled?.propertyId)
  if (!states.locked && name && disabled?.on) states.locked = { variants: { [name]: disabled.on } }
  return states
}

/** The looks a set's variant values name, such as `State=Hover`. */
function namedStates(graph: SceneGraph, set: SceneNode): ButtonLayer['states'] {
  const states: ButtonLayer['states'] = {}
  for (const definition of set.componentPropertyDefinitions) {
    if (definition.type !== 'VARIANT') continue
    const options = variantOptions(graph, set, definition)
    for (const state of BUTTON_STATES) {
      const value = options.find((option) =>
        STATE_WORDS[state].includes(option.trim().toLowerCase())
      )
      if (value !== undefined) states[state] ??= { variants: { [definition.name]: value } }
    }
  }
  return states
}

function stateOf({ trigger }: PrototypeInteraction): ButtonState | null {
  if (trigger.type === 'ON_HOVER' || trigger.type === 'MOUSE_ENTER') return 'hover'
  return trigger.type === 'ON_PRESS' || trigger.type === 'MOUSE_DOWN' ? 'pressed' : null
}

/** The looks the prototype changes to under the pointer, and how. */
function playedStates(graph: SceneGraph, nodes: readonly SceneNode[], set: SceneNode) {
  const states: ButtonLayer['states'] = {}
  let timing: Pick<ButtonLayer, 'duration' | 'easing'> | null = null
  for (const interaction of nodes.flatMap(({ interactions }) => interactions)) {
    const state = stateOf(interaction)
    if (!state || states[state]) continue
    for (const { link } of placedLinks(interaction.actions)) {
      if (link.navigation !== 'CHANGE_TO' || !link.targetId) continue
      if (graph.getNode(link.targetId)?.parentId !== set.id) continue
      states[state] = { component: link.targetId }
      const { style, duration, easing } = link.transition
      timing ??= { duration: style === 'NONE' ? 0 : duration, easing }
      break
    }
  }
  return { states, timing }
}

function buttonOf(graph: SceneGraph, rootId: string, node: SceneNode): ButtonLayer | null {
  const component = node.componentId ? graph.getNode(node.componentId) : undefined
  const set = component?.parentId ? graph.getNode(component.parentId) : undefined
  if (!component || set?.type !== 'COMPONENT_SET') return null
  const behaviour = readBehaviour(set)
  const bound = behaviour ? boundStates(set, behaviour) : {}
  const played = playedStates(graph, [node, component], set)
  const states = { ...namedStates(graph, set), ...bound, ...played.states }
  if (Object.keys(states).length === 0) return null
  const timing = (behaviour && resolveTransition(graph, behaviour, node.id)) ?? played.timing
  return { node, path: layerPath(graph, rootId, node.id), states, ...(timing ?? USUAL) }
}

/** The instances under `root` whose component has looks for the pointer, a press, or a lock. */
export function buttonLayers(graph: SceneGraph, root: SceneNode): ButtonLayer[] {
  return graph.flattenTree(root.id).flatMap(({ node }) => {
    if (node.type !== 'INSTANCE') return []
    return buttonOf(graph, root.id, node) ?? []
  })
}
