// What Emboss's own page may do without a question, what it asks the person for, and that every
// other page may do nothing.
'use strict'
const { dialog } = require('electron')

const { note } = require('./notes.cjs')

const ALLOWED = new Set([
  'clipboard-read', 'clipboard-sanitized-write', 'fileSystem', 'fullscreen', 'persistent-storage', 'window-management'
])
const FONTS = new Set(['local-fonts', 'localFonts'])
const QUESTIONS = { audio: 'Emboss wants to use your microphone.', video: 'Emboss wants to use your camera.' }

function guardPermissions(session, { order, place, save, parentOf }) {
  const originOf = (address) => {
    try {
      return new URL(address).origin
    } catch {
      return null
    }
  }
  const mayUse = (permission) => {
    if (FONTS.has(permission)) return !order.refusesFonts
    // The runtime knows no "not asked yet", and the page would take a no for good. So a window may show
    // them, as other programs may; Emboss's own settings and Windows' turn them off.
    if (permission === 'notifications') return !order.isHidden
    return ALLOWED.has(permission)
  }

  session.setPermissionCheckHandler((contents, permission, asking, details) => {
    if (originOf(asking) !== order.origin) return false
    // Files are asked about without a page, and then the runtime says "not the main frame".
    if (contents && details.isMainFrame === false) return false
    if (permission === 'media') return place.allowed[details.mediaType] === true
    return mayUse(permission)
  })

  async function askFor(contents, kinds) {
    for (const kind of kinds) {
      if (place.allowed[kind] !== undefined) continue
      if (order.isQuiet || order.isHidden || !QUESTIONS[kind]) return false
      const { response } = await dialog.showMessageBox(parentOf(contents), {
        type: 'question', title: order.name, message: QUESTIONS[kind],
        detail: 'For a voice call on a board. Emboss remembers your answer.',
        buttons: ['Allow', 'Block'], defaultId: 0, cancelId: 1, noLink: true
      })
      place.allowed[kind] = response === 0
      save()
    }
    return kinds.length > 0 && kinds.every((kind) => place.allowed[kind])
  }

  session.setPermissionRequestHandler((contents, permission, answer, details) => {
    const isOurs = details.isMainFrame && originOf(details.requestingUrl) === order.origin
    if (isOurs && permission === 'media') {
      askFor(contents, details.mediaTypes ?? []).then(answer, (error) => {
        note(error)
        answer(false)
      })
      return
    }
    const isAllowed = isOurs && mayUse(permission)
    if (!isAllowed) note(`refused: ${permission} for ${originOf(details.requestingUrl)}`)
    answer(isAllowed)
  })

  session.setDevicePermissionHandler(() => false)
  session.on('select-hid-device', (event, _details, answer) => refuse(event, answer))
  session.on('select-usb-device', (event, _details, answer) => refuse(event, answer))
  session.on('select-serial-port', (event, _ports, _contents, answer) => refuse(event, answer))
  function refuse(event, answer) {
    event.preventDefault()
    answer('')
  }

  // Folders of Windows and of programs, which a browser keeps pages out of too.
  session.on('file-system-access-restricted', async (_event, { path }, answer) => {
    if (order.isQuiet || order.isHidden) return answer('deny')
    await dialog.showMessageBox(parentOf(null), {
      type: 'info', title: order.name, message: 'Emboss cannot use this place, because it holds system files.',
      detail: `${path}\n\nPick another folder.`, buttons: ['OK'], noLink: true
    })
    answer('tryAgain')
  })
}

module.exports = { guardPermissions }
