import type { Page } from '@playwright/test'

import { expect, test } from '#tests/e2e/fixtures'
import { CanvasHelper } from '#tests/helpers/canvas'

async function openSettings(page: Page, section: string) {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto('/?test')
  await new CanvasHelper(page).waitForInit()
  await page.getByTestId('app-settings-trigger').click()
  await page.getByTestId(`settings-section-${section}`).click()
  return page.getByTestId('app-settings-dialog')
}

test('a question over Settings is a layer of its own', async ({ page }) => {
  const settings = await openSettings(page, 'ai')
  await page.getByTestId('settings-add-model').click()
  await page.locator('[data-provider="openrouter"]').click()
  await page.getByRole('textbox', { name: 'Name', exact: true }).fill('Draft')
  await page.keyboard.press('Escape')
  const question = page.getByRole('alertdialog')
  await expect(question).toBeVisible()

  const [below, above] = [await settings.boundingBox(), await question.boundingBox()]
  expect((above?.y ?? 0) - (below?.y ?? 0)).toBeGreaterThan(48)
  // Its veil lies over Settings and under the question. A modal takes the pointer off what is
  // behind it, which would hide that from the lookup.
  const order = await page.evaluate(() => {
    const dialog = document.querySelector('[data-test-id="app-settings-dialog"]')
    const veil = document.querySelector('[data-slot="alert-dialog-overlay"]')
    if (!(dialog instanceof HTMLElement) || !veil) throw new Error('Missing layers')
    dialog.style.pointerEvents = 'auto'
    const box = dialog.getBoundingClientRect()
    const hits = document.elementsFromPoint(box.left + 24, box.bottom - 24)
    return hits.indexOf(veil) < hits.findIndex((hit) => dialog.contains(hit))
  })
  expect(order).toBe(true)

  await page.getByRole('button', { name: 'Keep editing', exact: true }).click()
  await expect(question).toHaveCount(0)
  await expect(settings).toHaveCSS('z-index', '50')
})

test('Settings has one way out, and fades where it hides more', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 560 })
  const settings = await openSettings(page, 'general')
  await expect(settings.getByRole('button', { name: 'Close', exact: true })).toHaveCount(1)
  await expect(settings.getByRole('button', { name: 'Done', exact: true })).toHaveCount(0)

  const body = settings.locator('[data-slot="dialog-body"]')
  await expect(body).toHaveAttribute('data-more-below')
  await expect(body).not.toHaveAttribute('data-more-above')
  await body.evaluate((element) => element.scrollTo(0, element.scrollHeight))
  await expect(body).toHaveAttribute('data-more-above')
  await expect(body).not.toHaveAttribute('data-more-below')

  const pages = settings.getByRole('tablist')
  await expect(pages).toHaveAttribute('data-more-below')
  await page.getByTestId('settings-section-diagnostics').focus()
  await expect(pages).not.toHaveAttribute('data-more-below')
})
