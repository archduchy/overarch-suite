import { expect, test, useEditorSetup } from '#tests/e2e/fixtures'

const editor = useEditorSetup()

/** A tall frame with a flow, whose button far down opens a second frame. */
function createScreens() {
  return editor.page.evaluate(() => {
    const store = window.openPencil?.getStore?.()
    if (!store) throw new Error('OpenPencil store not initialized')
    const home = store.createShape('FRAME', 0, 0, 393, 1600)
    const detail = store.createShape('FRAME', 700, 0, 393, 852)
    const button = store.createShape('RECTANGLE', 40, 1500, 200, 60, home)
    store.select([button])
    store.addInteraction([button])
    store.updateInteraction([button], 0, (interaction) => ({
      ...interaction,
      actions: [
        {
          type: 'NODE',
          targetId: detail,
          navigation: 'NAVIGATE',
          transition: { style: 'NONE', duration: 0.3, easing: { easing: 'OUT_CUBIC' } }
        }
      ]
    }))
    store.clearSelection()
    return { home, detail }
  })
}

const pageDevice = () =>
  editor.page.evaluate(() => {
    const store = window.openPencil?.getStore?.()
    return store?.graph.getNode(store.state.currentPageId)?.prototypeDevice
  })
const placement = () =>
  editor.page.evaluate(() => {
    const store = window.openPencil?.getStore?.()
    const place = store?.prototypePlacement()
    if (!store || !place) throw new Error('Nothing plays')
    return { ...place, viewed: store.prototypeViewed(), screenId: store.state.prototype?.screenId }
  })

test('a page takes a device, turns it, and plays on it', async () => {
  const { page } = editor
  await editor.canvas.clearCanvas()
  const { home, detail } = await createScreens()
  await page.keyboard.press('Shift+E')
  const section = page.getByTestId('prototype-device')
  const choice = section.locator('[data-property="prototype-device"]')
  await expect(choice).toContainText('No device')

  await choice.click()
  await page.getByRole('option', { name: 'Custom size' }).click()
  await expect(section.locator('[data-property="device-width"]')).toBeVisible()
  expect(await pageDevice()).toMatchObject({ type: 'CUSTOM', size: { width: 393, height: 1600 } })

  await choice.click()
  await page.getByRole('option', { name: 'iPhone 16', exact: true }).click()
  await expect(choice).toContainText('iPhone 16')
  await expect(section.locator('[data-property="device-width"]')).toHaveCount(0)
  await section.getByText('Landscape').click()
  expect((await pageDevice())?.rotation).toBe('CCW_90')
  await section.getByText('Portrait').click()
  expect((await pageDevice())?.rotation).toBe('NONE')

  await page.evaluate((id) => window.openPencil?.getStore?.().presentPrototype(id), home)
  const view = page.getByTestId('prototype-view')
  await expect(view).toBeVisible()
  await expect.poll(async () => (await placement()).viewed.device).toBe('shown')
  const toggle = page.getByTestId('prototype-device-toggle')
  await toggle.click()
  expect((await placement()).viewed.device).toBe('hidden')
  await toggle.click()
  expect((await placement()).viewed.device).toBe('shown')

  await page.getByTestId('prototype-sizing').click()
  await expect(page.getByRole('option', { name: 'Fit width' })).toHaveCount(0)
  await page.getByRole('option', { name: 'Fill screen' }).click()
  expect((await placement()).viewed.sizing).toBe('FILL')
  // The menu's button keeps the focus, and Z still goes to the next size.
  await page.keyboard.press('z')
  expect((await placement()).viewed.sizing).toBe('ACTUAL')
  await page.keyboard.press('z')
  await page.keyboard.press('z')
  expect((await placement()).viewed.sizing).toBe('FILL')

  // Scrolled to its end, the button's corner is 100 above the bottom of the 852 the phone shows.
  const box = await view.boundingBox()
  const at = await placement()
  if (!box) throw new Error('No view')
  await page.mouse.move(box.x + at.x + 200 * at.scale, box.y + at.y + 400 * at.scale)
  await page.mouse.wheel(0, 5000)
  await page.mouse.click(box.x + at.x + 60 * at.scale, box.y + at.y + 780 * at.scale)
  expect((await placement()).screenId).toBe(detail)
  await page.keyboard.press('Escape')
  await expect(view).toHaveCount(0)
})

test('a page takes a colour around its prototypes, one undo step for each change', async () => {
  const { page } = editor
  await editor.canvas.clearCanvas()
  const { home } = await createScreens()
  await page.getByRole('tab', { name: 'Prototype' }).click()
  const background = () =>
    page.evaluate(() => {
      const store = window.openPencil?.getStore?.()
      return store?.graph.getNode(store.state.currentPageId)?.prototypeBackground
    })
  const undo = () => page.evaluate(() => window.openPencil?.getStore?.().undoAction())
  const field = page.getByTestId('prototype-background')
  const hex = field.getByTestId('color-hex-input')
  await expect(hex).toHaveValue('000000')
  await hex.fill('3366CC')
  await hex.press('Enter')
  const typed = { r: 0.2, g: 0.4, b: 0.8, a: 1 }
  expect(await background()).toEqual(typed)

  await field.getByRole('button').first().click()
  const area = page.locator('.cursor-crosshair').filter({ has: page.getByRole('slider') })
  await expect(area).toBeVisible()
  const box = await area.boundingBox()
  if (!box) throw new Error('No colour area')
  await page.mouse.move(box.x + 20, box.y + 20)
  await page.mouse.down()
  await page.mouse.move(box.x + 60, box.y + 40, { steps: 5 })
  await page.mouse.move(box.x + 80, box.y + 60, { steps: 5 })
  await page.mouse.up()
  expect(await background()).not.toEqual(typed)
  await page.keyboard.press('Escape')
  await undo()
  expect(await background()).toEqual(typed)

  await page.evaluate((id) => window.openPencil?.getStore?.().presentPrototype(id), home)
  const view = page.getByTestId('prototype-view')
  await expect(view).toBeVisible()
  await page.screenshot({ path: test.info().outputPath('background.png') })
  await page.keyboard.press('Escape')
  await expect(view).toHaveCount(0)
  await undo()
  expect(await background()).toBeNull()
})
