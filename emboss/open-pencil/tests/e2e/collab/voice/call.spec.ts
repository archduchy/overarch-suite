import type { Page } from '@playwright/test'

import { expect, test } from '#tests/e2e/fixtures'
import {
  boardErrors,
  createPeer,
  hostBoard,
  joinBoard,
  roomStatus,
  type Peer
} from '#tests/helpers/collab/board'
import { startBroker } from '#tests/helpers/collab/broker'
import { FAKE_MICROPHONE_ARGS, muteButton, voicePopover } from '#tests/helpers/collab/voice'

// The fake prompt answers itself, so every context may use the microphone.
test.use({ launchOptions: { args: [...FAKE_MICROPHONE_ARGS, '--use-fake-ui-for-media-stream'] } })

declare global {
  interface Window {
    openMicrophones?: () => number
  }
}

async function startOrJoin(page: Page, name: 'Start voice call' | 'Join voice call') {
  await page.getByRole('button', { name, exact: true }).click()
  await voicePopover(page).getByRole('button', { name, exact: true }).click()
  await expect(muteButton(page)).toBeVisible()
  await page.keyboard.press('Escape')
}

/** Keeps the microphones the page opened at hand, to see that none stays open. */
function keepMicrophones() {
  const tracks: MediaStreamTrack[] = []
  const devices = navigator.mediaDevices
  const open = devices.getUserMedia.bind(devices)
  devices.getUserMedia = async (constraints) => {
    const stream = await open(constraints)
    for (const track of stream.getTracks()) tracks.push(track)
    return stream
  }
  window.openMicrophones = () => tracks.filter((track) => track.readyState === 'live').length
}

function openMicrophones(peer: Peer) {
  return peer.page.evaluate(() => window.openMicrophones?.() ?? -1)
}

function peerInCall(peer: Peer) {
  return peer.page.getByTestId('collab-peer-avatar').locator('[data-voice]')
}

test('people in a room start, join, mute, and leave its voice call', async ({ browser }) => {
  const broker = await startBroker()
  const peers: Peer[] = []
  try {
    const host = await createPeer(browser, 'Host', broker)
    peers.push(host)
    const guest = await createPeer(browser, 'Guest', broker)
    peers.push(guest)
    await joinBoard(guest, await hostBoard(host))
    await expect(guest.page.getByTestId('collab-peer-avatar')).toHaveCount(1)

    await startOrJoin(host.page, 'Start voice call')
    await expect(peerInCall(guest)).toHaveCount(1)

    await startOrJoin(guest.page, 'Join voice call')
    await expect(peerInCall(host)).toHaveCount(1)

    await muteButton(host.page).click()
    await expect(guest.page.getByTestId('presence-muted')).toHaveCount(1)
    await muteButton(host.page, 'Unmute').click()
    await expect(guest.page.getByTestId('presence-muted')).toHaveCount(0)

    await host.page.getByRole('button', { name: 'Voice call', exact: true }).click()
    await voicePopover(host.page).getByRole('button', { name: 'Leave call', exact: true }).click()
    await expect(peerInCall(guest)).toHaveCount(0)
    await expect(muteButton(host.page)).toHaveCount(0)

    for (const peer of peers) expect(boardErrors(peer)).toEqual([])
  } finally {
    for (const peer of peers) await peer.context.close()
    await broker.close()
  }
})

test('making room on the board ends the call for everyone, and a new one can start', async ({
  browser
}) => {
  // It takes about 28 seconds.
  test.setTimeout(80_000)
  const broker = await startBroker()
  const peers: Peer[] = []
  try {
    const host = await createPeer(browser, 'Host', broker)
    peers.push(host)
    const guest = await createPeer(browser, 'Guest', broker)
    peers.push(guest)
    for (const peer of peers) await peer.page.evaluate(keepMicrophones)
    // Any board counts as nearly full with a limit this small.
    await joinBoard(guest, await hostBoard(host, { board: 1024 }))
    await expect(guest.page.getByTestId('collab-peer-avatar')).toHaveCount(1)
    await startOrJoin(host.page, 'Start voice call')
    await expect(peerInCall(guest)).toHaveCount(1)
    await startOrJoin(guest.page, 'Join voice call')
    await expect(peerInCall(host)).toHaveCount(1)
    for (const peer of peers) expect(await openMicrophones(peer)).toBe(1)

    await host.page.getByTestId('collab-share-button').click()
    await host.page.getByTestId('board-make-room').click()
    for (const peer of peers) {
      await expect.poll(() => openMicrophones(peer), { timeout: 15_000 }).toBe(0)
      await expect(muteButton(peer.page)).toHaveCount(0)
    }
    await expect.poll(() => roomStatus(guest), { timeout: 30_000 }).toBe('live')
    await expect(host.page.getByTestId('collab-peer-avatar')).toHaveCount(1)
    for (const peer of peers) await expect(peerInCall(peer)).toHaveCount(0)

    await host.page.keyboard.press('Escape')
    await startOrJoin(host.page, 'Start voice call')
    await expect(peerInCall(guest)).toHaveCount(1)
    await startOrJoin(guest.page, 'Join voice call')
    await expect(peerInCall(host)).toHaveCount(1)
    for (const peer of peers) {
      expect(await openMicrophones(peer)).toBe(1)
      expect(boardErrors(peer)).toEqual([])
    }
  } finally {
    for (const peer of peers) await peer.context.close()
    await broker.close()
  }
})
