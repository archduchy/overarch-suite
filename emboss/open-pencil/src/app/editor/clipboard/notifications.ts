import type { ClipboardImageResolution, Editor, MediaFileError } from '@open-pencil/core'
import { messageStores } from '@open-pencil/vue/i18n'

import { toast } from '@/app/shell/ui'

export function notifyClipboardImageResolution({
  total,
  missing,
  fetchAttempted
}: ClipboardImageResolution) {
  const messages = messageStores.files.get()
  if (!fetchAttempted) {
    toast.warning(
      total === 1
        ? messages.clipboardImageUnavailableWeb
        : messages.clipboardImagesUnavailableWeb({ count: total })
    )
    return
  }

  toast.error(
    missing === 1
      ? messages.clipboardImageFetchFailed
      : messages.clipboardImagesFetchFailed({ count: missing })
  )
}

/** Says why a video or GIF could not be added. */
export function notifyRejectedMedia(problems: readonly MediaFileError[]) {
  const messages = messageStores.files.get()
  for (const { fileName, problem, maxBytes } of problems) {
    toast.error(
      problem === 'too-large'
        ? messages.mediaFileTooLarge({ name: fileName, size: maxBytes / 1024 / 1024 })
        : messages.mediaFileUnreadable({ name: fileName })
    )
  }
}

export function bindClipboardNotifications(editor: Editor) {
  editor.onEditorEvent('files:rejected', notifyRejectedMedia)
  return editor.onEditorEvent('clipboard:images-missing', notifyClipboardImageResolution)
}
