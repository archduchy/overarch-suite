import { afterEach, expect, jest, spyOn, test } from 'bun:test'

import { createDeferred } from '@open-pencil/std/async'

import { finishLastSaves } from '@/app/document/close/exit'
import { onBeforeReload } from '@/app/shell/reload'

let remove: () => void
afterEach(() => {
  jest.restoreAllMocks()
  remove()
})

test('closing waits for the last saves, and has them stop what is under way', async () => {
  const save = createDeferred<undefined>()
  const asked: boolean[] = []
  remove = onBeforeReload(({ asks }) => {
    asked.push(asks)
    return save.promise
  })
  let isDone = false
  const done = finishLastSaves().then(() => (isDone = true))
  await Promise.resolve()
  expect(asked).toEqual([false])
  expect(isDone).toBe(false)
  save.resolve(undefined)
  await done
  expect(isDone).toBe(true)
})

test('a save that never ends does not keep the window', async () => {
  const warned = spyOn(console, 'warn').mockImplementation(() => undefined)
  remove = onBeforeReload(() => createDeferred<undefined>().promise)
  const start = performance.now()
  await finishLastSaves()
  const took = performance.now() - start
  expect(took).toBeGreaterThan(2000)
  // The window asks whether to close a page that is silent for five seconds.
  expect(took).toBeLessThan(4000)
  expect(warned).toHaveBeenCalledTimes(1)
})
