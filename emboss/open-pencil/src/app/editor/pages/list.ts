import { shallowRef } from 'vue'

import type { EditorStore } from '@/app/editor/active-store'

/** Advances to bring the left panel's list of pages forward from the assets. */
export const pageListRequest = shallowRef(0)

/** Brings the list of pages forward from what covers it in the left panel: Find, or the assets. */
export function showPageList(store: EditorStore): void {
  store.find.close()
  pageListRequest.value++
}
