import { afterAll, afterEach, beforeAll, expect, test } from 'bun:test'

import { Window } from 'happy-dom'

import { sleep } from '@open-pencil/std/timing'

import { afterPaletteCloses } from '@/app/shell/commands/ask/after-close'
import { toast } from '@/app/shell/ui'

import { createEditorStore, layer, nodeOf } from '#tests/helpers/ask/document'
import { openPalette } from '#tests/helpers/ask/palette'
import { until } from '#tests/helpers/collab/until'
import { clearToasts } from '#tests/helpers/toasts'

const savedDocument = Object.getOwnPropertyDescriptor(globalThis, 'document')
const dom = new Window()
/** By then `reveal` has stopped looking for a place that does not show. */
const GIVEN_UP_MS = 1500
const told = () => toast.toasts.value.map(({ message }) => message)

beforeAll(() => {
  Object.defineProperty(globalThis, 'document', { configurable: true, value: dom.document })
})
afterEach(() => {
  dom.document.body.innerHTML = ''
  clearToasts()
})
afterAll(async () => {
  if (savedDocument) Object.defineProperty(globalThis, 'document', savedDocument)
  else Reflect.deleteProperty(globalThis, 'document')
  await dom.happyDOM.close()
})

test('an answer waits until the palette has gone', async () => {
  dom.document.body.innerHTML = '<div data-command-palette></div>'
  let ran = false
  const done = afterPaletteCloses(() => (ran = true))
  await sleep(60)
  expect(ran).toBe(false)
  dom.document.body.innerHTML = ''
  await done
  expect(ran).toBe(true)
})

test('a command from the palette changes the layer, and says so when nothing is left to do', async () => {
  const store = createEditorStore()
  const id = layer(store, {})
  store.select([id])
  const { answers } = openPalette(store)
  answers('put a shadow on it')[0].onSelect?.()
  await until(() => nodeOf(store, id).effects.length > 0)
  expect(nodeOf(store, id).effects).toHaveLength(1)
  answers('put a shadow on it')[0].onSelect?.()
  await until(() => told().length > 0)
  expect(nodeOf(store, id).effects).toHaveLength(1)
  expect(told()).toEqual(['It has a shadow already. You can change it here.'])
  // It is looking for the shadow to show it, and must not go on once the page is gone.
  await sleep(GIVEN_UP_MS)
})

test('"make a copy" adds one layer and picks it', async () => {
  const store = createEditorStore()
  const id = layer(store, {})
  store.select([id])
  const before = store.graph.getChildren(store.state.currentPageId).length
  openPalette(store).answers('make a copy')[0].onSelect?.()
  await until(() => store.graph.getChildren(store.state.currentPageId).length > before)
  expect(store.graph.getChildren(store.state.currentPageId)).toHaveLength(before + 1)
  expect([...store.state.selectedIds]).not.toEqual([id])
})

test('a place the panel does not show is owned up to', async () => {
  const store = createEditorStore()
  store.select([layer(store, {})])
  openPalette(store).answers('make it round')[0].onSelect?.()
  await until(() => told().length > 0)
  expect(told()).toEqual([
    'The panel does not show that for what is picked now. Pick another layer and ask again.'
  ])
})
