import { nextTick } from 'vue'

import type { EditorMode } from './mode'

/** What takes the focus when switching removes the control that had it. */
const LANDING: Record<EditorMode, string> = {
  simple: '[data-test-id="simple-show-everything"]',
  full: '[data-test-id="properties-panel"] [role="tab"][data-state="active"]'
}

/**
 * Keeps a keyboard user's place across a switch: a focused control that the other editor does not
 * have hands the focus to the head of the right panel.
 */
export async function switchKeepingFocus(mode: EditorMode, change: () => void): Promise<void> {
  const before = typeof document === 'undefined' ? null : document.activeElement
  change()
  if (!before || before === document.body) return
  // Only now is there an update to wait for.
  await nextTick()
  if (before.isConnected || document.activeElement !== document.body) return
  const landings = document.querySelectorAll<HTMLElement>(LANDING[mode])
  // Another open document's panel is kept, hidden.
  ;[...landings].find((element) => element.getClientRects().length > 0)?.focus()
}
