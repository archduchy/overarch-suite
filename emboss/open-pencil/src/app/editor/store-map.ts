import { shallowRef } from 'vue'

import type { EditorStore } from '@/app/editor/session'

/**
 * A value for some of the open documents, which computed values and templates may read.
 *
 * It is replaced as a whole when it changes. A reactive map would keep the key that a computed
 * value read even after that value is gone, and the key here is a document, which would then
 * outlive its tab.
 */
export interface StoreMap<T> {
  get: (store: EditorStore) => T | undefined
  has: (store: EditorStore) => boolean
  set: (store: EditorStore, value: T) => void
  delete: (store: EditorStore) => void
  stores: () => EditorStore[]
  values: () => T[]
}

export function createStoreMap<T>(): StoreMap<T> {
  const entries = shallowRef<ReadonlyMap<EditorStore, T>>(new Map())
  return {
    get: (store) => entries.value.get(store),
    has: (store) => entries.value.has(store),
    set: (store, value) => {
      entries.value = new Map(entries.value).set(store, value)
    },
    delete: (store) => {
      if (!entries.value.has(store)) return
      const rest = new Map(entries.value)
      rest.delete(store)
      entries.value = rest
    },
    stores: () => [...entries.value.keys()],
    values: () => [...entries.value.values()]
  }
}
