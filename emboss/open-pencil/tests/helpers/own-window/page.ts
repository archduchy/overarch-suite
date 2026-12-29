import { Window } from 'happy-dom'

import type { Vector } from '@open-pencil/scene-graph/primitives'

import type { OwnWindowLink, WindowAsk } from '@/app/shell/own-window/link'

/** What the window's module reads of the page. */
const GLOBALS = ['window', 'document', 'Element', 'requestAnimationFrame'] as const

/**
 * A page in Emboss's own window, or with `own: false` in a browser. It keeps what the page asks of
 * the window and passes on what the window tells.
 */
export function openPage({ own }: { own: boolean }) {
  const dom = new Window({ width: 1200, height: 800 })
  const asked: WindowAsk[] = []
  const heard: ((told: unknown) => void)[] = []
  let frames: (() => void)[] = []
  const link: OwnWindowLink = {
    ask: (message) => asked.push(message),
    listen: (callback) => heard.push(callback)
  }
  if (own) Object.assign(dom, { embossWindow: link })
  const values = {
    window: dom,
    document: dom.document,
    Element: dom.Element,
    requestAnimationFrame: (run: () => void) => frames.push(run)
  }
  const saved = new Map<string, PropertyDescriptor | undefined>()
  for (const name of GLOBALS) {
    saved.set(name, Object.getOwnPropertyDescriptor(globalThis, name))
    Object.defineProperty(globalThis, name, {
      configurable: true,
      writable: true,
      value: values[name]
    })
  }

  function find(selector: string) {
    const element = dom.document.querySelector(selector)
    if (!element) throw new Error(`Nothing on the page is ${selector}`)
    return element
  }
  function mouse(type: string, selector: string, { x, y }: Vector, held = false) {
    const buttons = held ? 1 : 0
    const init = { bubbles: true, cancelable: true, screenX: x, screenY: y, buttons }
    find(selector).dispatchEvent(new dom.MouseEvent(type, init))
  }
  function tell(told: unknown) {
    for (const callback of heard) callback(told)
  }

  return {
    dom,
    find,
    mouse,
    tell,
    /** Presses at one spot and moves by `by` with the button held. */
    drag(selector: string, by: Vector) {
      mouse('mousedown', selector, { x: 100, y: 10 }, true)
      mouse('mousemove', selector, { x: 100 + by.x, y: 10 + by.y }, true)
      mouse('mouseup', selector, { x: 100 + by.x, y: 10 + by.y })
    },
    /** What the page has asked of the window since the last time. */
    asked: () => asked.splice(0),
    state(state: { maximized?: boolean; full?: boolean; hidden?: boolean } = {}) {
      tell({ tell: 'state', maximized: false, full: false, hidden: false, ...state })
    },
    frame() {
      const due = frames
      frames = []
      for (const run of due) run()
    },
    async close() {
      for (const [name, descriptor] of saved) {
        if (descriptor) Object.defineProperty(globalThis, name, descriptor)
        else Reflect.deleteProperty(globalThis, name)
      }
      await dom.happyDOM.close()
    }
  }
}
