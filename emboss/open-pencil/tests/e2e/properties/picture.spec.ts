import type { Page } from '@playwright/test'

import { expect, openPage, test } from '#tests/e2e/fixtures'
import { CanvasHelper } from '#tests/helpers/canvas'
import { selectPicture } from '#tests/helpers/picture/canvas'

const PREFERENCES = JSON.stringify({
  version: 1,
  onboarding: { aiSetup: 'done', tour: 'done' },
  editor: { mode: 'simple' }
})

let page: Page

test.describe.configure({ mode: 'serial' })

test.beforeAll(async ({ browser }, testInfo) => {
  const origin = testInfo.project.use.baseURL
  if (!origin) throw new Error('No base URL')
  const preferences = { name: 'open-pencil:preferences:v1', value: PREFERENCES }
  page = await openPage(browser, {
    storageState: { cookies: [], origins: [{ origin, localStorage: [preferences] }] }
  })
  await page.goto('/?test')
  await new CanvasHelper(page).waitForInit()
})

test.afterAll(async () => {
  await page.close()
})

/** What the checks compare of layer `id`. */
function layer(id: string) {
  return page.evaluate((nodeId) => {
    const node = window.openPencil?.getStore?.().graph.getNode(nodeId)
    if (!node) throw new Error('No layer')
    const { x, y, fills } = node
    return { x, y, hash: fills[0].imageHash, exposure: fills[0].filters?.exposure ?? 0 }
  }, id)
}

const undo = () => page.evaluate(() => window.openPencil?.getStore?.().undoAction())

test('the simple picker leads from a picture to its tools', async () => {
  await selectPicture(page, 'plain')
  await page.getByTestId('fill-picker-swatch').first().click()
  await expect(page.locator('[data-paint-kind=picture]')).toHaveAttribute('aria-pressed', 'true')
  await page.getByTestId('simple-picture-tools').click()
  await expect(page.locator('[data-picker-content]')).toBeHidden()
  const section = page.locator('[data-section=picture]')
  await expect(section.locator(':focus')).toHaveCount(1)
  for (const name of ['Remove plain background', 'Crop', 'Replace', 'Adjust'])
    await expect(section.getByRole('button', { name, exact: true })).toBeEnabled()
})

test('several pictures say how many a button is for, and why some are left out', async () => {
  const locked = await selectPicture(page, 'plain')
  const ids = [locked, await selectPicture(page, 'plain'), await selectPicture(page, 'two colors')]
  await page.evaluate(
    ({ all, id }) => {
      const store = window.openPencil?.getStore?.()
      store?.updateNode(id, { locked: true })
      store?.select(all)
    },
    { all: ids, id: locked }
  )
  const section = page.locator('[data-section=picture]')
  await expect(
    section.getByRole('button', { name: 'Remove plain backgrounds (2 of 3)' })
  ).toBeEnabled()
  await expect(section.getByTestId('pictures-note').first()).toContainText('click the lock beside')
  await page.evaluate((all) => window.openPencil?.getStore?.().select(all), ids.slice(1))
  await expect(section.getByRole('button', { name: 'Remove plain backgrounds (2)' })).toBeEnabled()
  await page.evaluate((id) => window.openPencil?.getStore?.().select([id]), locked)
  await expect(section).toContainText('To unlock it, click the lock beside it')
})

test('arrow keys on an adjustment leave the picture where it is', async () => {
  const id = await selectPicture(page, 'plain')
  const before = await layer(id)
  await page.getByTestId('picture-adjust').click()
  await page.getByRole('slider', { name: 'Exposure' }).focus()
  for (const key of ['ArrowRight', 'ArrowRight', 'ArrowUp']) await page.keyboard.press(key)
  const after = await layer(id)
  expect(after.exposure).toBeCloseTo(0.03)
  expect({ x: after.x, y: after.y }).toEqual({ x: before.x, y: before.y })
  await undo()
  expect(await layer(id)).toEqual(before)
})

test('a doubtful background goes only after a look, and comes back', async () => {
  const id = await selectPicture(page, 'two colors')
  const before = await layer(id)
  await page.getByTestId('picture-remove-background').click()
  const dialog = page.getByTestId('picture-removal-dialog')
  const remove = page.getByTestId('picture-removal-apply')
  await expect(remove).toBeEnabled()
  const shown = dialog.getByTestId('picture-removal-preview')
  const first = await shown.getAttribute('src')

  const strength = dialog.getByRole('slider', { name: 'Strength' })
  await strength.focus()
  await page.keyboard.press('Home')
  await expect(strength).toHaveAttribute('aria-valuenow', '0')
  await expect(shown).not.toHaveAttribute('src', first ?? '')
  expect(await layer(id)).toEqual(before)

  await expect(remove).toBeEnabled()
  await remove.click()
  await expect(dialog).toBeHidden()
  expect((await layer(id)).hash).not.toBe(before.hash)
  const back = page.getByRole('button', { name: 'Bring back the original' })
  const lines = (el: Element) =>
    Math.round(
      el.getBoundingClientRect().height / Number.parseFloat(getComputedStyle(el).lineHeight)
    )
  expect(await back.evaluate(lines)).toBe(1)
  await back.click()
  expect(await layer(id)).toEqual(before)
})
