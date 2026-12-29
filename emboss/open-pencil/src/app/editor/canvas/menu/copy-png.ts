import type { EditorStore } from '@/app/editor/active-store'
import { notificationMessages } from '@/app/i18n/notifications'
import { toast } from '@/app/shell/ui'

/** Copy/Paste as → Copy as PNG: the layers `ids` as a PNG at twice their size. */
export async function copyLayersAsPNG(store: EditorStore, ids: string[]): Promise<void> {
  if (typeof ClipboardItem === 'undefined') {
    toast.error(notificationMessages.get().pngClipboardUnavailable)
    return
  }
  const data = await store.renderExportImage(ids, 2, 'PNG')
  if (!data) return
  const blob = new Blob([new Uint8Array(data)], { type: 'image/png' })
  await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })])
  toast.info(notificationMessages.get().copiedAs({ format: 'PNG' }))
}
