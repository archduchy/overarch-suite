import { expect, test } from '#tests/e2e/fixtures'
import {
  addRectangle,
  arrive,
  cutConnections,
  createPeer,
  hostBoard,
  joinBoard,
  layerName,
  renameLayer,
  type Peer
} from '#tests/helpers/collab/board'
import { startBroker } from '#tests/helpers/collab/broker'

/** Dana's browser and Ana's, on Dana's board with one layer. */
async function withBoard(
  browser: Parameters<typeof createPeer>[0],
  run: (host: Peer, guest: Peer, card: string) => Promise<void>
) {
  const broker = await startBroker()
  const peers: Peer[] = []
  try {
    for (const name of ['Dana', 'Ana']) peers.push(await createPeer(browser, name, broker))
    const [host, guest] = peers
    const card = await addRectangle(host, 'Card')
    await joinBoard(guest, await hostBoard(host))
    await expect.poll(() => layerName(guest, card)).toBe('Card')
    await run(host, guest, card)
  } finally {
    for (const peer of peers) await peer.context.close()
    await broker.close()
  }
}

/** Adds many layers at once, more than one message holds. */
function addMany(peer: Peer, count: number) {
  return peer.page.evaluate((layers) => {
    const store = window.openPencil?.getStore?.()
    const page = store?.graph.getPages()[0]
    if (!store || !page) throw new Error('No page')
    for (let index = 0; index < layers; index++)
      store.graph.createNode('RECTANGLE', page.id, { name: `Layer ${index}`, x: index })
  }, count)
}

function layerCount(peer: Peer) {
  return peer.page.evaluate(() => {
    const graph = window.openPencil?.getStore?.().graph
    return graph?.getChildren(graph.getPages()[0].id).length
  })
}

test('a guest whose network is gone draws without an error, and gets the code editor later', async ({
  browser
}) => {
  // It takes about 12 seconds.
  test.setTimeout(40_000)
  await withBoard(browser, async (host, guest) => {
    const { page, canvas } = guest
    const errors = page.locator('[data-slot="toast"]').filter({ hasText: 'Something went wrong' })
    await guest.context.setOffline(true)
    await cutConnections(guest)
    // The first layer selected brings the code editor, which has to wait for the network.
    const failed = page.waitForEvent('requestfailed', (request) =>
      request.url().includes('CodeEditor')
    )
    await page.keyboard.press('r')
    await canvas.drag(300, 300, 360, 360)
    await expect.poll(() => layerCount(guest)).toBe(2)
    await failed
    await expect(errors).toHaveCount(0)

    await guest.context.setOffline(false)
    await page.getByTestId('properties-tab-code').click()
    await expect(page.locator('[data-slot="code-editor"] .cm-content')).toBeVisible({
      timeout: 30_000
    })
    await expect(errors).toHaveCount(0)
    await expect.poll(() => layerCount(host), { timeout: 30_000 }).toBe(2)
  })
})

test('connections cut at awkward moments lose no edit and raise nothing', async ({ browser }) => {
  // It takes about 47 seconds.
  test.setTimeout(140_000)
  await withBoard(browser, async (host, guest, card) => {
    const thrown: string[] = []
    for (const { page } of [host, guest])
      page.on('pageerror', (error) => thrown.push(error.stack ?? error.message))
    let layers = 1
    for (const [round, [cutting, other]] of [
      [guest, host],
      [host, guest]
    ].entries()) {
      // While thousands of layers are on their way, and again as the two are finding each other.
      await addMany(cutting, 1500)
      await cutConnections(cutting)
      await addMany(other, 1500)
      layers += 3000
      const made = await guest.page.evaluate(() => window.boardTest?.made() ?? 0)
      await renameLayer(guest, card, `Card ${round}`)
      await expect
        .poll(() => guest.page.evaluate(() => window.boardTest?.made() ?? 0), { timeout: 30_000 })
        .toBeGreaterThan(made)
      await cutConnections(guest)
      await expect.poll(() => layerCount(host), { timeout: 60_000 }).toBe(layers)
      await expect.poll(() => layerCount(guest), { timeout: 60_000 }).toBe(layers)
      await arrive(guest)
      expect(await layerName(host, card)).toBe(`Card ${round}`)
    }
    expect(thrown).toEqual([])
    for (const { page } of [host, guest])
      await expect(page.locator('[data-slot="toast"]')).toHaveCount(0)
  })
})
