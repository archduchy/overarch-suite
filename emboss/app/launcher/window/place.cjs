// Where the window was, in which of the two looks, and what the person allowed, for the next start.
// The file has the numbers of the screen's own pixels: `{ rect: [left, top, right, bottom], maximized, light }`.
'use strict'
const fs = require('node:fs')
const path = require('node:path')

const { note } = require('./notes.cjs')

const FIRST = { width: 1500, height: 950 }
/** Bigger or smaller than any real one. */
const LEAST = 200
const MOST = 20_000
/** How much of its top has to be on a screen to take hold of it. */
const GRIP = { side: 40, height: 32 }

function toRect(numbers) {
  if (!Array.isArray(numbers) || numbers.length !== 4 || !numbers.every(Number.isFinite)) return null
  const [left, top, right, bottom] = numbers.map(Math.round)
  const [width, height] = [right - left, bottom - top]
  if (width < LEAST || height < LEAST || width > MOST || height > MOST) return null
  return { x: left, y: top, width, height }
}

/** `first` is the place of the browser's window Emboss was in before, in units of 1/96 inch. */
function readPlace(file, first, screen) {
  let saved = {}
  try {
    saved = JSON.parse(fs.readFileSync(file, 'utf8')) ?? {}
  } catch (error) {
    if (error.code !== 'ENOENT') note(error)
  }
  const place = { rect: null, isMaximized: saved.maximized === true, isLight: saved.light === true, allowed: {} }
  for (const [what, isAllowed] of Object.entries(saved.allowed ?? {})) {
    if (typeof isAllowed === 'boolean') place.allowed[what] = isAllowed
  }
  const own = toRect(saved.rect)
  if (own) return { ...place, rect: screen.screenToDipRect(null, own) }
  const before = toRect(first?.rect)
  return before ? { ...place, rect: before, isMaximized: first.maximized === true } : place
}

function writePlace(file, { rect, isMaximized, isLight, allowed }, screen, window) {
  const pixels = rect && screen.dipToScreenRect(window, rect)
  const all = {
    rect: pixels && [pixels.x, pixels.y, pixels.x + pixels.width, pixels.y + pixels.height],
    maximized: isMaximized,
    light: isLight,
    allowed
  }
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(`${file}.new`, JSON.stringify(all))
  fs.renameSync(`${file}.new`, file)
}

/** Where it opens: as it was, when that can be reached, or as big in the middle of the main screen. */
function openingBounds(rect, areas, main) {
  const canBeReached = (area) =>
    rect.x + rect.width - GRIP.side > area.x && rect.x + GRIP.side < area.x + area.width &&
    rect.y >= area.y - 8 && rect.y + GRIP.height <= area.y + area.height
  if (rect && areas.some(canBeReached)) return rect
  const width = Math.min(rect?.width ?? FIRST.width, main.width)
  const height = Math.min(rect?.height ?? FIRST.height, main.height)
  return {
    x: Math.round(main.x + (main.width - width) / 2),
    y: Math.round(main.y + (main.height - height) / 2),
    width,
    height
  }
}

module.exports = { openingBounds, readPlace, writePlace }
