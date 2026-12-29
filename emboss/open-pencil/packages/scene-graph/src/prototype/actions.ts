import type { VariableValue } from '../types'
import { variableValueReferences } from '../variables/value'
import type { PrototypeAction, PrototypeInteraction, PrototypeLink } from './types'

/** Conditions inside conditions past this deep are neither read nor played. */
export const MAX_ACTION_DEPTH = 8

/** Where an action is among its interaction's: its place, then block and place for each nesting. */
export type ActionPath = readonly number[]

/** Every action, with those inside conditionals after the conditional that holds them. */
export function* everyAction(
  actions: readonly PrototypeAction[],
  depth = 0
): Generator<PrototypeAction> {
  for (const action of actions) {
    yield action
    if (action.type !== 'CONDITIONAL' || depth >= MAX_ACTION_DEPTH) continue
    for (const block of action.blocks) yield* everyAction(block.actions, depth + 1)
  }
}

/** Every link, each with where it is among the actions. */
export function* placedLinks(
  actions: readonly PrototypeAction[],
  path: ActionPath = []
): Generator<{ link: PrototypeLink; path: ActionPath }> {
  for (const [index, action] of actions.entries()) {
    const place = [...path, index]
    if (action.type === 'NODE') yield { link: action, path: place }
    if (action.type !== 'CONDITIONAL' || path.length >= MAX_ACTION_DEPTH * 2) continue
    for (const [at, block] of action.blocks.entries())
      yield* placedLinks(block.actions, [...place, at])
  }
}

/** The action at a path, or undefined when there is none. */
export function actionAt(
  actions: readonly PrototypeAction[],
  path: ActionPath
): PrototypeAction | undefined {
  const [index, block, ...rest] = path
  const action = actions.at(index)
  if (path.length < 2) return action
  if (action?.type !== 'CONDITIONAL') return undefined
  return actionAt(action.blocks.at(block)?.actions ?? [], rest)
}

/** The actions with each given by `map`, innermost first, or the same list when none changes. */
export function mapActionList(
  actions: PrototypeAction[],
  map: (action: PrototypeAction) => PrototypeAction
): PrototypeAction[] {
  const mapped = actions.map((action) => {
    if (action.type !== 'CONDITIONAL') return map(action)
    const blocks = action.blocks.map((block) => {
      const inner = mapActionList(block.actions, map)
      return inner === block.actions ? block : { ...block, actions: inner }
    })
    const same = blocks.every((block, index) => block === action.blocks[index])
    return map(same ? action : { ...action, blocks })
  })
  return mapped.every((action, index) => action === actions[index]) ? actions : mapped
}

/** The interactions with each action given by `map`, or the same list when none changes. */
export function mapActions(
  interactions: PrototypeInteraction[],
  map: (action: PrototypeAction) => PrototypeAction
): PrototypeInteraction[] {
  const mapped = interactions.map((interaction) => {
    const actions = mapActionList(interaction.actions, map)
    return actions === interaction.actions ? interaction : { ...interaction, actions }
  })
  return mapped.every((interaction, index) => interaction === interactions[index])
    ? interactions
    : mapped
}

/** The values an action itself computes with, those of actions inside it aside. */
export function actionValues(action: PrototypeAction): VariableValue[] {
  if (action.type === 'SET_VARIABLE') return action.value === null ? [] : [action.value]
  if (action.type !== 'CONDITIONAL') return []
  return action.blocks.flatMap(({ condition }) => condition ?? [])
}

/** The variables an action itself sets or reads, those of actions inside it aside. */
export function actionVariableIds(action: PrototypeAction): string[] {
  const read = actionValues(action).flatMap(variableValueReferences)
  return action.type === 'SET_VARIABLE' && action.variableId !== null
    ? [action.variableId, ...read]
    : read
}
