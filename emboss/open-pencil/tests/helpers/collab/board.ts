import type { Browser, BrowserContext, Page } from '@playwright/test'

import type { SizeLimits } from '@open-pencil/collab/hosting'

import { expect, openContext } from '#tests/e2e/fixtures'
import { CanvasHelper } from '#tests/helpers/canvas'
import { useOwnClipboard } from '#tests/helpers/clipboard'

import type { TestBroker } from './broker'

/** Browsers with the app open, which meet on boards through a broker on this device. */
export type Peer = {
  context: BrowserContext
  page: Page
  canvas: CanvasHelper
}

/** Keeps the page's peer connections at hand, so a test can cut them as a lost network does. */
function keepConnections() {
  const connections: RTCPeerConnection[] = []
  const Original = window.RTCPeerConnection
  window.RTCPeerConnection = class extends Original {
    constructor(configuration?: RTCConfiguration) {
      super(configuration)
      connections.push(this)
    }
  }
  window.boardTest = {
    made: () => connections.length,
    cut: () => {
      for (const connection of connections) connection.close()
    }
  }
}

/** A browser with an empty document open, whose boards are introduced by the test's broker. */
export async function createPeer(
  browser: Browser,
  name: string,
  broker: Pick<TestBroker, 'url'>
): Promise<Peer> {
  const context = await openContext(browser, { viewport: { width: 1280, height: 800 } })
  try {
    await context.addInitScript(keepConnections)
    await useOwnClipboard(context)
    const page = await context.newPage()
    await page.goto(`/?test&introducer=${encodeURIComponent(broker.url)}`)
    await page.waitForFunction(() => window.openPencil?.test?.collab !== undefined)
    await page.evaluate(
      (localName) => window.openPencil?.test?.collab?.setLocalName(localName),
      name
    )
    const canvas = new CanvasHelper(page)
    await canvas.waitForInit()
    canvas.errors.length = 0
    return { context, page, canvas }
  } catch (error) {
    await context.close()
    throw error
  }
}

/** What Chromium says when the automation server, which these tests do without, is not there. */
const NO_AUTOMATION =
  /^WebSocket connection to 'ws:\/\/127\.0\.0\.1:7600\/[^']*' failed: Error in connection establishment: net::ERR_CONNECTION_REFUSED$/

/** What went wrong in the page. */
export function boardErrors(peer: Peer): string[] {
  return peer.canvas.errors.filter((error) => !NO_AUTOMATION.test(error))
}

/** Hosts the peer's document, lets everyone with the link straight in, and gives the link. */
export function hostBoard(peer: Peer, sizeLimits?: Partial<SizeLimits>): Promise<string> {
  return peer.page.evaluate((limits) => {
    const collab = window.openPencil?.test?.collab
    if (!collab) throw new Error('Collaboration bridge unavailable')
    return collab.host(limits)
  }, sizeLimits)
}

/** Joins the board of a link, in a tab of its own. */
export async function joinBoard(peer: Peer, link: string): Promise<void> {
  await peer.page.evaluate((invite) => {
    const collab = window.openPencil?.test?.collab
    if (!collab) throw new Error('Collaboration bridge unavailable')
    collab.join(invite)
  }, link)
  await arrive(peer)
}

/** Waits until the peer is on a board; a browser's first connection takes a few seconds. */
export function arrive(peer: Peer) {
  return expect.poll(() => roomStatus(peer), { timeout: 30_000 }).toBe('live')
}

/** The active tab's room status, from the test bridge. */
export function roomStatus(peer: Peer) {
  return peer.page.evaluate(() => window.openPencil?.test?.collab?.status() ?? null)
}

export function peerCount(peer: Peer) {
  return peer.page.evaluate(() => window.openPencil?.test?.collab?.peerCount())
}

/** Cuts every connection the peer has, as a lost network does. */
export function cutConnections(peer: Peer) {
  return peer.page.evaluate(() => window.boardTest?.cut())
}

/** Adds a named rectangle to the active tab's first page and returns its ID. */
export function addRectangle(peer: Peer, name: string): Promise<string> {
  return peer.page.evaluate((layerName) => {
    const store = window.openPencil?.getStore?.()
    if (!store) throw new Error('OpenPencil store not initialized')
    const pageId = store.graph.getPages()[0]?.id
    if (!pageId) throw new Error('No page')
    return store.graph.createNode('RECTANGLE', pageId, { name: layerName, width: 80, height: 60 })
      .id
  }, name)
}

export function renameLayer(peer: Peer, id: string, name: string) {
  return peer.page.evaluate(
    ([nodeId, layerName]) => {
      window.openPencil?.getStore?.().updateNode(nodeId, { name: layerName })
    },
    [id, name] as const
  )
}

export function layerName(peer: Peer, id: string) {
  return peer.page.evaluate(
    (nodeId) => window.openPencil?.getStore?.().graph.getNode(nodeId)?.name,
    id
  )
}
