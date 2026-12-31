import type { Vector } from '@open-pencil/scene-graph/primitives'

import { expect, test } from '#tests/e2e/fixtures'
import { PictureDriver } from '#tests/helpers/picture-mode/driver'

const RED = [255, 0, 0, 255]
const WHITE = [255, 255, 255, 255]

let picture: PictureDriver

test.beforeEach(async ({ page }) => {
  picture = new PictureDriver(page)
  await picture.start()
})

test.afterEach(() => picture.assertNoErrors())

/** What a mask or a selection lets through at some pixels, 0 to 255. */
const maskAt = (points: Vector[]) =>
  picture.page.evaluate((at) => {
    const mask = window.openPencil?.getStore?.()?.pictures.session?.recipes.mask
    return at.map(({ x, y }) => mask?.at(x, y) ?? null)
  }, points)

const selectedAt = (points: Vector[]) =>
  picture.page.evaluate((at) => {
    const selection = window.openPencil?.getStore?.()?.pictures.session?.selection
    return at.map(({ x, y }) => selection?.at(x, y) ?? 0)
  }, points)

const option = (name: string) => picture.page.getByTestId(`picture-${name}`)

/** One of the buttons of a row where one is on. */
const choice = (row: string, name: string) => option(row).getByRole('button', { name, exact: true })

async function addMask(from: 'all' | 'nothing' | 'selection') {
  await option('mask').click()
  await option(`mask-from-${from}`).click()
  await expect(option('part')).toBeVisible()
}

test('painting on a mask hides the picture on the canvas and keeps its pixels', async ({
  page
}) => {
  await picture.openPicture({ width: 240, height: 160 })
  await addMask('all')
  await expect(choice('part', 'Mask')).toHaveAttribute('aria-pressed', 'true')
  await page.keyboard.press('b')
  await picture.setOption('size', 40)
  await picture.setOption('hardness', 100)
  await picture.stroke([
    { x: 60, y: 80 },
    { x: 120, y: 80 }
  ])
  await expect.poll(() => maskAt([{ x: 90, y: 80 }])).toEqual([0])
  expect(await maskAt([{ x: 200, y: 80 }])).toEqual([255])
  const [hidden, there] = await picture.shown([
    { x: 90, y: 80 },
    { x: 200, y: 80 }
  ])
  expect(there).toEqual(WHITE)
  expect(hidden).not.toEqual(WHITE)

  await choice('part', 'Picture').click()
  await expect(choice('part', 'Picture')).toHaveAttribute('aria-pressed', 'true')
  expect(await picture.pixel(90, 80)).toEqual(WHITE)

  await option('mask').click()
  await option('mask-on').click()
  await expect.poll(async () => (await picture.shown([{ x: 90, y: 80 }]))[0]).toEqual(WHITE)
})

test('strength and invert are steps of their own, and undo takes the mask off again', async ({
  page
}) => {
  await picture.openPicture({ width: 240, height: 160 })
  await addMask('nothing')
  await option('mask').click()
  await option('mask-invert').click()
  await expect.poll(() => maskAt([{ x: 90, y: 80 }])).toEqual([255])
  await option('mask-density').click()
  await page.keyboard.press('ControlOrMeta+a')
  await page.keyboard.type('40')
  await page.keyboard.press('Enter')
  await expect.poll(async () => (await picture.history()).undo).toBe('Change the mask')
  await page.keyboard.press('Escape')
  await picture.layer.focus()
  for (let step = 0; step < 3; step++) await page.keyboard.press('ControlOrMeta+z')
  await expect(option('part')).toHaveCount(0)
  await expect(picture.layer).toBeVisible()
})

test('two drawn lines cut the picture out, with the lines still there to be corrected', async ({
  page
}) => {
  const id = await picture.openPicture({ width: 240, height: 160 })
  await option('mask').click()
  await option('mask-lines').click()
  await expect(option('lines-options')).toBeVisible()
  // Clicks set the inner line, one long drag the outer one.
  for (const corner of [
    { x: 100, y: 60 },
    { x: 140, y: 60 },
    { x: 140, y: 100 },
    { x: 100, y: 100 }
  ]) {
    await picture.tap(corner)
  }
  await page.keyboard.press('Enter')
  await expect(choice('lines-side', 'Outside')).toHaveAttribute('aria-pressed', 'true')
  await picture.stroke([
    { x: 70, y: 30 },
    { x: 170, y: 30 },
    { x: 170, y: 130 },
    { x: 70, y: 130 },
    { x: 70, y: 32 }
  ])
  // The result shows on the picture before anything is changed.
  await expect
    .poll(() => page.evaluate(() => window.openPencil?.getStore?.()?.undo.undoLabel ?? null))
    .toBeNull()
  await option('lines-cut').click()
  await expect(option('lines-options')).toHaveCount(0)
  await expect
    .poll(() =>
      maskAt([
        { x: 120, y: 80 },
        { x: 20, y: 80 },
        { x: 220, y: 20 }
      ])
    )
    .toEqual([255, 0, 0])
  expect(await picture.pixel(20, 80)).toEqual(WHITE)

  await option('mask').click()
  await option('mask-lines').click()
  await option('lines-cut').click()
  await expect(page.getByRole('alertdialog')).toContainText('Replace the mask?')
  await page.getByRole('alertdialog').getByRole('button', { name: 'Cancel' }).click()
  await page.keyboard.press('Escape')
  await expect(option('lines-options')).toHaveCount(0)
  expect(
    await page.evaluate((node) => window.openPencil?.getStore?.()?.graph.getNode(node)?.visible, id)
  ).toBe(true)
})

/** A picture with a red box from 60 to 120 on white. */
async function openBox() {
  const dots = []
  for (let y = 60; y < 120; y++) {
    for (let x = 60; x < 120; x++) dots.push({ x, y, color: '#ff0000' })
  }
  await picture.openPicture({ width: 240, height: 160, dots })
  expect(await picture.pixel(90, 90)).toEqual(RED)
}

test('the quick brush takes a whole thing from a short stroke, and Alt takes it away', async ({
  page
}) => {
  await openBox()
  await page.keyboard.press('w')
  await page.keyboard.press('Shift+w')
  await page.keyboard.press('Shift+w')
  await expect(picture.tool('quick')).toBeVisible()
  await picture.setOption('size', 12)
  await picture.stroke([
    { x: 80, y: 90 },
    { x: 100, y: 90 }
  ])
  const places = [
    { x: 62, y: 62 },
    { x: 117, y: 117 },
    { x: 55, y: 90 },
    { x: 200, y: 20 }
  ]
  await expect.poll(() => selectedAt(places)).toEqual([255, 255, 0, 0])
  await page.keyboard.down('Alt')
  await picture.stroke([
    { x: 80, y: 90 },
    { x: 100, y: 90 }
  ])
  await page.keyboard.up('Alt')
  await expect.poll(() => selectedAt([{ x: 90, y: 90 }])).toEqual([0])
})

test('the edge lasso keeps to the edge between rough clicks', async ({ page }) => {
  await openBox()
  await page.keyboard.press('l')
  await page.keyboard.press('Shift+l')
  await page.keyboard.press('Shift+l')
  await expect(picture.tool('edge')).toBeVisible()
  await picture.tap({ x: 60, y: 60 })
  for (const corner of [
    { x: 119, y: 60 },
    { x: 119, y: 119 },
    { x: 60, y: 119 }
  ]) {
    await picture.moveTo(corner, 12)
    await picture.tap(corner)
  }
  await page.keyboard.press('Enter')
  await expect
    .poll(() =>
      selectedAt([
        { x: 64, y: 64 },
        { x: 115, y: 115 },
        { x: 50, y: 90 },
        { x: 130, y: 90 }
      ])
    )
    .toEqual([255, 255, 0, 0])
})

test('a better edge shows at once and is a step only when it is used', async ({ page }) => {
  await openBox()
  await page.keyboard.press('m')
  await picture.stroke([
    { x: 60, y: 60 },
    { x: 119, y: 119 }
  ])
  await page.getByTestId('picture-mode-selection').click()
  await page.getByTestId('picture-action-improve-edge').click()
  await option('edge-shift').click()
  await page.keyboard.press('ControlOrMeta+a')
  await page.keyboard.type('10')
  await page.keyboard.press('Enter')
  expect(await selectedAt([{ x: 54, y: 90 }])).toEqual([0])
  await option('edge-apply').click()
  await expect.poll(() => selectedAt([{ x: 54, y: 90 }])).toEqual([255])
  expect((await picture.history()).undo).toBe('Improve the edge')
})

test('a mask in one tab and a picture in another each keep their own colors', async ({ page }) => {
  const color = option('color-front')
  const [black, white] = ['rgb(0, 0, 0)', 'rgb(255, 255, 255)']
  await picture.openPicture({ width: 240, height: 160 })
  await page.keyboard.press('x')
  await expect(color).toHaveCSS('background-color', white)
  await addMask('all')
  await expect(color).toHaveCSS('background-color', black)

  await page.getByTestId('tabbar-new').click()
  await page.getByTestId('home-new-design').click()
  await picture.waitForInit()
  await picture.openPicture({ width: 120, height: 80 })
  await expect(color).toHaveCSS('background-color', white)

  const tabs = page.getByTestId('tabbar-tab')
  await tabs.first().click()
  await expect(choice('part', 'Mask')).toHaveAttribute('aria-pressed', 'true')
  await expect(color).toHaveCSS('background-color', black)
  await tabs.last().click()
  await expect(option('part')).toHaveCount(0)
  await expect(color).toHaveCSS('background-color', white)
})
