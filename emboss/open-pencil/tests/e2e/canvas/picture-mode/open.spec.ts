import { expect, test } from '#tests/e2e/fixtures'
import { PictureDriver, PLACE } from '#tests/helpers/picture-mode/driver'

let picture: PictureDriver

test.beforeEach(async ({ page }) => {
  picture = new PictureDriver(page)
})

test.afterEach(() => picture.assertNoErrors())

const undoName = () => picture.history().then(({ undo }) => undo)

test('a double click opens a picture, and Escape goes back to the design', async ({ page }) => {
  await picture.start()
  await picture.addPicture({ width: 200, height: 120 })
  const toolbar = page.getByTestId('toolbar')
  await expect(toolbar).toBeVisible()
  const { x, y } = await picture.screenPositionOf({ x: PLACE.x + 100, y: PLACE.y + 60 })
  await page.mouse.dblclick(x, y)
  await expect(picture.layer).toBeVisible()
  await expect(page.getByTestId('picture-mode-tools')).toBeVisible()
  await expect(toolbar).toHaveCount(0)
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('picture-mode')).toHaveCount(0)
  await expect(page.getByTestId('picture-mode-tools')).toHaveCount(0)
  await expect(toolbar).toBeVisible()
  // Looking leaves nothing to undo.
  expect(await undoName()).toBeNull()
})

test('the button opens it and Done closes it, with what was painted kept', async ({ page }) => {
  await picture.start()
  await picture.openPicture({ width: 200, height: 120 })
  await picture.stroke([
    { x: 50, y: 60 },
    { x: 150, y: 60 }
  ])
  await page.getByTestId('picture-mode-done').click()
  await expect(picture.layer).toHaveCount(0)
  expect(await undoName()).toBe('Paint')
  await page.getByTestId('picture-edit').click()
  await expect(picture.layer).toBeVisible()
  expect(await picture.pixel(100, 60)).toEqual([0, 0, 0, 255])
  expect(await picture.pixel(100, 100)).toEqual([255, 255, 255, 255])
})

test('nothing of picture mode listens to the pointer before and after', async ({ page }) => {
  await page.addInitScript(() => {
    const known = new WeakMap<EventTarget, Set<unknown>>()
    const targets: WeakRef<EventTarget>[] = []
    const { addEventListener, removeEventListener } = EventTarget.prototype
    EventTarget.prototype.addEventListener = function (type, listener, options) {
      if (type === 'pointermove') {
        const own = known.get(this) ?? new Set()
        if (!known.has(this)) targets.push(new WeakRef(this))
        known.set(this, own.add(listener))
      }
      addEventListener.call(this, type, listener, options)
    }
    EventTarget.prototype.removeEventListener = function (type, listener, options) {
      if (type === 'pointermove') known.get(this)?.delete(listener)
      removeEventListener.call(this, type, listener, options)
    }
    // An element that left the page hears nothing more and takes its listeners along, so those
    // are counted apart: `kept` are elements that are gone from the page but not from memory.
    Object.assign(window, {
      pointerListeners: () => {
        const counts = { heard: 0, kept: 0 }
        for (const reference of targets) {
          const target = reference.deref()
          const count = target ? (known.get(target)?.size ?? 0) : 0
          counts[target instanceof Node && !target.isConnected ? 'kept' : 'heard'] += count
        }
        return counts
      }
    })
  })
  const memory = await page.context().newCDPSession(page)
  const listeners = async (): Promise<{ heard: number; kept: number }> => {
    await memory.send('HeapProfiler.collectGarbage')
    return page.evaluate(() => {
      const count: unknown = Reflect.get(window, 'pointerListeners')
      if (typeof count !== 'function') throw new Error('Nothing counts the listeners')
      return count()
    })
  }
  await picture.start()
  await picture.addPicture({ width: 200, height: 120 })
  await expect(page.getByTestId('picture-edit')).toBeVisible()
  await expect(page.getByTestId('picture-mode')).toHaveCount(0)
  const counts = { open: [] as number[], closed: [] as number[], kept: [] as number[] }
  for (let opening = 0; opening < 14; opening++) {
    await page.getByTestId('picture-edit').click()
    await expect(picture.layer).toBeVisible()
    counts.open.push((await listeners()).heard)
    await page.getByTestId('picture-mode-done').click()
    await expect(picture.layer).toHaveCount(0)
    const { heard, kept } = await listeners()
    counts.closed.push(heard)
    counts.kept.push(kept)
  }
  // However often it is opened, it listens as often as the first time, and closing ends that.
  expect(counts.open).toEqual(counts.open.map(() => counts.open[0]))
  expect(counts.closed).toEqual(counts.closed.map(() => counts.closed[0]))
  expect(counts.closed[0]).toBeLessThan(counts.open[0])
  // And what is gone from the page doesn't pile up in memory. The browser lets the design
  // toolbars of the first few openings go together, so only the last of many openings tells.
  expect(counts.kept.at(-1)).toBeLessThanOrEqual(counts.kept[1])
})

test('commands add an empty picture and turn layers into one', async ({ page }) => {
  await picture.start()
  const run = async (name: string) => {
    await page.keyboard.press('ControlOrMeta+k')
    await page.getByRole('searchbox', { name: 'Search commands' }).fill(name)
    await page.getByRole('option', { name }).first().click()
  }
  await run('New Empty Picture')
  await page.getByTestId('picture-new-width').click()
  await page.keyboard.press('ControlOrMeta+a')
  await page.keyboard.type('64')
  await page.keyboard.press('Tab')
  await page.keyboard.press('ControlOrMeta+a')
  await page.keyboard.type('48')
  // Back and forth, and on to the buttons, where Enter makes the picture.
  await page.keyboard.press('Shift+Tab')
  await expect(page.getByTestId('picture-new-width').locator('input')).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(page.getByTestId('picture-new-height').locator('input')).toBeFocused()
  await page.keyboard.press('Tab')
  await page.keyboard.press('Tab')
  await expect(page.getByTestId('picture-new-create')).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(picture.layer).toBeVisible()
  const size = await page.evaluate(() => {
    const session = window.openPencil?.getStore?.()?.pictures.session
    return session && [session.width, session.height]
  })
  expect(size).toEqual([64, 48])
  expect(await picture.pixel(10, 10)).toEqual([0, 0, 0, 0])
  await page.getByTestId('picture-mode-done').click()
  await expect(picture.layer).toHaveCount(0)

  await page.evaluate(() => {
    const store = window.openPencil?.getStore?.()
    if (!store) throw new Error('Editor unavailable')
    store.select([
      store.createShape('RECTANGLE', 40, 40, 60, 40),
      store.createShape('ELLIPSE', 120, 40, 40, 40)
    ])
  })
  await run('Turn into a Picture')
  await expect
    .poll(() =>
      page.evaluate(() => {
        const store = window.openPencil?.getStore?.()
        const [node] = store?.getSelectedNodes() ?? []
        return node?.fills[0]?.type
      })
    )
    .toBe('IMAGE')
})

test('a layer that cannot be opened says why', async ({ page }) => {
  await picture.start()
  await page.evaluate(() => {
    const store = window.openPencil?.getStore?.()
    if (!store) throw new Error('Editor unavailable')
    store.select([store.createShape('RECTANGLE', 300, 300, 80, 60)])
  })
  await page.keyboard.press('ControlOrMeta+k')
  await page.getByRole('searchbox', { name: 'Search commands' }).fill('Edit Picture')
  await page.getByRole('option', { name: 'Edit Picture' }).first().click()
  await expect(page.locator('[data-slot="toast"]').first()).toBeVisible()
  await expect(picture.layer).toHaveCount(0)
})

test('a narrow window keeps the tools and Done in reach', async ({ page }) => {
  await picture.start()
  await picture.openPicture({ width: 200, height: 120 })
  await page.setViewportSize({ width: 390, height: 780 })
  await expect(picture.layer).toBeVisible()
  for (const id of ['picture-mode-done', 'picture-mode-tools']) {
    await expect
      .poll(async () => {
        const box = await page.getByTestId(id).boundingBox()
        return box !== null && box.x >= 0 && box.x + box.width <= 390 && box.y + box.height <= 780
      })
      .toBe(true)
  }
  await page.getByTestId('picture-mode-done').click()
  await expect(picture.layer).toHaveCount(0)
})
