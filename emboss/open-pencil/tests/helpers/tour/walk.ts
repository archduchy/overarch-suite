import type { Locator, Page } from '@playwright/test'

import type { Rect, Vector } from '@open-pencil/scene-graph/primitives'

import type { TOUR_STEPS } from '@/app/tour/steps'

import { expect, test } from '#tests/e2e/fixtures'

export type StepId = (typeof TOUR_STEPS)[number]['id'] | 'end'

const PREFERENCES = 'open-pencil:preferences:v1'

export interface TourPageOptions {
  mode?: 'simple' | 'full'
  theme?: 'light' | 'dark'
  tour?: 'pending' | 'dismissed' | 'done'
}

/** Home as someone sees it who has used Emboss before, with the save window left out. */
export async function openHome(page: Page, options: TourPageOptions = {}): Promise<void> {
  const { mode = 'full', theme = 'dark', tour = 'pending' } = options
  const preferences = { version: 1, onboarding: { aiSetup: 'done', tour }, editor: { mode } }
  await page.context().setStorageState({
    cookies: [],
    origins: [
      {
        origin: test.info().project.use.baseURL ?? '',
        localStorage: [
          { name: PREFERENCES, value: JSON.stringify(preferences) },
          { name: 'open-pencil:theme', value: theme }
        ]
      }
    ]
  })
  await page.addInitScript(() => Object.assign(window, { showSaveFilePicker: undefined }))
  await page.goto('/?recent-files')
  const home = page.getByTestId('recent-files-home')
  await expect(home).toBeVisible({ timeout: 30_000 })
  // The first design of a visit sets up its empty tables and panel sizes, tour or not.
  await page.getByTestId('home-start-phone').click()
  // Those are stored a moment later. A phone has no panels beside the canvas.
  await page.waitForFunction((key) => {
    // oxlint-disable-next-line @open-pencil/runtime/no-direct-storage-access -- Reads what was really stored.
    return innerWidth < 768 || localStorage.getItem(key) !== null
  }, 'reka:layers-layout')
  await page.getByTestId('tabbar-close').click()
  await expect(home).toBeVisible()
}

/** Everything the tour could leave behind: documents, stored settings, and stored copies. */
export async function traces(page: Page) {
  const { origins } = await page.context().storageState()
  // oxlint-disable-next-line @open-pencil/runtime/no-direct-storage-access -- Reads what was really stored.
  const stored = origins.flatMap((origin) => origin.localStorage)
  const settings = JSON.parse(stored.find(({ name }) => name === PREFERENCES)?.value ?? '{}')
  const left = await page.evaluate(async () => {
    const databases = await indexedDB.databases()
    const records: Record<string, number> = {}
    for (const { name } of databases) {
      // The log of the app's own running, which the opening before the tour still writes to.
      if (!name || name === 'open-pencil-diagnostics') continue
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const request = indexedDB.open(name)
        request.onsuccess = () => resolve(request.result)
        request.onerror = () => reject(request.error)
      })
      for (const table of db.objectStoreNames) {
        records[`${name}/${table}`] = await new Promise((resolve, reject) => {
          const request = db.transaction(table).objectStore(table).count()
          request.onsuccess = () => resolve(request.result)
          request.onerror = () => reject(request.error)
        })
      }
      db.close()
    }
    return {
      tabs: [...document.querySelectorAll('[role=tab]')].map((tab) => tab.textContent?.trim()),
      records
    }
  })
  return { ...left, settings, stored: stored.map(({ name }) => name).toSorted() }
}

/** Waits for a step to be in front, with the card and its ring where they belong. */
export async function atStep(page: Page, id: StepId): Promise<void> {
  const card = page.getByTestId('tour-card')
  await expect(card).toHaveAttribute('data-step', id)
  if (id !== 'end') await expect(card).toHaveAttribute('data-target', 'shown')
}

/** Where the card and the ring are; the ring is null while there is nothing to point at. */
export async function cardAndRing(page: Page): Promise<{ card: Rect; ring: Rect | null }> {
  const card = await page.getByTestId('tour-card').boundingBox()
  if (!card) throw new Error('The tour has no card')
  const ring = page.getByTestId('tour-ring')
  return { card, ring: (await ring.count()) > 0 ? await ring.boundingBox() : null }
}

const NOTICE = '[data-slot=banner]'

export function overlapping(a: Rect, b: Rect): boolean {
  return a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height
}

/** Whether nothing lies over an element's edge, though it lets presses through. */
export function isOnTop(element: Locator): Promise<boolean> {
  return element.evaluate((node: HTMLElement) => {
    const { x, y, height } = node.getBoundingClientRect()
    node.style.pointerEvents = 'auto'
    const top = document.elementFromPoint(x + 1, y + height / 2)
    node.style.pointerEvents = ''
    return top === node
  })
}

/** Where the practice screen is in the window. */
export function screenRect(page: Page): Promise<Rect> {
  return page.evaluate(() => {
    const store = window.openPencil?.getStore?.()
    const canvas = document.querySelector('canvas[data-test-id="canvas-element"]')
    const screen = store?.graph.getChildren(store.state.currentPageId)[0]
    if (!store || !canvas || !screen) throw new Error('No practice screen')
    const { x, y } = canvas.getBoundingClientRect()
    const { zoom, panX, panY } = store.state
    return {
      x: x + screen.x * zoom + panX,
      y: y + screen.y * zoom + panY,
      width: screen.width * zoom,
      height: screen.height * zoom
    }
  })
}

/** Fails unless the card is off the whole practice screen, where there is room for that. */
export async function expectOffScreen(page: Page): Promise<void> {
  await expect
    .poll(async () => overlapping((await cardAndRing(page)).card, await screenRect(page)))
    .toBe(false)
}

/**
 * Fails unless the card is whole in the window and off what its step is about, with no notice of
 * the app's over that either.
 */
export async function expectClear(page: Page): Promise<void> {
  const size = page.viewportSize()
  if (!size) throw new Error('No window size')
  await expect
    .poll(async () => {
      const { card, ring } = await cardAndRing(page)
      const inside =
        card.x >= 0 &&
        card.y >= 0 &&
        card.x + card.width <= size.width &&
        card.y + card.height <= size.height
      const apart = ring !== null && !overlapping(card, ring)
      const notice = page.locator(NOTICE).first()
      const over = (await notice.count()) > 0 ? await notice.boundingBox() : null
      const uncovered = ring !== null && (over === null || !overlapping(over, ring))
      return { inside, apart, uncovered }
    })
    .toEqual({ inside: true, apart: true, uncovered: true })
}

/** The middle of what the step is about, where a person would press. */
export async function targetCenter(page: Page): Promise<Vector> {
  const { ring } = await cardAndRing(page)
  if (!ring) throw new Error('The step points at nothing')
  return { x: ring.x + ring.width / 2, y: ring.y + ring.height / 2 }
}

/** A corner of the drawing area with neither the practice screen nor the card on it. */
export function bareCanvas(page: Page): Promise<Vector> {
  return page.evaluate(() => {
    const canvas = document.querySelector('canvas[data-test-id="canvas-element"]')
    if (!canvas) throw new Error('No canvas')
    const { left, right, top, bottom } = canvas.getBoundingClientRect()
    const spot = [left + 40, right - 40]
      .flatMap((x) => [bottom - 40, top + 40].map((y) => ({ x, y })))
      .find(({ x, y }) => document.elementFromPoint(x, y) === canvas)
    if (!spot) throw new Error('Nothing of the canvas is bare')
    return spot
  })
}
