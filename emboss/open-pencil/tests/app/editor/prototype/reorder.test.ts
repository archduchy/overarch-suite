import { describe, expect, test } from 'bun:test'

import {
  everyAction,
  MAX_ACTION_DEPTH,
  type ActionPath,
  type PrototypeAction
} from '@open-pencil/scene-graph/prototype'

import { canMoveAction, moveAction, nextPlace } from '@/app/editor/prototype/reorder'

const url = (name: string): PrototypeAction => ({ type: 'URL', url: name })
const when = (...blocks: PrototypeAction[][]): PrototypeAction => ({
  type: 'CONDITIONAL',
  blocks: blocks.map((actions, at) => ({
    condition: at > 0 && at === blocks.length - 1 ? null : true,
    actions
  }))
})
/** The actions as text, such as `a (b | c) d`. */
function shown(actions: readonly PrototypeAction[]): string {
  const text = (action: PrototypeAction) => {
    if (action.type === 'URL') return action.url
    return action.type === 'CONDITIONAL'
      ? `(${action.blocks.map((block) => shown(block.actions)).join(' | ')})`
      : action.type
  }
  return actions.map(text).join(' ')
}
const list = [url('a'), when([url('b'), url('c')], [], [url('d')]), url('e')]

describe('moving an action', () => {
  const moves: [string, ActionPath, ActionPath, string, ActionPath][] = [
    ['down its list', [0], [2], '(b c |  | d) a e', [1]],
    ['up its list', [2], [0], 'e a (b c |  | d)', [0]],
    ['within a block', [1, 0, 0], [1, 0, 2], 'a (c b |  | d) e', [1, 0, 1]],
    ['into a block after it', [0], [1, 0, 1], '(b a c |  | d) e', [0, 0, 1]],
    ['into an empty block', [2], [1, 1, 0], 'a (b c | e | d)', [1, 1, 0]],
    ['between blocks', [1, 2, 0], [1, 0, 0], 'a (d b c |  | ) e', [1, 0, 0]],
    ['out of a block', [1, 0, 1], [1], 'a c (b |  | d) e', [1]],
    ['a conditional', [1], [3], 'a e (b c |  | d)', [2]]
  ]
  test.each(moves)('%s', (_what, from, to, wanted, path) => {
    const moved = moveAction(list, from, to)
    expect(shown(moved?.actions ?? [])).toBe(wanted)
    expect(moved?.path).toEqual(path)
    expect(shown(list)).toBe('a (b c |  | d) e')
  })

  const refused: [string, ActionPath, ActionPath][] = [
    ['where it is', [0], [0]],
    ['right after itself', [0], [1]],
    ['into itself', [1], [1, 1, 0]],
    ['past the end of a list', [0], [4]],
    ['into a block there is none of', [0], [1, 3, 0]],
    ['into what has no blocks', [0], [2, 0, 0]],
    ['when there is none', [5], [0]]
  ]
  test.each(refused)('not %s', (_what, from, to) => {
    expect(moveAction(list, from, to)).toBeNull()
  })

  test('not deeper than conditionals are played', () => {
    let deep = when([])
    for (let depth = 1; depth < MAX_ACTION_DEPTH; depth++) deep = when([deep])
    // The innermost block, as deep as an action may be.
    const end: ActionPath = [1, ...Array.from({ length: MAX_ACTION_DEPTH }, () => [0, 0]).flat()]
    expect(canMoveAction([url('a'), deep], [0], end)).toBe(true)
    expect(canMoveAction([when([]), deep], [0], end)).toBe(false)
    expect(canMoveAction([when([]), deep], [0], end.slice(0, -2))).toBe(true)
    expect(canMoveAction([when([when([])]), deep], [0], end.slice(0, -2))).toBe(false)
  })

  test('with the arrow keys goes through every block and back', () => {
    const walk = (start: readonly PrototypeAction[], from: ActionPath, step: 1 | -1) => {
      const seen: string[] = []
      let at = { actions: [...start], path: from }
      for (;;) {
        const to = nextPlace(at.actions, at.path, step)
        const moved = to && moveAction(at.actions, at.path, to)
        if (!moved) return { seen, at }
        expect([...everyAction(moved.actions)]).toHaveLength([...everyAction(list)].length)
        at = { actions: moved.actions, path: moved.path }
        seen.push(shown(at.actions))
      }
    }
    const down = walk(list, [0], 1)
    expect(down.seen).toEqual([
      '(a b c |  | d) e',
      '(b a c |  | d) e',
      '(b c a |  | d) e',
      '(b c | a | d) e',
      '(b c |  | a d) e',
      '(b c |  | d a) e',
      '(b c |  | d) a e',
      '(b c |  | d) e a'
    ])
    const up = walk(down.at.actions, down.at.path, -1)
    expect(up.seen).toEqual([...down.seen.slice(0, -1).toReversed(), shown(list)])
  })
})
