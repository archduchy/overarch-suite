import { isEqual } from 'es-toolkit/predicate'

import {
  actionAt,
  MAX_ACTION_DEPTH,
  type ActionPath,
  type PrototypeAction
} from '@open-pencil/scene-graph/prototype'

/** The place right after an action's own, or after a place among actions. */
export function placeAfter(path: ActionPath): ActionPath {
  return path.with(-1, path[path.length - 1] + 1)
}

/** Whether `path` is of something inside what is at `outer`. */
const isInside = (path: ActionPath, outer: ActionPath) =>
  path.length > outer.length && isEqual(path.slice(0, outer.length), outer)

/** How many conditionals deep an action goes, itself counted. */
function heightOf(action: PrototypeAction): number {
  if (action.type !== 'CONDITIONAL') return 0
  let inner = 0
  for (const { actions } of action.blocks)
    for (const nested of actions) inner = Math.max(inner, heightOf(nested))
  return 1 + inner
}

/** The actions of the block at `path`, which ends in the block's place, or none. */
export function blockActions(
  actions: readonly PrototypeAction[],
  path: ActionPath
): readonly PrototypeAction[] | undefined {
  const conditional = actionAt(actions, path.slice(0, -1))
  return conditional?.type === 'CONDITIONAL'
    ? conditional.blocks.at(path[path.length - 1])?.actions
    : undefined
}

/**
 * Whether the action at `from` can go in front of the place `to`, which counts the action where it
 * is now: somewhere else than it is, not inside itself, and no deeper than conditionals are played.
 */
export function canMoveAction(
  actions: readonly PrototypeAction[],
  from: ActionPath,
  to: ActionPath
): boolean {
  const action = actionAt(actions, from)
  const list = to.length === 1 ? actions : blockActions(actions, to.slice(0, -1))
  if (!action || !list || to[to.length - 1] > list.length) return false
  if (isInside(to, from) || isEqual(to, from) || isEqual(to, placeAfter(from))) return false
  return (to.length - 1) / 2 + heightOf(action) <= MAX_ACTION_DEPTH
}

/** The actions with the list that holds the place `path` changed. */
function changeList(
  actions: readonly PrototypeAction[],
  path: ActionPath,
  change: (list: readonly PrototypeAction[], index: number) => PrototypeAction[]
): PrototypeAction[] {
  const [index, block, ...rest] = path
  if (path.length === 1) return change(actions, index)
  return actions.map((action, at) => {
    if (at !== index || action.type !== 'CONDITIONAL') return action
    const blocks = action.blocks.map((current, place) =>
      place === block ? { ...current, actions: changeList(current.actions, rest, change) } : current
    )
    return { ...action, blocks }
  })
}

/**
 * Moves the action at `from` in front of the place `to`, into, out of or between the blocks of
 * conditionals. Gives the actions and where the moved one is then, or null when it cannot go there.
 */
export function moveAction(
  actions: readonly PrototypeAction[],
  from: ActionPath,
  to: ActionPath
): { actions: PrototypeAction[]; path: ActionPath } | null {
  const action = actionAt(actions, from)
  if (!action || !canMoveAction(actions, from, to)) return null
  const last = from.length - 1
  // Taking it out moves up what comes after it in its list, which may hold the place it goes to.
  const shifts =
    to.length > last && isEqual(to.slice(0, last), from.slice(0, last)) && to[last] > from[last]
  const path = shifts ? to.with(last, to[last] - 1) : to
  const without = changeList(actions, from, (list, index) => list.toSpliced(index, 1))
  return {
    actions: changeList(without, path, (list, index) => list.toSpliced(index, 0, action)),
    path
  }
}

/** Every place an action can be put, from top to bottom as the panel shows them. */
function* places(actions: readonly PrototypeAction[], within: ActionPath): Generator<ActionPath> {
  for (const [index, action] of actions.entries()) {
    yield [...within, index]
    if (action.type !== 'CONDITIONAL') continue
    for (const [at, block] of action.blocks.entries())
      yield* places(block.actions, [...within, index, at])
  }
  yield [...within, actions.length]
}

/** The nearest place above or below that the action at `from` can go to, as an arrow key moves it. */
export function nextPlace(
  actions: readonly PrototypeAction[],
  from: ActionPath,
  step: -1 | 1
): ActionPath | undefined {
  const all = [...places(actions, [])]
  const at = all.findIndex((place) => isEqual(place, from))
  const beyond = step === 1 ? all.slice(at + 1) : all.slice(0, at).toReversed()
  return beyond.find((place) => canMoveAction(actions, from, place))
}
