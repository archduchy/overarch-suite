import type { BrowserContext, Page } from '@playwright/test'

/**
 * Gives each page a clipboard of its own, so what a test copies never lands on the computer's.
 * It takes what the page writes and reads through `navigator.clipboard`, not the copy keys.
 */
export async function useOwnClipboard(target: BrowserContext | Page): Promise<void> {
  await target.addInitScript(() => {
    let held: ClipboardItem[] = []
    const clipboard = {
      write: async (items: ClipboardItem[]) => {
        held = items
      },
      read: async () => held,
      writeText: async (text: string) => {
        held = [new ClipboardItem({ 'text/plain': new Blob([text], { type: 'text/plain' }) })]
      },
      readText: async () => {
        const item = held.find(({ types }) => types.includes('text/plain'))
        return item ? (await item.getType('text/plain')).text() : ''
      }
    }
    Object.defineProperty(navigator, 'clipboard', { value: clipboard })
  })
}
