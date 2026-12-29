/** The commands made for asking, used by a guest: the host takes them, and both hold the same. */
import { afterEach, describe, expect, test } from 'bun:test'

import type { EditorStore } from '#tests/helpers/ask/document'
import '#tests/helpers/ask/icons'
import { endBoards, shared } from '#tests/helpers/collab/honest/board'

const { ASK_COMMANDS } = await import('@/app/shell/commands/ask/commands')

afterEach(endBoards)

function design({ graph, state }: EditorStore) {
  const frame = graph.createNode('FRAME', state.currentPageId, { width: 400, height: 300 }).id
  const at = { width: 80, height: 30 }
  const row = graph.createNode('FRAME', frame, {
    y: 200,
    width: 300,
    height: 90,
    layoutMode: 'HORIZONTAL'
  }).id
  return {
    box: graph.createNode('RECTANGLE', frame, { width: 200, height: 80 }).id,
    text: graph.createNode('TEXT', frame, { ...at, x: 20, y: 20, text: 'Buy' }).id,
    placed: graph.createNode('TEXT', row, { ...at, text: 'In a row' }).id,
    beside: graph.createNode('RECTANGLE', row, at).id
  }
}

describe.each(ASK_COMMANDS)('$id', (command) => {
  test.each([
    ['a box and its text', ['box', 'text']],
    ['a text alone', ['text']],
    ['a layer in an auto layout', ['placed']]
  ] as const)('passes the host for %s, and so does its undo', async (_name, picked) => {
    const { guest, made, settle, sound } = await shared(design)
    guest.select(picked.map((name) => made[name]))
    expect(command.run(guest, 'Step', 'Button')).toBe('done')
    await sound()
    guest.undoAction()
    await settle()
    await sound()
  })
})

test('a guest makes a new button on the board', async () => {
  const { guest, sound } = await shared(design)
  Object.assign(guest, { viewportCanvasCenter: () => ({ x: 0, y: 0 }) })
  guest.clearSelection()
  const button = ASK_COMMANDS.find(({ id }) => id === 'ask.button')
  expect(button?.run(guest, 'Step', 'Button')).toBe('done')
  await sound()
})
