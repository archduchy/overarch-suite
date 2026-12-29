import { afterAll, beforeAll, beforeEach, expect, test } from 'bun:test'

import { createEditorStore } from '@/app/editor/session/create'
import { leaveFullScreenOnEscape } from '@/app/shell/own-window/escape'
import { startOwnWindow } from '@/app/shell/own-window/start'

import { openPage } from '#tests/helpers/own-window/page'

let page: ReturnType<typeof openPage>
let store: ReturnType<typeof createEditorStore>

const escape = () => leaveFullScreenOnEscape(store.state)

beforeAll(() => {
  store = createEditorStore()
  page = openPage({ own: true })
  startOwnWindow()
})

afterAll(() => page.close())

beforeEach(() => {
  store.clearSelection()
  store.setTool('SELECT')
  page.state({ full: true })
  page.asked()
})

test('an Escape the document has no use for leaves full screen', () => {
  expect(escape()).toBe(true)
  expect(page.asked()).toEqual([{ ask: 'full' }])
})

test('nothing happens in a window that does not fill the screen', () => {
  page.state()
  expect(escape()).toBe(false)
  expect(page.asked()).toEqual([])
})

test('a tool or a selection is let go of first', () => {
  store.setTool('RECTANGLE')
  expect(escape()).toBe(false)
  store.setTool('SELECT')
  store.select([store.createShape('RECTANGLE', 0, 0, 10, 10)])
  expect(escape()).toBe(false)
  store.clearSelection()
  expect(escape()).toBe(true)
})

test('a drag in progress is cancelled first', () => {
  const pointer = (type: string) => page.dom.dispatchEvent(new page.dom.PointerEvent(type))
  pointer('pointerdown')
  expect(escape()).toBe(false)
  pointer('pointerup')
  expect(escape()).toBe(true)
})
