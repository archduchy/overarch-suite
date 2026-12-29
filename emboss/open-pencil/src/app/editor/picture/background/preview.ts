import { useDebounceFn } from '@vueuse/core'
import { computed, onScopeDispose, reactive, shallowRef, watch } from 'vue'

import { DEFAULT_REMOVAL, type RemovalOptions } from '@open-pencil/core/images'
import { messageStores } from '@open-pencil/vue/i18n'

import type { EditorStore } from '@/app/editor/active-store'

import { pictureState, type RemovalPreview } from '../state'
import { openBackgroundRemover, type BackgroundRemover } from './client'
import type { BackgroundOutcome } from './protocol'

/** A slider is tried once it rests this long. */
const REST_MS = 200

/**
 * The removal the preview dialog shows, tried again whenever its settings change. Nothing in the
 * document changes here, nor is a try kept: only what the person applies is stored.
 */
export function useRemovalPreview(store: EditorStore) {
  const state = pictureState(store)
  /** Kept while the dialog closes, so it does not empty in front of the person. */
  const shown = shallowRef<RemovalPreview | null>(null)
  const options = reactive<RemovalOptions>({ ...DEFAULT_REMOVAL })
  const outcome = shallowRef<BackgroundOutcome | null>(null)
  const error = shallowRef<string | null>(null)
  const working = shallowRef(false)
  /** The settings the outcome on show was made with. */
  const tried = shallowRef<RemovalOptions | null>(null)
  let remover: BackgroundRemover | null = null

  const current = computed(
    () =>
      tried.value !== null &&
      tried.value.strength === options.strength &&
      tried.value.holes === options.holes
  )

  function stop() {
    remover?.close()
    remover = null
    working.value = false
  }

  function start(preview: RemovalPreview) {
    shown.value = preview
    Object.assign(options, preview.options)
    outcome.value = preview.tried?.outcome ?? null
    tried.value = preview.tried ? { ...preview.options } : null
    error.value = null
    const bytes = store.graph.images.get(preview.source)
    remover = preview.tried?.remover ?? (bytes ? openBackgroundRemover(bytes) : null)
    if (!preview.tried) void tryAgain()
  }

  /** Tries the settings as they are now; one that changed meanwhile is tried right after. */
  async function tryAgain() {
    const mine = remover
    if (!mine || working.value) return
    working.value = true
    error.value = null
    try {
      while (!current.value) {
        const next = { ...options }
        const result = await mine.remove(next)
        if (mine !== remover) return
        outcome.value = result
        tried.value = next
      }
    } catch (cause) {
      if (mine !== remover) return
      console.error(cause)
      error.value = messageStores.picture.get().removalFailed
    }
    working.value = false
  }

  const tryRested = useDebounceFn(tryAgain, REST_MS)
  watch(options, () => {
    if (!current.value) void tryRested()
  })
  watch(
    () => state.preview,
    (preview) => {
      stop()
      if (preview) start(preview)
    },
    { immediate: true }
  )
  onScopeDispose(() => {
    stop()
    // A preview whose editor is dropped while its tab is in the back opens again with the tab, on
    // a worker of its own.
    if (state.preview) state.preview = { ...state.preview, tried: null }
  })

  return { shown, options, outcome, error, working, current }
}
