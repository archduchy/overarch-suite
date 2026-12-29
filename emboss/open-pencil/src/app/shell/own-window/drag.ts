import type { Vector } from '@open-pencil/scene-graph/primitives'

import { askWindow } from './link'
import { ownWindowState } from './state'

/** How far the pointer goes before a press becomes a drag, in pixels. */
const DRAG_THRESHOLD_PX = 3

/** The attribute that marks a part of the page the window is moved by, as Tauri names it. */
const REGION = 'data-tauri-drag-region'

const CONTROL_SELECTOR =
  'button, input, select, textarea, a, label, summary, [role="tab"], [role="tablist"], [contenteditable]'

/**
 * Whether the window moves by this spot: a free part of a region marked `deep`, or a region marked
 * otherwise itself. The nearest mark decides, and `false` keeps a part out.
 */
function movesWindow(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false
  const region = target.closest(`[${REGION}]`)
  if (!region) return false
  const depth = region.getAttribute(REGION)
  if (depth === 'false' || (depth !== 'deep' && region !== target)) return false
  const control = target.closest(CONTROL_SELECTOR)
  return !control || !region.contains(control)
}

let held = false

/** Whether the pointer is down on the page, as during a drag on the canvas. */
export function isPointerHeld(): boolean {
  return held
}

function followPointer(): void {
  // Before anything on the page can keep the event to itself.
  const follow = (event: PointerEvent) => {
    held = event.type === 'pointerdown'
  }
  for (const type of ['pointerdown', 'pointerup', 'pointercancel'] as const)
    window.addEventListener(type, follow, { capture: true })
}

/** Lets the free parts of the marked regions move the window, and a double click there zoom it. */
export function startWindowDrag(): void {
  followPointer()
  let pressed: Vector | null = null
  document.addEventListener('mousedown', (event) => {
    const { target, button, screenX: x, screenY: y } = event
    pressed = button === 0 && movesWindow(target) ? { x, y } : null
  })
  document.addEventListener('mousemove', (event) => {
    if (!pressed) return
    // Let go outside the page, where nothing says so.
    if ((event.buttons & 1) === 0) pressed = null
    if (!pressed || ownWindowState().full) return
    const moved = Math.abs(event.screenX - pressed.x) + Math.abs(event.screenY - pressed.y)
    if (moved <= DRAG_THRESHOLD_PX) return
    // The window has the pointer from here on, and the page never hears it let go.
    pressed = null
    held = false
    askWindow({ ask: 'drag', edge: 'move' })
  })
  document.addEventListener('mouseup', () => {
    pressed = null
  })
  document.addEventListener('dblclick', (event) => {
    if (event.button === 0 && movesWindow(event.target)) askWindow({ ask: 'zoom' })
  })
}
