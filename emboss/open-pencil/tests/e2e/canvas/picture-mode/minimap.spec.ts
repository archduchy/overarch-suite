import type { Page } from '@playwright/test'

import { allowAppBoot, expect, test } from '#tests/e2e/fixtures'
import { minimapDriver } from '#tests/helpers/canvas/minimap/driver'
import { PictureDriver } from '#tests/helpers/picture-mode/driver'

const PREFERENCES = 'open-pencil:preferences:v1'

/** Opens the editor with its minimap, which test runs leave out otherwise. */
async function startWithMinimap(page: Page) {
  const picture = new PictureDriver(page)
  await page.goto('/?test&minimap')
  await picture.waitForInit()
  await picture.setView({ panX: 0, panY: 0, zoom: 1 })
  return { picture, minimap: minimapDriver(() => page).minimap() }
}

/** What the person has set, as it is stored. */
async function preferences(page: Page) {
  const { origins } = await page.context().storageState()
  return origins
    .flatMap(({ localStorage: entries }) => entries)
    .find(({ name }) => name === PREFERENCES)
}

/** How many pixels of the map show something else than its empty ground. */
const mapped = (page: Page) =>
  page.evaluate(() => {
    const map = document.querySelector<HTMLCanvasElement>('[data-test-id="canvas-minimap"] canvas')
    const image = map?.getContext('2d')?.getImageData(0, 0, map.width, map.height)
    if (!image) return 0
    const colors = new Uint32Array(image.data.buffer)
    return colors.filter((color) => color !== colors[0]).length
  })

/** Which buttons of the tool bar a click would miss, for something else lies on them. */
const coveredTools = (page: Page) =>
  page.evaluate(() => {
    const buttons = document.querySelectorAll('[data-test-id="picture-mode-tools"] button')
    return [...buttons].flatMap((button) => {
      const { right, bottom } = button.getBoundingClientRect()
      const at = document.elementFromPoint(right - 5, bottom - 5)
      const free = at !== null && (button.contains(at) || at.contains(button))
      return free ? [] : [button.getAttribute('data-test-id')]
    })
  })

test('the minimap rests while a picture is open and comes back as it was', async ({ page }) => {
  const { picture, minimap } = await startWithMinimap(page)
  await page.getByTestId('app-settings-trigger').click()
  const scale = page.getByRole('combobox', { name: 'Interface size', exact: true })
  await scale.click()
  await page.getByRole('option', { name: '125%', exact: true }).click()
  await page.getByTestId('app-settings-done').click()
  await expect(scale).toBeHidden()

  await picture.addPicture({ width: 200, height: 120 })
  await expect(minimap).toBeVisible()
  await expect.poll(() => mapped(page)).toBeGreaterThan(1000)
  const place = await minimap.boundingBox()
  const setting = await preferences(page)

  for (const leave of ['button', 'Escape'] as const) {
    await page.getByTestId('picture-edit').click()
    await expect(picture.layer).toBeVisible()
    await expect(minimap).toHaveCount(0)
    expect(await coveredTools(page)).toEqual([])
    expect(await preferences(page)).toEqual(setting)
    if (leave === 'button') await page.getByTestId('picture-mode-done').click()
    else await page.keyboard.press('Escape')
    await expect(picture.layer).toHaveCount(0)
    await expect(minimap).toBeVisible()
    expect(await minimap.boundingBox()).toEqual(place)
    await expect.poll(() => mapped(page)).toBeGreaterThan(1000)
  }
  expect(await preferences(page)).toEqual(setting)
  picture.assertNoErrors()
})

test('a minimap that is switched off stays off after a picture', async ({ page }) => {
  const { picture, minimap } = await startWithMinimap(page)
  await picture.addPicture({ width: 200, height: 120 })
  await minimap.click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Hide minimap' }).click()
  await expect(minimap).toHaveCount(0)
  await page.getByTestId('picture-edit').click()
  await expect(picture.layer).toBeVisible()
  await page.getByTestId('picture-mode-done').click()
  await expect(picture.layer).toHaveCount(0)
  await expect(page.getByTestId('toolbar')).toBeVisible()
  await expect(minimap).toHaveCount(0)
  picture.assertNoErrors()
})

for (const end of ['reload', 'crash'] as const) {
  test(`the minimap is there again after a ${end} with a picture open`, async ({
    page,
    context
  }) => {
    const { picture, minimap } = await startWithMinimap(page)
    const setting = await preferences(page)
    await picture.openPicture({ width: 200, height: 120 })
    await picture.tap({ x: 40, y: 40 })
    await expect(minimap).toHaveCount(0)
    let next = page
    if (end === 'crash') {
      const crashed = page.waitForEvent('crash')
      const session = await context.newCDPSession(page)
      // The page is gone before it can answer.
      void session.send('Page.crash').catch(() => undefined)
      await crashed
      next = await context.newPage()
    }
    // The editor starts a second time in this test.
    allowAppBoot()
    const after = await startWithMinimap(next)
    await after.picture.addPicture({ width: 200, height: 120 })
    await expect(after.minimap).toBeVisible()
    expect(await preferences(next)).toEqual(setting)
    after.picture.assertNoErrors()
  })
}
