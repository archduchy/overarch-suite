import type { Locator } from '@playwright/test'

import { expect, test } from '#tests/e2e/fixtures'
import { PictureDriver } from '#tests/helpers/picture-mode/driver'

const OUT = process.env.PICTURE_SHOTS ?? 'test-results'
const SIZES = [
  ['wide', { width: 1280, height: 800 }],
  // Both side panels leave the canvas little room here.
  ['panels', { width: 800, height: 700 }],
  ['narrow', { width: 390, height: 780 }]
] as const

/** Waits until a menu has grown to its full size. */
const grown = (menu: Locator) =>
  menu.evaluate((element) =>
    Promise.all(element.getAnimations({ subtree: true }).map(({ finished }) => finished))
  )

for (const theme of ['dark', 'light'] as const) {
  for (const [size, viewport] of SIZES) {
    test(`pictures of picture mode, ${theme} ${size}`, async ({ page }) => {
      const picture = new PictureDriver(page)
      await picture.start()
      await picture.setTheme(theme)
      await picture.openPicture({ width: 240, height: 160 })
      await page.setViewportSize(viewport)
      await expect(picture.layer).toBeVisible()
      const shot = async (name: string) => {
        // Nothing is left lit up, or explained, by a pointer that rests on it.
        await page.mouse.move(viewport.width / 2, viewport.height / 2)
        await expect(page.getByRole('tooltip')).toHaveCount(0)
        await page.screenshot({ path: `${OUT}/${theme}-${size}-${name}.png` })
      }
      await shot('brush')
      await page.getByTestId('picture-mode-more').click()
      const more = page.getByRole('dialog', { name: 'More' })
      await expect(more).toBeVisible()
      await grown(more)
      await shot('more')
      await page.keyboard.press('Escape')
      await expect(more).toHaveCount(0)
      await picture.layer.focus()
      await page.keyboard.press('m')
      await shot('select')
      await page.getByTestId('picture-mode-selection').click()
      const menu = page.getByRole('menu')
      await expect(menu).toBeVisible()
      await grown(menu)
      await shot('selection-menu')
      await page.keyboard.press('Escape')
      await expect(menu).toHaveCount(0)
      await picture.layer.focus()
      await page.keyboard.press('ControlOrMeta+t')
      await expect(page.getByTestId('picture-transform-options')).toBeVisible()
      await shot('transform')
    })
  }
}
