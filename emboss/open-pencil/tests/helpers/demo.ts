import { readFile } from 'node:fs/promises'

import type { Page } from '@playwright/test'

import { repoPath } from '@open-pencil/test-support/paths'

import type * as DemoDocument from '@/app/demo/document'

import { pageModule } from '#tests/helpers/runner/browser/handle'

export async function waitForDemo(page: Page) {
  await page.waitForFunction(() => {
    const store = window.openPencil?.getStore?.()
    return (
      store?.graph.getNode(store.state.currentPageId)?.name === 'Tour' &&
      store.state.preparation === null
    )
  })
}

/** The tour's bytes, as the app ships them. */
export async function readTour(): Promise<number[]> {
  return Array.from(await readFile(repoPath('public/demo.fig')))
}

/**
 * Opens `tour`, the bytes the `tour` fixture read, the way `/demo` opens it.
 * Load the page with `?test`, so the app does not load the tour again itself.
 */
export async function openTour(page: Page, tour: readonly number[]) {
  const documentModule = await pageModule<typeof DemoDocument>(page, '/src/app/demo/document.ts')
  await documentModule.evaluate(async ({ openDemoDocument }, bytes) => {
    const store = window.openPencil?.getStore?.()
    if (!store) throw new Error('OpenPencil store not initialized')
    const opened = await openDemoDocument(store, () => Promise.resolve(Uint8Array.from(bytes)))
    if (!opened) throw new Error('The tour did not open')
  }, tour)
  await waitForDemo(page)
}
