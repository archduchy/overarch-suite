import type { SceneNode } from '@open-pencil/scene-graph'
import type { PrototypeAction } from '@open-pencil/scene-graph/prototype'

import { expect, test, useEditorSetup } from '#tests/e2e/fixtures'

const editor = useEditorSetup()

/** A frame that goes back, then runs a conditional with an empty else, then opens an address. */
test.beforeAll(async () => {
  await editor.page.evaluate(() => {
    const store = window.openPencil?.getStore?.()
    if (!store) throw new Error('OpenPencil store not initialized')
    const frame = store.createShape('FRAME', 0, 0, 300, 400)
    store.select([frame])
    store.addInteraction([frame], {
      trigger: { type: 'ON_CLICK' },
      actions: [
        { type: 'BACK' },
        {
          type: 'CONDITIONAL',
          blocks: [
            { condition: true, actions: [{ type: 'CLOSE' }] },
            { condition: null, actions: [] }
          ]
        },
        { type: 'URL', url: 'https://a.example/' }
      ]
    })
  })
  await editor.page.keyboard.press('Shift+E')
  await editor.page.getByTestId('interaction-row').getByText('On click').click()
})

const START = 'BACK (CLOSE | ) URL'
const details = () => editor.page.getByTestId('interaction-details')
const undo = () => editor.page.evaluate(() => window.openPencil?.getStore?.().undoAction())
/** The action that is `nth` from the top of the panel, those in blocks counted. */
const action = (nth: number) => details().getByTestId('interaction-action').nth(nth)
const grip = (nth: number) => action(nth).getByTestId('action-grip').first()
const block = (nth: number) => details().getByTestId('action-block').nth(nth)

/** The frame's actions in order, with a conditional as its blocks. */
async function order() {
  const actions = await editor.page.evaluate(() => {
    const store = window.openPencil?.getStore?.()
    if (!store) throw new Error('OpenPencil store not initialized')
    const frame = [...store.graph.getAllNodes()].find(
      (node: SceneNode) => node.interactions.length > 0
    )
    return frame?.interactions[0].actions ?? []
  })
  const shown = (list: readonly PrototypeAction[]): string =>
    list
      .map((entry) =>
        entry.type === 'CONDITIONAL'
          ? `(${entry.blocks.map((part) => shown(part.actions)).join(' | ')})`
          : entry.type
      )
      .join(' ')
  return shown(actions)
}

async function undone() {
  await undo()
  await expect.poll(order).toBe(START)
}

test('actions are dragged by their grips along the list, into blocks and out again', async () => {
  await expect.poll(order).toBe(START)
  // The first action, dropped on the upper half of the last one's head.
  await grip(0).dragTo(action(3), { targetPosition: { x: 40, y: 6 } })
  await expect.poll(order).toBe('(CLOSE | ) BACK URL')
  await undone()

  await grip(0).dragTo(action(2), { targetPosition: { x: 40, y: 6 } })
  await expect.poll(order).toBe('(BACK CLOSE | ) URL')
  await undone()

  await grip(3).dragTo(block(1).getByTestId('action-block-add'))
  await expect.poll(order).toBe('BACK (CLOSE | URL)')
  await undone()

  await grip(2).dragTo(block(1).getByTestId('action-block-add'))
  await expect.poll(order).toBe('BACK ( | CLOSE) URL')
  await undone()

  await grip(2).dragTo(action(0), { targetPosition: { x: 40, y: 6 } })
  await expect.poll(order).toBe('CLOSE BACK ( | ) URL')
  await undone()

  // A conditional stays out of itself.
  await grip(1).dragTo(block(1).getByTestId('action-block-add'))
  await expect.poll(order).toBe(START)
})

test('Escape gives a drag up, and a line shows where it would land', async () => {
  const { mouse, keyboard } = editor.page
  const from = await grip(0).boundingBox()
  const to = await action(3).boundingBox()
  if (!from || !to) throw new Error('The actions are not shown')
  await mouse.move(from.x + from.width / 2, from.y + from.height / 2)
  await mouse.down()
  await mouse.move(to.x + 40, to.y + 20, { steps: 5 })
  await mouse.move(to.x + 40, to.y + 6, { steps: 3 })
  await expect(details().getByTestId('action-drop')).toHaveCount(1)
  await keyboard.press('Escape')
  await mouse.up()
  await expect(details().getByTestId('action-drop')).toHaveCount(0)
  expect(await order()).toBe(START)
  await expect(details()).toBeVisible()
})

test('the arrow keys on a grip move its action, which keeps focus', async () => {
  await grip(0).focus()
  for (const [nth, wanted] of [
    [1, '(BACK CLOSE | ) URL'],
    [2, '(CLOSE BACK | ) URL'],
    [2, '(CLOSE | BACK) URL'],
    [2, '(CLOSE | ) BACK URL'],
    [3, '(CLOSE | ) URL BACK']
  ] as const) {
    await editor.page.keyboard.press('ArrowDown')
    await expect.poll(order).toBe(wanted)
    await expect(grip(nth)).toBeFocused()
  }
  await editor.page.keyboard.press('ArrowUp')
  await expect.poll(order).toBe('(CLOSE | ) BACK URL')
  await undo()
  await expect.poll(order).toBe('(CLOSE | ) URL BACK')
})
