import { expect, test } from '#tests/e2e/fixtures'
import { PictureDriver } from '#tests/helpers/picture-mode/driver'

let picture: PictureDriver

test.beforeEach(async ({ page }) => {
  picture = new PictureDriver(page)
  await picture.start()
  await picture.openPicture({ width: 240, height: 160 })
})

test.afterEach(() => picture.assertNoErrors())

test('while painting no key, wheel or menu starts anything else', async ({ page }) => {
  await picture.stroke([
    { x: 20, y: 20 },
    { x: 60, y: 20 }
  ])
  const before = await picture.view()
  await picture.moveTo({ x: 40, y: 80 })
  await page.mouse.down()
  await picture.moveTo({ x: 80, y: 80 }, 4)
  for (const key of ['v', 'e', 'ControlOrMeta+z', 'ControlOrMeta+k', 'Delete', '5', 'Tab']) {
    await page.keyboard.press(key)
  }
  await page.mouse.wheel(0, 200)
  await page.mouse.down({ button: 'right' })
  await page.mouse.up({ button: 'right' })
  await picture.moveTo({ x: 160, y: 80 }, 4)
  await page.mouse.up()
  await expect(picture.tool('brush')).toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByRole('menu')).toHaveCount(0)
  await expect(page.getByRole('dialog')).toHaveCount(0)
  expect(await picture.view()).toEqual(before)
  const row = [40, 80, 120, 160].map((x) => ({ x, y: 80 }))
  expect((await picture.pixels(row)).map(([red]) => red)).toEqual([0, 0, 0, 0])
  // One stroke is one step, and the one before it is untouched.
  await picture.undo()
  expect((await picture.pixels(row)).map(([red]) => red)).toEqual([255, 255, 255, 255])
  expect(await picture.pixel(40, 20)).toEqual([0, 0, 0, 255])
})

test('a window that loses the focus ends the stroke as it is', async ({ page }) => {
  await picture.moveTo({ x: 40, y: 80 })
  await page.mouse.down()
  await picture.moveTo({ x: 80, y: 80 }, 4)
  await page.evaluate(() => window.dispatchEvent(new Event('blur')))
  expect(await picture.history()).toEqual({ undo: 'Paint', redo: null })
  await picture.moveTo({ x: 160, y: 80 }, 4)
  await page.mouse.up()
  expect(await picture.pixel(60, 80)).toEqual([0, 0, 0, 255])
  expect(await picture.pixel(140, 80)).toEqual([255, 255, 255, 255])
  // And the next stroke starts as ever.
  await picture.tap({ x: 140, y: 120 })
  expect(await picture.pixel(140, 120)).toEqual([0, 0, 0, 255])
})

test('Escape takes a stroke back first and leaves only after', async ({ page }) => {
  await picture.moveTo({ x: 40, y: 80 })
  await page.mouse.down()
  await picture.moveTo({ x: 120, y: 80 }, 4)
  expect(await picture.darkPixels()).toBeGreaterThan(100)
  await page.keyboard.press('Escape')
  expect(await picture.darkPixels()).toBe(0)
  await page.mouse.up()
  await expect(picture.layer).toBeVisible()
  expect(await picture.history()).toEqual({ undo: null, redo: null })
  await page.keyboard.press('Escape')
  await expect(picture.layer).toHaveCount(0)
})

test('a number field keeps the keys that pick tools', async ({ page }) => {
  await page.getByTestId('picture-option-size').click()
  await page.keyboard.press('ControlOrMeta+a')
  await page.keyboard.type('35')
  await page.keyboard.press('e')
  await page.keyboard.press('Backspace')
  await page.keyboard.press('Enter')
  await expect(picture.tool('brush')).toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByTestId('picture-option-size')).toContainText(/35/)
  await expect(page.getByTestId('picture-option-opacity')).toContainText(/100/)
  await picture.layer.focus()
  await page.keyboard.press('e')
  await expect(picture.tool('eraser')).toHaveAttribute('aria-pressed', 'true')
})

test('keys and a drag with Alt and the right button set the brush', async ({ page }) => {
  const size = page.getByTestId('picture-option-size')
  const hardness = page.getByTestId('picture-option-hardness')
  const opacity = page.getByTestId('picture-option-opacity')
  await expect(size).toContainText(/20/)
  await page.keyboard.press(']')
  await expect(size).toContainText(/25/)
  await page.keyboard.press('[')
  await expect(size).toContainText(/20/)
  // Two digits in quick succession are one number, and 0 alone is all of it.
  await page.keyboard.press('2')
  await page.keyboard.press('5')
  await expect(opacity).toContainText(/25/)
  await page.keyboard.press('0')
  await expect(opacity).toContainText(/100/)

  await page.keyboard.down('Alt')
  await picture.stroke(
    [
      { x: 100, y: 80 },
      { x: 120, y: 100 }
    ],
    'right'
  )
  await page.keyboard.up('Alt')
  await expect(size).toContainText(/60/)
  await expect(hardness).toContainText(/70/)
  await expect(page.getByRole('menu')).toHaveCount(0)
  expect(await picture.darkPixels()).toBe(0)
  expect(await picture.history()).toEqual({ undo: null, redo: null })
})

test('Space held moves the view, and the keys of the design rest', async ({ page }) => {
  const before = await picture.view()
  await picture.layer.focus()
  await page.keyboard.down('Space')
  await picture.stroke([
    { x: 60, y: 60 },
    { x: 100, y: 90 }
  ])
  await page.keyboard.up('Space')
  const after = await picture.view()
  expect([after.panX - before.panX, after.panY - before.panY]).toEqual([40, 30])
  expect(await picture.darkPixels()).toBe(0)
  // Drawing a frame, duplicating and grouping belong to the design.
  const layers = () =>
    page.evaluate(() => {
      const store = window.openPencil?.getStore?.()
      return store?.graph.getNode(store.state.currentPageId)?.childIds.length
    })
  const count = await layers()
  for (const key of ['f', 'ControlOrMeta+d', 'ControlOrMeta+g', 'Shift+a']) {
    await page.keyboard.press(key)
  }
  expect(await layers()).toBe(count)
  await expect(picture.layer).toBeVisible()
})
