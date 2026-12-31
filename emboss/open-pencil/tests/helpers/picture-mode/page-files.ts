import type { Page } from '@playwright/test'

/**
 * Answers the page's file pickers with files kept inside the browser: saving makes one of the
 * name the app proposes, and opening gives the one saved last. No window of the system opens.
 */
export async function keepFilesInPage(page: Page) {
  await page.addInitScript(() => {
    let last = ''
    const file = async (name: string, create: boolean) => {
      const folder = await navigator.storage.getDirectory()
      last = name
      return folder.getFileHandle(name, { create })
    }
    Object.assign(window, {
      showSaveFilePicker: (options?: { suggestedName?: string }) =>
        file(options?.suggestedName ?? 'Saved.fig', true),
      showOpenFilePicker: async () => [await file(last, false)]
    })
  })
}

/** The names of the files kept so far, in order. */
export const keptFiles = (page: Page) =>
  page.evaluate(async () => {
    const folder = await navigator.storage.getDirectory()
    const names: string[] = []
    for await (const name of folder.keys()) names.push(name)
    return names.sort()
  })

/** What a kept file holds. */
export async function keptFile(page: Page, name: string): Promise<Uint8Array> {
  const bytes = await page.evaluate(async (wanted) => {
    const folder = await navigator.storage.getDirectory()
    const file = await (await folder.getFileHandle(wanted)).getFile()
    return [...new Uint8Array(await file.arrayBuffer())]
  }, name)
  return new Uint8Array(bytes)
}

/** Removes a kept file, so the next one of its name is a new one. */
export const forgetFile = (page: Page, name: string) =>
  page.evaluate(async (wanted) => {
    await (await navigator.storage.getDirectory()).removeEntry(wanted)
  }, name)
