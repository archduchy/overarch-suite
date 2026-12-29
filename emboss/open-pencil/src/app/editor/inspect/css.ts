import { useDebounceFn } from '@vueuse/core'
import { onScopeDispose, ref, watch, type Ref } from 'vue'

import { generatedCodeAsync, stylesheetOf } from '@/app/code/generated'
import type { EditorStore } from '@/app/editor/active-store'

/** How long edits to the design wait before its CSS is generated again. */
const REGENERATE_AFTER = 200

/** The CSS of the inspected layer and what is in it, as the Code tab writes it. */
export function useInspectedCSS(store: EditorStore, nodeId: Ref<string | null>) {
  const css = ref('')
  const failed = ref(false)
  let version = 0

  async function generate() {
    const current = ++version
    const id = nodeId.value
    if (id === null) {
      css.value = ''
      return
    }
    try {
      const { code } = await generatedCodeAsync('html-css', 'css', store.graph, [id])
      if (current !== version) return
      css.value = stylesheetOf(code)
      failed.value = false
    } catch (error) {
      if (current !== version) return
      console.error('[Inspect] Failed to generate CSS:', error)
      css.value = ''
      failed.value = true
    }
  }

  watch(nodeId, generate, { immediate: true })
  watch(() => store.state.sceneVersion, useDebounceFn(generate, REGENERATE_AFTER))
  onScopeDispose(() => version++)
  return { css, failed }
}
