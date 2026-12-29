/** What the window says of itself. */
export interface OwnWindowState {
  maximized: boolean
  full: boolean
  /** Out of sight while it changes its size, until the page has drawn at the new one. */
  hidden: boolean
}

let state: OwnWindowState = { maximized: false, full: false, hidden: false }
const listeners = new Set<(state: OwnWindowState) => void>()

export function ownWindowState(): OwnWindowState {
  return state
}

export function setOwnWindowState(next: OwnWindowState): void {
  state = next
  for (const listener of listeners) listener(next)
}

/** Calls back on every state the window reports, until the returned function is called. */
export function onOwnWindowState(listener: (state: OwnWindowState) => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}
