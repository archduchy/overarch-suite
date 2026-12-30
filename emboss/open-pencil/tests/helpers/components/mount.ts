import { afterAll, afterEach, beforeAll } from 'bun:test'

import { Window } from 'happy-dom'
import { createRenderer, defineComponent, h, type Component } from 'vue'

// Loads `.vue` files; a test therefore imports its component with `await import`, after this.
import '@open-pencil/test-support/vue/sfc'

/** The browser globals components read, from a happy-dom window, put back after the file. */
const DOM_GLOBALS = [
  'window',
  'document',
  'Node',
  'Element',
  'HTMLElement',
  'HTMLInputElement',
  'HTMLTextAreaElement',
  'DocumentFragment',
  'SVGElement',
  'Event',
  'CustomEvent',
  'getComputedStyle',
  'requestAnimationFrame',
  'cancelAnimationFrame'
] as const

Bun.plugin({
  name: 'icons',
  setup(build) {
    build.onResolve({ filter: /^~icons\// }, ({ path }) => ({ path, namespace: 'icons' }))
    build.onLoad({ filter: /.*/, namespace: 'icons' }, () => ({
      contents: `export default { render: () => null }`,
      loader: 'js'
    }))
  }
})

type Listener = (event: Event) => unknown

/** Which listener an element has for an event, so that a new one takes the place of the old. */
const listeners = new WeakMap<Element, Map<string, EventListener>>()

function listen(element: Element, name: string, next: Listener | Listener[] | null) {
  const own = listeners.get(element) ?? new Map<string, EventListener>()
  listeners.set(element, own)
  const old = own.get(name)
  if (old) element.removeEventListener(name, old)
  if (!next) return
  const all = [next].flat()
  const listener = (event: Event) => {
    for (const each of all) each(event)
  }
  own.set(name, listener)
  element.addEventListener(name, listener)
}

function patchProp(element: Element, key: string, _old: unknown, next: unknown) {
  if (/^on[A-Z]/.test(key)) {
    // Vue spells the listeners' options at the end of the name, such as `onClickCapture`.
    const name = key.slice(2).replace(/(?:Once|Passive|Capture)+$/, '')
    listen(element, name.toLowerCase(), next as Listener | null)
  } else if (next === null || next === undefined || next === false) element.removeAttribute(key)
  else element.setAttribute(key, next === true ? '' : String(next))
}

/**
 * Draws components in a page, for what only the component as a whole decides. Vue's own DOM
 * renderer looks for a page once, as it loads, which another test file may have done without one,
 * so this has a small renderer of its own: attributes, texts, and listeners.
 */
export function useMountedPage() {
  const saved = new Map<string, PropertyDescriptor | undefined>()
  let dom: Window
  let unmount: (() => void) | null = null

  const renderer = createRenderer<ChildNode, Element>({
    patchProp,
    insert: (child, parent, anchor) => (anchor ? anchor.before(child) : parent.append(child)),
    remove: (child) => void child.parentNode?.removeChild(child),
    createElement: (tag) => document.createElement(tag),
    createText: (text) => document.createTextNode(text),
    createComment: (text) => document.createComment(text),
    setText: (node, text) => void (node.nodeValue = text),
    setElementText: (element, text) => void (element.textContent = text),
    parentNode: (node) => node.parentElement,
    nextSibling: (node) => node.nextSibling,
    querySelector: (selector) => document.querySelector(selector)
  })

  beforeAll(() => {
    dom = new Window()
    // happy-dom has no layout; whatever is not hidden counts as drawn.
    Object.assign(dom.Element.prototype, {
      getClientRects(this: Element) {
        return this.closest('[hidden]') ? [] : [{}]
      }
    })
    for (const name of DOM_GLOBALS) {
      saved.set(name, Object.getOwnPropertyDescriptor(globalThis, name))
      Object.defineProperty(globalThis, name, {
        configurable: true,
        writable: true,
        value: name === 'window' ? dom : Reflect.get(dom, name)
      })
    }
  })

  afterEach(() => {
    unmount?.()
    unmount = null
    document.body.innerHTML = ''
  })

  afterAll(async () => {
    for (const [name, descriptor] of saved) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor)
      else Reflect.deleteProperty(globalThis, name)
    }
    await dom.happyDOM.close()
  })

  return {
    /** Mounts the component in a root whose setup may provide what the app does. */
    mount(component: Component, props: Record<string, unknown> = {}, provide?: () => void) {
      const host = document.createElement('div')
      document.body.append(host)
      const app = renderer.createApp(
        defineComponent({
          setup() {
            provide?.()
            return () => h(component, props)
          }
        })
      )
      app.config.warnHandler = (message, _instance, trace) => {
        if (!message.startsWith('Failed to resolve component: icon-')) console.warn(message, trace)
      }
      app.mount(host)
      unmount = () => app.unmount()
      return host
    }
  }
}
