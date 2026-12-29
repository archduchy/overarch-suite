// All that passes between the page and its window: the page can ask for what a title bar does, and
// hears of the window's state. It is only there for Emboss's own page, in the window's main frame.
'use strict'
const { contextBridge, ipcRenderer, webFrame } = require('electron')

const ORIGIN = '--emboss-origin='
const origin = process.argv.find((word) => word.startsWith(ORIGIN))?.slice(ORIGIN.length)

const REGION = 'data-tauri-drag-region'
/** As the page tells them apart (`own-window/drag.ts`). */
const CONTROLS =
  'button, input, select, textarea, a, label, summary, [role="tab"], [role="tablist"], [contenteditable]'
/** What opens over the bar. */
const OVER = '[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"], [data-reka-popper-content-wrapper]'

/**
 * The parts of the page that are the title bar for Windows, which then moves, snaps and zooms the
 * window by them and shows its menu there. The edges are Windows' own too.
 */
const BAR = `
  [${REGION}="false"], [${REGION}="false"] *, [${REGION}=""] * { app-region: no-drag }
  [${REGION}=""], [${REGION}="deep"] { app-region: drag }
  [${REGION}="deep"] :is(${CONTROLS}), [${REGION}="deep"] [${REGION}="false"] { app-region: no-drag }
  :is(${OVER}) { app-region: no-drag }
  [data-window-grip] { display: none }`

/** Windows keeps a press on the bar to itself. The page hears of it here, so that its menus close. */
function pressOnBar(spot) {
  const [x, y] = [spot.x, spot.y].map((length) => length / webFrame.getZoomFactor())
  // Under an open menu that keeps the rest of the page from the pointer, this is the page itself.
  const target = document.elementFromPoint(x, y) ?? document.documentElement
  const about = { bubbles: true, composed: true, clientX: x, clientY: y, isPrimary: true, pointerType: 'mouse', view: window }
  target.dispatchEvent(new PointerEvent('pointerdown', { ...about, buttons: 1 }))
  target.dispatchEvent(new PointerEvent('pointerup', about))
  const { activeElement } = document
  // What is typed into a field counts as entered, as with any press beside it.
  if (!activeElement?.closest('[role="dialog"], [role="alertdialog"]')) activeElement?.blur()
}

if (process.isMainFrame && window.location.origin === origin) {
  webFrame.insertCSS(BAR)
  ipcRenderer.on('emboss-press', (_event, spot) => pressOnBar(spot))
  ipcRenderer.on('emboss-shrink', () => {
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {})
  })
  contextBridge.exposeInMainWorld('embossWindow', {
    ask(message) {
      ipcRenderer.send('emboss', message)
    },
    listen(callback) {
      ipcRenderer.on('emboss', (_event, told) => callback(told))
    }
  })
}
