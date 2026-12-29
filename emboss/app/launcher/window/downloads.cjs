// Files the page hands out go to the person's own Downloads folder without a question, as in a
// browser, under a name that is not taken yet.
'use strict'
const { app } = require('electron')
const fs = require('node:fs')
const path = require('node:path')

/** On their way, and not on the disk yet. */
const taken = new Set()

function freePath(folder, name) {
  const { name: stem, ext } = path.parse(name)
  for (let number = 0; ; number++) {
    const file = path.join(folder, number === 0 ? name : `${stem} (${number})${ext}`)
    if (!fs.existsSync(file) && !taken.has(file)) return file
  }
}

/** `tell` hears of each one that is done: `{ tell: 'download', name, path, done }`. */
function takeDownloads(session, { order, isOurs, tell }) {
  session.on('will-download', (event, item, contents) => {
    if (order.isHidden || !isOurs(contents)) {
      event.preventDefault()
      return
    }
    const folder = order.downloads ?? app.getPath('downloads')
    fs.mkdirSync(folder, { recursive: true })
    const file = freePath(folder, path.basename(item.getFilename()) || 'download')
    taken.add(file)
    item.setSavePath(file)
    item.once('done', (_event, how) => {
      taken.delete(file)
      tell({ tell: 'download', name: path.basename(file), path: file, done: how === 'completed' })
    })
  })
}

module.exports = { takeDownloads }
