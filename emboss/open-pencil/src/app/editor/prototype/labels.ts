import { computed } from 'vue'

import { keyNames } from '@open-pencil/core/prototype'
import type { SceneGraph } from '@open-pencil/scene-graph'
import {
  POINTER_TRIGGERS,
  type OverlaySettings,
  type PrototypeAction,
  type PrototypeConditional,
  type PrototypeInteraction,
  type PrototypeLink,
  type PrototypeSetMode,
  type PrototypeSetVariable,
  type PrototypeTrigger
} from '@open-pencil/scene-graph/prototype'
import type { MotionDirection, SlideTransitionKind } from '@open-pencil/scene-graph/slides'
import { formatVariableFormula } from '@open-pencil/scene-graph/variables'
import { useMessages } from '@open-pencil/vue/i18n'

/** What an action does, as the action menu lists it: a link by how it goes to its layer. */
export type ActionKind = PrototypeLink['navigation'] | Exclude<PrototypeAction['type'], 'NODE'>

export const TRIGGER_TYPES = [
  ...POINTER_TRIGGERS,
  'ON_KEY_DOWN',
  'AFTER_TIMEOUT'
] as const satisfies readonly PrototypeTrigger['type'][]

/** The actions a person can choose, in Figma's order; Change to is for variants only. */
export const ACTION_KINDS = [
  'NONE',
  'NAVIGATE',
  'CHANGE_TO',
  'BACK',
  'SET_VARIABLE',
  'SET_VARIABLE_MODE',
  'CONDITIONAL',
  'SCROLL_TO',
  'URL',
  'OVERLAY',
  'SWAP',
  'CLOSE'
] as const satisfies readonly ActionKind[]

export function actionKind(action: PrototypeAction): ActionKind {
  return action.type === 'NODE' ? action.navigation : action.type
}

/** The names the Prototype tab gives triggers, actions, animations, and overlay positions. */
export function usePrototypeLabels() {
  const messages = useMessages('prototype')
  const slides = useMessages('slides')
  const variables = useMessages('variables/panel')

  const triggers = computed<Record<PrototypeTrigger['type'], string>>(() => ({
    ON_CLICK: messages.value.triggerClick,
    DRAG: messages.value.triggerDrag,
    ON_HOVER: messages.value.triggerHover,
    ON_PRESS: messages.value.triggerPress,
    MOUSE_ENTER: messages.value.triggerEnter,
    MOUSE_LEAVE: messages.value.triggerLeave,
    MOUSE_DOWN: messages.value.triggerDown,
    MOUSE_UP: messages.value.triggerUp,
    ON_KEY_DOWN: messages.value.triggerKey,
    AFTER_TIMEOUT: messages.value.triggerDelay,
    OTHER: messages.value.triggerOther
  }))
  const actions = computed<Record<ActionKind, string>>(() => ({
    NONE: messages.value.actionNone,
    NAVIGATE: messages.value.actionNavigate,
    CHANGE_TO: messages.value.actionChange,
    OVERLAY: messages.value.actionOverlay,
    SWAP: messages.value.actionSwap,
    SCROLL_TO: messages.value.actionScroll,
    BACK: messages.value.actionBack,
    CLOSE: messages.value.actionClose,
    URL: messages.value.actionLink,
    SET_VARIABLE: messages.value.actionSetVariable,
    SET_VARIABLE_MODE: messages.value.actionSetMode,
    CONDITIONAL: messages.value.actionConditional,
    OTHER: messages.value.actionOther
  }))
  const animations = computed<Record<SlideTransitionKind, string>>(() => ({
    NONE: messages.value.animationInstant,
    DISSOLVE: slides.value.kindDissolve,
    SMART_ANIMATE: slides.value.kindSmartAnimate,
    MOVE_IN: slides.value.kindMoveIn,
    MOVE_OUT: slides.value.kindMoveOut,
    PUSH: slides.value.kindPush,
    SLIDE_IN: slides.value.kindSlideIn,
    SLIDE_OUT: slides.value.kindSlideOut
  }))
  const directions = computed<Record<MotionDirection, string>>(() => ({
    LEFT: slides.value.directionLeft,
    RIGHT: slides.value.directionRight,
    DOWN: slides.value.directionDown,
    UP: slides.value.directionUp
  }))
  const positions = computed<Record<OverlaySettings['position'], string>>(() => ({
    CENTER: messages.value.positionCenter,
    TOP_LEFT: messages.value.positionTopLeft,
    TOP_CENTER: messages.value.positionTopCenter,
    TOP_RIGHT: messages.value.positionTopRight,
    BOTTOM_LEFT: messages.value.positionBottomLeft,
    BOTTOM_CENTER: messages.value.positionBottomCenter,
    BOTTOM_RIGHT: messages.value.positionBottomRight,
    MANUAL: messages.value.positionManual
  }))

  /** What starts an interaction: a key's names, or the trigger's. */
  function triggerSummary({ trigger }: PrototypeInteraction): string {
    if (trigger.type === 'ON_KEY_DOWN' && trigger.keyCodes.length > 0)
      return keyNames(trigger.keyCodes).join(' ')
    return triggers.value[trigger.type]
  }

  /** What an action that has to do with variables does, or its name while it is not set up. */
  function variableSummary(
    graph: SceneGraph,
    action: PrototypeSetVariable | PrototypeSetMode | PrototypeConditional
  ): string {
    const unset = actions.value[action.type]
    if (action.type === 'SET_VARIABLE') {
      const name = action.variableId && graph.variables.get(action.variableId)?.name
      return name ? messages.value.summarySetVariable({ name }) : unset
    }
    if (action.type === 'SET_VARIABLE_MODE') {
      const collection = action.collectionId && graph.variableCollections.get(action.collectionId)
      const mode = collection && collection.modes.find(({ modeId }) => modeId === action.modeId)
      return mode
        ? variables.value.appliedMode({ collection: collection.name, mode: mode.name })
        : unset
    }
    const condition = action.blocks.at(0)?.condition ?? null
    const text = condition === null ? '' : formatVariableFormula(graph, condition)
    return text ? messages.value.summaryIf({ condition: text }) : unset
  }

  /** What an interaction does first: the layer or address it goes to, or its action's name. */
  function actionSummary(graph: SceneGraph, { actions: list }: PrototypeInteraction): string {
    const action = list.find(({ type }) => type !== 'NONE') ?? list.at(0)
    if (!action) return messages.value.actionNone
    if (action.type === 'URL' && action.url) return action.url
    if (
      action.type === 'SET_VARIABLE' ||
      action.type === 'SET_VARIABLE_MODE' ||
      action.type === 'CONDITIONAL'
    )
      return variableSummary(graph, action)
    if (action.type !== 'NODE') return actions.value[actionKind(action)]
    if (action.targetId === null) return messages.value.noDestination
    return graph.getNode(action.targetId)?.name ?? messages.value.missingDestination
  }

  return {
    messages,
    triggers,
    actions,
    animations,
    directions,
    positions,
    triggerSummary,
    actionSummary
  }
}
