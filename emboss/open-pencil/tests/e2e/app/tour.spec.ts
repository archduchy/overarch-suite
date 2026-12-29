import type { Page } from '@playwright/test'

import { allowAppBoot, expect, test } from '#tests/e2e/fixtures'
import {
  addRectangle,
  createPeer,
  hostBoard,
  joinBoard,
  layerName,
  roomStatus,
  type Peer
} from '#tests/helpers/collab/board'
import { startBroker } from '#tests/helpers/collab/broker'
import { openAppMenu } from '#tests/helpers/menu'
import { recoveryCards } from '#tests/helpers/recovery/page'
import {
  atStep,
  bareCanvas,
  cardAndRing,
  expectClear,
  expectOffScreen,
  isOnTop,
  openHome,
  overlapping,
  targetCenter,
  traces,
  type StepId
} from '#tests/helpers/tour/walk'

const MOD = process.platform === 'darwin' ? 'Meta' : 'Control'

test.beforeEach(() => {
  allowAppBoot()
  test.setTimeout(test.info().timeout + 30_000)
})

/** Playwright drives an installed Firefox over WebDriver BiDi, which lacks some of its parts. */
const isInstalledFirefox = (channel?: string) => channel?.startsWith('moz-firefox') ?? false

const card = (page: Page) => page.getByTestId('tour-card')
const status = (page: Page) => page.getByTestId('tour-status')

/** Draws a rectangle of the person's own beside the practice screen. */
async function drawRectangle(page: Page): Promise<void> {
  const { x, y } = await bareCanvas(page)
  await page.keyboard.press('KeyR')
  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.mouse.move(x + 25, y - 25, { steps: 4 })
  await page.mouse.up()
}

/** What a finished tour leaves: that it was taken, and nothing else. */
function takenOnce(before: Awaited<ReturnType<typeof traces>>) {
  const { settings } = before
  return {
    ...before,
    settings: { ...settings, onboarding: { ...settings.onboarding, tour: 'done' } }
  }
}

for (const mode of ['full', 'simple'] as const) {
  test(`the whole tour with the mouse in the ${mode} editor`, async ({ page, channel }) => {
    test.skip(isInstalledFirefox(channel), 'BiDi sends no double-click and reports no download')
    await page.clock.install()
    await openHome(page, { mode })
    const before = await traces(page)
    await expect(card(page)).toHaveCount(0)
    await page.getByTestId('tour-offer-start').click()

    await atStep(page, 'pick')
    await expectClear(page)
    // The person is to do it: no button stands out, and how to do it by keyboard is not in the way.
    await expect(page.getByTestId('tour-next')).toHaveCount(0)
    await expect(page.getByTestId('tour-stop')).toHaveText('Stop the tour')
    await expect(card(page).getByText('With the keyboard')).toHaveClass('sr-only')
    const word = await targetCenter(page)
    await page.mouse.click(word.x, word.y)
    await expect(page.getByTestId('tour-step-done')).toBeVisible()

    await atStep(page, 'text')
    await expectClear(page)
    await page.mouse.dblclick(word.x, word.y)
    await page.keyboard.press(`${MOD}+KeyA`)
    await page.keyboard.type('Good day')
    await atStep(page, 'text')
    // Beside the screen, where there is only canvas.
    const bare = await bareCanvas(page)
    await page.mouse.click(bare.x, bare.y)

    await atStep(page, 'color')
    await expectClear(page)
    await page.locator('[data-section=fill]').getByTestId('fill-picker-swatch').click()
    const shade = page.locator('[data-reka-popper-content-wrapper] [role=slider]').first()
    await expect(shade).toBeVisible()
    const from = await shade.boundingBox()
    if (!from) throw new Error('The picker has no shades')
    await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2)
    await page.mouse.down()
    await page.mouse.move(from.x - 40, from.y + 20, { steps: 4 })
    await page.mouse.up()
    await expect(page.getByTestId('tour-step-done')).toBeVisible()
    // The picker is open, so the person may still be choosing.
    await page.clock.runFor(2_000)
    await atStep(page, 'color')
    await page.keyboard.press('Escape')

    await atStep(page, 'move')
    await expectClear(page)
    await expect(card(page).getByText('With the keyboard')).toHaveClass('sr-only')
    const ball = await targetCenter(page)
    await page.mouse.move(ball.x, ball.y)
    await page.mouse.down()
    await page.mouse.move(ball.x + 30, ball.y + 20, { steps: 4 })
    await page.mouse.move(ball.x + 60, ball.y - 40, { steps: 4 })
    await page.mouse.up()

    await atStep(page, 'undo')
    await expectClear(page)
    await expectOffScreen(page)
    if (mode === 'simple') await page.getByTestId('simple-toolbar-undo').click()
    else {
      const menu = await targetCenter(page)
      await page.mouse.click(menu.x, menu.y)
      // The menu is open: now it is about Undo in it.
      const undo = page.getByRole('menuitem', { name: 'Undo' })
      await expect(undo).toBeVisible()
      await expect.poll(async () => (await targetCenter(page)).y).toBeGreaterThan(menu.y + 10)
      await expectClear(page)
      await undo.click()
    }

    await atStep(page, 'save')
    await expectClear(page)
    const download = page.waitForEvent('download')
    const save = mode === 'simple' ? 'simple-save-picture' : 'export-button'
    await page.locator('[data-section=export]').getByTestId(save).click()
    expect((await download).suggestedFilename()).toMatch(/\.png$/)

    await atStep(page, 'end')
    await expect(card(page)).toContainText('Help > Take the Tour')
    await page.getByTestId('tour-close').click()
    await expect(card(page)).toHaveCount(0)
    await expect(page.getByTestId('recent-files-home')).toBeVisible()
    await expect(page.getByTestId('tour-offer')).toHaveCount(0)
    await expect(page.getByRole('alertdialog')).toHaveCount(0)
    await expect.poll(() => traces(page)).toEqual(takenOnce(before))
  })
}

for (const mode of ['full', 'simple'] as const) {
  test(`the whole tour with the keyboard alone in the ${mode} editor`, async ({
    page,
    channel
  }) => {
    test.skip(isInstalledFirefox(channel), 'BiDi reports no download')
    await openHome(page, { mode })
    const before = await traces(page)
    const press = (...keys: string[]) =>
      keys.reduce((last, key) => last.then(() => page.keyboard.press(key)), Promise.resolve())
    const spoken = async (id: StepId, title: string) => {
      await atStep(page, id)
      if (id !== 'pick') await expect(status(page)).toContainText(title)
    }

    // From the palette, by its name, as from anywhere in the app.
    await press(`${MOD}+KeyK`)
    await page.keyboard.type('take the tour')
    await expect(page.getByRole('option').first()).toContainText('Take the Tour')
    await press('Enter')

    await spoken('pick', 'Pick something')
    await expect(page.locator('[data-tour-title]')).toBeFocused()
    await expect(card(page).getByText('With the keyboard')).not.toHaveClass('sr-only')
    await press('F6')
    await expect(page.locator('[data-tour-title]')).not.toBeFocused()
    await press(`${MOD}+KeyA`, 'Enter')

    await spoken('text', 'Change the words')
    await press('Enter')
    await page.keyboard.type('Good day')
    await press('Escape')

    await spoken('color', 'Change the color')
    // The focus stayed with the canvas, and the card says to press it once.
    await press('F6')
    await expect(page.getByTestId('fill-picker-swatch').first()).toBeFocused()
    await press('Enter')
    const inPicker = () =>
      page.evaluate(() => document.activeElement?.getAttribute('role') === 'slider')
    for (let tab = 0; tab < 12 && !(await inPicker()); tab++) await press('Tab')
    await press('ArrowRight', 'ArrowRight', 'ArrowRight')
    await expect(page.getByTestId('tour-step-done')).toBeVisible()
    await press('Escape')

    await spoken('move', 'Move something')
    await press('F6', 'F6', 'ArrowRight', 'ArrowRight')

    await spoken('undo', 'Take it back')
    await press(`${MOD}+KeyZ`)

    await spoken('save', 'Save it as a picture')
    await press('F6')
    const download = page.waitForEvent('download')
    await press('Enter')
    expect((await download).suggestedFilename()).toMatch(/\.png$/)

    await spoken('end', 'Those are the basics')
    await press('F6', 'Escape')
    await expect(card(page)).toHaveCount(0)
    await expect(page.getByTestId('recent-files-home')).toBeVisible()
    await expect.poll(() => traces(page)).toEqual(takenOnce(before))
  })
}

for (const mode of ['full', 'simple'] as const) {
  test(`one ring, over an open menu, and gone once a step is done, in the ${mode} editor`, async ({
    page
  }) => {
    await openHome(page, { mode })
    const ring = page.getByTestId('tour-ring')
    await page.getByTestId('tour-offer-start').click()
    await page.getByTestId('tour-skip').click()
    await page.getByTestId('tour-skip').click()

    await atStep(page, 'color')
    await page.locator('[data-section=fill]').getByTestId('fill-picker-swatch').click()
    await page.locator('[data-reka-popper-content-wrapper] [role=slider]').first().focus()
    await page.keyboard.press('ArrowRight')
    await expect(page.getByTestId('tour-step-done')).toBeVisible()
    await expect(ring).toHaveCount(0)
    await page.keyboard.press('Escape')

    // The picker gave the focus back to its color, which must not go on looking picked out.
    await atStep(page, 'move')
    await expect(ring).toHaveCount(1)
    await expect(page.locator('[data-section=fill] :focus')).toHaveCount(0)
    await page.getByTestId('tour-do').click()

    await atStep(page, 'undo')
    await expect(ring).toHaveCount(1)
    if (mode === 'simple') await page.getByTestId('simple-toolbar-undo').click()
    else {
      const menu = await targetCenter(page)
      await page.mouse.click(menu.x, menu.y)
      const undo = page.getByRole('menuitem', { name: 'Undo' })
      await expect.poll(async () => (await targetCenter(page)).y).toBeGreaterThan(menu.y + 10)
      await expect.poll(() => isOnTop(ring)).toBe(true)
      await undo.click()
    }
    await expect(page.getByTestId('tour-step-done')).toBeVisible()
    await expect(ring).toHaveCount(0)
    await expect(card(page)).toContainText('The ball is back where it was.')
  })
}

test('an open picker is whole in a small window, with the card beside it', async ({ page }) => {
  await page.setViewportSize({ width: 800, height: 600 })
  await openHome(page)
  await page.getByTestId('tour-offer-start').click()
  await page.getByTestId('tour-skip').click()
  await page.getByTestId('tour-skip').click()
  await atStep(page, 'color')
  await page.locator('[data-section=fill]').getByTestId('fill-picker-swatch').click()
  const picker = page.locator('[data-picker-content]')
  await expect(picker).toBeVisible()
  await expect
    .poll(async () => {
      const [box, beside] = [await picker.boundingBox(), await card(page).boundingBox()]
      return box !== null && beside !== null && !overlapping(box, beside)
    })
    .toBe(true)
  await expectClear(page)
  // The narrower card still has room for its buttons.
  const { card: beside } = await cardAndRing(page)
  const last = await page.getByTestId('tour-do').boundingBox()
  expect((last?.x ?? Infinity) + (last?.width ?? 0)).toBeLessThan(beside.x + beside.width)
})

test('stopped midway with Escape it leaves everything as it was', async ({ page }) => {
  await openHome(page)
  const before = await traces(page)
  await page.getByTestId('tour-offer-start').click()
  await atStep(page, 'pick')
  await page.getByTestId('tour-do').click()
  await atStep(page, 'text')
  await page.getByTestId('tour-do').click()
  await atStep(page, 'color')
  await page.keyboard.press('Escape')
  await expect(card(page)).toHaveCount(0)
  await expect(page.getByTestId('recent-files-home')).toBeVisible()
  // It was not taken to the end, so it is still offered, and the focus is back where it began.
  await expect(page.getByTestId('tour-offer-start')).toBeFocused()
  await expect(page.getByRole('alertdialog')).toHaveCount(0)
  await expect.poll(() => traces(page)).toEqual(before)
})

test('something of the person’s own keeps the document open, and closing it asks', async ({
  page
}) => {
  await openHome(page)
  await page.getByTestId('tour-offer-start').click()
  await atStep(page, 'pick')
  await drawRectangle(page)
  await page.getByTestId('tour-stop').click()
  await expect(card(page)).toHaveCount(0)
  await expect(page.getByRole('region', { name: /Notifications/ })).toContainText(
    'stays open, because you made something of your own'
  )
  await expect(page.getByRole('tab', { name: 'My first screen' })).toBeVisible()
  await page.getByTestId('tabbar-close').click()
  await expect(page.getByRole('alertdialog')).toBeVisible()
})

test('something of the person’s own survives a reload in the middle of the tour', async ({
  page
}) => {
  await openHome(page)
  await page.getByTestId('tour-offer-start').click()
  await atStep(page, 'pick')
  await page.getByTestId('tour-do').click()
  await atStep(page, 'text')
  await drawRectangle(page)
  await expect(page.getByRole('img', { name: 'Unsaved changes' })).toBeVisible()

  const asked = page.waitForEvent('dialog')
  const stays = page.evaluate(() => window.location.reload())
  const dialog = await asked
  expect(dialog.type()).toBe('beforeunload')
  await dialog.dismiss()
  await stays
  await atStep(page, 'text')

  // Its recovery copy is there without waiting for another edit.
  await expect.poll(async () => (await traces(page)).records['open-pencil-recovery/meta']).toBe(1)
  page.once('dialog', (leaving) => leaving.accept())
  await page.goto('/?recent-files')
  await expect(recoveryCards(page)).toHaveCount(1, { timeout: 30_000 })
})

test('something of the person’s own drawn on the end card stays', async ({ page }) => {
  await openHome(page)
  await page.getByTestId('tour-offer-start').click()
  for (let step = 0; step < 6; step++) await page.getByTestId('tour-skip').click()
  await atStep(page, 'end')
  await drawRectangle(page)
  await page.getByTestId('tour-close').click()
  await expect(card(page)).toHaveCount(0)
  await expect(page.getByRole('img', { name: 'Unsaved changes' })).toBeVisible()
  await page.getByTestId('tabbar-close').click()
  await expect(page.getByRole('alertdialog')).toBeVisible()
})

test('the practice document shared on a board is an ordinary document', async ({ browser }) => {
  test.setTimeout(120_000)
  const broker = await startBroker()
  const peers: Peer[] = []
  try {
    for (const name of ['Dana', 'Ana']) peers.push(await createPeer(browser, name, broker))
    const [host, guest] = peers
    const help = await openAppMenu(host.page, 'Help')
    await help.getByRole('menuitem', { name: 'Take the Tour' }).click()
    await expect(card(host.page)).toBeVisible()
    await joinBoard(guest, await hostBoard(host))
    const id = await addRectangle(guest, 'From Ana')
    await expect.poll(() => layerName(host, id)).toBe('From Ana')
    await host.page.getByTestId('tour-stop').click()
    await expect(card(host.page)).toHaveCount(0)
    expect(await layerName(host, id)).toBe('From Ana')
    expect(await roomStatus(host)).toBe('live')
  } finally {
    for (const peer of peers) await peer.context.close()
    await broker.close()
  }
})

test('the offer takes one line in a small window', async ({ page }) => {
  await page.setViewportSize({ width: 800, height: 600 })
  await openHome(page)
  const height = async (id: string) => (await page.getByTestId(id).boundingBox())?.height
  expect(await height('tour-offer')).toBe(await height('tour-offer-start'))
})

test('the offer goes away for good, and Help still has the tour', async ({ page }) => {
  await openHome(page)
  await page.getByTestId('tour-offer-dismiss').click()
  await expect(page.getByTestId('tour-offer')).toHaveCount(0)
  await page.reload()
  await expect(page.getByTestId('recent-files-home')).toBeVisible({ timeout: 30_000 })
  await expect(page.getByTestId('home-starts')).toBeVisible()
  await expect(page.getByTestId('tour-offer')).toHaveCount(0)
  await page.getByTestId('home-start-phone').click()
  await page.getByTestId('menubar-help').click()
  await page.getByRole('menuitem', { name: 'Take the Tour' }).click()
  await atStep(page, 'pick')
  await page.getByTestId('tour-stop').click()
  await expect(card(page)).toHaveCount(0)
})

test('the card follows its target at every size, and says when it is out of sight', async ({
  page
}) => {
  await page.setViewportSize({ width: 800, height: 600 })
  await openHome(page)
  await page.getByTestId('tour-offer-start').click()
  for (const id of ['pick', 'text', 'color', 'move', 'undo', 'save'] as const) {
    await atStep(page, id)
    await expectClear(page)
    if (id === 'undo') {
      // Nothing was changed on the way, so it asks for a change first, and then shows Undo.
      await expect(card(page)).toContainText('Drag the ball first')
      await page.getByTestId('tour-do').click()
      await expect(card(page)).toContainText('Edit')
      await expectClear(page)
    }
    if (id !== 'save') await page.getByTestId('tour-skip').click()
  }
  await page.setViewportSize({ width: 1100, height: 700 })
  await expectClear(page)
  await page.setViewportSize({ width: 800, height: 420 })
  await expectClear(page)

  // The panel closed: the card says so and brings it back.
  await page.evaluate(() => {
    const store = window.openPencil?.getStore?.()
    if (store) store.state.showUI = false
  })
  await expect(card(page)).toHaveAttribute('data-target', 'hidden')
  await page.getByTestId('tour-show').click()
  await expect(card(page)).toHaveAttribute('data-target', 'shown')

  // As narrow as a phone there is no such panel, and the tour only offers to stop.
  await page.setViewportSize({ width: 600, height: 700 })
  await expect(page.getByTestId('tour-close')).toBeVisible()
  await expect(page.getByTestId('tour-skip')).toHaveCount(0)
  await page.getByTestId('tour-close').click()
  await expect(card(page)).toHaveCount(0)
  await expect(page.getByTestId('recent-files-home')).toBeVisible()
  await expect(page.getByTestId('tour-offer')).toHaveCount(0)
})

test('nothing moves with reduced motion', async ({ page, channel }) => {
  test.skip(isInstalledFirefox(channel), 'BiDi does not emulate reduced motion')
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await openHome(page)
  await page.getByTestId('tour-offer-start').click()
  await atStep(page, 'pick')
  await page.getByTestId('tour-skip').click()
  await page.getByTestId('tour-skip').click()
  const moving = await card(page).evaluate((element) => ({
    gliding: element.hasAttribute('data-gliding'),
    running: element.getAnimations().length
  }))
  expect(moving).toEqual({ gliding: false, running: 0 })
})
