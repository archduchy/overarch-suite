import type { Page } from '@playwright/test'

import { expect, openPage, test } from '#tests/e2e/fixtures'
import { CanvasHelper } from '#tests/helpers/canvas'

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

/** Selects a new layer with one plain fill and returns its id. */
function selectNew(type: 'RECTANGLE' | 'TEXT') {
  return page.evaluate((kind) => {
    const store = window.openPencil?.getStore?.()
    if (!store) throw new Error('OpenPencil store not initialized')
    const color = { r: 0.2, g: 0.5, b: 0.9, a: 1 }
    const node = store.graph.createNode(kind, store.state.currentPageId, {
      width: 120,
      height: 40,
      text: kind === 'TEXT' ? 'Hello' : '',
      fills: [{ type: 'SOLID', color, opacity: 1, visible: true }]
    })
    store.select([node.id])
    return node.id
  }, type)
}

test('the simple picker shows a full opacity whole', async () => {
  await selectNew('RECTANGLE')
  await page.getByTestId('fill-picker-swatch').first().click()
  const number = page.getByTestId('simple-picker-opacity').locator('[data-slot=number]')
  await expect(number).toHaveText('100')
  // A box exactly as wide as its text loses the last digits to a fraction of a pixel.
  const spare = await number.evaluate((element) => {
    const text = document.createRange()
    text.selectNodeContents(element)
    const field = element.closest('[data-test-id=simple-picker-opacity]')
    const unit = field?.querySelector('[data-slot=unit]')
    if (!field || !unit) throw new Error('No opacity field')
    return field.getBoundingClientRect().right - unit.getBoundingClientRect().right
  })
  expect(spare).toBeGreaterThan(1)
})

test('the simple picker opens on the kind the fill is', async () => {
  const gradient = page.locator('[data-paint-kind=gradient]')
  await gradient.click()
  await expect(gradient).toHaveAttribute('aria-pressed', 'true')
  await page.keyboard.press('Escape')
  await expect(gradient).not.toBeVisible()
  await page.getByTestId('fill-picker-swatch').first().click()
  await expect(gradient).toBeFocused()
  await page.keyboard.press('Escape')
})

test('the simple editor keeps the variable button of a font that follows one', async () => {
  const id = await selectNew('TEXT')
  const family = page.locator('[data-property=fontFamily]')
  const button = family.getByRole('button', { name: 'Apply variable' })
  await expect(family).toBeVisible()
  await expect(button).toHaveCount(0)
  await page.evaluate((nodeId) => {
    const store = window.openPencil?.getStore?.()
    if (!store) throw new Error('OpenPencil store not initialized')
    const { graph } = store
    const brand = graph.createCollection('Brand')
    const font = graph.createVariable('Family', 'STRING', brand.id, 'Inter')
    store.bindVariable(nodeId, 'fontFamily', font.id)
  }, id)
  await expect(button).toBeVisible()
  await expect(
    page.locator('[data-property=fontStyle]').getByRole('button', { name: 'Apply variable' })
  ).toHaveCount(0)
})
