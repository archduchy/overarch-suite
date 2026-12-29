// The window itself. Windows draws its shadow and round corners, moves, sizes and snaps it, and shows
// its motion when it changes size at once; only the title bar is gone, whose place the page has.
'use strict'
const { BrowserWindow, screen } = require('electron')

const { note } = require('./notes.cjs')
const { openingBounds, writePlace } = require('./place.cjs')

const LEAST = { minWidth: 800, minHeight: 500 }
/** The page's own bar in both looks, behind the page until it has drawn itself; and the thin edge. */
const BACK = { dark: '#0a0a0c', light: '#f5f5f7' }
const EDGE = { dark: '#2a2a33', light: '#d1d1d6' }
/** A window that has nothing to show yet comes up after this, in the page's color. */
const FIRST_PICTURE_MS = 1500
/** Windows' messages for a press on what it takes for a title bar. */
const BAR_PRESSES = [0xa1, 0xa4]
const BAR = 2

const lookOf = (place) => (place.isLight ? 'light' : 'dark')

/** `tell` gets the window's state each time it changes, `toPage` what the preload script does in the page. */
function createFrame({ order, place, webPreferences, tell, toPage }) {
  const areas = screen.getAllDisplays().map((display) => display.workArea)
  const bounds = openingBounds(place.rect, areas, screen.getPrimaryDisplay().workArea)
  const window = new BrowserWindow({
    ...LEAST,
    ...bounds,
    frame: false,
    show: false,
    title: order.name,
    icon: order.icon,
    backgroundColor: BACK[lookOf(place)],
    accentColor: EDGE[lookOf(place)],
    // Never seen, never active and without a taskbar button in a trial.
    ...(order.isQuiet ? { opacity: 0, focusable: false, skipTaskbar: true } : {}),
    webPreferences
  })
  // A window made on a screen with another scaling than the main one gets the wrong size at first.
  window.setBounds(bounds)
  if (order.isQuiet) window.setIgnoreMouseEvents(true)
  // Pinning the window pins the starter, not this program.
  window.setAppDetails({
    appId: order.appId,
    appIconPath: order.icon,
    appIconIndex: 0,
    relaunchCommand: `"${order.starter}"`,
    relaunchDisplayName: order.name
  })
  let isShown = false
  /** Its place outside full screen. */
  let known = { rect: bounds, isMaximized: place.isMaximized }

  const state = () => ({
    tell: 'state',
    maximized: window.isMaximized(),
    full: window.isFullScreen(),
    // Windows shows the change itself, so the page never draws out of sight first.
    hidden: false
  })

  const remember = () => {
    if (window.isDestroyed() || window.isFullScreen() || !isShown) return
    if (!window.isMinimized()) known = { rect: window.getNormalBounds(), isMaximized: window.isMaximized() }
  }

  function savePlace() {
    remember()
    Object.assign(place, known)
    try {
      writePlace(order.place, place, screen, window)
    } catch (error) {
      // It opens where it was the time before.
      note(error)
    }
  }

  // A press on the bar goes to Windows and not to the page, which closes its menus by it.
  for (const press of BAR_PRESSES) {
    window.hookWindowMessage(press, (part) => {
      if (part.readUInt32LE() !== BAR) return
      const at = screen.getCursorScreenPoint()
      const { x, y } = window.getContentBounds()
      toPage('emboss-press', { x: at.x - x, y: at.y - y })
    })
  }

  for (const event of ['maximize', 'unmaximize', 'enter-full-screen', 'leave-full-screen', 'restore']) {
    window.on(event, () => {
      remember()
      tell(state())
    })
  }
  // The runtime leaves a part of the page that filled the screen as large as the window.
  window.on('leave-full-screen', () => toPage('emboss-shrink'))
  for (const event of ['moved', 'resized']) window.on(event, savePlace)

  return {
    window,
    state,
    savePlace,
    show() {
      if (isShown || window.isDestroyed()) return
      isShown = true
      if (order.isQuiet) window.showInactive()
      if (place.isMaximized) window.maximize()
      if (order.isQuiet) return
      window.show()
      window.focus()
    },
    /** Shows it with its first picture, or without one when that takes long. */
    showWhenDrawn() {
      const show = () => {
        clearTimeout(waiting)
        this.show()
      }
      const waiting = setTimeout(show, FIRST_PICTURE_MS)
      window.once('ready-to-show', show)
    },
    bringForward() {
      if (order.isQuiet || window.isDestroyed()) return
      if (window.isMinimized()) window.restore()
      window.show()
      window.focus()
    },
    minimize() {
      window.minimize()
    },
    zoom() {
      if (window.isFullScreen()) window.setFullScreen(false)
      else if (window.isMaximized()) window.unmaximize()
      else window.maximize()
    },
    toggleFull() {
      window.setFullScreen(!window.isFullScreen())
    },
    setLook(isLight) {
      if (isLight === place.isLight) return
      place.isLight = isLight
      window.setBackgroundColor(BACK[lookOf(place)])
      window.setAccentColor(EDGE[lookOf(place)])
      savePlace()
    },
    /** Out of sight for good; the page still has to say goodbye. */
    close() {
      savePlace()
      window.hide()
    }
  }
}

module.exports = { BACK, createFrame, lookOf }
