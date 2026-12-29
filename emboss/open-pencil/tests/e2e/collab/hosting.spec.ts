import type { BrowserContext, Page } from '@playwright/test'

import { expect, test } from '#tests/e2e/fixtures'
import {
  addRectangle,
  arrive,
  boardErrors,
  createPeer,
  layerName,
  peerCount,
  renameLayer,
  roomStatus,
  type Peer
} from '#tests/helpers/collab/board'
import { startBroker, type TestBroker } from '#tests/helpers/collab/broker'

/** A board under test: its broker, and everyone's browsers, closed at the end. */
async function withBoard(
  run: (broker: TestBroker, open: (name: string) => Promise<Peer>) => Promise<void>,
  browser: Parameters<typeof createPeer>[0]
) {
  const broker = await startBroker()
  const peers: Peer[] = []
  try {
    await run(broker, async (name) => {
      const peer = await createPeer(browser, name, broker)
      peers.push(peer)
      return peer
    })
  } finally {
    for (const peer of peers) await peer.context.close()
    await broker.close()
  }
}

async function readClipboard(context: BrowserContext, page: Page) {
  await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  return page.evaluate(() => navigator.clipboard.readText())
}

/** Hosts through the Share panel, which stays open, and gives the link its button copies. */
async function shareBoard(host: Peer): Promise<string> {
  await host.context.grantPermissions(['clipboard-read', 'clipboard-write'])
  await host.page.getByTestId('collab-share-button').click()
  await host.page.getByTestId('collab-host-board').click()
  await expect(host.page.getByTestId('collab-room-status')).toHaveAttribute('data-status', 'alone')
  await host.page.getByTestId('collab-copy-link').click()
  return readClipboard(host.context, host.page)
}

async function openSharePanel(peer: Peer) {
  const button = peer.page.getByTestId('collab-share-button')
  if ((await button.getAttribute('data-state')) !== 'open') await button.click()
}

/** Pastes a link from the Share panel's join line, up to the question. */
async function pasteLink(guest: Peer, text: string) {
  await guest.page.getByTestId('collab-share-button').click()
  await guest.page.getByTestId('collab-join-instead').click()
  await guest.page.getByTestId('join-board-link').fill(text)
  await guest.page.getByTestId('join-board-continue').click()
}

async function join(guest: Peer, link: string) {
  await pasteLink(guest, link)
  await guest.page.getByTestId('join-board-confirm').click()
}

function letIn(host: Peer, name: string) {
  return host.page
    .getByTestId('board-door-card')
    .filter({ hasText: name })
    .getByRole('button', { name: 'Let in' })
    .click()
}

test('a guest knocks, is let in, and edits both ways; the link shows nowhere', async ({
  browser
}) => {
  test.setTimeout(90_000)
  await withBoard(async (broker, open) => {
    const host = await open('Dana')
    const guest = await open('Ana')
    const own = await addRectangle(guest, 'My own work')
    const nodeId = await addRectangle(host, 'Shared card')

    const link = await shareBoard(host)
    expect(link).toMatch(/^emboss:\/\/join\/1\//)
    await host.page.keyboard.press('Escape')

    await pasteLink(guest, `Come and look: ${link} see you there`)
    // Nothing is contacted before the person agrees.
    const before = broker.connections()
    await expect(guest.page.getByTestId('join-board-confirm')).toBeVisible()
    expect(broker.connections()).toBe(before)
    expect(await guest.page.evaluate(() => window.boardTest?.made())).toBe(0)
    await guest.page.getByTestId('join-board-confirm').click()

    await expect(guest.page.getByTestId('join-board-progress')).toHaveAttribute(
      'data-phase',
      'at-the-door',
      { timeout: 30_000 }
    )
    await letIn(host, 'Ana')
    await arrive(guest)
    await expect.poll(() => layerName(guest, nodeId)).toBe('Shared card')
    expect(await layerName(guest, own)).toBeUndefined()
    await expect(guest.page.getByTestId('tabbar-tab')).toHaveCount(2)

    await renameLayer(guest, nodeId, 'Renamed by Ana')
    await expect.poll(() => layerName(host, nodeId)).toBe('Renamed by Ana')
    await renameLayer(host, nodeId, 'Renamed by Dana')
    await expect.poll(() => layerName(guest, nodeId)).toBe('Renamed by Dana')

    const [, secret] = link.split('#')
    for (const peer of [host, guest]) {
      const seen = await peer.page.evaluate(() =>
        JSON.stringify([
          location.href,
          document.title,
          document.documentElement.outerHTML,
          // oxlint-disable-next-line @open-pencil/runtime/no-direct-storage-access -- Reads all of it for the link.
          Object.entries(localStorage),
          // oxlint-disable-next-line @open-pencil/runtime/no-direct-storage-access -- As above.
          Object.entries(sessionStorage),
          history.state
        ])
      )
      for (const part of secret.split('.')) expect(seen.includes(part)).toBe(false)
      expect(boardErrors(peer)).toEqual([])
    }
    const sent = broker.published.map(({ payload }) => new TextDecoder().decode(payload)).join('\n')
    for (const word of ['Ana', 'Dana', 'Shared card', 'candidate', ...secret.split('.')]) {
      expect(sent.includes(word)).toBe(false)
    }
    expect(broker.published.some(({ retained }) => retained)).toBe(false)
  }, browser)
})

test('someone turned away at the door learns it, and may try again', async ({ browser }) => {
  test.setTimeout(90_000)
  await withBoard(async (_broker, open) => {
    const host = await open('Dana')
    const guest = await open('Ana')
    const link = await shareBoard(host)
    await host.page.keyboard.press('Escape')
    await join(guest, link)
    const card = host.page.getByTestId('board-door-card')
    await card.getByTestId('board-door-decline').click()
    const progress = guest.page.getByTestId('join-board-progress')
    await expect(progress).toHaveAttribute('data-phase', 'over')
    await guest.page.getByTestId('join-board-retry').click()
    await letIn(host, 'Ana')
    await arrive(guest)
  }, browser)
})

test('view-only guests change nothing, until the host lets them edit', async ({ browser }) => {
  test.setTimeout(90_000)
  await withBoard(async (_broker, open) => {
    const host = await open('Dana')
    const guest = await open('Ana')
    const nodeId = await addRectangle(host, 'Card')
    const link = await shareBoard(host)
    await host.page.getByTestId('board-door').click()
    await join(guest, link)
    await arrive(guest)
    await expect.poll(() => layerName(guest, nodeId)).toBe('Card')

    await openSharePanel(host)
    const role = host.page.getByTestId('board-person').getByRole('combobox')
    await role.click()
    await host.page.getByRole('option', { name: 'Can only view' }).click()
    await guest.page.getByTestId('collab-share-button').click()
    await expect(guest.page.getByTestId('joined-board-role')).toContainText(/only view/)
    await guest.page.keyboard.press('Escape')

    await guest.page.evaluate((id) => window.openPencil?.getStore?.().select([id]), nodeId)
    await guest.canvas.canvas.focus()
    await guest.page.keyboard.press('Delete')
    // Claude and other agents work on the document without the editor's own guard.
    const refused = await guest.page.evaluate(
      (id) =>
        window.openPencil?.test
          ?.automation?.('tool', { name: 'update_node', args: { id, name: 'By an agent' } })
          .then((result) => JSON.stringify(result), String),
      nodeId
    )
    expect(refused).toMatch(/view only/)
    expect(await layerName(guest, nodeId)).toBe('Card')
    expect(await layerName(host, nodeId)).toBe('Card')

    await role.click()
    await host.page.getByRole('option', { name: 'Can edit' }).click()
    await expect
      .poll(async () => {
        await renameLayer(guest, nodeId, 'Edited')
        return layerName(host, nodeId)
      })
      .toBe('Edited')
  }, browser)
})

test('someone removed is out, keeps a copy, and cannot come back with any link they had', async ({
  browser
}) => {
  test.setTimeout(120_000)
  await withBoard(async (_broker, open) => {
    const host = await open('Dana')
    const guest = await open('Ana')
    const other = await open('Ben')
    const nodeId = await addRectangle(host, 'Card')
    const link = await shareBoard(host)
    await host.page.getByTestId('board-door').click()
    await join(guest, link)
    await arrive(guest)
    await expect.poll(() => layerName(guest, nodeId)).toBe('Card')

    await openSharePanel(host)
    await host.page.getByTestId('board-remove-person').click()
    await expect(guest.page.getByTestId('board-notice')).toBeVisible()
    expect(await roomStatus(guest)).toBeNull()
    expect(await layerName(guest, nodeId)).toBe('Card')
    await expect.poll(() => peerCount(host)).toBe(0)

    await renameLayer(guest, nodeId, 'Only in the copy')
    await join(guest, link)
    await expect(guest.page.getByTestId('join-board-progress')).toHaveAttribute(
      'data-phase',
      'over',
      { timeout: 30_000 }
    )
    expect(await layerName(host, nodeId)).toBe('Card')

    // The link the host has now lets other people in.
    await openSharePanel(host)
    await host.page.getByTestId('collab-copy-link').click()
    const next = await readClipboard(host.context, host.page)
    expect(next).not.toBe(link)
    await join(other, next)
    await arrive(other)
    await expect.poll(() => layerName(other, nodeId)).toBe('Card')
  }, browser)
})

test('a new link turns the old one off while people on the board stay', async ({ browser }) => {
  test.setTimeout(120_000)
  await withBoard(async (_broker, open) => {
    const host = await open('Dana')
    const guest = await open('Ana')
    const late = await open('Ben')
    const nodeId = await addRectangle(host, 'Card')
    const old = await shareBoard(host)
    await host.page.getByTestId('board-door').click()
    await join(guest, old)
    await arrive(guest)
    await expect.poll(() => layerName(guest, nodeId)).toBe('Card')
    await openSharePanel(host)
    await host.page.getByTestId('board-new-link').click()
    await join(late, old)
    await expect(late.page.getByTestId('join-board-progress')).toHaveAttribute(
      'data-phase',
      'over',
      { timeout: 30_000 }
    )
    await renameLayer(guest, nodeId, 'Still here')
    await expect.poll(() => layerName(host, nodeId)).toBe('Still here')
  }, browser)
})

test('stopping asks while guests are here, and they keep a copy only if allowed', async ({
  browser
}) => {
  test.setTimeout(120_000)
  await withBoard(async (_broker, open) => {
    const host = await open('Dana')
    const guest = await open('Ana')
    const nodeId = await addRectangle(host, 'Card')
    const link = await shareBoard(host)
    await host.page.getByTestId('board-door').click()
    await host.page.getByTestId('board-keep-copy').click()
    await join(guest, link)
    await arrive(guest)
    await expect.poll(() => layerName(guest, nodeId)).toBe('Card')

    await openSharePanel(host)
    await host.page.getByTestId('board-stop-hosting').click()
    const question = host.page.getByRole('alertdialog')
    await question.getByRole('button', { name: 'Keep hosting' }).click()
    expect(await roomStatus(guest)).toBe('live')

    await openSharePanel(host)
    await host.page.getByTestId('board-stop-hosting').click()
    await question.getByRole('button', { name: 'Stop hosting' }).click()
    await expect(guest.page.getByTestId('join-board-ended')).toBeVisible()
    await expect(guest.page.getByTestId('tabbar-tab')).toHaveCount(1)
    expect(await roomStatus(host)).toBeNull()
    expect(await layerName(host, nodeId)).toBe('Card')
  }, browser)
})

test('comments reach everyone on the board', async ({ browser }) => {
  test.setTimeout(90_000)
  await withBoard(async (_broker, open) => {
    const host = await open('Dana')
    const guest = await open('Ana')
    await addRectangle(host, 'Card')
    const link = await shareBoard(host)
    await host.page.getByTestId('board-door').click()
    await join(guest, link)
    await arrive(guest)
    await guest.canvas.canvas.focus()
    await guest.page.keyboard.press('c')
    const box = await guest.canvas.canvas.boundingBox()
    if (!box) throw new Error('Canvas has no bounding box')
    await guest.page.mouse.click(box.x + 300, box.y + 250)
    const composer = guest.page.getByRole('textbox', { name: 'Add a comment' })
    await composer.fill('Looks good')
    await composer.press('Enter')
    await expect
      .poll(() => host.page.locator('[data-slot="comment-pin"]:not([data-draft])').count())
      .toBeGreaterThan(0)
  }, browser)
})

test('nothing outside is contacted until someone hosts or joins', async ({ browser }) => {
  await withBoard(async (broker, open) => {
    const peer = await open('Dana')
    const outside: string[] = []
    peer.page.on('request', (request) => {
      const { hostname } = new URL(request.url())
      if (hostname && !['localhost', '127.0.0.1'].includes(hostname)) outside.push(hostname)
    })
    await peer.page.reload()
    await peer.canvas.waitForInit()
    await addRectangle(peer, 'Card')
    await peer.page.getByTestId('collab-share-button').click()
    await expect(peer.page.getByTestId('collab-host-board')).toBeVisible()
    expect(broker.connections()).toBe(0)
    expect(await peer.page.evaluate(() => window.boardTest?.made())).toBe(0)
    expect(outside).toEqual([])

    await peer.page.getByTestId('collab-host-board').click()
    await expect.poll(() => broker.connections()).toBe(1)
  }, browser)
})
