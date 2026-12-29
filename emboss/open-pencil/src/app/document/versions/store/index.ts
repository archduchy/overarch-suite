import type { VersionStore } from '../types'
import { createIdbVersionStore } from './idb'
import { createMemoryVersionStore } from './memory'

let singleton: VersionStore | null = null

export function getVersionStore(): VersionStore {
  if (singleton) return singleton
  if (typeof indexedDB === 'undefined') {
    console.warn('[Versions] IndexedDB unavailable; version history is limited to this session')
    singleton = createMemoryVersionStore()
  } else {
    singleton = createIdbVersionStore()
  }
  return singleton
}

export function resetVersionStoreForTests(store?: VersionStore): void {
  singleton = store ?? null
}
