import { expect, test } from '#tests/e2e/fixtures'
import {
  addRectangle,
  boardErrors,
  createPeer,
  cutConnections,
  hostBoard,
  joinBoard,
  layerName,
  peerCount,
  renameLayer,
  roomStatus,
  type Peer
} from '#tests/helpers/collab/board'
import { startBroker } from '#tests/helpers/collab/broker'

async function closeAll(peers: Peer[], broker: { close: () => Promise<void> }) {
  for (const peer of peers) await peer.context.close()
  await broker.close()
}

function cursorCount(peer: Peer) {
  return peer.page.evaluate(
    () => window.openPencil?.getStore?.().state.presenceCursors.length ?? null
  )
}

test('people on a board share edits, selections, and cursors, also after a lost connection', async ({
  browser
}) => {
  test.setTimeout(120_000)
  const broker = await startBroker()
  const peers: Peer[] = []
  try {
    const host = await createPeer(browser, 'Host', broker)
    peers.push(host)
    const guest = await createPeer(browser, 'Guest', broker)
    peers.push(guest)
    const nodeId = await addRectangle(host, 'Shared rectangle')
    await joinBoard(guest, await hostBoard(host))
    await expect.poll(() => layerName(guest, nodeId)).toBe('Shared rectangle')
    await expect.poll(() => peerCount(host)).toBe(1)
    await expect.poll(() => peerCount(guest)).toBe(1)

    await guest.page.evaluate((id) => {
      const store = window.openPencil?.getStore?.()
      if (!store) throw new Error('OpenPencil store not initialized')
      store.updateNode(id, { name: 'Edited by Guest', x: 320 })
      store.select([id])
      window.openPencil?.test?.collab?.updateSelection([id])
      window.openPencil?.test?.collab?.updateCursor(420, 260, store.state.currentPageId)
    }, nodeId)
    await expect.poll(() => layerName(host, nodeId)).toBe('Edited by Guest')
    await expect
      .poll(() => host.page.evaluate(() => window.openPencil?.test?.collab?.peerSelections()[0]))
      .toEqual([nodeId])
    await expect.poll(() => cursorCount(host)).toBe(1)

    // Both keep working while they cannot reach each other, and it comes together afterwards.
    broker.pause()
    await cutConnections(guest)
    await expect(guest.page.getByTestId('board-notice')).toBeVisible()
    await guest.page.evaluate((id) => {
      window.openPencil?.getStore?.().updateNode(id, { y: 280 })
    }, nodeId)
    await renameLayer(host, nodeId, 'Edited by Host')
    broker.resume()
    for (const peer of [host, guest]) {
      await expect
        .poll(
          () =>
            peer.page.evaluate((id) => {
              const node = window.openPencil?.getStore?.().graph.getNode(id)
              return node ? { name: node.name, y: node.y } : null
            }, nodeId),
          { timeout: 45_000 }
        )
        .toEqual({ name: 'Edited by Host', y: 280 })
    }
    await expect(guest.page.getByTestId('board-notice')).toHaveCount(0)

    expect(boardErrors(guest)).toEqual([])
    await guest.context.close()
    peers.pop()
    await expect.poll(() => peerCount(host), { timeout: 30_000 }).toBe(0)
    await expect.poll(() => cursorCount(host)).toBe(0)
    expect(boardErrors(host)).toEqual([])
  } finally {
    await closeAll(peers, broker)
  }
})

test('two board tabs stay live at once, each syncing with its own host', async ({ browser }) => {
  test.setTimeout(90_000)
  const broker = await startBroker()
  const peers: Peer[] = []
  try {
    const hostA = await createPeer(browser, 'Host A', broker)
    peers.push(hostA)
    const hostB = await createPeer(browser, 'Host B', broker)
    peers.push(hostB)
    const guest = await createPeer(browser, 'Guest', broker)
    peers.push(guest)
    const own = await addRectangle(guest, 'My own work')

    await joinBoard(guest, await hostBoard(hostA))
    await expect.poll(() => roomStatus(guest)).toBe('live')
    expect(await layerName(guest, own)).toBeUndefined()
    const inBoardA = await addRectangle(guest, 'For A')
    await joinBoard(guest, await hostBoard(hostB))
    await expect(guest.page.getByTestId('tabbar-tab')).toHaveCount(3)

    await expect.poll(() => layerName(hostA, inBoardA)).toBe('For A')
    expect(await layerName(hostB, inBoardA)).toBeUndefined()
    for (const host of [hostA, hostB]) await expect.poll(() => peerCount(host)).toBe(1)
    await guest.page.getByTestId('tabbar-tab').first().click()
    await expect.poll(() => layerName(guest, own)).toBe('My own work')
    expect(await roomStatus(guest)).toBeNull()
  } finally {
    await closeAll(peers, broker)
  }
})

test("a guest's page list shows which page the host is on, and who is there on hover", async ({
  browser
}) => {
  test.setTimeout(90_000)
  const broker = await startBroker()
  const peers: Peer[] = []
  try {
    const host = await createPeer(browser, 'Host', broker)
    peers.push(host)
    const guest = await createPeer(browser, 'Guest', broker)
    peers.push(guest)
    await addRectangle(host, 'Card')
    await joinBoard(guest, await hostBoard(host))
    await expect.poll(() => roomStatus(guest)).toBe('live')

    // A real pointer over the canvas, as people move it, not the test hook.
    const box = await host.canvas.canvas.boundingBox()
    if (!box) throw new Error('Canvas has no bounding box')
    await host.page.mouse.move(box.x + 120, box.y + 80)
    await host.page.mouse.move(box.x + 160, box.y + 100, { steps: 4 })

    const marker = guest.page.getByTestId('pages-item').getByTestId('presence-markers')
    await expect(marker).toHaveAttribute('aria-label', 'Host')

    // Hovering the page shows who is there and lets the guest follow them.
    await guest.page.getByTestId('pages-item').hover()
    const card = guest.page.getByTestId('page-presence-card')
    await expect(card).toBeVisible()
    await expect(card.getByRole('button', { name: 'Follow Host' })).toBeVisible()
    expect(boardErrors(guest)).toEqual([])
  } finally {
    await closeAll(peers, broker)
  }
})

test('Share works on a phone, and the people popover returns focus', async ({ browser }) => {
  const broker = await startBroker()
  const peers: Peer[] = []
  try {
    const peer = await createPeer(browser, 'Mobile', broker)
    peers.push(peer)
    await peer.page.setViewportSize({ width: 390, height: 844 })
    await peer.page.getByTestId('mobile-share').click()
    await peer.page.getByTestId('collab-host-board').click()
    await expect(peer.page.getByTestId('collab-copy-link')).toBeVisible()
    await peer.page.keyboard.press('Escape')

    const trigger = peer.page.getByRole('button', { name: 'On this board: Mobile', exact: true })
    await trigger.focus()
    await trigger.press('Enter')
    await peer.page.keyboard.press('Escape')
    await expect(trigger).toBeFocused()

    await peer.page.getByTestId('mobile-share').click()
    await peer.page.getByTestId('board-stop-hosting').click()
    await expect(trigger).toHaveCount(0)
    expect(boardErrors(peer)).toEqual([])
  } finally {
    await closeAll(peers, broker)
  }
})
