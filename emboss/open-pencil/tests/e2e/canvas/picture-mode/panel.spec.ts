import { expect, test } from '#tests/e2e/fixtures'
import { readScenePixels } from '#tests/helpers/canvas/pixels'
import { openAppMenu } from '#tests/helpers/menu'
import { PictureDriver } from '#tests/helpers/picture-mode/driver'
import { keepFilesInPage, keptFiles } from '#tests/helpers/picture-mode/page-files'
import { selectPicture } from '#tests/helpers/picture/canvas'

let picture: PictureDriver

test.beforeEach(async ({ page }) => {
  picture = new PictureDriver(page)
  await keepFilesInPage(page)
  await picture.start()
})

test.afterEach(() => picture.assertNoErrors())

const button = (name: string) => picture.page.getByTestId(`picture-${name}`)

/** What the design shows at a place of the page, in sRGB. */
const shownAt = async (x: number, y: number) => (await readScenePixels(picture.page, [{ x, y }]))[0]

/** Removes the plain background of a disc on white, which leaves a mask. */
async function removeBackground() {
  const id = await selectPicture(picture.page, 'plain')
  await button('remove-background').click()
  await expect(button('removed')).toContainText('Background removed')
  return id
}

test('a removed background is a mask: painted white on it, a part is there again', async ({
  page
}) => {
  await removeBackground()
  const corner = { x: 40, y: 40 }
  await button('edit-mask').click()
  await expect(picture.layer).toBeVisible()
  await expect(button('part').getByRole('button', { name: 'Mask', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true'
  )
  const mask = () =>
    page.evaluate(({ x, y }) => {
      const session = window.openPencil?.getStore?.()?.pictures.session
      return session?.recipes.mask?.at(x, y) ?? null
    }, corner)
  expect(await mask()).toBe(0)
  await page.keyboard.press('b')
  await picture.setOption('size', 30)
  await picture.setOption('hardness', 100)
  await page.keyboard.press('d')
  await page.keyboard.press('x')
  await picture.tap(corner)
  await expect.poll(mask).toBe(255)
  await button('mode-done').click()
  await expect(picture.layer).toHaveCount(0)
  // The layer lies at 100, 100.
  await expect.poll(() => shownAt(140, 140)).toEqual([255, 255, 255, 255])
  await expect.poll(() => shownAt(110, 280)).not.toEqual([255, 255, 255, 255])
})

test('the panel starts cutting out, and Escape leaves the picture as it was', async ({ page }) => {
  await selectPicture(page, 'two colors')
  await button('cut-out').click()
  await expect(button('lines-options')).toBeVisible()
  await expect(button('lines-hint')).toHaveText('Click a line where everything belongs to it.')
  await page.keyboard.press('Escape')
  await expect(button('lines-options')).toHaveCount(0)
  await button('mode-done').click()
  await expect(picture.layer).toHaveCount(0)
  expect((await picture.history()).undo).toBeNull()
})

test('forgetting the original asks first, and can be undone', async ({ page }) => {
  await removeBackground()
  await button('forget-original').click()
  const question = page.getByRole('alertdialog')
  await expect(question).toContainText('Forget the original?')
  await question.getByRole('button', { name: 'Cancel', exact: true }).click()
  await expect(button('edit-mask')).toBeVisible()
  await button('forget-original').click()
  await question.getByRole('button', { name: 'Forget', exact: true }).click()
  await expect(button('edit-mask')).toHaveCount(0)
  await expect(button('forget-original')).toHaveCount(0)
  await page.evaluate(() => window.openPencil?.getStore?.().undoAction())
  await expect(button('edit-mask')).toBeVisible()
})

test('a clean copy says what it goes without, and is a file of its own', async ({ page }) => {
  await removeBackground()
  const menu = await openAppMenu(page, 'File')
  await menu.getByRole('menuitem', { name: 'Save a clean copy…' }).click()
  const dialog = page.getByTestId('clean-copy-dialog')
  await expect(page.getByTestId('clean-copy-goes')).toContainText('The mask and other changeable')
  await expect(page.getByTestId('clean-copy-stays')).toContainText('Comments')
  await dialog.getByRole('button', { name: 'Choose a file…' }).click()
  await expect(dialog).toBeHidden()
  await expect(page.getByText('Saved “Untitled (clean copy).fig”.', { exact: true })).toBeVisible()
  expect((await keptFiles(page)).filter((name) => name.includes('clean copy'))).toHaveLength(1)
  // This document keeps its mask, and is as unsaved as before.
  await expect(button('edit-mask')).toBeVisible()
  expect(await page.evaluate(() => window.openPencil?.getStore?.().hasUnsavedChanges())).toBe(true)
})

test('before hosting, the Share panel says that earlier pictures go along', async ({ page }) => {
  await selectPicture(page, 'plain')
  await page.getByTestId('collab-share-button').click()
  await expect(page.getByTestId('host-board')).toBeVisible()
  await expect(page.getByTestId('host-board-earlier')).toHaveCount(0)
  await page.keyboard.press('Escape')
  await removeBackground()
  await page.getByTestId('collab-share-button').click()
  await expect(page.getByTestId('host-board-earlier')).toContainText('1 layer has earlier pictures')
  await page.getByTestId('host-board-clean-copy').click()
  await expect(page.getByTestId('clean-copy-dialog')).toBeVisible()
})

test('Tab goes from one number of the Crop dialog to the next', async ({ page }) => {
  await selectPicture(page, 'plain')
  await button('crop').click()
  const field = (name: string) => button(`crop-field-${name}`)
  const focused = (name: string) =>
    field(name).evaluate((element) => element.contains(document.activeElement))
  await field('width').click()
  await page.keyboard.press('ControlOrMeta+a')
  await page.keyboard.type('60')
  await page.keyboard.press('Tab')
  await expect.poll(() => focused('height')).toBe(true)
  await expect(field('width')).toHaveAttribute('aria-valuenow', '60')
  await page.keyboard.press('Shift+Tab')
  await expect.poll(() => focused('width')).toBe(true)
})
