import type { SizeLimits } from '@open-pencil/collab/hosting'

import { expect, test } from '#tests/e2e/fixtures'
import {
  addRectangle,
  boardErrors,
  createPeer,
  hostBoard,
  joinBoard,
  layerName,
  renameLayer,
  roomStatus,
  type Peer
} from '#tests/helpers/collab/board'
import { startBroker } from '#tests/helpers/collab/broker'

const LAYERS = 3000
const KB = 1024
/** A board that a few large layers fill. */
const SMALL: Partial<SizeLimits> = {
  board: 6000 * KB,
  sent: 4000 * KB,
  guests: 5000 * KB,
  guest: 3000 * KB,
  guestReserve: 240 * KB,
  reserve: 300 * KB
}

/** A host's board with one card on it, and a guest who may edit. */
async function withGuest(
  browser: Parameters<typeof createPeer>[0],
  run: (host: Peer, guest: Peer, cardId: string) => Promise<void>,
  sizeLimits?: Partial<SizeLimits>
) {
  const broker = await startBroker()
  const peers: Peer[] = []
  try {
    const host = await createPeer(browser, 'Dana', broker)
    peers.push(host)
    const guest = await createPeer(browser, 'Ana', broker)
    peers.push(guest)
    const cardId = await addRectangle(host, 'Card')
    await joinBoard(guest, await hostBoard(host, sizeLimits))
    await run(host, guest, cardId)
  } finally {
    for (const peer of peers) await peer.context.close()
    await broker.close()
  }
}

/** How many layers the document's pages hold. */
function layerCount(peer: Peer) {
  return peer.page.evaluate(() => {
    const graph = window.openPencil?.getStore?.().graph
    const count = (id: string): number =>
      (graph?.getChildren(id) ?? []).reduce((sum, child) => sum + 1 + count(child.id), 0)
    return (graph?.getPages() ?? []).reduce((sum, page) => sum + count(page.id), 0)
  })
}

/** Draws a layer that takes about this much of the host's memory. */
const addLarge = (peer: Peer, name: string, kilobytes: number) =>
  addRectangle(peer, name.padEnd((kilobytes * KB) / 2, '.'))

/** Draws layers and, once the board has them, deletes them again. */
async function drawAndDelete(peer: Peer, count: number) {
  const drawn = await peer.page.evaluate((layers) => {
    const graph = window.openPencil?.getStore?.().graph
    if (!graph) throw new Error('No document')
    const [page] = graph.getPages()
    return Array.from(
      { length: layers },
      () => graph.createNode('RECTANGLE', page.id, { name: 'Gone' }).id
    )
  }, count)
  await peer.page.evaluate((ids) => {
    for (const id of ids) window.openPencil?.getStore?.().graph.deleteNode(id)
  }, drawn)
}

/** The size of every picture the document holds. */
function pictureSizes(peer: Peer) {
  return peer.page.evaluate(() =>
    [...(window.openPencil?.getStore?.().graph.images.values() ?? [])].map(
      (bytes) => bytes.byteLength
    )
  )
}

test('a guest pastes thousands of layers at once, and the board takes them all', async ({
  browser
}) => {
  // It takes about 35 seconds.
  test.setTimeout(100_000)
  await withGuest(browser, async (host, guest, cardId) => {
    const before = await layerCount(host)
    await guest.page.evaluate((count) => {
      const shapes = Array.from(
        { length: count },
        (_, index) =>
          `<rect x="${(index % 60) * 12}" y="${Math.floor(index / 60) * 12}" width="10" height="10" fill="#${(index % 4096).toString(16).padStart(3, '0')}"/>`
      )
      const transfer = new DataTransfer()
      transfer.setData(
        'text/plain',
        `<svg xmlns="http://www.w3.org/2000/svg" width="720" height="600">${shapes.join('')}</svg>`
      )
      document.body.dispatchEvent(
        new ClipboardEvent('paste', { clipboardData: transfer, bubbles: true, cancelable: true })
      )
    }, LAYERS)
    await expect
      .poll(() => layerCount(guest), { timeout: 30_000 })
      .toBeGreaterThanOrEqual(before + LAYERS)
    const pasted = await layerCount(guest)
    const start = Date.now()
    await expect.poll(() => layerCount(host), { timeout: 60_000 }).toBe(pasted)
    test.info().annotations.push({ type: 'paste', description: `${Date.now() - start} ms` })

    await renameLayer(guest, cardId, 'After the paste')
    await expect.poll(() => layerName(host, cardId), { timeout: 15_000 }).toBe('After the paste')
    expect(await layerCount(guest)).toBe(pasted)
    // The guest is still in the room, or back in it.
    await expect.poll(() => roomStatus(guest), { timeout: 30_000 }).toBe('live')
    for (const peer of [host, guest]) expect(boardErrors(peer)).toEqual([])
  })
})

test('a picture of several megabytes reaches the host whole', async ({ browser }) => {
  await withGuest(browser, async (host, guest, cardId) => {
    await guest.page.evaluate(async () => {
      const canvas = new OffscreenCanvas(1600, 1200)
      const context = canvas.getContext('2d')
      if (!context) throw new Error('No canvas')
      const noise = context.createImageData(canvas.width, canvas.height)
      // Random pixels do not compress, so the file is as large as a big photo.
      for (let at = 0; at < noise.data.length; at += 65_536)
        crypto.getRandomValues(noise.data.subarray(at, at + 65_536))
      for (let at = 3; at < noise.data.length; at += 4) noise.data[at] = 255
      context.putImageData(noise, 0, 0)
      const blob = await canvas.convertToBlob({ type: 'image/png' })
      const transfer = new DataTransfer()
      transfer.items.add(new File([blob], 'noise.png', { type: 'image/png' }))
      document.body.dispatchEvent(
        new ClipboardEvent('paste', { clipboardData: transfer, bubbles: true, cancelable: true })
      )
    })
    await expect.poll(async () => (await pictureSizes(guest)).length, { timeout: 30_000 }).toBe(1)
    const sizes = await pictureSizes(guest)
    expect(sizes[0]).toBeGreaterThan(4_000_000)
    const start = Date.now()
    await expect.poll(() => pictureSizes(host), { timeout: 90_000 }).toEqual(sizes)
    test
      .info()
      .annotations.push({ type: 'picture', description: `${sizes[0]} B, ${Date.now() - start} ms` })
    await renameLayer(guest, cardId, 'After the picture')
    await expect.poll(() => layerName(host, cardId), { timeout: 15_000 }).toBe('After the picture')
    expect(await roomStatus(guest)).toBe('live')
  })
})

test('a guest adds no links to new addresses, by hand or through an agent', async ({ browser }) => {
  // It takes about 17 seconds.
  test.setTimeout(50_000)
  await withGuest(browser, async (host, guest, cardId) => {
    const answer = await guest.page.evaluate(
      (id) =>
        window.openPencil?.test
          ?.automation?.('tool', {
            name: 'set_interactions',
            args: {
              layers: [id],
              interactions: [{ actions: [{ do: 'URL', url: 'https://new.example/' }] }]
            }
          })
          .then((result) => JSON.stringify(result), String),
      cardId
    )
    expect(answer).toMatch(/someone else/)
    await renameLayer(guest, cardId, 'Renamed')
    await expect.poll(() => layerName(host, cardId)).toBe('Renamed')
    for (const peer of [host, guest]) {
      const links = await peer.page.evaluate(
        (id) => window.openPencil?.getStore?.().graph.getNode(id)?.interactions.length,
        cardId
      )
      expect(links).toBe(0)
    }

    await guest.page.evaluate((id) => window.openPencil?.getStore?.().select([id]), cardId)
    await guest.page.getByRole('tab', { name: 'Prototype' }).click()
    await guest.page.getByRole('button', { name: 'Add interaction' }).click()
    await guest.page.locator('[data-property="action-kind"]').click()
    await expect(guest.page.getByRole('option', { name: 'Back' })).toBeVisible()
    await expect(guest.page.getByRole('option', { name: 'Open link' })).toHaveCount(0)
    await guest.page.keyboard.press('Escape')
    await guest.page.keyboard.press('Escape')

    // Libraries are the host's to turn on.
    await guest.page.getByText('Assets', { exact: true }).click()
    await guest.page.getByRole('button', { name: 'Manage libraries' }).click()
    await expect(guest.page.getByTestId('library-host-decides')).toBeVisible()
    await expect(guest.page.getByRole('button', { name: 'Add library file' })).toHaveCount(0)
  })
})

test('closing the host window ends the board, and the guest keeps a copy', async ({ browser }) => {
  await withGuest(browser, async (host, guest, cardId) => {
    await host.page.close({ runBeforeUnload: false })
    // Told by the window as it goes, well before a lost connection would show.
    const notice = guest.page.getByTestId('board-notice')
    await expect(notice).toHaveAttribute('data-kind', 'copy', { timeout: 10_000 })
    expect(await roomStatus(guest)).toBeNull()
    expect(await layerName(guest, cardId)).toBe('Card')
  })
})

test("when the host's app crashes the guest may leave with a copy", async ({ browser }) => {
  // It takes about 50 seconds.
  test.setTimeout(150_000)
  await withGuest(browser, async (host, guest, cardId) => {
    const devtools = await host.context.newCDPSession(host.page)
    // The page dies before it can answer.
    void devtools.send('Page.crash').catch(() => undefined)
    const notice = guest.page.getByTestId('board-notice')
    await expect(notice).toHaveAttribute('data-kind', 'connection', { timeout: 30_000 })
    await notice.getByTestId('board-notice-leave').click({ timeout: 75_000 })
    expect(await roomStatus(guest)).toBeNull()
    expect(await layerName(guest, cardId)).toBe('Card')
  })
})

test('a full board says so on both sides, and making room lets the guest go on', async ({
  browser
}) => {
  // It takes about 28 seconds.
  test.setTimeout(80_000)
  await withGuest(
    browser,
    async (host, guest, cardId) => {
      const offer = host.page.locator('[data-slot="toast"]').getByRole('button', {
        name: 'Make room'
      })
      const told = guest.page.locator('[data-slot="toast"]')
      await expect.poll(() => layerName(guest, cardId)).toBe('Card')
      await addLarge(guest, 'Large', 2500)
      await expect.poll(() => layerCount(host)).toBe(2)
      await expect(offer).toBeVisible()
      await expect(told).toHaveCount(1)

      await addLarge(guest, 'Too much', 2000)
      await expect.poll(() => layerCount(guest)).toBe(2)
      await expect(told).toHaveCount(2)
      await renameLayer(guest, cardId, 'Still renamed')
      await expect.poll(() => layerName(host, cardId)).toBe('Still renamed')
      expect(await layerCount(host)).toBe(2)

      const size = host.page.getByTestId('board-size')
      await host.page.getByTestId('collab-share-button').click()
      await expect(host.page.getByTestId('board-stop-hosting')).toBeVisible()
      await expect(size).toHaveCount(0)
      // What was deleted still takes room, until the board is opened again.
      await expect
        .poll(
          async () => {
            // Counted a while after the last deletion, when the panel shows what that left.
            const shown = await size.count()
            if (shown === 0) await drawAndDelete(host, 300)
            return shown
          },
          { timeout: 60_000, intervals: [1000] }
        )
        .toBe(1)
      await size.getByTestId('board-make-room').click()
      await expect(size).toHaveCount(0)
      expect(await layerCount(host)).toBe(2)

      await expect
        .poll(
          async () => {
            if ((await layerCount(guest)) === 2) await addLarge(guest, 'Now it fits', 1500)
            return layerCount(host)
          },
          { timeout: 20_000, intervals: [500] }
        )
        .toBe(3)
      expect(await layerCount(guest)).toBe(3)
      expect(await roomStatus(guest)).toBe('live')
      for (const peer of [host, guest]) expect(boardErrors(peer)).toEqual([])
    },
    SMALL
  )
})
