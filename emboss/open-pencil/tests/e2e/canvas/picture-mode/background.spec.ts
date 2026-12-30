import type { Page } from '@playwright/test'

import { expect, test } from '#tests/e2e/fixtures'
import { PictureDriver } from '#tests/helpers/picture-mode/driver'

const SIZE = { width: 120, height: 80 }
const WHITE = [255, 255, 255, 255]
const dots = Array.from({ length: 400 }, (_, index) => ({
  x: 80 + (index % 20),
  y: 30 + Math.floor(index / 20),
  color: '#0000ff'
}))

let picture: PictureDriver
test.beforeEach(async ({ page }) => {
  picture = new PictureDriver(page)
  await picture.start()
})

test.afterEach(() => picture.assertNoErrors())

/** Every pixel of the stored picture that layer `id` shows. */
function stored(page: Page, id: string): Promise<number[][]> {
  return page.evaluate(async (nodeId) => {
    const graph = window.openPencil?.getStore?.().graph
    const bytes = graph?.images.get(graph.getNode(nodeId)?.fills[0].imageHash ?? '')
    if (!bytes) throw new Error('No picture')
    const bitmap = await createImageBitmap(new Blob([bytes.slice()]))
    const context = new OffscreenCanvas(bitmap.width, bitmap.height).getContext('2d')
    if (!context) throw new Error('No canvas')
    context.drawImage(bitmap, 0, 0)
    const { data } = context.getImageData(0, 0, bitmap.width, bitmap.height)
    return Array.from({ length: data.length / 4 }, (_, at) =>
      Array.from(data.slice(at * 4, at * 4 + 4))
    )
  }, id)
}

const isWhite = (pixel: number[]) => pixel.every((value, index) => value === WHITE[index])
const undo = (page: Page) => page.evaluate(() => window.openPencil?.getStore?.().undoAction())

async function paintLine(page: Page) {
  await page.keyboard.press('Shift+b')
  await picture.stroke([
    { x: 20, y: 60 },
    { x: 50, y: 60 }
  ])
  await page.getByTestId('picture-mode-done').click()
  await expect(picture.layer).toHaveCount(0)
}

test('a painted picture loses its background and keeps the painting', async ({ page }) => {
  const id = await picture.openPicture({ ...SIZE, dots })
  await paintLine(page)
  const painted = await stored(page, id)
  const kept = painted.filter((pixel) => !isWhite(pixel)).length
  // The blue square, and a line from 20 to 50.
  expect(kept).toBe(431)

  const label = page.getByTestId('picture-removed')
  await expect(label).toContainText('Painted on')
  await page.getByTestId('picture-remove-background').click()
  await expect(label).toContainText('Background removed')
  const expected = painted.map((pixel) => (isWhite(pixel) ? [0, 0, 0, 0] : pixel))
  expect(await stored(page, id)).toEqual(expected)

  await undo(page)
  await expect(label).toContainText('Painted on')
  expect(await stored(page, id)).toEqual(painted)
  await page.getByTestId('picture-bring-back').click()
  await expect(label).toHaveCount(0)
  expect((await stored(page, id)).filter((pixel) => !isWhite(pixel))).toHaveLength(400)
})

test('the search removes it too, and "Change it" starts from the painting', async ({ page }) => {
  const id = await picture.openPicture({ ...SIZE, dots })
  await paintLine(page)
  const painted = await stored(page, id)
  await page.keyboard.press('ControlOrMeta+k')
  await page.getByRole('searchbox', { name: 'Search commands' }).fill('remove plain background')
  await expect(page.getByRole('option', { name: 'Remove plain background' }).first()).toBeVisible()
  await page.keyboard.press('Enter')
  await expect(page.getByTestId('picture-removed')).toContainText('Background removed')
  const expected = painted.map((pixel) => (isWhite(pixel) ? [0, 0, 0, 0] : pixel))
  expect(await stored(page, id)).toEqual(expected)

  await page.getByTestId('picture-revise').click()
  const apply = page.getByTestId('picture-removal-apply')
  await expect(apply).toBeEnabled()
  await apply.click()
  await expect(page.getByTestId('picture-removal-dialog')).toBeHidden()
  expect(await stored(page, id)).toEqual(expected)
})

test('several pictures: a painted one is counted with those whose background can go', async ({
  page
}) => {
  const plain = await picture.addPicture({ ...SIZE, dots })
  const painted = await picture.openPicture({ ...SIZE, dots })
  await paintLine(page)
  const before = await stored(page, painted)
  await page.evaluate((ids) => window.openPencil?.getStore?.().select(ids), [plain, painted])
  await page.getByRole('button', { name: 'Remove plain backgrounds (2)' }).click()
  await expect(page.getByTestId('picture-bring-back')).toContainText('(2)')
  const expected = before.map((pixel) => (isWhite(pixel) ? [0, 0, 0, 0] : pixel))
  expect(await stored(page, painted)).toEqual(expected)
  expect((await stored(page, plain)).filter(([, , , alpha]) => alpha > 0)).toHaveLength(400)
})
