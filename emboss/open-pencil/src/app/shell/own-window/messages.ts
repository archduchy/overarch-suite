import { BOOT_NOTICE_ID } from '@/app/shell/support/render'

import { askWindow, hearWindow } from './link'
import { ownWindowState, setOwnWindowState } from './state'

/** Long enough for a page that does leave to be gone. */
const STILL_HERE_MS = 1000

let closer: (() => void) | null = null

/**
 * Hands the window's wish to close to the app, which has unsaved work to ask about; the returned
 * function takes it back. Without one, as while the page still starts, the window just closes.
 */
export function onWindowClose(answer: () => void): () => void {
  closer = answer
  return () => {
    if (closer === answer) closer = null
  }
}

function close(): void {
  // A notice in the app's place has no question to show, so nothing could answer it.
  if (closer && !document.getElementById(BOOT_NOTICE_ID)) closer()
  else askWindow({ ask: 'leave' })
}

let drawing = false

/**
 * While the window is out of sight, says after every second frame what size the page has drawn at:
 * the page may hear of the window's new size only after it heard that the window is hidden.
 */
function reportDrawn(): void {
  if (drawing) return
  drawing = true
  requestAnimationFrame(() =>
    requestAnimationFrame(() => {
      drawing = false
      const { full, hidden } = ownWindowState()
      if (!hidden) return
      askWindow({
        ask: 'drawn',
        width: Math.round(window.innerWidth * window.devicePixelRatio),
        height: Math.round(window.innerHeight * window.devicePixelRatio),
        full
      })
      reportDrawn()
    })
  )
}

function hear(told: unknown): void {
  if (typeof told !== 'object' || told === null || !('tell' in told)) return
  if (told.tell === 'close') close()
  if (told.tell !== 'state') return
  setOwnWindowState({
    maximized: 'maximized' in told && told.maximized === true,
    full: 'full' in told && told.full === true,
    hidden: 'hidden' in told && told.hidden === true
  })
  if (ownWindowState().hidden) reportDrawn()
}

/** Starts to listen to the window, and says so. */
export function startWindowMessages(): void {
  hearWindow(hear)
  // The window takes a page that sets out to leave for gone; one told to stay after all must be
  // heard again, or closing would skip its question.
  window.addEventListener('beforeunload', () => {
    setTimeout(() => askWindow({ ask: 'hello' }), STILL_HERE_MS)
  })
  askWindow({ ask: 'hello' })
}
