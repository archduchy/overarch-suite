import { useEventListener } from '@vueuse/core'
import { isEqual, pick } from 'es-toolkit'
import { computed, type MaybeRefOrGetter } from 'vue'

import type { ViewportTransform } from '@open-pencil/core/geometry'

import { useActiveEditorStoreRef, type EditorStore } from '@/app/editor/active-store'

import { follow, followedLabel, personMovedView, presenceOf } from './registry'

/**
 * Who the active document's view follows, for a canvas pane's frame and banner. Your own
 * input on the canvas — a click, scrolling or zooming — stops following, and so does Escape
 * (`stop-following` in the app's keyboard). A surface showing several documents at once passes the one it shows.
 */
export function useFollowView(area: MaybeRefOrGetter<HTMLElement | null>, store?: EditorStore) {
  // Presence belongs to the store object itself, not the forwarding proxy components get.
  const activeStoreRef = useActiveEditorStoreRef()
  const storeRef = computed(() => store ?? activeStoreRef.value)
  const label = computed(() => (storeRef.value ? followedLabel(storeRef.value) : null))

  const stop = () => {
    const store = storeRef.value
    if (store && presenceOf(store).following.value) follow(store, null)
  }

  useEventListener(area, 'wheel', stop, { capture: true, passive: true })

  // A drag of the canvas moves the view without a `viewport:changed` event, so it is told from a
  // click by where the view was when the press began.
  let pressed: { store: EditorStore; view: ViewportTransform } | null = null
  const viewOf = ({ state }: EditorStore) => pick(state, ['panX', 'panY', 'zoom'])
  useEventListener(
    area,
    'pointerdown',
    () => {
      stop()
      const store = storeRef.value
      pressed = store ? { store, view: viewOf(store) } : null
    },
    { capture: true, passive: true }
  )
  useEventListener(
    ['pointermove', 'pointerup', 'pointercancel'],
    (event) => {
      if (!pressed) return
      const { store, view } = pressed
      const moved = !isEqual(viewOf(store), view)
      if (moved) personMovedView(store)
      if (moved || event.type !== 'pointermove') pressed = null
    },
    { passive: true }
  )

  return { label, stop }
}
