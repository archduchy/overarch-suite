import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'bun:test'

import { Window } from 'happy-dom'
import { nextTick, watch } from 'vue'

import { setEditorMode } from '@/app/editor/simple'
import { appPreferences } from '@/app/settings/preferences/store'

const savedDocument = Object.getOwnPropertyDescriptor(globalThis, 'document')
let dom: Window
let stop: () => void

const FULL = `<aside data-test-id="properties-panel">
  <button role="tab" data-state="inactive" id="code">Code</button>
  <button role="tab" data-state="active" id="design">Design</button>
</aside>`
const SIMPLE = `<aside data-test-id="properties-panel">
  <button data-test-id="simple-show-everything" id="everything">Show everything</button>
</aside>`
/** The panel of another open document, which is kept but not shown. */
const KEPT = `<div hidden><button data-test-id="simple-show-everything" id="kept"></button></div>`

function byId(id: string) {
  const element = dom.document.getElementById(id)
  if (!(element instanceof dom.HTMLElement)) throw new Error(`No #${id}`)
  return element
}

/** Draws the panel for the mode, as the app does, once Vue gets to it. */
function draw() {
  byId('panel').innerHTML = appPreferences.value.editor.mode === 'simple' ? SIMPLE : FULL
}

beforeAll(() => {
  dom = new Window()
  Object.assign(dom.Element.prototype, {
    getClientRects(this: Element) {
      return this.closest('[hidden]') ? [] : [{}]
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
  setEditorMode('full')
  dom.document.body.innerHTML = `${KEPT}<input id="canvas" /><div id="panel"></div>`
  draw()
  stop = watch(() => appPreferences.value.editor.mode, draw)
})

afterEach(() => {
  stop()
  setEditorMode('full')
})

async function settled() {
  await nextTick()
  await nextTick()
}

describe('focus across a switch', () => {
  test('goes to Show everything when the focused control is gone', async () => {
    byId('code').focus()
    setEditorMode('simple')
    await settled()
    expect(dom.document.activeElement?.id).toBe('everything')
  })

  test('goes to the active tab on the way back', async () => {
    setEditorMode('simple')
    await settled()
    byId('everything').focus()
    setEditorMode('full')
    await settled()
    expect(dom.document.activeElement?.id).toBe('design')
  })

  test('stays on a control that both editors have', async () => {
    byId('canvas').focus()
    setEditorMode('simple')
    await settled()
    expect(dom.document.activeElement?.id).toBe('canvas')
  })

  test('is not taken when nothing had it', async () => {
    setEditorMode('simple')
    await settled()
    expect(dom.document.activeElement).toBe(dom.document.body)
  })
})
