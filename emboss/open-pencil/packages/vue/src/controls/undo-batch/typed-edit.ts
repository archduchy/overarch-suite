import { tryOnScopeDispose } from '@vueuse/core'

type EndListener = (cancelled: boolean) => void

/** Those holding a typed edit's step open, the outermost first. */
const listeners: EndListener[] = []
let endCurrent: EndListener | null = null

/**
 * Notes that a value is being typed in a field, whose changes show live with every key and are one
 * undo step, however slowly they are typed. Returns what ends the edit: kept, or put back. One
 * field has focus at a time, so a new edit ends one still open.
 */
export function beginTypedEdit(): EndListener {
  endCurrent?.(false)
  const end: EndListener = (cancelled) => {
    if (endCurrent !== end) return
    // The innermost first, as a colour's picker inside a paint's: what it puts back passes through
    // the one around it, which must still know the edit as typed.
    try {
      for (const listener of listeners.toReversed()) listener(cancelled)
    } finally {
      endCurrent = null
    }
  }
  endCurrent = end
  return end
}

export function isTypedEditOpen(): boolean {
  return endCurrent !== null
}

/** Calls `listener` when a typed edit ends, until the scope it is called in is disposed. */
export function onTypedEditEnd(listener: EndListener): void {
  listeners.push(listener)
  tryOnScopeDispose(() => {
    listeners.splice(listeners.indexOf(listener), 1)
  })
}
