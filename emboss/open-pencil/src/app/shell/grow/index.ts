import { useEventListener, useMutationObserver } from '@vueuse/core'

import { animationsEnabled } from '@/app/shell/motion'
import { IS_BROWSER } from '@/constants'

import { pictureOf } from './picture'
import { growthInsets, growthStart, type Box } from './rect'

/** Everything a menu, list, or dialog grows from: the control, not the icon the pointer hit. */
const PRESSABLE = 'button, a, select, label, [role=button], [role=menuitem], [role=option]'
const CHROME = '[data-chrome], .chrome-scope'
const GROWS = '[class*="chrome-grow"]'
const FADES = '[class*="chrome-fade"]'
/** A press longer ago did not open the dialog; a shortcut did. */
const PRESS_LASTS_MS = 1500
interface Press {
  element: Element
  time: number
}

/** The control behind a press: for a menu's row, the button its menu opened from. */
function pressed(target: EventTarget | null): Element | null {
  const control = target instanceof Element ? target.closest(PRESSABLE) : null
  const trigger = control?.closest('[role=menu]')?.getAttribute('aria-labelledby')
  return (trigger && document.getElementById(trigger)) || control
}

function visibleBox(element: Element | null | undefined): Box | null {
  if (!element?.isConnected) return null
  const box = element.getBoundingClientRect()
  return box.width > 0 && box.height > 0 ? box : null
}

/** The menu, list, or dialog in a node the page drew at its end: itself, or in Reka's wrapper. */
function surfaceOf(node: HTMLElement): HTMLElement | null {
  const surface = node.matches(GROWS) ? node : node.querySelector<HTMLElement>(`:scope > ${GROWS}`)
  return surface?.matches(CHROME) ? surface : null
}

function setInsets(surface: HTMLElement, source: Box | null): void {
  const box = surface.getBoundingClientRect()
  const insets = growthInsets(box, growthStart(box, source))
  for (const [name, value] of Object.entries(insets)) surface.style.setProperty(name, value)
}

/** Lists know their trigger from Reka's popper; a dialog has to be told what was pressed. */
const isDialog = (surface: Element) => surface.matches('[role=dialog], [role=alertdialog]')

/**
 * Menus, lists, and dialogs of the chrome grow out of what was pressed and go back into it. They
 * open with the `chrome-grow` animation of the tokens; this tells a dialog where from. They close
 * at once, as far as keys, pointer, and focus are concerned: what the page already took out is put
 * back as a picture, inert from its first frame, and shrinks away. The observer runs before the
 * browser paints, so nothing flickers. Call once, for the whole app.
 */
export function useGrowingSurfaces(): void {
  if (!IS_BROWSER) return
  let last: Press | null = null
  const origins = new WeakMap<Element, Element>()
  const pictures = new WeakSet<Node>()
  // A list taken out of the page forgets how far it was scrolled.
  const scrolled = new WeakMap<Element, number>()

  const remember = (target: EventTarget | null) => {
    const element = pressed(target)
    if (element) last = { element, time: performance.now() }
  }
  useEventListener(document, 'pointerdown', (event) => remember(event.target), { capture: true })
  useEventListener(
    document,
    'keydown',
    (event) => {
      if (event.key === 'Enter' || event.key === ' ') remember(document.activeElement)
    },
    { capture: true }
  )
  useEventListener(
    document,
    'scroll',
    (event) => {
      if (event.target instanceof Element) scrolled.set(event.target, event.target.scrollTop)
    },
    { capture: true, passive: true }
  )

  function opened(node: HTMLElement): void {
    const surface = surfaceOf(node)
    if (!surface || !isDialog(surface)) return
    const recent = last && performance.now() - last.time < PRESS_LASTS_MS ? last.element : null
    if (recent) origins.set(surface, recent)
    setInsets(surface, visibleBox(recent))
  }

  function closed(node: HTMLElement, before: Node | null): void {
    const surface = surfaceOf(node)
    if (!surface && !node.matches(FADES)) return
    const positions = [node, ...node.querySelectorAll('*')].map(
      (element) => [element, scrolled.get(element) ?? 0] as const
    )
    const dialog = surface && isDialog(surface) ? surface : null
    const picture = pictureOf(node, document.body, before)
    pictures.add(node)
    for (const [element, top] of positions) if (top > 0) element.scrollTop = top
    if (dialog) setInsets(dialog, visibleBox(origins.get(dialog)))
    picture.leave(surface ?? node, surface ? 'chrome-shrink' : 'chrome-fade-out')
  }

  useMutationObserver(
    document.body,
    (records) => {
      if (!animationsEnabled.value || document.hidden) return
      for (const record of records) {
        for (const node of record.addedNodes)
          if (node instanceof HTMLElement && node.isConnected && !pictures.has(node)) opened(node)
        for (const node of record.removedNodes)
          if (node instanceof HTMLElement && !node.isConnected && !pictures.has(node))
            closed(node, record.nextSibling)
      }
    },
    { childList: true }
  )
}
