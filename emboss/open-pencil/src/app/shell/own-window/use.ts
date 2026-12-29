import { detectPlatform, matchesKeyboardEvent, type HotkeyChord } from '@tanstack/hotkeys'
import { useEventListener } from '@vueuse/core'
import { onScopeDispose, readonly, shallowRef, watch } from 'vue'

import { useMessages } from '@open-pencil/vue/i18n'

import { nameWindowButtons } from './buttons'
import { askWindow, isOwnWindow } from './link'
import { onOwnWindowState, ownWindowState } from './state'

/** Fills the screen and leaves it, as F11 does in every browser. */
export const FULL_SCREEN_SHORTCUT: HotkeyChord = 'F11'

/** The state of Emboss's own window, followed until the scope ends. */
export function useOwnWindowState() {
  const state = shallowRef(ownWindowState())
  onScopeDispose(
    onOwnWindowState((next) => {
      state.value = next
    })
  )
  return readonly(state)
}

/** The app's part of the window: its keys, and its buttons' names in the interface's language. */
export function useOwnWindow(): void {
  if (!isOwnWindow()) return
  const menu = useMessages('menu')
  watch(
    menu,
    ({ minimizeWindow, maximizeWindow, closeWindow }) =>
      nameWindowButtons({ minimize: minimizeWindow, zoom: maximizeWindow, close: closeWindow }),
    { immediate: true }
  )
  const platform = detectPlatform()
  // Wherever the focus is, and before the page's other keys.
  useEventListener(
    window,
    'keydown',
    (event) => {
      if (!matchesKeyboardEvent(event, FULL_SCREEN_SHORTCUT, platform)) return
      event.preventDefault()
      if (!event.repeat) askWindow({ ask: 'full' })
    },
    { capture: true }
  )
}
