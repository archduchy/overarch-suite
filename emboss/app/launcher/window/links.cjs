// Where the pages may go. The window shows Emboss and nothing else; a link to elsewhere opens in the
// person's own browser, and only when they clicked it.
'use strict'
const { shell } = require('electron')

const { note } = require('./notes.cjs')

const OUTSIDE = new Set(['http:', 'https:', 'mailto:'])
/** As long as a browser takes a click for the reason of what a page does next. */
const CLICK_MS = 5000
const PRESSES = new Set(['mouseDown', 'mouseUp', 'keyDown', 'rawKeyDown', 'touchEnd', 'gestureTap'])

const clicks = new WeakMap()

/** Follows the person's own clicks and keys, which no script of the page can make up. */
function followClicks(contents) {
  contents.on('input-event', (_event, input) => {
    if (PRESSES.has(input.type)) clicks.set(contents, Date.now())
  })
}

/** One click opens one link. In a trial nothing opens on the person's screen; it is only noted. */
function openOutside(contents, address, isQuiet) {
  const isAsked = Date.now() - (clicks.get(contents) ?? 0) < CLICK_MS
  let target = null
  try {
    target = new URL(address)
  } catch {
    // Not an address.
  }
  if (!isAsked || !target || !OUTSIDE.has(target.protocol)) return false
  clicks.delete(contents)
  if (isQuiet) note(`outside: ${target.href}`)
  else shell.openExternal(target.href).catch(note)
  return true
}

module.exports = { followClicks, openOutside }
