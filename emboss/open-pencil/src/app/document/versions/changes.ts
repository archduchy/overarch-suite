import { createEventHook } from '@vueuse/core'

/** Tells every window that some document's versions changed, so an open list reads them again. */
const CHANNEL = 'open-pencil-versions'

const changedHere = createEventHook()

export function announceVersionsChanged(): void {
  void changedHere.trigger(undefined)
  if (typeof BroadcastChannel === 'undefined') return
  const channel = new BroadcastChannel(CHANNEL)
  channel.postMessage('changed')
  channel.close()
}

/** Hears versions change in this window or another; returns a function that stops listening. */
export function onVersionsChanged(changed: () => void): () => void {
  const { off } = changedHere.on(changed)
  const channel = typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel(CHANNEL)
  if (channel) channel.onmessage = changed
  return () => {
    off()
    channel?.close()
  }
}
