import { drawWindowButtons } from './buttons'
import { startWindowDrag } from './drag'
import { isOwnWindow } from './link'
import { startWindowMessages } from './messages'

/**
 * Makes the page the frame of Emboss's own window. It runs before anything of the app loads, so a
 * page that is still starting, or shows a notice instead of the app, can be moved and closed too.
 */
export function startOwnWindow(): void {
  if (!isOwnWindow()) return
  startWindowMessages()
  drawWindowButtons()
  startWindowDrag()
}
