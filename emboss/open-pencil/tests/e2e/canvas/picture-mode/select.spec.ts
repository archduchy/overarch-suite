import type { Page } from '@playwright/test'

import { expect, test } from '#tests/e2e/fixtures'
import { PictureDriver } from '#tests/helpers/picture-mode/driver'

const BLACK = [0, 0, 0, 255]
const WHITE = [255, 255, 255, 255]

let picture: PictureDriver

test.beforeEach(async ({ page }) => {
  // The clipboard of the tests' own: the one of the computer stays as it is.
  await page.addInitScript(() => {
    let held: ClipboardItem[] = []
    Object.defineProperty(navigator, 'clipboard', {
      value: {
        write: async (items: ClipboardItem[]) => {
          held = items
        },
        read: async () => held,
        writeText: async () => undefined,
        readText: async () => ''
      }
    })
  })
  picture = new PictureDriver(page)
  await picture.start()
  await picture.openPicture({ width: 240, height: 160 })
})

test.afterEach(() => picture.assertNoErrors())

type Edges = [left: number, top: number, right: number, bottom: number]

/** A drag from the corner of one pixel to the corner of another. */
const dragBox = ([left, top, right, bottom]: Edges) =>
  picture.stroke([
    { x: left - 0.5, y: top - 0.5 },
    { x: right - 0.5, y: bottom - 0.5 }
  ])

const marquee = async (page: Page, box: Edges) => {
  await page.keyboard.press('m')
  await dragBox(box)
}

/** How many pixels are selected at least half. */
const selected = (page: Page) =>
  page.evaluate(() => {
    const session = window.openPencil?.getStore?.()?.pictures.session
    const selection = session?.selection
    if (!session || !selection) return 0
    let count = 0
    for (let y = 0; y < session.height; y++) {
      for (let x = 0; x < session.width; x++) if (selection.at(x, y) > 127) count++
    }
    return count
  })

test('only what is selected is painted, filled and deleted', async ({ page }) => {
  await marquee(page, [40, 40, 80, 80])
  await page.keyboard.press('Alt+Backspace')
  expect(await picture.darkPixels()).toBe(1600)
  await page.keyboard.press('b')
  await picture.stroke([
    { x: 20, y: 60 },
    { x: 200, y: 60 }
  ])
  expect(await picture.pixel(100, 60)).toEqual(WHITE)
  await page.keyboard.press('Delete')
  expect((await picture.pixel(60, 60))[3]).toBe(0)
  expect(await picture.pixel(85, 60)).toEqual(WHITE)
  await page.keyboard.press('ControlOrMeta+Shift+i')
  await page.keyboard.press('Alt+Backspace')
  expect(await picture.pixel(100, 60)).toEqual(BLACK)
  expect((await picture.pixel(60, 60))[3]).toBe(0)
})

test('Shift adds to the selection, Alt cuts from it, both keep the overlap', async ({ page }) => {
  await marquee(page, [40, 40, 80, 80])
  expect(await selected(page)).toBe(1600)
  const held = async (keys: string[], box: Edges) => {
    for (const key of keys) await page.keyboard.down(key)
    await dragBox(box)
    for (const key of keys) await page.keyboard.up(key)
  }
  await held(['Shift'], [100, 40, 120, 60])
  expect(await selected(page)).toBe(2000)
  await held(['Alt'], [40, 40, 60, 80])
  expect(await selected(page)).toBe(1200)
  await held(['Shift', 'Alt'], [60, 40, 80, 50])
  expect(await selected(page)).toBe(200)
  await picture.undo()
  expect(await selected(page)).toBe(1200)
  await page.keyboard.press('ControlOrMeta+d')
  expect(await selected(page)).toBe(0)
})

test('ellipse, lasso, polygon, wand and color range', async ({ page }) => {
  // The first press takes the group's tool in sight, and Shift goes on to the next one in it.
  await page.keyboard.press('m')
  await page.keyboard.press('Shift+m')
  await picture.stroke([
    { x: 40, y: 40 },
    { x: 80, y: 80 }
  ])
  expect(Math.abs((await selected(page)) - Math.PI * 400)).toBeLessThan(30)
  await page.keyboard.press('l')
  await picture.stroke([
    { x: 100, y: 40 },
    { x: 140, y: 40 },
    { x: 140, y: 80 },
    { x: 100, y: 80 }
  ])
  expect(Math.abs((await selected(page)) - 1600)).toBeLessThan(60)
  await page.keyboard.press('Shift+l')
  for (const [x, y] of [
    [20, 20],
    [60, 20],
    [60, 60]
  ]) {
    await picture.tap({ x, y })
  }
  await page.keyboard.press('Enter')
  expect(Math.abs((await selected(page)) - 800)).toBeLessThan(45)
  // A black square with whole pixels at its edges, so the wand has to find each one of them.
  await page.keyboard.press('m')
  await page.keyboard.press('Shift+m')
  await dragBox([160, 40, 200, 80])
  expect(await selected(page)).toBe(1600)
  await page.keyboard.press('Alt+Backspace')
  await page.keyboard.press('ControlOrMeta+d')
  await page.keyboard.press('w')
  await picture.tap({ x: 180, y: 60 })
  expect(await selected(page)).toBe(1600)
  await page.keyboard.press('Shift+w')
  await picture.tap({ x: 200, y: 120 })
  expect(await selected(page)).toBe(240 * 160 - 1600)
})

async function selectExactly(
  page: Page,
  { panX, panY, zoom }: { panX: number; panY: number; zoom: number }
) {
  await picture.setView({ panX, panY, zoom })
  await marquee(page, [40, 40, 80, 80])
  expect(await selected(page)).toBe(1600)
  await page.keyboard.press('Alt+Backspace')
  const [inside, outside] = [
    [
      { x: 40, y: 40 },
      { x: 79, y: 79 }
    ],
    [
      { x: 39, y: 40 },
      { x: 40, y: 39 },
      { x: 80, y: 79 },
      { x: 79, y: 80 }
    ]
  ]
  expect(await picture.pixels([...inside, ...outside])).toEqual([
    ...inside.map(() => BLACK),
    ...outside.map(() => WHITE)
  ])
  // Without the moving edge the canvas shows the same.
  await page.keyboard.press('ControlOrMeta+d')
  expect(await picture.shown([...inside, ...outside])).toEqual([
    ...inside.map(() => BLACK),
    ...outside.map(() => WHITE)
  ])
  await page.keyboard.press('Shift+m')
  await dragBox([100, 40, 140, 80])
  expect(Math.abs((await selected(page)) - Math.PI * 400)).toBeLessThan(30)
}

for (const { scale, zoom, panX, panY } of [
  { scale: 1.5, zoom: 1.7, panX: 0, panY: 0 },
  { scale: 2, zoom: 3, panX: -600, panY: -500 }
]) {
  test.describe(`at zoom ${zoom} on a screen of scale ${scale}`, () => {
    test.use({ deviceScaleFactor: scale })

    test('a selection takes exactly the pixels it was drawn around', ({ page }) =>
      selectExactly(page, { panX, panY, zoom }))
  })
}

test('the menu makes a selection softer, larger and smaller', async ({ page }) => {
  await marquee(page, [40, 40, 80, 80])
  const change = async (name: string) => {
    await page.getByTestId('picture-mode-selection').click()
    await page.getByTestId(`picture-action-${name}`).click()
    await expect(page.getByTestId('picture-amount')).toBeVisible()
    await page.getByTestId('picture-amount-apply').click()
    await expect(page.getByTestId('picture-amount')).toHaveCount(0)
  }
  await change('grow')
  await expect.poll(() => selected(page)).toBeGreaterThan(2200)
  await change('shrink')
  await expect.poll(() => selected(page)).toBeLessThan(1700)
  await change('feather')
  const edge = () =>
    page.evaluate(
      () => window.openPencil?.getStore?.()?.pictures.session?.selection?.at(38, 60) ?? 0
    )
  await expect.poll(edge).toBeGreaterThan(5)
  expect(await edge()).toBeLessThan(128)
})

test('the transform box stretches, turns and flips, and Escape puts all back', async ({ page }) => {
  await marquee(page, [40, 40, 80, 80])
  await page.keyboard.press('Alt+Backspace')
  await page.keyboard.press('ControlOrMeta+t')
  await expect(page.getByTestId('picture-transform-options')).toBeVisible()
  await page.getByTestId('picture-transform-how').getByRole('button', { name: 'Hard' }).click()
  // The handle in the middle of the right side, 40 pixels to the right.
  await picture.stroke([
    { x: 79.5, y: 59.5 },
    { x: 119.5, y: 59.5 }
  ])
  expect(await picture.pixel(110, 60)).toEqual(BLACK)
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('picture-transform-options')).toHaveCount(0)
  await expect(picture.layer).toBeVisible()
  expect(await picture.darkPixels()).toBe(1600)
  expect(await picture.pixel(110, 60)).toEqual(WHITE)

  await page.keyboard.press('ControlOrMeta+t')
  await page.getByTestId('picture-transform-how').getByRole('button', { name: 'Hard' }).click()
  // A corner with Shift keeps the proportions, whichever way it is pulled.
  await page.keyboard.down('Shift')
  await picture.stroke([
    { x: 79.5, y: 79.5 },
    { x: 119.5, y: 99.5 }
  ])
  await page.keyboard.up('Shift')
  await page.keyboard.press('Enter')
  await expect(page.getByTestId('picture-transform-options')).toHaveCount(0)
  expect(await picture.darkPixels()).toBe(6400)
  expect(await picture.pixel(118, 118)).toEqual(BLACK)
  await picture.undo()
  expect(await picture.darkPixels()).toBe(1600)

  await page.keyboard.press('ControlOrMeta+d')
  await marquee(page, [60, 40, 100, 80])
  await page.keyboard.press('ControlOrMeta+t')
  await page.getByTestId('picture-transform-flip-h').click()
  await page.getByTestId('picture-transform-apply').click()
  // Half of what was lifted was black; flipped, it is the other half.
  expect(await picture.pixel(70, 60)).toEqual(WHITE)
  expect(await picture.pixel(90, 60)).toEqual(BLACK)
  expect(await picture.pixel(50, 60)).toEqual(BLACK)
})

test('copy, cut and paste stay in the picture', async ({ page }) => {
  const send = (type: 'copy' | 'cut') =>
    page.evaluate((name) => {
      const event = new ClipboardEvent(name, {
        clipboardData: new DataTransfer(),
        bubbles: true,
        cancelable: true
      })
      document.body.dispatchEvent(event)
    }, type)
  const copied = () => page.evaluate(async () => (await navigator.clipboard.read()).length)
  await marquee(page, [40, 40, 80, 80])
  await page.keyboard.press('Alt+Backspace')
  await send('cut')
  await expect.poll(copied).toBe(1)
  await expect.poll(() => picture.darkPixels()).toBe(0)
  expect((await picture.pixel(60, 60))[3]).toBe(0)
  await page.evaluate(async () => {
    const [item] = await navigator.clipboard.read()
    const clipboardData = new DataTransfer()
    clipboardData.items.add(
      new File([await item.getType('image/png')], 'image.png', { type: 'image/png' })
    )
    document.body.dispatchEvent(
      new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true })
    )
  })
  await expect.poll(() => picture.darkPixels()).toBe(1600)
  expect(await picture.pixel(41, 41)).toEqual(BLACK)
  const layers = () =>
    page.evaluate(() => {
      const store = window.openPencil?.getStore?.()
      return store?.graph.getNode(store.state.currentPageId)?.childIds.length
    })
  expect(await layers()).toBe(1)
  await page.keyboard.press('ControlOrMeta+j')
  await expect.poll(layers).toBe(2)
})
