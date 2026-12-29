import { afterAll, beforeAll, expect, test } from 'bun:test'

import { applyPageTheme } from '@/app/settings/theme'
import { isOwnWindow } from '@/app/shell/own-window/link'
import { startOwnWindow } from '@/app/shell/own-window/start'

import { openPage } from '#tests/helpers/own-window/page'

let page: ReturnType<typeof openPage>

beforeAll(() => {
  page = openPage({ own: false })
})

afterAll(() => page.close())

test('a page in a browser gets no buttons and no marks', () => {
  page.dom.document.body.innerHTML = '<div id="bar" data-tauri-drag-region="deep"></div>'
  startOwnWindow()
  applyPageTheme('light')
  page.drag('#bar', { x: 40, y: 0 })
  page.mouse('dblclick', '#bar', { x: 0, y: 0 })

  expect(isOwnWindow()).toBe(false)
  expect(page.asked()).toEqual([])
  expect(page.dom.document.body.children).toHaveLength(1)
  expect(page.dom.document.documentElement.dataset.ownWindow).toBeUndefined()
})
