import { computed, onActivated, onDeactivated, shallowRef, type ComputedRef } from 'vue'

import type { EditorStore } from '@/app/editor/active-store'
import { onceNeeded } from '@/app/shell/lazy-component'

import { pictureState } from '../state'

/**
 * Whether the workspace of `store` holds the dialog that asks about a removal. An editor kept warm
 * in the back does not: the dialog would open over the document in front. A removal that finishes
 * meanwhile is asked about once the document is in front again. Belongs in the workspace's setup.
 */
export function useRemovalDialog(store: EditorStore): ComputedRef<boolean> {
  const state = pictureState(store)
  const needed = onceNeeded(() => state.preview !== null)
  const inFront = shallowRef(true)
  onActivated(() => (inFront.value = true))
  onDeactivated(() => (inFront.value = false))
  return computed(() => inFront.value && needed.value)
}
