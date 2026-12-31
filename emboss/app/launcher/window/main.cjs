// The window of Emboss, and the same program without one for Claude's editor. It shows the page of
// Emboss's own server on this PC and nothing else; the server starts it with an order (`order.cjs`).
'use strict'
const { EXIT, check, readLine, say, whenServerIsGone } = require('./order.cjs')
const { app, BrowserWindow, Menu, dialog, ipcMain, screen } = require('electron')
const path = require('node:path')

const { BACK, createFrame, lookOf } = require('./frame.cjs')
const { sayGoodbye } = require('./goodbye.cjs')
const { browserKeys, contextMenu } = require('./keys.cjs')
const { followClicks, openOutside } = require('./links.cjs')
const { note, noteIn } = require('./notes.cjs')
const { guardPermissions } = require('./permissions.cjs')
const { readPlace } = require('./place.cjs')
const { guardRequests } = require('./proof.cjs')
const { take } = require('./profile.cjs')
const { setSwitches } = require('./switches.cjs')
const { takeDownloads } = require('./downloads.cjs')

const HIDDEN_SIZE = { width: 1500, height: 950 }
const POPUP_SIZE = { width: 1100, height: 720 }
/** How long a page may take to answer that the person wants to close the window. */
const ANSWER_MS = 5000
/** How long it may take to say goodbye, which saves unsaved work for the next start, until all is over. */
const GOODBYE_MS = 4000
/** How much of that its databases may take to write it. */
const WRITE_MS = 2500
/** How long small settings, which are in no database, get to reach the disk. */
const SETTLE_MS = 700
/** A page that keeps ending is not loaded again and again. */
const MOST_CRASHES = 3
const CRASH_MS = 60_000
/** The runtime wants an address for the spelling lists it would fetch; nothing answers at this one. */
const NOWHERE = 'http://127.0.0.1:9/'

const originOf = (address) => {
  try {
    return new URL(address).origin
  } catch {
    return null
  }
}

let order = null
let profile = ''
try {
  profile = app.commandLine.getSwitchValue('user-data-dir')
  if (!path.isAbsolute(profile)) throw new Error('no profile')
  order = check(readLine())
} catch (error) {
  say(`failed ${error.message}`)
  process.exit(EXIT.badOrder)
}

noteIn(path.dirname(order.place))
let hasStarted = false
process.on('uncaughtException', (error) => {
  note(error)
  if (!hasStarted) fail(error.message)
})
process.on('unhandledRejection', note)

function fail(text) {
  say(`failed ${String(text).replaceAll(/\s+/g, ' ')}`)
  app.exit(EXIT.broken)
}

setSwitches(app.commandLine, order)
app.enableSandbox()
app.setName(order.name)
app.setAppUserModelId(order.appId)
// Sites a person signs in at see an ordinary browser.
app.userAgentFallback = app.userAgentFallback.replace(/ \S+(?= Chrome\/)/g, '').replace(/ Electron\/\S+/, '')
Menu.setApplicationMenu(null)

if (take(app, profile, order.isHidden)) app.whenReady().then(start).catch((error) => {
  note(error)
  fail(error.message)
})
else app.exit(EXIT.inUse)

function start() {
  const place = readPlace(order.place, order.firstPlace, screen)
  const webPreferences = {
    contextIsolation: true,
    sandbox: true,
    nodeIntegration: false,
    webviewTag: false,
    navigateOnDragDrop: false,
    // It draws on while it is covered.
    backgroundThrottling: false,
    disableDialogs: order.isHidden || order.isQuiet,
    devTools: false
  }
  const frame = order.isHidden ? null : createFrame({
    order,
    place,
    webPreferences: {
      ...webPreferences,
      preload: path.join(__dirname, 'preload.cjs'),
      additionalArguments: [`--emboss-origin=${order.origin}`]
    },
    tell,
    toPage: (channel, value) => hears && !page.isDestroyed() && page.send(channel, value)
  })
  const window = frame?.window ?? new BrowserWindow({
    ...HIDDEN_SIZE,
    useContentSize: true,
    frame: false,
    show: false,
    title: order.name,
    webPreferences
  })
  const page = window.webContents
  const { session } = page

  /** Whether the page listens, whether a question of its is open, and whether it is on its way out. */
  let hears = false
  let isLeaving = false
  let answerTimer = null
  let crashes = []

  const parentOf = (contents) => (contents && BrowserWindow.fromWebContents(contents)) ?? window
  const isOurs = (contents) => originOf(contents?.getURL()) === order.origin

  function tell(message) {
    if (hears && !page.isDestroyed()) page.send('emboss', message)
  }

  // ---- closing

  function askToClose() {
    if (isLeaving) return
    // Nothing that could have a question.
    if (!hears || page.isCrashed()) return leave()
    tell({ tell: 'close' })
    answerTimer ??= setTimeout(askWithoutPage, ANSWER_MS)
  }

  function stopWaiting() {
    clearTimeout(answerTimer)
    answerTimer = null
  }

  async function askWithoutPage() {
    let response = 0
    if (!order.isQuiet) {
      frame.bringForward()
      const answer = await dialog.showMessageBox(window, {
        type: 'warning',
        title: order.name,
        message: 'Emboss is busy and does not answer. Close it anyway?',
        detail: 'Unsaved changes are offered again the next time you open it.',
        buttons: ['Close', 'Wait'],
        defaultId: 1,
        cancelId: 1,
        noLink: true
      })
      response = answer.response
    }
    // The page may have answered meanwhile.
    if (answerTimer === null) return
    answerTimer = null
    if (response === 0) leave()
  }

  /** Closes the page as a browser closes a tab, so that it can put unsaved work aside. */
  function leave(code = EXIT.usual) {
    if (isLeaving) return
    isLeaving = true
    stopWaiting()
    frame?.close()
    const end = () => app.exit(code)
    const latest = setTimeout(end, GOODBYE_MS)
    window.once('closed', () => {
      clearTimeout(latest)
      session.flushStorageData()
      setTimeout(end, SETTLE_MS)
    })
    for (const other of BrowserWindow.getAllWindows()) if (other !== window) other.destroy()
    if (page.isCrashed()) return end()
    void sayGoodbye(page, WRITE_MS).then((isSaid) => {
      if (window.isDestroyed()) return
      // Without closing it as well, for that would be a second goodbye.
      if (isSaid || page.isCrashed()) window.destroy()
      else window.close()
    })
  }

  window.on('close', (event) => {
    if (isLeaving) return
    event.preventDefault()
    if (frame) askToClose()
    else leave()
  })
  // Windows is shutting down or the person signs out; nothing may hold that up.
  window.on('query-session-end', () => frame?.savePlace())

  // ---- what the page asks of its window

  const asks = {
    hello() {
      hears = true
      tell(frame.state())
    },
    minimize: () => frame.minimize(),
    zoom: () => frame.zoom(),
    full: () => frame.toggleFull(),
    close: askToClose,
    look: ({ light }) => frame.setLook(light === true),
    wait() {
      stopWaiting()
      frame.bringForward()
    },
    stay: stopWaiting,
    leave: () => leave()
  }
  // `drag` and `drawn` need no answer here: Windows moves the window and shows its changes of size.
  if (frame) {
    ipcMain.on('emboss', (event, message) => {
      const isPage = event.sender === page && event.senderFrame === page.mainFrame
      if (!isPage || originOf(event.senderFrame.url) !== order.origin || isLeaving) return
      if (Object.hasOwn(asks, message?.ask)) asks[message.ask](message)
    })
  }

  // ---- the page

  page.on('did-navigate', (_event, address, status) => {
    hears = false
    if (hasStarted || originOf(address) !== order.origin) return
    if (status >= 400) return fail(`the page answered ${status}`)
    hasStarted = true
    say(`ready ${process.pid}`)
  })
  page.on('did-fail-load', (_event, code, text, _address, isMainFrame) => {
    // -3: another page was asked for meanwhile.
    if (isMainFrame && code !== -3 && !hasStarted) fail(text || `the page did not load (${code})`)
  })
  page.on('render-process-gone', (_event, { reason, exitCode }) => {
    if (reason === 'clean-exit' || isLeaving) return
    note(`the page ended: ${reason} (${exitCode})`)
    if (order.isHidden) return app.exit(EXIT.crashed)
    hears = false
    stopWaiting()
    const now = Date.now()
    crashes = [...crashes.filter((then) => now - then < CRASH_MS), now]
    if (crashes.length > MOST_CRASHES) leave(EXIT.crashed)
    // Not from within the event, where the runtime still has the ended page in hand.
    else setImmediate(() => !page.isDestroyed() && page.reload())
  })

  app.on('web-contents-created', (_event, contents) => guard(contents))
  guard(page)

  function guard(contents) {
    const isPage = contents === page
    followClicks(contents)
    contents.on('will-attach-webview', (event) => event.preventDefault())
    const stay = (event) => {
      const isWeb = /^https?:|^about:blank$/.test(event.url)
      // A second window may sign in elsewhere; Emboss's own window stays with Emboss.
      if (event.isMainFrame === false || (isPage ? originOf(event.url) === order.origin : isWeb)) return
      event.preventDefault()
      if (isPage && !order.isHidden) openOutside(contents, event.url, order.isQuiet)
    }
    contents.on('will-navigate', stay)
    contents.on('will-redirect', stay)
    contents.on('will-prevent-unload', (event) => {
      if (isLeaving || order.isHidden || order.isQuiet || !shouldStay(contents)) event.preventDefault()
    })
    contents.on('select-client-certificate', (event, _address, _list, answer) => {
      event.preventDefault()
      answer()
    })
    contents.on('context-menu', (_event, about) => {
      if (order.isHidden || order.isQuiet) return
      contextMenu(contents, about)?.popup({ window: parentOf(contents) })
    })
    contents.setWindowOpenHandler(({ url, features }) => {
      if (order.isHidden) return { action: 'deny' }
      const isOwn = isOurs(contents) && (url === '' || url === 'about:blank' || originOf(url) === order.origin)
      if (!isOwn) {
        openOutside(contents, url, order.isQuiet)
        return { action: 'deny' }
      }
      return {
        action: 'allow',
        overrideBrowserWindowOptions: {
          ...(/\bwidth=/.test(features) ? {} : POPUP_SIZE),
          // As a browser counts it: the page, without the frame.
          useContentSize: true,
          frame: true,
          title: order.name,
          icon: order.icon,
          backgroundColor: BACK[lookOf(place)],
          autoHideMenuBar: false,
          ...(order.isQuiet ? { opacity: 0, focusable: false, skipTaskbar: true, show: false } : {}),
          webPreferences
        }
      }
    })
    contents.on('did-create-window', (popup) => followPopup(popup))
  }

  /** The browser's question about a page that is reloaded with something unsaved in it. */
  function shouldStay(contents) {
    return dialog.showMessageBoxSync(parentOf(contents), {
      type: 'question',
      title: order.name,
      message: 'Leave without saving?',
      detail: 'Changes you made may not be saved.',
      buttons: ['Leave', 'Stay'],
      defaultId: 1,
      cancelId: 1,
      noLink: true
    }) === 1
  }

  function followPopup(popup) {
    // It opens unseen, so the person's clicks go to what is behind it.
    if (order.isQuiet) {
      popup.setIgnoreMouseEvents(true)
      popup.showInactive()
    }
    const [width, height] = popup.getContentSize()
    popup.setMenu(browserKeys({ close: () => popup.close(), hasOwnFrame: true }))
    popup.setMenuBarVisibility(false)
    // Hiding the menu gives its room to the page.
    popup.setContentSize(width, height)
    // A page of someone else's must not look like one of Emboss's.
    popup.on('page-title-updated', (event, title) => {
      if (isOurs(popup.webContents)) return
      event.preventDefault()
      popup.setTitle(`${hostOf(popup.webContents.getURL())} - ${title}`)
    })
  }

  const hostOf = (address) => {
    try {
      return new URL(address).host || 'about:blank'
    } catch {
      return address
    }
  }

  // ---- the browser's part

  session.setSpellCheckerDictionaryDownloadURL(NOWHERE)
  guardPermissions(session, { order, place, save: () => frame?.savePlace(), parentOf })
  takeDownloads(session, { order, isOurs, tell })
  if (order.isHidden) page.setAudioMuted(true)
  else window.setMenu(browserKeys({ close: askToClose }))

  whenServerIsGone(() => {
    // With a window the server may stop reading; the window lives on.
    if (order.isHidden) leave()
  })
  app.on('window-all-closed', () => {
    if (!isLeaving) app.exit(EXIT.usual)
  })

  frame?.showWhenDrawn()
  void guardRequests(session, order).then(() => page.loadURL(order.url)).catch(note)
}
