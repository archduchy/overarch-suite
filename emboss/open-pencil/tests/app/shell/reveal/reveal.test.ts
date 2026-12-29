import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, jest, test } from 'bun:test'

import { Window } from 'happy-dom'

import { registerPropertySection } from '@open-pencil/vue/primitives/PropertySection'

import { propertiesTab } from '@/app/ai/chat/panel'
import { closeVersionHistory, openVersionHistory } from '@/app/document/versions/history'
import { setActiveEditorStore } from '@/app/editor/active-store'
import { createEditorStore } from '@/app/editor/session/create'
import { isShownOnce } from '@/app/editor/simple'
import { reveal, RING_MS } from '@/app/shell/reveal'

import { settle } from '#tests/helpers/async'

const savedDocument = Object.getOwnPropertyDescriptor(globalThis, 'document')
const scrolled: string[] = []
let dom: Window
let store: ReturnType<typeof createEditorStore>

beforeAll(() => {
  dom = new Window()
  // happy-dom lays nothing out: here an element shows unless it or something around it is hidden.
  Object.assign(dom.Element.prototype, {
    getClientRects(this: Element) {
      return this.closest('[hidden]') ? [] : [{}]
    },
    scrollIntoView(this: Element) {
      scrolled.push(this.id)
    }
  })
  Object.defineProperty(globalThis, 'document', {
    configurable: true,
    writable: true,
    value: dom.document
  })
})

afterAll(async () => {
  if (savedDocument) Object.defineProperty(globalThis, 'document', savedDocument)
  else Reflect.deleteProperty(globalThis, 'document')
  await dom.happyDOM.close()
})

beforeEach(() => {
  scrolled.length = 0
  dom.document.body.innerHTML = `
    <div hidden><section data-section="fill" id="background-tab"></section></div>
    <section data-section="fill" id="fill">
      <button id="title">Fill</button>
      <div id="fill-body" hidden><input data-test-id="fill-opacity" id="opacity" /></div>
    </section>
    <div data-test-id="toolbar" id="toolbar"><button id="tool">Move</button></div>
    <section data-section="stroke" id="stroke"></section>`
  store = createEditorStore()
  setActiveEditorStore(store)
  propertiesTab.value = 'ai'
  const body = byId('fill-body')
  registerPropertySection(byId('fill'), {
    open: () => body.removeAttribute('hidden'),
    close: () => body.setAttribute('hidden', ''),
    toggle: () => body.toggleAttribute('hidden')
  })
})

afterEach(() => {
  jest.useRealTimers()
  store.dispose()
})

function byId(id: string): HTMLElement {
  const element = document.getElementById(id)
  if (!element) throw new Error(`No element '${id}'`)
  return element
}

const ringed = () => [...document.querySelectorAll('[data-revealed]')].map(({ id }) => id)

describe('reveal', () => {
  test('brings hidden panels and the section’s tab forward, and opens the section', async () => {
    store.state.showUI = false
    expect(await reveal({ section: 'fill' })).toBe(true)
    expect(store.state.showUI).toBe(true)
    expect(propertiesTab.value).toBe('design')
    expect(byId('fill-body').hasAttribute('hidden')).toBe(false)
    expect(scrolled).toEqual(['fill'])
    expect(ringed()).toEqual(['fill'])
    expect(document.activeElement?.id).toBe('title')
  })

  test('has the simple editor show the section until the selection changes', async () => {
    expect(isShownOnce('fill', store)).toBe(false)
    await reveal({ section: 'fill' })
    expect(isShownOnce('fill', store)).toBe(true)
    store.select([store.createShape('RECTANGLE', 0, 0, 10, 10)])
    expect(isShownOnce('fill', store)).toBe(false)
  })

  test('leads to a control in a closed section, with or without the section’s name', async () => {
    for (const target of [
      { section: 'fill', testId: 'fill-opacity' } as const,
      { testId: 'fill-opacity' }
    ]) {
      byId('fill-body').setAttribute('hidden', '')
      expect(await reveal(target)).toBe(true)
      expect(ringed()).toEqual(['opacity'])
      expect(document.activeElement?.id).toBe('opacity')
    }
  })

  test('focuses the first control of an area that takes no focus itself', async () => {
    expect(await reveal({ testId: 'toolbar' })).toBe(true)
    expect(ringed()).toEqual(['toolbar'])
    expect(document.activeElement?.id).toBe('tool')
    expect(propertiesTab.value).toBe('ai')
  })

  test('waits for what a tab is still putting on the page', async () => {
    const revealed = reveal({ section: 'interactions' })
    await settle()
    const late = document.createElement('section')
    late.dataset.section = 'interactions'
    late.id = 'late'
    document.body.append(late)
    expect(await revealed).toBe(true)
    expect(propertiesTab.value).toBe('prototype')
    expect(ringed()).toEqual(['late'])
  })

  test('goes to a place and can be called off where signals cannot be joined', async () => {
    // As in the desktop app's WebKit, at Safari 16.4.
    const any = Object.getOwnPropertyDescriptor(AbortSignal, 'any')
    Reflect.deleteProperty(AbortSignal, 'any')
    try {
      const { signal } = new AbortController()
      expect(await reveal({ section: 'fill' }, { quiet: true, signal })).toBe(true)
      const called = new AbortController()
      const revealed = reveal({ section: 'interactions' }, { quiet: true, signal: called.signal })
      called.abort()
      expect(await revealed).toBe(false)
    } finally {
      if (any) Object.defineProperty(AbortSignal, 'any', any)
    }
  })

  test('says so when the place is not there, and shows a section without the control', async () => {
    expect(await reveal({ section: 'typography' })).toBe(false)
    expect(ringed()).toEqual([])
    expect(await reveal({ section: 'stroke', testId: 'gone' })).toBe(true)
    expect(ringed()).toEqual(['stroke'])
  })

  test('the ring goes after a moment, and at once for the next place', async () => {
    jest.useFakeTimers()
    await reveal({ section: 'fill' })
    await reveal({ section: 'stroke' })
    expect(ringed()).toEqual(['stroke'])
    jest.advanceTimersByTime(RING_MS)
    await settle()
    expect(ringed()).toEqual([])
  })

  test('leaves the Comment tool, but not a version history the person has open', async () => {
    store.setTool('COMMENT')
    expect(await reveal({ section: 'fill' })).toBe(true)
    expect(store.state.activeTool).toBe('SELECT')

    openVersionHistory(store)
    propertiesTab.value = 'ai'
    expect(await reveal({ section: 'fill' })).toBe(false)
    expect(propertiesTab.value).toBe('ai')
    closeVersionHistory(store)
  })
})
