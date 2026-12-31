import { readFileSync } from 'node:fs'

import type { Page } from '@playwright/test'
import { strFromU8, unzipSync } from 'fflate'

import { expect, test } from '#tests/e2e/fixtures'
import { CanvasHelper } from '#tests/helpers/canvas'
import {
  addRectangle,
  createPeer,
  hostBoard,
  joinBoard,
  layerName,
  type Peer
} from '#tests/helpers/collab/board'
import { startBroker } from '#tests/helpers/collab/broker'
import { openAppMenu } from '#tests/helpers/menu'
import { selectPicture } from '#tests/helpers/picture/canvas'

// The slowest of these takes about 13 seconds.
test.describe.configure({ timeout: 40_000 })

/** Browsers' own save windows cannot be answered by a test, so files come as downloads. */
async function openStart(page: Page, id: string) {
  await page.addInitScript(() => Reflect.deleteProperty(window, 'showSaveFilePicker'))
  await page.goto('/?recent-files')
  await page.getByTestId(`home-start-${id}`).click()
  await expect
    .poll(() => page.evaluate(() => window.openPencil?.getStore?.()?.graph.nodes.size ?? 0))
    .toBeGreaterThan(5)
}

const layersOf = (page: Page) =>
  page.evaluate(() => {
    const store = window.openPencil?.getStore?.()
    if (!store) return null
    const { canUndo } = store.undo
    return { layers: JSON.stringify([...store.graph.getAllNodes()]), canUndo }
  })

async function openDialog(page: Page) {
  const menu = await openAppMenu(page, 'File')
  await menu.getByRole('menuitem', { name: 'Export for Roblox' }).click()
  const dialog = page.getByRole('dialog', { name: 'Export for Roblox' })
  await expect(dialog).toBeVisible()
  return dialog
}

async function downloaded(page: Page, click: () => Promise<void>) {
  const started = page.waitForEvent('download')
  await click()
  const download = await started
  return { name: download.suggestedFilename(), bytes: readFileSync(await download.path()) }
}

test('saves the zip, tells what to do, and fills in the pictures', async ({ page }) => {
  await openStart(page, 'shop')
  const before = await layersOf(page)
  const dialog = await openDialog(page)
  await expect(dialog.getByRole('combobox', { name: 'Screen' })).toHaveText('Shop')
  await expect(dialog.getByTestId('roblox-counts')).toHaveText(
    '13 pictures to upload to Roblox yourself.',
    { timeout: 30_000 }
  )
  // A combined background would take more pictures, so there is nothing to choose.
  await expect(dialog.getByTestId('roblox-background')).toHaveCount(0)

  const zip = await downloaded(page, () => dialog.getByRole('button', { name: 'Save zip' }).click())
  expect(zip.name).toBe('Shop for Roblox.zip')
  const files = unzipSync(new Uint8Array(zip.bytes))
  expect(Object.keys(files)).toEqual(
    expect.arrayContaining(['Shop.rbxmx', 'screen.json', 'Read me.txt', 'Fill in the pictures.txt'])
  )
  await expect(dialog.getByText('Your screen is saved')).toBeVisible()
  await expect(dialog.getByTestId('roblox-downloads')).toBeVisible()
  await expect(dialog.getByTestId('roblox-pictures-empty')).toContainText('your own Roblox account')
  await expect(dialog.getByTestId('roblox-swaps')).toContainText('Inter becomes Builder Sans')

  await dialog.getByRole('button', { name: 'Fill in the pictures' }).click()
  const fill = page.getByRole('dialog', { name: 'Fill in the pictures' })
  await expect(fill).toContainText('Every line with a picture’s name and its number counts')
  const save = fill.getByRole('button', { name: 'Save finished screen' })
  await expect(save).toBeDisabled()
  const lines = fill.getByRole('textbox', { name: 'Names and numbers' })
  const ready = await lines.inputValue()
  expect(ready.split('\n')).toHaveLength(13)
  await expect(fill.getByTestId('roblox-example')).toHaveText(/^Example: .+ 123456789$/)
  const write = fill.getByRole('button', { name: 'Write the names for me' })
  await expect(write).toHaveCount(0)
  await lines.fill('')
  await write.click()
  await expect(write).toHaveCount(0)
  await expect(lines).toHaveValue(ready)
  const names = (await lines.inputValue()).split('\n').map((line) => line.trim())
  const numbered = names.map((name, index) => `${name} ${900_000_001 + index}`)
  await lines.fill([...numbered.slice(1), 'Something else 123456789'].join('\n'))
  await expect(fill.getByTestId('roblox-missing')).toContainText(names[0])
  await expect(fill.getByTestId('roblox-unmatched')).toContainText('Something else 123456789')
  await lines.fill(numbered.join('\n'))
  await expect(fill.getByTestId('roblox-filled')).toHaveText(
    `${names.length} of ${names.length} pictures filled in`
  )
  const model = await downloaded(page, () => save.click())
  expect(model.name).toBe('Shop.rbxmx')
  const xml = strFromU8(new Uint8Array(model.bytes))
  for (const index of names.keys()) expect(xml).toContain(`rbxassetid://${900_000_001 + index}`)
  await expect(fill.getByText('Saved. Insert this file in Studio')).toBeVisible()
  // The numbers took a while to copy, so going back and forth keeps them.
  await fill.getByRole('button', { name: 'Back' }).click()
  await dialog.getByRole('button', { name: 'Fill in the pictures' }).click()
  await expect(lines).toHaveValue(numbered.join('\n'))
  expect(await layersOf(page)).toEqual(before)
})

test('the background is combined or in parts, as chosen', async ({ page }) => {
  await openStart(page, 'game-menu')
  const dialog = await openDialog(page)
  const lines = dialog.getByTestId('roblox-counts').getByRole('listitem')
  await expect(dialog.getByText('Pictures', { exact: true })).toBeVisible()
  await expect(lines).toHaveText(
    [
      'Combined background: 6 pictures to upload, but nothing behind your buttons can move in Studio.',
      'Separate parts: 38 pictures to upload, and every part can move by itself.'
    ],
    { timeout: 30_000 }
  )
  await expect(dialog.getByRole('button', { name: 'Combined background' })).toHaveAttribute(
    'data-state',
    'on'
  )
  await expect(dialog.getByText('Pictures', { exact: true })).toBeVisible()
  await expect(dialog.getByText('Double sharpens only the smaller ones')).toBeVisible()
  const pictures = async () => {
    const zip = await downloaded(page, () =>
      dialog.getByRole('button', { name: 'Save zip' }).click()
    )
    const files = Object.keys(unzipSync(new Uint8Array(zip.bytes)))
    return files.filter((name) => name.startsWith('pictures/')).length
  }
  expect(await pictures()).toBe(6)
  await dialog.getByRole('button', { name: 'Back' }).click()
  await dialog.getByRole('button', { name: 'Separate parts' }).click()
  expect(await pictures()).toBe(38)
})

test('a background that would save few pictures is no choice, and goes in parts', async ({
  page
}) => {
  await openStart(page, 'inventory')
  const dialog = await openDialog(page)
  await expect(dialog.getByTestId('roblox-counts')).toHaveText(
    '19 pictures to upload to Roblox yourself.',
    { timeout: 30_000 }
  )
  await expect(dialog.getByTestId('roblox-background')).toHaveCount(0)
})

test('a long list of names scrolls with the dialog, below the note about the script', async ({
  page
}) => {
  await openStart(page, 'game-menu')
  const dialog = await openDialog(page)
  await dialog.getByRole('button', { name: 'Separate parts' }).click({ timeout: 30_000 })
  await dialog.getByRole('button', { name: 'Fill in the pictures' }).click()
  const fill = page.getByRole('dialog', { name: 'Fill in the pictures' })
  await expect(fill.getByTestId('roblox-script-note')).toBeInViewport({ ratio: 1 })
  const list = fill.getByTestId('roblox-pasted')
  expect((await list.inputValue()).split('\n')).toHaveLength(38)
  expect(await list.evaluate((area) => area.scrollHeight - area.clientHeight)).toBeLessThanOrEqual(
    0
  )
})

test('a layer that shows nothing says why, and offers nothing to press', async ({ page }) => {
  await page.goto('/?test')
  await new CanvasHelper(page).waitForInit()
  await page.evaluate(() => {
    const store = window.openPencil?.getStore?.()
    if (!store) throw new Error('No store')
    const color = { r: 0.2, g: 0.4, b: 0.9, a: 1 }
    const node = store.graph.createNode('RECTANGLE', store.state.currentPageId, {
      name: 'Card',
      width: 80,
      height: 40,
      fills: [{ type: 'SOLID', color, opacity: 1, visible: false }]
    })
    store.select([node.id])
  })
  const dialog = await openDialog(page)
  await expect(dialog.getByRole('alert')).toHaveText(
    '“Card” shows nothing, because its color is hidden. Close this, click the eye beside the color, and export again.'
  )
  await expect(dialog.getByTestId('roblox-counts')).toHaveCount(0)
  await expect(dialog.getByRole('button', { name: 'Save zip' })).toHaveCount(0)
  await expect(dialog.getByRole('button', { name: 'Fill in the pictures' })).toHaveCount(0)
  await dialog.getByRole('button', { name: 'Close' }).click()
  await expect(dialog).toHaveCount(0)
})

test('works by keyboard on a document that can only be viewed', async ({ page }) => {
  await openStart(page, 'game-menu')
  await page.evaluate(() => {
    const store = window.openPencil?.getStore?.()
    if (store) store.state.hostRestrictions = { ...store.state.hostRestrictions, readOnly: true }
  })
  await page.keyboard.press(process.platform === 'darwin' ? 'Meta+KeyK' : 'Control+KeyK')
  await page.getByRole('searchbox', { name: 'Search commands' }).fill('export for roblox')
  await expect(page.getByRole('option', { name: 'Export for Roblox' }).first()).toBeVisible()
  await page.keyboard.press('Enter')
  const dialog = page.getByRole('dialog', { name: 'Export for Roblox' })
  await expect(dialog).toBeVisible()
  await dialog.getByRole('button', { name: 'Turn into pictures' }).focus()
  await page.keyboard.press('Space')
  const save = dialog.getByRole('button', { name: 'Save zip' })
  await save.focus()
  const zip = await downloaded(page, () => page.keyboard.press('Enter'))
  expect(zip.name).toBe('Game menu for Roblox.zip')
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog')).toHaveCount(0)
})

test('a picture cut out, cropped, and adjusted goes along as it looks', async ({ page }) => {
  await page.addInitScript(() => Reflect.deleteProperty(window, 'showSaveFilePicker'))
  await page.goto('/?test')
  await new CanvasHelper(page).waitForInit()
  const id = await selectPicture(page, 'plain')
  await page.getByTestId('picture-remove-background').click()
  await expect(page.getByTestId('picture-removed')).toBeVisible()
  await page.getByTestId('picture-crop').click()
  const crop = page.getByTestId('picture-crop-dialog')
  const width = crop.getByRole('spinbutton', { name: 'Width' })
  await width.dblclick()
  await page.keyboard.press('ControlOrMeta+KeyA')
  await page.keyboard.type('150')
  await page.keyboard.press('Enter')
  await expect(width).toHaveAttribute('aria-valuenow', '150')
  await page.getByTestId('picture-crop-apply').click()
  await expect(crop).toBeHidden()
  await page.getByTestId('picture-adjust').click()
  const exposure = page.getByRole('slider', { name: 'Exposure' })
  await exposure.focus()
  await page.keyboard.press('End')
  await expect(exposure).toHaveAttribute('aria-valuenow', '1')

  const dialog = await openDialog(page)
  const zip = await downloaded(page, () => dialog.getByRole('button', { name: 'Save zip' }).click())
  const files = unzipSync(new Uint8Array(zip.bytes))
  const pictures = Object.keys(files).filter((name) => name.endsWith('.png'))
  expect(pictures).toHaveLength(1)

  const seen = await page.evaluate(
    async ({ nodeId, exported }) => {
      const store = window.openPencil?.getStore?.()
      const shown = await store?.renderExportImage([nodeId], 2, 'PNG')
      if (!shown) throw new Error('Nothing drawn')
      const pixels = async (bytes: Uint8Array) => {
        const bitmap = await createImageBitmap(new Blob([bytes.slice()]))
        const { width, height } = bitmap
        const context = new OffscreenCanvas(width, height).getContext('2d')
        if (!context) throw new Error('No canvas')
        context.drawImage(bitmap, 0, 0)
        return { width, height, data: context.getImageData(0, 0, width, height).data }
      }
      const [canvas, file] = [await pixels(shown), await pixels(new Uint8Array(exported))]
      // What a clear pixel's color would be is nobody's to see, so colors count by their opacity.
      const at = ({ data }: typeof file, index: number) =>
        index % 4 === 3 ? data[index] : (data[index] * data[index - (index % 4) + 3]) / 255
      let furthest = 0
      let clear = 0
      for (let index = 0; index < canvas.data.length; index++) {
        furthest = Math.max(furthest, Math.abs(at(canvas, index) - at(file, index)))
        if (index % 4 === 3 && file.data[index] === 0) clear++
      }
      const { width, height } = file
      return { size: [width, height], sameSize: canvas.width === width, furthest, clear }
    },
    { nodeId: id, exported: [...files[pictures[0]]] }
  )
  expect(seen.sameSize).toBe(true)
  expect(seen.size[0]).toBeLessThan(600)
  expect(seen.clear).toBeGreaterThan(5000)
  expect(seen.furthest).toBeLessThanOrEqual(3)
})

test('a guest exports from a shared board, which stays as it is', async ({ browser }) => {
  const broker = await startBroker()
  const peers: Peer[] = []
  try {
    for (const name of ['Dana', 'Ana']) peers.push(await createPeer(browser, name, broker))
    const [host, guest] = peers
    const card = await addRectangle(host, 'Card')
    await host.page.evaluate((id) => {
      const color = { r: 0.2, g: 0.4, b: 0.9, a: 1 }
      const fills = [{ type: 'SOLID' as const, color, opacity: 1, visible: true }]
      window.openPencil?.getStore?.().updateNode(id, { fills })
    }, card)
    await joinBoard(guest, await hostBoard(host))
    await expect.poll(() => layerName(guest, card)).toBe('Card')
    const { page } = guest
    await page.evaluate((id) => {
      Reflect.deleteProperty(window, 'showSaveFilePicker')
      window.openPencil?.getStore?.().select([id])
    }, card)
    const before = await layersOf(host.page)
    const dialog = await openDialog(page)
    await expect(dialog.getByRole('combobox', { name: 'Screen' })).toHaveText('Card (selected)')
    const zip = await downloaded(page, () =>
      dialog.getByRole('button', { name: 'Save zip' }).click()
    )
    expect(Object.keys(unzipSync(new Uint8Array(zip.bytes)))).toContain('Card.rbxmx')
    expect(await layersOf(host.page)).toEqual(before)
  } finally {
    for (const peer of peers) await peer.context.close()
    await broker.close()
  }
})
