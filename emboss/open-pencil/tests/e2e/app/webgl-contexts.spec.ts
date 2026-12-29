import { allowAppBoot, expect, test } from '#tests/e2e/fixtures'

/** Each editor draws on two canvases, so this many tabs pass the 16 contexts Chromium allows. */
const TABS = 10

// A page past the browser's limit on WebGL contexts loses its oldest, which may be the canvas in
// front. Hidden tabs and closed ones kept theirs until their canvas was garbage collected.
test('tabs opened and closed leave the page their WebGL contexts', async ({ page }) => {
  test.setTimeout(120_000)
  const refused: string[] = []
  page.on('console', (message) => {
    if (/too many active webgl contexts/i.test(message.text())) refused.push(message.text())
  })
  await page.goto('/?test')
  const canvas = page.getByTestId('canvas-element').and(page.locator('[data-ready="1"]'))
  await canvas.waitFor()

  const tabs = page.getByTestId('tabbar-tab')
  const before = await tabs.count()
  for (let opened = 1; opened <= TABS; opened++) {
    allowAppBoot()
    await page.keyboard.press('ControlOrMeta+n')
    await expect(tabs).toHaveCount(before + opened)
    await canvas.waitFor()
  }
  for (let closed = 1; closed <= TABS; closed++) {
    allowAppBoot()
    await page.keyboard.press('ControlOrMeta+w')
    await expect(tabs).toHaveCount(before + TABS - closed)
    await canvas.waitFor()
  }
  expect(refused).toEqual([])
})
