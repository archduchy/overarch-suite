import type { Locator } from '@playwright/test'

import { expect, test, useEditorSetupWithClear } from '#tests/e2e/fixtures'

const editor = useEditorSetupWithClear('/?test')

/** Which attributes of `dialog` name an element that is not there. */
function danglingReferences(dialog: Locator) {
  return dialog.evaluate((element) =>
    ['aria-labelledby', 'aria-describedby'].filter((attribute) => {
      const id = element.getAttribute(attribute)
      return id !== null && !document.getElementById(id)
    })
  )
}

test('a dialog without a description points at none', async () => {
  await editor.canvas.drawRect(100, 100, 80, 60)
  await editor.canvas.drawRect(260, 100, 80, 60)
  await editor.page.keyboard.press('ControlOrMeta+a')
  await editor.page.keyboard.press('ControlOrMeta+r')
  const dialog = editor.page.getByRole('dialog')
  await expect(dialog).toBeVisible()
  expect(await danglingReferences(dialog)).toEqual([])
})

test('a dialog with a description points at it', async () => {
  await editor.page.keyboard.press('ControlOrMeta+,')
  const dialog = editor.page.getByRole('dialog')
  await expect(dialog).toBeVisible()
  await expect(dialog).toHaveAttribute('aria-describedby', /./)
  expect(await danglingReferences(dialog)).toEqual([])
})
