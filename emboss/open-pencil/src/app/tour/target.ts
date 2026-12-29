import type { Rect } from '@open-pencil/scene-graph/primitives'
import { testIdSelector } from '@open-pencil/vue/testing'

import type { EditorStore } from '@/app/editor/session'
import { focusTarget, isShown, shownPlace } from '@/app/shell/reveal'

import { isPickedAlone, type TourTarget } from './steps'

/** Less than this of a target in view is as good as none of it. */
const ENOUGH = 6

function rectOf(element: Element): Rect {
  const { x, y, width, height } = element.getBoundingClientRect()
  return { x, y, width, height }
}

function common(a: Rect, b: Rect): Rect {
  const x = Math.max(a.x, b.x)
  const y = Math.max(a.y, b.y)
  return {
    x,
    y,
    width: Math.min(a.x + a.width, b.x + b.width) - x,
    height: Math.min(a.y + a.height, b.y + b.height) - y
  }
}

/** The part of an element that what it scrolls in leaves to be seen. */
function seenRect(element: HTMLElement): Rect {
  let seen = common(rectOf(element), {
    x: 0,
    y: 0,
    width: window.innerWidth,
    height: window.innerHeight
  })
  for (let at = element.parentElement; at; at = at.parentElement) {
    if (getComputedStyle(at).overflowY !== 'visible') seen = common(seen, rectOf(at))
  }
  return seen
}

/** The canvas the person works on: the one of the pane in use, when the view is split. */
export function practiceCanvas(store: EditorStore): HTMLElement | null {
  const all = [...document.querySelectorAll<HTMLElement>(testIdSelector('canvas-element'))]
  const shown = all.filter(isShown)
  return (
    shown.find(({ dataset }) => dataset.paneId === store.activePaneId.value) ?? shown.at(0) ?? null
  )
}

/** Where a layer is in the window, as far as its canvas shows it. */
export function layerRect(store: EditorStore, id: string): Rect | null {
  const canvas = practiceCanvas(store)
  const layer = store.graph.getNode(id)
  if (!canvas || !layer?.visible) return null
  const { zoom, panX, panY } = store.state
  const at = store.graph.getAbsolutePosition(id)
  const frame = rectOf(canvas)
  return common(
    {
      x: frame.x + at.x * zoom + panX,
      y: frame.y + at.y * zoom + panY,
      width: layer.width * zoom,
      height: layer.height * zoom
    },
    frame
  )
}

/** Whether the panel is about the target's own layer; it shows another one's places just the same. */
export function isAboutTarget(store: EditorStore, target: TourTarget): boolean {
  return 'layer' in target || !target.picked || isPickedAlone(store, target.picked)
}

/** Where the target is in the window as it shows right now, or null while it is out of sight. */
export function targetRect(store: EditorStore, target: TourTarget): Rect | null {
  let rect: Rect | null
  if ('layer' in target) rect = layerRect(store, target.layer)
  else {
    const place = isAboutTarget(store, target)
      ? target.places.map(shownPlace).find((element) => element !== null)
      : null
    rect = place ? seenRect(place) : null
  }
  return rect && rect.width >= ENOUGH && rect.height >= ENOUGH ? rect : null
}

/** What floats over the editor: menus, pickers, and the like. */
const OVERLAYS = '[data-reka-popper-content-wrapper]'

/** Whether the target is in a menu or a picker, which lies over everything else in the window. */
export function isInOverlay(target: TourTarget): boolean {
  if ('layer' in target) return false
  const place = target.places.map(shownPlace).find((element) => element !== null)
  return place?.closest(OVERLAYS) != null
}

/** Whether the keyboard's focus is in a target of the panel. */
export function holdsFocus(target: TourTarget): boolean {
  if ('layer' in target) return false
  return target.places.some((place) => shownPlace(place)?.contains(document.activeElement))
}

function rectsOf(selector: string): Rect[] {
  return [...document.querySelectorAll(selector)]
    .map(rectOf)
    .filter(({ width, height }) => width > 0 && height > 0)
}

/** The app's notices, such as the one about what this browser cannot do, over the editor. */
const NOTICES = '[data-slot=banner]'
/** What floats over the editor, which the card leaves uncovered where it can. */
export function floatingRects(): Rect[] {
  return rectsOf(`${OVERLAYS}, [data-canvas-obstacle], ${NOTICES}`)
}

/** Between a target and the notice it was moved out from under. */
const NOTICE_GAP = 12

/**
 * Scrolls a place in the panel out from under a notice that covers it. At the end of the panel
 * there is nothing left to scroll, so it gets that much more room below until `signal` aborts.
 */
export function clearOfNotices(target: TourTarget, signal: AbortSignal): void {
  if ('layer' in target) return
  const place = target.places.map(shownPlace).find((element) => element !== null)
  const scroller = place && scrollerOf(place)
  if (!scroller) return
  const at = rectOf(place)
  const over = rectsOf(NOTICES).filter((notice) => {
    const { width, height } = common(notice, at)
    return width > 0 && height > 0
  })
  if (over.length === 0) return
  const end = over.reduce((top, { y }) => Math.min(top, y), over[0].y) - NOTICE_GAP
  // Never past the top of the panel, where it would be out of sight again.
  const by = Math.min(at.y + at.height - end, at.y - rectOf(scroller).y)
  if (by <= 0) return
  const missing = by - (scroller.scrollHeight - scroller.clientHeight - scroller.scrollTop)
  if (missing > 0) {
    const { paddingBottom } = scroller.style
    const room = Number.parseFloat(getComputedStyle(scroller).paddingBottom) + missing
    scroller.style.paddingBottom = `${Math.ceil(room)}px`
    signal.addEventListener('abort', () => (scroller.style.paddingBottom = paddingBottom), {
      once: true
    })
  }
  scroller.scrollTop += by
}

function scrollerOf(element: HTMLElement): HTMLElement | null {
  for (let at = element.parentElement; at; at = at.parentElement) {
    if (/auto|scroll/.test(getComputedStyle(at).overflowY)) return at
  }
  return null
}

/** Whether the target can come back into view, as a layer that was deleted cannot. */
export function canComeBack(store: EditorStore, target: TourTarget): boolean {
  const layer = 'layer' in target ? target.layer : target.picked
  return layer === undefined || store.graph.getNode(layer) !== undefined
}

/** The control in the panel that a step is about, or null for a step about the canvas. */
export function panelControl(store: EditorStore, target?: TourTarget): HTMLElement | null {
  if (!target || 'layer' in target || !isAboutTarget(store, target)) return null
  for (const place of target.control ? [target.control, ...target.places] : target.places) {
    const element = shownPlace(place)
    const control = element && focusTarget(element)
    if (control) return control
  }
  return null
}

/** What the keyboard goes to for a step: its control in the panel, or the canvas for a layer. */
export function targetControl(store: EditorStore, target?: TourTarget): HTMLElement | null {
  return panelControl(store, target) ?? practiceCanvas(store)
}
