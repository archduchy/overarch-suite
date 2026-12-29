import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'

import { applyPageTheme } from '@/app/settings/theme'
import { onWindowClose } from '@/app/shell/own-window/messages'
import { startOwnWindow } from '@/app/shell/own-window/start'

import { openPage } from '#tests/helpers/own-window/page'

let page: ReturnType<typeof openPage>
let greeting: unknown[]

beforeAll(() => {
  page = openPage({ own: true })
  startOwnWindow()
  greeting = page.asked()
})

afterAll(() => page.close())

beforeEach(() => {
  const app = page.dom.document.createElement('div')
  app.id = 'app'
  app.innerHTML = `
    <div id="bar" data-tauri-drag-region="deep">
      <span id="free"></span>
      <div role="tablist"><button role="tab"><i id="tab"></i></button><b id="between"></b></div>
      <button id="gear"></button><input id="field" />
      <p id="kept" data-tauri-drag-region="false"></p>
    </div>
    <div id="shallow" data-tauri-drag-region=""><u id="inside"></u></div>
    <main id="canvas"></main>`
  page.dom.document.querySelector('#app')?.remove()
  page.dom.document.body.prepend(app)
  page.state()
  page.asked()
})

describe('messages', () => {
  test('says hello as it starts', () => {
    expect(greeting).toEqual([{ ask: 'hello' }])
  })

  test('tells the window which theme it shows', () => {
    applyPageTheme('light')
    applyPageTheme('dark')
    expect(page.asked()).toEqual([
      { ask: 'look', light: true },
      { ask: 'look', light: false }
    ])
  })

  test('says what it has drawn every second frame until the window shows again', () => {
    page.state({ full: true, hidden: true })
    page.frame()
    expect(page.asked()).toEqual([])
    page.frame()
    expect(page.asked()).toEqual([{ ask: 'drawn', width: 1200, height: 800, full: true }])

    // The new size reaches the page after the word that the window is hidden.
    page.dom.happyDOM.setViewport({ width: 1601, height: 900, devicePixelRatio: 1.25 })
    page.frame()
    page.frame()
    expect(page.asked()).toEqual([{ ask: 'drawn', width: 2001, height: 1125, full: true }])

    page.state({ full: true })
    page.frame()
    page.frame()
    page.frame()
    expect(page.asked()).toEqual([])
  })

  test('leaves at once while no app is there to ask', () => {
    page.tell({ tell: 'close' })
    expect(page.asked()).toEqual([{ ask: 'leave' }])
  })

  test('lets the app answer, except behind a notice in its place', () => {
    let asked = 0
    const release = onWindowClose(() => asked++)
    page.tell({ tell: 'close' })
    expect(asked).toBe(1)
    expect(page.asked()).toEqual([])

    page.find('#app').innerHTML = '<section id="boot-notice"></section>'
    page.tell({ tell: 'close' })
    release()
    page.find('#app').innerHTML = ''
    page.tell({ tell: 'close' })
    expect(asked).toBe(1)
    expect(page.asked()).toEqual([{ ask: 'leave' }, { ask: 'leave' }])
  })

  test('ignores what it does not know', () => {
    for (const told of [null, 'close', { tell: 'open' }, {}]) page.tell(told)
    expect(page.asked()).toEqual([])
  })
})

describe('dragging', () => {
  test('starts past three pixels on a free part of the bar', () => {
    page.drag('#free', { x: 2, y: 1 })
    expect(page.asked()).toEqual([])
    page.drag('#free', { x: 2, y: -2 })
    expect(page.asked()).toEqual([{ ask: 'drag', edge: 'move' }])
  })

  test('asks once per press', () => {
    page.mouse('mousedown', '#bar', { x: 0, y: 0 }, true)
    page.mouse('mousemove', '#bar', { x: 9, y: 0 }, true)
    page.mouse('mousemove', '#bar', { x: 20, y: 0 }, true)
    expect(page.asked()).toHaveLength(1)
  })

  test.each(['#tab', '#between', '#gear', '#field', '#kept', '#inside', '#canvas'])(
    'leaves %s alone, for a double click too',
    (selector) => {
      page.drag(selector, { x: 40, y: 0 })
      page.mouse('dblclick', selector, { x: 0, y: 0 })
      expect(page.asked()).toEqual([])
    }
  )

  test('forgets a press let go outside the page', () => {
    page.mouse('mousedown', '#free', { x: 0, y: 0 }, true)
    page.mouse('mousemove', '#free', { x: 50, y: 0 })
    page.mouse('mousemove', '#free', { x: 60, y: 0 }, true)
    expect(page.asked()).toEqual([])
  })

  test('stays put in full screen, where a double click still leaves it', () => {
    page.state({ full: true })
    page.drag('#free', { x: 40, y: 0 })
    expect(page.asked()).toEqual([])
    page.mouse('dblclick', '#free', { x: 0, y: 0 })
    expect(page.asked()).toEqual([{ ask: 'zoom' }])
  })

  test.each(['n', 'nw', 'ne'] as const)('takes hold of the %s edge at the press', (edge) => {
    page.mouse('mousedown', `[data-window-grip="${edge}"]`, { x: 0, y: 0 }, true)
    expect(page.asked()).toEqual([{ ask: 'drag', edge }])
  })
})

describe('buttons', () => {
  const press = (name: string, altKey = false) =>
    page
      .find(`#window-lights [aria-label="${name}"]`)
      .dispatchEvent(new page.dom.MouseEvent('click', { bubbles: true, altKey }))

  test('ask for what they name', () => {
    press('Minimize')
    press('Maximize')
    press('Close')
    expect(page.asked()).toEqual([{ ask: 'minimize' }, { ask: 'zoom' }, { ask: 'close' }])
  })

  test('the green one fills the screen with Alt, and leaves it', () => {
    press('Maximize', true)
    page.state({ full: true })
    press('Maximize')
    expect(page.asked()).toEqual([{ ask: 'full' }, { ask: 'full' }])
  })

  test('the page knows whether the window fills the screen', () => {
    const { dataset } = page.dom.document.documentElement
    expect(dataset.ownWindow).toBe('window')
    page.state({ full: true })
    expect(dataset.ownWindow).toBe('full')
    page.state({ maximized: true })
    expect(dataset.ownWindow).toBe('window')
  })
})
