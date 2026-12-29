/** Keys the playhead and the rows move by. */
const NAVIGATION_KEYS = new Set([
  'ArrowLeft',
  'ArrowRight',
  'ArrowUp',
  'ArrowDown',
  'Home',
  'End',
  'PageUp',
  'PageDown'
])

/**
 * Keeps a navigation key pressed in the timeline there, so it moves the playhead or the rows
 * rather than nudge or resize the selection on the canvas, whose keys listen on the window. Other
 * shortcuts with a modifier, such as undo, go on.
 */
export function keepNavigationKeys(event: KeyboardEvent) {
  if (!NAVIGATION_KEYS.has(event.code) || event.altKey) return
  const modifier = event.metaKey || event.ctrlKey
  if (!modifier || event.code.startsWith('Arrow')) event.stopPropagation()
}
