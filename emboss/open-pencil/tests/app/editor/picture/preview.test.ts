import { afterEach, beforeEach, expect, test } from 'bun:test'

import { effectScope, type EffectScope } from 'vue'

import { expectDefined } from '@open-pencil/test-support/assert'

import { useRemovalPreview } from '@/app/editor/picture/background/preview'
import { removeBackgrounds } from '@/app/editor/picture/background/remove'
import { pictureState } from '@/app/editor/picture/state'

import {
  addPicture,
  createEditorStore,
  pictureAt,
  png,
  removed,
  type EditorStore
} from '#tests/helpers/picture/document'
import { useWorkerDouble, type WorkerDouble } from '#tests/helpers/picture/worker'
import { clearToasts } from '#tests/helpers/toasts'

let worker: WorkerDouble
let store: EditorStore
let scopes: EffectScope[]
beforeEach(async () => {
  worker = useWorkerDouble()
  store = createEditorStore()
  scopes = []
  worker.outcomes = [removed(png(2), { doubt: 'faint' })]
  await removeBackgrounds(store, [pictureAt(store, addPicture(store))])
})
afterEach(() => {
  for (const scope of scopes) scope.stop()
  expect(worker.open()).toBe(0)
  worker.restore()
  clearToasts()
})

/** The preview as its dialog shows it, until the scope it runs in is stopped. */
function opened() {
  const scope = effectScope()
  scopes.push(scope)
  return {
    preview: expectDefined(
      scope.run(() => useRemovalPreview(store)),
      'preview'
    ),
    scope
  }
}

async function until(done: () => boolean) {
  for (let left = 200; left > 0 && !done(); left--) await Bun.sleep(10)
  expect(done()).toBe(true)
}

test('a try that works takes the message of one that failed away', async () => {
  const { preview } = opened()
  const { error } = console
  console.error = () => undefined
  worker.outcomes = ['fails', removed(png(4))]
  preview.options.strength = 0.8
  await until(() => preview.error.value !== null).finally(() => (console.error = error))
  preview.options.strength = 0.6
  await until(() => preview.current.value && !preview.working.value)
  expect(preview.error.value).toBeNull()
})

test('a preview whose editor was dropped works again when it is back', async () => {
  const first = opened()
  first.scope.stop()
  expect(worker.open()).toBe(0)
  expect(pictureState(store).preview).not.toBeNull()

  worker.outcomes = [removed(png(4)), removed(png(6))]
  const { preview } = opened()
  await until(() => preview.current.value && !preview.working.value)
  preview.options.strength = 0.8
  await until(() => preview.current.value && !preview.working.value)
  expect(preview.outcome.value).toMatchObject({ status: 'done', png: png(6) })
  expect(preview.error.value).toBeNull()
})
