import { expect, test } from '#tests/e2e/fixtures'
import {
  addRectangle,
  arrive,
  createPeer,
  hostBoard,
  joinBoard,
  layerName,
  roomStatus,
  type Peer
} from '#tests/helpers/collab/board'
import { startBroker } from '#tests/helpers/collab/broker'

/** Dana's browser and Ana's, on one broker. */
async function withTwo(
  browser: Parameters<typeof createPeer>[0],
  run: (host: Peer, guest: Peer) => Promise<void>
) {
  const broker = await startBroker()
  const peers: Peer[] = []
  try {
    for (const name of ['Dana', 'Ana']) peers.push(await createPeer(browser, name, broker))
    await run(peers[0], peers[1])
  } finally {
    for (const peer of peers) await peer.context.close()
    await broker.close()
  }
}

/** Where a layer lies on the peer's canvas, and how far the view is zoomed. */
function viewOf(peer: Peer, id: string) {
  return peer.page.evaluate((nodeId) => {
    const store = window.openPencil?.getStore?.()
    const node = store?.graph.getNode(nodeId)
    const canvas = document.querySelector('canvas')?.getBoundingClientRect()
    if (!store || !node || !canvas) throw new Error('No layer on a canvas')
    const { zoom, panX, panY } = store.state
    const [left, top] = [node.x * zoom + panX, node.y * zoom + panY]
    const inside =
      left >= 0 &&
      top >= 0 &&
      left + node.width * zoom <= canvas.width &&
      top + node.height * zoom <= canvas.height
    return { zoom, inside }
  }, id)
}

async function setRole(host: Peer, role: 'Can only view' | 'Can edit') {
  const share = host.page.getByTestId('collab-share-button')
  if ((await share.getAttribute('data-state')) !== 'open') await share.click()
  await host.page.getByTestId('board-person').getByRole('combobox').click()
  await host.page.getByRole('option', { name: role }).click()
}

test('a guest arrives with the whole page in view, small layers at their own size', async ({
  browser
}) => {
  // It takes about 18 seconds.
  test.setTimeout(60_000)
  await withTwo(browser, async (host, guest) => {
    const card = await addRectangle(host, 'Card')
    await host.page.evaluate((id) => {
      window.openPencil?.getStore?.().updateNode(id, { x: 2400, y: 1800 })
    }, card)
    const link = await hostBoard(host)
    await joinBoard(guest, link)
    await expect.poll(() => layerName(guest, card)).toBe('Card')
    await expect.poll(() => viewOf(guest, card)).toEqual({ zoom: 1, inside: true })

    // The next guest of a board wider than the window sees all of it.
    await host.page.evaluate((id) => {
      window.openPencil?.getStore?.().updateNode(id, { width: 6000 })
    }, card)
    await guest.page.reload()
    await guest.canvas.waitForInit()
    await joinBoard(guest, link)
    await expect.poll(() => layerName(guest, card)).toBe('Card')
    await expect.poll(async () => (await viewOf(guest, card)).inside).toBe(true)
    expect((await viewOf(guest, card)).zoom).toBeLessThan(1)
  })
})

test('a viewer is told so, and reads values where an editor changes them', async ({ browser }) => {
  // It takes about 13 seconds.
  test.setTimeout(40_000)
  await withTwo(browser, async (host, guest) => {
    const card = await addRectangle(host, 'Card')
    await joinBoard(guest, await hostBoard(host))
    await expect.poll(() => layerName(guest, card)).toBe('Card')
    await guest.page.evaluate((id) => window.openPencil?.getStore?.().select([id]), card)
    const panel = guest.page.getByTestId('properties-panel')
    const fields = panel.getByRole('textbox').or(panel.getByRole('spinbutton'))
    await expect.poll(() => fields.count()).toBeGreaterThan(1)
    await panel.getByRole('tab', { name: 'Prototype' }).click()

    const toasts = guest.page.locator('[data-slot="toast"]')
    await setRole(host, 'Can only view')
    await expect(toasts).toHaveCount(1)
    // The tab that only edits is gone, and the panel shows the layer's values instead.
    await expect(panel.getByTestId('view-only-note')).toContainText('Dana')
    await expect(panel.getByTestId('inspect-panel')).toBeVisible()
    await expect(panel.getByRole('tab', { name: 'Prototype' })).toHaveCount(0)
    // Exporting changes nothing on the board, so its scale is the one field left.
    await expect(fields).toHaveCount(1)
    await expect(panel.getByTestId('inspect-exit')).toHaveCount(0)

    await guest.canvas.canvas.focus()
    await guest.page.keyboard.press('Delete')
    await expect(toasts).toHaveCount(2)
    await guest.page.keyboard.press('Delete')
    await guest.page.keyboard.press('r')
    expect(await layerName(guest, card)).toBe('Card')
    await expect(toasts).toHaveCount(2)

    await setRole(host, 'Can edit')
    await expect(panel.getByTestId('view-only-note')).toHaveCount(0)
    await expect.poll(() => fields.count()).toBeGreaterThan(1)
  })
})

test('tabs say whose board they hold, and joining again adds none', async ({ browser }) => {
  // It takes about 12 seconds.
  test.setTimeout(40_000)
  await withTwo(browser, async (host, guest) => {
    const card = await addRectangle(host, 'Card')
    await host.page.evaluate(() => {
      const store = window.openPencil?.getStore?.()
      if (store) store.state.documentName = 'Checkout'
    })
    const link = await hostBoard(host)
    await expect(host.page.getByTestId('tabbar-board')).toHaveCount(1)
    await joinBoard(guest, link)
    const tabs = guest.page.getByTestId('tabbar-tab')
    const board = tabs.filter({ has: guest.page.getByTestId('tabbar-board') })
    await expect(board).toContainText('Checkout')
    await expect(board).toContainText('Dana')
    await expect(tabs).toHaveCount(2)

    // The same link again brings the open board forward.
    await tabs.first().click()
    await joinBoard(guest, link)
    await expect(tabs).toHaveCount(2)
    await expect.poll(() => layerName(guest, card)).toBe('Card')

    await guest.page.getByTestId('collab-share-button').click()
    await guest.page.getByTestId('collab-leave').click()
    await expect.poll(() => roomStatus(guest)).toBeNull()
    await expect(board).toHaveCount(0)
    await joinBoard(guest, link)
    await arrive(guest)
    await expect(board).toHaveCount(1)
    await expect(tabs).toHaveCount(2)
  })
})

test('the name given for hosting is the one joining starts with, and back', async ({ browser }) => {
  await withTwo(browser, async (host, guest) => {
    await addRectangle(host, 'Card')
    const link = await hostBoard(host)
    const share = guest.page.getByTestId('collab-share-button')
    await share.click()
    await guest.page.getByTestId('collab-name-input').fill('Bea')
    await guest.page.getByTestId('collab-join-instead').click()
    await guest.page.getByTestId('join-board-link').fill(link)
    await guest.page.getByTestId('join-board-continue').click()
    const name = guest.page.getByTestId('join-board-name')
    await expect(name).toHaveValue('Bea')
    await name.fill('Cleo')
    await guest.page.getByTestId('join-board-confirm').click()
    await arrive(guest)

    await guest.page.getByTestId('tabbar-tab').first().click()
    await share.click()
    await expect(guest.page.getByTestId('collab-name-input')).toHaveValue('Cleo')
  })
})
