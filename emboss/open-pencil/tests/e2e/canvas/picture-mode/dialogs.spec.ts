import type { Page } from '@playwright/test'

import { expect, test } from '#tests/e2e/fixtures'
import { openAppMenu } from '#tests/helpers/menu'
import { PictureDriver } from '#tests/helpers/picture-mode/driver'

let picture: PictureDriver

test.beforeEach(async ({ page }) => {
  picture = new PictureDriver(page)
  await picture.start()
})

test.afterEach(() => picture.assertNoErrors())

/** Opens a dialog of the selection twice, leaves it with Escape and with Enter. */
async function askTwice(page: Page, name: string) {
  await picture.openPicture({ width: 200, height: 160 })
  await page.keyboard.press('ControlOrMeta+a')
  const actions = page.getByTestId('picture-mode-selection')
  const amount = page.getByTestId('picture-amount')
  for (const leave of ['Escape', 'Enter']) {
    await actions.click()
    await page.getByTestId(`picture-action-${name}`).click()
    const field = amount.locator('input')
    await expect(field).toBeFocused()
    // Typing replaces the number at once.
    await page.keyboard.type('3')
    await expect(field).toHaveValue('3')
    await page.keyboard.press(leave)
    await expect(amount).toHaveCount(0)
    await expect(actions).toBeFocused()
  }
  // The keys of the tools go on working from there.
  await page.keyboard.press('e')
  await expect(picture.tool('eraser')).toHaveAttribute('aria-pressed', 'true')
}

for (const name of ['feather', 'grow', 'shrink']) {
  test(`the ${name} dialog opens in its field and gives the focus back`, ({ page }) =>
    askTwice(page, name))
}

test('the new picture dialog opens in its first field and gives the focus back', async ({
  page
}) => {
  const width = page.getByTestId('picture-new-width')
  const settings = page.getByTestId('app-settings-trigger')
  const openIt = async () => {
    await page.keyboard.press('ControlOrMeta+k')
    await page.getByRole('searchbox', { name: 'Search commands' }).fill('New Empty Picture')
    await page.getByRole('option', { name: 'New Empty Picture' }).first().click()
    await expect(width.locator('input')).toBeFocused()
  }
  await settings.focus()
  await openIt()
  await page.keyboard.press('Escape')
  await expect(width).toHaveCount(0)
  await expect(settings).toBeFocused()

  const menu = await openAppMenu(page, 'Object')
  await menu.getByRole('menuitem', { name: /new empty picture/i }).click()
  await expect(width.locator('input')).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(width).toHaveCount(0)
  await expect(
    page.getByRole('menubar').getByRole('menuitem', { name: 'Object', exact: true })
  ).toBeFocused()

  // Once the picture is made, it has the keyboard.
  await openIt()
  await page.keyboard.type('90')
  await page.keyboard.press('Enter')
  await expect(width).toHaveCount(0)
  await expect(picture.layer).toBeFocused()
  const made = await page.evaluate(() => window.openPencil?.getStore?.()?.pictures.session?.width)
  expect(made).toBe(90)
})
