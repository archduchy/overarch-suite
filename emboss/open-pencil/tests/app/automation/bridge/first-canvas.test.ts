import { afterEach, expect, test } from 'bun:test'

import { getTextMeasurer, setTextMeasurer } from '@open-pencil/core/layout'
import { asDouble } from '@open-pencil/test-support/doubles'

import { firstCanvas } from '@/app/automation/bridge/first-canvas'

afterEach(() => {
  setTextMeasurer(null)
  Reflect.deleteProperty(globalThis, 'document')
})

function page(root: object | null) {
  globalThis.document = asDouble<Document>({ querySelector: () => root })
}

test('waits until a canvas measures text', async () => {
  page({})
  setTimeout(() => setTextMeasurer(() => ({ width: 1, height: 1 })), 60)
  await firstCanvas()
  expect(getTextMeasurer()).not.toBeNull()
})

test('waits for nothing without a page to draw on, or once the caller gave up', async () => {
  page(null)
  await firstCanvas()
  page({})
  await firstCanvas(AbortSignal.abort())
  expect(getTextMeasurer()).toBeNull()
})
