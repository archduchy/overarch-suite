/**
 * The page's side of Emboss's own window, which has no title bar: the page
 * draws the window's buttons and asks the window to move, close, and fill the screen. In a browser
 * and in the Tauri build nothing here does anything. It depends on nothing, since the boot splash
 * inlines what it uses of it (`src/splash/theme.ts`).
 */

/** Where a drag takes hold: the whole window, or an edge the window has no border of its own on. */
export type DragEdge = 'move' | 'n' | 'nw' | 'ne'

export type WindowAsk =
  /** The page listens from now on; the window answers with its state. */
  | { ask: 'hello' }
  | { ask: 'minimize' }
  /** To the largest size and back; out of full screen when it is on. */
  | { ask: 'zoom' }
  /** Into full screen or out of it. */
  | { ask: 'full' }
  /** As the red button does; the window comes back with `{ tell: 'close' }`. */
  | { ask: 'close' }
  | { ask: 'drag'; edge: DragEdge }
  /** The page has painted at this size, in device pixels, so the window may show itself again. */
  | { ask: 'drawn'; width: number; height: number; full: boolean }
  | { ask: 'look'; light: boolean }
  /** The answers to `{ tell: 'close' }`: a question is open, the window stays, or it goes. */
  | { ask: 'wait' }
  | { ask: 'stay' }
  | { ask: 'leave' }

/** What the window's preload script puts on the page before any other script runs. */
export interface OwnWindowLink {
  ask(message: WindowAsk): void
  /** Calls back with everything the window tells, for as long as the page is open. */
  listen(callback: (told: unknown) => void): void
}

/** Whether the page is in Emboss's own window. */
export function isOwnWindow(): boolean {
  return 'window' in globalThis && window.embossWindow !== undefined
}

/** Sends a request to the window; does nothing anywhere else. */
export function askWindow(ask: WindowAsk): void {
  if ('window' in globalThis) window.embossWindow?.ask(ask)
}

/** Hears what the window tells: its state, and its wish to close. Called once. */
export function hearWindow(callback: (told: unknown) => void): void {
  window.embossWindow?.listen(callback)
}
