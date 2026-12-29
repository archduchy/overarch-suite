/** What a removal leaves behind when its document goes to the back, or is closed, meanwhile. */
import { afterEach, beforeEach, expect, test } from 'bun:test'

import { defineComponent, h, KeepAlive, nextTick, shallowRef } from 'vue'

import { createTestRenderer, hostNode } from '@open-pencil/test-support/vue/renderer'

import { useRemovalDialog } from '@/app/editor/picture/background/dialog'
import { removeBackgrounds } from '@/app/editor/picture/background/remove'
import { pictureState } from '@/app/editor/picture/state'
import { closeTab, createTab, getTabsSnapshot } from '@/app/tabs'

import {
  addPicture,
  createEditorStore,
  pictureAt,
  png,
  removed
} from '#tests/helpers/picture/document'
import { useWorkerDouble, type WorkerDouble } from '#tests/helpers/picture/worker'
import { clearToasts } from '#tests/helpers/toasts'

let worker: WorkerDouble
beforeEach(() => {
  worker = useWorkerDouble()
})
afterEach(async () => {
  worker.restore()
  for (const tab of getTabsSnapshot()) await closeTab(tab.id, 'discard')
  clearToasts()
})
const doubtful = () => removed(png(2), { doubt: 'uneven' })

test('a document closed while it asks about a picture lets the worker go', async () => {
  const { id, store } = createTab()
  worker.outcomes = [doubtful()]
  await removeBackgrounds(store, [pictureAt(store, addPicture(store))])
  expect(worker.open()).toBe(1)
  await closeTab(id, 'discard')
  expect(worker.open()).toBe(0)
  expect(pictureState(store).preview).toBeNull()
})

test.each(['never', doubtful()] as const)(
  'a document closed during a removal ends it',
  async (outcome) => {
    const { id, store } = createTab()
    worker.outcomes = [outcome]
    const removing = removeBackgrounds(store, [pictureAt(store, addPicture(store))])
    await closeTab(id, 'discard')
    await removing
    expect(worker.open()).toBe(0)
    expect(pictureState(store)).toMatchObject({ run: null, preview: null })
  }
)

test('a document in the back asks about its picture when it is in front again', async () => {
  const store = createEditorStore()
  let shown = () => false
  const Workspace = defineComponent(() => {
    const dialog = useRemovalDialog(store)
    shown = () => dialog.value
    return () => h('div')
  })
  const Other = defineComponent(() => () => h('div'))
  const front = shallowRef(Workspace)
  const app = createTestRenderer().createApp(() => h(KeepAlive, () => h(front.value)))
  app.mount(hostNode())
  front.value = Other
  await nextTick()
  worker.outcomes = [doubtful()]
  await removeBackgrounds(store, [pictureAt(store, addPicture(store))])
  await nextTick()
  expect(pictureState(store).preview).not.toBeNull()
  expect(shown()).toBe(false)

  front.value = Workspace
  await nextTick()
  expect(shown()).toBe(true)
  app.unmount()
  pictureState(store).preview?.tried?.remover.close()
})
