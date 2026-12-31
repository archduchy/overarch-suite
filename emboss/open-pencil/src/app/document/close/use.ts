import { getCurrentWindow } from '@tauri-apps/api/window'
import { useEventListener } from '@vueuse/core'
import { onMounted, onScopeDispose } from 'vue'

import { errorMessage } from '@open-pencil/std/errors'

import {
  confirmAppExit,
  finishLastSaves,
  isExitApproved,
  isExitStillApproved,
  pageAsksBeforeLeaving,
  releaseSavedPictures
} from '@/app/document/close/exit'
import { getActiveEditorStoreOrNull } from '@/app/editor/active-store'
import { notificationMessages } from '@/app/i18n/notifications'
import { createWindowCloser } from '@/app/shell/own-window/close'
import { askWindow, isOwnWindow } from '@/app/shell/own-window/link'
import { onWindowClose } from '@/app/shell/own-window/messages'
import { toast } from '@/app/shell/ui'
import { IS_TAURI } from '@/constants'

function reportFailure(error: unknown): void {
  toast.error(notificationMessages.get().operationFailed({ error: errorMessage(error) }))
}

/** Asks about unsaved work, over the editor: a deck or prototype playing would keep the keys. */
function confirmWindowClose(): Promise<boolean> {
  const store = getActiveEditorStoreOrNull()
  if (store?.state.presentation) store.stopPresenting()
  if (store?.state.prototype) store.stopPrototype()
  return confirmAppExit()
}

export function useDocumentCloseProtection() {
  let closing = false
  let disposed = false
  const cleanup: Array<() => void> = []

  useEventListener(window, 'beforeunload', (event) => {
    if (!pageAsksBeforeLeaving()) return
    event.preventDefault()
    event.returnValue = ''
  })

  async function requestClose(close: () => Promise<void>) {
    if (closing) return
    closing = true
    try {
      if (!(await confirmAppExit())) return
      await close()
    } catch (error) {
      reportFailure(error)
    } finally {
      closing = false
    }
  }

  if (isOwnWindow()) {
    const close = createWindowCloser({
      asks: pageAsksBeforeLeaving,
      confirm: confirmWindowClose,
      holds: isExitStillApproved,
      release: () => releaseSavedPictures(),
      settle: finishLastSaves,
      failed: reportFailure,
      tell: askWindow
    })
    cleanup.push(onWindowClose(() => void close()))
  }

  function registerCleanup(unsubscribe: () => void) {
    if (disposed) unsubscribe()
    else cleanup.push(unsubscribe)
  }

  onMounted(async () => {
    if (!IS_TAURI) return
    if (disposed) return
    const window = getCurrentWindow()
    await window
      .onCloseRequested((event) => {
        // Always intercept: Tauri destroys the window implicitly when a handler returns
        // without preventing, which would bypass the prompt after approval.
        event.preventDefault()
        if (isExitApproved()) return
        void requestClose(() => window.destroy())
      })
      .then(registerCleanup)
  })

  onScopeDispose(() => {
    disposed = true
    for (const unsubscribe of cleanup) unsubscribe()
  })
}
