import { once } from 'es-toolkit'

import { errorMessage } from '@open-pencil/std/errors'
import { messageStores } from '@open-pencil/vue/i18n'

import { toast } from '@/app/shell/ui'
import { startFilePath, type Start } from '@/app/starts/list'
import { asOwnDocument } from '@/app/starts/own-document'
import { createDocumentTabWith } from '@/app/tabs'

/** The tab went away, or opening the file already told the person what went wrong. */
class StartNotShownError extends Error {
  constructor() {
    super('The start was not shown')
    this.name = 'StartNotShownError'
  }
}

/** Reads a start that ships with the app, so it opens without a network connection. */
async function readStart(id: Start['id']): Promise<ArrayBuffer> {
  const response = await fetch(startFilePath(id))
  if (!response.ok) throw new Error(`HTTP ${response.status}`)
  return response.arrayBuffer()
}

/**
 * Opens a ready start in a tab of its own as a new document: named after the start, with no file
 * behind it and nothing to undo. It is a copy, so the start itself stays as it is. A failure shows
 * a message and leaves no empty tab. Resolves whether the start opened, which takes until it is
 * drawn, so not while another tab is in front; `onTab` hears of its tab as soon as that is there.
 */
export async function openStart(start: Start, onTab?: () => void): Promise<boolean> {
  const messages = messageStores.starts.get()
  const name = messages[start.name]
  try {
    const bytes = await asOwnDocument(await readStart(start.id))
    await createDocumentTabWith('design', async ({ store }) => {
      onTab?.()
      const blank = store.graph
      await store.openFigFile(new File([bytes], `${name}.fig`))
      if (store.graph === blank) throw new StartNotShownError()
    })
    return true
  } catch (error) {
    if (error instanceof StartNotShownError) return false
    console.error('[Starts] Could not open a start:', error)
    toast.error(messages.openFailed({ name, error: errorMessage(error) }))
    return false
  }
}

/**
 * Opens starts one at a time for the cards on Home, so a double click does not open one twice.
 * Once a start's tab is there the cards work again: the person may come back to Home and want
 * another while the first still loads.
 */
export function startOpener(): (start: Start) => Promise<void> {
  let opening = false
  return async (start) => {
    if (opening) return
    opening = true
    // Only the first time: by the end another start may be opening.
    const release = once(() => {
      opening = false
    })
    try {
      await openStart(start, release)
    } finally {
      release()
    }
  }
}
