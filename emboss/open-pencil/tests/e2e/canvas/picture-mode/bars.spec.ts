import type { Page } from '@playwright/test'

import { expect, test } from '#tests/e2e/fixtures'
import { PictureDriver } from '#tests/helpers/picture-mode/driver'

let picture: PictureDriver

test.beforeEach(async ({ page }) => {
  picture = new PictureDriver(page)
  await picture.start()
})

test.afterEach(() => picture.assertNoErrors())

const BARS = ['picture-mode-options', 'picture-mode-tools'] as const

/** What of the bars hangs over the canvas's edge or can only be scrolled to. */
const barFaults = (page: Page) =>
  page.evaluate((ids) => {
    const area = document.querySelector('[data-test-id="picture-mode"]')?.getBoundingClientRect()
    return ids.flatMap((id) => {
      const bar = document.querySelector(`[data-test-id="${id}"]`)
      if (!bar || !area) return [`${id} is missing`]
      const { left, right, top, bottom } = bar.getBoundingClientRect()
      const hidden = [bar, ...bar.querySelectorAll('*')].some((part) => {
        const scrolls = ['auto', 'scroll'].includes(getComputedStyle(part).overflowX)
        return scrolls && part.scrollWidth > part.clientWidth
      })
      const within =
        left >= area.left && right <= area.right && top >= area.top && bottom <= area.bottom
      return [...(within ? [] : [`${id} leaves the canvas`]), ...(hidden ? [`${id} scrolls`] : [])]
    })
  }, BARS)

/** Which controls are too small, lie outside their bar, under something, or on one another. */
const controlFaults = (page: Page) =>
  page.evaluate((ids) => {
    const nameOf = (element: Element) =>
      element.getAttribute('data-test-id') ??
      element.getAttribute('aria-label') ??
      element.textContent.trim()
    const controls = ids.flatMap((id) => {
      const bar = document.querySelector(`[data-test-id="${id}"]`)
      return [...(bar?.querySelectorAll('button, [data-slot="root"]') ?? [])].map((element) => ({
        element,
        name: nameOf(element),
        box: element.getBoundingClientRect(),
        around: bar?.getBoundingClientRect() ?? new DOMRect()
      }))
    })
    const placed = controls.flatMap(({ element, name, box, around }) => {
      // The lower right corner of the second color is free, whichever lies in front.
      const at = document.elementFromPoint(box.right - 5, box.bottom - 5)
      const free = at !== null && (element.contains(at) || at.contains(element))
      const within =
        box.left >= around.left - 0.5 &&
        box.right <= around.right + 0.5 &&
        box.top >= around.top - 0.5 &&
        box.bottom <= around.bottom + 0.5
      return [
        ...(box.width >= 12 && box.height >= 12 ? [] : [`${name} is too small`]),
        ...(within ? [] : [`${name} leaves its bar`]),
        ...(free ? [] : [`${name} lies under ${at ? nameOf(at) : 'nothing'}`])
      ]
    })
    // Only the two color squares lie on each other on purpose.
    const swatch = (name: string) => name.startsWith('picture-color-')
    const meeting = controls.flatMap((a, index) =>
      controls
        .slice(index + 1)
        .filter(
          (b) =>
            !(swatch(a.name) && swatch(b.name)) &&
            // A group of buttons holds its buttons.
            !a.element.contains(b.element) &&
            Math.min(a.box.right, b.box.right) - Math.max(a.box.left, b.box.left) > 0.5 &&
            Math.min(a.box.bottom, b.box.bottom) - Math.max(a.box.top, b.box.top) > 0.5
        )
        .map((b) => `${a.name} meets ${b.name}`)
    )
    return [...placed, ...meeting]
  }, BARS)

/** Which words of a control break, are cut off, leave it, or lie on the word before. */
const wordFaults = (page: Page) =>
  page.evaluate(
    (ids) =>
      ids
        .flatMap((id) => [
          ...document.querySelectorAll(
            `[data-test-id="${id}"] button, [data-test-id="${id}"] [data-slot="root"]`
          )
        ])
        .flatMap((control) => {
          const around = control.getBoundingClientRect()
          const walker = document.createTreeWalker(control, NodeFilter.SHOW_TEXT)
          const words: { text: string; box: DOMRect; lines: number; cut: boolean }[] = []
          while (walker.nextNode()) {
            const { currentNode } = walker
            const text = currentNode.textContent?.trim()
            const parent = currentNode.parentElement
            if (!text || !parent) continue
            const range = document.createRange()
            range.selectNodeContents(currentNode)
            words.push({
              text,
              box: range.getBoundingClientRect(),
              lines: range.getClientRects().length,
              cut: parent.clientWidth > 0 && parent.scrollWidth > parent.clientWidth + 1
            })
          }
          return words.flatMap(({ text, box, lines, cut }, index) => [
            ...(lines > 1 ? [`"${text}" breaks into ${lines} lines`] : []),
            ...(cut ? [`"${text}" is cut off`] : []),
            ...(box.left < around.left || box.right > around.right ? [`"${text}" sticks out`] : []),
            ...(index > 0 && words[index - 1].box.right > box.left + 0.5
              ? [`"${words[index - 1].text}" lies on "${text}"`]
              : [])
          ])
        }),
    BARS
  )

/** Goes through the tools whose options take the most room, and the transform box. */
async function lookAtEveryBar(page: Page) {
  const found: Record<string, string[]> = {}
  const look = async (name: string) => {
    const wrong = [
      ...(await barFaults(page)),
      ...(await controlFaults(page)),
      ...(await wordFaults(page))
    ]
    if (wrong.length > 0) found[name] = wrong
  }
  await picture.layer.focus()
  for (const [key, tool] of [
    ['b', 'brush'],
    ['m', 'rectangle'],
    ['w', 'wand'],
    ['g', 'bucket'],
    ['Shift+g', 'gradient'],
    ['z', 'zoom']
  ]) {
    await page.keyboard.press(key)
    await expect(picture.tool(tool)).toHaveAttribute('aria-pressed', 'true')
    await look(tool)
  }
  await page.keyboard.press('ControlOrMeta+t')
  await expect(page.getByTestId('picture-transform-options')).toBeVisible()
  await look('transform')
  // The widest numbers the fields take.
  const width = page.getByTestId('picture-transform-scaleX')
  await width.click()
  await page.keyboard.press('ControlOrMeta+a')
  await page.keyboard.type('10000')
  await page.keyboard.press('Enter')
  await look('transform, widest number')
  await page.getByTestId('picture-transform-cancel').click()
  expect(found).toEqual({})
}

const canvasWidth = async () => (await picture.layer.boundingBox())?.width ?? 0

test('every option stays in sight in a small window with both panels', async ({ page }) => {
  await picture.openPicture({ width: 200, height: 120 })
  await page.setViewportSize({ width: 800, height: 700 })
  await expect.poll(canvasWidth).toBeLessThan(330)
  await lookAtEveryBar(page)
})

test('and with a larger interface and both panels at their widest', async ({ page }) => {
  await page.getByTestId('app-settings-trigger').click()
  const scale = page.getByRole('combobox', { name: 'Interface size', exact: true })
  await scale.click()
  await page.getByRole('option', { name: '125%', exact: true }).click()
  await page.getByTestId('app-settings-done').click()
  await expect(scale).toBeHidden()
  await picture.openPicture({ width: 200, height: 120 })
  await page.setViewportSize({ width: 800, height: 700 })
  await page.getByTestId('left-splitter-handle').press('End')
  await page.getByTestId('right-splitter-handle').press('Home')
  await expect.poll(canvasWidth).toBeLessThan(250)
  await lookAtEveryBar(page)
})

test('every option and tool stays in sight on a phone, clear of the drawer', async ({ page }) => {
  await picture.openPicture({ width: 200, height: 120 })
  await page.setViewportSize({ width: 375, height: 700 })
  await expect(page.getByTestId('mobile-drawer')).toBeVisible()
  await expect(picture.layer).toBeVisible()
  await lookAtEveryBar(page)
  await page.getByTestId('picture-tool-eraser').click()
  await expect(picture.tool('eraser')).toHaveAttribute('aria-pressed', 'true')
  await page.getByTestId('picture-mode-done').click()
  await expect(picture.layer).toHaveCount(0)
})

test('the list of more options keeps its numbers from stray keys', async ({ page }) => {
  await picture.openPicture({ width: 200, height: 120 })
  await page.getByTestId('picture-mode-more').click()
  const more = page.getByRole('dialog', { name: 'More' })
  await expect(more).toBeVisible()
  await expect(more).toBeFocused()
  const flow = page.getByTestId('picture-option-flow')
  const before = await flow.textContent()
  await page.keyboard.press('3')
  expect(await flow.textContent()).toBe(before)
  // Each name stands in one line.
  const lines = await more.locator('label > span, div > span[aria-hidden]').evaluateAll((names) =>
    names.map((name) => {
      const range = document.createRange()
      range.selectNodeContents(name)
      return [name.textContent, range.getClientRects().length]
    })
  )
  expect(lines.length).toBeGreaterThan(3)
  expect(lines.filter(([, count]) => count !== 1)).toEqual([])
  // Tab goes on to the first number as in any list.
  await page.keyboard.press('Tab')
  await expect(flow.locator('input')).toBeFocused()
})

test('the design panel cannot take the picture away from under a painter', async ({ page }) => {
  await picture.openPicture({ width: 200, height: 120 })
  await expect(page.getByTestId('picture-remove-background')).toBeDisabled()
  await picture.stroke([
    { x: 40, y: 60 },
    { x: 80, y: 60 }
  ])
  // The original is kept, and the panel doesn't take the painting for a removed background.
  await expect(page.getByTestId('picture-removed')).toHaveText('Painted onBring back the original')
  await expect(page.getByTestId('picture-revise')).toHaveCount(0)
  const changing = [
    'picture-bring-back',
    'picture-remove-background',
    'picture-crop',
    'picture-replace'
  ]
  await page.keyboard.press('ControlOrMeta+t')
  await expect(page.getByTestId('picture-transform-options')).toBeVisible()
  for (const id of changing) await expect(page.getByTestId(id)).toBeDisabled()
  await expect(page.getByTestId('picture-note')).toBeVisible()
  // Its button leaves the open picture, and what is lifted in it, as it is.
  await page.getByTestId('picture-edit').click()
  await expect(page.getByTestId('picture-transform-options')).toBeVisible()
  await picture.layer.focus()
  await page.keyboard.press('Escape')
  await page.getByTestId('picture-mode-done').click()
  await expect(picture.layer).toHaveCount(0)
  for (const id of changing) await expect(page.getByTestId(id)).toBeEnabled()
  await expect(page.getByTestId('picture-note')).toHaveCount(0)
})
