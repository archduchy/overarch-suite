import { askWindow, type DragEdge } from './link'
import { onOwnWindowState, ownWindowState } from './state'

import './buttons.css'

const SVG = 'http://www.w3.org/2000/svg'

/** The window's buttons in the order they stand, with the sign each shows under the pointer. */
const BUTTONS = [
  { id: 'minimize', sign: 'M1.3 4h5.4' },
  { id: 'zoom', sign: 'M2 2h3.2L2 5.2zM6 6H2.8L6 2.8z' },
  { id: 'close', sign: 'M1.6 1.6l4.8 4.8M6.4 1.6L1.6 6.4' }
] as const

type ButtonId = (typeof BUTTONS)[number]['id']

const EDGES: readonly DragEdge[] = ['n', 'nw', 'ne']

const buttons = new Map<ButtonId, HTMLButtonElement>()

/** Names the buttons in the interface's language; the app's texts load after them. */
export function nameWindowButtons(names: Record<ButtonId, string>): void {
  for (const [id, button] of buttons) {
    button.title = names[id]
    button.setAttribute('aria-label', names[id])
  }
}

function press(id: ButtonId, event: MouseEvent): void {
  const toFull = id === 'zoom' && (event.altKey || ownWindowState().full)
  askWindow({ ask: toFull ? 'full' : id })
}

function createButton({ id, sign }: (typeof BUTTONS)[number]): HTMLButtonElement {
  const button = document.createElement('button')
  button.type = 'button'
  button.tabIndex = -1
  button.dataset.windowButton = id
  const icon = document.createElementNS(SVG, 'svg')
  icon.setAttribute('viewBox', '0 0 8 8')
  icon.setAttribute('aria-hidden', 'true')
  const path = document.createElementNS(SVG, 'path')
  path.setAttribute('d', sign)
  icon.append(path)
  button.append(icon)
  button.addEventListener('click', (event) => press(id, event))
  buttons.set(id, button)
  return button
}

function createLights(): HTMLElement {
  const lights = document.createElement('div')
  lights.id = 'window-lights'
  lights.append(...BUTTONS.map(createButton))
  // A press leaves the focus where it was, as one on a window's own title bar does.
  lights.addEventListener('mousedown', (event) => event.preventDefault())
  // The light on the glass follows the pointer.
  lights.addEventListener('pointermove', (event) => {
    const box = lights.getBoundingClientRect()
    lights.style.setProperty('--mx', `${event.clientX - box.left}px`)
    lights.style.setProperty('--my', `${event.clientY - box.top}px`)
  })
  return lights
}

/** The window has no border along the top, so its top edge and corners are taken hold of here. */
function createGrip(edge: DragEdge): HTMLElement {
  const grip = document.createElement('div')
  grip.dataset.windowGrip = edge
  grip.addEventListener('mousedown', (event) => {
    if (event.button !== 0) return
    event.preventDefault()
    askWindow({ ask: 'drag', edge })
  })
  return grip
}

/** What the stylesheet and the app's own layout read of the window, on the page's root. */
function showState(): void {
  const { full, maximized } = ownWindowState()
  const root = document.documentElement
  const shown = full ? 'full' : 'window'
  root.dataset.ownWindow = document.fullscreenElement ? 'element' : shown
  root.toggleAttribute('data-window-maximized', maximized)
}

/**
 * Draws the window's buttons and grips on the page itself, beside the app: they are there while the
 * app starts, over a notice in its place, and over every dialog and screen that covers the bar.
 */
export function drawWindowButtons(): void {
  const layer = document.createElement('div')
  layer.id = 'window-layer'
  layer.dir = 'ltr'
  // Not a part the window is moved by, and a press on it does not count as one outside a dialog.
  layer.dataset.tauriDragRegion = 'false'
  // A notice in the app's place has no bar to move the window by.
  const strip = document.createElement('div')
  strip.dataset.windowStrip = ''
  strip.dataset.tauriDragRegion = 'deep'
  layer.append(strip, ...EDGES.map(createGrip), createLights())
  document.body.append(layer)
  nameWindowButtons({ minimize: 'Minimize', zoom: 'Maximize', close: 'Close' })

  const showFocus = () => layer.toggleAttribute('data-inactive', !document.hasFocus())
  window.addEventListener('focus', showFocus)
  window.addEventListener('blur', showFocus)
  showFocus()
  onOwnWindowState(showState)
  document.addEventListener('fullscreenchange', showState)
  showState()
}
