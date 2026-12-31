import type { Locator, Page } from '@playwright/test'

import type { OwnWindowLink, WindowAsk } from '@/app/shell/own-window/link'

import { expect, test } from '#tests/e2e/fixtures'
import { CanvasHelper } from '#tests/helpers/canvas'

/** What the page asks of Emboss's own window, and the window's wish to close, as Alt+F4 sends it. */
declare global {
  interface Window {
    windowAsked: WindowAsk['ask'][]
    closeWindow: () => void
  }
}

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    const heard: ((told: unknown) => void)[] = []
    window.windowAsked = []
    const link: OwnWindowLink = {
      ask: ({ ask }) => window.windowAsked.push(ask),
      listen: (callback) => heard.push(callback)
    }
    Object.assign(window, { embossWindow: link })
    window.closeWindow = () => {
      window.windowAsked = []
      for (const callback of heard) callback({ tell: 'close' })
    }
  })
  await page.goto('/?test')
  await new CanvasHelper(page).waitForInit()
  await page.evaluate(() => {
    const store = window.openPencil?.getStore?.()
    if (!store) throw new Error('Editor unavailable')
    const layer = store.createShape('RECTANGLE', 10, 20, 100, 100)
    store.renameNode(layer, 'Sun')
    const color = { r: 1, g: 0, b: 0, a: 1 }
    store.updateNodeWithUndo(layer, {
      fills: [{ type: 'SOLID', color, opacity: 1, visible: true }]
    })
    store.select([layer])
    const collection = store.graph.createCollection('Colors')
    store.graph.createVariable('sky', 'COLOR', collection.id, color)
    store.state.sceneVersion++
  })
})

/** The document as it would be saved: names, the layer's place, fill, and notes, and the variables. */
function contents(page: Page) {
  return page.evaluate(() => {
    const store = window.openPencil?.getStore?.()
    if (!store) throw new Error('Editor unavailable')
    const layer = [...store.graph.getAllNodes()].find((node) => node.type === 'RECTANGLE')
    return JSON.stringify({
      page: store.graph.getNode(store.state.currentPageId)?.name,
      layer: layer && [layer.name, layer.x, layer.fills, layer.annotations],
      variables: [...store.graph.variables.values()].map(({ name }) => name)
    })
  })
}

const unsaved = (page: Page) =>
  page.evaluate(() => window.openPencil?.getStore?.().hasUnsavedChanges())

/** Opens a field and types in it, and leaves the caret there. */
const FIELDS: [name: string, open: (page: Page) => Promise<Locator>, typed: string][] = [
  [
    'a layer name',
    async (page) => {
      await page.getByTestId('layers-item').filter({ hasText: 'Sun' }).first().dblclick()
      return page.getByTestId('layers-item-input')
    },
    'Moon'
  ],
  [
    'a page name',
    async (page) => {
      await page.getByTestId('pages-item').first().dblclick()
      return page.getByTestId('pages-item-input')
    },
    'Beach'
  ],
  [
    'a sum in a number field',
    async (page) => {
      await page.locator('[data-property="x"]').first().click()
      return page.locator('[data-property="x"] input').first()
    },
    '10+5'
  ],
  ['a hex color', async (page) => page.locator('[data-property="color-hex"]').first(), '00FF00'],
  [
    'a new note on a layer',
    async (page) => {
      await page.evaluate(() => {
        const store = window.openPencil?.getStore?.()
        const [nodeId] = store?.state.selectedIds ?? []
        if (nodeId) store?.openAnnotation({ kind: 'annotation', nodeId, index: null })
      })
      return page.getByTestId('annotation-text')
    },
    'Make it warmer'
  ],
  [
    'a variable name in a dialog',
    async (page) => {
      // The panel lists the variables while no layer is selected.
      await page.evaluate(() => window.openPencil?.getStore?.().select([]))
      await page
        .getByRole('region', { name: 'Variables' })
        .getByRole('button', { name: 'Open variables' })
        .click()
      await page.getByTestId('variable-row').first().click()
      return page.getByTestId('token-inspector').getByRole('textbox', { name: 'Name', exact: true })
    },
    'sea'
  ]
]

for (const [name, open, typed] of FIELDS) {
  test(`closing the window asks about ${name} typed and not entered`, async ({ page }) => {
    const field = await open(page)
    await field.click()
    await expect(field).toBeFocused()
    await page.evaluate(() => window.openPencil?.getStore?.().markDocumentSaved())
    const before = await contents(page)
    await field.press('ControlOrMeta+a')
    await page.keyboard.type(typed)
    expect(await unsaved(page)).toBe(false)
    expect(await contents(page)).toBe(before)

    await page.evaluate(() => window.closeWindow())
    await expect.poll(() => page.evaluate(() => window.windowAsked)).toEqual(['wait'])
    const question = page.getByRole('alertdialog', { name: /Save changes to/ })
    await question.getByRole('button', { name: 'Cancel', exact: true }).click()
    await expect.poll(() => page.evaluate(() => window.windowAsked)).toEqual(['wait', 'stay'])
    expect(await contents(page)).not.toBe(before)
    expect(await unsaved(page)).toBe(true)
  })
}

test('closing the window takes a word an input method is still composing', async ({ page }) => {
  await page.getByTestId('layers-item').filter({ hasText: 'Sun' }).first().dblclick()
  const field = page.getByTestId('layers-item-input')
  await expect(field).toBeFocused()
  await page.evaluate(() => window.openPencil?.getStore?.().markDocumentSaved())
  const keyboard = await page.context().newCDPSession(page)
  await keyboard.send('Input.imeSetComposition', {
    text: 'つき',
    selectionStart: 2,
    selectionEnd: 2
  })
  await expect(field).toHaveValue('つき')
  await page.evaluate(() => window.closeWindow())
  await expect.poll(() => page.evaluate(() => window.windowAsked)).toEqual(['wait'])
  expect(await contents(page)).toContain('つき')
})

test('closing the window goes at once from a value the field refuses', async ({ page }) => {
  await page.locator('[data-property="x"]').first().click()
  await expect(page.locator('[data-property="x"] input').first()).toBeFocused()
  await page.evaluate(() => window.openPencil?.getStore?.().markDocumentSaved())
  const before = await contents(page)
  await page.keyboard.type('10+')
  await page.evaluate(() => window.closeWindow())
  await expect.poll(() => page.evaluate(() => window.windowAsked)).toEqual(['leave'])
  expect(await contents(page)).toBe(before)
})

test('one click on the X of the tab is enough while a name is being typed', async ({ page }) => {
  await page.evaluate(() => window.openPencil?.getStore?.().markDocumentSaved())
  await page.getByTestId('layers-item').filter({ hasText: 'Sun' }).first().dblclick()
  await page.getByTestId('layers-item-input').press('ControlOrMeta+a')
  await page.keyboard.type('Moon')
  const close = page.getByTestId('tabbar-close')
  const before = await close.boundingBox()
  await close.click()
  // The name is entered as the press takes the focus, and the document is then unsaved.
  await expect(page.getByRole('alertdialog', { name: /Save changes to/ })).toBeVisible()
  expect((await close.boundingBox())?.x).toBe(before?.x)
})
