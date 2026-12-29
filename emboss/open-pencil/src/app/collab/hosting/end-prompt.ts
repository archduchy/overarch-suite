import { shallowRef } from 'vue'

import { guestsOn } from './boards'

/** The question before hosting ends while people are on the board. */
export interface EndHostingPrompt {
  /** Whether the document closes too, or only the hosting stops. */
  readonly action: 'close' | 'stop'
  readonly guests: number
}

export const endHostingPrompt = shallowRef<EndHostingPrompt | null>(null)
let answerPrompt: ((agreed: boolean) => void) | null = null

export function answerEndHosting(agreed: boolean): void {
  const answer = answerPrompt
  answerPrompt = null
  endHostingPrompt.value = null
  answer?.(agreed)
}

/** Asks before cutting off the guests of these documents; true at once when there are none. */
export async function confirmEndHosting(
  stores: readonly object[],
  action: EndHostingPrompt['action']
): Promise<boolean> {
  const guests = guestsOn(stores)
  if (guests === 0) return true
  // A second request takes the question over, and the first one counts as answered with no.
  answerEndHosting(false)
  return new Promise((resolve) => {
    answerPrompt = resolve
    endHostingPrompt.value = { action, guests }
  })
}
