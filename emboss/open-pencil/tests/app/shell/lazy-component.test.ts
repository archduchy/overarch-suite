import { afterEach, beforeEach, expect, jest, test } from 'bun:test'

import { createSSRApp, defineComponent } from 'vue'
import { renderToString } from 'vue/server-renderer'

import { lazyComponent } from '@/app/shell/lazy-component'

import { settle } from '#tests/helpers/async'

beforeEach(() => {
  jest.useFakeTimers()
})

afterEach(() => {
  jest.useRealTimers()
})

const Panel = defineComponent({ render: () => 'Panel' })

/** Renders a component whose code fails to load `failures` times, letting every wait pass. */
async function render(failures: number) {
  const reported: unknown[] = []
  let loads = 0
  const app = createSSRApp(
    lazyComponent(async () => {
      loads++
      if (loads <= failures) throw new TypeError('Failed to fetch')
      return Panel
    })
  )
  app.config.errorHandler = (error) => reported.push(error)
  const rendered = renderToString(app)
  for (let wait = 0; wait < 20; wait++) {
    await settle()
    jest.runOnlyPendingTimers()
  }
  return { html: await rendered, reported, loads }
}

test('code that could not be fetched is fetched again, and nothing is reported', async () => {
  const { html, reported, loads } = await render(3)
  expect(html).toContain('Panel')
  expect(loads).toBe(4)
  expect(reported).toEqual([])
})

test('code that never arrives is reported once', async () => {
  const { html, reported } = await render(Infinity)
  expect(html).not.toContain('Panel')
  expect(reported).toHaveLength(1)
})
