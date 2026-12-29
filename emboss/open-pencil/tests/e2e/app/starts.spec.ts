import type { Page } from '@playwright/test'

import { STARTS } from '@/app/starts/list'

import { expect, test } from '#tests/e2e/fixtures'

const NAMES = {
  phone: 'Phone screen',
  'game-menu': 'Game menu',
  shop: 'Shop',
  inventory: 'Inventory',
  poster: 'Poster',
  thumbnail: 'Thumbnail'
} as const

const COMMAND_PALETTE = process.platform === 'darwin' ? 'Meta+KeyK' : 'Control+KeyK'

/** What a new document is to the person: its name, whether a file is behind it, what undo holds. */
function openDocument(page: Page) {
  return page.evaluate(() => {
    const store = window.openPencil?.getStore?.()
    if (!store) return null
    return {
      name: store.state.documentName,
      path: store.getDocumentFilePath(),
      handle: store.getDocumentFileHandle(),
      canUndo: store.undo.canUndo,
      unsaved: store.hasUnsavedChanges(),
      layers: store.graph.getChildren(store.state.currentPageId).map((node) => node.name)
    }
  })
}

function untouched(name: string) {
  return { name, path: null, handle: null, canUndo: false, unsaved: false, layers: [name] }
}

for (const { id } of STARTS) {
  test(`${NAMES[id]} opens as a new document and closes without a question`, async ({ page }) => {
    await page.goto('/?recent-files')
    const starts = page.getByTestId('home-starts')
    await starts.getByTestId(`home-start-${id}`).click()
    await expect.poll(() => openDocument(page)).toEqual(untouched(NAMES[id]))
    await expect(page.getByRole('tab', { name: NAMES[id] })).toBeVisible()
    await page.getByTestId('tabbar-close').click()
    await expect(page.getByTestId('recent-files-home')).toBeVisible()
    await expect(page.getByRole('alertdialog')).toHaveCount(0)
  })
}

test('the starts are one group: arrows move along it and Enter opens', async ({ page }) => {
  await page.goto('/?recent-files')
  const row = page.getByRole('group', { name: 'Start something new' })
  const cards = row.getByRole('button')
  await expect(cards).toHaveCount(STARTS.length + 1)
  await cards.first().focus()
  await page.keyboard.press('ArrowRight')
  await page.keyboard.press('ArrowRight')
  await expect(page.getByTestId('home-start-game-menu')).toBeFocused()
  await page.keyboard.press('ArrowLeft')
  await expect(row.getByRole('button', { name: /^Phone screen/ })).toBeFocused()
  await page.keyboard.press('Enter')
  await expect.poll(() => openDocument(page)).toEqual(untouched('Phone screen'))
})

for (const width of [1024, 1280, 1920]) {
  test(`the starts stay on one row at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 768 })
    await page.goto('/?recent-files')
    const cards = page.getByTestId('home-starts-row').getByRole('button')
    await expect(cards).toHaveCount(STARTS.length + 1)
    const tops = await cards.evaluateAll((all) => all.map((el) => el.getBoundingClientRect().top))
    expect(new Set(tops).size).toBe(1)
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth
    )
    expect(overflow).toBeLessThanOrEqual(0)
  })
}

test('the row fades only the side that has more cards', async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 768 })
  await page.goto('/?recent-files')
  const row = page.getByTestId('home-starts-row')
  await expect(row).toHaveAttribute('data-overflow-end', 'true')
  await expect(row).not.toHaveAttribute('data-overflow-start')

  await row.getByRole('button').first().focus()
  for (const { id } of STARTS) {
    await page.keyboard.press('ArrowRight')
    const card = page.getByTestId(`home-start-${id}`)
    await expect(card).toBeFocused()
    await expect(card).toBeInViewport({ ratio: 1 })
  }
  await expect(row).toHaveAttribute('data-overflow-start', 'true')
  await expect(row).not.toHaveAttribute('data-overflow-end')

  await page.setViewportSize({ width: 1920, height: 768 })
  await expect(row).not.toHaveAttribute('data-overflow-start')
  await expect(row).not.toHaveAttribute('data-overflow-end')
})

for (const width of [390, 800, 1280]) {
  test(`a button shows at ${width}px that the row goes on, and leads there and back`, async ({
    page
  }) => {
    await page.setViewportSize({ width, height: 800 })
    await page.goto('/?recent-files')
    const last = page.getByTestId('home-starts-row').getByRole('button').last()
    const more = page.getByTestId('home-starts-more')
    await expect(last).not.toBeInViewport({ ratio: 1 })
    await expect(more).toHaveAccessibleName('Show more to start from')
    await more.focus()
    // Each press goes a part of the row further, so it takes some until the last card shows.
    await expect(async () => {
      if ((await more.getAttribute('aria-label')) === 'Show more to start from')
        await page.keyboard.press('Enter')
      await expect(last).toBeInViewport({ ratio: 1, timeout: 500 })
    }).toPass()
    await expect(more).toHaveAccessibleName('Back to the first ones')
  })
}

test('the sidebar shows the whole name of the storage', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 })
  await page.goto('/?recent-files')
  const name = page.getByText('Storage workspace', { exact: true }).first()
  await expect(name).toBeVisible()
  expect(await name.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0)
})

test('a whiteboard and a deck start from beside the heading', async ({ page }) => {
  for (const [button, kind] of [
    ['home-new-board', 'board'],
    ['home-new-slides', 'slides']
  ]) {
    await page.goto('/?recent-files')
    await page.getByTestId('home-starts').getByTestId(button).click()
    await expect
      .poll(() => page.evaluate(() => window.openPencil?.getStore?.().state.documentKind))
      .toBe(kind)
  }
})

test('a search for files leaves the starts out', async ({ page }) => {
  await page.goto('/?recent-files')
  await expect(page.getByTestId('home-starts')).toBeVisible()
  await page.getByRole('searchbox').fill('shop')
  await expect(page.getByTestId('home-starts')).toHaveCount(0)
  await page.getByRole('searchbox').fill('')
  await expect(page.getByTestId('home-starts')).toBeVisible()
})

test('the command palette opens a start', async ({ page }) => {
  await page.goto('/?recent-files')
  await expect(page.getByTestId('home-starts')).toBeVisible()
  await page.keyboard.press(COMMAND_PALETTE)
  const palette = page.getByRole('dialog', { name: 'Command palette' })
  await palette.getByRole('searchbox').fill('new shop')
  await palette.getByRole('option', { name: /^New shop/ }).click()
  await expect.poll(() => openDocument(page)).toEqual(untouched('Shop'))
})

test('a start that cannot be read says so and opens nothing', async ({ page }) => {
  await page.route('**/starts/shop.fig', (route) => route.fulfill({ status: 404 }))
  await page.goto('/?recent-files')
  await page.getByTestId('home-start-shop').click()
  await expect(page.getByText('Could not open “Shop”: HTTP 404', { exact: true })).toBeVisible()
  await expect(page.getByTestId('recent-files-home')).toBeVisible()
})
