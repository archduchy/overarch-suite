import { expect, test, useEditorSetup } from '#tests/e2e/fixtures'

const editor = useEditorSetup()

/** Two frames, the first opening the second as an overlay on a click; returns the second's id. */
function createOverlayLink() {
  return editor.page.evaluate(() => {
    const store = window.openPencil?.getStore?.()
    if (!store) throw new Error('OpenPencil store not initialized')
    const from = store.createShape('FRAME', 0, 0, 300, 400)
    const to = store.createShape('FRAME', 500, 0, 200, 200)
    store.select([from])
    store.addInteraction([from])
    store.updateInteraction([from], 0, (interaction) => ({
      ...interaction,
      actions: [
        {
          type: 'NODE',
          targetId: to,
          navigation: 'OVERLAY',
          transition: { style: 'NONE', duration: 0.3, easing: { easing: 'OUT_CUBIC' } }
        }
      ]
    }))
    return to
  })
}

function overlaySettingsOf(id: string) {
  return editor.page.evaluate(
    (id) => window.openPencil?.getStore?.().graph.getNode(id)?.overlaySettings,
    id
  )
}

test('the overlay fields show what each click sets', async () => {
  await editor.canvas.clearCanvas()
  const overlay = await createOverlayLink()
  await editor.page.keyboard.press('Shift+E')
  await editor.page.getByTestId('interaction-row').getByText('On click').click()
  const details = editor.page.getByTestId('interaction-details')
  const close = details.locator('[data-property="overlay-close-outside"]')
  const background = details.locator('[data-property="overlay-background"]')
  const position = details.locator('[data-property="overlay-position"]')

  await close.click()
  await expect(close).toBeChecked()
  await close.click()
  await expect(close).not.toBeChecked()
  expect((await overlaySettingsOf(overlay))?.closeOnClickOutside).toBe(false)

  await background.click()
  await expect(background).toBeChecked()
  await background.click()
  await expect(background).not.toBeChecked()

  await details.getByText('Close when clicking outside').click()
  await expect(close).toBeChecked()

  await position.click()
  await editor.page.getByRole('option', { name: 'Top left' }).click()
  await expect(position).toContainText('Top left')
})
