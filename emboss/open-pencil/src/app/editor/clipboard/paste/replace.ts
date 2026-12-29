import type { EditorStore } from '@/app/editor/active-store'
import { pasteClipboardHTML } from '@/app/editor/clipboard/paste/content'
import { readClipboardHTML } from '@/app/editor/clipboard/read'
import { notificationMessages } from '@/app/i18n/notifications'
import { toast } from '@/app/shell/ui'

export function pasteClipboardToReplace(store: EditorStore) {
  return pasteAtSelection(store, { replaceSelection: true })
}

export function pasteClipboardOverSelection(store: EditorStore) {
  return pasteAtSelection(store, { overSelection: true })
}

async function pasteAtSelection(
  store: EditorStore,
  options: { replaceSelection?: boolean; overSelection?: boolean }
) {
  try {
    const html = await readClipboardHTML()
    if (!html) {
      toast.error(notificationMessages.get().clipboardMissingDesignData)
      return
    }
    await pasteClipboardHTML(store, html, undefined, options)
  } catch (error) {
    console.warn('Paste at selection failed', error)
    toast.error(notificationMessages.get().clipboardAccessBlocked)
  }
}
