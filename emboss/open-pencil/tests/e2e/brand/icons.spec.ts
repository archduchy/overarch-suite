import type * as ThemeModule from '@/app/shell/theme'

import { expect, test } from '#tests/e2e/fixtures'
import { CanvasHelper } from '#tests/helpers/canvas'
import { pageModule } from '#tests/helpers/runner/browser/handle'

test('the editor keeps its 24px logo tile in both app themes', async ({ page }) => {
  await page.goto('/?test')
  await new CanvasHelper(page).waitForInit()
  const logo = page.getByTestId('app-logo')
  await expect(logo).toHaveAttribute('alt', 'Emboss')
  for (const appearance of ['light', 'dark'] as const) {
    const themeModule = await pageModule<typeof ThemeModule>(page, '/src/app/shell/theme.ts')
    await themeModule.evaluate(async (module, appearance) => {
      module.useAppTheme().setTheme(appearance)
    }, appearance)
    await expect(logo).toHaveAttribute('src', '/brand/app-icon.svg')
    await expect(logo).toHaveCSS('width', '24px')
    await expect(logo).toHaveCSS('height', '24px')
  }
})

// Read from the picture instead of a screenshot, so a new logo needs no new baseline.
for (const path of ['/brand/app-icon.svg', '/brand/favicon.svg']) {
  test(`${path} draws the mark on its background, edge to edge`, async ({ page, request }) => {
    const tile = await (await request.get('/brand/app-icon.svg')).text()
    const background = /<rect[^>]*fill="#([\da-f]{6})"/i.exec(tile)?.[1] ?? ''
    await page.goto('/?test')
    const { corner, edges, colors } = await page.evaluate(async (src) => {
      const image = new Image()
      image.src = src
      await image.decode()
      const size = 128
      const canvas = new OffscreenCanvas(size, size)
      const context = canvas.getContext('2d')
      if (!context) throw new Error('No 2D context')
      context.drawImage(image, 0, 0, size, size)
      const pixel = (x: number, y: number) => [...context.getImageData(x, y, 1, 1).data].join(',')
      const colors = new Set<string>()
      for (let at = 0; at < size; at++) colors.add(pixel(at, size / 2)).add(pixel(size / 2, at))
      return {
        corner: pixel(0, 0),
        edges: [
          pixel(size / 2, 1),
          pixel(1, size / 2),
          pixel(size - 2, size / 2),
          pixel(size / 2, size - 2)
        ],
        colors: colors.size
      }
    }, path)
    const [red, green, blue] = Buffer.from(background, 'hex')
    expect(corner).toBe('0,0,0,0')
    expect(edges).toEqual(Array.from({ length: 4 }, () => `${red},${green},${blue},255`))
    expect(colors).toBeGreaterThan(1)
  })
}

test('browser icon declarations resolve without a duplicate manifest', async ({
  page,
  request
}) => {
  await page.goto('/?test')
  const icons = page.locator('link[rel="icon"], link[rel="apple-touch-icon"]')
  const paths = await icons.evaluateAll((links) => links.map((link) => link.getAttribute('href')))
  expect(paths).toEqual(
    expect.arrayContaining(['/favicon.ico', '/brand/favicon.svg', '/apple-touch-icon.png'])
  )
  for (const path of paths) {
    expect(path).toBeTruthy()
    if (!path) continue
    const response = await request.get(path)
    expect(response.ok()).toBe(true)
    expect(response.headers()['content-type']).not.toContain('text/html')
  }
  // The dev server deliberately disables PWA registration; production injects one manifest.
  expect(await page.locator('link[rel="manifest"]').count()).toBeLessThanOrEqual(1)
})
