import { expect, test } from 'bun:test'

import { computed, effectScope, watchEffect } from 'vue'

import { createEditorStore } from '@/app/editor/session'
import { createStoreMap, type StoreMap } from '@/app/editor/store-map'

test('a computed value follows what is set and deleted', () => {
  const map = createStoreMap<string>()
  const store = createEditorStore()
  const other = createEditorStore()
  const shown = computed(() => map.get(store) ?? null)
  expect(shown.value).toBeNull()

  map.set(store, 'first')
  map.set(other, 'second')
  expect(shown.value).toBe('first')
  expect(map.has(other)).toBe(true)
  expect(map.stores()).toEqual([store, other])
  expect(map.values()).toEqual(['first', 'second'])

  map.delete(store)
  expect(shown.value).toBeNull()
  expect(map.values()).toEqual(['second'])
})

function readAndClose(map: StoreMap<number>): WeakRef<object> {
  const store = createEditorStore()
  const editor = effectScope()
  editor.run(() => {
    const value = computed(() => map.get(store))
    watchEffect(() => void value.value)
  })
  map.set(store, 1)
  map.delete(store)
  editor.stop()
  store.dispose()
  return new WeakRef(store)
}

test('a document that a computed value read is let go once it is closed', async () => {
  const map = createStoreMap<number>()
  const closed = Array.from({ length: 5 }, () => readAndClose(map))
  await Bun.sleep(0)
  Bun.gc(true)
  // The collector may still see the last one on the stack.
  expect(closed.filter((ref) => ref.deref()).length).toBeLessThanOrEqual(1)
})
