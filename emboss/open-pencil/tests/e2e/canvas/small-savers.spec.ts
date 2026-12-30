import type { Page } from '@playwright/test'

import { expect, test } from '#tests/e2e/fixtures'
import { CanvasHelper } from '#tests/helpers/canvas'

async function selected(page: Page) {
  return page.evaluate(() => {
    const store = window.openPencil?.getStore?.()
    if (!store) throw new Error('Editor unavailable')
    const [node] = store.getSelectedNodes()
    if (!node) return null
    const { id, type, name, x, y, width, height } = node
    return { id, type, name, x, y, width, height, align: node.textAlignHorizontal }
  })
}

let canvas: CanvasHelper

test.beforeEach(async ({ page }) => {
  await page.goto('/?test')
  canvas = new CanvasHelper(page)
  await canvas.waitForInit()
})

test('Shift+F10 opens the menu beside a layer the canvas was never clicked for', async ({
  page
}) => {
  await page.evaluate(() => {
    const store = window.openPencil?.getStore?.()
    if (!store) throw new Error('Editor unavailable')
    store.select([store.createShape('RECTANGLE', 100, 100, 80, 60)])
  })
  const corner = await canvas.screenPositionOf({ x: 180, y: 100 })
  await page.keyboard.press('Shift+F10')
  const menu = page.getByRole('menu').first()
  await expect(menu).toBeVisible()
  const box = await menu.boundingBox()
  expect(Math.abs((box?.x ?? 0) - (corner.x + 8))).toBeLessThan(12)
  await expect(menu.getByRole('menuitem', { name: /Duplicate|Copy/ }).first()).toBeVisible()
  expect((await selected(page))?.width).toBe(80)
})

test('Space moves a rectangle while it is drawn', async ({ page }) => {
  const box = await canvas.canvas.boundingBox()
  if (!box) throw new Error('No canvas')
  await page.keyboard.press('r')
  await page.mouse.move(box.x + 200, box.y + 200)
  await page.mouse.down()
  await page.mouse.move(box.x + 280, box.y + 260, { steps: 4 })
  const sized = await selected(page)
  await page.keyboard.down('Space')
  await page.mouse.move(box.x + 310, box.y + 270, { steps: 4 })
  const moved = await selected(page)
  await page.keyboard.up('Space')
  await page.mouse.move(box.x + 350, box.y + 270, { steps: 4 })
  const grown = await selected(page)
  await page.mouse.up()
  expect(moved?.width).toBeCloseTo(sized?.width ?? 0)
  expect(moved?.height).toBeCloseTo(sized?.height ?? 0)
  expect(moved?.x).toBeGreaterThan(sized?.x ?? 0)
  expect(grown?.x).toBeCloseTo(moved?.x ?? 0)
  expect(grown?.width).toBeGreaterThan(moved?.width ?? 0)
  const tool = await page.evaluate(() => window.openPencil?.getStore?.()?.state.activeTool)
  expect(tool).toBe('SELECT')
})

test('Shift+L draws an arrow, and Ctrl+Alt+R aligns a selected text', async ({ page }) => {
  const box = await canvas.canvas.boundingBox()
  if (!box) throw new Error('No canvas')
  await page.keyboard.press('Shift+L')
  await page.mouse.move(box.x + 150, box.y + 150)
  await page.mouse.down()
  await page.mouse.move(box.x + 300, box.y + 220, { steps: 4 })
  await page.mouse.up()
  expect(await selected(page)).toMatchObject({ type: 'VECTOR', name: 'Arrow 1' })

  await page.evaluate(() => {
    const store = window.openPencil?.getStore?.()
    if (!store) throw new Error('Editor unavailable')
    store.select([store.createShape('TEXT', 300, 300, 120, 20)])
  })
  await page.keyboard.press('ControlOrMeta+Alt+r')
  expect((await selected(page))?.align).toBe('RIGHT')
})
