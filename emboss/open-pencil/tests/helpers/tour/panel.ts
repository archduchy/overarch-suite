import { afterEach, beforeEach } from 'bun:test'

const SIZED = {
  getClientRects(this: HTMLElement) {
    return this.closest('[hidden]') ? [] : [{}]
  },
  getBoundingClientRect: () => ({ x: 10, y: 10, width: 100, height: 40 }),
  scrollIntoView: () => undefined
}

/**
 * Puts the parts of the editor that the tour points at in the page: its card, the canvas, and the
 * controls in the panel. Nothing lays them out here, so each has a size unless it is `hidden`.
 */
export function useTourPanel(): void {
  let elements: HTMLElement | undefined
  const saved = Object.getOwnPropertyDescriptor(globalThis, 'getComputedStyle')

  beforeEach(() => {
    const view = document.defaultView
    if (!view) throw new Error('The page has no window')
    elements = HTMLElement.prototype
    Object.assign(elements, SIZED)
    Object.assign(globalThis, { getComputedStyle: view.getComputedStyle.bind(view) })
    document.body.innerHTML = `
      <section data-test-id="tour-card"><h2 id="card" data-tour-title tabindex="-1">Tour</h2></section>
      <div data-test-id="canvas-element" id="canvas" tabindex="0"></div>
      <section data-section="fill">
        <button data-test-id="fill-picker-swatch" id="color">Color</button>
      </section>
      <section data-section="export">
        <button data-test-id="export-button" id="export">Export</button>
      </section>`
  })

  afterEach(() => {
    // The pages of other tests share these.
    for (const name of Object.keys(SIZED)) if (elements) Reflect.deleteProperty(elements, name)
    if (saved) Object.defineProperty(globalThis, 'getComputedStyle', saved)
    else Reflect.deleteProperty(globalThis, 'getComputedStyle')
  })
}

/** The part of the page that has the keyboard's focus, by its id. */
export function focused(): string | undefined {
  return document.activeElement?.id
}

export function focusOn(id: string): void {
  document.getElementById(id)?.focus()
}
